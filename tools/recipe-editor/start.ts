import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { preparePrivateDirectory } from "./private-path";

async function main() {
  const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const expectedNode = readFileSync(path.join(repository, ".nvmrc"), "utf8").trim().replace(/^v/u, "");
  if (process.versions.node !== expectedNode) {
    throw new Error(`Use exactly Node ${expectedNode} before starting the local proof.`);
  }
  if (["NEXT_PUBLIC_RECIPE_MEDIA_BASE_URL", "NEXT_PUBLIC_SITE_URL", "FAMILY_TEST_SITE_ORIGIN"]
    .some((name) => process.env[name] !== undefined)) {
    throw new Error("Unset public media/site/family deployment environment values for this local-only fixture proof.");
  }
  const args = process.argv.slice(2);
  let directory: string | undefined;
  let port = 4318;
  let seed = true;
  for (let position = 0; position < args.length; position += 1) {
    const flag = args[position];
    if (flag === "--state-dir" && directory === undefined) {
      directory = args[++position];
    } else if (flag === "--port") {
      const value = args[++position];
      if (value === undefined || !/^\d+$/u.test(value) || Number(value) > 65535) {
        throw new Error("Use a bounded numeric loopback port.");
      }
      port = Number(value);
    } else if (flag === "--empty") {
      seed = false;
    } else {
      throw new Error("Usage: npm run editor:local -- --state-dir <exact-absolute-private-directory> [--port 4318] [--empty]");
    }
  }
  if (directory === undefined) {
    throw new Error("An explicitly resolved private state directory outside Git is required.");
  }
  const resolved = preparePrivateDirectory(directory, repository);
  // Shared site consumers have eager CWD-based catalogs. Load them only here,
  // where the closed private directory cannot contain content/public trees.
  process.chdir(resolved);
  const { startEditor } = await import("./server");
  const editor = await startEditor({ repository, directory: resolved, port, seed });
  process.stdout.write(`${JSON.stringify({ kind: "local-fixture-editor-ready", url: editor.origin, pid: process.pid, publication: "simulation-only" })}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`Local editor did not start: ${error instanceof Error ? error.message : "unknown error"}\n`);
  process.exitCode = 1;
});
