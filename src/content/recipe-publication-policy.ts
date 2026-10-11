import { createHash } from "node:crypto";
import {
  portablePathComponentKey,
  validateRecipeFileSlug,
  validateSafeLocalPath
} from "./url-path";

export const publicationIndexPath = "content/recipe-publication-index.json";
export const publicationCheckName = "Recipe publication policy";

export type PublicationLocale = "en" | "fr" | "ru";

export interface WholeTreeEntry {
  readonly path: string;
  readonly kind: "file" | "symlink" | "submodule";
  readonly mode: string;
  readonly bytes: Uint8Array;
}

export interface WholeTree {
  readonly entries: readonly WholeTreeEntry[];
  readonly enumeration: "complete" | "truncated";
}

export interface TreeBounds {
  readonly maxEntries: number;
  readonly maxFileBytes: number;
  readonly maxTotalBytes: number;
}

export interface TreeInventory {
  readonly digest: string;
  readonly entryCount: number;
  readonly totalBytes: number;
}

export interface ValidatorIdentity {
  readonly appId: number;
  readonly implementationSha256: string;
  readonly version: string;
  readonly checkName: string;
}

export interface CheckpointBinding {
  readonly repository: string;
  readonly checkpointId: string;
  readonly head: string;
  readonly base: string;
  readonly tree: string;
  readonly noncontentSha256: string;
  readonly originalInventorySha256: string;
  readonly policySha256: string;
  readonly validator: ValidatorIdentity;
}

export interface CheckpointApproval {
  readonly principalId: string;
  readonly principalKind: "human" | "bot";
  readonly reviewId: string;
  readonly state: "APPROVED" | "COMMENTED" | "PENDING" | "DISMISSED" | "REQUEST_CHANGES";
  readonly binding: CheckpointBinding;
}

export interface CheckpointAdmission {
  readonly admissionId: string;
  readonly binding: CheckpointBinding;
  readonly ownerApproval: CheckpointApproval;
  readonly independentApproval: CheckpointApproval;
}

/** Supplied by the independent policy store, never decoded from candidate JSON. */
export interface AdmissionAuthority {
  readonly ownerId: string;
  readonly eligibleReviewerIds: readonly string[];
  readonly authorId: string;
  readonly lastPusherId: string;
  readonly writerAppId: number;
  readonly ratifiedPolicySha256: string;
  readonly requiredValidator: ValidatorIdentity;
}

export interface SameRecipeBase {
  readonly path: string;
  readonly publicCommit: string | null;
  readonly blobId: string | null;
  readonly sha256: string | null;
  readonly revisionId: string | null;
}

export interface SelectedPublication {
  readonly recipeId: string;
  readonly locale: PublicationLocale;
  readonly slug: string;
  readonly revisionId: string;
  readonly contentSha256: string;
  readonly exportSha256: string;
  readonly exportBytes: Uint8Array;
  readonly sameRecipeBase: SameRecipeBase;
}

export interface PublicationBinding {
  readonly repository: string;
  readonly branch: string;
  readonly head: string;
  readonly base: string;
  readonly tree: string;
  readonly checkpointId: string;
  readonly validator: ValidatorIdentity;
  readonly originalInventorySha256: string;
  readonly priorIndexSha256: string | null;
  readonly prospectiveIndexSha256: string;
  readonly catalogSha256: string;
  readonly mediaSha256: string;
  readonly recipeId: string;
  readonly locale: PublicationLocale;
  readonly slug: string;
  readonly revisionId: string;
  readonly contentSha256: string;
  readonly exportSha256: string;
  readonly sameRecipeBase: SameRecipeBase;
}

export interface AuthorizedPublicationReceipt {
  readonly receiptId: string;
  readonly binding: PublicationBinding;
}

export interface CatalogValidationInput {
  readonly candidate: WholeTree;
  readonly acceptedMain: WholeTree;
  readonly checkpoint: CheckpointBinding;
  readonly selected: SelectedPublication;
  readonly priorIndexBytes: Uint8Array | null;
}

export interface CatalogValidationResult {
  readonly catalogSha256: string;
  readonly mediaSha256: string;
}

