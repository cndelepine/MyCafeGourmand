import { recipeContentLimits } from "./schema";
import { recipeFileNameKey, validateRecipeFileSlug } from "./url-path";

export function proposeAuthoredRecipeSlug(title: string, occupiedSlugs: readonly string[]) {
  if (title.trim().length === 0 || title.length > recipeContentLimits.maxStringLength
    || occupiedSlugs.length > recipeContentLimits.maxCatalogRecords) {
    throw new Error("A bounded factual title and catalog are required for a new recipe address.");
  }
  const words = title.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/gu, "");
  if (words.length === 0) {
    throw new Error("Propose a readable recipe address explicitly; title contains no usable letters or numbers.");
  }
  let base = Array.from(words).slice(0, 80).join("").replace(/-+$/u, "");
  try {
    validateRecipeFileSlug(base);
  } catch {
    base = `recipe-${base}`;
    validateRecipeFileSlug(base);
  }
  const occupied = new Set(occupiedSlugs.map((slug) => recipeFileNameKey(slug)));
  for (let suffix = 1; suffix <= recipeContentLimits.maxCatalogRecords + 1; suffix += 1) {
    const proposed = suffix === 1 ? base : `${base}-${suffix}`;
    validateRecipeFileSlug(proposed);
    if (!occupied.has(recipeFileNameKey(proposed))) {
      return proposed;
    }
  }
  throw new Error("No noncolliding new recipe address is available.");
}
