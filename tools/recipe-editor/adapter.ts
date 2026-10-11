import { isDeepStrictEqual } from "node:util";
import {
  editDuration, editIngredientQuantity, editQuantity, ingredientText,
  nextDisplayIndex, rawOnlyDuration, rawOnlyIngredient, rawOnlyQuantity
} from "../../src/content/recipe-editing";
import {
  authoredRecipeDocumentV2Schema, importedRecipeDocumentV2Schema,
  type Locale, type Quantity
} from "../../src/content/schema";
import {
  allocationSchema, draftDocumentSchema, EditorError, isImported,
  type Allocations, type DraftDocument, type DraftIngredient,
  type FieldIssue, type IngredientForm, type RecipeForm, type TimeForm
} from "./model";

export type ApprovedCategory = {
  identity: string;
  locale: Locale;
  name: string;
  slug: string;
  sourceId: string | null;
  sourceTaxonomyId: string | null;
  sourceSlug: string;
};
const nullable = (value: string) => value === "" ? null : value;
const entryKey = (entry: { displayIndex?: number }, position: number) => String(entry.displayIndex ?? position);
const same = isDeepStrictEqual;

function tupleContent<T extends { retainedText?: IngredientForm["retainedText"] }>(input: T) {
  const content = { ...input };
  delete content.retainedText;
  return content;
}
function sameTuple<T extends { retainedText?: IngredientForm["retainedText"] }>(previous: T | undefined, input: T) {
  return previous !== undefined && same(tupleContent(previous), tupleContent(input));
}
function ingredientGroupContent(group: RecipeForm["ingredientGroups"][number] | undefined) {
  return group === undefined ? undefined : { ...group, items: group.items.map(tupleContent) };
}

function amount(quantity: Quantity | null) {
  if (quantity?.value !== undefined) {
    return String(quantity.value);
  }
  return quantity?.min !== undefined ? `${quantity.min}–${quantity.max}` : "";
}
function timeForm(duration: { raw: string; minutes: number | null } | null): TimeForm {
  return duration === null
    ? { mode: "none", minutes: "", raw: "" }
    : { mode: duration.minutes === null ? "text" : "minutes", minutes: String(duration.minutes ?? ""), raw: duration.raw };
}
export function documentToForm(document: DraftDocument, categories: readonly ApprovedCategory[]): RecipeForm {
  return {
    title: document.title,
    description: document.description ?? "",
    notes: document.recipe.notes ?? "",
    servings: {
      mode: document.recipe.servings === null ? "none"
        : amount(document.recipe.servings) === "" ? "text" : "structured",
      amount: amount(document.recipe.servings),
      unit: document.recipe.servings?.unit ?? "",
      raw: document.recipe.servings?.raw ?? ""
    },
    times: {
      prep: timeForm(document.recipe.times.prep), cook: timeForm(document.recipe.times.cook),
      rest: timeForm(document.recipe.times.rest), total: timeForm(document.recipe.times.total),
      custom: timeForm(document.recipe.times.custom?.duration ?? null),
      customLabel: document.recipe.times.custom?.label ?? ""
    },
    ingredientGroups: document.recipe.ingredientGroups.map((group, groupPosition) => ({
      key: entryKey(group, groupPosition), name: group.name ?? "",
      items: group.items.map((item, itemPosition) => ({
        key: entryKey(item, itemPosition),
        mode: amount(item.quantity) === "" && (item.raw !== "" || item.name !== "") ? "text" : "structured",
        amount: amount(item.quantity), unit: item.quantity?.unit ?? "", name: item.name,
        plural: item.pluralName ?? "", notes: item.notes ?? "", raw: item.raw
      }))
    })),
    instructionGroups: document.recipe.instructionGroups.map((group, groupPosition) => ({
      key: entryKey(group, groupPosition), name: group.name ?? "",
      steps: group.steps.map((step, stepPosition) => ({
        key: entryKey(step, stepPosition), text: step.text, photo: "mediaId" in step ? step.mediaId : null
      }))
    })),
    equipment: (document.recipe.equipment ?? []).map((item, position) => ({
      key: entryKey(item, position), name: item.name, amount: item.amount ?? "", notes: item.notes ?? ""
    })),
    categoryIds: isImported(document)
      ? document.taxonomies.filter((item) => item.scope === "editorial" && item.taxonomy === "category")
        .map((item) => {
          const category = categories.find((approved) => approved.locale === document.locale
            && approved.sourceTaxonomyId === item.sourceTaxonomyId && approved.sourceId === item.sourceId);
          if (category === undefined) {
            throw new EditorError(422, "Cette catégorie n'est pas une identité approuvée de l'essai.");
          }
          return category.identity;
        })
      : document.categories.map((item) => {
        const category = categories.find((approved) => approved.locale === document.locale
          && approved.slug === item.slug && approved.name === item.name);
        if (category === undefined) {
          throw new EditorError(422, "Cette catégorie n'est pas approuvée pour cette langue.");
        }
        return category.identity;
      }),
    mediaAlts: isImported(document) ? document.media.map((media) => ({ key: media.id, alt: media.alt ?? "" })) : []
  };
}

