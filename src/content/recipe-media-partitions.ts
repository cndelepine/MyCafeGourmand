import { createHash } from "node:crypto";
import {
  parseEditorialGalleryMediaManifest,
  validateEditorialGalleryMediaManifestClosure,
  type EditorialGalleryMediaManifest
} from "./editorial-media-manifest";
import type { EditorialPageRecord } from "./editorial-schema";
import type { GalleryRecord } from "./gallery-schema";
import {
  parseWordPressRecipeMediaObjectKey,
  recipeMediaPathKey,
  validateRecipeMediaPath
} from "./media";
import {
  createRecipeMediaManifest,
  parseRecipeMediaManifest,
  validateRecipeMediaManifestClosure,
  type RecipeMediaManifest
} from "./media-manifest";
import { recipeContentLimits, type RecipeRecord } from "./schema";

export type RecipeMediaRevisionEvidence = {
  readonly revisionId: string;
  readonly documentSha256: string;
  readonly record: RecipeRecord;
};

export type RecipeMediaRetentionRequest = {
  readonly masterSha256: string;
  readonly priorReferencesSha256: string;
  readonly currentReferencesSha256: string;
  readonly currentDeliverySha256: string;
  readonly retainedSha256: string;
};

export type RecipeMediaRetentionAuthorization = RecipeMediaRetentionRequest & {
  readonly evidenceSha256: string;
};

export type RecipeMediaPartitionOptions = {
  readonly records: readonly RecipeRecord[];
  readonly masterManifest?: RecipeMediaManifest;
  readonly editorialGalleryManifest?: EditorialGalleryMediaManifest;
  readonly editorialRecords?: readonly EditorialPageRecord[];
  readonly galleryRecords?: readonly GalleryRecord[];
  readonly trusted: {
    readonly masterManifest: RecipeMediaManifest;
    readonly originals: readonly RecipeRecord[];
    readonly revisions?: readonly RecipeMediaRevisionEvidence[];
    readonly priorAcceptedRecords?: readonly RecipeRecord[];
    readonly editorialGalleryManifest: EditorialGalleryMediaManifest;
    readonly editorialRecords: readonly EditorialPageRecord[];
    readonly galleryRecords: readonly GalleryRecord[];
  };
  /**
   * Trusted code must authenticate exact retention, portable restoration and
   * retained-byte recovery evidence for this request, or throw. Never load this
   * function or its authority from candidate JSON. Local facts prove no remote
   * recovery capability; omission keeps destructive reference edits blocked.
   */
  readonly requireRetentionRestore?: (
    request: RecipeMediaRetentionRequest
  ) => RecipeMediaRetentionAuthorization;
};

export type RecipeMediaPartitions = {
  readonly currentDelivery: RecipeMediaManifest;
  readonly retainedOnly: RecipeMediaManifest;
  readonly editorialGalleryDelivery: EditorialGalleryMediaManifest;
  readonly currentKeys: readonly string[];
  readonly retainedOnlyKeys: readonly string[];
  readonly digests: RecipeMediaRetentionRequest & {
    readonly editorialGallerySha256: string;
  };
};

function digest(value: unknown) {
  return createHash("sha256").update(`${JSON.stringify(value, null, 2)}\n`).digest("hex");
}

