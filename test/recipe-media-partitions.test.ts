import assert from "node:assert/strict";
import test from "node:test";
import { createEditorialGalleryMediaManifest } from "../src/content/editorial-media-manifest";
import {
  createRecipeMediaManifest,
  validateRecipeMediaManifestClosure
} from "../src/content/media-manifest";
import {
  createRecipeMediaPartitions,
  validateRecipeMediaOutputClosure,
  validateRecipeMediaRecordClosure,
  type RecipeMediaPartitionOptions,
  type RecipeMediaRetentionAuthorization,
  type RecipeMediaRetentionRequest
} from "../src/content/recipe-media-partitions";
import { recipeRecordSchema, type RecipeRecord } from "../src/content/schema";
import {
  ReleaseMediaOutputValidationError,
  validateReleaseMediaOutput
} from "../scripts/validate-release-media-output";
import { recipeFixture } from "./fixtures/recipe";

const hero = "/recipes/media/wordpress/900.jpg";
const step = "/recipes/media/wordpress/901.jpg";
const orphan = "/recipes/media/wordpress/902.jpg";
const master = createRecipeMediaManifest([{
  key: hero, bytes: 12, sha256: "a".repeat(64), sourceAttachmentId: "900"
}, {
  key: step, bytes: 24, sha256: "b".repeat(64), sourceAttachmentId: "901"
}]);
const emptyEditorial = createEditorialGalleryMediaManifest([]);
const original = recipeRecordSchema.parse({
  ...recipeFixture,
  recipe: {
    ...recipeFixture.recipe,
    heroMediaId: "wordpress-attachment:900",
    instructionGroups: [{
      name: null,
      sourceIndex: 3,
      steps: [{
        sourceIndex: 8,
        text: "Combine the ingredients.",
        mediaId: "wordpress-attachment:901"
      }]
    }]
  },
  media: [{
    id: "wordpress-attachment:900",
    sourceId: "900",
    path: hero,
    alt: null,
    width: 640,
    height: 480
  }, {
    id: "wordpress-attachment:901",
    sourceId: "901",
    path: step,
    alt: "Real step description",
    width: 640,
    height: 480
  }]
});

function options(records: readonly RecipeRecord[] = [original]): RecipeMediaPartitionOptions {
  return {
    records,
    trusted: {
      masterManifest: master,
      originals: [original],
      editorialGalleryManifest: emptyEditorial,
      editorialRecords: [],
      galleryRecords: []
    }
  };
}

function removeStepPhoto(): RecipeRecord {
  return recipeRecordSchema.parse({
    ...original,
    recipe: {
      ...original.recipe,
      instructionGroups: [{
        name: null,
        sourceIndex: 3,
        steps: [{ sourceIndex: 8, text: "Combine the ingredients.", mediaId: null }]
      }]
    },
    media: original.media.filter((asset) => asset.path !== step)
  });
}

// Sanitized local gate stub; this is not evidence of actual remote recovery.
function exactTestGate(request: RecipeMediaRetentionRequest): RecipeMediaRetentionAuthorization {
  return { ...request, evidenceSha256: "c".repeat(64) };
}

test("original-only partitions preserve strict closure and immutable master facts", () => {
  const before = JSON.stringify(master);
  const partitions = createRecipeMediaPartitions(options());
  assert.deepEqual(partitions.currentDelivery, master);
  assert.deepEqual(partitions.retainedOnly.entries, []);
  assert.deepEqual(partitions.currentKeys, [hero, step]);
  validateRecipeMediaManifestClosure([original], master);
  assert.equal(JSON.stringify(master), before);
  assert.deepEqual(createRecipeMediaPartitions(options()), partitions);
});

test("reference-preserving text/alt edit and first no-op conversion need no retention gate", () => {
  const edited = recipeRecordSchema.parse({
    ...original,
    title: "Updated wording",
    recipe: {
      ...original.recipe,
      notes: "Updated notes.",
      instructionGroups: original.recipe.instructionGroups.map((group) => ({
        ...group,
        steps: group.steps.map((item) => ({ ...item, text: "Mix gently." }))
      }))
    },
    media: original.media.map((asset) => ({ ...asset, alt: "Updated real description" }))
  });
  assert.deepEqual(createRecipeMediaPartitions(options([edited])), createRecipeMediaPartitions(options()));
  assert.deepEqual(createRecipeMediaPartitions(options([structuredClone(original)])),
    createRecipeMediaPartitions(options()));
});

test("record refs must exactly equal assets even without storage-schema parsing", () => {
  const missing: RecipeRecord = { ...original, media: [] };
  const extra: RecipeRecord = {
    ...original,
    recipe: { ...original.recipe, heroMediaId: null }
  };
  assert.throws(() => validateRecipeMediaRecordClosure(missing), /Missing referenced/);
  assert.throws(() => validateRecipeMediaRecordClosure(extra), /Unreferenced/);
  assert.throws(() => createRecipeMediaPartitions(options([missing])), /Missing referenced/);
});