export function initialAllocations(document: DraftDocument): Allocations {
  return {
    ingredientGroups: document.recipe.ingredientGroups.map((group, position) => Number(entryKey(group, position))),
    ingredientItems: Object.fromEntries(document.recipe.ingredientGroups.map((group, position) => [
      entryKey(group, position), group.items.map((item, itemPosition) => Number(entryKey(item, itemPosition)))
    ])),
    instructionGroups: document.recipe.instructionGroups.map((group, position) => Number(entryKey(group, position))),
    instructionSteps: Object.fromEntries(document.recipe.instructionGroups.map((group, position) => [
      entryKey(group, position), group.steps.map((step, stepPosition) => Number(entryKey(step, stepPosition)))
    ])),
    equipment: (document.recipe.equipment ?? []).map((item, position) => Number(entryKey(item, position)))
  };
}
function allocate(registry: number[]) {
  const result = nextDisplayIndex(registry.map((displayIndex) => ({ displayIndex })));
  registry.push(result);
  return result;
}
function uniqueKeys(entries: readonly { key: string }[], field: string) {
  if (new Set(entries.map((item) => item.key)).size !== entries.length) {
    throw new EditorError(422, "Deux lignes ont la même identité. Rechargez la version enregistrée.", [
      { field, code: "contract", message: "Ces lignes ne peuvent pas être enregistrées ensemble." }
    ]);
  }
}
function existingOrNew<T>(entries: readonly T[], getKey: (entry: T, position: number) => string, key: string, field: string) {
  const entry = entries.find((item, position) => getKey(item, position) === key);
  if (entry === undefined && !key.startsWith("new-")) {
    throw new EditorError(422, "Une ligne a changé d'identité. Rechargez sans écraser votre texte.", [
      { field, code: "contract", message: "La ligne n'appartient pas à cette version." }
    ]);
  }
  return entry;
}
export function parseAmount(value: string): number | { min: number; max: number } | null {
  const decimal = "\\d+(?:[.,]\\d+)?";
  const match = new RegExp(`^(${decimal})(?:\\s*[–-]\\s*(${decimal}))?$`, "u").exec(value.trim());
  if (match === null) {
    return null;
  }
  const min = Number(match[1]!.replace(",", "."));
  const max = match[2] === undefined ? undefined : Number(match[2].replace(",", "."));
  if (!Number.isFinite(min) || min <= 0 || (max !== undefined && (!Number.isFinite(max) || max < min))) {
    return null;
  }
  return max === undefined ? min : { min, max };
}

