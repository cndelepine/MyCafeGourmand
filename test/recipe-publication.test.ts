import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAuthoredRecipeDocument } from "../src/content/authored-recipe";
import {
  acceptPublicDates, editDuration, editIngredientQuantity, editNutrition, editQuantity,
  nextDisplayIndex, rawOnlyDuration, rawOnlyIngredient, rawOnlyNutrition, rawOnlyQuantity,
  validateRecipeEditingPairs, initializeAuthoredEditingIndexes
} from "../src/content/recipe-editing";
import { proposeAuthoredRecipeSlug } from "../src/content/recipe-address";
import {
  convertOriginalRecipe, createOriginalInventory, createOriginalPublicationIndex,
  loadRecipePublicationSources, loadPublicationIndex, parsePublicationSource, publicationDigest, publicationExportPath,
  publicationJson, recipePublicationIndexSchema, resolveRecipePublication
} from "../src/content/recipe-publication";
import { assertPublicationProjectionEquivalent } from "../src/content/recipe-publication-projection";
import { authoredRecipeDocumentV2Schema, normalizeRecipeDocument, wordpressRecipeRecordV1Schema, type ImportedRecipeDocumentV2 } from "../src/content/schema";
import { formatIngredient } from "../src/lib/scale-quantity";
import { recipeFixture } from "./fixtures/recipe";

function fixture(locale: "en" | "fr" | "ru" = "en") {
  const record = wordpressRecipeRecordV1Schema.parse({
    ...recipeFixture, locale,
    taxonomies: [...recipeFixture.taxonomies, {
      scope: "recipe", taxonomy: "course", sourceId: null, sourceTaxonomyId: null,
      name: "Second ordered taxonomy", slug: "second-ordered-taxonomy"
    }],
    redirectFrom: [`/${locale === "en" ? "" : `${locale}/`}historical-fixture/`],
    recipe: {
      ...recipeFixture.recipe,
      servingsAdvancedEnabled: false,
      servingsAdvanced: { diameter: 1, height: 2, length: 3, shape: "round", unit: "cm", width: 4 },
      nutrition: { calories: { raw: "123 source calories", value: 123 }, servingSize: null, servingUnit: null },
      equipment: [{ sourceIndex: 7, sourceId: "44", name: "Bowl", amount: null, notes: null }],
      instructionGroups: recipeFixture.recipe.instructionGroups.map((group) => ({
        ...group, sourceIndex: 9, name: "Method"
      }))
    }
  });
  const originals = [{
    path: `content/recipes/${locale}/${record.slug}.json`,
    bytes: Buffer.from(publicationJson(record))
  }];
  const inventory = createOriginalInventory(originals);
  const document = convertOriginalRecipe(record, inventory.entries[0]!.origin);
  const priorIndex = createOriginalPublicationIndex(inventory);
  function resolve(candidate = document, exportsPresent = true, acceptedAt?: string) {
    const source = { path: publicationExportPath(candidate), bytes: Buffer.from(publicationJson(candidate)) };
    const index = recipePublicationIndexSchema.parse({
      ...priorIndex,
      entries: [{
        ...priorIndex.entries[0], state: "export", path: source.path,
        sha256: publicationDigest(source.bytes), revisionId: "fixture_revision"
      }]
    });
    return resolveRecipePublication({
      originals, exports: exportsPresent ? [source] : [], index, priorIndex,
      trustedInventory: inventory, trustedInventoryDigest: publicationDigest(publicationJson(inventory)),
      trustedPublicAcceptances: acceptedAt === undefined ? [] : [{
        id: candidate.id, exportSha256: publicationDigest(source.bytes), acceptedAt
      }]
    });
  }
  return { record, document, originals, inventory, priorIndex, resolve };
}