/** This callback must be checkpoint implementation, not a candidate callback. */
export type CompleteProspectiveCatalogValidator =
  (input: CatalogValidationInput) => CatalogValidationResult;

export interface PublicationTrust {
  readonly bounds: TreeBounds;
  readonly checkpoint: CheckpointBinding;
  readonly admission: CheckpointAdmission;
  readonly admissionAuthority: AdmissionAuthority;
  readonly acceptedMainBinding: TreeInventory;
  readonly candidateBinding: TreeInventory;
  readonly current: PublicationBinding;
  readonly authorizedReceipt: AuthorizedPublicationReceipt;
  readonly validateCompleteProspectiveCatalog: CompleteProspectiveCatalogValidator;
}

function fail(message: string): never {
  throw new Error(`Recipe publication policy: ${message}`);
}

function requireValue(value: string, label: string) {
  if (typeof value !== "string" || value.length === 0 || value.length > 1024) {
    fail(`${label} is missing or unbounded.`);
  }
}

function requireDigest(value: string, label: string) {
  if (!/^[a-f0-9]{64}$/u.test(value)) {
    fail(`${label} must be a lowercase SHA-256 digest.`);
  }
}

function requireGitId(value: string, label: string) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value)) {
    fail(`${label} must be an exact Git object ID.`);
  }
}

function equal(actual: unknown, expected: unknown, label: string) {
  if (actual !== expected) {
    fail(`${label} does not match trusted evidence.`);
  }
}

export function publicationBytesSha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function compareValidator(actual: ValidatorIdentity, expected: ValidatorIdentity) {
  equal(actual.appId, expected.appId, "validator App identity");
  equal(actual.version, expected.version, "validator version");
  equal(actual.implementationSha256, expected.implementationSha256, "validator implementation");
  equal(actual.checkName, expected.checkName, "validator check name");
}

function validateValidator(identity: ValidatorIdentity, writerAppId: number) {
  if (!Number.isSafeInteger(identity.appId) || identity.appId <= 0
    || identity.appId === 15368 || identity.appId === writerAppId) {
    fail("validator must have a distinct non-Actions, non-writer App identity.");
  }
  equal(identity.checkName, publicationCheckName, "required check name");
  requireValue(identity.version, "validator version");
  requireDigest(identity.implementationSha256, "validator implementation");
}

function compareCheckpoint(actual: CheckpointBinding, expected: CheckpointBinding) {
  for (const field of [
    "repository", "checkpointId", "head", "base", "tree", "noncontentSha256",
    "originalInventorySha256", "policySha256"
  ] as const) {
    equal(actual[field], expected[field], `checkpoint ${field}`);
  }
  compareValidator(actual.validator, expected.validator);
}

export function validateCheckpointAdmission(
  checkpoint: CheckpointBinding,
  externalAdmission: CheckpointAdmission,
  externalAuthority: AdmissionAuthority
): void {
  requireValue(externalAdmission.admissionId, "external admission ID");
  requireValue(checkpoint.repository, "checkpoint repository");
  requireValue(checkpoint.checkpointId, "checkpoint ID");
  for (const field of ["head", "base", "tree"] as const) {
    requireGitId(checkpoint[field], `checkpoint ${field}`);
  }
  for (const field of ["noncontentSha256", "originalInventorySha256", "policySha256"] as const) {
    requireDigest(checkpoint[field], `checkpoint ${field}`);
  }
  validateValidator(externalAuthority.requiredValidator, externalAuthority.writerAppId);
  compareValidator(checkpoint.validator, externalAuthority.requiredValidator);
  equal(checkpoint.policySha256, externalAuthority.ratifiedPolicySha256, "locally ratified policy");
  compareCheckpoint(externalAdmission.binding, checkpoint);
  const owner = externalAdmission.ownerApproval;
  const reviewer = externalAdmission.independentApproval;
  for (const approval of [owner, reviewer]) {
    requireValue(approval.principalId, "approval principal");
    requireValue(approval.reviewId, "actual submitted review ID");
    equal(approval.principalKind, "human", "approval principal kind");
    equal(approval.state, "APPROVED", "non-dismissed submitted approval");
    compareCheckpoint(approval.binding, checkpoint);
  }
  equal(owner.principalId, externalAuthority.ownerId, "owner approval");
  if (!externalAuthority.eligibleReviewerIds.includes(reviewer.principalId)
    || [owner.principalId, externalAuthority.authorId, externalAuthority.lastPusherId]
      .includes(reviewer.principalId)) {
    fail("checkpoint reviewer must be an eligible independent human, not owner/author/last pusher.");
  }
  if (owner.reviewId === reviewer.reviewId) {
    fail("checkpoint requires distinct actual owner and independent review evidence.");
  }
}

