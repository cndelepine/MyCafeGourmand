import {
  durationSchema,
  nutritionAmountSchema,
  quantitySchema,
  type AuthoredRecipeDocumentV2,
  type ImportedRecipeDocumentV2,
  type Locale,
  type NutritionAmount,
  type Quantity
} from "./schema";
import { z } from "zod";

type EditableDocument = ImportedRecipeDocumentV2 | AuthoredRecipeDocumentV2;
type Ingredient = EditableDocument["recipe"]["ingredientGroups"][number]["items"][number];
type Duration = NonNullable<EditableDocument["recipe"]["times"]["prep"]>;

function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((item, index) => sameValue(item, right[index]));
  }
  if (typeof left !== "object" || left === null || typeof right !== "object" || right === null) {
    return false;
  }
  const leftEntries = Object.entries(left);
  const rightEntries = Object.entries(right);
  return leftEntries.length === rightEntries.length && leftEntries.every(([key, value]) => {
    const other = rightEntries.find(([candidateKey]) => candidateKey === key);
    return other !== undefined && sameValue(value, other[1]);
  });
}

export function nextDisplayIndex(entries: readonly { displayIndex: number }[]) {
  const used = new Set(entries.map((entry) => entry.displayIndex));
  let index = 0;
  while (used.has(index)) {
    index += 1;
  }
  if (!Number.isSafeInteger(index)) {
    throw new Error("No safe display index remains.");
  }
  return index;
}

export function quantityText(quantity: Quantity) {
  const amount = quantity.value !== undefined
    ? String(quantity.value)
    : quantity.min !== undefined && quantity.max !== undefined
      ? `${quantity.min}–${quantity.max}`
      : null;
  if (amount === null) {
    if (quantity.unit !== null || quantity.scalable) {
      throw new Error("Raw-only quantity cannot contain structured unit/scaling.");
    }
    return quantity.raw;
  }
  return `${amount}${quantity.unit === null ? "" : ` ${quantity.unit}`}`;
}

export function editQuantity(
  value: number | { min: number; max: number },
  unit: string | null = null,
  scalable = true
): Quantity {
  const numbers = typeof value === "number" ? { value } : value;
  const provisional = quantitySchema.parse({ raw: "pending", ...numbers, unit, scalable });
  return quantitySchema.parse({ ...provisional, raw: quantityText(provisional) });
}

export function rawOnlyQuantity(raw: string): Quantity {
  return quantitySchema.parse({ raw, unit: null, scalable: false });
}

export function ingredientText(item: Ingredient) {
  if (item.quantity === null) {
    if (item.raw !== item.name || item.pluralName !== undefined || item.notes !== null) {
      throw new Error("Raw-only ingredient must clear stale structured wording.");
    }
    return item.raw;
  }
  const quantity = item.quantity;
  if (quantity.value === undefined && quantity.min === undefined) {
    throw new Error("An unparsed ingredient uses quantity:null and exact raw-only name.");
  }
  const plural = quantity.value !== undefined
    ? quantity.value !== 1
    : quantity.min !== 1 || quantity.max !== 1;
  const name = plural && item.pluralName !== undefined ? item.pluralName : item.name;
  return `${quantityText(quantity)} ${name}${item.notes === null ? "" : `, ${item.notes}`}`;
}

export function editIngredientQuantity<T extends Ingredient>(
  item: T,
  value: number | { min: number; max: number },
  unit: string | null = item.quantity?.unit ?? null
): T {
  const quantity = editQuantity(value, unit);
  const candidate = { ...item, quantity };
  return { ...candidate, raw: ingredientText(candidate) };
}

export function rawOnlyIngredient<T extends Ingredient>(item: T, raw: string) {
  const rest = { ...item };
  delete rest.pluralName;
  return { ...rest, raw, quantity: null, name: raw, notes: null };
}

const durationUnits: Record<Locale, string> = { en: "minutes", fr: "minutes", ru: "мин" };

export function editDuration(minutes: number, locale: Locale): Duration {
  return durationSchema.parse({ raw: `${minutes} ${durationUnits[locale]}`, minutes });
}

export function rawOnlyDuration(raw: string): Duration {
  return durationSchema.parse({ raw, minutes: null });
}

export function editNutrition(value: number): NutritionAmount {
  return nutritionAmountSchema.parse({ raw: String(value), value });
}

export function rawOnlyNutrition(raw: string): NutritionAmount {
  return nutritionAmountSchema.parse({ raw });
}

function assertChangedQuantity(base: Quantity | null | undefined, candidate: Quantity | null, field: string) {
  if (sameValue(base, candidate) || candidate === null) {
    return;
  }
  if (candidate.raw !== quantityText(candidate)) {
    throw new Error(`${field}: changed quantity has stale raw/parsed values.`);
  }
}

function ingredientTuple(item: Ingredient) {
  return {
    raw: item.raw,
    quantity: item.quantity,
    name: item.name,
    ...(Object.hasOwn(item, "pluralName") ? { pluralName: item.pluralName } : {}),
    notes: item.notes
  };
}