for (const locale of ["en", "fr", "ru"] as const) {
  test(`standalone imported v2 preserves shared normal/print/scaling/SEO/catalog in ${locale}`, () => {
    const f = fixture(locale);
    assert.equal(f.document.id, f.record.id);
    assert.equal(f.document.source.system, "imported");
    assert.equal(f.document.recipe.instructionGroups[0]?.displayIndex, 9);
    assert.doesNotThrow(() => validateRecipeEditingPairs(f.document, f.document));
    assertPublicationProjectionEquivalent([f.record], f.resolve().records);
  });
}

test("untouched absent/null/empty optional containers and quantity variants survive conversion", () => {
  for (const equipment of [undefined, null, []]) {
    const f = fixture();
    const record = structuredClone(f.record);
    if (equipment === undefined) {
      delete record.recipe.equipment;
    } else {
      record.recipe.equipment = equipment;
    }
    delete record.recipe.nutrition;
    const originals = [{ path: f.originals[0]!.path, bytes: Buffer.from(publicationJson(record)) }];
    const inventory = createOriginalInventory(originals);
    const candidate = convertOriginalRecipe(record, inventory.entries[0]!.origin);
    assert.equal(Object.hasOwn(candidate.recipe, "equipment"), equipment !== undefined);
    assert.equal(Object.hasOwn(candidate.recipe, "nutrition"), false);
    assert.deepEqual(candidate.recipe.equipment, equipment);
    assert.deepEqual(candidate.recipe.servings, record.recipe.servings);
    assert.deepEqual(candidate.recipe.ingredientGroups[0]?.items[3]?.quantity, null);
  }
});

const projectionMutations: ReadonlyArray<[string, (document: ImportedRecipeDocumentV2) => void]> = [
  ["taxonomy order/eyebrow", (d) => { d.taxonomies.reverse(); }],
  ["indexes/anchors", (d) => { d.recipe.instructionGroups[0]!.displayIndex = 10; }],
  ["optional/null/empty", (d) => { d.recipe.equipment = null; }],
  ["equipment omission", (d) => { delete d.recipe.equipment; }],
  ["nutrition omission", (d) => { delete d.recipe.nutrition; }],
  ["advanced omission", (d) => { delete d.recipe.servingsAdvanced; }],
  ["editorial hidden omission", (d) => { d.editorial.content = null; }],
  ["SEO change", (d) => { d.seo = { title: "Changed metadata", description: null }; }],
  ["image alt/dimensions", (d) => { d.media[0]!.width = 321; }]
];
for (const [name, mutate] of projectionMutations) {
  test(`seeded projection corruption detected: ${name}`, () => {
    const f = fixture();
    const candidate = structuredClone(f.document);
    mutate(candidate);
    assert.throws(() => assertPublicationProjectionEquivalent([f.record], [normalizeRecipeDocument(candidate)]), /projection differs/u);
  });
}

test("inventory catches historical source loss independently of generated manifest and source discriminator", () => {
  const f = fixture();
  const document = structuredClone(f.document);
  document.redirectFrom = [];
  assert.throws(() => f.resolve(document), /historical source coverage/u);
});

test("missing activated export, changed origin and private audit fields fail closed", () => {
  const f = fixture();
  assert.throws(() => f.resolve(f.document, false), /activated export/u);
  const changed = structuredClone(f.document);
  changed.origin.sha256 = "0".repeat(64);
  assert.throws(() => f.resolve(changed), /origin mismatch/u);
  assert.throws(() => parsePublicationSource({
    path: publicationExportPath(f.document),
    bytes: Buffer.from(publicationJson({ ...f.document, audit: { email: "sanitized@example.invalid" } }))
  }));
});

