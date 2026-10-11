import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  assertMutationCAS,
  assertRevisionCAS,
  inspectPublicationTree,
  isPublicationContentPath,
  publicationBytesSha256,
  publicationCheckName,
  publicationIndexPath,
  publicationNoncontentSha256,
  rebaseQueuedPublication,
  restoreRevision,
  saveRevisionCAS,
  selectedExportPath,
  validateCheckpointAdmission,
  validateContentPublication,
  type AdmissionAuthority,
  type CheckpointAdmission,
  type CheckpointBinding,
  type ExportIndexIdentity,
  type PublicationBinding,
  type PublicationTrust,
  type RevisionSave,
  type SelectedPublication,
  type WholeTree,
  type WholeTreeEntry
} from "../src/content/recipe-publication-policy";

const bytes = (value: string) => new TextEncoder().encode(value);
const digest = (value: string) => publicationBytesSha256(bytes(value));
const gitId = (value: string) => createHash("sha1").update(value).digest("hex");
const blobId = (value: Uint8Array) => createHash("sha1")
  .update(`blob ${value.byteLength}\0`).update(value).digest("hex");
const bounds = { maxEntries: 100, maxFileBytes: 8192, maxTotalBytes: 32768 };
const exportPath = selectedExportPath("fr", "café");
const originalPath = "content/recipes/fr/café.json";
const entry = (path: string, value: string, mode = "100644"): WholeTreeEntry =>
  ({ path, kind: "file", mode, bytes: bytes(value) });
const tree = (entries: readonly WholeTreeEntry[]): WholeTree =>
  ({ entries, enumeration: "complete" });

function fixture() {
  const original = entry(originalPath, "{\"original\":true}\n");
  const accepted = tree([
    entry("src/content/schema.ts", "reviewed schema\n"),
    entry(".github/workflows/ci.yml", "reviewed workflow\n"),
    original,
    entry(publicationIndexPath, "{\"entries\":[\"original\"]}\n"),
    entry("content/published-recipes/en/other.json", "{\"other\":1}\n")
  ]);
  const exportBytes = bytes("{\"selected\":\"immutable\"}\n");
  const candidate = tree(accepted.entries.filter((item) => item.path !== publicationIndexPath).concat([
    { path: exportPath, kind: "file", mode: "100644", bytes: exportBytes },
    entry(publicationIndexPath, "{\"entries\":[\"export\"]}\n")
  ]));
  const validator = { appId: 8765, implementationSha256: digest("validator"),
    version: "reviewed-v1", checkName: publicationCheckName };
  const checkpoint: CheckpointBinding = {
    repository: "sanitized/recipes", checkpointId: "checkpoint-1",
    head: gitId("checkpoint head"), base: gitId("checkpoint base"), tree: gitId("checkpoint tree"),
    noncontentSha256: publicationNoncontentSha256(accepted, bounds),
    originalInventorySha256: digest("trusted exhaustive inventory"),
    policySha256: digest("owner ratified policy"), validator
  };
  const authority: AdmissionAuthority = {
    ownerId: "owner", eligibleReviewerIds: ["reviewer"], authorId: "author",
    lastPusherId: "pusher", writerAppId: 8766,
    ratifiedPolicySha256: checkpoint.policySha256, requiredValidator: validator
  };
  const admission: CheckpointAdmission = {
    admissionId: "external-admission-1", binding: checkpoint,
    ownerApproval: { principalId: "owner", principalKind: "human",
      reviewId: "review-owner", state: "APPROVED", binding: checkpoint },
    independentApproval: { principalId: "reviewer", principalKind: "human",
      reviewId: "review-independent", state: "APPROVED", binding: checkpoint }
  };
  const sameRecipeBase = { path: originalPath, publicCommit: gitId("original factual publication"), blobId: blobId(original.bytes),
    sha256: publicationBytesSha256(original.bytes), revisionId: null };
  const selected: SelectedPublication = {
    recipeId: "wordpress:fr:1", locale: "fr", slug: "café", revisionId: "opaque-revision-1",
    contentSha256: digest("private selected content"), exportSha256: publicationBytesSha256(exportBytes),
    exportBytes, sameRecipeBase
  };
  const binding: PublicationBinding = {
    repository: checkpoint.repository, branch: "main", head: gitId("candidate head"),
    base: gitId("current main"), tree: gitId("prospective merged tree"),
    checkpointId: checkpoint.checkpointId, validator,
    originalInventorySha256: checkpoint.originalInventorySha256,
    priorIndexSha256: digest("{\"entries\":[\"original\"]}\n"),
    prospectiveIndexSha256: digest("{\"entries\":[\"export\"]}\n"),
    catalogSha256: digest("complete prospective catalog"),
    mediaSha256: digest("exact current media"), recipeId: selected.recipeId,
    locale: selected.locale, slug: selected.slug, revisionId: selected.revisionId,
    contentSha256: selected.contentSha256, exportSha256: selected.exportSha256, sameRecipeBase
  };
  let validations = 0;
  const trust: PublicationTrust = {
    bounds, checkpoint, admission, admissionAuthority: authority,
    acceptedMainBinding: inspectPublicationTree(accepted, bounds),
    candidateBinding: inspectPublicationTree(candidate, bounds), current: binding,
    authorizedReceipt: { receiptId: "authorized-ledger-receipt", binding },
    validateCompleteProspectiveCatalog(input) {
      validations += 1;
      assert.equal(input.candidate, candidate);
      assert.equal(input.acceptedMain, accepted);
      assert.equal(input.selected, selected);
      assert.equal(publicationBytesSha256(input.priorIndexBytes ?? bytes("")), binding.priorIndexSha256);
      return { catalogSha256: binding.catalogSha256, mediaSha256: binding.mediaSha256 };
    }
  };
  return { accepted, candidate, selected, binding, trust, checkpoint, authority, admission,
    validations: () => validations };
}