function validateRepositoryPath(path: string): string {
  requireValue(path, "tree path");
  if (path.startsWith("/") || path.includes("%") || path.endsWith("/")
    || path.includes("//") || path !== path.normalize("NFC")) {
    fail("tree path must be exact canonical repository-relative Unicode.");
  }
  validateSafeLocalPath(`/${path}`, "Tree path");
  return path.split("/").map((part) => portablePathComponentKey(part, "Tree path")).join("/");
}

export function isPublicationContentPath(path: string): boolean {
  validateRepositoryPath(path);
  if (path === publicationIndexPath) {
    return true;
  }
  const match = /^content\/published-recipes\/(en|fr|ru)\/([^/]+)\.json$/u.exec(path);
  if (!match) {
    return false;
  }
  const slug = match[2];
  if (slug === undefined) {
    return false;
  }
  validateRecipeFileSlug(slug, "Publication export slug");
  return true;
}

function treeMap(tree: WholeTree, bounds: TreeBounds): Map<string, WholeTreeEntry> {
  equal(tree.enumeration, "complete", "exhaustive tree enumeration");
  for (const limit of [bounds.maxEntries, bounds.maxFileBytes, bounds.maxTotalBytes]) {
    if (!Number.isSafeInteger(limit) || limit <= 0) {
      fail("tree bounds must be explicit positive integers.");
    }
  }
  if (tree.entries.length > bounds.maxEntries) {
    fail("whole tree exceeds its entry bound.");
  }
  const result = new Map<string, WholeTreeEntry>();
  const portable = new Set<string>();
  let totalBytes = 0;
  for (const entry of tree.entries) {
    const key = validateRepositoryPath(entry.path);
    if (entry.kind !== "file" || !["100644", "100755"].includes(entry.mode)) {
      fail("whole trees permit regular files only; symlinks/submodules/unknown modes are forbidden.");
    }
    if (!(entry.bytes instanceof Uint8Array) || entry.bytes.byteLength > bounds.maxFileBytes) {
      fail("tree file is invalid or exceeds its byte bound.");
    }
    const contentPath = isPublicationContentPath(entry.path);
    if (entry.path.startsWith("content/published-recipes/") && !contentPath) {
      fail("export tree contains an unknown or noncanonical entry.");
    }
    if (contentPath && entry.mode !== "100644") {
      fail("publication JSON must have regular nonexecutable mode.");
    }
    if (portable.has(key)) {
      fail("duplicate or portable-colliding tree paths.");
    }
    portable.add(key);
    result.set(entry.path, entry);
    totalBytes += entry.bytes.byteLength;
    if (totalBytes > bounds.maxTotalBytes) {
      fail("whole tree exceeds its total byte bound.");
    }
  }
  for (const path of result.keys()) {
    const parts = path.split("/");
    for (let index = 1; index < parts.length; index += 1) {
      if (portable.has(parts.slice(0, index)
        .map((part) => portablePathComponentKey(part, "Tree parent")).join("/"))) {
        fail("tree has a file/directory path collision.");
      }
    }
  }
  return result;
}

function inventory(entries: readonly WholeTreeEntry[]): TreeInventory {
  const sorted = [...entries].sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
  const rows = sorted.map((entry) =>
    `${entry.path}\0${entry.mode}\0${publicationBytesSha256(entry.bytes)}\n`).join("");
  return {
    digest: publicationBytesSha256(new TextEncoder().encode(rows)),
    entryCount: entries.length,
    totalBytes: entries.reduce((total, entry) => total + entry.bytes.byteLength, 0)
  };
}