function changedIngredient(item: DraftIngredient, form: IngredientForm, field: string, issues: FieldIssue[]) {
  if (form.mode === "text") {
    return rawOnlyIngredient(item, form.raw);
  }
  const parsed = parseAmount(form.amount);
  const candidate = { ...item, name: form.name, notes: nullable(form.notes) };
  if (form.plural === "") {
    delete candidate.pluralName;
  } else {
    candidate.pluralName = form.plural;
  }
  if (parsed === null || form.name === "") {
    issues.push({ field: `${field}.amount`, code: "number",
      message: "Indiquez une quantité positive (ex. 2, 0,5 ou 1–2) et un nom, ou choisissez Texte libre. Le brouillon conserve votre saisie." });
    return rawOnlyIngredient(candidate, [form.amount, form.unit, form.name, form.notes].filter(Boolean).join(" "));
  }
  const coherent = editIngredientQuantity(candidate, parsed, nullable(form.unit));
  return { ...coherent, raw: ingredientText(coherent) };
}
function changedTime(form: TimeForm, field: string, issues: FieldIssue[], locale: Locale) {
  if (form.mode === "none") {
    return null;
  }
  if (form.mode === "text") {
    return form.raw === "" ? { raw: "", minutes: null } : rawOnlyDuration(form.raw);
  }
  const minutes = /^\d+$/u.test(form.minutes) ? Number(form.minutes) : Number.NaN;
  if (!Number.isSafeInteger(minutes) || minutes < 0) {
    issues.push({ field, code: "number", message: "Indiquez des minutes entières (0 est permis), ou choisissez Texte libre. Aucune durée n'est devinée." });
    return { raw: form.minutes, minutes: null };
  }
  return editDuration(minutes, locale);
}