test("photo removal and recipe deletion fail without independent exact recovery authority", () => {
  assert.throws(() => createRecipeMediaPartitions(options([removeStepPhoto()])),
    /requires exact trusted retention\/restore/);
  assert.throws(() => createRecipeMediaPartitions(options([])), /Recipe removal/);
});

test("replacing hero/step bindings fails even when the same asset set is still current", () => {
  const swapped = recipeRecordSchema.parse({
    ...original,
    recipe: {
      ...original.recipe,
      heroMediaId: "wordpress-attachment:901",
      instructionGroups: [{
        name: null,
        sourceIndex: 3,
        steps: [{ sourceIndex: 8, text: "Combine.", mediaId: "wordpress-attachment:900" }]
      }]
    }
  });
  assert.throws(() => createRecipeMediaPartitions(options([swapped])), /requires exact trusted/);
});

test("removing one photographed step fails even if another still uses its photo", () => {
  const prior = recipeRecordSchema.parse({
    ...original,
    recipe: {
      ...original.recipe,
      instructionGroups: [{
        name: null, sourceIndex: 3,
        steps: [
          { sourceIndex: 8, text: "Mix.", mediaId: "wordpress-attachment:901" },
          { sourceIndex: 9, text: "Stir.", mediaId: "wordpress-attachment:901" }
        ]
      }]
    }
  });
  const input = options();
  assert.throws(() => createRecipeMediaPartitions({
    ...input,
    trusted: { ...input.trusted, priorAcceptedRecords: [prior] }
  }), /requires exact trusted/);
});

test("trusted exact gate permits justified retention but excludes retained photos from delivery", () => {
  const partitions = createRecipeMediaPartitions({
    ...options([removeStepPhoto()]),
    requireRetentionRestore: exactTestGate
  });
  assert.deepEqual(partitions.currentKeys, [hero]);
  assert.deepEqual(partitions.retainedOnlyKeys, [step]);
  assert.deepEqual(partitions.retainedOnly.entries, [master.entries[1]]);
  assert.throws(() => validateRecipeMediaManifestClosure([removeStepPhoto()], master),
    /not referenced/);
  assert.equal("revisions" in partitions, false);
  assert.equal("evidenceSha256" in partitions.digests, false);
});

test("stale or wrong retention receipts cannot authorize another partition", () => {
  assert.throws(() => createRecipeMediaPartitions({
    ...options([removeStepPhoto()]),
    requireRetentionRestore: (request) => ({
      ...exactTestGate(request), currentReferencesSha256: "f".repeat(64)
    })
  }), /must bind the exact/);
  assert.throws(() => createRecipeMediaPartitions({
    ...options([removeStepPhoto()]),
    requireRetentionRestore: () => { throw new Error("Recovery remains unverified"); }
  }), /Recovery remains unverified/);
});

test("restoring a retained photo requires exact recovery authority too", () => {
  const input = options();
  const restore = {
    ...input,
    trusted: { ...input.trusted, priorAcceptedRecords: [removeStepPhoto()] }
  };
  assert.throws(() => createRecipeMediaPartitions(restore), /requires exact trusted/);
  assert.deepEqual(createRecipeMediaPartitions({
    ...restore, requireRetentionRestore: exactTestGate
  }).currentKeys, [hero, step]);
});

test("normal original-only local media behavior is not broadened or restricted", () => {
  const input = options([recipeFixture]);
  const partitions = createRecipeMediaPartitions({
    ...input,
    trusted: {
      ...input.trusted, originals: [recipeFixture], masterManifest: createRecipeMediaManifest([])
    }
  });
  assert.deepEqual(partitions.currentKeys, []);
  validateRecipeMediaRecordClosure(recipeFixture);
});

test("stale/missing/wrong byte master facts and attachment facts fail", () => {
  for (const entries of [
    [],
    master.entries.slice(0, 1),
    master.entries.map((entry) => ({ ...entry, bytes: entry.bytes + 1 })),
    master.entries.map((entry) => ({ ...entry, sha256: "f".repeat(64) }))
  ]) {
    assert.throws(() => createRecipeMediaPartitions({
      ...options(), masterManifest: createRecipeMediaManifest(entries)
    }), /must remain immutable/);
  }
  assert.throws(() => createRecipeMediaPartitions({
    ...options(),
    masterManifest: {
      ...master,
      entries: master.entries.map((entry) => ({ ...entry, sourceAttachmentId: "999" }))
    }
  }), /attachment ID/);
  const missingMaster = options();
  assert.throws(() => createRecipeMediaPartitions({
    ...missingMaster,
    trusted: { ...missingMaster.trusted, masterManifest: createRecipeMediaManifest([]) }
  }), /missing master facts/);
});

