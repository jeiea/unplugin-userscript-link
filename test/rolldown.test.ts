import { assert, assertEquals } from "@std/assert";
import { join, toFileUrl } from "@std/path";
import { build, type OutputChunk } from "rolldown";
import userscriptPlugin from "../src/rolldown.ts";
import { assertDirectoryEquals, mockFetch, setup } from "./commons.ts";

Deno.test({
  name: "Given example user script",
  fn: async (test) => {
    const { paths, clear } = await complexSetup("complex");
    const { output, tmpInput, tmpOutput } = paths;

    await Promise.all([
      patchScriptFileUrl({
        example: join(tmpInput, "file/example.user.tsx"),
        library1: join(tmpInput, "file/library1.user.js"),
      }),
      clearBuildDirectory(tmpOutput),
    ]);

    await test.step("when build", async (test) => {
      const { output: built } = await build({
        input: [
          "file/example.user.tsx",
          join(tmpInput, "file/library1.user.js"),
        ],
        plugins: [userscriptPlugin({ syncDirectory: join(tmpOutput, "sync") })],
        output: { format: "cjs" },
      });

      await test.step("build should match expectation", async () => {
        const actualExample = built[0].code.replace(/file:\/\/\S+/, "file://library1.user.js");
        const expectedExample = await Deno.readTextFile(join(output, "build/example.user.js"));

        assertEquals(actualExample, expectedExample);

        const actualLibrary1 = (built[1] as OutputChunk).code;
        const expectedLibrary1 = await Deno.readTextFile(join(output, "build/library1.user.js"));

        assertEquals(actualLibrary1, expectedLibrary1);
      });

      await test.step({
        name: "sync should match expectation",
        fn: async () => {
          const examplePath = join(tmpOutput, "sync/9e61de4e-18b0-46c6-8656-892faae3815b.user.js");
          const example = await Deno.readTextFile(examplePath);

          // Match with template
          await Deno.writeTextFile(
            examplePath,
            example.replace(/file:\/\/\S+/, "file://library1.user.js"),
          );

          await assertDirectoryEquals(join(output, "sync"), join(tmpOutput, "sync"));
        },
      });
    });

    await clear();
  },
  sanitizeOps: false,
  sanitizeResources: false,
});

Deno.test({
  name: "Repeated builds reuse a new script's identity and preserve its settings",
  fn: async (test) => {
    const tmp = await Deno.makeTempDir();
    const input = join(tmp, "example.user.js");
    const syncDirectory = join(tmp, "sync");

    await Promise.all([
      Deno.writeTextFile(
        input,
        `// ==UserScript==
// @name         example
// ==/UserScript==
console.log("example");
`,
      ),
      Deno.mkdir(syncDirectory),
    ]);

    try {
      await test.step("when build", async (test) => {
        await build({
          input,
          plugins: [userscriptPlugin({ syncDirectory })],
          output: { dir: join(tmp, "dist"), format: "cjs" },
        });

        await test.step("it should create meta json with userscript", async () => {
          const entries = [];
          for await (const entry of Deno.readDir(syncDirectory)) {
            entries.push(entry.name);
          }

          const scriptName = entries.find((name) => name.endsWith(".user.js"));
          const metaName = entries.find((name) => name.endsWith(".meta.json"));

          assert(scriptName);
          assert(metaName);
          assertEquals(metaName.replace(".meta.json", ""), scriptName.replace(".user.js", ""));

          const meta = JSON.parse(await Deno.readTextFile(join(syncDirectory, metaName)));
          assertEquals(meta.name, "example");
          assertEquals(meta.uuid, metaName.replace(".meta.json", ""));
          assert(meta.lastModified > 0);

          const options = { enabled: false, custom: "preserved" };
          await Deno.writeTextFile(
            join(syncDirectory, metaName),
            JSON.stringify({ ...meta, options, lastModified: 1 }),
          );
          await Deno.writeTextFile(
            input,
            (await Deno.readTextFile(input)).replace('"example"', '"updated"'),
          );
          const { output } = await build({
            input,
            plugins: [userscriptPlugin({ syncDirectory })],
            output: { dir: join(tmp, "dist"), format: "cjs" },
          });
          assertEquals(
            (await Array.fromAsync(Deno.readDir(syncDirectory))).map((file) => file.name).sort(),
            entries.sort(),
          );
          assertEquals(
            await Deno.readTextFile(join(syncDirectory, scriptName)),
            output.find((file) => file.type === "chunk")!.code,
          );
          const updatedMeta = JSON.parse(await Deno.readTextFile(join(syncDirectory, metaName)));
          assert(updatedMeta.lastModified > 1);
          assertEquals(updatedMeta, { ...meta, options, lastModified: updatedMeta.lastModified });
        });
      });
    } finally {
      await Deno.remove(tmp, { recursive: true });
    }
  },
});

async function complexSetup(name: string) {
  const suite = await setup(name);
  const restoreFetch = mockFetch(join(suite.paths.input, "http"));

  return {
    paths: suite.paths,
    clear: async () => {
      restoreFetch();
      await suite.clear();
    },
  };
}

async function patchScriptFileUrl(paths: { example: string; library1: string }) {
  const script1 = await Deno.readTextFile(paths.example);
  const patched = script1.replace("file://library1.user.js", `${toFileUrl(paths.library1)}`);
  await Deno.writeTextFile(paths.example, patched);
}

async function clearBuildDirectory(tmpOutput: string) {
  await Deno.remove(join(tmpOutput, "build"), { recursive: true });
  await Deno.mkdir(join(tmpOutput, "build"), { recursive: true });
}