export function applyForm(options: {
  document: DraftDocument;
  previousForm: RecipeForm;
  form: RecipeForm;
  allocations: Allocations;
  previousIssues: readonly FieldIssue[];
  categories: readonly ApprovedCategory[];
}) {
  const { document, previousForm, form, categories } = options;
  const allocations = structuredClone(options.allocations);
  const issues: FieldIssue[] = [];
  const retainIssues = (prefix: string) => issues.push(...options.previousIssues.filter((issue) =>
    issue.field === prefix || issue.field.startsWith(`${prefix}.`)));
  const notices: string[] = [];
  uniqueKeys(form.ingredientGroups, "ingredientGroups");
  uniqueKeys(form.instructionGroups, "instructionGroups");
  uniqueKeys(form.equipment, "equipment");

  const editingDocument = structuredClone(document);
  editingDocument.recipe.ingredientGroups.forEach((group, position) => {
    const requested = form.ingredientGroups.find((entry) => entry.key === entryKey(group, position));
    const previous = previousForm.ingredientGroups.find((entry) => entry.key === entryKey(group, position));
    if (requested !== undefined && (!same(ingredientGroupContent(requested), ingredientGroupContent(previous))
      || form.ingredientGroups.indexOf(requested) !== position)) {
      group.displayIndex ??= position;
      group.items.forEach((item, itemPosition) => { item.displayIndex ??= itemPosition; });
    }
  });
  editingDocument.recipe.instructionGroups.forEach((group, position) => {
    const requested = form.instructionGroups.find((entry) => entry.key === entryKey(group, position));
    const previous = previousForm.instructionGroups.find((entry) => entry.key === entryKey(group, position));
    if (requested !== undefined && (!same(requested, previous)
      || form.instructionGroups.indexOf(requested) !== position)) {
      group.displayIndex ??= position;
      group.steps.forEach((step, stepPosition) => { step.displayIndex ??= stepPosition; });
    }
  });
  if (!same(form.equipment, previousForm.equipment)) {
    editingDocument.recipe.equipment?.forEach((item, position) => { item.displayIndex ??= position; });
  }
  const ingredientGroups = form.ingredientGroups.map((group) => {
    const prefix = `ingredient:${group.key}`;
    const original = existingOrNew(editingDocument.recipe.ingredientGroups, entryKey, group.key, prefix);
    const oldForm = previousForm.ingredientGroups.find((entry) => entry.key === group.key);
    const displayIndex = original === undefined ? allocate(allocations.ingredientGroups)
      : original.displayIndex ?? Number(group.key);
    const used = allocations.ingredientItems[String(displayIndex)] ?? [];
    allocations.ingredientItems[String(displayIndex)] = used;
    uniqueKeys(group.items, prefix);
    const items = group.items.map((item) => {
      const field = `${prefix}:${item.key}`;
      const old = existingOrNew(original?.items ?? [], entryKey, item.key, field);
      const oldInput = oldForm?.items.find((entry) => entry.key === item.key);
      const initial: DraftIngredient = old ?? {
        displayIndex: allocate(used), raw: "", quantity: null, name: "", notes: null
      };
      if (sameTuple(oldInput, item)) {
        retainIssues(field);
        return initial;
      }
      if (item.mode === "text") {
        notices.push("Texte conservé mot pour mot : cet ingrédient n'est pas multipliable.");
      }
      return changedIngredient(initial, item, field, issues);
    });
    return {
      ...(original ?? { displayIndex, name: null, items: [] }),
      name: group.name === oldForm?.name ? original?.name ?? null : nullable(group.name),
      items
    };
  });
  const instructionGroups = form.instructionGroups.map((group) => {
    const prefix = `instruction:${group.key}`;
    const original = existingOrNew(editingDocument.recipe.instructionGroups, entryKey, group.key, prefix);
    const oldForm = previousForm.instructionGroups.find((entry) => entry.key === group.key);
    const displayIndex = original === undefined ? allocate(allocations.instructionGroups)
      : original.displayIndex ?? Number(group.key);
    const used = allocations.instructionSteps[String(displayIndex)] ?? [];
    allocations.instructionSteps[String(displayIndex)] = used;
    uniqueKeys(group.steps, prefix);
    const steps = group.steps.map((step) => {
      const old = existingOrNew(original?.steps ?? [], entryKey, step.key, `${prefix}:${step.key}`);
      const oldPhoto = old !== undefined && "mediaId" in old ? old.mediaId : null;
      if (step.photo !== oldPhoto) {
        throw new EditorError(422, "L'ajout ou le remplacement de photos n'est pas disponible dans cet essai.");
      }
      return old === undefined
        ? { displayIndex: allocate(used), text: step.text, ...(isImported(document) ? { mediaId: null } : {}) }
        : { ...old, text: step.text };
    });
    return {
      ...(original ?? { displayIndex, name: null, steps: [] }),
      name: group.name === oldForm?.name ? original?.name ?? null : nullable(group.name),
      steps
    };
  });
  const equipment = form.equipment.map((item) => {
    const old = existingOrNew(editingDocument.recipe.equipment ?? [], entryKey, item.key, "equipment");
    const oldInput = previousForm.equipment.find((entry) => entry.key === item.key);
    return same(oldInput, item) && old !== undefined ? old : {
      ...(old ?? { displayIndex: allocate(allocations.equipment) }),
      name: item.name, amount: nullable(item.amount), notes: nullable(item.notes)
    };
  });

  const times = { ...document.recipe.times };
  for (const field of ["prep", "cook", "rest", "total", "custom"] as const) {
    const prefix = `times.${field}`;
    if (sameTuple(previousForm.times[field], form.times[field])) {
      retainIssues(prefix);
      continue;
    }
    const duration = changedTime(form.times[field], prefix, issues, document.locale);
    if (field === "custom") {
      times.custom = duration === null ? null : { label: nullable(form.times.customLabel), duration };
    } else {
      times[field] = duration;
    }
    if (form.times[field].mode === "text") {
      notices.push("Durée conservée en texte libre : aucune minute n'est déduite.");
    }
  }
  if (times.custom !== null && form.times.customLabel !== previousForm.times.customLabel) {
    times.custom = { ...times.custom, label: nullable(form.times.customLabel) };
  }
  let servings = document.recipe.servings;
  if (!sameTuple(previousForm.servings, form.servings)) {
    if (form.servings.mode === "none") {
      servings = null;
    } else if (form.servings.mode === "text") {
      servings = form.servings.raw === "" ? null : rawOnlyQuantity(form.servings.raw);
      notices.push("Portions en texte libre : elles ne sont pas multipliables.");
    } else {
      const parsed = parseAmount(form.servings.amount);
      if (parsed === null) {
        issues.push({ field: "servings", code: "number", message: "Indiquez des portions positives ou choisissez Texte libre." });
        servings = form.servings.amount === "" ? null : rawOnlyQuantity(form.servings.amount);
      } else {
        servings = editQuantity(parsed, nullable(form.servings.unit));
      }
    }
  } else {
    retainIssues("servings");
  }
  const selectedCategories = form.categoryIds.map((identity) => {
    const category = categories.find((approved) => approved.identity === identity && approved.locale === document.locale);
    if (category === undefined || new Set(form.categoryIds).size !== form.categoryIds.length) {
      throw new EditorError(422, "Choisissez uniquement les catégories existantes de cette langue.", [
        { field: "categories", code: "category", message: "Cette sélection n'est pas une catégorie approuvée." }
      ]);
    }
    return category;
  });
  const categoryChanged = !same(form.categoryIds, previousForm.categoryIds);
  const selected = new Set(form.categoryIds);
  const taxonomies = isImported(document) && categoryChanged
    ? [
      ...document.taxonomies.filter((item) => item.scope !== "editorial" || item.taxonomy !== "category"
        || selected.has(`${document.locale}:${item.sourceTaxonomyId}`)),
      ...selectedCategories.filter((category) => !previousForm.categoryIds.includes(category.identity)).map((category) => ({
        scope: "editorial" as const, taxonomy: "category",
        name: category.name, slug: category.sourceSlug, sourceId: category.sourceId, sourceTaxonomyId: category.sourceTaxonomyId
      }))
    ] : isImported(document) ? document.taxonomies : undefined;
  if (form.mediaAlts.length !== previousForm.mediaAlts.length
    || new Set(form.mediaAlts.map((item) => item.key)).size !== form.mediaAlts.length) {
    throw new EditorError(422, "Les photos existantes doivent être conservées.");
  }
  const media = isImported(document) ? document.media.map((asset) => {
    const alt = form.mediaAlts.find((item) => item.key === asset.id);
    const old = previousForm.mediaAlts.find((item) => item.key === asset.id);
    if (alt === undefined) {
      throw new EditorError(422, "Une photo existante manque dans le formulaire.");
    }
    return same(alt, old) ? asset : { ...asset, alt: nullable(alt.alt) };
  }) : undefined;
  const candidate = draftDocumentSchema.parse({
    ...document,
    title: form.title === previousForm.title ? document.title : form.title,
    description: form.description === previousForm.description ? document.description : nullable(form.description),
    recipe: {
      ...document.recipe,
      notes: form.notes === previousForm.notes ? document.recipe.notes : nullable(form.notes),
      servings, times, ingredientGroups, instructionGroups,
      ...(!same(form.equipment, previousForm.equipment) ? { equipment } : {})
    },
    ...(isImported(document) ? { taxonomies, media } : {
      categories: categoryChanged ? selectedCategories.map(({ name, slug }) => ({ name, slug })) : document.categories
    })
  });
  assertOrdinaryLocks(document, candidate);
  return { document: candidate, allocations: allocationSchema.parse(allocations), issues, notices: [...new Set(notices)] };
}

