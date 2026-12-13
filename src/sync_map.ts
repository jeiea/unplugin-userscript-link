import { extract } from "@jeiea/userscript-metadata";
import { basename } from "@std/path/basename";
import { join } from "@std/path/join";
import { resolve } from "@std/path/resolve";

type Target = { path: string; metaPath: string };
type Targets = [Target, ...Target[]];

/** @internal */
export type PathMap = Map<string | null, Map<string, Targets>>;

type SyncMapOptions = { overwriteDuplicates?: boolean };

type Identity = { name: string; namespace: string | null };

export function readIdentity(script: string): Identity | undefined {
  const preamble =
    /\s*(?:(\/\/.*(?:\r?\n\/\/.*)*)|\/\*[\s\S]*?\*\/|^#!.*|(?:"use [\w -]+"|'use [\w -]+')\s*;?)/gy;
  for (const [, comments] of script.matchAll(preamble)) {
    if (!comments) continue;
    const header = extract(comments);
    if (!header) continue;
    const name = header["@name"]?.[0];
    if (name) return { name, namespace: header["@namespace"]?.[0] ?? null };
    return;
  }
}

/** @returns Map of namespace to map of name to matching paths */
export async function getUserscriptMap(path: string, options: SyncMapOptions = {}) {
  const paths: PathMap = new Map();

  for await (const file of Deno.readDir(path)) {
    if (!file.isFile || !file.name.endsWith(".meta.json")) {
      continue;
    }

    const metaPath = resolve(path, file.name);
    const json = await Deno.readTextFile(metaPath);
    const uuid = activeUuid(json, metaPath);
    if (!uuid) continue;
    const scriptPath = resolve(path, `${uuid}.user.js`);
    let script: string;
    try {
      if ((await Deno.lstat(scriptPath)).isSymlink) {
        throw new Error(`Refusing to sync through a symbolic link: ${scriptPath}`);
      }
      script = await Deno.readTextFile(scriptPath);
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) continue;
      throw error;
    }

    const identity = readIdentity(script);
    if (!identity) continue;

    const { name, namespace } = identity;
    const namespaceMap = getOrCreateNamespaceMap(paths, namespace);
    const matches = namespaceMap.get(name);
    if (matches && !options.overwriteDuplicates) {
      throw new Error(`Duplicate userscript name: ${name}`);
    }

    const target = { path: scriptPath, metaPath };
    if (matches) matches.push(target);
    else namespaceMap.set(name, [target]);
  }

  return paths;
}

export function getOrCreate(
  pathMap: PathMap,
  { name, namespace, directory }: Identity & { directory: string },
) {
  const namespaceMap = getOrCreateNamespaceMap(pathMap, namespace);
  const existing = namespaceMap.get(name);
  if (existing) return existing;

  const uuid = crypto.randomUUID();
  const paths: Targets = [{
    path: join(directory, `${uuid}.user.js`),
    metaPath: join(directory, `${uuid}.meta.json`),
  }];
  namespaceMap.set(name, paths);
  return paths;
}

export async function writeMetaJson(metaPath: string, name: string) {
  const json = await Deno.readTextFile(metaPath).catch((error) => {
    if (error instanceof Deno.errors.NotFound) return null;
    throw error;
  });
  const meta = json === null
    ? { uuid: basename(metaPath, ".meta.json"), name, options: {} }
    : parseMetadata(json, metaPath);
  await Deno.writeTextFile(metaPath, JSON.stringify({ ...meta, lastModified: Date.now() }));
}

function activeUuid(json: string, metaPath: string) {
  const meta = parseMetadata(json, metaPath);
  if (isRemoved(meta)) return;

  const uuid = "uuid" in meta ? meta.uuid : undefined;
  if (typeof uuid !== "string" || !uuid || /[\\/:]/.test(uuid)) {
    throw new Error(`Invalid TamperDAV UUID in ${metaPath}`);
  }
  return uuid;
}

function parseMetadata(json: string, path: string) {
  const value: unknown = JSON.parse(json);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Invalid TamperDAV metadata in ${path}`);
  }
  return value;
}

function isRemoved(meta: object) {
  if (!("options" in meta)) return false;
  const { options } = meta;
  return typeof options === "object" && options !== null && "removed" in options &&
    Boolean(options.removed);
}

function getOrCreateNamespaceMap(namespaces: PathMap, namespace: string | null) {
  const existing = namespaces.get(namespace);
  if (existing) return existing;

  const map = new Map<string, Targets>();
  namespaces.set(namespace, map);
  return map;
}