/** Digest describes exact regular file bytes/modes; it is not a Git tree SHA. */
export function inspectPublicationTree(tree: WholeTree, bounds: TreeBounds): TreeInventory {
  const entries = [...treeMap(tree, bounds).values()];
  return inventory(entries);
}

export function publicationNoncontentSha256(tree: WholeTree, bounds: TreeBounds): string {
  return inventory([...treeMap(tree, bounds).values()]
    .filter((entry) => !isPublicationContentPath(entry.path))).digest;
}

function compareInventory(actual: TreeInventory, expected: TreeInventory) {
  requireDigest(expected.digest, "externally observed whole-tree digest");
  equal(actual.digest, expected.digest, "exhaustive whole-tree bytes/modes");
  equal(actual.entryCount, expected.entryCount, "whole-tree entry count");
  equal(actual.totalBytes, expected.totalBytes, "whole-tree byte count");
}

function compareSameRecipeBase(actual: SameRecipeBase, expected: SameRecipeBase) {
  for (const field of ["path", "publicCommit", "blobId", "sha256", "revisionId"] as const) {
    equal(actual[field], expected[field], `same-recipe base ${field}`);
  }
}

function validateSameRecipeBase(base: SameRecipeBase, path: string) {
  if (base.path !== path && base.path !== path.replace("content/published-recipes/", "content/recipes/")) {
    fail("same-recipe base must be the exact original or export path.");
  }
  if (base.blobId === null || base.sha256 === null) {
    if (base.publicCommit !== null || base.blobId !== null || base.sha256 !== null || base.revisionId !== null) {
      fail("new recipe base must be wholly absent.");
    }
  } else {
    if (base.publicCommit === null) {
      fail("existing recipe base requires its factual public commit.");
    }
    requireGitId(base.publicCommit, "same-recipe public commit");
    requireGitId(base.blobId, "same-recipe base blob");
    requireDigest(base.sha256, "same-recipe base bytes");
    if (base.revisionId !== null) {
      requireValue(base.revisionId, "same-recipe base revision");
    }
  }
}

function validateBinding(binding: PublicationBinding) {
  for (const field of ["repository", "branch", "checkpointId", "recipeId", "revisionId"] as const) {
    requireValue(binding[field], `publication ${field}`);
  }
  equal(binding.branch, "main", "protected publication branch");
  for (const field of ["head", "base", "tree"] as const) {
    requireGitId(binding[field], `publication ${field}`);
  }
  for (const field of [
    "originalInventorySha256", "prospectiveIndexSha256", "catalogSha256",
    "mediaSha256", "contentSha256", "exportSha256"
  ] as const) {
    requireDigest(binding[field], `publication ${field}`);
  }
  if (binding.priorIndexSha256 !== null) {
    requireDigest(binding.priorIndexSha256, "prior index bytes");
  }
  const path = selectedExportPath(binding.locale, binding.slug);
  validateSameRecipeBase(binding.sameRecipeBase, path);
}

export function selectedExportPath(locale: PublicationLocale, slug: string): string {
  if (!["en", "fr", "ru"].includes(locale)) {
    fail("unsupported publication locale.");
  }
  validateRecipeFileSlug(slug, "Publication export slug");
  return `content/published-recipes/${locale}/${slug}.json`;
}

export function comparePublicationBindings(actual: PublicationBinding, expected: PublicationBinding): void {
  validateBinding(actual);
  validateBinding(expected);
  for (const field of [
    "repository", "branch", "head", "base", "tree", "checkpointId",
    "originalInventorySha256", "priorIndexSha256", "prospectiveIndexSha256",
    "catalogSha256", "mediaSha256", "recipeId", "locale", "slug", "revisionId",
    "contentSha256", "exportSha256"
  ] as const) {
    equal(actual[field], expected[field], `publication ${field}`);
  }
  compareValidator(actual.validator, expected.validator);
  compareSameRecipeBase(actual.sameRecipeBase, expected.sameRecipeBase);
}

/**
 * Offline content-lane proof only. All trust arguments and the catalog callback
 * come from the independent checkpoint/ledger boundary. Nothing here authenticates
 * a network response, installs an App, admits candidate code, or merges a commit.
 */