const present = (object: object, field: string, value: unknown) => ({ present: Object.hasOwn(object, field), value });
export function protectedFacts(document: DraftDocument, dates = true) {
  return {
    schemaVersion: document.schemaVersion, kind: document.kind, id: document.id, locale: document.locale,
    slug: document.slug, translationGroupId: document.translationGroupId,
    source: document.source, origin: present(document, "origin", document.origin),
    redirectFrom: document.redirectFrom,
    ...(dates ? { publishedAt: document.publishedAt, modifiedAt: document.modifiedAt } : {}),
    seo: document.seo,
    nutrition: present(document.recipe, "nutrition", document.recipe.nutrition),
    advanced: present(document.recipe, "servingsAdvanced", document.recipe.servingsAdvanced),
    advancedEnabled: present(document.recipe, "servingsAdvancedEnabled", document.recipe.servingsAdvancedEnabled),
    ...(isImported(document) ? {
      editorial: document.editorial,
      nonCategories: document.taxonomies.filter((item) => item.scope !== "editorial" || item.taxonomy !== "category"),
      heroMediaId: document.recipe.heroMediaId,
      media: document.media.map((asset) => ({
        id: asset.id, sourceId: asset.sourceId, path: asset.path, width: asset.width, height: asset.height
      }))
    } : {})
  };
}
export function assertOrdinaryLocks(base: DraftDocument, candidate: DraftDocument, dates = true) {
  if (!same(protectedFacts(base, dates), protectedFacts(candidate, dates))) {
    throw new EditorError(422, "Les identités, adresses, dates et informations protégées doivent rester inchangées.", [
      { field: "form", code: "contract", message: "Cette modification dépasse le formulaire ordinaire." }
    ]);
  }
}
export function restoreDocument(historical: DraftDocument, current: DraftDocument) {
  const document = draftDocumentSchema.parse({
    ...historical, id: current.id, locale: current.locale, slug: current.slug,
    translationGroupId: current.translationGroupId, source: current.source,
    redirectFrom: current.redirectFrom,
    publishedAt: current.publishedAt, modifiedAt: current.modifiedAt,
    ...(Object.hasOwn(current, "origin") ? { origin: current.origin } : {})
  });
  if (!Object.hasOwn(current, "origin")) {
    delete document.origin;
  }
  assertOrdinaryLocks(current, document);
  return document;
}

