import { assert, assertEquals } from "@std/assert";
import { copy } from "@std/fs/copy";
import { dirname, fromFileUrl, join, resolve } from "@std/path";
import { FakeTime } from "@std/testing/time";
import { install } from "@jeiea/mock-fetch";

export const dataDirectory = resolve(dirname(fromFileUrl(import.meta.url)), "data");

export async function setupSync(dir?: string) {
  const directory = await Deno.makeTempDir({ dir });
  const syncDirectory = join(directory, "sync");
  await Deno.mkdir(syncDirectory);
  return {
    directory,
    syncDirectory,
    [Symbol.asyncDispose]: () => Deno.remove(directory, { recursive: true }),
  };
}

export async function assertSynced(
  directory: string,
  { copies, code }: { copies: number; code: string },
) {
  const files = (await Array.fromAsync(Deno.readDir(directory))).map((entry) => entry.name);
  const metadata = files.filter((name) => name.endsWith(".meta.json"));
  assertEquals(metadata.length, copies);
  assertEquals(files.length, copies * 2);
  for (const name of metadata) {
    const meta = JSON.parse(await Deno.readTextFile(join(directory, name)));
    assertEquals(name, `${meta.uuid}.meta.json`);
    assert(meta.lastModified > 1);
    assertEquals(await Deno.readTextFile(join(directory, `${meta.uuid}.user.js`)), code);
  }
}

export async function setup(projectName: string) {
  const time = new FakeTime("2023-09-01T01:02:03Z");
  const cwd = Deno.cwd();

  const tmp = await Deno.makeTempDir({ prefix: projectName });
  const project = join(dataDirectory, projectName);
  const paths = {
    input: join(project, "input"),
    output: join(project, "output"),
    tmp,
    tmpInput: join(tmp, "input"),
    tmpOutput: join(tmp, "output"),
  };

  await copy(project, tmp, { overwrite: true });
  Deno.chdir(paths.tmpInput);

  return {
    time,
    paths,
    clear: async () => {
      Deno.chdir(cwd);
      time.restore();
      await Deno.remove(paths.tmp, { recursive: true });
    },
  };
}

export function mockFetch(httpRoot: string) {
  const { instance, restore } = install();
  instance.mock("* *", async (request) => {
    if (request.url.startsWith("http://localhost:8080/")) {
      const relative = new URL(request.url).pathname;
      const absolute = join(httpRoot, relative);
      return new Response(await Deno.readTextFile(absolute));
    }
    return new Response('"mocked"');
  });

  return restore;
}

export async function assertDirectoryEquals(actual: string, expected: string) {
  const [actualFiles, expectedFiles] = await Promise.all([
    snapshotDirectory(actual),
    snapshotDirectory(expected),
  ]);
  assertEquals(actualFiles, expectedFiles);
}

// It returns name and file content recursively.
async function snapshotDirectory(directory: string) {
  const result = new Map<string, string>();

  const promises = [];
  for await (const file of Deno.readDir(directory)) {
    promises.push(insert(file));
  }
  await Promise.all(promises);

  return result;

  async function insert(file: Deno.DirEntry) {
    const path = join(directory, file.name);
    if (file.isDirectory) {
      const subResult = await snapshotDirectory(path);
      for (const [name, content] of subResult) {
        result.set(join(file.name, name), content);
      }
    } else {
      result.set(file.name, await Deno.readTextFile(path));
    }
  }
}
