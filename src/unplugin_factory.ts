import type { Metadata } from "@jeiea/userscript-metadata";
import { resolve } from "@std/path/resolve";
import type { RolldownPlugin } from "rolldown";
import type { UnpluginFactory } from "unplugin";
import { mainModuleKey } from "./bundle/internal.ts";
import { bundle as bundleUserscript, getLinkResourceKeys } from "./bundle/mod.ts";
import { collectUserscriptHeaders } from "./collect_userscript_headers.ts";
import { isUserscriptChunk } from "./userscript_chunk.ts";

type HeadersMap = Record<string, Metadata>;

export function unpluginFactory(): ReturnType<UnpluginFactory<void>> {
  const externalModules = new Set<string>();
  let resolutionPromise: Promise<unknown> = Promise.resolve();
  const entryToHeadersMap = new Map<string, Promise<HeadersMap>>();

  return {
    name: "unplugin-userscript-link",
    buildStart() {
      entryToHeadersMap.clear();
    },

    async resolveId(id, _, { isEntry }) {
      if (isEntry) {
        resolutionPromise = Promise.all([resolutionPromise, collectExternals(id)]);
      }
      await resolutionPromise;

      return externalModules.has(id) ? { id, external: true } : null;
    },

    rolldown: {
      async generateBundle(_options, bundle) {
        const chunks = Object.values(bundle).filter(isUserscriptChunk);
        if (chunks.length === 0) {
          this.warn("No userscript chunks found.");
          return;
        }

        for (const chunk of chunks) {
          const { facadeModuleId } = chunk;
          if (!facadeModuleId) {
            throw new Error(`Chunk ${chunk.fileName} has no facade module id.`);
          }

          const header = await entryToHeadersMap.get(facadeModuleId);
          if (!header) {
            throw new Error(
              `Headers map for ${chunk.fileName} is not found.\n` +
                `ID: ${facadeModuleId}\n` +
                `Keys: ${Array.from(entryToHeadersMap.keys()).join(",")}`,
            );
          }

          chunk.code = bundleUserscript(chunk.code, header);
          this.info(`[${new Date().toISOString()}] Processed ${chunk.fileName}`);
        }
      },
    } satisfies Partial<RolldownPlugin>,
  };

  async function collectExternals(id: string) {
    const inspectionPromise = collectUserscriptHeaders(mainModuleKey, id);
    entryToHeadersMap.set(resolve(id), inspectionPromise);
    const headerMap = await inspectionPromise;

    const resources = Object.values(headerMap).flatMap(getLinkResourceKeys);
    const modules = resources.map((x) => x.slice("link:".length));
    for (const module of modules) {
      externalModules.add(module);
    }
  }
}
