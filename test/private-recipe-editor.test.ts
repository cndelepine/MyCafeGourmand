import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import {
  chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
  prepareDatabaseFile, preparePrivateDirectory, readBoundedAsset, withPrivateRecoveryCopy
} from "../tools/recipe-editor/private-path";

const repository = process.cwd();
const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "private-editor-synthetic-")));
chmodSync(root, 0o700);
let Store: typeof import("../tools/recipe-editor/store").PrivateRecipeStore;
let adapter: typeof import("../tools/recipe-editor/adapter");
let model: typeof import("../tools/recipe-editor/model");
let publication: typeof import("../src/content/recipe-publication");
let editing: typeof import("../src/content/recipe-editing");
let scaling: typeof import("../src/lib/scale-quantity");
let schema: typeof import("../src/content/schema");

before(async () => {
  process.chdir(root);
  ({ PrivateRecipeStore: Store } = await import("../tools/recipe-editor/store"));
  adapter = await import("../tools/recipe-editor/adapter");
  model = await import("../tools/recipe-editor/model");
  publication = await import("../src/content/recipe-publication");
  editing = await import("../src/content/recipe-editing");
  scaling = await import("../src/lib/scale-quantity");
  schema = await import("../src/content/schema");
});
after(() => {
  process.chdir(repository);
  rmSync(root, { recursive: true, force: true });
});
function open(seed = true) {
  const directory = path.join(root, randomUUID());
  preparePrivateDirectory(directory, repository);
  process.chdir(directory);
  return new Store(directory, seed);
}
function cas(revision: import("../tools/recipe-editor/model").Revision) {
  return { revisionId: revision.revisionId, contentSha256: revision.contentSha256 };
}

function rehashBackup(backup: import("../tools/recipe-editor/model").PrivateBackup) {
  for (const row of backup.payload.revisions) {
    row.revision.contentSha256 = publication.publicationDigest(publication.publicationJson(row.revision.document));
    row.sha256 = publication.publicationDigest(publication.publicationJson(row.revision));
  }
  backup.sha256 = publication.publicationDigest(publication.publicationJson(backup.payload));
  return backup;
}

function boundaryBackup(targetPayloadBytes: number) {
  const source = open(false);
  source.create("fr", "Boundary synthetic draft");
  const backup = source.exportBackup();
  source.close();
  const rootRevision = backup.payload.revisions[0]!.revision;
  let total = Buffer.byteLength(publication.publicationJson(rootRevision));
  let parent = rootRevision;
  while (total < targetPayloadBytes) {
    const revision = structuredClone(rootRevision);
    revision.revisionId = randomUUID();
    revision.parentRevisionId = parent.revisionId;
    revision.baseRevisionId = rootRevision.revisionId;
    revision.savedAt = parent.savedAt;
    const fixed = Buffer.byteLength(publication.publicationJson(revision));
    revision.document.recipe.notes = "x".repeat(Math.min(65_000, Math.max(0, Math.floor((targetPayloadBytes - total - fixed) / 2))));
    revision.form.notes = revision.document.recipe.notes;
    const row = { sequence: backup.payload.revisions.length + 1, sha256: "0".repeat(64), revision };
    backup.payload.revisions.push(row);
    total += Buffer.byteLength(publication.publicationJson(revision));
    parent = revision;
    if (targetPayloadBytes - total < 2000) {
      break;
    }
  }
  backup.payload.recipes[0]!.currentRevisionId = parent.revisionId;
  return rehashBackup(backup);
}

async function spillTransaction(directory: string, update: string) {
  const child = spawn(process.execPath, ["-e", `
    const { DatabaseSync } = require("node:sqlite");
    process.umask(0o077);
    const db = new DatabaseSync(process.argv[1]);
    db.exec("PRAGMA synchronous=FULL; PRAGMA cache_size=1; BEGIN IMMEDIATE");
    db.exec(process.argv[2]);
    process.stdout.write("spilled");
    setInterval(() => {}, 1000);
  `, path.join(directory, "store.sqlite"), update], { cwd: directory, stdio: ["ignore", "pipe", "pipe"] });
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Spilled journal fixture was not ready.")), 10_000);
      child.once("error", reject);
      child.stdout!.once("data", () => { clearTimeout(timeout); resolve(); });
    });
  } finally {
    const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
    child.kill("SIGKILL");
    await closed;
  }
}

test("local proof eagerly loads zero real recipe/editorial/gallery rows", async () => {
  const catalog = await import("../src/content/catalog");
  const editorial = await import("../src/content/editorial-catalog");
  const galleries = await import("../src/content/gallery-catalog");
  assert.equal(catalog.recipeCatalog.length, 0);
  assert.equal(editorial.editorialCatalog.length, 0);
  assert.equal(galleries.galleryCatalog.length, 0);
  const store = open();
  try {
    assert.equal(store.fixtures.originals.length, 3);
    assert.equal(store.fixtures.inventory.entries.length, 3);
    assert.equal(store.states().length, 6);
  } finally {
    store.close();
  }
});

test("no-op open/save/reopen preserves exact canonical full imported/new documents in every locale", () => {
  const store = open();
  try {
    for (const state of store.states()) {
      const original = store.current(state.id);
      const expectedBytes = publication.publicationJson(original.document);
      const next = store.save(state.id, cas(original), original.form);
      assert.notEqual(next.revisionId, original.revisionId);
      assert.equal(next.parentRevisionId, original.revisionId);
      assert.equal(next.contentSha256, original.contentSha256);
      assert.equal(publication.publicationJson(next.document), expectedBytes);
      assert.equal(publication.publicationJson(store.current(state.id).document), expectedBytes);
      assert.deepEqual(next.publicBinding, original.publicBinding);
      assert.equal(next.document.publishedAt, original.document.publishedAt);
      assert.equal(next.document.modifiedAt, original.document.modifiedAt);
      assert.equal(Object.hasOwn(next.document.recipe, "equipment"), Object.hasOwn(original.document.recipe, "equipment"));
      assert.equal(Object.hasOwn(next.document.recipe, "nutrition"), Object.hasOwn(original.document.recipe, "nutrition"));
      assert.equal(Object.hasOwn(next.document.recipe, "servingsAdvanced"), Object.hasOwn(original.document.recipe, "servingsAdvanced"));
      assert.equal(store.blockers(next).length, 0);
    }
  } finally {
    store.close();
  }
});

test("optional absent/null/empty and legacy absent-origin authored variants stay byte-lossless", () => {
  const store = open();
  try {
    const source = store.fixtures.authored[0]!;
    for (const equipment of [undefined, null, []]) {
      for (const nutrition of [undefined, null, { calories: { raw: "0", value: 0 }, servingSize: null, servingUnit: null }]) {
        const document = structuredClone(source);
        delete document.origin;
        if (equipment === undefined) { delete document.recipe.equipment; } else { document.recipe.equipment = equipment; }
        if (nutrition === undefined) { delete document.recipe.nutrition; } else { document.recipe.nutrition = nutrition; }
        delete document.recipe.ingredientGroups[0]!.items[0]!.pluralName;
        const form = adapter.documentToForm(document, store.categories);
        const next = adapter.applyForm({
          document, previousForm: form, form, allocations: adapter.initialAllocations(document),
          previousIssues: [], categories: store.categories
        });
        assert.equal(publication.publicationJson(next.document), publication.publicationJson(document));
        assert.equal(Object.hasOwn(next.document, "origin"), false);
      }
    }
  } finally {
    store.close();
  }
});