function stableIngredients(document: EditableDocument) {
  const result = new Map<string, Ingredient>();
  document.recipe.ingredientGroups.forEach((group, groupIndex) => {
    const groupIdentity = group.displayIndex ?? groupIndex;
    group.items.forEach((item, itemIndex) => {
      const identity = item.displayIndex ?? itemIndex;
      const key = `${groupIdentity}:${identity}`;
      if (result.has(key)) {
        throw new Error("Duplicate stable ingredient display identity.");
      }
      result.set(key, item);
    });
  });
  return result;
}

export function validateRecipeEditingPairs(base: EditableDocument | null, candidate: EditableDocument) {
  const originalItems = base === null ? new Map<string, Ingredient>() : stableIngredients(base);
  for (const [identity, item] of stableIngredients(candidate)) {
    const original = originalItems.get(identity);
    if (original !== undefined && sameValue(ingredientTuple(original), ingredientTuple(item))) {
      continue;
    }
    if (item.raw !== ingredientText(item)
      || (item.quantity !== null && item.quantity.raw !== quantityText(item.quantity))) {
      throw new Error(`ingredient ${identity}: changed tuple has stale raw/parsed wording.`);
    }
  }
  assertChangedQuantity(base?.recipe.servings, candidate.recipe.servings, "servings");
  for (const key of ["prep", "cook", "rest", "total"] as const) {
    assertDuration(base?.recipe.times[key], candidate.recipe.times[key], candidate.locale, key);
  }
  assertDuration(base?.recipe.times.custom?.duration, candidate.recipe.times.custom?.duration,
    candidate.locale, "custom");
  const nutrition = "nutrition" in candidate.recipe ? candidate.recipe.nutrition : undefined;
  const originalNutrition = base !== null && "nutrition" in base.recipe ? base.recipe.nutrition : undefined;
  if (!sameValue(originalNutrition, nutrition) && nutrition != null) {
    for (const [field, amount] of [
      ["calories", nutrition.calories], ["servingSize", nutrition.servingSize]
    ] as const) {
      const unchanged = sameValue(originalNutrition?.[field], amount)
        && (field === "calories" || originalNutrition?.servingUnit === nutrition.servingUnit);
      if (unchanged) {
        continue;
      }
      if (amount !== null && amount.value !== undefined && amount.raw !== String(amount.value)) {
        throw new Error("nutrition: changed tuple has stale raw/value.");
      }
      if (field === "servingSize" && amount !== null && amount.value === undefined && nutrition.servingUnit !== null) {
        throw new Error("nutrition: raw-only serving size must clear stale structured unit.");
      }
    }
  }
}

function assertDuration(
  base: Duration | null | undefined,
  candidate: Duration | null | undefined,
  locale: Locale,
  field: string
) {
  if (sameValue(base, candidate) || candidate == null || candidate.minutes === null) {
    return;
  }
  if (candidate.raw !== editDuration(candidate.minutes, locale).raw) {
    throw new Error(`${field}: changed duration has stale raw/minutes.`);
  }
}

export function acceptPublicDates<T extends EditableDocument>(
  base: EditableDocument | null,
  candidate: T,
  acceptedAt: string
): T {
  if (!z.string().datetime({ offset: true }).safeParse(acceptedAt).success) {
    throw new Error("Public acceptance requires a factual ISO timestamp.");
  }
  if (base !== null && base.modifiedAt !== null && Date.parse(acceptedAt) < Date.parse(base.modifiedAt)) {
    throw new Error("Public acceptance date precedes accepted base.");
  }
  if (base !== null && base.publishedAt !== null && Date.parse(acceptedAt) < Date.parse(base.publishedAt)) {
    throw new Error("Public acceptance date precedes first publication.");
  }
  if (base !== null && sameValue(
    { ...base, publishedAt: null, modifiedAt: null },
    { ...candidate, publishedAt: null, modifiedAt: null }
  )) {
    return { ...candidate, publishedAt: base.publishedAt, modifiedAt: base.modifiedAt };
  }
  return {
    ...candidate,
    publishedAt: base?.publishedAt ?? (base === null ? acceptedAt : null),
    modifiedAt: acceptedAt
  };
}

export function initializeAuthoredEditingIndexes(document: AuthoredRecipeDocumentV2) {
  return {
    ...document,
    recipe: {
      ...document.recipe,
      ...(Object.hasOwn(document.recipe, "equipment") ? {
        equipment: document.recipe.equipment === null ? null : document.recipe.equipment?.map((item, index) => ({
          ...item, displayIndex: item.displayIndex ?? index
        }))
      } : {}),
      ingredientGroups: document.recipe.ingredientGroups.map((group, groupIndex) => ({
        ...group, displayIndex: group.displayIndex ?? groupIndex,
        items: group.items.map((item, index) => ({ ...item, displayIndex: item.displayIndex ?? index }))
      })),
      instructionGroups: document.recipe.instructionGroups.map((group, groupIndex) => ({
        ...group, displayIndex: group.displayIndex ?? groupIndex,
        steps: group.steps.map((step, index) => ({ ...step, displayIndex: step.displayIndex ?? index }))
      }))
    }
  };
}
