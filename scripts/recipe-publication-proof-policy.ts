import { execFileSync } from "node:child_process";
import {
  inspectPublicationTree, publicationNoncontentSha256, validateContentPublication,
  type PublicationBinding, type SelectedPublication, type WholeTree, type WholeTreeEntry
} from "../src/content/recipe-publication-policy";
import {
  createOriginalPublicationIndex, publicationDigest, publicationExportPath, publicationJson,
  recipePublicationIndexPath, recipePublicationIndexSchema, resolveRecipePublication,
  type RecipeOriginalInventory, type RecipePublicationSource
} from "../src/content/recipe-publication";
import { parseJsonAtBoundary } from "../src/content/json-boundary";
import { createRecipeMediaPartitions } from "../src/content/recipe-media-partitions";
import { loadRecipeMediaManifest } from "../src/content/media-manifest";
import { loadEditorialGalleryMediaManifest } from "../src/content/editorial-media-manifest";
import { editorialCatalog } from "../src/content/editorial-catalog";
import { galleryCatalog } from "../src/content/gallery-catalog";
import { normalizeRecipeDocument, type ImportedRecipeDocumentV2, type WordPressRecipeRecordV1 } from "../src/content/schema";

export function proveOfflineCorpusPolicy(options: {
  checkpoint: string;
  inventory: RecipeOriginalInventory;
  originals: readonly WordPressRecipeRecordV1[];
  documents: readonly ImportedRecipeDocumentV2[];
  sources: readonly RecipePublicationSource[];
}) {
  const { checkpoint, inventory, originals, documents } = options;
  const bounds = { maxEntries: 15_000, maxFileBytes: 8_388_608, maxTotalBytes: 100_000_000 };
  const rows = execFileSync("git", ["ls-tree", "-r", "-z", checkpoint], { maxBuffer: 4_194_304 })
    .toString("utf8").split("\0").filter(Boolean);
  const entries: WholeTreeEntry[] = rows.map((row) => {
    const separator = row.indexOf("\t");
    const [mode, kind] = row.slice(0, separator).split(" ");
    const filename = row.slice(separator + 1);
    if (kind !== "blob" || mode !== "100644") {
      if (kind !== "blob" || mode !== "100755") {
        throw new Error("Reviewed proof checkpoint contains an unsupported tree entry.");
      }
    }
    return {
      path: filename, kind: "file", mode,
      bytes: execFileSync("git", ["show", `${checkpoint}:${filename}`], { maxBuffer: bounds.maxFileBytes })
    };
  });
  const accepted: WholeTree = { enumeration: "complete", entries };
  const masterManifest = loadRecipeMediaManifest();
  const editorialGalleryManifest = loadEditorialGalleryMediaManifest();
  const priorIndex = createOriginalPublicationIndex(inventory);
  const inventorySha256 = publicationDigest(publicationJson(inventory));
  const originalRecords = originals.map(normalizeRecipeDocument);
  const validate = (candidate: WholeTree) => {
    const indexSource = candidate.entries.find((entry) => entry.path === recipePublicationIndexPath);
    if (indexSource === undefined) {
      throw new Error("Full prospective index missing.");
    }
    const resolved = resolveRecipePublication({
      originals: candidate.entries.filter((entry) => entry.path.startsWith("content/recipes/")),
      exports: candidate.entries.filter((entry) => entry.path.startsWith("content/published-recipes/")),
      index: parseJsonAtBoundary(new TextDecoder("utf-8", { fatal: true }).decode(indexSource.bytes), { maxDepth: 32 }),
      priorIndex, trustedInventory: inventory, trustedInventoryDigest: inventorySha256,
      editorial: editorialCatalog, galleries: galleryCatalog
    });
    const partitions = createRecipeMediaPartitions({
      records: resolved.records,
      trusted: {
        masterManifest, originals: originalRecords,
        editorialGalleryManifest, editorialRecords: editorialCatalog, galleryRecords: galleryCatalog
      }
    });
    return {
      catalogSha256: publicationDigest(publicationJson(resolved.documents)),
      mediaSha256: publicationDigest(publicationJson(partitions.digests))
    };
  };
  const outcomes = [];
  for (const locale of ["en", "fr", "ru"] as const) {
    const document = documents.find((record) => record.locale === locale)!;
    const source = options.sources.find((file) => file.path === document.origin.path)!;
    const exportBytes = Buffer.from(publicationJson(document));
    const exportSha256 = publicationDigest(exportBytes);
    const exportPath = publicationExportPath(document);
    const index = recipePublicationIndexSchema.parse({
      ...priorIndex,
      entries: priorIndex.entries.map((entry) => entry.id === document.id
        ? { ...entry, state: "export", path: exportPath, sha256: exportSha256, revisionId: "offline_corpus_revision" }
        : entry)
    });
    const candidate: WholeTree = {
      enumeration: "complete",
      entries: [...entries,
        { path: exportPath, kind: "file", mode: "100644", bytes: exportBytes },
        { path: recipePublicationIndexPath, kind: "file", mode: "100644", bytes: Buffer.from(publicationJson(index)) }
      ]
    };
    const validator = {
      appId: 700001, implementationSha256: publicationDigest("sanitized-offline-validator"),
      version: "offline-M1", checkName: "Recipe publication policy"
    };
    const policySha256 = publicationDigest("sanitized-offline-ratified-policy");
    const checkpointBinding = {
      repository: "AlexDelepine/MyCafeGourmand", checkpointId: checkpoint,
      head: checkpoint,
      base: execFileSync("git", ["rev-parse", `${checkpoint}^`]).toString("utf8").trim(),
      tree: execFileSync("git", ["rev-parse", `${checkpoint}^{tree}`]).toString("utf8").trim(),
      noncontentSha256: publicationNoncontentSha256(accepted, bounds),
      originalInventorySha256: inventorySha256, policySha256, validator
    };
    const sameRecipeBase = {
      path: source.path, publicCommit: checkpoint,
      blobId: execFileSync("git", ["rev-parse", `${checkpoint}:${source.path}`]).toString("utf8").trim(),
      sha256: publicationDigest(source.bytes), revisionId: null
    };
    const selected: SelectedPublication = {
      recipeId: document.id, locale, slug: document.slug, revisionId: "offline_corpus_revision",
      contentSha256: exportSha256, exportSha256, exportBytes, sameRecipeBase
    };
    const digests = validate(candidate);
    const binding: PublicationBinding = {
      repository: checkpointBinding.repository, branch: "main",
      head: publicationDigest(`synthetic-head-${locale}`).slice(0, 40),
      base: checkpoint, tree: publicationDigest(`synthetic-tree-${locale}`).slice(0, 40),
      checkpointId: checkpoint, validator,
      originalInventorySha256: inventorySha256, priorIndexSha256: null,
      prospectiveIndexSha256: publicationDigest(publicationJson(index)),
      ...digests,
      recipeId: selected.recipeId, locale, slug: selected.slug, revisionId: selected.revisionId,
      contentSha256: selected.contentSha256, exportSha256, sameRecipeBase
    };
    const trust = {
      bounds, checkpoint: checkpointBinding,
      admission: {
        admissionId: "offline_admission",
        binding: checkpointBinding,
        ownerApproval: {
          principalId: "sanitized-owner", principalKind: "human" as const, reviewId: "offline_owner_review",
          state: "APPROVED" as const, binding: checkpointBinding
        },
        independentApproval: {
          principalId: "sanitized-reviewer", principalKind: "human" as const, reviewId: "offline_independent_review",
          state: "APPROVED" as const, binding: checkpointBinding
        }
      },
      admissionAuthority: {
        ownerId: "sanitized-owner", eligibleReviewerIds: ["sanitized-reviewer"],
        authorId: "sanitized-author", lastPusherId: "sanitized-pusher",
        writerAppId: 700002, ratifiedPolicySha256: policySha256, requiredValidator: validator
      },
      acceptedMainBinding: inspectPublicationTree(accepted, bounds),
      candidateBinding: inspectPublicationTree(candidate, bounds),
      current: binding, authorizedReceipt: { receiptId: "offline_receipt", binding },
      validateCompleteProspectiveCatalog: (input: { candidate: WholeTree }) => validate(input.candidate)
    };
    validateContentPublication(binding, candidate, accepted, selected, trust);
    const invalid = structuredClone(candidate);
    const changed = invalid.entries.find((entry) => entry.path === exportPath)!;
    const corrupt = { ...document, redirectFrom: [] };
    const alteredBytes = Buffer.from(publicationJson(corrupt));
    const alteredIndex = {
      ...index,
      entries: index.entries.map((entry) => entry.id === document.id
        ? { ...entry, sha256: publicationDigest(alteredBytes) } : entry)
    };
    const seeded: WholeTree = {
      ...invalid, entries: invalid.entries.map((entry) => entry === changed
        ? { ...entry, bytes: alteredBytes }
        : entry.path === recipePublicationIndexPath
          ? { ...entry, bytes: Buffer.from(publicationJson(alteredIndex)) }
          : entry)
    };
    let rejected = false;
    try {
      validate(seeded);
    } catch {
      rejected = true;
    }
    if (!rejected) {
      throw new Error("Real complete-catalog callback failed to reject seeded export corruption.");
    }
    outcomes.push({
      locale, fullTreeEntries: candidate.entries.length, fullCatalogRecords: originals.length,
      catalogSha256: digests.catalogSha256, mediaSha256: digests.mediaSha256,
      accepted: true, seededInvalidExportRejected: true
    });
  }
  return {
    mode: "offline-synthetic-authority-only",
    actualRequiredAppOrReviewAdmission: "unperformed",
    candidateGitHeadAndTree: "synthetic-not-created-or-merged",
    fullCheckpointTree: inspectPublicationTree(accepted, bounds),
    outcomes
  };
}