test("structured full ingredient/range/servings/duration edits reuse real coherent tuples and scaling", () => {
  const store = open();
  try {
    const current = store.current("wordpress:wprm:880002");
    const form = structuredClone(current.form);
    form.ingredientGroups[0]!.items[0]!.amount = "0,5–1,5";
    form.ingredientGroups[0]!.items[0]!.unit = "kg";
    form.ingredientGroups[0]!.items[0]!.name = "fruit";
    form.ingredientGroups[0]!.items[0]!.plural = "fruits";
    form.ingredientGroups[0]!.items[0]!.notes = "fictifs";
    form.servings.amount = "3–4";
    form.servings.unit = "portions";
    form.times.prep.minutes = "20";
    const next = store.save(current.recipeId, cas(current), form);
    const complete = adapter.completeDocument(next.document);
    const item = schema.normalizeRecipeDocument(complete).recipe.ingredientGroups[0]!.items[0]!;
    assert.equal(item.raw, "0.5–1.5 kg fruits, fictifs");
    assert.deepEqual([1, 2, 3].map((factor) => scaling.formatIngredient(item, factor)), [
      "0.5–1.5 kg fruits, fictifs", "1–3 kg fruits, fictifs", "1 ½–4 ½ kg fruits, fictifs"
    ]);
    assert.equal(next.document.recipe.times.prep?.raw, editing.editDuration(20, "fr").raw);
    assert.equal(next.document.recipe.times.custom?.duration.raw, current.document.recipe.times.custom?.duration.raw);
    assert.deepEqual(adapter.protectedFacts(next.document), adapter.protectedFacts(current.document));
    assert.doesNotThrow(() => editing.validateRecipeEditingPairs(adapter.completeDocument(current.document), complete));
    assert.equal(store.blockers(next).length, 0);
    const simulation = store.simulate(next.recipeId, cas(next));
    assert.equal(simulation.simulation?.status, "simulation-only");
    assert.equal(simulation.simulation?.selectedRevisionId, next.revisionId);
    assert.deepEqual(simulation.document.recipe.nutrition, current.document.recipe.nutrition);
    assert.deepEqual(store.current(next.recipeId).document, next.document);
    assert.notEqual(simulation.document.modifiedAt, next.document.modifiedAt);
  } finally {
    store.close();
  }
});

test("text-first edits clear stale numbers/units/plural/notes without guessing or scaling", () => {
  const store = open();
  try {
    const current = store.current("wordpress:wprm:880002");
    const form = structuredClone(current.form);
    form.ingredientGroups[0]!.items[0]!.mode = "text";
    form.ingredientGroups[0]!.items[0]!.raw = "quelques fruits imaginaires, comme vous voulez";
    form.servings.mode = "text"; form.servings.raw = "une tablée imaginaire";
    form.times.prep.mode = "text"; form.times.prep.raw = "jusqu'à la sonnerie imaginaire";
    const next = store.save(current.recipeId, cas(current), form);
    const item = next.document.recipe.ingredientGroups[0]!.items[0]!;
    assert.equal(item.quantity, null);
    assert.equal(item.name, item.raw);
    assert.equal(item.notes, null);
    assert.equal(Object.hasOwn(item, "pluralName"), false);
    assert.equal(next.document.recipe.times.prep?.minutes, null);
    assert.equal(next.document.recipe.servings?.unit, null);
    assert.equal(next.document.recipe.servings?.scalable, false);
    assert.equal(next.document.recipe.servings?.value, undefined);
    assert.equal(scaling.formatIngredient(schema.normalizeRecipeDocument(adapter.completeDocument(next.document)).recipe.ingredientGroups[0]!.items[0]!, 3), item.raw);
    assert.ok(next.notices.some((notice) => notice.includes("n'est pas multipliable")));
    assert.equal(store.blockers(next).length, 0);
  } finally {
    store.close();
  }
});

test("approved category membership, equipment and author alt edits preserve ordered hidden identities", () => {
  const store = open();
  try {
    const current = store.current("wordpress:wprm:880002");
    const form = structuredClone(current.form);
    form.categoryIds = [form.categoryIds[0]!];
    form.equipment[0]!.notes = "essai imaginaire";
    form.equipment.push({ key: `new-${randomUUID()}`, name: "Cuillère fictive", amount: "1", notes: "" });
    form.mediaAlts[0]!.alt = "Description volontaire du dessin fictif";
    const next = store.save(current.recipeId, cas(current), form);
    assert.equal(model.isImported(next.document), true);
    if (!model.isImported(next.document) || !model.isImported(current.document)) {
      throw new Error("Expected synthetic imported documents.");
    }
    assert.deepEqual(next.document.taxonomies.filter((taxonomy) => taxonomy.taxonomy !== "category"),
      current.document.taxonomies.filter((taxonomy) => taxonomy.taxonomy !== "category"));
    assert.equal(next.document.taxonomies[0]!.name, current.document.taxonomies[0]!.name);
    assert.equal(next.document.recipe.equipment?.[0]?.displayIndex, 17);
    assert.equal(next.document.recipe.equipment?.[1]?.displayIndex, 0);
    assert.equal(next.document.media[0]!.alt, form.mediaAlts[0]!.alt);
    assert.equal(next.document.media[0]!.width, current.document.media[0]!.width);
    assert.equal(next.document.media[0]!.height, current.document.media[0]!.height);
    assert.doesNotThrow(() => store.simulate(next.recipeId, cas(next)));
    assert.doesNotThrow(() => store.verifyBackup(store.exportBackup()));
  } finally {
    store.close();
  }
});

test("incomplete number/time drafts retain invalid input across saves/restart and fail simulation until repaired", () => {
  const store = open();
  const directory = store.directory;
  const current = store.current("wordpress:wprm:880002");
  const form = structuredClone(current.form);
  form.title = "";
  form.ingredientGroups[0]!.items[0]!.amount = "3–1";
  form.times.prep.minutes = "overnight";
  const next = store.save(current.recipeId, cas(current), form);
  assert.equal(next.form.ingredientGroups[0]!.items[0]!.amount, "3–1");
  assert.equal(next.document.recipe.ingredientGroups[0]!.items[0]!.quantity, null);
  assert.equal(next.document.recipe.times.prep?.minutes, null);
  assert.ok(store.blockers(next).some((issue) => issue.field === "title"));
  assert.throws(() => store.simulate(next.recipeId, cas(next)), /simulation est bloquée/u);
  const resaved = store.save(next.recipeId, cas(next), next.form);
  assert.equal(resaved.form.times.prep.minutes, "overnight");
  assert.equal(resaved.inputIssues.length, 2);
  store.close();
  const reopened = new Store(directory);
  try {
    const invalid = reopened.current(current.recipeId);
    assert.equal(invalid.form.ingredientGroups[0]!.items[0]!.amount, "3–1");
    const repaired = structuredClone(invalid.form);
    repaired.title = current.document.title;
    repaired.ingredientGroups[0]!.items[0]!.amount = "3";
    repaired.times.prep.minutes = "0";
    const revision = reopened.save(invalid.recipeId, cas(invalid), repaired);
    assert.equal(revision.inputIssues.length, 0);
    assert.equal(revision.document.recipe.times.prep?.minutes, 0);
    assert.equal(reopened.blockers(revision).length, 0);
    assert.doesNotThrow(() => reopened.simulate(revision.recipeId, cas(revision)));
  } finally {
    reopened.close();
  }
});

test("private photo-bearing step removal saves but simulated publication blocks and restore recovers exact photos", () => {
  const store = open();
  try {
    const current = store.current("wordpress:wprm:880002");
    const form = structuredClone(current.form);
    form.instructionGroups[0]!.steps.shift();
    const removed = store.save(current.recipeId, cas(current), form);
    assert.equal(removed.document.recipe.instructionGroups[0]!.steps.length, 1);
    assert.deepEqual("media" in removed.document ? removed.document.media : null, "media" in current.document ? current.document.media : null);
    assert.ok(store.blockers(removed).some((issue) => issue.code === "media"));
    assert.throws(() => store.simulate(removed.recipeId, cas(removed)), /simulation est bloquée/u);
    const restored = store.restore(removed.recipeId, cas(removed), current.revisionId);
    assert.notEqual(restored.revisionId, current.revisionId);
    assert.equal(restored.parentRevisionId, removed.revisionId);
    assert.deepEqual(restored.document, current.document);
    assert.equal(store.blockers(restored).length, 0);
    assert.doesNotThrow(() => store.simulate(restored.recipeId, cas(restored)));
  } finally {
    store.close();
  }
});