test("offline content publication requires exact external trust and complete catalog validation", () => {
  const f = fixture();
  const result = validateContentPublication(f.binding, f.candidate, f.accepted, f.selected, f.trust);
  assert.equal(result.receiptId, "authorized-ledger-receipt");
  assert.equal(f.validations(), 1);
  assert.equal(Object.isFrozen(result), true);
});

const publicationStringFields = [
  "repository", "branch", "head", "base", "tree", "checkpointId",
  "originalInventorySha256", "priorIndexSha256", "prospectiveIndexSha256",
  "catalogSha256", "mediaSha256", "recipeId", "slug", "revisionId",
  "contentSha256", "exportSha256"
] as const;

for (const field of publicationStringFields) {
  test(`rejects stale/forged candidate publication binding: ${field}`, () => {
    const f = fixture();
    const forged = { ...f.binding, [field]: field === "slug" ? "other" : digest("stale") };
    assert.throws(() => validateContentPublication(forged, f.candidate, f.accepted, f.selected, f.trust));
  });
  test(`rejects unauthorized/stale receipt binding: ${field}`, () => {
    const f = fixture();
    const forged = { ...f.binding, [field]: field === "slug" ? "other" : digest("unauthorized") };
    assert.throws(() => validateContentPublication(f.binding, f.candidate, f.accepted, f.selected,
      { ...f.trust, authorizedReceipt: { receiptId: "stale-receipt", binding: forged } }));
  });
}

test("rejects locale binding changes and missing authorized receipt ID", () => {
  const f = fixture();
  assert.throws(() => validateContentPublication({ ...f.binding, locale: "en" },
    f.candidate, f.accepted, f.selected, f.trust));
  assert.throws(() => validateContentPublication(f.binding, f.candidate, f.accepted, f.selected,
    { ...f.trust, authorizedReceipt: { receiptId: "", binding: f.binding } }));
});

