import type { RolldownPlugin } from "rolldown";
import { createUnplugin, type UnpluginInstance } from "unplugin";
import { getOrCreate, getUserscriptMap, readIdentity, writeMetaJson } from "./sync_map.ts";
import { isUserscriptChunk } from "./userscript_chunk.ts";

/** Options for syncing generated userscripts to TamperDAV. */
export type TamperDavOptions = {
  /** An existing TamperDAV sync directory. An empty or unset path disables sync. */
  syncDirectory?: string;
  /** Overwrite every active copy with the same name and namespace. Defaults to false. */
  overwriteDuplicates?: boolean;
};

/** Syncs .user.js outputs after their userscript headers have been generated. */
const tamperdav: UnpluginInstance<TamperDavOptions> = createUnplugin(
  ({ syncDirectory, overwriteDuplicates }: TamperDavOptions) => {
    const name = "unplugin-tamperdav";
    if (!syncDirectory) return { name };

    let previous = Promise.resolve();
    return {
      name,
      rolldown: {
        writeBundle(_options, bundle) {
          const sync = previous.then(async () => {
            const targets = await getUserscriptMap(syncDirectory, { overwriteDuplicates });
            const pending = [];

            for (const file of Object.values(bundle).filter(isUserscriptChunk)) {
              const identity = readIdentity(file.code);
              if (!identity) continue;
              const paths = getOrCreate(targets, { directory: syncDirectory, ...identity });

              for (const { path, metaPath } of paths) {
                await Deno.writeTextFile(path, file.code);
                pending.push({ path, metaPath, name: identity.name });
              }
            }

            for (const { path, metaPath, name } of pending) {
              await writeMetaJson(metaPath, name);
              this.info(`[${new Date().toISOString()}] Sync to ${path}`);
            }
          });
          previous = sync.catch(() => {});
          return sync;
        },
      } satisfies Partial<RolldownPlugin>,
    };
  },
);

export default tamperdav;