test("stable nested identities survive reorder/add/delete and cannot reuse retired indexes to evade tuple validation", () => {
  const store = open();
  try {
    const current = store.current("wordpress:wprm:880002");
    const form = structuredClone(current.form);
    form.ingredientGroups[0]!.items.reverse();
    form.instructionGroups[0]!.steps.push({ key: `new-${randomUUID()}`, text: "Synthetic added step", photo: null });
    const next = store.save(current.recipeId, cas(current), form);
    assert.equal(next.document.recipe.ingredientGroups[0]!.items[0]!.displayIndex, 11);
    assert.equal(next.document.recipe.instructionGroups[0]!.displayIndex, 9);
    const addedIndex = next.document.recipe.instructionGroups[0]!.steps.at(-1)!.displayIndex;
    const remove = structuredClone(next.form);
    remove.instructionGroups[0]!.steps.pop();
    const retired = store.save(next.recipeId, cas(next), remove);
    const add = structuredClone(retired.form);
    add.instructionGroups[0]!.steps.push({ key: `new-${randomUUID()}`, text: "Another synthetic step", photo: null });
    const final = store.save(retired.recipeId, cas(retired), add);
    assert.notEqual(final.document.recipe.instructionGroups[0]!.steps.at(-1)!.displayIndex, addedIndex);
    const spoof = structuredClone(final.form);
    spoof.ingredientGroups[0]!.items[0]!.key = "800";
    assert.throws(() => store.save(final.recipeId, cas(final), spoof), /identité/u);
  } finally {
    store.close();
  }
});

test("editing legacy absent display indexes initializes stable keys only when needed and never duplicates additions", () => {
  const store = open();
  try {
    const document = structuredClone(store.fixtures.authored[0]!);
    delete document.recipe.ingredientGroups[0]!.displayIndex;
    delete document.recipe.ingredientGroups[0]!.items[0]!.displayIndex;
    delete document.recipe.instructionGroups[0]!.displayIndex;
    delete document.recipe.instructionGroups[0]!.steps[0]!.displayIndex;
    const form = adapter.documentToForm(document, store.categories);
    const nextForm = structuredClone(form);
    nextForm.ingredientGroups[0]!.items.push({
      key: `new-${randomUUID()}`, mode: "structured", amount: "1", unit: "", name: "pear",
      plural: "pears", notes: "", raw: ""
    });
    nextForm.ingredientGroups[0]!.items.reverse();
    const result = adapter.applyForm({
      document, previousForm: form, form: nextForm,
      allocations: adapter.initialAllocations(document), previousIssues: [], categories: store.categories
    });
    assert.equal(result.document.recipe.ingredientGroups[0]!.items[0]!.displayIndex, 1);
    assert.equal(result.document.recipe.ingredientGroups[0]!.items[1]!.displayIndex, 0);
    assert.doesNotThrow(() => adapter.completeDocument(result.document));
    assert.equal(Object.hasOwn(result.document.recipe.instructionGroups[0]!, "displayIndex"), false);
  } finally {
    store.close();
  }
});

test("plain-text display markup is blocked with a field message without preventing private draft recovery", () => {
  const store = open();
  try {
    const current = store.current("wordpress:wprm:880002");
    const form = structuredClone(current.form);
    form.title = "<b>synthetic markup</b>";
    const revision = store.save(current.recipeId, cas(current), form);
    assert.ok(store.blockers(revision).some((issue) => issue.field === "title" && issue.message.includes("texte simple")));
    assert.throws(() => store.simulate(revision.recipeId, cas(revision)), /bloquée/u);
    assert.equal(store.view(revision.recipeId, revision.revisionId).document.title, form.title);
  } finally {
    store.close();
  }
});

test("stale tabs fail CAS without overwrites; separate recovery draft remains viewable/restorable", () => {
  const store = open();
  try {
    const tab = store.current("wordpress:wprm:880002");
    const one = structuredClone(tab.form); one.title = "Synthetic tab one";
    const accepted = store.save(tab.recipeId, cas(tab), one);
    const two = structuredClone(tab.form); two.title = "Synthetic tab two";
    assert.throws(() => store.save(tab.recipeId, cas(tab), two), (error: unknown) =>
      error instanceof model.EditorError && error.status === 409 && error.message.includes("autre fenêtre"));
    assert.equal(store.current(tab.recipeId).revisionId, accepted.revisionId);
    const recovery = store.save(tab.recipeId, cas(tab), two, true);
    assert.equal(recovery.kind, "recovery-draft");
    assert.equal(store.current(tab.recipeId).revisionId, accepted.revisionId);
    assert.equal(store.view(tab.recipeId, recovery.revisionId).document.title, "Synthetic tab two");
    const restored = store.restore(tab.recipeId, cas(accepted), recovery.revisionId);
    assert.equal(restored.document.title, "Synthetic tab two");
    assert.equal(restored.parentRevisionId, accepted.revisionId);
    assert.equal(store.view(tab.recipeId, accepted.revisionId).document.title, "Synthetic tab one");
  } finally {
    store.close();
  }
});

test("new recipe uses source-neutral creation and one-time deterministic address, then validates full simulation", () => {
  const store = open();
  try {
    const created = store.create("ru", "Воображаемый новый рецепт");
    assert.equal(created.document.source.system, "authored");
    assert.equal(created.document.origin, null);
    assert.equal(created.document.publishedAt, null);
    assert.equal(store.blockers(created).length > 0, true);
    const form = structuredClone(created.form);
    form.title = "Другой заголовок";
    form.ingredientGroups[0]!.items[0]!.amount = "2";
    form.ingredientGroups[0]!.items[0]!.name = "груша";
    form.ingredientGroups[0]!.items[0]!.plural = "груши";
    form.instructionGroups[0]!.steps[0]!.text = "Воображаемая подготовка.";
    form.categoryIds = [store.categories.find((category) => category.locale === "ru")!.identity];
    const next = store.save(created.recipeId, cas(created), form);
    assert.equal(next.document.slug, created.document.slug);
    assert.equal("media" in next.document, false);
    const simulation = store.simulate(next.recipeId, cas(next));
    assert.equal(simulation.simulation?.notice, model.simulationNotice);
    assert.equal(simulation.document.publishedAt, simulation.document.modifiedAt);
    assert.equal(simulation.publicBinding.gitCommit, null);
    assert.equal(store.current(next.recipeId).document.publishedAt, null);
    assert.equal(store.simulate(next.recipeId, cas(next)).revisionId, simulation.revisionId);
  } finally {
    store.close();
  }
});

test("portable backup/import preserves ordered envelopes/digests/bindings/history and stale CAS in a separately empty store", () => {
  const original = open();
  const initial = original.current("wordpress:wprm:880002");
  const form = structuredClone(initial.form); form.title = "Synthetic portable title";
  const current = original.save(initial.recipeId, cas(initial), form);
  original.simulate(current.recipeId, cas(current));
  const backup = original.exportBackup();
  const originalHistory = original.history(current.recipeId, null, 100);
  original.close();
  const restored = open(false);
  try {
    const result = restored.importBackup(backup);
    assert.equal(result.sha256, backup.sha256);
    assert.deepEqual(restored.exportBackup(), backup);
    assert.deepEqual(restored.history(current.recipeId, null, 100), originalHistory);
    assert.deepEqual(restored.view(current.recipeId, initial.revisionId), initial);
    assert.throws(() => restored.save(current.recipeId, cas(initial), initial.form), /autre fenêtre/u);
    const recovery = restored.restore(current.recipeId, cas(current), initial.revisionId);
    assert.deepEqual(recovery.document, initial.document);
    assert.equal(recovery.parentRevisionId, current.revisionId);
    assert.throws(() => restored.importBackup(backup), /magasin privé vide/u);
  } finally {
    restored.close();
  }
});

