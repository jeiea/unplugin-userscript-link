import { assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { build } from "rolldown";
import userscriptPlugin from "../src/rolldown.ts";

for (const existing of [false, true]) {
  Deno.test(`Failed script writes leave ${existing ? "existing" : "new"} metadata untouched`, async () => {
    const directory = await Deno.makeTempDir();
    try {
      const input = join(directory, "example.user.js");
      const syncDirectory = join(directory, "sync");
      await Deno.mkdir(syncDirectory);
      const source = '// ==UserScript==\n// @name example\n// ==/UserScript==\nconsole.log("new");';
      await Deno.writeTextFile(input, source);
      const metaPath = join(syncDirectory, "existing.meta.json");
      const metadata = JSON.stringify({ uuid: "existing", name: "example", lastModified: 1 });
      if (existing) {
        await Deno.writeTextFile(join(syncDirectory, "existing.user.js"), source);
        await Deno.writeTextFile(metaPath, metadata);
      }

      await assertRejects(() =>
        build({
          input,
          plugins: [
            userscriptPlugin({ syncDirectory }),
            {
              name: "block-sync-write",
              async generateBundle(_options, bundle) {
                const syncAsset = Object.values(bundle).find((file) => file.type === "asset")!;
                if (existing) await Deno.remove(syncAsset.fileName);
                await Deno.mkdir(syncAsset.fileName);
              },
            },
          ],
          output: { dir: join(directory, "dist"), format: "cjs" },
        })
      );

      if (existing) {
        assertEquals(await Deno.readTextFile(metaPath), metadata);
      } else {
        assertEquals(
          (await Array.fromAsync(Deno.readDir(syncDirectory)))
            .filter((file) => file.name.endsWith(".meta.json")),
          [],
        );
      }
    } finally {
      await Deno.remove(directory, { recursive: true });
    }
  });
}
