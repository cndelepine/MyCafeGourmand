import { isDeepStrictEqual } from "node:util";
import { createAuthoredRecipeDocument } from "../../src/content/authored-recipe";
import { acceptPublicDates, validateRecipeEditingPairs } from "../../src/content/recipe-editing";
import { createEditorialGalleryMediaManifest } from "../../src/content/editorial-media-manifest";
import { createRecipeMediaManifest } from "../../src/content/media-manifest";
import { createRecipeMediaPartitions } from "../../src/content/recipe-media-partitions";
import {
  publicationDigest, publicationExportPath, publicationJson, recipePublicationIndexSchema,
  resolveRecipePublication, type RecipePublicationSource
} from "../../src/content/recipe-publication";
import { normalizeRecipeDocument, type AuthoredRecipeDocumentV2, type ImportedRecipeDocumentV2 } from "../../src/content/schema";
import { validateNormalizedRecipeDisplayText } from "../../src/content/validation";
import { completeDocument, completeIssues } from "./adapter";
import { fixtureCatalog } from "./fixture-catalog";
import { EditorError, isImported, simulationNotice, simulationSchema, type DraftDocument, type FieldIssue, type Revision } from "./model";

export type CompleteDocument = ImportedRecipeDocumentV2 | AuthoredRecipeDocumentV2;
export type FixtureCatalog = ReturnType<typeof fixtureCatalog>;
export function previewBlockers(revision: Revision, base: DraftDocument | null): FieldIssue[] {
  const issues = [...revision.inputIssues, ...completeIssues(revision.document)];
  if (base !== null && isImported(base) && isImported(revision.document)) {
    const references = (document: typeof base) => [
      ["hero", document.recipe.heroMediaId],
      ...document.recipe.instructionGroups.flatMap((group) => group.steps.filter((step) => step.mediaId !== null)
        .map((step) => [`${group.displayIndex}:${step.displayIndex}`, step.mediaId]))
    ].map((binding) => JSON.stringify(binding)).sort();
    if (!isDeepStrictEqual(references(base), references(revision.document))) {
      issues.push({ field: "instructionGroups", code: "media",
        message: "Une étape avec illustration a été retirée ou déplacée. Restaurez-la avant la simulation : la conservation et la récupération réelles des photos ne sont pas encore prouvées. Le brouillon reste privé." });
    }
  }
  if (issues.length === 0) {
    try {
      validateRecipeEditingPairs(base === null ? null : completeDocument(base), completeDocument(revision.document));
    } catch (error) {
      if (!(error instanceof Error)
        || !/^(?:ingredient |servings:|prep:|cook:|rest:|total:|custom:|nutrition:|Raw-only |An unparsed ingredient|Duplicate stable ingredient)/u.test(error.message)) {
        throw error;
      }
      issues.push({ field: "form", code: "contract",
        message: "Une quantité ou une durée ne correspond pas à son texte. Corrigez ce champ ou utilisez Texte libre avant l'aperçu." });
    }
  }
  if (issues.length === 0) {
    try {
      validateNormalizedRecipeDisplayText([normalizeRecipeDocument(completeDocument(revision.document))]);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith("Recipe display field contains HTML markup:")) {
        throw error;
      }
      const field = error.message.match(/\(([^)]+)\)/u)?.[1] ?? "form";
      issues.push({
        field: field === "title" || field === "description" ? field
          : field.includes("ingredient") ? "ingredientGroups"
          : field.includes("instruction") ? "instructionGroups"
          : field.includes("times") ? "times" : "form",
        code: "contract", message: "Utilisez du texte simple dans ce champ, sans balises HTML. Votre brouillon est conservé."
      });
    }
  }
  return issues;
}

function source(document: CompleteDocument): RecipePublicationSource {
  return { path: publicationExportPath(document), bytes: Buffer.from(publicationJson(document)) };
}
export function simulationIndex(fixtures: FixtureCatalog, accepted: readonly Revision[]) {
  return recipePublicationIndexSchema.parse({
    ...fixtures.index,
    entries: [
      ...fixtures.index.entries.filter((entry) => !accepted.some((revision) => revision.recipeId === entry.id)),
      ...accepted.map((revision) => {
        const document = completeDocument(revision.document);
        const exported = source(document);
        return {
          id: document.id, locale: document.locale, slug: document.slug,
          origin: document.origin ?? null, state: "export", path: exported.path,
          sha256: publicationDigest(exported.bytes), revisionId: revision.revisionId
        };
      })
    ].sort((left, right) => `${left.locale}\0${left.id}` < `${right.locale}\0${right.id}` ? -1 : 1)
  });
}