test("archive digest/closure/order/root/hidden tampering fails atomically even after rehashing metadata", () => {
  const source = open();
  const backup = source.exportBackup();
  source.close();
  const target = open(false);
  try {
    for (const mutation of [
      (value: import("../tools/recipe-editor/model").PrivateBackup) => { value.payload.revisions[0]!.revision.document.title = "Forged fixture title"; },
      (value: import("../tools/recipe-editor/model").PrivateBackup) => { value.payload.revisions.reverse(); },
      (value: import("../tools/recipe-editor/model").PrivateBackup) => { value.payload.revisions[0]!.revision.parentRevisionId = randomUUID(); },
      (value: import("../tools/recipe-editor/model").PrivateBackup) => { value.payload.recipes[0]!.currentRevisionId = randomUUID(); }
    ]) {
      const changed = structuredClone(backup);
      mutation(changed);
      for (const row of changed.payload.revisions) {
        row.revision.contentSha256 = publication.publicationDigest(publication.publicationJson(row.revision.document));
        row.sha256 = publication.publicationDigest(publication.publicationJson(row.revision));
      }
      changed.sha256 = publication.publicationDigest(publication.publicationJson(changed.payload));
      assert.throws(() => target.importBackup(changed));
      assert.equal(target.states().length, 0);
    }
  } finally {
    target.close();
  }
});

test("history uses bounded opaque recipe-bound cursors and maximum pages of 100", () => {
  const store = open();
  try {
    let current = store.current("wordpress:wprm:880002");
    for (let position = 0; position < 27; position += 1) {
      current = store.save(current.recipeId, cas(current), current.form);
    }
    const page = store.history(current.recipeId, null);
    assert.equal(page.revisions.length, 25);
    assert.notEqual(page.nextCursor, null);
    const next = store.history(current.recipeId, page.nextCursor);
    assert.equal(next.revisions.length, 3);
    assert.equal(next.nextCursor, null);
    assert.equal(new Set([...page.revisions, ...next.revisions].map((revision) => revision.revisionId)).size, 28);
    assert.throws(() => store.history(current.recipeId, null, 101), /100 versions/u);
    assert.throws(() => store.history("wordpress:wprm:880001", page.nextCursor), /autre recette/u);
    assert.throws(() => store.history(current.recipeId, "malformed"));
  } finally {
    store.close();
  }
});

test("ordinary form schema rejects identity/nutrition/private metadata and unapproved category/photo inputs", () => {
  const store = open();
  try {
    const current = store.current("wordpress:wprm:880002");
    assert.equal(model.formSchema.safeParse({ ...current.form, nutrition: { calories: 0 } }).success, false);
    assert.equal(model.formSchema.safeParse({ ...current.form, id: "changed" }).success, false);
    const category = structuredClone(current.form); category.categoryIds.push("unapproved");
    assert.throws(() => store.save(current.recipeId, cas(current), category), /catégories/u);
    const photo = structuredClone(current.form); photo.instructionGroups[0]!.steps[0]!.photo = "unapproved";
    assert.throws(() => store.save(current.recipeId, cas(current), photo), /photos/u);
    const changed = structuredClone(current.document); changed.recipe.nutrition = null;
    assert.throws(() => adapter.assertOrdinaryLocks(current.document, changed), /protégées/u);
    const candidate = { ...current.document, audit: { secret: "synthetic-private-marker" } };
    assert.throws(() => publication.parsePublicationSource({
      path: publication.publicationExportPath(current.document),
      bytes: Buffer.from(publication.publicationJson(candidate))
    }));
  } finally {
    store.close();
  }
});

test("private directory refuses repository/public paths, symlinks, readable state and unexpected files", () => {
  assert.throws(() => preparePrivateDirectory(path.join(repository, "public/editor-state"), repository), /outside Git/u);
  const alias = path.join(root, "alias");
  symlinkSync(root, alias);
  assert.throws(() => preparePrivateDirectory(alias, repository), /symbolic/u);
  const readable = path.join(root, "readable");
  mkdirSync(readable, { mode: 0o755 }); chmodSync(readable, 0o755);
  assert.throws(() => preparePrivateDirectory(readable, repository), /0700/u);
  const unexpected = path.join(root, "unexpected");
  mkdirSync(unexpected, { mode: 0o700 });
  writeFileSync(path.join(unexpected, "private.txt"), "synthetic", { mode: 0o600 });
  assert.throws(() => preparePrivateDirectory(unexpected, repository), /unexpected/u);
});