test("index refuses deactivation, missing original, unindexed/duplicate export and original byte changes", () => {
  const f = fixture();
  const activated = f.resolve();
  const exports = [{ path: publicationExportPath(f.document), bytes: Buffer.from(publicationJson(f.document)) }];
  const options = {
    originals: f.originals, exports, index: activated.index, priorIndex: f.priorIndex,
    trustedInventory: f.inventory, trustedInventoryDigest: publicationDigest(publicationJson(f.inventory))
  };
  assert.throws(() => resolveRecipePublication({ ...options, index: f.priorIndex, priorIndex: activated.index }), /reversed/u);
  assert.throws(() => resolveRecipePublication({ ...options, index: { ...f.priorIndex, entries: [] } }), /missing/u);
  assert.throws(() => resolveRecipePublication({ ...options, index: f.priorIndex }), /Unindexed/u);
  assert.throws(() => resolveRecipePublication({ ...options, exports: [...exports, ...exports] }), /Duplicate/u);
  assert.throws(() => resolveRecipePublication({
    ...options, originals: [{ ...f.originals[0]!, bytes: Buffer.from(publicationJson({ ...f.record, title: "Changed original" })) }]
  }), /inventory changed/u);
  const rebound = {
    ...activated.index,
    entries: activated.index.entries.map((entry) => entry.state === "export"
      ? { ...entry, sha256: "0".repeat(64) } : entry)
  };
  assert.throws(() => resolveRecipePublication({
    ...options, index: rebound, priorIndex: activated.index
  }), /revision identity/u);
});

test("changed pairs are coherent or raw-only; reordering cannot hide stale ingredient values", () => {
  const f = fixture();
  const candidate = structuredClone(f.document);
  const item = candidate.recipe.ingredientGroups[0]!.items[0]!;
  candidate.recipe.ingredientGroups[0]!.items[0] = editIngredientQuantity(item, 2);
  candidate.recipe.servings = editQuantity({ min: 7, max: 8 }, "servings");
  candidate.recipe.times.prep = editDuration(45, "en");
  candidate.recipe.nutrition = { calories: editNutrition(200), servingSize: null, servingUnit: null };
  assert.doesNotThrow(() => validateRecipeEditingPairs(f.document, candidate));
  assert.equal(formatIngredient(normalizeRecipeDocument(candidate).recipe.ingredientGroups[0]!.items[0]!, 3), "6 lb ground turkey");
  candidate.recipe.ingredientGroups[0]!.items.reverse();
  assert.doesNotThrow(() => validateRecipeEditingPairs(f.document, candidate));
  const stale = candidate.recipe.ingredientGroups[0]!.items.find((entry) => entry.displayIndex === 0)!;
  stale.raw = "three handfuls";
  assert.throws(() => validateRecipeEditingPairs(f.document, candidate), /stale/u);
  const index = candidate.recipe.ingredientGroups[0]!.items.indexOf(stale);
  candidate.recipe.ingredientGroups[0]!.items[index] = rawOnlyIngredient(stale, stale.raw);
  candidate.recipe.servings = rawOnlyQuantity("a crowd");
  candidate.recipe.times.prep = rawOnlyDuration("until ready");
  candidate.recipe.nutrition = { calories: rawOnlyNutrition("unknown"), servingSize: null, servingUnit: null };
  assert.doesNotThrow(() => validateRecipeEditingPairs(f.document, candidate));
  assert.equal(formatIngredient(normalizeRecipeDocument(candidate).recipe.ingredientGroups[0]!.items[index]!, 3), "three handfuls");
});

for (const field of ["servings", "prep", "custom", "nutrition"] as const) {
  test(`seeded changed ${field} tuple rejects stale parsed number`, () => {
    const f = fixture();
    const candidate = structuredClone(f.document);
    if (field === "servings") {
      candidate.recipe.servings = { raw: "a crowd", value: 6, unit: null, scalable: false };
    } else if (field === "prep") {
      candidate.recipe.times.prep = { raw: "overnight", minutes: 30 };
    } else if (field === "custom") {
      candidate.recipe.times.custom = { label: null, duration: { raw: "until ready", minutes: 40 } };
    } else {
      candidate.recipe.nutrition = { calories: { raw: "unknown", value: 123 }, servingSize: null, servingUnit: null };
    }

    assert.throws(() => validateRecipeEditingPairs(f.document, candidate), /stale/u);
  });
}