export function validateContentPublication(
  candidateBinding: PublicationBinding,
  candidate: WholeTree,
  acceptedMain: WholeTree,
  selected: SelectedPublication,
  externalTrust: PublicationTrust
): AuthorizedPublicationReceipt {
  const trust = externalTrust;
  validateCheckpointAdmission(trust.checkpoint, trust.admission, trust.admissionAuthority);
  comparePublicationBindings(candidateBinding, trust.current);
  requireValue(trust.authorizedReceipt.receiptId, "externally authorized immutable receipt");
  comparePublicationBindings(candidateBinding, trust.authorizedReceipt.binding);
  equal(candidateBinding.repository, trust.checkpoint.repository, "checkpoint repository");
  equal(candidateBinding.checkpointId, trust.checkpoint.checkpointId, "current checkpoint");
  equal(candidateBinding.originalInventorySha256, trust.checkpoint.originalInventorySha256, "original inventory");
  compareValidator(candidateBinding.validator, trust.checkpoint.validator);
  const next = treeMap(candidate, trust.bounds);
  const prior = treeMap(acceptedMain, trust.bounds);
  compareInventory(inventory([...next.values()]), trust.candidateBinding);
  compareInventory(inventory([...prior.values()]), trust.acceptedMainBinding);
  for (const tree of [candidate, acceptedMain]) {
    equal(publicationNoncontentSha256(tree, trust.bounds), trust.checkpoint.noncontentSha256,
      "noncontent bytes/modes against admitted checkpoint");
  }
  const path = selectedExportPath(selected.locale, selected.slug);
  for (const field of ["recipeId", "locale", "slug", "revisionId", "contentSha256", "exportSha256"] as const) {
    equal(selected[field], candidateBinding[field], `selected ${field}`);
  }
  compareSameRecipeBase(selected.sameRecipeBase, candidateBinding.sameRecipeBase);
  equal(publicationBytesSha256(selected.exportBytes), candidateBinding.exportSha256, "selected immutable export bytes");
  const exportEntry = next.get(path);
  if (!exportEntry) {
    fail("selected export is absent.");
  }
  equal(publicationBytesSha256(exportEntry.bytes), candidateBinding.exportSha256, "candidate selected export bytes");
  const priorRecipe = prior.get(selected.sameRecipeBase.path);
  if (selected.sameRecipeBase.sha256 !== null) {
    if (!priorRecipe) {
      fail("same-recipe base document is absent.");
    }
    equal(publicationBytesSha256(priorRecipe.bytes), selected.sameRecipeBase.sha256, "actual same-recipe prior bytes");
    const algorithm = selected.sameRecipeBase.blobId?.length === 40 ? "sha1" : "sha256";
    const blobId = createHash(algorithm)
      .update(`blob ${priorRecipe.bytes.byteLength}\0`).update(priorRecipe.bytes).digest("hex");
    equal(blobId, selected.sameRecipeBase.blobId, "actual same-recipe Git blob");
  } else if (priorRecipe) {
    fail("claimed new recipe already has a public base.");
  }
  const priorIndexBytes = prior.get(publicationIndexPath)?.bytes ?? null;
  equal(priorIndexBytes === null ? null : publicationBytesSha256(priorIndexBytes),
    candidateBinding.priorIndexSha256, "accepted prior index");
  const index = next.get(publicationIndexPath);
  if (!index) {
    fail("atomic publication index is absent.");
  }
  equal(publicationBytesSha256(index.bytes), candidateBinding.prospectiveIndexSha256, "prospective index bytes");
  for (const changedPath of new Set([...next.keys(), ...prior.keys()])) {
    const before = prior.get(changedPath);
    const after = next.get(changedPath);
    if (before && after && before.mode !== after.mode) {
      fail("file mode changes are forbidden in the content lane.");
    }
    const changed = !before || !after
      || publicationBytesSha256(before.bytes) !== publicationBytesSha256(after.bytes);
    if (changed && changedPath !== path && changedPath !== publicationIndexPath) {
      fail("ordinary content publication may change only its selected export and exact index.");
    }
  }
  if (typeof trust.validateCompleteProspectiveCatalog !== "function") {
    fail("complete prospective catalog validation is required.");
  }
  const validated = trust.validateCompleteProspectiveCatalog({
    candidate, acceptedMain, checkpoint: trust.checkpoint, selected, priorIndexBytes
  });
  requireDigest(validated.catalogSha256, "validated complete catalog");
  requireDigest(validated.mediaSha256, "validated media closure");
  equal(validated.catalogSha256, candidateBinding.catalogSha256, "complete prospective catalog");
  equal(validated.mediaSha256, candidateBinding.mediaSha256, "complete prospective media");
  return Object.freeze({
    receiptId: trust.authorizedReceipt.receiptId,
    binding: Object.freeze({
      ...candidateBinding,
      validator: Object.freeze({ ...candidateBinding.validator }),
      sameRecipeBase: Object.freeze({ ...candidateBinding.sameRecipeBase })
    })
  });
}