export function completeDocument(document: DraftDocument) {
  return isImported(document)
    ? importedRecipeDocumentV2Schema.parse(document)
    : authoredRecipeDocumentV2Schema.parse(document);
}
export function completeIssues(document: DraftDocument): FieldIssue[] {
  const result = isImported(document)
    ? importedRecipeDocumentV2Schema.safeParse(document)
    : authoredRecipeDocumentV2Schema.safeParse(document);
  const fields = new Set(result.success ? [] : result.error.issues.map((issue) => {
    const path = issue.path.map(String).join(".");
    if (path === "title") {
      return "title";
    }
    if (path.startsWith("recipe.ingredientGroups")) {
      const groupPosition = Number(issue.path[2]);
      const itemPosition = Number(issue.path[4]);
      const group = document.recipe.ingredientGroups[groupPosition];
      const item = group?.items[itemPosition];
      if (group !== undefined && item !== undefined) {
        return `ingredient:${entryKey(group, groupPosition)}:${entryKey(item, itemPosition)}.${amount(item.quantity) === "" ? "raw" : "name"}`;
      }
      return "ingredientGroups";
    }
    if (path.startsWith("recipe.instructionGroups")) {
      const groupPosition = Number(issue.path[2]);
      const stepPosition = Number(issue.path[4]);
      const group = document.recipe.instructionGroups[groupPosition];
      const step = group?.steps[stepPosition];
      if (group !== undefined && step !== undefined) {
        return `instruction:${entryKey(group, groupPosition)}:${entryKey(step, stepPosition)}.text`;
      }
      return "instructionGroups";
    }
    if (path.startsWith("media")) {
      return "instructionGroups";
    }
    if (path.startsWith("recipe.times")) {
      return `times.${String(issue.path[2] ?? "prep")}`;
    }
    if (path.startsWith("recipe.equipment")) {
      const position = Number(issue.path[2]);
      const item = document.recipe.equipment?.[position];
      if (item !== undefined) {
        return `equipment-${entryKey(item, position)}-name`;
      }
      return "equipment";
    }
    return "form";
  }));
  if (document.title.trim() === "") {
    fields.add("title");
  }
  document.recipe.ingredientGroups.forEach((group, groupPosition) => group.items.forEach((item, position) => {
    if (item.raw.trim() === "" || item.name.trim() === "") {
      fields.add(`ingredient:${entryKey(group, groupPosition)}:${entryKey(item, position)}.${amount(item.quantity) === "" ? "raw" : "name"}`);
    }
  }));
  document.recipe.instructionGroups.forEach((group, groupPosition) => group.steps.forEach((step, position) => {
    if (step.text.trim() === "") {
      fields.add(`instruction:${entryKey(group, groupPosition)}:${entryKey(step, position)}.text`);
    }
  }));
  return [...fields].slice(0, 128).map((field) => ({
    field, code: "incomplete",
    message: field === "title" ? "Donnez un titre à la recette."
      : field === "ingredientGroups" || field.startsWith("ingredient:") ? "Renseignez cet ingrédient, avec au moins une ligne par groupe."
      : field === "instructionGroups" || field.startsWith("instruction:") ? "Renseignez cette étape et conservez les illustrations existantes."
      : field === "equipment" || field.startsWith("equipment-") ? "Renseignez le nom de chaque matériel ajouté."
      : field.startsWith("times.") ? "Renseignez cette durée ou choisissez Non précisé."
      : "Complétez les champs avant l'aperçu ou la simulation."
  }));
}

