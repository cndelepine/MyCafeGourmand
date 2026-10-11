import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  loadRecipeDocumentTree,
  validateNormalizedRecipeCatalog
} from "./catalog";
import { getCategoryCatalog } from "./categories";
import { pathMatchesFileDescriptor, sameFileSystemIdentity } from "./file-system-identity";
import { parseJsonAtBoundary } from "./json-boundary";
import { getCanonicalRecipePath } from "./recipe-path";
import {
  authoredRecipeDocumentV2Schema,
  importedRecipeDocumentV2Schema,
  localeSchema,
  normalizeRecipeDocument,
  persistedRecipeDocumentSchema,
  recipeContentLimits,
  recipeOriginSchema,
  redirectFromPathSchema,
  wordpressRecipeRecordV1Schema,
  type ImportedRecipeDocumentV2,
  type PersistedRecipeDocument,
  type WordPressRecipeRecordV1
} from "./schema";
import { compareCodeUnits } from "./sort";
import { localPathKey, validateRecipeFileSlug } from "./url-path";
import { validateNormalizedRecipeDisplayText, validatePublicContentBehavior } from "./validation";
import { validateRecipeEditingPairs } from "./recipe-editing";
import type { EditorialPageRecord } from "./editorial-schema";
import type { GalleryRecord } from "./gallery-schema";

export const recipePublicationIndexPath = "content/recipe-publication-index.json";
const text = z.string().min(1).max(recipeContentLimits.maxStringLength);
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const revision = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u);
const entryIdentity = {
  id: text,
  locale: localeSchema,
  slug: text,
  origin: recipeOriginSchema.nullable()
};
const indexEntrySchema = z.discriminatedUnion("state", [
  z.strictObject({ ...entryIdentity, state: z.literal("original"), origin: recipeOriginSchema }),
  z.strictObject({
    ...entryIdentity, state: z.literal("export"), path: text, sha256: digest, revisionId: revision
  })
]);

function sortedUniqueIssues(
  entries: readonly { locale: string; id: string }[],
  context: z.RefinementCtx
) {
  const ids = new Set<string>();
  let previous: string | undefined;
  for (const [index, entry] of entries.entries()) {
    const key = `${entry.locale}\0${entry.id}`;
    if (ids.has(entry.id) || (previous !== undefined && previous >= key)) {
      context.addIssue({ code: "custom", message: "Entries must be locale/ID sorted and unique.", path: ["entries", index] });
    }
    ids.add(entry.id);
    previous = key;
  }
}

export const recipePublicationIndexSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal("recipe-publication-index"),
  entries: z.array(indexEntrySchema).max(recipeContentLimits.maxCatalogRecords)
}).superRefine((index, context) => sortedUniqueIssues(index.entries, context));

export const recipeOriginalInventorySchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal("recipe-original-inventory"),
  entries: z.array(z.strictObject({
    ...entryIdentity,
    origin: recipeOriginSchema,
    translationGroupId: text.nullable(),
    canonicalPath: text,
    redirectFrom: z.array(redirectFromPathSchema).max(recipeContentLimits.maxRedirects),
    sourceRoute: text.nullable()
  })).max(recipeContentLimits.maxCatalogRecords)
}).superRefine((inventory, context) => sortedUniqueIssues(inventory.entries, context));

export type RecipePublicationIndex = z.infer<typeof recipePublicationIndexSchema>;
export type RecipeOriginalInventory = z.infer<typeof recipeOriginalInventorySchema>;
export type RecipePublicationSource = { readonly path: string; readonly bytes: Uint8Array };