test("editing one nutrition amount preserves the untouched imported amount tuple verbatim", () => {
  const f = fixture();
  const base = structuredClone(f.document);
  base.recipe.nutrition = {
    calories: { raw: "123 source calories", value: 123 },
    servingSize: { raw: "1 original serving", value: 1 }, servingUnit: "servings"
  };
  const candidate = structuredClone(base);
  candidate.recipe.nutrition = { ...base.recipe.nutrition, calories: editNutrition(200) };
  assert.doesNotThrow(() => validateRecipeEditingPairs(base, candidate));
  candidate.recipe.nutrition.servingUnit = "cups";
  assert.throws(() => validateRecipeEditingPairs(base, candidate), /stale/u);
  candidate.recipe.nutrition.servingSize = rawOnlyNutrition("a handful");
  assert.throws(() => validateRecipeEditingPairs(base, candidate), /structured unit/u);
  candidate.recipe.nutrition.servingUnit = null;
  assert.doesNotThrow(() => validateRecipeEditingPairs(base, candidate));
});

test("last photo removal is blocked while reference-preserving text edits remain valid", () => {
  const f = fixture();
  const text = structuredClone(f.document);
  text.title = "New title, same stable URL";
  text.modifiedAt = "2026-10-04T01:00:00Z";
  assert.doesNotThrow(() => f.resolve(text, true, "2026-10-04T01:00:00Z"));
  text.recipe.heroMediaId = null;
  text.media = text.media.filter((media) => media.id !== "hero");
  assert.throws(() => f.resolve(text, true, "2026-10-04T01:00:00Z"), /retention recovery/u);
});

