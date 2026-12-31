import { isDeepStrictEqual } from "node:util";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RecipeView } from "../components/recipe-view";
import { getCategoryCatalog } from "./categories";
import { createExactRedirectManifest } from "./redirect-manifest";
import { getRecipeModifiedAt, getRecipePublishedAt } from "./recipe-dates";
import type { RecipeRecord } from "./schema";
import type { EditorialPageRecord } from "./editorial-schema";
import type { GalleryRecord } from "./gallery-schema";
import { createRecipeCatalogEntries } from "../lib/recipe-catalog-data";
import { createRecipeSearchIndex, serializeRecipeSearchIndex } from "../lib/recipe-search-index";
import { getRecipeStructuredData } from "../lib/recipe-structured-data";
import { getPublicStaticPageParams } from "../lib/public-routes";
import { getRecipeMetadata } from "../lib/site";
import { getSitemapEntries } from "../lib/site-map";
import { formatIngredient, formatQuantity } from "../lib/scale-quantity";
import { localeValues } from "./locales";
import { publicationDigest } from "./recipe-publication";

function effectiveStorage(record: RecipeRecord) {
  const { equipment, ...recipe } = record.recipe;
  return {
    editorial: record.editorial,
    taxonomies: record.taxonomies,
    recipe: {
      ...recipe,
      ...(Object.hasOwn(record.recipe, "equipment") && equipment !== undefined ? {
        equipment: equipment === null ? null : equipment.map((item) => ({
          sourceIndex: item.sourceIndex, name: item.name, amount: item.amount, notes: item.notes
        }))
      } : {})
    },
    media: record.media,
    seo: record.seo
  };
}

export function projectRecipePublication(record: RecipeRecord, catalog: readonly RecipeRecord[]) {
  const normal = renderToStaticMarkup(createElement(RecipeView, { recipe: record, catalog }));
  const articleStart = normal.indexOf('<article class="recipe"');
  const articleEnd = normal.indexOf("</article>", articleStart);
  if (articleStart < 0 || articleEnd < 0) {
    throw new Error("Shared recipe renderer omitted print article.");
  }
  return {
    normal,
    printArticle: normal.slice(articleStart, articleEnd + "</article>".length),
    storage: effectiveStorage(record),
    scaling: [1, 2, 3].map((factor) => ({
      factor,
      servings: record.recipe.servings === null ? null : formatQuantity(record.recipe.servings, factor),
      ingredients: record.recipe.ingredientGroups.map((group) => ({
        name: group.name,
        index: group.sourceIndex,
        items: group.items.map((item) => ({ index: item.sourceIndex, text: formatIngredient(item, factor) }))
      }))
    })),
    structuredData: getRecipeStructuredData(record),
    metadata: getRecipeMetadata(record, catalog),
    dates: { publishedAt: getRecipePublishedAt(record), modifiedAt: getRecipeModifiedAt(record) }
  };
}

export function projectPublicationCatalog(
  catalog: readonly RecipeRecord[],
  editorial: readonly EditorialPageRecord[] = [],
  galleries: readonly GalleryRecord[] = []
) {
  const cards = createRecipeCatalogEntries(catalog);
  return {
    categories: getCategoryCatalog(catalog).map(({ recipes, ...category }) => ({
      ...category, recipeIds: recipes.map((record) => record.id)
    })),
    cards,
    search: localeValues.map((locale) => serializeRecipeSearchIndex(createRecipeSearchIndex(
      locale, cards.filter((card) => card.locale === locale)
    ))),
    routes: getPublicStaticPageParams(catalog, editorial, galleries),
    legacy: createExactRedirectManifest(catalog, editorial, galleries),
    sitemap: getSitemapEntries(catalog, editorial, galleries)
  };
}

export function assertPublicationProjectionEquivalent(
  originals: readonly RecipeRecord[],
  effective: readonly RecipeRecord[],
  editorial: readonly EditorialPageRecord[] = [],
  galleries: readonly GalleryRecord[] = []
) {
  if (originals.length !== effective.length) {
    throw new Error("Projection recipe count differs.");
  }
  const candidates = new Map(effective.map((record) => [record.id, record]));
  if (candidates.size !== effective.length) {
    throw new Error("Projection duplicates logical identity.");
  }
  const hashes: Array<{ id: string; locale: string; sha256: string }> = [];
  for (const original of originals) {
    const candidate = candidates.get(original.id);
    if (candidate === undefined) {
      throw new Error("Projection missing original logical recipe.");
    }
    const before = projectRecipePublication(original, originals);
    const after = projectRecipePublication(candidate, effective);
    for (const key of ["normal", "printArticle", "storage", "scaling", "structuredData", "metadata", "dates"] as const) {
      if (!isDeepStrictEqual(before[key], after[key])) {
        throw new Error(`Meaningful recipe projection differs: ${key}, ${original.id}`);
      }
    }
    hashes.push({ id: original.id, locale: original.locale, sha256: publicationDigest(JSON.stringify(before)) });
  }
  const before = projectPublicationCatalog(originals, editorial, galleries);
  const after = projectPublicationCatalog(effective, editorial, galleries);
  for (const key of ["categories", "cards", "search", "routes", "legacy", "sitemap"] as const) {
    if (!isDeepStrictEqual(before[key], after[key])) {
      throw new Error(`Meaningful catalog projection differs: ${key}`);
    }
  }
  return {
    recipes: hashes,
    catalogSha256: publicationDigest(JSON.stringify(before)),
    meaningfulDifferences: 0,
    excludedNoise: ["Whole-build IDs, hashed bundle filenames and Flight transport representation are not compared. No rendered markup, text, anchors, metadata, media or consumer projection is normalized."]
  };
}