for (const field of ["appId", "version", "implementationSha256", "checkName"] as const) {
  test(`rejects spoofed checker ${field}`, () => {
    const f = fixture();
    const validator = { ...f.binding.validator, [field]: field === "appId" ? 15368 : "spoof" };
    assert.throws(() => validateContentPublication({ ...f.binding, validator },
      f.candidate, f.accepted, f.selected, f.trust));
    assert.throws(() => validateContentPublication(f.binding, f.candidate, f.accepted, f.selected,
      { ...f.trust, authorizedReceipt: { receiptId: "spoof", binding: { ...f.binding, validator } } }));
  });
}

for (const field of ["path", "publicCommit", "blobId", "sha256", "revisionId"] as const) {
  test(`rejects stale same-recipe base ${field}`, () => {
    const f = fixture();
    const sameRecipeBase = { ...f.binding.sameRecipeBase, [field]: digest("stale base") };
    assert.throws(() => validateContentPublication({ ...f.binding, sameRecipeBase },
      f.candidate, f.accepted, f.selected, f.trust));
    assert.throws(() => validateContentPublication(f.binding, f.candidate, f.accepted,
      { ...f.selected, sameRecipeBase }, f.trust));
    assert.throws(() => validateContentPublication(f.binding, f.candidate, f.accepted, f.selected,
      { ...f.trust, authorizedReceipt: { receiptId: "stale", binding: { ...f.binding, sameRecipeBase } } }));
  });
}

for (const field of [
  "repository", "checkpointId", "head", "base", "tree", "noncontentSha256",
  "originalInventorySha256", "policySha256"
] as const) {
  test(`checkpoint admission binds exact ${field}`, () => {
    const f = fixture();
    assert.throws(() => validateCheckpointAdmission(f.checkpoint,
      { ...f.admission, binding: { ...f.checkpoint, [field]: digest("stale checkpoint") } }, f.authority));
    for (const role of ["ownerApproval", "independentApproval"] as const) {
      assert.throws(() => validateCheckpointAdmission(f.checkpoint, {
        ...f.admission,
        [role]: {
          ...f.admission[role],
          binding: { ...f.checkpoint, [field]: digest("outdated review") }
        }
      }, f.authority));
    }
  });
}

for (const state of ["COMMENTED", "PENDING", "DISMISSED", "REQUEST_CHANGES"] as const) {
  test(`checkpoint ${state} evidence cannot admit candidate`, () => {
    const f = fixture();
    for (const role of ["ownerApproval", "independentApproval"] as const) {
      assert.throws(() => validateCheckpointAdmission(f.checkpoint,
        { ...f.admission, [role]: { ...f.admission[role], state } }, f.authority));
    }
  });
}

for (const principalId of ["owner", "author", "pusher", "ineligible"]) {
  test(`checkpoint reviewer ${principalId} is not independent eligible authority`, () => {
    const f = fixture();
    assert.throws(() => validateCheckpointAdmission(f.checkpoint, {
      ...f.admission, independentApproval: { ...f.admission.independentApproval, principalId }
    }, { ...f.authority, eligibleReviewerIds: principalId === "ineligible" ? ["reviewer"] : [principalId] }));
  });
}

test("checkpoint requires owner, human reviews, review IDs, distinct evidence and locally ratified policy", () => {
  const f = fixture();
  validateCheckpointAdmission(f.checkpoint, f.admission, f.authority);
  assert.throws(() => validateCheckpointAdmission(f.checkpoint, {
    ...f.admission, ownerApproval: { ...f.admission.ownerApproval, principalId: "other" }
  }, f.authority));
  for (const role of ["ownerApproval", "independentApproval"] as const) {
    assert.throws(() => validateCheckpointAdmission(f.checkpoint,
      { ...f.admission, [role]: { ...f.admission[role], principalKind: "bot" } }, f.authority));
    assert.throws(() => validateCheckpointAdmission(f.checkpoint,
      { ...f.admission, [role]: { ...f.admission[role], reviewId: "" } }, f.authority));
  }
  assert.throws(() => validateCheckpointAdmission(f.checkpoint, {
    ...f.admission, independentApproval: { ...f.admission.independentApproval, reviewId: "review-owner" }
  }, f.authority));
  assert.throws(() => validateCheckpointAdmission(f.checkpoint, f.admission,
    { ...f.authority, ratifiedPolicySha256: digest("candidate policy") }));
  assert.throws(() => validateCheckpointAdmission(f.checkpoint, f.admission,
    { ...f.authority, writerAppId: f.checkpoint.validator.appId }));
  assert.throws(() => validateCheckpointAdmission(f.checkpoint, f.admission,
    { ...f.authority, requiredValidator: { ...f.checkpoint.validator, appId: 15368 } }));
});