function compare(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function recordKey(record: RecipeRecord) {
  return `${record.locale}:${record.id}`;
}

function assertBoundedRecords(records: readonly RecipeRecord[], label: string) {
  if (records.length > recipeContentLimits.maxCatalogRecords) {
    throw new Error(`${label} exceeds the bounded recipe catalog.`);
  }
  const identities = new Set<string>();
  const locales = new Map<string, number>();
  for (const record of records) {
    const localeCount = (locales.get(record.locale) ?? 0) + 1;
    if (localeCount > recipeContentLimits.maxLocaleRecords) {
      throw new Error(`${label} exceeds the bounded locale recipe catalog.`);
    }
    locales.set(record.locale, localeCount);
    const identity = recordKey(record);
    if (identities.has(identity)) {
      throw new Error(`${label} has duplicate recipe identity: ${identity}`);
    }
    identities.add(identity);
    validateRecipeMediaRecordClosure(record);
  }
}

/** Independent of the storage-version adapter: assets are exactly live refs. */
export function validateRecipeMediaRecordClosure(record: RecipeRecord) {
  if (
    record.media.length > recipeContentLimits.maxMedia
    || record.recipe.instructionGroups.length > recipeContentLimits.maxInstructionGroups
    || record.recipe.instructionGroups.some(
      (group) => group.steps.length > recipeContentLimits.maxStepsPerGroup
    )
  ) {
    throw new Error(`Recipe media exceeds bounds: ${record.id}`);
  }
  const assets = new Map<string, RecipeRecord["media"][number]>();
  const paths = new Set<string>();
  for (const asset of record.media) {
    validateRecipeMediaPath(asset.path);
    const pathKey = recipeMediaPathKey(asset.path);
    if (assets.has(asset.id) || paths.has(pathKey)) {
      throw new Error(`Duplicate recipe media asset: ${record.id} (${asset.id})`);
    }
    if (asset.path.startsWith("/recipes/media/wordpress")) {
      const key = parseWordPressRecipeMediaObjectKey(asset.path);
      if (asset.id !== `wordpress-attachment:${key.attachmentId}`
        || asset.sourceId !== key.attachmentId) {
        throw new Error(`Wrong recipe media attachment facts: ${record.id} (${asset.id})`);
      }
    } else if (asset.id.startsWith("wordpress-attachment:")) {
      throw new Error(`WordPress attachment requires managed media: ${record.id} (${asset.id})`);
    }
    assets.set(asset.id, asset);
    paths.add(pathKey);
  }
  const references = new Set([
    record.recipe.heroMediaId,
    ...record.recipe.instructionGroups.flatMap((group) =>
      group.steps.map((step) => step.mediaId)
    )
  ].filter((id): id is string => id !== null));
  for (const id of references) {
    if (!assets.has(id)) {
      throw new Error(`Missing referenced recipe media asset: ${record.id} (${id})`);
    }
  }
  for (const id of assets.keys()) {
    if (!references.has(id)) {
      throw new Error(`Unreferenced recipe media asset: ${record.id} (${id})`);
    }
  }
}

function assetFacts(asset: RecipeRecord["media"][number]) {
  return {
    id: asset.id,
    sourceId: asset.sourceId,
    path: asset.path,
    width: asset.width,
    height: asset.height
  };
}

function referenceBindings(record: RecipeRecord) {
  const paths = new Map(record.media.map((asset) => [asset.id, asset.path]));
  const bindings: string[] = [];
  if (record.recipe.heroMediaId !== null) {
    bindings.push(JSON.stringify(["hero", record.recipe.heroMediaId,
      paths.get(record.recipe.heroMediaId)]));
  }
  for (const group of record.recipe.instructionGroups) {
    for (const step of group.steps) {
      if (step.mediaId !== null) {
        bindings.push(JSON.stringify(["step", group.sourceIndex, step.sourceIndex,
          step.mediaId, paths.get(step.mediaId)]));
      }
    }
  }
  return bindings.sort(compare);
}

function referenceInventory(records: readonly RecipeRecord[]) {
  return records.map((record) => ({
    identity: recordKey(record),
    references: referenceBindings(record),
    assets: record.media.map(assetFacts).sort((left, right) => compare(left.id, right.id))
  })).sort((left, right) => compare(left.identity, right.identity));
}

function hasRemovedBinding(prior: RecipeRecord, current: RecipeRecord) {
  const available = new Map<string, number>();
  for (const binding of referenceBindings(current)) {
    available.set(binding, (available.get(binding) ?? 0) + 1);
  }
  for (const binding of referenceBindings(prior)) {
    const count = available.get(binding) ?? 0;
    if (count === 0) {
      return true;
    }
    available.set(binding, count - 1);
  }
  return false;
}

function unchangedPublicMedia(
  records: readonly (EditorialPageRecord | GalleryRecord)[]
) {
  return records.map((record) => ({
    id: record.id,
    media: record.media ?? []
  })).sort((left, right) => compare(left.id, right.id));
}

/**
 * Inputs in `trusted` must come from independently authenticated originals,
 * accepted revisions and policy, not assertions supplied by an export.
 * Revision digests are exact source-document facts authenticated by the caller;
 * normalized records cannot re-prove the original document's byte digest.
 * Retention justification stays private and is deliberately absent from results.
 */
export function createRecipeMediaPartitions(
  options: RecipeMediaPartitionOptions
): RecipeMediaPartitions {
  const trusted = options.trusted;
  const master = parseRecipeMediaManifest(trusted.masterManifest);
  const candidateMaster = parseRecipeMediaManifest(options.masterManifest ?? master);
  if (digest(candidateMaster) !== digest(master)) {
    throw new Error("Recipe media master facts must remain immutable.");
  }
  assertBoundedRecords(trusted.originals, "Original evidence");
  assertBoundedRecords(options.records, "Current catalog");
  const revisions = trusted.revisions ?? [];
  if (revisions.length > recipeContentLimits.maxCatalogRecords) {
    throw new Error("Revision media evidence exceeds bounds.");
  }
  const revisionIds = new Set<string>();
  for (const revision of revisions) {
    if (!/^[a-f0-9]{64}$/u.test(revision.documentSha256)
      || revision.revisionId.length === 0
      || revision.revisionId.length > recipeContentLimits.maxStringLength
      || revisionIds.has(revision.revisionId)) {
      throw new Error("Invalid authenticated revision media evidence.");
    }
    revisionIds.add(revision.revisionId);
    validateRecipeMediaRecordClosure(revision.record);
  }
  const evidence = [...trusted.originals, ...revisions.map((revision) => revision.record)];
  const masterByKey = new Map(master.entries.map((entry) => [entry.key, entry]));
  const justified = new Set<string>();
  const factsByRecipe = new Map<string, Set<string>>();
  for (const record of evidence) {
    const facts = factsByRecipe.get(recordKey(record)) ?? new Set<string>();
    for (const asset of record.media) {
      facts.add(digest(assetFacts(asset)));
      if (asset.path.startsWith("/recipes/media/wordpress/")) {
        if (!masterByKey.has(asset.path)) {
          throw new Error(`Authenticated media is missing master facts: ${asset.path}`);
        }
        justified.add(asset.path);
      }
    }
    factsByRecipe.set(recordKey(record), facts);
  }
  for (const entry of master.entries) {
    if (!justified.has(entry.key)) {
      throw new Error(`Unjustified recipe media master orphan: ${entry.key}`);
    }
  }
  const currentKeys = new Set<string>();
  for (const record of options.records) {
    for (const asset of record.media) {
      if (!factsByRecipe.get(recordKey(record))?.has(digest(assetFacts(asset)))) {
        throw new Error(`Unapproved recipe media facts or new ingest: ${record.id} (${asset.id})`);
      }
      if (asset.path.startsWith("/recipes/media/wordpress/")) {
        currentKeys.add(asset.path);
      }
    }
  }
  const currentDelivery = createRecipeMediaManifest(
    master.entries.filter((entry) => currentKeys.has(entry.key))
  );
  const retainedOnly = createRecipeMediaManifest(
    master.entries.filter((entry) => !currentKeys.has(entry.key))
  );
  validateRecipeMediaManifestClosure(options.records, currentDelivery);

  const editorialGalleryDelivery = parseEditorialGalleryMediaManifest(
    trusted.editorialGalleryManifest
  );
  if (digest(parseEditorialGalleryMediaManifest(
    options.editorialGalleryManifest ?? editorialGalleryDelivery
  )) !== digest(editorialGalleryDelivery)) {
    throw new Error("Editorial/gallery media master facts must remain immutable.");
  }
  const editorial = options.editorialRecords ?? trusted.editorialRecords;
  const galleries = options.galleryRecords ?? trusted.galleryRecords;
  if (digest(unchangedPublicMedia([...editorial, ...galleries])) !== digest(
    unchangedPublicMedia([...trusted.editorialRecords, ...trusted.galleryRecords])
  )) {
    throw new Error("Editorial/gallery media delivery must remain unchanged.");
  }
  validateEditorialGalleryMediaManifestClosure(editorial, galleries, editorialGalleryDelivery);

  const prior = trusted.priorAcceptedRecords ?? trusted.originals;
  assertBoundedRecords(prior, "Prior accepted catalog");
  const currentByIdentity = new Map(options.records.map((record) => [recordKey(record), record]));
  let destructive = false;
  for (const record of prior) {
    const current = currentByIdentity.get(recordKey(record));
    if (current === undefined) {
      throw new Error(`Recipe removal is not permitted: ${record.id}`);
    }
    if (hasRemovedBinding(record, current)) {
      destructive = true;
    }
    const priorAssets = new Set(record.media.map((asset) => digest(assetFacts(asset))));
    if (current.media.some((asset) => !priorAssets.has(digest(assetFacts(asset))))) {
      destructive = true;
    }
  }
  const digests = {
    masterSha256: digest(master),
    priorReferencesSha256: digest(referenceInventory(prior)),
    currentReferencesSha256: digest(referenceInventory(options.records)),
    currentDeliverySha256: digest(currentDelivery),
    retainedSha256: digest(retainedOnly),
    editorialGallerySha256: digest(editorialGalleryDelivery)
  };
  if (destructive) {
    if (options.requireRetentionRestore === undefined) {
      throw new Error("Photo removal/replacement requires exact trusted retention/restore evidence.");
    }
    const request: RecipeMediaRetentionRequest = {
      masterSha256: digests.masterSha256,
      priorReferencesSha256: digests.priorReferencesSha256,
      currentReferencesSha256: digests.currentReferencesSha256,
      currentDeliverySha256: digests.currentDeliverySha256,
      retainedSha256: digests.retainedSha256
    };
    const authorization = options.requireRetentionRestore(Object.freeze(request));
    if (authorization === null || typeof authorization !== "object"
      || !/^[a-f0-9]{64}$/u.test(authorization.evidenceSha256)
      || authorization.masterSha256 !== request.masterSha256
      || authorization.priorReferencesSha256 !== request.priorReferencesSha256
      || authorization.currentReferencesSha256 !== request.currentReferencesSha256
      || authorization.currentDeliverySha256 !== request.currentDeliverySha256
      || authorization.retainedSha256 !== request.retainedSha256) {
      throw new Error("Retention/restore authorization must bind the exact media partitions.");
    }
  }
  return {
    currentDelivery,
    retainedOnly,
    editorialGalleryDelivery,
    currentKeys: [...currentDelivery.entries.map((entry) => entry.key),
      ...editorialGalleryDelivery.entries.map((entry) => entry.key)].sort(compare),
    retainedOnlyKeys: retainedOnly.entries.map((entry) => entry.key),
    digests
  };
}

export function validateRecipeMediaOutputClosure(
  partitions: RecipeMediaPartitions,
  seenKeys: Iterable<string>
) {
  const seen = new Set<string>();
  const current = new Set(partitions.currentKeys);
  for (const key of seenKeys) {
    if (!current.has(key)) {
      throw new Error(`Output contains non-current media: ${key}`);
    }
    seen.add(key);
  }
  for (const key of current) {
    if (!seen.has(key)) {
      throw new Error(`Output is missing current media: ${key}`);
    }
  }
}