test("closed export loader rejects symlinks, unknown files and nested directories", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "recipe-publication-fixture-"));
  try {
    const locale = path.join(root, "content/published-recipes/en");
    mkdirSync(locale, { recursive: true });
    writeFileSync(path.join(locale, "draft.txt"), "{}");
    assert.throws(() => loadRecipePublicationSources(root, "content/published-recipes"), /Unsupported/u);
    rmSync(path.join(locale, "draft.txt"));
    mkdirSync(path.join(locale, "nested"));
    assert.throws(() => loadRecipePublicationSources(root, "content/published-recipes"), /Unsupported/u);
    rmSync(path.join(locale, "nested"), { recursive: true });
    symlinkSync(path.join(root, "content"), path.join(locale, "alias.json"));
    assert.throws(() => loadRecipePublicationSources(root, "content/published-recipes"), /Symbolic/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("index loader requires bounded canonical regular JSON without private fields or duplicate IDs", () => {
  const f = fixture();
  const root = mkdtempSync(path.join(os.tmpdir(), "recipe-index-fixture-"));
  const filename = path.join(root, "content/recipe-publication-index.json");
  try {
    mkdirSync(path.dirname(filename));
    writeFileSync(filename, publicationJson(f.priorIndex));
    assert.deepEqual(loadPublicationIndex(root), f.priorIndex);
    writeFileSync(filename, JSON.stringify(f.priorIndex));
    assert.throws(() => loadPublicationIndex(root), /canonical/u);
    writeFileSync(filename, publicationJson({ ...f.priorIndex, privateHistory: [] }));
    assert.throws(() => loadPublicationIndex(root));
    assert.throws(() => recipePublicationIndexSchema.parse({
      ...f.priorIndex, entries: [...f.priorIndex.entries, ...f.priorIndex.entries]
    }));
    rmSync(filename);
    symlinkSync(path.join(root, "missing.json"), filename);
    assert.throws(() => loadPublicationIndex(root), /bounded regular/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("existing image-free authored v2 retains optional absence; new exports validate all new tuples", () => {
  const document = createAuthoredRecipeDocument({
    locale: "fr", slug: "new-fixture", title: "New fixture", description: null,
    publishedAt: null, modifiedAt: null, categories: [], seo: null,
    recipe: {
      notes: null, servings: null,
      times: { prep: null, cook: null, rest: null, total: null, custom: null },
      ingredientGroups: [{ name: null, items: [{ raw: "salt", quantity: null, name: "salt", notes: null }] }],
      instructionGroups: [{ name: null, steps: [{ text: "Mix." }] }]
    }
  }, "119642b8-18b3-42b9-a426-b2be7e42c572", "2026-10-04T00:00:00Z");
  assert.equal(Object.hasOwn(document, "origin"), false);
  assert.equal(Object.hasOwn(document.recipe, "equipment"), false);
  assert.doesNotThrow(() => validateRecipeEditingPairs(null, document));
  assert.equal(nextDisplayIndex([{ displayIndex: 0 }, { displayIndex: 2 }]), 1);
  const accepted = acceptPublicDates(null, document, "2026-10-04T01:00:00Z");
  assert.equal(accepted.publishedAt, accepted.modifiedAt);
  assert.equal(document.publishedAt, null);
  assert.deepEqual(acceptPublicDates(accepted, accepted, "2026-10-04T02:00:00Z"), accepted);
  const indexed = initializeAuthoredEditingIndexes(document);
  assert.equal(Object.hasOwn(indexed.recipe, "equipment"), false);
  indexed.recipe.ingredientGroups[0]!.items.reverse();
  assert.doesNotThrow(() => validateRecipeEditingPairs(initializeAuthoredEditingIndexes(document), indexed));
});

test("new addresses are deterministic portable Unicode proposals, not title-change moves", () => {
  assert.equal(proposeAuthoredRecipeSlug("Baked apples!", []), "baked-apples");
  assert.equal(proposeAuthoredRecipeSlug("Café gourmand", ["café-gourmand", "café-gourmand-2"]), "café-gourmand-3");
  assert.equal(proposeAuthoredRecipeSlug("Рецепт из кухни", []), "рецепт-из-кухни");
  assert.equal(proposeAuthoredRecipeSlug("CON", []), "recipe-con");
  assert.throws(() => proposeAuthoredRecipeSlug("!!!", []), /explicitly/u);
});

test("ambiguous original shared-parent routes stay unassigned across complete inventory", () => {
  const first = wordpressRecipeRecordV1Schema.parse({
    ...recipeFixture, redirectFrom: ["/first-fixture/"],
    source: { ...recipeFixture.source, editorialPostId: "100", editorialSourceSlug: "shared-parent" }
  });
  const second = wordpressRecipeRecordV1Schema.parse({
    ...first, id: "wordpress:wprm:2", slug: "second-fixture", redirectFrom: ["/second-fixture/"],
    source: { ...first.source, recipeId: "2" }
  });
  const sources = [first, second].map((record) => ({
    path: `content/recipes/en/${record.slug}.json`, bytes: Buffer.from(publicationJson(record))
  }));
  const inventory = createOriginalInventory(sources);
  assert.ok(inventory.entries.every((entry) => entry.sourceRoute === null));
});

test("no-op conversion and private save cannot invent factual public dates", () => {
  const f = fixture();
  const candidate = structuredClone(f.document);
  candidate.modifiedAt = "2026-10-04T01:00:00Z";
  assert.throws(() => f.resolve(candidate, true, "2026-10-04T01:00:00Z"), /No-op/u);
  candidate.title = "Changed wording";
  assert.throws(() => f.resolve(candidate), /trusted factual/u);
  assert.doesNotThrow(() => f.resolve(candidate, true, "2026-10-04T01:00:00Z"));
});

for (const mutation of ["omitted", "null", "partial", "coherent-value", "unit"] as const) {
  test(`ordinary imported publication rejects ${mutation} hidden nutrition despite trusted acceptance`, () => {
    const f = fixture();
    const candidate = structuredClone(f.document);
    const acceptedAt = "2026-10-11T00:00:00Z";
    candidate.title = "Legitimate title edit";
    candidate.modifiedAt = acceptedAt;
    if (mutation === "omitted") {
      delete candidate.recipe.nutrition;
    } else if (mutation === "null") {
      candidate.recipe.nutrition = null;
    } else if (mutation === "partial") {
      candidate.recipe.nutrition!.calories = rawOnlyNutrition("unknown");
    } else if (mutation === "coherent-value") {
      candidate.recipe.nutrition!.calories = editNutrition(200);
    } else {
      candidate.recipe.nutrition!.servingUnit = "cups";
    }
    assert.throws(() => f.resolve(candidate, true, acceptedAt), /Hidden nutrition preservation/u);
  });
}

test("ordinary imported title and ingredient edits preserve hidden nutrition verbatim", () => {
  const f = fixture();
  const candidate = structuredClone(f.document);
  candidate.title = "Legitimate title edit";
  candidate.modifiedAt = "2026-10-11T00:00:00Z";
  const item = candidate.recipe.ingredientGroups[0]!.items[0]!;
  candidate.recipe.ingredientGroups[0]!.items[0] = editIngredientQuantity(item, 2);
  const resolved = f.resolve(candidate, true, candidate.modifiedAt);
  assert.deepEqual(resolved.documents[0]!.recipe.nutrition, f.document.recipe.nutrition);
});

for (const originalState of ["absent", "null", "populated"] as const) {
  test(`existing authored publication preserves ${originalState} nutrition container exactly`, () => {
    const f = fixture();
    const authored = createAuthoredRecipeDocument({
      locale: "fr", slug: "new-fixture", title: "New fixture", description: null,
      publishedAt: null, modifiedAt: null, categories: [], seo: null,
      recipe: {
        notes: null, servings: null,
        times: { prep: null, cook: null, rest: null, total: null, custom: null },
        ingredientGroups: [{ name: null, items: [{ raw: "salt", quantity: null, name: "salt", notes: null }] }],
        instructionGroups: [{ name: null, steps: [{ text: "Mix." }] }]
      }
    }, "119642b8-18b3-42b9-a426-b2be7e42c572", "2026-10-04T00:00:00Z");
    if (originalState !== "absent") {
      authored.recipe.nutrition = originalState === "null" ? null : structuredClone(f.document.recipe.nutrition);
    }
    const base = authoredRecipeDocumentV2Schema.parse(acceptPublicDates(null, authored, "2026-10-04T01:00:00Z"));
    const priorSource = { path: publicationExportPath(base), bytes: Buffer.from(publicationJson(base)) };
    const oldEntry = {
      id: base.id, locale: base.locale, slug: base.slug, origin: null,
      state: "export", path: priorSource.path, sha256: publicationDigest(priorSource.bytes),
      revisionId: "authored_prior"
    };
    const priorIndex = recipePublicationIndexSchema.parse({
      ...f.priorIndex, entries: [...f.priorIndex.entries, oldEntry].sort((a, b) =>
        a.locale.localeCompare(b.locale) || a.id.localeCompare(b.id))
    });
    const resolve = (candidate: typeof base) => {
      const source = { path: priorSource.path, bytes: Buffer.from(publicationJson(authoredRecipeDocumentV2Schema.parse(candidate))) };
      return resolveRecipePublication({
        originals: f.originals, exports: [source], priorExports: [priorSource], priorIndex,
        index: recipePublicationIndexSchema.parse({
          ...priorIndex, entries: priorIndex.entries.map((entry) => entry.id === base.id
            ? { ...entry, sha256: publicationDigest(source.bytes), revisionId: "authored_next" } : entry)
        }),
        trustedInventory: f.inventory,
        trustedInventoryDigest: publicationDigest(publicationJson(f.inventory)),
        trustedPublicAcceptances: [{
          id: base.id, exportSha256: publicationDigest(source.bytes), acceptedAt: candidate.modifiedAt!
        }]
      });
    };
    const edited = structuredClone(base);
    edited.title = "Legitimate authored title edit";
    edited.modifiedAt = "2026-10-11T00:00:00Z";
    assert.doesNotThrow(() => resolve(edited));
    if (originalState === "populated") {
      delete edited.recipe.nutrition;
    } else {
      if (originalState === "absent") edited.recipe.nutrition = null;
      else delete edited.recipe.nutrition;
    }
    assert.throws(() => resolve(edited), /Hidden nutrition preservation/u);
  });
}

test("publication index normalizes only Windows cross-API device representations", (t) => {
  const f = fixture();
  const root = mkdtempSync(path.join(os.tmpdir(), "publication-index-identity-"));
  const filename = path.join(root, "content/recipe-publication-index.json");
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  assert.ok(platform);
  const originalLstat = fs.lstatSync;
  const originalFstat = fs.fstatSync;
  let pathDevice = 0n;
  const descriptorDevice = 0xfedcba98n;
  mkdirSync(path.dirname(filename));
  writeFileSync(filename, publicationJson(f.priorIndex));
  const mockedLstat = t.mock.method(fs, "lstatSync", (entry: fs.PathLike) => {
    const stats = originalLstat(entry, { bigint: true });
    stats.dev = pathDevice;
    return stats;
  });
  const mockedFstat = t.mock.method(fs, "fstatSync", (fd: number) => {
    const stats = originalFstat(fd, { bigint: true });
    stats.dev = descriptorDevice;
    return stats;
  });
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  syncBuiltinESMExports();
  try {
    assert.deepEqual(loadPublicationIndex(root), f.priorIndex);
    pathDevice = 0x12345678fedcba98n;
    assert.deepEqual(loadPublicationIndex(root), f.priorIndex);
    pathDevice += 1n;
    assert.throws(() => loadPublicationIndex(root), /identity changed/u);
  } finally {
    mockedLstat.mock.restore();
    mockedFstat.mock.restore();
    Object.defineProperty(process, "platform", platform);
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  }
});

test("publication index retains complete descriptor and path snapshots and parent identity", (t) => {
  const f = fixture();
  const root = mkdtempSync(path.join(os.tmpdir(), "publication-index-identity-"));
  const filename = path.join(root, "content/recipe-publication-index.json");
  const content = path.dirname(filename);
  mkdirSync(content);
  writeFileSync(filename, publicationJson(f.priorIndex));
  const originalLstat = fs.lstatSync;
  const originalFstat = fs.fstatSync;
  try {
    for (const api of ["descriptor", "path", "parent"] as const) {
      for (const field of ["dev", "ino", "mode", "size", "mtimeNs", "ctimeNs"] as const) {
        let calls = 0;
        const mockedFstat = t.mock.method(fs, "fstatSync", (fd: number) => {
          const stats = originalFstat(fd, { bigint: true });
          if (api === "descriptor" && ++calls === 2) {
            stats[field] += field === "dev" ? 1n << 32n : 1n;
          }
          return stats;
        });
        const mockedLstat = t.mock.method(fs, "lstatSync", (entry: fs.PathLike) => {
          const stats = originalLstat(entry, { bigint: true });
          if (((api === "path" && entry === filename) || (api === "parent" && entry === content))
            && ++calls === 2) {
            stats[field] += field === "dev" ? 1n << 32n : 1n;
          }
          return stats;
        });
        syncBuiltinESMExports();
        try {
          assert.throws(() => loadPublicationIndex(root), /changed while reading/u, `${api}.${field}`);
        } finally {
          mockedFstat.mock.restore();
          mockedLstat.mock.restore();
          syncBuiltinESMExports();
        }
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