export interface PublicationIndexIdentity {
  readonly id: string;
  readonly locale: PublicationLocale;
  readonly slug: string;
}

export interface ExportIndexIdentity extends PublicationIndexIdentity {
  readonly state: "export";
  readonly path: string;
  readonly sha256: string;
  readonly revisionId: string;
}

/** Pure dequeue plan, not a durable queue or permission to mutate Git. */
export function rebaseQueuedPublication<T extends PublicationIndexIdentity, R extends ExportIndexIdentity>(
  currentEntries: readonly T[],
  selected: SelectedPublication,
  currentSameRecipeBase: SameRecipeBase,
  replacement: R
): { readonly entries: readonly (T | R)[]; readonly indexBytes: Uint8Array; readonly indexSha256: string; readonly selected: SelectedPublication } {
  for (const field of ["path", "publicCommit", "blobId", "sha256", "revisionId"] as const) {
    if (currentSameRecipeBase[field] !== selected.sameRecipeBase[field]) {
      fail(`same-recipe conflict: accepted public base ${field} changed; retain both versions.`);
    }
  }
  if (currentEntries.length > 1024) {
    fail("effective publication index exceeds catalog bounds.");
  }
  const path = selectedExportPath(selected.locale, selected.slug);
  validateSameRecipeBase(selected.sameRecipeBase, path);
  equal(publicationBytesSha256(selected.exportBytes), selected.exportSha256, "queued immutable export bytes");
  equal(replacement.id, selected.recipeId, "queued recipe identity");
  equal(replacement.locale, selected.locale, "queued recipe locale");
  equal(replacement.slug, selected.slug, "queued canonical slug");
  equal(replacement.path, path, "queued export path");
  equal(replacement.state, "export", "queued export activation");
  equal(replacement.sha256, selected.exportSha256, "queued export digest");
  equal(replacement.revisionId, selected.revisionId, "queued immutable revision");
  const seen = new Set<string>();
  const entries: (T | R)[] = [];
  for (const entry of currentEntries) {
    requireValue(entry.id, "index logical ID");
    selectedExportPath(entry.locale, entry.slug);
    const key = `${entry.locale}\0${entry.id}`;
    if (seen.has(key)) {
      fail("duplicate logical index identity.");
    }
    seen.add(key);
    if (entry.id === selected.recipeId && entry.locale === selected.locale) {
      equal(entry.slug, selected.slug, "current same-recipe canonical slug");
    } else {
      entries.push(entry);
    }
  }
  entries.push(replacement);
  if (entries.length > 1024 || ["en", "fr", "ru"]
    .some((locale) => entries.filter((entry) => entry.locale === locale).length > 512)) {
    fail("effective publication index exceeds catalog bounds.");
  }
  entries.sort((left, right) => {
    const leftKey = `${left.locale}\0${left.id}`;
    const rightKey = `${right.locale}\0${right.id}`;
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  });
  const indexBytes = new TextEncoder().encode(`${JSON.stringify({
    schemaVersion: 1, kind: "recipe-publication-index", entries
  }, null, 2)}\n`);
  return { entries, indexBytes, indexSha256: publicationBytesSha256(indexBytes), selected };
}

