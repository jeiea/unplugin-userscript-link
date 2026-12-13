import { assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { stub } from "@std/testing/mock";
import { build } from "rolldown";
import userscriptPlugin from "../src/rolldown.ts";
import tamperdav from "../src/tamperdav.ts";
import { assertSynced, setupSync } from "./commons.ts";

for (
  const { name, copies, block } of [
    { name: "A failed first sync creates no metadata", copies: 0, block: ".user.js" },
    { name: "A failed script update preserves metadata", copies: 1, block: ".user.js" },
    {
      name: "A failed second copy preserves metadata for both copies",
      copies: 2,
      block: ".user.js",
    },
    { name: "A failed timestamp update fails the sync", copies: 1, block: ".meta.json" },
  ]
) {
  Deno.test(name, async () => {
    await using project = await setupSync();
    const { directory, syncDirectory } = project;
    const input = join(directory, "example.user.js");
    const source = '// ==UserScript==\n// @name example\n// ==/UserScript==\nconsole.log("new");';
    await Deno.writeTextFile(input, source);
    const originals = new Map<string, string>();
    for (let i = 0; i < copies; i++) {
      const uuid = String(i);
      const metaPath = join(syncDirectory, `${uuid}.meta.json`);
      const metadata = JSON.stringify({ uuid, name: "example", lastModified: 1 });
      await Deno.writeTextFile(join(syncDirectory, `${uuid}.user.js`), source);
      await Deno.writeTextFile(metaPath, metadata);
      originals.set(metaPath, metadata);
    }

    let writes = 0;
    const write = Deno.writeTextFile;
    using _blockWrite = stub(Deno, "writeTextFile", (path, data, options) => {
      if (String(path).endsWith(block) && ++writes === Math.max(1, copies)) {
        return Promise.reject(new Deno.errors.PermissionDenied(`blocked ${block} write`));
      }
      return write(path, data, options);
    });
    const plugins = [
      userscriptPlugin(),
      tamperdav.rolldown({ syncDirectory, overwriteDuplicates: copies > 1 }),
    ];
    const run = () =>
      build({ input, plugins, output: { dir: join(directory, "dist"), format: "cjs" } });
    await assertRejects(run, Error, `blocked ${block} write`);

    for (const [metaPath, metadata] of originals) {
      assertEquals(await Deno.readTextFile(metaPath), metadata);
    }
    if (!copies) {
      assertEquals(
        (await Array.fromAsync(Deno.readDir(syncDirectory)))
          .filter((file) => file.name.endsWith(".meta.json")),
        [],
      );
    }

    const { output } = await run();
    await assertSynced(syncDirectory, {
      copies: Math.max(1, copies),
      code: output.find((file) => file.type === "chunk")!.code,
    });
  });
}