for (const path of [
  "src/content/schema.ts", ".github/workflows/ci.yml", "src/content/guard.ts",
  "content/original-inventory.json", "content/media-manifest.json",
  "package.json", "package-lock.json", "docs/policy.md", "content/recipes/fr/café.json",
  "content/published-recipes/fr/nested/café.json", "content/published-recipes/de/café.json",
  "content/recipe-publication-index.json.backup"
]) {
  test(`mixed publication cannot change nonselected protected path ${path}`, () => {
    const f = fixture();
    const candidate = tree(f.candidate.entries.filter((item) => item.path !== path)
      .concat(entry(path, "candidate attempted mutation\n")));
    assert.throws(() => validateContentPublication(f.binding, candidate, f.accepted, f.selected,
      { ...f.trust, candidateBinding: inspectPublicationTree(candidate, bounds) }));
  });
}

for (const path of [
  "../escape", "/absolute", "a//b", "a\\b", "a/./b", "a/../b", "a%252fb",
  "content/published-recipes/fr/caf%C3%A9.json", "content/published-recipes/fr/NUL.json",
  "content/published-recipes/fr/cafe\u0301.json", "content/published-recipes/fr/a?.json",
  "content/published-recipes/fr/a .json", "content/published-recipes/fr/a/.json"
]) {
  test(`whole-tree enumeration rejects unsafe path ${JSON.stringify(path)}`, () => {
    assert.throws(() => inspectPublicationTree(tree([entry(path, "unsafe")]), bounds));
  });
}

test("allowlist uses exact raw-Unicode canonical paths, not arbitrary content paths", () => {
  assert.equal(isPublicationContentPath(exportPath), true);
  assert.equal(isPublicationContentPath(publicationIndexPath), true);
  assert.equal(isPublicationContentPath("content/published-recipes/fr/nested/a.json"), false);
  assert.equal(isPublicationContentPath("content/published-recipes/fr/a.JSON"), false);
  assert.equal(isPublicationContentPath("content/recipes/fr/café.json"), false);
});

test("whole trees reject truncation, omission, duplicates, portable collisions, symlinks, submodules and modes", () => {
  const f = fixture();
  assert.throws(() => inspectPublicationTree({ ...f.candidate, enumeration: "truncated" }, bounds));
  const omitted = tree(f.candidate.entries.slice(1));
  assert.throws(() => validateContentPublication(f.binding, omitted, f.accepted, f.selected, f.trust));
  assert.throws(() => inspectPublicationTree(tree([entry("a", ""), entry("A", "")]), bounds));
  assert.throws(() => inspectPublicationTree(tree([entry("a", ""), entry("a", "")]), bounds));
  assert.throws(() => inspectPublicationTree(tree([entry("a", ""), entry("a/b", "")]), bounds));
  for (const kind of ["symlink", "submodule"] as const) {
    assert.throws(() => inspectPublicationTree(tree([{ ...entry("a", ""), kind }]), bounds));
  }
  for (const mode of ["120000", "160000", "040000", "100600"]) {
    assert.throws(() => inspectPublicationTree(tree([entry("a", "", mode)]), bounds));
  }
  assert.throws(() => inspectPublicationTree(tree([entry(exportPath, "{}", "100755")]), bounds));
  const changedMode = tree(f.candidate.entries.map((item) =>
    item.path === "src/content/schema.ts" ? { ...item, mode: "100755" } : item));
  assert.throws(() => validateContentPublication(f.binding, changedMode, f.accepted, f.selected, {
    ...f.trust, candidateBinding: inspectPublicationTree(changedMode, bounds)
  }));
});

