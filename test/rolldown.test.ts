import { assert, assertEquals } from "@std/assert";
import { join, relative, toFileUrl } from "@std/path";
import { build, type OutputChunk, rolldown } from "rolldown";
import userscriptPlugin from "../src/rolldown.ts";
import tamperdav from "../src/tamperdav.ts";
import { assertDirectoryEquals, assertSynced, mockFetch, setup, setupSync } from "./commons.ts";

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
        plugins: [
          userscriptPlugin(),
          tamperdav.rolldown({ syncDirectory: join(tmpOutput, "sync") }),
        ],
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

Deno.test("Sync ignores example headers inside script text", async () => {
  await using project = await setupSync();
  const { directory, syncDirectory } = project;
  const input = join(directory, "sample.user.js");
  const header = "// ==UserScript==\n// @name example\n// ==/UserScript==";
  const original = join(syncDirectory, "existing.user.js");
  await Deno.writeTextFile(original, header);
  await Deno.writeTextFile(join(syncDirectory, "existing.meta.json"), '{"uuid":"existing"}');
  await Deno.writeTextFile(input, "console.log(`\n" + header + "\n`);");

  await build({
    input,
    plugins: [tamperdav.rolldown({ syncDirectory })],
    output: { dir: join(directory, "dist") },
  });
  assertEquals(await Deno.readTextFile(original), header);
});

Deno.test("Standalone sync reuses one UUID for parallel outputs of the same build", async () => {
  await using project = await setupSync();
  const { directory, syncDirectory } = project;
  const input = join(directory, "example.ts");
  await Deno.writeTextFile(input, "console.log(1);");
  const bundle = await rolldown({ input, plugins: [tamperdav.rolldown({ syncDirectory })] });
  try {
    const banner = "// ==UserScript==\n// @name example\n// ==/UserScript==";
    await Promise.all([
      bundle.write({ file: join(directory, "one.user.js"), banner }),
      bundle.write({ file: join(directory, "two.user.js"), banner }),
    ]);
    await assertSynced(syncDirectory, {
      copies: 1,
      code: await Deno.readTextFile(join(directory, "two.user.js")),
    });
  } finally {
    await bundle.close();
  }
});

Deno.test("Standalone sync preserves identity and settings across builds", async () => {
  await using project = await setupSync(Deno.cwd());
  const { directory: tmp, syncDirectory } = project;
  const input = join(tmp, "example.ts");
  const buildOptions = {
    input,
    plugins: [tamperdav.rolldown({ syncDirectory: relative(Deno.cwd(), syncDirectory) })],
    output: {
      file: join(tmp, "dist", "example.user.js"),
      banner: "// ==UserScript==\n// @name example\n// ==/UserScript==",
    },
  };

  await Deno.writeTextFile(input, 'console.log("example");');
  await build(buildOptions);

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
  const { output } = await build(buildOptions);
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
