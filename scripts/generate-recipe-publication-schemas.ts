import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { recipeOriginalInventorySchema, recipePublicationIndexSchema } from "../src/content/recipe-publication";
import { ensureDirectory, serializeJson, writeAtomicFile } from "./recipes/files";

export function recipePublicationJsonSchemas() {
  return [
    {
      path: "content/schemas/recipe-publication-index.schema.json",
      schema: {
        ...z.toJSONSchema(recipePublicationIndexSchema),
        $id: "https://mycafegourmand.com/schemas/recipe-publication-index.schema.json",
        description: "Provisional explicit public selection. Exact origin/export bytes, complete catalog, monotonic prior selection, revisions and externally authorized acceptance require the trusted resolver."
      }
    },
    {
      path: "content/schemas/recipe-original-inventory.schema.json",
      schema: {
        ...z.toJSONSchema(recipeOriginalInventorySchema),
        $id: "https://mycafegourmand.com/schemas/recipe-original-inventory.schema.json",
        description: "Provisional digest-bound original evidence. Structural validity is not independent checkpoint admission or authorization; the trusted digest is supplied outside the candidate."
      }
    }
  ];
}

export function assertPublicationSchemasCurrent(repositoryRoot: string) {
  for (const document of recipePublicationJsonSchemas()) {
    if (readFileSync(path.join(repositoryRoot, document.path), "utf8") !== serializeJson(document.schema)) {
      throw new Error("Publication IDE schemas are stale; run npm run recipes:publication-schema.");
    }
  }
}

async function main() {
  if (process.argv.length !== 2) {
    throw new Error("Publication schema generator accepts no arguments.");
  }
  for (const document of recipePublicationJsonSchemas()) {
    await ensureDirectory(path.dirname(document.path));
    await writeAtomicFile(document.path, serializeJson(document.schema), true);
    process.stdout.write(`Wrote ${document.path}\n`);
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