test("whole trees enforce every bound and externally supplied exhaustive totals", () => {
  const f = fixture();
  for (const limits of [
    { ...bounds, maxEntries: 1 }, { ...bounds, maxFileBytes: 1 },
    { ...bounds, maxTotalBytes: 1 }, { ...bounds, maxEntries: 0 }
  ]) {
    assert.throws(() => inspectPublicationTree(f.candidate, limits));
  }
  for (const field of ["digest", "entryCount", "totalBytes"] as const) {
    const value = field === "digest" ? digest("omission") : 1;
    assert.throws(() => validateContentPublication(f.binding, f.candidate, f.accepted, f.selected,
      { ...f.trust, candidateBinding: { ...f.trust.candidateBinding, [field]: value } }));
    assert.throws(() => validateContentPublication(f.binding, f.candidate, f.accepted, f.selected,
      { ...f.trust, acceptedMainBinding: { ...f.trust.acceptedMainBinding, [field]: value } }));
  }
});

test("only selected immutable export may change; deletion, absent index and changed selected bytes fail", () => {
  const f = fixture();
  const unrelated = tree(f.candidate.entries.map((item) =>
    item.path.endsWith("other.json") ? { ...item, bytes: bytes("other changed") } : item));
  assert.throws(() => validateContentPublication(f.binding, unrelated, f.accepted, f.selected,
    { ...f.trust, candidateBinding: inspectPublicationTree(unrelated, bounds) }));
  for (const path of [exportPath, publicationIndexPath, "content/published-recipes/en/other.json"]) {
    const deleted = tree(f.candidate.entries.filter((item) => item.path !== path));
    assert.throws(() => validateContentPublication(f.binding, deleted, f.accepted, f.selected,
      { ...f.trust, candidateBinding: inspectPublicationTree(deleted, bounds) }));
  }
  assert.throws(() => validateContentPublication(f.binding, f.candidate, f.accepted,
    { ...f.selected, exportBytes: bytes("private latest draft is not selected") }, f.trust));
  const changed = tree(f.candidate.entries.map((item) =>
    item.path === exportPath ? { ...item, bytes: bytes("not immutable selected bytes") } : item));
  assert.throws(() => validateContentPublication(f.binding, changed, f.accepted, f.selected,
    { ...f.trust, candidateBinding: inspectPublicationTree(changed, bounds) }));
});

test("actual base bytes and Git blob must match receipt even when all claimed bindings agree", () => {
  const f = fixture();
  for (const sameRecipeBase of [
    { ...f.binding.sameRecipeBase, sha256: digest("not actual original") },
    { ...f.binding.sameRecipeBase, blobId: gitId("not actual blob") },
    { ...f.binding.sameRecipeBase, path: exportPath, revisionId: "missing accepted export" },
    { path: originalPath, publicCommit: null, blobId: null, sha256: null, revisionId: null }
  ]) {
    const binding = { ...f.binding, sameRecipeBase };
    assert.throws(() => validateContentPublication(binding, f.candidate, f.accepted,
      { ...f.selected, sameRecipeBase }, {
        ...f.trust, current: binding, authorizedReceipt: { receiptId: "authorized", binding }
      }));
  }
});

test("subsequent export requires exact current export blob, digest and revision base", () => {
  const f = fixture();
  const previous = entry(exportPath, "{\"previous\":\"accepted\"}\n");
  const accepted = tree([...f.accepted.entries, previous]);
  const sameRecipeBase = { path: exportPath, publicCommit: gitId("previous factual publication"), blobId: blobId(previous.bytes),
    sha256: publicationBytesSha256(previous.bytes), revisionId: "accepted-previous-revision" };
  const binding = { ...f.binding, sameRecipeBase };
  const selected = { ...f.selected, sameRecipeBase };
  const trust: PublicationTrust = {
    ...f.trust, current: binding,
    acceptedMainBinding: inspectPublicationTree(accepted, bounds),
    authorizedReceipt: { receiptId: "authorized-subsequent-export", binding },
    validateCompleteProspectiveCatalog: () =>
      ({ catalogSha256: binding.catalogSha256, mediaSha256: binding.mediaSha256 })
  };
  assert.equal(validateContentPublication(binding, f.candidate, accepted, selected, trust).receiptId,
    "authorized-subsequent-export");
});