export function savedForm(
  input: RecipeForm,
  document: DraftDocument,
  categories: readonly ApprovedCategory[],
  inputIssues: readonly FieldIssue[]
) {
  const form = documentToForm(document, categories);
  const issues = inputIssues.map((issue) => ({ ...issue }));
  input.ingredientGroups.forEach((group, groupPosition) => group.items.forEach((item, itemPosition) => {
    const actualGroup = form.ingredientGroups[groupPosition]!;
    const actualItem = actualGroup.items[itemPosition]!;
    const before = `ingredient:${group.key}:${item.key}`;
    const after = `ingredient:${actualGroup.key}:${actualItem.key}`;
    const invalid = issues.filter((issue) => issue.field.startsWith(`${before}.`));
    if (item.retainedText !== undefined) {
      actualItem.retainedText = item.retainedText;
    }
    if (invalid.length > 0) {
      actualGroup.items[itemPosition] = { ...item, key: actualItem.key };
      for (const issue of invalid) {
        issue.field = `${after}${issue.field.slice(before.length)}`;
      }
    }
  }));
  for (const field of ["prep", "cook", "rest", "total", "custom"] as const) {
    if (input.times[field].retainedText !== undefined) {
      form.times[field].retainedText = input.times[field].retainedText;
    }
    if (issues.some((issue) => issue.field === `times.${field}`)) {
      form.times[field] = input.times[field];
    }
  }
  if (issues.some((issue) => issue.field === "servings")) {
    form.servings = input.servings;
  }
  if (input.servings.retainedText !== undefined) {
    form.servings.retainedText = input.servings.retainedText;
  }
  return { form, issues };
}