export interface RevisionCAS {
  readonly revisionId: string;
  readonly contentSha256: string;
}

export function assertRevisionCAS(actual: RevisionCAS, expected: RevisionCAS): void {
  requireValue(actual.revisionId, "current revision ID");
  requireDigest(actual.contentSha256, "current revision digest");
  equal(actual.revisionId, expected.revisionId, "revision CAS ID");
  equal(actual.contentSha256, expected.contentSha256, "revision CAS digest");
}

export interface RevisionSave<T, L> extends RevisionCAS {
  readonly parentRevisionId: string | null;
  readonly editable: T;
  readonly locked: L;
}

/** Caller supplies a validated lossless adapter/digest; locked facts stay current. */
export function restoreRevision<T, L>(
  current: RevisionSave<T, L>,
  expected: RevisionCAS,
  historical: RevisionSave<T, L>,
  newRevisionId: string,
  adaptEditable: (historical: T, current: T) => T,
  digestContent: (editable: T, locked: L) => string
): RevisionSave<T, L> {
  assertRevisionCAS(current, expected);
  equal(digestContent(current.editable, current.locked), current.contentSha256, "current restore content bytes");
  equal(digestContent(historical.editable, historical.locked), historical.contentSha256, "historical restore content bytes");
  requireValue(newRevisionId, "new restore revision ID");
  if (newRevisionId === current.revisionId || newRevisionId === historical.revisionId) {
    fail("restore must create a new revision.");
  }
  const editable = adaptEditable(historical.editable, current.editable);
  const contentSha256 = digestContent(editable, current.locked);
  requireDigest(contentSha256, "restored exact content digest");
  return { revisionId: newRevisionId, parentRevisionId: current.revisionId,
    contentSha256, editable, locked: current.locked };
}

export function saveRevisionCAS<T, L>(
  current: RevisionSave<T, L>,
  expected: RevisionCAS,
  next: RevisionSave<T, L>,
  digestContent: (editable: T, locked: L) => string,
  validateLocked: (current: L, proposed: L) => void
): RevisionSave<T, L> {
  assertRevisionCAS(current, expected);
  equal(digestContent(current.editable, current.locked), current.contentSha256, "current saved content bytes");
  requireValue(next.revisionId, "new saved revision ID");
  requireDigest(next.contentSha256, "new saved content digest");
  if (next.revisionId === current.revisionId) {
    fail("save must allocate a new immutable revision.");
  }
  equal(next.parentRevisionId, current.revisionId, "saved parent revision CAS");
  equal(digestContent(next.editable, next.locked), next.contentSha256, "saved exact content bytes");
  validateLocked(current.locked, next.locked);
  return next;
}

export interface MutationFence {
  readonly target: string;
  readonly token: number;
  readonly holder: string;
  readonly expiresAt: number;
}

/** Pure precondition only; external storage must atomically fence the mutation. */
export function assertMutationCAS(
  worker: MutationFence,
  currentLease: MutationFence,
  now: number,
  expectedHead: string,
  actualHead: string,
  expectedPriorRelease: string | null,
  actualPriorRelease: string | null
): void {
  requireValue(worker.target, "actual shared mutation target");
  requireValue(worker.holder, "lease holder");
  if (!Number.isSafeInteger(worker.token) || worker.token < 1
    || !Number.isFinite(now) || !Number.isFinite(worker.expiresAt)) {
    fail("invalid mutation fencing evidence.");
  }
  for (const field of ["target", "token", "holder", "expiresAt"] as const) {
    equal(worker[field], currentLease[field], `mutation lease ${field}`);
  }
  if (now >= worker.expiresAt) {
    fail("expired workers cannot mutate.");
  }
  requireGitId(expectedHead, "expected merge head");
  requireGitId(actualHead, "actual merge head");
  equal(actualHead, expectedHead, "expected-head merge CAS");
  for (const release of [expectedPriorRelease, actualPriorRelease]) {
    if (release !== null) {
      requireDigest(release, "prior verified release");
    }
  }
  equal(actualPriorRelease, expectedPriorRelease, "prior-release CAS");
}
