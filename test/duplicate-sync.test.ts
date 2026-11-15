import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { build } from "rolldown";
import userscriptPlugin from "../src/rolldown.ts";

Deno.test("Overwrite mode updates all matching copies without changing other scripts", async () => {
  const directory = await Deno.makeTempDir();
  try {
    const input = join(directory, "example.user.js");
    const syncDirectory = join(directory, "sync");
    await Deno.mkdir(syncDirectory);
    const records = [
      { uuid: "first", name: "example", namespace: "example", options: { enabled: false } },
      { uuid: "second", name: "example", namespace: "example", options: { enabled: true } },
      { uuid: "removed", name: "example", namespace: "example", options: { removed: 1 } },
      { uuid: "other-namespace", name: "example", namespace: "other", options: {} },
      { uuid: "unrelated-first", name: "unrelated", namespace: "example", options: {} },
      { uuid: "unrelated-second", name: "unrelated", namespace: "example", options: {} },
    ];
    const originals = new Map<string, string>();
    for (const record of records) {
      const source = script(record.name, record.namespace, record.uuid);
      originals.set(record.uuid, source);
      await Deno.writeTextFile(join(syncDirectory, `${record.uuid}.user.js`), source);
      await Deno.writeTextFile(
        join(syncDirectory, `${record.uuid}.meta.json`),
        JSON.stringify({ ...record, lastModified: 1 }),
      );
    }

    for (const revision of ["initial", "updated"]) {
      await Deno.writeTextFile(input, script("example", "example", revision));
      const options = { syncDirectory, overwriteDuplicates: true };
      const { output } = await build({
        input,
        plugins: [userscriptPlugin(options)],
        output: { dir: join(directory, "dist"), format: "cjs" },
      });
      const expected = output.find((file) => file.type === "chunk")!.code;

      for (const record of records) {
        const actual = await Deno.readTextFile(join(syncDirectory, `${record.uuid}.user.js`));
        const shouldUpdate = record.uuid === "first" || record.uuid === "second";
        assertEquals(actual, shouldUpdate ? expected : originals.get(record.uuid), record.uuid);
        const metadata = JSON.parse(
          await Deno.readTextFile(join(syncDirectory, `${record.uuid}.meta.json`)),
        );
        if (shouldUpdate) assert(metadata.lastModified > 1, `${record.uuid} timestamp`);
        assertEquals(metadata, {
          ...record,
          lastModified: shouldUpdate ? metadata.lastModified : 1,
        }, `${record.uuid} metadata`);
      }
      assertEquals((await Array.fromAsync(Deno.readDir(syncDirectory))).length, records.length * 2);
    }
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

function script(name: string, namespace: string, value: string) {
  return `// ==UserScript==
// @name ${name}
// @namespace ${namespace}
// ==/UserScript==
console.log(${JSON.stringify(value)});
`;
}