export function validateStoredForm(
  document: DraftDocument,
  form: RecipeForm,
  inputIssues: readonly FieldIssue[],
  categories: readonly ApprovedCategory[],
  previous: RecipeForm | null
) {
  const expected = documentToForm(document, categories);
  const fail = (): never => {
    throw new EditorError(422, "Le formulaire enregistré ou son erreur ne correspond pas exactement à son document privé.");
  };
  const retain = <T extends {
    mode: string;
    raw: string;
    retainedText?: { kind: "text-mode-recovery"; raw: string; baseRaw: string };
  }>(derived: T, input: T, old: T | undefined) => {
    if (input.retainedText !== undefined) {
      if (previous === null || input.mode === "text"
        || !same(input.retainedText, old?.retainedText) && input.retainedText.baseRaw !== (old?.raw ?? "")) {
        fail();
      }
      derived.retainedText = input.retainedText;
    }
  };
  expected.ingredientGroups.forEach((group) => group.items.forEach((item) => {
    const input = form.ingredientGroups.find((entry) => entry.key === group.key)?.items.find((entry) => entry.key === item.key);
    if (input !== undefined) {
      const old = previous?.ingredientGroups.find((entry) => entry.key === group.key)?.items.find((entry) => entry.key === item.key);
      retain(item, input, old);
    }
  }));
  for (const key of ["prep", "cook", "rest", "total", "custom"] as const) {
    retain(expected.times[key], form.times[key], previous?.times[key]);
  }
  retain(expected.servings, form.servings, previous?.servings);
  const seen = new Set<string>();
  for (const issue of inputIssues) {
    if (previous === null || issue.code !== "number" || seen.has(issue.field)) {
      fail();
    }
    seen.add(issue.field);
    const ingredient = /^ingredient:(\d+):(\d+)\.amount$/u.exec(issue.field);
    const derived: FieldIssue[] = [];
    if (ingredient !== null) {
      const groupPosition = expected.ingredientGroups.findIndex((group) => group.key === ingredient[1]);
      const group = expected.ingredientGroups[groupPosition];
      const itemPosition = group?.items.findIndex((item) => item.key === ingredient[2]) ?? -1;
      const input = form.ingredientGroups.find((entry) => entry.key === ingredient[1])?.items
        .find((item) => item.key === ingredient[2]);
      const item = document.recipe.ingredientGroups[groupPosition]?.items[itemPosition];
      const old = previous!.ingredientGroups.find((entry) => entry.key === ingredient[1])?.items
        .find((entry) => entry.key === ingredient[2]);
      if (input === undefined || item === undefined || input.mode !== "structured" || input.raw !== (old?.raw ?? "")) {
        fail();
      }
      const reconstructed = changedIngredient(item!, input!, issue.field.slice(0, -".amount".length), derived);
      if (!same(reconstructed, item)) {
        fail();
      }
      expected.ingredientGroups[groupPosition]!.items[itemPosition] = input!;
    } else if (issue.field === "servings") {
      if (form.servings.mode !== "structured" || parseAmount(form.servings.amount) !== null
        || form.servings.raw !== previous!.servings.raw) {
        fail();
      }
      const reconstructed = form.servings.amount === "" ? null : rawOnlyQuantity(form.servings.amount);
      if (!same(reconstructed, document.recipe.servings)) {
        fail();
      }
      derived.push({ field: "servings", code: "number", message: "Indiquez des portions positives ou choisissez Texte libre." });
      expected.servings = form.servings;
    } else {
      const field = (["prep", "cook", "rest", "total", "custom"] as const).find((key) => issue.field === `times.${key}`);
      if (field === undefined) {
        fail();
      }
      const input = form.times[field!];
      if (input.mode !== "minutes" || input.raw !== previous!.times[field!].raw) {
        fail();
      }
      const reconstructed = changedTime(input, issue.field, derived, document.locale);
      const duration = field === "custom" ? document.recipe.times.custom?.duration : document.recipe.times[field!];
      if (!same(reconstructed, duration)) {
        fail();
      }
      expected.times[field!] = input;
    }
    if (derived.length !== 1 || !same(derived[0], issue)) {
      fail();
    }
  }
  if (!same(expected, form)) {
    fail();
  }
}