test("new image-free recipe may have an explicitly absent public base with independently validated catalog", () => {
  const f = fixture();
  const path = selectedExportPath("fr", "new-recipe");
  const sameRecipeBase = { path, publicCommit: null, blobId: null, sha256: null, revisionId: null };
  const selected = { ...f.selected, recipeId: "authored:recipe:sanitized-new-identity",
    slug: "new-recipe", sameRecipeBase };
  const candidate = tree(f.candidate.entries.map((item) =>
    item.path === exportPath ? { ...item, path } : item));
  const binding = { ...f.binding, recipeId: selected.recipeId, slug: selected.slug, sameRecipeBase };
  assert.equal(validateContentPublication(binding, candidate, f.accepted, selected, {
    ...f.trust, current: binding, candidateBinding: inspectPublicationTree(candidate, bounds),
    authorizedReceipt: { receiptId: "authorized-new-recipe", binding },
    validateCompleteProspectiveCatalog: () =>
      ({ catalogSha256: binding.catalogSha256, mediaSha256: binding.mediaSha256 })
  }).receiptId, "authorized-new-recipe");
});

test("catalog callback is mandatory, propagates rejection and cannot return incomplete/media mismatched evidence", () => {
  const f = fixture();
  assert.throws(() => validateContentPublication(f.binding, f.candidate, f.accepted, f.selected, {
    ...f.trust, validateCompleteProspectiveCatalog() { throw new Error("locked routes or pairs failed"); }
  }), /locked routes/);
  for (const result of [
    { catalogSha256: "", mediaSha256: f.binding.mediaSha256 },
    { catalogSha256: digest("not full catalog"), mediaSha256: f.binding.mediaSha256 },
    { catalogSha256: f.binding.catalogSha256, mediaSha256: digest("unapproved media") }
  ]) {
    assert.throws(() => validateContentPublication(f.binding, f.candidate, f.accepted, f.selected,
      { ...f.trust, validateCompleteProspectiveCatalog: () => result }));
  }
  const { validateCompleteProspectiveCatalog: omitted, ...incomplete } = f.trust;
  assert.equal(typeof omitted, "function");
  // Exercise a JavaScript caller omitting the required function without unsafe casts.
  assert.throws(() => Reflect.apply(validateContentPublication, undefined,
    [f.binding, f.candidate, f.accepted, f.selected, incomplete]), /validation is required/);
});

test("candidate/browser self-admission flags cannot authorize mixed changes or replace external receipt", () => {
  const f = fixture();
  const candidate = tree(f.candidate.entries.concat(entry("src/candidate-guard.ts", "self-approved code")));
  const claims = { ...f.binding, browserApproved: true, validatorApproved: true,
    admittedCheckpoint: f.checkpoint, authorizedReceipt: f.trust.authorizedReceipt };
  assert.throws(() => Reflect.apply(validateContentPublication, undefined, [
    claims, candidate, f.accepted, f.selected,
    { ...f.trust, candidateBinding: inspectPublicationTree(candidate, bounds) }
  ]), /noncontent/);
  const { authorizedReceipt: omitted, ...noReceipt } = f.trust;
  assert.equal(omitted.receiptId, "authorized-ledger-receipt");
  assert.throws(() => Reflect.apply(validateContentPublication, undefined, [
    claims, f.candidate, f.accepted, f.selected, noReceipt
  ]));
});

