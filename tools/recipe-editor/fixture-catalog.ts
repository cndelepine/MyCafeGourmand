import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getCategoryCatalog } from "../../src/content/categories";
import {
  convertOriginalRecipe, createOriginalInventory, createOriginalPublicationIndex,
  publicationDigest, publicationJson
} from "../../src/content/recipe-publication";
import { createSyntheticAuthored, createSyntheticOriginals, fixtureMediaFiles } from "./fixtures";

export function fixtureCatalog() {
  const originals = createSyntheticOriginals();
  const sources = originals.map((document) => ({
    path: `content/recipes/${document.locale}/${document.slug}.json`,
    bytes: Buffer.from(publicationJson(document))
  }));
  const inventory = createOriginalInventory(sources);
  const documents = originals.map((document) => {
    const origin = inventory.entries.find((entry) => entry.id === document.id)?.origin;
    if (origin === undefined) {
      throw new Error("Synthetic original inventory omitted a fixture.");
    }
    return convertOriginalRecipe(document, origin);
  });
  const authored = createSyntheticAuthored();
  const mediaDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), "media");
  const mediaFacts = Object.entries(fixtureMediaFiles).map(([url, name]) => {
    const filename = path.join(mediaDirectory, name);
    const stats = lstatSync(filename);
    if (stats.isSymbolicLink() || !stats.isFile() || stats.nlink !== 1 || stats.size > 4096) {
      throw new Error("Synthetic retained media must be small regular files with exact bytes.");
    }
    const bytes = readFileSync(filename);
    return { path: url, sha256: publicationDigest(bytes), bytes: bytes.byteLength };
  });
  const categories = getCategoryCatalog(originals).map((category) => ({
    identity: category.identity, locale: category.locale, name: category.name, slug: category.slug,
    sourceId: category.sourceId, sourceTaxonomyId: category.sourceTaxonomyId, sourceSlug: category.sourceSlug
  }));
  return {
    originals, sources, inventory, documents, authored, categories, mediaFacts,
    index: createOriginalPublicationIndex(inventory),
    inventorySha256: publicationDigest(publicationJson(inventory)),
    sha256: publicationDigest(publicationJson({ inventory, authored, mediaFacts }))
  };
}