test("unjustified retained master orphans are not exempted", () => {
  const input = options();
  assert.throws(() => createRecipeMediaPartitions({
    ...input,
    trusted: {
      ...input.trusted,
      masterManifest: createRecipeMediaManifest([...master.entries, {
        key: orphan, bytes: 30, sha256: "c".repeat(64), sourceAttachmentId: "902"
      }])
    }
  }), /Unjustified.*orphan/);
});

test("authenticated revision specifically justifies a retained key without exposing private evidence", () => {
  const historical = recipeRecordSchema.parse({
    ...original,
    media: original.media.map((asset) => asset.path === step ? {
      ...asset, id: "wordpress-attachment:902", sourceId: "902", path: orphan
    } : asset),
    recipe: {
      ...original.recipe,
      instructionGroups: [{
        name: null, sourceIndex: 3,
        steps: [{ sourceIndex: 8, text: "Old mix.", mediaId: "wordpress-attachment:902" }]
      }]
    }
  });
  const input = options();
  const partitions = createRecipeMediaPartitions({
    ...input,
    trusted: {
      ...input.trusted,
      masterManifest: createRecipeMediaManifest([...master.entries, {
        key: orphan, bytes: 30, sha256: "c".repeat(64), sourceAttachmentId: "902"
      }]),
      revisions: [{
        revisionId: "sanitized-private-revision",
        documentSha256: "d".repeat(64),
        record: historical
      }]
    }
  });
  assert.deepEqual(partitions.retainedOnlyKeys, [orphan]);
  assert.equal(JSON.stringify(partitions).includes("sanitized-private-revision"), false);
});

test("wrong asset dimensions/identity and new keys cannot enter current delivery", () => {
  const wrongDimensions: RecipeRecord = {
    ...original,
    media: original.media.map((asset) => ({ ...asset, width: 100 }))
  };
  assert.throws(() => createRecipeMediaPartitions(options([wrongDimensions])), /Unapproved/);
  const wrongAttachment: RecipeRecord = {
    ...original,
    media: original.media.map((asset) => ({ ...asset, sourceId: "999" }))
  };
  assert.throws(() => createRecipeMediaPartitions(options([wrongAttachment])), /attachment facts/);
  const otherRecipe: RecipeRecord = { ...original, id: "authored:recipe:new" };
  assert.throws(() => createRecipeMediaPartitions(options([original, otherRecipe])), /new ingest/);
});

test("output seen keys are exactly current delivery, never retained-only or master coverage", () => {
  const partitions = createRecipeMediaPartitions({
    ...options([removeStepPhoto()]), requireRetentionRestore: exactTestGate
  });
  validateRecipeMediaOutputClosure(partitions, [hero, hero]);
  assert.throws(() => validateRecipeMediaOutputClosure(partitions, [hero, step]), /non-current/);
  assert.throws(() => validateRecipeMediaOutputClosure(partitions, []), /missing current/);
  assert.throws(() => validateRecipeMediaOutputClosure(partitions, [hero, orphan]), /non-current/);
});

test("release scanner cannot override current delivery with the immutable master manifest", () => {
  const partitions = createRecipeMediaPartitions({
    ...options([removeStepPhoto()]), requireRetentionRestore: exactTestGate
  });
  assert.throws(() => validateReleaseMediaOutput({
    mediaPartitions: partitions,
    mediaManifest: master,
    mediaBaseUrl: "https://media.example.test/container"
  }), ReleaseMediaOutputValidationError);
});

test("editorial/gallery manifest and reference delivery remain strict and unchanged", () => {
  const entry = {
    key: "/editorial/media/wordpress/81.jpg", bytes: 10, sha256: "e".repeat(64),
    source: { system: "wordpress", attachmentId: 81 },
    width: 20, height: 20
  } as const;
  assert.throws(() => createRecipeMediaPartitions({
    ...options(), editorialGalleryManifest: createEditorialGalleryMediaManifest([entry])
  }), /must remain immutable/);
  const input = options();
  assert.throws(() => createRecipeMediaPartitions({
    ...input,
    trusted: { ...input.trusted, editorialGalleryManifest: createEditorialGalleryMediaManifest([entry]) }
  }), /not referenced/);
});

test("bounded media catalogs reject duplicate recipe identities and oversized evidence", () => {
  assert.throws(() => createRecipeMediaPartitions(options([original, original])), /duplicate/);
  assert.throws(() => createRecipeMediaPartitions(options(Array.from({ length: 1025 }, () => original))),
    /bounded/);
});