test("success receipt snapshots cannot be changed by subsequent candidate binding mutation", () => {
  const f = fixture();
  const candidate = { ...f.binding, validator: { ...f.binding.validator },
    sameRecipeBase: { ...f.binding.sameRecipeBase } };
  const receipt = validateContentPublication(candidate, f.candidate, f.accepted, f.selected, f.trust);
  candidate.head = gitId("subsequent head");
  candidate.validator.version = "subsequent implementation";
  candidate.sameRecipeBase.sha256 = digest("subsequent base");
  assert.equal(receipt.binding.head, f.binding.head);
  assert.equal(receipt.binding.validator.version, f.binding.validator.version);
  assert.equal(receipt.binding.sameRecipeBase.sha256, f.binding.sameRecipeBase.sha256);
  assert.equal(Object.isFrozen(receipt.binding.sameRecipeBase), true);
});

function queuedFixture() {
  const f = fixture();
  const replacement: ExportIndexIdentity = {
    id: f.selected.recipeId, locale: f.selected.locale, slug: f.selected.slug,
    state: "export", path: exportPath, sha256: f.selected.exportSha256, revisionId: f.selected.revisionId
  };
  return { ...f, replacement };
}

test("unrelated queued changes survive deterministic sorted rebase without changing selected revision", () => {
  const f = queuedFixture();
  const unrelated: ExportIndexIdentity = {
    id: "new-unrelated", locale: "en", slug: "other", state: "export",
    path: selectedExportPath("en", "other"), sha256: digest("unrelated update"), revisionId: "other-new-revision"
  };
  const result = rebaseQueuedPublication([unrelated], f.selected, f.selected.sameRecipeBase, f.replacement);
  const reversed = rebaseQueuedPublication(result.entries.slice().reverse(),
    f.selected, f.selected.sameRecipeBase, f.replacement);
  assert.deepEqual(result.entries, [unrelated, f.replacement]);
  assert.deepEqual(result.indexBytes, reversed.indexBytes);
  assert.equal(result.indexSha256, reversed.indexSha256);
  assert.equal(result.selected, f.selected);
  assert.equal(result.selected.revisionId, "opaque-revision-1");
  assert.equal(new TextDecoder().decode(result.indexBytes).endsWith("\n"), true);
});

for (const field of ["path", "publicCommit", "blobId", "sha256", "revisionId"] as const) {
  test(`queued same-recipe ${field} conflict fails without rewriting either version`, () => {
    const f = queuedFixture();
    const before = publicationBytesSha256(f.selected.exportBytes);
    assert.throws(() => rebaseQueuedPublication([], f.selected,
      { ...f.selected.sameRecipeBase, [field]: digest("competing public update") }, f.replacement),
    /same-recipe conflict/);
    assert.equal(publicationBytesSha256(f.selected.exportBytes), before);
  });
}

for (const field of ["id", "locale", "slug", "path", "sha256", "revisionId"] as const) {
  test(`rebase cannot replace selected ${field}`, () => {
    const f = queuedFixture();
    const replacement = { ...f.replacement, [field]: field === "locale" ? "en" : digest("changed") };
    assert.throws(() => rebaseQueuedPublication([], f.selected, f.selected.sameRecipeBase, replacement));
  });
}

test("queued rebase rejects duplicated logical entries and malformed selected bytes", () => {
  const f = queuedFixture();
  assert.throws(() => rebaseQueuedPublication([f.replacement, f.replacement],
    f.selected, f.selected.sameRecipeBase, f.replacement));
  assert.throws(() => rebaseQueuedPublication([], { ...f.selected, exportBytes: bytes("edited latest draft") },
    f.selected.sameRecipeBase, f.replacement));
});

const revisionDigest = (editable: string, locked: string) => digest(JSON.stringify({ editable, locked }));
const revision = (revisionId: string, editable: string, locked = "current routes/origin/dates"):
  RevisionSave<string, string> => ({
    revisionId, parentRevisionId: null, editable, locked, contentSha256: revisionDigest(editable, locked)
  });