test("bounded asset reads stay on the validated descriptor when its path is replaced", (t) => {
  const directory = preparePrivateDirectory(path.join(root, randomUUID()), repository);
  const asset = path.join(directory, "fixture.svg");
  writeFileSync(asset, "opened");
  const fstat = fs.fstatSync;
  const mocked = t.mock.method(fs, "fstatSync", (descriptor: number) => {
    const stats = fstat(descriptor);
    renameSync(asset, path.join(directory, "previous.svg"));
    writeFileSync(asset, "replacement");
    return stats;
  });
  syncBuiltinESMExports();
  try {
    assert.equal(readBoundedAsset(asset, 6).toString("utf8"), "opened");
    assert.equal(readFileSync(asset, "utf8"), "replacement");
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

test("bounded asset reads reject symlinks, shared files and growth after validation", (t) => {
  const directory = preparePrivateDirectory(path.join(root, randomUUID()), repository);
  const asset = path.join(directory, "fixture.svg");
  const alias = path.join(directory, "alias.svg");
  writeFileSync(asset, "asset");
  symlinkSync(asset, alias);
  assert.throws(() => readBoundedAsset(alias, 5));
  rmSync(alias);
  linkSync(asset, alias);
  assert.throws(() => readBoundedAsset(asset, 5), /bounded regular/u);
  rmSync(alias);
  assert.throws(() => readBoundedAsset(asset, 4), /bounded regular/u);
  const fstat = fs.fstatSync;
  const mocked = t.mock.method(fs, "fstatSync", (descriptor: number) => {
    const stats = fstat(descriptor);
    fs.appendFileSync(asset, " grew");
    return stats;
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => readBoundedAsset(asset, 5), /exceeds its size limit/u);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

test("exclusive database creation rechecks the file that appears concurrently", (t) => {
  for (const kind of ["regular", "symlink"] as const) {
    const directory = preparePrivateDirectory(path.join(root, randomUUID()), repository);
    const filename = path.join(directory, "store.sqlite");
    const outside = path.join(root, randomUUID());
    writeFileSync(outside, "private synthetic bytes", { mode: 0o600 });
    const open = fs.openSync;
    let attemptedExclusiveCreate = false;
    const mocked = t.mock.method(fs, "openSync", (entry: fs.PathLike, flags: string | number, mode?: fs.Mode) => {
      if (entry === filename && typeof flags === "number" && (flags & fs.constants.O_EXCL) !== 0) {
        attemptedExclusiveCreate = true;
        if (kind === "regular") {
          const competing = open(filename, "wx", 0o600);
          try {
            fs.writeFileSync(competing, "competing initializer");
          } finally {
            fs.closeSync(competing);
          }
        } else {
          symlinkSync(outside, filename);
        }
      }
      return open(entry, flags, mode);
    });
    syncBuiltinESMExports();
    try {
      if (kind === "regular") {
        assert.equal(prepareDatabaseFile(directory), filename);
        assert.equal(readFileSync(filename, "utf8"), "competing initializer");
      } else {
        assert.throws(() => prepareDatabaseFile(directory), /unexpected, shared/u);
        assert.ok(lstatSync(filename).isSymbolicLink());
        assert.equal(readFileSync(outside, "utf8"), "private synthetic bytes");
      }
      assert.ok(attemptedExclusiveCreate);
    } finally {
      mocked.mock.restore();
      syncBuiltinESMExports();
    }
  }
});

test("unrecognized existing SQLite layout is rejected before mutating its bytes", () => {
  const directory = preparePrivateDirectory(path.join(root, randomUUID()), repository);
  const filename = path.join(directory, "store.sqlite");
  writeFileSync(filename, "", { mode: 0o600 });
  const database = new DatabaseSync(filename);
  database.exec("CREATE TABLE unrelated (value TEXT); INSERT INTO unrelated VALUES ('deliberately synthetic existing input');");
  database.close();
  const before = readFileSync(filename);
  process.chdir(directory);
  assert.throws(() => new Store(directory), /Unsupported private store layout/u);
  assert.deepEqual(readFileSync(filename), before);
});

test("review R3: unknown version-1 hot journal preserves exact database AND journal on rejection", async () => {
  const directory = preparePrivateDirectory(path.join(root, randomUUID()), repository);
  const filename = path.join(directory, "store.sqlite");
  writeFileSync(filename, "", { mode: 0o600 });
  const database = new DatabaseSync(filename);
  database.exec("PRAGMA user_version=1; CREATE TABLE unrelated(value TEXT); INSERT INTO unrelated VALUES('synthetic committed unrelated input');");
  database.close();
  await spillTransaction(directory, "UPDATE unrelated SET value=hex(zeroblob(400000));");
  const journal = `${filename}-journal`;
  assert.equal(existsSync(journal), true);
  const databaseBytes = readFileSync(filename);
  const journalBytes = readFileSync(journal);
  process.chdir(directory);
  assert.throws(() => new Store(directory));
  assert.equal(publication.publicationDigest(readFileSync(filename)), publication.publicationDigest(databaseBytes));
  assert.equal(existsSync(journal), true);
  assert.equal(publication.publicationDigest(readFileSync(journal)), publication.publicationDigest(journalBytes));
});

test("review R3: recognized schema with wrong fixture or committed digest keeps hot journal byte-untouched", async () => {
  for (const corrupted of ["fixture", "revision"] as const) {
    const store = open();
    const directory = store.directory;
    store.close();
    const database = new DatabaseSync(path.join(directory, "store.sqlite"));
    database.exec(corrupted === "fixture"
      ? "UPDATE metadata SET value='unrecognized fixture' WHERE key='fixtureSha256'"
      : "UPDATE revisions SET sha256='invalid committed digest'");
    database.close();
    await spillTransaction(directory, "UPDATE recipes SET state=hex(zeroblob(400000)) WHERE id='wordpress:wprm:880002'");
    const filename = path.join(directory, "store.sqlite");
    const dbBytes = publication.publicationDigest(readFileSync(filename));
    const journalBytes = publication.publicationDigest(readFileSync(`${filename}-journal`));
    process.chdir(directory);
    const copies = readdirSync(root).filter((name) => name.startsWith("editor-recovery-copy-"));
    assert.throws(() => new Store(directory));
    assert.equal(publication.publicationDigest(readFileSync(filename)), dbBytes);
    assert.equal(publication.publicationDigest(readFileSync(`${filename}-journal`)), journalBytes);
    assert.deepEqual(readdirSync(root).filter((name) => name.startsWith("editor-recovery-copy-")), copies);
  }
});

test("review A: raw whitespace or semantic corruption refuses hot-journal admission without touching either original file", async () => {
  for (const corruption of ["whitespace", "whitespace-rehashed", "semantic"] as const) {
    const store = open();
    const directory = store.directory;
    const current = store.current("wordpress:wprm:880002");
    store.close();
    const filename = path.join(directory, "store.sqlite");
    const database = new DatabaseSync(filename);
    const row = database.prepare("SELECT payload FROM revisions WHERE id=?").get(current.revisionId);
    assert.ok(row !== undefined && typeof row.payload === "string");
    const changed = corruption !== "semantic" ? row.payload.replaceAll("\n", "\t")
      : row.payload.replace(current.document.title, "Synthetic semantically damaged title");
    assert.doesNotThrow(() => JSON.parse(changed));
    database.prepare("UPDATE revisions SET payload=? WHERE id=?").run(changed, current.revisionId);
    if (corruption === "whitespace-rehashed") {
      database.prepare("UPDATE revisions SET sha256=? WHERE id=?").run(publication.publicationDigest(changed), current.revisionId);
    }
    database.close();
    await spillTransaction(directory, "UPDATE recipes SET state=hex(zeroblob(400000)) WHERE id='wordpress:wprm:880002'");
    const bytes = publication.publicationDigest(readFileSync(filename));
    const journalBytes = publication.publicationDigest(readFileSync(`${filename}-journal`));
    process.chdir(directory);
    const copies = readdirSync(root).filter((entry) => entry.startsWith("editor-recovery-copy-"));
    assert.throws(() => new Store(directory), corruption);
    assert.equal(publication.publicationDigest(readFileSync(filename)), bytes);
    assert.equal(publication.publicationDigest(readFileSync(`${filename}-journal`)), journalBytes);
    assert.deepEqual(readdirSync(root).filter((entry) => entry.startsWith("editor-recovery-copy-")), copies);
  }
});

test("review A: view, export and mutation postcondition all reject noncanonical stale raw rows", () => {
  const store = open();
  try {
    const current = store.current("wordpress:wprm:880002");
    const other = store.current("wordpress:wprm:880001");
    const database = new DatabaseSync(path.join(store.directory, "store.sqlite"));
    const row = database.prepare("SELECT payload FROM revisions WHERE id=?").get(current.revisionId);
    assert.ok(row !== undefined && typeof row.payload === "string");
    database.prepare("UPDATE revisions SET payload=? WHERE id=?").run(row.payload.replaceAll("\n", "\t"), current.revisionId);
    database.close();
    assert.throws(() => store.view(current.recipeId, current.revisionId));
    assert.throws(() => store.exportBackup());
    assert.throws(() => store.save(other.recipeId, cas(other), other.form));
    assert.equal(store.current(other.recipeId).revisionId, other.revisionId);
  } finally {
    store.close();
  }
});

test("review A: stored envelope identity, content digest and canonical bytes are checked uniformly", () => {
  for (const corruption of ["id", "recipe", "content-digest", "canonical"] as const) {
    const store = open();
    const directory = store.directory;
    const current = store.current("wordpress:wprm:880002");
    const backup = store.exportBackup();
    assert.deepEqual(store.view(current.recipeId, current.revisionId),
      backup.payload.revisions.find((row) => row.revision.revisionId === current.revisionId)!.revision);
    const modified = structuredClone(current);
    if (corruption === "id") { modified.revisionId = randomUUID(); }
    if (corruption === "recipe") { modified.recipeId = "wordpress:wprm:880001"; }
    if (corruption === "content-digest") { modified.contentSha256 = "0".repeat(64); }
    const payload = corruption === "canonical" ? publication.publicationJson(modified).replaceAll("\n", "\t")
      : publication.publicationJson(modified);
    const database = new DatabaseSync(path.join(directory, "store.sqlite"));
    database.prepare("UPDATE revisions SET payload=?, sha256=? WHERE id=?").run(payload,
      publication.publicationDigest(payload), current.revisionId);
    database.close();
    assert.throws(() => store.view(current.recipeId, current.revisionId), corruption);
    assert.throws(() => store.exportBackup(), corruption);
    store.close();
    assert.throws(() => new Store(directory), corruption);
  }
});

test("review B: unsaved text-to-numeric ingredient, duration and servings inputs remain recoverable", () => {
  for (const field of ["ingredient", "duration", "servings"] as const) {
    let store = open();
    try {
      const current = store.current("wordpress:wprm:880002");
      const form = structuredClone(current.form);
      const wording = `${field} : formulation privée à retrouver`;
      if (field === "ingredient") {
        form.ingredientGroups[0]!.items[0]!.mode = "text";
        form.ingredientGroups[0]!.items[0]!.raw = wording;
        form.ingredientGroups[0]!.items[0] = model.changeFormMode(form.ingredientGroups[0]!.items[0]!, "structured",
          current.form.ingredientGroups[0]!.items[0]!.raw);
        form.ingredientGroups[0]!.items[0]!.amount = "3–1";
      } else if (field === "duration") {
        form.times.prep.mode = "text";
        form.times.prep.raw = wording;
        form.times.prep = model.changeFormMode(form.times.prep, "minutes", current.form.times.prep.raw);
        form.times.prep.minutes = "unknown";
      } else {
        form.servings.mode = "text";
        form.servings.raw = wording;
        form.servings = model.changeFormMode(form.servings, "structured", current.form.servings.raw);
        form.servings.amount = "3–1";
      }
      const saved = store.save(current.recipeId, cas(current), form);
      assert.equal(saved.inputIssues.length, 1);
      const recoveredInput = field === "ingredient" ? saved.form.ingredientGroups[0]!.items[0]!
        : field === "duration" ? saved.form.times.prep : saved.form.servings;
      assert.equal(recoveredInput.retainedText?.raw, wording);
      assert.deepEqual(adapter.protectedFacts(saved.document), adapter.protectedFacts(current.document));
      assert.doesNotThrow(() => store.verifyBackup(store.exportBackup()));
      const directory = store.directory;
      store.close();
      store = new Store(directory);
      const reopened = store.current(current.recipeId);
      assert.deepEqual(reopened.form, saved.form);
      const noOp = store.save(current.recipeId, cas(reopened), reopened.form);
      assert.deepEqual(noOp.form, saved.form);
      const repair = structuredClone(noOp.form);
      if (field === "ingredient") { repair.ingredientGroups[0]!.items[0]!.amount = "3"; }
      if (field === "duration") { repair.times.prep.minutes = "0"; }
      if (field === "servings") { repair.servings.amount = "4"; }
      const repaired = store.save(current.recipeId, cas(noOp), repair);
      assert.equal(repaired.inputIssues.length, 0);
      assert.equal(store.blockers(repaired).length, 0);
      const text = structuredClone(repaired.form);
      if (field === "ingredient") {
        text.ingredientGroups[0]!.items[0] = model.changeFormMode(text.ingredientGroups[0]!.items[0]!, "text",
          repaired.form.ingredientGroups[0]!.items[0]!.raw);
        assert.equal(text.ingredientGroups[0]!.items[0]!.raw, wording);
      } else if (field === "duration") {
        text.times.prep = model.changeFormMode(text.times.prep, "text", repaired.form.times.prep.raw);
        assert.equal(text.times.prep.raw, wording);
      } else {
        text.servings = model.changeFormMode(text.servings, "text", repaired.form.servings.raw);
        assert.equal(text.servings.raw, wording);
      }
      assert.doesNotThrow(() => store.save(current.recipeId, cas(repaired), text));
    } finally {
      store.close();
    }
  }
});

test("review B: retained mode text is strictly scoped and survives restore/import without authorizing archive drift", () => {
  const source = open();
  const current = source.current("wordpress:wprm:880002");
  const input = structuredClone(current.form);
  input.ingredientGroups[0]!.items[0]!.mode = "text";
  input.ingredientGroups[0]!.items[0]!.raw = "formulation fictive conservée en privé";
  input.ingredientGroups[0]!.items[0] = model.changeFormMode(input.ingredientGroups[0]!.items[0]!, "structured",
    current.form.ingredientGroups[0]!.items[0]!.raw);
  input.ingredientGroups[0]!.items[0]!.amount = "3–1";
  const saved = source.save(current.recipeId, cas(current), input);
  const backup = source.exportBackup();
  source.close();
  const target = open(false);
  try {
    for (const corruption of ["title", "key", "hidden", "reason", "valid-number", "inactive-raw", "base-raw", "mode"] as const) {
      const changed = structuredClone(backup);
      const revision = changed.payload.revisions.find((row) => row.revision.revisionId === saved.revisionId)!.revision;
      const ingredient = revision.form.ingredientGroups[0]!.items[0]!;
      if (corruption === "title") { revision.form.title = "unrelated displayed title"; }
      if (corruption === "key") { revision.form.instructionGroups[0]!.steps[0]!.key = "42"; }
      if (corruption === "hidden") { revision.document.recipe.nutrition = null; }
      if (corruption === "reason") { revision.inputIssues[0]!.field = "title"; }
      if (corruption === "valid-number") { ingredient.amount = "3"; }
      if (corruption === "inactive-raw") { ingredient.raw = ingredient.retainedText!.raw; }
      if (corruption === "base-raw") { ingredient.retainedText!.baseRaw = "unbound previous wording"; }
      if (corruption === "mode") { ingredient.mode = "text"; }
      rehashBackup(changed);
      assert.throws(() => target.importBackup(changed), corruption);
      assert.equal(target.states().length, 0);
    }
    target.importBackup(backup);
    const restored = target.restore(current.recipeId, cas(saved), saved.revisionId);
    assert.deepEqual(restored.form, saved.form);
    const repair = structuredClone(restored.form);
    repair.ingredientGroups[0]!.items[0]!.amount = "3";
    const complete = target.save(current.recipeId, cas(restored), repair);
    assert.equal(complete.form.ingredientGroups[0]!.items[0]!.retainedText?.raw, input.ingredientGroups[0]!.items[0]!.retainedText?.raw);
    const restoredComplete = target.restore(current.recipeId, cas(complete), complete.revisionId);
    assert.deepEqual(restoredComplete.form, complete.form);
    const simulation = target.simulate(current.recipeId, cas(restoredComplete));
    assert.equal(publication.publicationJson(simulation.document).includes("retainedText"), false);
    assert.deepEqual(simulation.document.recipe.nutrition, current.document.recipe.nutrition);
    assert.doesNotThrow(() => target.verifyBackup(target.exportBackup()));
  } finally {
    target.close();
  }
});

test("review C: metadata-only numeric/text/numeric cycles preserve every original ingredient/servings/duration tuple byte", () => {
  const store = open();
  try {
    const original = structuredClone(store.fixtures.originals.find((record) => record.locale === "fr")!);
    for (const [position, field] of (["prep", "cook", "rest", "total", "custom"] as const).entries()) {
      const duration = { raw: `original ${field} wording, ${position + 10} minutes`, minutes: position + 10 };
      if (field === "custom") {
        original.recipe.times.custom = { label: "Original custom label", duration };
      } else {
        original.recipe.times[field] = duration;
      }
    }
    original.recipe.ingredientGroups[0]!.items[0]!.raw = "deux pommes, mots originaux";
    original.recipe.ingredientGroups[0]!.items[0]!.quantity!.raw = "deux";
    original.recipe.servings!.raw = "quatre à six portions, mots originaux";
    const source = { path: `content/recipes/fr/${original.slug}.json`, bytes: Buffer.from(publication.publicationJson(original)) };
    const inventory = publication.createOriginalInventory([source]);
    const document = publication.convertOriginalRecipe(original, inventory.entries[0]!.origin);
    for (const differentText of [false, true]) {
      const previousForm = adapter.documentToForm(document, store.categories);
      const form = structuredClone(previousForm);
      const item = form.ingredientGroups[0]!.items[0]!;
      item.mode = "text";
      if (differentText) { item.raw = "Nouvelle phrase privée, aucun changement numérique."; }
      form.ingredientGroups[0]!.items[0] = model.changeFormMode(item, "structured", previousForm.ingredientGroups[0]!.items[0]!.raw);
      form.servings.mode = "text";
      if (differentText) { form.servings.raw = "Une tablée privée, aucun changement numérique."; }
      form.servings = model.changeFormMode(form.servings, "structured", previousForm.servings.raw);
      for (const field of ["prep", "cook", "rest", "total", "custom"] as const) {
        form.times[field].mode = "text";
        if (differentText) { form.times[field].raw = `Phrase privée ${field}.`; }
        form.times[field] = model.changeFormMode(form.times[field], "minutes", previousForm.times[field].raw);
      }
      const allocations = adapter.initialAllocations(document);
      const result = adapter.applyForm({ document, previousForm, form, allocations, previousIssues: [], categories: store.categories });
      assert.equal(publication.publicationJson(result.document), publication.publicationJson(document));
      assert.deepEqual(result.allocations, allocations);
      assert.equal(result.issues.length, 0);
      assert.ok(form.times.prep.retainedText !== undefined);
    }
  } finally {
    store.close();
  }
});

test("review C: metadata-only cycles preserve optional authored indexes and private wording through backup/restart", () => {
  const source = open(false);
  const created = source.create("fr", "Synthetic optional-index mode cycle");
  const archive = source.exportBackup();
  source.close();
  const rootRevision = archive.payload.revisions[0]!.revision;
  const ingredient = rootRevision.document.recipe.ingredientGroups[0]!.items[0]!;
  ingredient.raw = "deux fruits, wording untouched"; ingredient.name = "fruit"; ingredient.pluralName = "fruits";
  ingredient.quantity = { raw: "two source units", value: 2, unit: null, scalable: true };
  rootRevision.document.recipe.servings = { raw: "two source portions", value: 2, unit: "portions", scalable: true };
  rootRevision.document.recipe.times.prep = { raw: "source prep 15", minutes: 15 };
  delete ingredient.displayIndex;
  delete rootRevision.document.recipe.ingredientGroups[0]!.displayIndex;
  delete rootRevision.document.recipe.instructionGroups[0]!.displayIndex;
  delete rootRevision.document.recipe.instructionGroups[0]!.steps[0]!.displayIndex;
  rootRevision.document.recipe.instructionGroups[0]!.steps[0]!.text = "Synthetic step.";
  rootRevision.form = adapter.documentToForm(rootRevision.document, source.categories);
  rootRevision.contentSha256 = publication.publicationDigest(publication.publicationJson(rootRevision.document));
  rootRevision.publicBinding.contentSha256 = rootRevision.contentSha256;
  rehashBackup(archive);
  let store = open(false);
  try {
    store.importBackup(archive);
    const form = structuredClone(rootRevision.form);
    const item = form.ingredientGroups[0]!.items[0]!;
    item.mode = "text"; item.raw = "Private phrase to recover.";
    form.ingredientGroups[0]!.items[0] = model.changeFormMode(item, "structured", rootRevision.form.ingredientGroups[0]!.items[0]!.raw);
    const saved = store.save(created.recipeId, cas(rootRevision), form);
    assert.equal(saved.contentSha256, rootRevision.contentSha256);
    assert.equal(publication.publicationJson(saved.document), publication.publicationJson(rootRevision.document));
    assert.equal(Object.hasOwn(saved.document.recipe.ingredientGroups[0]!, "displayIndex"), false);
    assert.deepEqual(store.state(created.recipeId).allocations, archive.payload.recipes[0]!.allocations);
    const backup = store.exportBackup();
    const directory = store.directory;
    store.close(); store = new Store(directory);
    assert.deepEqual(store.current(created.recipeId).form, saved.form);
    store.close(); store = open(false);
    store.importBackup(backup);
    const recovered = model.changeFormMode(store.current(created.recipeId).form.ingredientGroups[0]!.items[0]!,
      "text", saved.form.ingredientGroups[0]!.items[0]!.raw);
    assert.equal(recovered.raw, "Private phrase to recover.");
    assert.equal(store.current(created.recipeId).contentSha256, rootRevision.contentSha256);
  } finally {
    store.close();
  }
});

test("review R3: recovery copy rechecks source identities/bytes before admitting writable original", () => {
  for (const mutation of ["bytes", "replacement", "symlink"] as const) {
    const directory = preparePrivateDirectory(path.join(root, randomUUID()), repository);
    const filename = path.join(directory, "store.sqlite");
    writeFileSync(filename, "synthetic database", { mode: 0o600 });
    writeFileSync(`${filename}-journal`, "synthetic journal", { mode: 0o600 });
    let admitted = false;
    assert.throws(() => withPrivateRecoveryCopy(filename, () => {
      if (mutation === "bytes") {
        writeFileSync(`${filename}-journal`, "changed synthetic journal", { mode: 0o600 });
      } else {
        rmSync(`${filename}-journal`);
        if (mutation === "symlink") {
          symlinkSync(filename, `${filename}-journal`);
        } else {
          writeFileSync(`${filename}-journal`, "synthetic journal", { mode: 0o600 });
        }
      }
    }, () => { admitted = true; }));
    assert.equal(admitted, false);
  }
});

test("review R4: removing first unindexed authored groups preserves surviving keys through restart and backup", () => {
  const source = open(false);
  const created = source.create("en", "Synthetic legacy optional groups");
  const backup = source.exportBackup();
  source.close();
  const revision = backup.payload.revisions[0]!.revision;
  const item = revision.document.recipe.ingredientGroups[0]!.items[0]!;
  revision.document.recipe.ingredientGroups = [7, 11].map((displayIndex) => ({
    name: null, items: [{ ...item, displayIndex, raw: "one synthetic fruit", name: "one synthetic fruit" }]
  }));
  revision.document.recipe.instructionGroups = [19, 23].map((displayIndex) => ({
    name: null, steps: [{ displayIndex, text: "Synthetic step." }]
  }));
  revision.form = adapter.documentToForm(revision.document, source.categories);
  revision.contentSha256 = publication.publicationDigest(publication.publicationJson(revision.document));
  revision.publicBinding.contentSha256 = revision.contentSha256;
  backup.payload.recipes[0]!.allocations = adapter.initialAllocations(revision.document);
  rehashBackup(backup);
  const target = open(false);
  const directory = target.directory;
  try {
    target.importBackup(backup);
    const unchanged = target.save(created.recipeId, cas(revision), revision.form);
    assert.equal(publication.publicationJson(unchanged.document), publication.publicationJson(revision.document));
    assert.equal(Object.hasOwn(unchanged.document.recipe.ingredientGroups[1]!, "displayIndex"), false);
    assert.equal(Object.hasOwn(unchanged.document.recipe.instructionGroups[1]!, "displayIndex"), false);
    const form = structuredClone(unchanged.form);
    form.ingredientGroups.shift();
    form.instructionGroups.shift();
    const saved = target.save(created.recipeId, cas(unchanged), form);
    assert.equal(saved.form.ingredientGroups[0]!.key, "1");
    assert.equal(saved.form.instructionGroups[0]!.key, "1");
    assert.equal(saved.document.recipe.ingredientGroups[0]!.items[0]!.displayIndex, 11);
    assert.equal(saved.document.recipe.instructionGroups[0]!.steps[0]!.displayIndex, 23);
    assert.doesNotThrow(() => target.verifyBackup(target.exportBackup()));
  } finally {
    target.close();
  }
  const reopened = new Store(directory);
  try {
    assert.equal(reopened.current(created.recipeId).form.ingredientGroups[0]!.key, "1");
    assert.equal(reopened.current(created.recipeId).form.instructionGroups[0]!.key, "1");
  } finally {
    reopened.close();
  }
});

test("review R5: aggregate-overbound import rolls back; create near the limit keeps previous history exportable", () => {
  const limit = model.editorLimits.archiveBytes - 1_048_576;
  const over = boundaryBackup(limit + 1000);
  assert.ok(Buffer.byteLength(publication.publicationJson(over)) < model.editorLimits.archiveBytes);
  assert.ok(over.payload.revisions.reduce((sum, row) => sum + Buffer.byteLength(publication.publicationJson(row.revision)), 0) > limit);
  const target = open(false);
  const directory = target.directory;
  try {
    assert.throws(() => target.importBackup(over));
    assert.equal(target.states().length, 0);
    assert.doesNotThrow(() => target.exportBackup());
    const near = boundaryBackup(limit - 500);
    process.chdir(directory);
    target.importBackup(near);
    const before = target.exportBackup();
    assert.throws(() => target.create("en", "x".repeat(65530)));
    assert.deepEqual(target.exportBackup(), before);
  } finally {
    target.close();
  }
  const reopened = new Store(directory);
  reopened.close();
});

test("review R5: serialized archive threshold rolls back create despite small revision aggregate", () => {
  const source = open(false);
  source.create("fr", "Synthetic serialized boundary");
  const archive = source.exportBackup();
  source.close();
  const registry = archive.payload.recipes[0]!.allocations.ingredientItems;
  let key = 1000;
  const maximum = model.editorLimits.archiveBytes - 100;
  while (Buffer.byteLength(publication.publicationJson(archive)) < maximum - 150_000) {
    registry[String(key++)] = Array.from({ length: 4096 }, (_, index) => 9_000_000_000_000 + index);
  }
  const tail: number[] = [];
  registry[String(key)] = tail;
  const remaining = maximum - Buffer.byteLength(publication.publicationJson(archive));
  const count = Math.min(4096, Math.floor(remaining / 31));
  for (let position = 0; position < count; position += 1) {
    tail.push(9_000_000_000_000 + position);
  }
  rehashBackup(archive);
  assert.ok(Buffer.byteLength(publication.publicationJson(archive)) <= maximum);
  const target = open(false);
  const directory = target.directory;
  try {
    target.importBackup(archive);
    const before = target.exportBackup();
    assert.throws(() => target.create("en", "y".repeat(65530)));
    assert.deepEqual(target.exportBackup(), before);
  } finally {
    target.close();
  }
  const reopened = new Store(directory);
  reopened.close();
});

test("review R6: invalid amount does not authorize unrelated rehashed form drift", () => {
  const source = open();
  const current = source.current("wordpress:wprm:880002");
  const input = structuredClone(current.form);
  input.ingredientGroups[0]!.items[0]!.amount = "3–1";
  const invalid = source.save(current.recipeId, cas(current), input);
  const legitimate = source.exportBackup();
  source.close();
  const target = open(false);
  try {
    for (const drift of ["title", "key", "hidden", "reason", "valid-number", "inactive-raw"] as const) {
      const archive = structuredClone(legitimate);
      const row = archive.payload.revisions.find((entry) => entry.revision.revisionId === invalid.revisionId)!;
      if (drift === "title") { row.revision.form.title = "unrelated forged displayed title"; }
      if (drift === "key") { row.revision.form.instructionGroups[0]!.key = "42"; }
      if (drift === "hidden") { row.revision.document.recipe.nutrition = null; }
      if (drift === "reason") { row.revision.inputIssues[0]!.field = "title"; }
      if (drift === "valid-number") { row.revision.form.ingredientGroups[0]!.items[0]!.amount = "2"; }
      if (drift === "inactive-raw") { row.revision.form.ingredientGroups[0]!.items[0]!.raw = "forged inactive text"; }
      rehashBackup(archive);
      assert.throws(() => target.importBackup(archive), drift);
      assert.equal(target.states().length, 0);
    }
    target.importBackup(legitimate);
    assert.equal(target.current(current.recipeId).form.ingredientGroups[0]!.items[0]!.amount, "3–1");
    const restored = target.restore(current.recipeId, cas(invalid), invalid.revisionId);
    const repair = structuredClone(restored.form);
    repair.ingredientGroups[0]!.items[0]!.amount = "3";
    assert.equal(target.save(current.recipeId, cas(restored), repair).document.title, current.document.title);
  } finally {
    target.close();
  }
});

test("spilled hot SQLite journal recovers after SIGKILL without losing committed revision or accepting corrupt rows", async () => {
  const store = open();
  const directory = store.directory;
  const current = store.current("wordpress:wprm:880002");
  store.close();
  const program = `
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.argv[1]);
    db.exec("PRAGMA synchronous=FULL; PRAGMA cache_size=1; BEGIN IMMEDIATE");
    db.prepare("UPDATE recipes SET state=? WHERE id=?").run("incomplete transaction".repeat(30000), process.argv[2]);
    process.stdout.write("transaction-open\\\\n");
    setInterval(() => {}, 1000);
  `;
  let child: ChildProcess | undefined;
  try {
    child = spawn(process.execPath, ["-e", program, path.join(directory, "store.sqlite"), current.recipeId], {
      stdio: ["ignore", "pipe", "pipe"], cwd: directory
    });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Crash probe did not open its transaction.")), 10_000);
      child!.once("error", reject);
      child!.stdout!.once("data", () => { clearTimeout(timeout); resolve(); });
    });
    child.kill("SIGKILL");
    await new Promise<void>((resolve) => child!.once("close", () => resolve()));
    child = undefined;
    assert.equal(existsSync(path.join(directory, "store.sqlite-journal")), true);
    const reopened = new Store(directory);
    assert.equal(reopened.current(current.recipeId).revisionId, current.revisionId);
    assert.equal(lstatSync(path.join(directory, "store.sqlite")).mode & 0o077, 0);
    assert.equal(existsSync(path.join(directory, "store.sqlite-journal")), false);
    reopened.close();
    const database = new DatabaseSync(path.join(directory, "store.sqlite"));
    database.prepare("UPDATE revisions SET sha256=? WHERE id=?").run("0".repeat(64), current.revisionId);
    database.close();
    assert.throws(() => new Store(directory), /empreinte/u);
  } finally {
    child?.kill("SIGKILL");
  }
});

test("startup rejects external deployment values and unapproved private paths before opening a database", () => {
  const external = spawnSync(process.execPath, ["--import", "tsx", path.join(repository, "tools/recipe-editor/start.ts"),
    "--state-dir", path.join(root, "blocked-startup")], {
    cwd: repository, encoding: "utf8", env: { ...process.env, NEXT_PUBLIC_SITE_URL: "https://example.invalid" }
  });
  assert.equal(external.status, 1);
  assert.match(external.stderr, /Unset public/u);
  assert.equal(existsSync(path.join(root, "blocked-startup")), false);
  const env = { ...process.env };
  delete env.NEXT_PUBLIC_SITE_URL;
  delete env.NEXT_PUBLIC_RECIPE_MEDIA_BASE_URL;
  delete env.FAMILY_TEST_SITE_ORIGIN;
  const unsafe = spawnSync(process.execPath, ["--import", "tsx", path.join(repository, "tools/recipe-editor/start.ts"),
    "--state-dir", path.join(repository, "public/blocked-private-state")], { cwd: repository, encoding: "utf8", env });
  assert.equal(unsafe.status, 1);
  assert.match(unsafe.stderr, /outside Git/u);
  assert.equal(existsSync(path.join(repository, "public/blocked-private-state")), false);
});

test("private assets and API wiring are absent from public route sources", () => {
  for (const filename of ["src/app/[[...segments]]/page.tsx", "src/lib/public-routes.ts"]) {
    assert.equal(readFileSync(path.join(repository, filename), "utf8").includes("tools/recipe-editor"), false);
  }
  assert.equal(existsSync(path.join(repository, "public/editor")), false);
  assert.equal(existsSync(path.join(repository, "src/app/api")), false);
});
