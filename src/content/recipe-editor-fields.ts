export type RecipeEditorFieldClass = "editable" | "hidden" | "origin-only";

const fields: Readonly<Record<RecipeEditorFieldClass, readonly string[]>> = {
  editable: [
    "title", "description", "recipe.notes",
    "recipe.servings.raw", "recipe.servings.value", "recipe.servings.min", "recipe.servings.max",
    "recipe.servings.unit", "recipe.servings.scalable",
    "recipe.equipment[].name", "recipe.equipment[].amount", "recipe.equipment[].notes",
    "recipe.times.prep.raw", "recipe.times.prep.minutes", "recipe.times.cook.raw", "recipe.times.cook.minutes",
    "recipe.times.rest.raw", "recipe.times.rest.minutes", "recipe.times.total.raw", "recipe.times.total.minutes",
    "recipe.times.custom.label", "recipe.times.custom.duration.raw", "recipe.times.custom.duration.minutes",
    "recipe.ingredientGroups[].name", "recipe.ingredientGroups[].items[].raw",
    "recipe.ingredientGroups[].items[].name", "recipe.ingredientGroups[].items[].pluralName",
    "recipe.ingredientGroups[].items[].notes", "recipe.ingredientGroups[].items[].quantity.raw",
    "recipe.ingredientGroups[].items[].quantity.value", "recipe.ingredientGroups[].items[].quantity.min",
    "recipe.ingredientGroups[].items[].quantity.max", "recipe.ingredientGroups[].items[].quantity.unit",
    "recipe.ingredientGroups[].items[].quantity.scalable",
    "recipe.instructionGroups[].name", "recipe.instructionGroups[].steps[].text",
    "media[].alt", "seo.title", "seo.description"
  ],
  hidden: [
    "schemaVersion", "kind", "id", "locale", "translationGroupId", "slug", "redirectFrom[]",
    "source.createdAt", "source.modifiedAt", "editorial.content", "editorial.excerpt",
    "taxonomies[].scope", "taxonomies[].taxonomy", "taxonomies[].name", "taxonomies[].slug",
    "taxonomies[].sourceId", "taxonomies[].sourceTaxonomyId",
    "recipe.servingsAdvancedEnabled", "recipe.servingsAdvanced.diameter", "recipe.servingsAdvanced.height",
    "recipe.servingsAdvanced.length", "recipe.servingsAdvanced.shape", "recipe.servingsAdvanced.unit",
    "recipe.servingsAdvanced.width", "recipe.nutrition.calories.raw", "recipe.nutrition.calories.value",
    "recipe.nutrition.servingSize.raw", "recipe.nutrition.servingSize.value", "recipe.nutrition.servingUnit",
    "recipe.equipment[].sourceIndex", "recipe.heroMediaId",
    "recipe.ingredientGroups[].sourceIndex", "recipe.ingredientGroups[].items[].sourceIndex",
    "recipe.instructionGroups[].sourceIndex", "recipe.instructionGroups[].steps[].sourceIndex",
    "recipe.instructionGroups[].steps[].mediaId", "media[].id", "media[].sourceId", "media[].path",
    "media[].width", "media[].height"
  ],
  "origin-only": [
    "source.system", "source.postId", "source.recipeId", "source.postType", "source.plugin",
    "source.sourceSlug", "source.editorialPostId", "source.editorialSourceSlug", "source.editorialPostType",
    "source.editorialCreatedAt", "source.editorialModifiedAt", "source.wprmType", "source.wprmTypePresent",
    "recipe.equipment[].sourceId"
  ]
};

export const recipeEditorFieldContract = Object.entries(fields).flatMap(([classification, paths]) =>
  paths.map((field) => ({
    path: field,
    classification,
    ...(field.startsWith("taxonomies[]") ? {
      policy: "Editorial category membership is editable using existing identities; other taxonomies stay hidden. Noncategory source IDs are retained locked, not fabricated."
    } : {}),
    ...(field.endsWith("sourceIndex") ? { exportField: field.replace("sourceIndex", "displayIndex") } : {})
  }))
);

export function collectRecipeLeafPaths(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) {
    return [...new Set(value.flatMap((item) => collectRecipeLeafPaths(item, `${prefix}[]`)))];
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, item]) =>
      collectRecipeLeafPaths(item, prefix.length === 0 ? key : `${prefix}.${key}`)
    );
  }
  return [prefix];
}

export function assertRecipeFieldCoverage(originals: readonly unknown[]) {
  const declared = new Set(recipeEditorFieldContract.map((field) => field.path));
  const containers = new Set([
    "recipe.servings", "recipe.nutrition", "recipe.nutrition.calories", "recipe.nutrition.servingSize",
    "recipe.servingsAdvanced", "recipe.equipment", "recipe.times.prep", "recipe.times.cook",
    "recipe.times.rest", "recipe.times.total", "recipe.times.custom", "recipe.ingredientGroups[].items[].quantity", "seo"
  ]);
  const observed = new Set(originals.flatMap((original) => collectRecipeLeafPaths(original)));
  for (const field of observed) {
    if (!declared.has(field) && !containers.has(field)) {
      throw new Error(`Original leaf has no reviewed editor preservation policy: ${field}`);
    }
  }
  return { observedLeaves: [...observed].filter((field) => !containers.has(field)).sort(), declaredLeaves: declared.size };
}