export function publicationJson(value: unknown) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function publicationDigest(bytes: string | Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function publicationExportPath(record: { locale: string; slug: string }) {
  validateRecipeFileSlug(record.slug);
  localeSchema.parse(record.locale);
  return `content/published-recipes/${record.locale}/${record.slug}.json`;
}

function originalPath(record: { locale: string; slug: string }) {
  validateRecipeFileSlug(record.slug);
  localeSchema.parse(record.locale);
  return `content/recipes/${record.locale}/${record.slug}.json`;
}

export function parsePublicationSource(source: RecipePublicationSource): PersistedRecipeDocument {
  if (source.bytes.byteLength > recipeContentLimits.maxFileBytes) {
    throw new Error("Publication document exceeds byte bound.");
  }
  const contents = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(source.bytes);
  const document = persistedRecipeDocumentSchema.parse(parseJsonAtBoundary(contents, {
    maxDepth: recipeContentLimits.maxJsonDepth
  }));
  if (contents !== publicationJson(document)) {
    throw new Error("Publication document requires canonical two-space JSON with final LF.");
  }
  return document;
}

function assertHiddenNutritionPreserved(base: PersistedRecipeDocument, candidate: PersistedRecipeDocument) {
  assertEqual(
    { present: Object.hasOwn(base.recipe, "nutrition"), value: base.recipe.nutrition },
    { present: Object.hasOwn(candidate.recipe, "nutrition"), value: candidate.recipe.nutrition },
    "Hidden nutrition preservation changed."
  );
}

export function convertOriginalRecipe(
  original: WordPressRecipeRecordV1,
  origin: z.infer<typeof recipeOriginSchema>
): ImportedRecipeDocumentV2 {
  wordpressRecipeRecordV1Schema.parse(original);
  if (origin.id !== original.id || origin.path !== originalPath(original)) {
    throw new Error("Conversion origin identity/path mismatch.");
  }
  return importedRecipeDocumentV2Schema.parse({
    schemaVersion: 2,
    kind: original.kind,
    id: original.id,
    locale: original.locale,
    translationGroupId: original.translationGroupId,
    slug: original.slug,
    source: { system: "imported" },
    origin,
    redirectFrom: original.redirectFrom,
    title: original.title,
    description: original.description,
    publishedAt: original.source.createdAt,
    modifiedAt: original.source.modifiedAt,
    editorial: original.editorial,
    taxonomies: original.taxonomies,
    recipe: {
      ...original.recipe,
      ...(Object.hasOwn(original.recipe, "equipment") ? {
        equipment: original.recipe.equipment === null
          ? null
          : original.recipe.equipment?.map((item) => ({
            name: item.name, amount: item.amount, notes: item.notes, displayIndex: item.sourceIndex
          }))
      } : {}),
      ingredientGroups: original.recipe.ingredientGroups.map(({ sourceIndex, items, ...group }) => ({
        ...group,
        displayIndex: sourceIndex,
        items: items.map(({ sourceIndex: itemIndex, ...item }) => ({
          ...item, displayIndex: itemIndex
        }))
      })),
      instructionGroups: original.recipe.instructionGroups.map(({ sourceIndex, steps, ...group }) => ({
        ...group,
        displayIndex: sourceIndex,
        steps: steps.map(({ sourceIndex: stepIndex, ...step }) => ({
          ...step, displayIndex: stepIndex
        }))
      }))
    },
    media: original.media,
    seo: original.seo
  });
}

// This constructs evidence; admission of its exact digest is an external trust input.
export function createOriginalInventory(sources: readonly RecipePublicationSource[]): RecipeOriginalInventory {
  const originals = sources.map((source) => ({
    source, record: wordpressRecipeRecordV1Schema.parse(parsePublicationSource(source))
  }));
  validateNormalizedRecipeCatalog(originals.map(({ record }) => record));
  const routeOwners = new Map<string, number>();
  const sourceRoute = (record: WordPressRecipeRecordV1) =>
    record.source.editorialPostId === null || record.source.editorialSourceSlug === null
      ? null
      : `${record.locale === "en" ? "" : `/${record.locale}`}/${record.source.editorialSourceSlug}/`;
  for (const { record } of originals) {
    const route = sourceRoute(record);
    if (route !== null) {
      const key = localPathKey(route);
      routeOwners.set(key, (routeOwners.get(key) ?? 0) + 1);
    }
  }
  return recipeOriginalInventorySchema.parse({
    schemaVersion: 1,
    kind: "recipe-original-inventory",
    entries: originals.map(({ source, record }) => {
      if (source.path !== originalPath(record)) {
        throw new Error("Original inventory path mismatch.");
      }
      const route = sourceRoute(record);
      return {
        id: record.id,
        locale: record.locale,
        slug: record.slug,
        origin: { schemaVersion: 1, id: record.id, path: source.path, sha256: publicationDigest(source.bytes) },
        translationGroupId: record.translationGroupId,
        canonicalPath: getCanonicalRecipePath(record),
        redirectFrom: record.redirectFrom,
        sourceRoute: route !== null && routeOwners.get(localPathKey(route)) === 1 ? route : null
      };
    }).sort((left, right) => compareCodeUnits(left.locale, right.locale) || compareCodeUnits(left.id, right.id))
  });
}

export function createOriginalPublicationIndex(inventory: RecipeOriginalInventory): RecipePublicationIndex {
  return recipePublicationIndexSchema.parse({
    schemaVersion: 1,
    kind: "recipe-publication-index",
    entries: inventory.entries.map(({ id, locale, slug, origin }) => ({
      id, locale, slug, origin, state: "original"
    }))
  });
}

function assertEqual(left: unknown, right: unknown, label: string) {
  if (publicationJson(left) !== publicationJson(right)) {
    throw new Error(label);
  }
}

export function resolveRecipePublication(options: {
  readonly originals: readonly RecipePublicationSource[];
  readonly exports: readonly RecipePublicationSource[];
  readonly index: unknown;
  readonly trustedInventory: unknown;
  readonly trustedInventoryDigest: string;
  readonly priorIndex: unknown;
  readonly priorExports?: readonly RecipePublicationSource[];
  readonly trustedPublicAcceptances?: readonly {
    id: string;
    exportSha256: string;
    acceptedAt: string;
  }[];
  readonly editorial?: readonly EditorialPageRecord[];
  readonly galleries?: readonly GalleryRecord[];
}) {
  const inventory = recipeOriginalInventorySchema.parse(options.trustedInventory);
  if (publicationDigest(publicationJson(inventory)) !== options.trustedInventoryDigest) {
    throw new Error("Trusted original inventory digest mismatch.");
  }
  assertEqual(createOriginalInventory(options.originals), inventory, "Original byte/identity inventory changed.");
  const originals = new Map(options.originals.map((source) => [
    source.path, wordpressRecipeRecordV1Schema.parse(parsePublicationSource(source))
  ]));
  const index = recipePublicationIndexSchema.parse(options.index);
  const prior = recipePublicationIndexSchema.parse(options.priorIndex);
  if (options.exports.length > recipeContentLimits.maxCatalogRecords) {
    throw new Error("Export tree exceeds catalog bounds.");
  }
  const exportLocaleCounts = { en: 0, fr: 0, ru: 0 };
  const exports = new Map<string, { source: RecipePublicationSource; document: PersistedRecipeDocument }>();
  for (const source of options.exports) {
    const document = parsePublicationSource(source);
    if (document.schemaVersion !== 2 || source.path !== publicationExportPath(document) || exports.has(source.path)) {
      throw new Error("Duplicate, unsafe or mismatched export path/version.");
    }
    exportLocaleCounts[document.locale] += 1;
    if (exportLocaleCounts[document.locale] > recipeContentLimits.maxLocaleRecords) {
      throw new Error("Export tree exceeds locale bounds.");
    }
    exports.set(source.path, { source, document });
  }
  const priorExports = new Map((options.priorExports ?? []).map((source) => [source.path, source]));
  const origins = new Map(inventory.entries.map((entry) => [entry.id, entry]));
  const previous = new Map(prior.entries.map((entry) => [entry.id, entry]));
  const selected = new Set<string>();
  const documents: PersistedRecipeDocument[] = [];
  for (const entry of index.entries) {
    const original = origins.get(entry.id);
    const old = previous.get(entry.id);
    if (old !== undefined) {
      assertEqual(
        { id: entry.id, locale: entry.locale, slug: entry.slug, origin: entry.origin },
        { id: old.id, locale: old.locale, slug: old.slug, origin: old.origin },
        "Publication identity/routes cannot change."
      );
      if (old.state === "export" && entry.state !== "export") {
        throw new Error("Publication activation cannot be reversed.");
      }
      if (old.state === "export" && entry.state === "export"
        && old.revisionId === entry.revisionId && old.sha256 !== entry.sha256) {
        throw new Error("Accepted revision identity cannot be rebound to different export bytes.");
      }
    }
    if (original !== undefined) {
      assertEqual(entry.origin, original.origin, "Index origin mismatch.");
      if (entry.locale !== original.locale || entry.slug !== original.slug) {
        throw new Error("Index original ownership changed.");
      }
    } else if (entry.origin !== null || entry.state !== "export") {
      throw new Error("Unknown imported original.");
    }
    let document: PersistedRecipeDocument;
    if (entry.state === "original") {
      const record = originals.get(entry.origin.path);
      if (record === undefined) {
        throw new Error("Missing original selection.");
      }
      document = record;
    } else {
      const exported = exports.get(entry.path);
      if (exported === undefined || entry.path !== publicationExportPath(entry)
        || publicationDigest(exported.source.bytes) !== entry.sha256) {
        throw new Error("Missing or digest-mismatched activated export.");
      }
      document = exported.document;
      if (document.id !== entry.id || document.locale !== entry.locale || document.slug !== entry.slug) {
        throw new Error("Export/index identity mismatch.");
      }
      if (original !== undefined) {
        const imported = importedRecipeDocumentV2Schema.parse(document);
        assertEqual(imported.origin, original.origin, "Export origin mismatch.");
        if (imported.translationGroupId !== original.translationGroupId) {
          throw new Error("Imported translation ownership changed.");
        }
        assertEqual(imported.redirectFrom, original.redirectFrom, "Original exact historical source coverage changed.");
        if (getCanonicalRecipePath(imported) !== original.canonicalPath
          || (original.sourceRoute !== null
            && !imported.redirectFrom.some((route) => localPathKey(route) === localPathKey(original.sourceRoute!)))) {
          throw new Error("Original canonical/source route ownership changed.");
        }
        const record = originals.get(original.origin.path)!;
        let base = convertOriginalRecipe(record, original.origin);
        if (old?.state === "export") {
          const previousSource = priorExports.get(old.path);
          if (previousSource === undefined || publicationDigest(previousSource.bytes) !== old.sha256) {
            throw new Error("Trusted prior export bytes required.");
          }
          base = importedRecipeDocumentV2Schema.parse(parsePublicationSource(previousSource));
        }
        assertHiddenNutritionPreserved(base, imported);
        validateRecipeEditingPairs(base, imported);
        for (const field of ["editorial"] as const) {
          assertEqual(base[field], imported[field], "Hidden editorial preservation changed.");
        }
        for (const field of ["servingsAdvanced", "servingsAdvancedEnabled"] as const) {
          assertEqual(
            { present: Object.hasOwn(base.recipe, field), value: base.recipe[field] },
            { present: Object.hasOwn(imported.recipe, field), value: imported.recipe[field] },
            "Hidden advanced serving preservation changed."
          );
        }
        const nonCategories = (record: ImportedRecipeDocumentV2) => record.taxonomies.filter((taxonomy) =>
          taxonomy.scope !== "editorial" || taxonomy.taxonomy !== "category"
        );
        assertEqual(nonCategories(base), nonCategories(imported), "Hidden noncategory taxonomy preservation changed.");
        assertEqual(base.publishedAt, imported.publishedAt, "First public date cannot change.");
        const baseContent = { ...base, modifiedAt: null };
        const candidateContent = { ...imported, modifiedAt: null };
        if (publicationJson(baseContent) === publicationJson(candidateContent)) {
          assertEqual(base.modifiedAt, imported.modifiedAt, "No-op conversion/save cannot change public date.");
        } else {
          const acceptance = options.trustedPublicAcceptances?.find((receipt) =>
            receipt.id === imported.id && receipt.exportSha256 === entry.sha256
          );
          if (acceptance === undefined || imported.modifiedAt !== acceptance.acceptedAt
            || !z.string().datetime({ offset: true }).safeParse(acceptance.acceptedAt).success
            || (base.modifiedAt !== null && Date.parse(acceptance.acceptedAt) < Date.parse(base.modifiedAt))
            || (base.publishedAt !== null && Date.parse(acceptance.acceptedAt) < Date.parse(base.publishedAt))) {
            throw new Error("Changed public content requires trusted factual export acceptance date.");
          }
        }
        // M1 is reference-preserving. Real destructive retention/recovery remains a later gate.
        const mediaFacts = (record: ImportedRecipeDocumentV2) => record.media
          .map(({ id, path: key, sourceId, width, height }) => ({ id, key, sourceId, width, height }))
          .sort((left, right) => compareCodeUnits(left.id, right.id));
        assertEqual(mediaFacts(base), mediaFacts(imported), "Media removal/replacement requires retention recovery.");
        const references = (record: ImportedRecipeDocumentV2) => [
          ["hero", record.recipe.heroMediaId],
          ...record.recipe.instructionGroups.flatMap((group) => group.steps
            .filter((step) => step.mediaId !== null)
            .map((step) => [`${group.displayIndex}:${step.displayIndex}`, step.mediaId]))
        ].sort((left, right) => compareCodeUnits(left[0]!, right[0]!));
        assertEqual(
          references(base), references(imported),
          "Media reference removal/replacement requires retention recovery."
        );
      } else {
        const authored = authoredRecipeDocumentV2Schema.parse(document);
        if (authored.translationGroupId !== null || authored.redirectFrom.length > 0) {
          throw new Error("New recipe route/translation mutation is deferred.");
        }
        let authoredBase = null;
        if (old?.state === "export") {
          const previousSource = priorExports.get(old.path);
          if (previousSource === undefined || publicationDigest(previousSource.bytes) !== old.sha256) {
            throw new Error("Trusted prior authored export bytes required.");
          }
          authoredBase = authoredRecipeDocumentV2Schema.parse(parsePublicationSource(previousSource));
          assertHiddenNutritionPreserved(authoredBase, authored);
          assertEqual(authored.source, authoredBase.source, "Authored source identity/date cannot change.");
          assertEqual(authored.publishedAt, authoredBase.publishedAt, "First authored public date cannot change.");
        }
        validateRecipeEditingPairs(authoredBase, authored);
        const acceptance = options.trustedPublicAcceptances?.find((receipt) =>
          receipt.id === authored.id && receipt.exportSha256 === entry.sha256
        );
        if (old === undefined && (acceptance === undefined || authored.publishedAt !== acceptance.acceptedAt
          || authored.modifiedAt !== acceptance.acceptedAt
          || !z.string().datetime({ offset: true }).safeParse(acceptance.acceptedAt).success)) {
          throw new Error("New publication requires trusted factual first-export acceptance date.");
        }
        if (authoredBase !== null) {
          const changed = publicationJson({ ...authoredBase, modifiedAt: null })
            !== publicationJson({ ...authored, modifiedAt: null });
          if (!changed && authored.modifiedAt !== authoredBase.modifiedAt) {
            throw new Error("No-op authored save cannot change public date.");
          }
          if (changed && (acceptance === undefined || authored.modifiedAt !== acceptance.acceptedAt
            || !z.string().datetime({ offset: true }).safeParse(acceptance.acceptedAt).success
            || (authoredBase.modifiedAt !== null && Date.parse(acceptance.acceptedAt) < Date.parse(authoredBase.modifiedAt))
            || (authoredBase.publishedAt !== null && Date.parse(acceptance.acceptedAt) < Date.parse(authoredBase.publishedAt)))) {
            throw new Error("Changed authored content requires trusted factual export acceptance date.");
          }
        }
      }
      selected.add(entry.path);
    }
    documents.push(document);
  }
  for (const entry of inventory.entries) {
    if (!index.entries.some((selectedEntry) => selectedEntry.id === entry.id)) {
      throw new Error("Original logical recipe missing from publication index.");
    }
  }
  for (const old of prior.entries) {
    if (!index.entries.some((entry) => entry.id === old.id)) {
      throw new Error("Previously accepted recipe cannot disappear.");
    }
  }
  if (selected.size !== exports.size) {
    throw new Error("Unindexed export.");
  }
  documents.sort((left, right) =>
    compareCodeUnits(left.locale, right.locale) || compareCodeUnits(`${left.slug}.json`, `${right.slug}.json`)
  );
  const records = validateNormalizedRecipeCatalog(documents.map(normalizeRecipeDocument));
  validateNormalizedRecipeDisplayText(records);
  const approvedCategories = getCategoryCatalog([...originals.values()]);
  for (const category of getCategoryCatalog(records)) {
    if (!approvedCategories.some((approved) => approved.locale === category.locale
      && approved.slug === category.slug && approved.name === category.name
      && (category.sourceTaxonomyId === null || (category.identity === approved.identity
        && category.sourceId === approved.sourceId && category.sourceSlug === approved.sourceSlug)))) {
      throw new Error("New or changed category identity is not approved.");
    }
  }
  validatePublicContentBehavior(records, options.editorial ?? [], options.galleries ?? []);
  return { records, documents, index, inventory };
}

export function loadRecipePublicationSources(repositoryRoot: string, relativeRoot: string) {
  if (relativeRoot !== "content/recipes" && relativeRoot !== "content/published-recipes") {
    throw new Error("Unsupported publication tree.");
  }
  const loaded = loadRecipeDocumentTree(path.join(repositoryRoot, relativeRoot));
  return loaded.files.map((file, index) => ({
    path: `${relativeRoot}/${file.locale}/${path.basename(file.path)}`,
    bytes: loaded.bytes[index]!
  }));
}

export function loadPublicationIndex(repositoryRoot: string): RecipePublicationIndex {
  const content = path.join(repositoryRoot, "content");
  const contentBefore = lstatSync(content, { bigint: true });
  if (contentBefore.isSymbolicLink() || !contentBefore.isDirectory()) {
    throw new Error("Publication content root must be a regular directory.");
  }
  const filename = path.join(repositoryRoot, recipePublicationIndexPath);
  const before = lstatSync(filename, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.size > 4_194_304n) {
    throw new Error("Publication index must be a bounded regular file.");
  }
  const fd = openSync(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (!opened.isFile() || !pathMatchesFileDescriptor(before, opened)) {
      throw new Error("Publication index identity changed.");
    }
    const bytes = readFileSync(fd);
    const after = fstatSync(fd, { bigint: true });
    const current = lstatSync(filename, { bigint: true });
    const contentAfter = lstatSync(content, { bigint: true });
    if (bytes.byteLength > 4_194_304 || !after.isFile() || !current.isFile()
      || !sameFileSystemIdentity(opened, after)
      || !sameFileSystemIdentity(before, current)
      || !pathMatchesFileDescriptor(current, after) || current.isSymbolicLink()) {
      throw new Error("Publication index changed while reading.");
    }
    if (contentAfter.isSymbolicLink() || !contentAfter.isDirectory()
      || !sameFileSystemIdentity(contentBefore, contentAfter)) {
      throw new Error("Publication content directory changed while reading index.");
    }
    const contents = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const index = recipePublicationIndexSchema.parse(parseJsonAtBoundary(contents, { maxDepth: 32 }));
    if (contents !== publicationJson(index)) {
      throw new Error("Publication index formatting is not canonical.");
    }
    return index;
  } finally {
    closeSync(fd);
  }
}