export function validateSimulation(options: {
  fixtures: FixtureCatalog;
  selected: Revision;
  base: CompleteDocument | null;
  priorAccepted: readonly Revision[];
  acceptedAt: string;
  simulationRevisionId: string;
}) {
  const { fixtures, selected, base, priorAccepted, acceptedAt } = options;
  const blockers = previewBlockers(selected, base);
  if (blockers.length > 0) {
    throw new EditorError(422, "La simulation est bloquée. Votre brouillon est conservé.", blockers);
  }
  let document = completeDocument(selected.document);
  if (!isImported(document)) {
    const created = createAuthoredRecipeDocument({
      locale: document.locale, slug: document.slug, title: document.title,
      description: document.description, publishedAt: document.publishedAt, modifiedAt: document.modifiedAt,
      categories: document.categories, recipe: document.recipe, seo: document.seo
    }, document.source.recordId, document.source.createdAt);
    if (!isDeepStrictEqual({ ...created, origin: null }, { ...document, origin: null })) {
      throw new EditorError(422, "La recette nouvelle ne respecte pas le flux d'auteur complet.");
    }
  }
  document = acceptPublicDates(base, document, acceptedAt);
  const proposed = { ...selected, document, revisionId: options.simulationRevisionId };
  const accepted = [...priorAccepted.filter((revision) => revision.recipeId !== document.id), proposed];
  const priorIndex = simulationIndex(fixtures, priorAccepted);
  const index = simulationIndex(fixtures, accepted);
  let resolved: ReturnType<typeof resolveRecipePublication>;
  try {
    resolved = resolveRecipePublication({
      originals: fixtures.sources, exports: accepted.map((revision) => source(completeDocument(revision.document))),
      index, priorIndex, priorExports: priorAccepted.map((revision) => source(completeDocument(revision.document))),
      trustedInventory: fixtures.inventory, trustedInventoryDigest: fixtures.inventorySha256,
      trustedPublicAcceptances: [{
        id: document.id, exportSha256: publicationDigest(publicationJson(document)), acceptedAt
      }],
      editorial: [], galleries: []
    });
  } catch (error) {
    if (!(error instanceof Error)
      || !/(?:category identity|category membership|category slug|category for recipe|original|origin|ownership|historical|Public|public date|acceptance date|Hidden|Media |retention recovery|stale raw|activation|activated export|Unindexed|Duplicate|cannot disappear|translation mutation)/u.test(error.message)) {
      throw error;
    }
    throw new EditorError(422, "Le validateur complet du catalogue fictif refuse cette simulation.", [
      { field: "form", code: "contract",
        message: "L'identité, les catégories, les photos, les valeurs protégées ou les textes ne respectent pas le contrat. Aucun export public n'a été écrit." }
    ]);
  }
  const partitions = createRecipeMediaPartitions({
    records: resolved.records,
    trusted: {
      masterManifest: createRecipeMediaManifest([]),
      originals: fixtures.originals,
      priorAcceptedRecords: [...fixtures.originals.filter((original) => !priorAccepted.some((revision) => revision.recipeId === original.id)),
        ...priorAccepted.map((revision) => normalizeRecipeDocument(completeDocument(revision.document)))],
      editorialGalleryManifest: createEditorialGalleryMediaManifest([]),
      editorialRecords: [], galleryRecords: []
    }
  });
  return {
    document,
    receipt: simulationSchema.parse({
      status: "simulation-only" as const, notice: simulationNotice,
      selectedRevisionId: selected.revisionId, selectedContentSha256: selected.contentSha256,
      acceptedAt, exportSha256: publicationDigest(publicationJson(document)),
      indexSha256: publicationDigest(publicationJson(index)),
      catalogSha256: publicationDigest(publicationJson({ documents: resolved.documents, partitions })),
      target: null
    }),
    records: resolved.records
  };
}