test("revision save CAS preserves current and conflicting versions and verifies exact content", () => {
  const current = revision("current", "current text");
  const next = { ...revision("next", "new text"), parentRevisionId: "current" };
  assert.equal(saveRevisionCAS(current, current, next, revisionDigest, assert.equal), next);
  for (const expected of [
    { ...current, revisionId: "stale-tab" }, { ...current, contentSha256: digest("stale bytes") }
  ]) {
    assert.throws(() => saveRevisionCAS(current, expected, next, revisionDigest, assert.equal));
    assert.equal(current.editable, "current text");
    assert.equal(next.editable, "new text");
  }
  assert.throws(() => saveRevisionCAS(current, current, { ...next, parentRevisionId: "stale" }, revisionDigest, assert.equal));
  assert.throws(() => saveRevisionCAS(current, current, { ...next, revisionId: "current" }, revisionDigest, assert.equal));
  assert.throws(() => saveRevisionCAS(current, current, { ...next, contentSha256: digest("false bytes") }, revisionDigest, assert.equal));
  const changedLocks = { ...revision("next", "new text", "old routes"), parentRevisionId: "current" };
  assert.throws(() => saveRevisionCAS(current, current, changedLocks, revisionDigest, assert.equal));
  assert.throws(() => saveRevisionCAS({ ...current, editable: "changed behind current digest" },
    current, next, revisionDigest, assert.equal));
});

test("restore creates a new CAS revision, retains current locks and rejects unsupported adaptation", () => {
  const current = revision("current", "current text");
  const historical = revision("historical", "old text", "historical routes/origin/dates");
  const restored = restoreRevision(current, current, historical, "restore-new",
    (old) => old, revisionDigest);
  assert.equal(restored.editable, "old text");
  assert.equal(restored.locked, current.locked);
  assert.equal(restored.parentRevisionId, "current");
  assert.equal(restored.contentSha256, revisionDigest("old text", current.locked));
  for (const newId of ["current", "historical", ""]) {
    assert.throws(() => restoreRevision(current, current, historical, newId, (old) => old, revisionDigest));
  }
  assert.throws(() => restoreRevision(current, { ...current, contentSha256: digest("stale") },
    historical, "restore-new", (old) => old, revisionDigest));
  assert.throws(() => restoreRevision(current, current, historical, "restore-new",
    () => { throw new Error("unsupported schema/media restore"); }, revisionDigest), /unsupported/);
  assert.throws(() => restoreRevision(current, current,
    { ...historical, editable: "changed historical bytes" }, "restore-new", (old) => old, revisionDigest));
  assert.equal(historical.locked, "historical routes/origin/dates");
});

test("revision CAS compares revision ID and digest independently", () => {
  const current = revision("current", "text");
  assertRevisionCAS(current, current);
  assert.throws(() => assertRevisionCAS(current, { ...current, revisionId: "other" }));
  assert.throws(() => assertRevisionCAS(current, { ...current, contentSha256: digest("other") }));
});

test("pure fencing requires same actual target, holder, token, expiry, expected head and prior release", () => {
  const lease = { target: "sanitized-family-test-target", holder: "worker", token: 3, expiresAt: 100 };
  const head = gitId("head");
  const release = digest("last verified exact artifact");
  assertMutationCAS(lease, lease, 99, head, head, release, release);
  for (const worker of [
    { ...lease, target: "different actual target" }, { ...lease, holder: "stale worker" },
    { ...lease, token: 2 }, { ...lease, expiresAt: 101 }
  ]) {
    assert.throws(() => assertMutationCAS(worker, lease, 99, head, head, release, release));
  }
  assert.throws(() => assertMutationCAS(lease, lease, 100, head, head, release, release));
  assert.throws(() => assertMutationCAS(lease, lease, 99, head, gitId("moved head"), release, release));
  assert.throws(() => assertMutationCAS(lease, lease, 99, head, head, release, digest("new release")));
  assert.throws(() => assertMutationCAS(lease, lease, Number.NaN, head, head, release, release));
});
