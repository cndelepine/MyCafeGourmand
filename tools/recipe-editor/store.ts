import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { proposeAuthoredRecipeSlug } from "../../src/content/recipe-address";
import { parseJsonAtBoundary } from "../../src/content/json-boundary";
import {
  assertRevisionCAS, restoreRevision, saveRevisionCAS, type RevisionCAS
} from "../../src/content/recipe-publication-policy";
import { publicationDigest, publicationJson } from "../../src/content/recipe-publication";
import { normalizeRecipeDocument } from "../../src/content/schema";
import {
  applyForm, assertOrdinaryLocks, documentToForm, initialAllocations, protectedFacts,
  restoreDocument, savedForm, validateStoredForm, type ApprovedCategory
} from "./adapter";
import { fixtureCatalog } from "./fixture-catalog";
import {
  backupSchema, draftDocumentSchema, editorLimits, EditorError, foundationCheckpoint,
  isImported, recipeStateSchema, revisionRowSchema, revisionSchema, simulationNotice,
  type DraftDocument, type PrivateBackup, type RecipeForm, type RecipeState, type Revision
} from "./model";
import { assertPrivateFiles, prepareDatabaseFile, withPrivateRecoveryCopy } from "./private-path";
import { previewBlockers, validateSimulation, type CompleteDocument } from "./simulation";
import { completeDocument } from "./adapter";

const storedRowColumns = "sequence, id, recipe_id, payload, CAST(payload AS BLOB) AS rawBytes, sha256";
const sqlRecord = z.strictObject({
  sequence: z.number().int().positive().safe(),
  id: z.uuid(),
  recipe_id: z.string().min(1).max(256),
  payload: z.string(),
  rawBytes: z.instanceof(Uint8Array),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u)
});
const sqlState = z.strictObject({ state: z.string() });
const countSchema = z.strictObject({ count: z.number().int().nonnegative() });
const canonical = (document: DraftDocument) => publicationDigest(publicationJson(document));
const saved = (revision: Revision) => ({
  revisionId: revision.revisionId, parentRevisionId: revision.parentRevisionId,
  contentSha256: revision.contentSha256, editable: revision.document, locked: protectedFacts(revision.document)
});
const parse = (contents: string): unknown => parseJsonAtBoundary(contents, { maxDepth: 48 });

function parseStoredRevisionRow(row: unknown) {
  const value = sqlRecord.safeParse(row);
  if (!value.success || value.data.rawBytes.byteLength > editorLimits.revisionBytes
    || publicationDigest(value.data.rawBytes) !== value.data.sha256) {
    throw new EditorError(500, "Une version privée est endommagée. Ses octets ne correspondent plus à son empreinte ; aucune normalisation n'est autorisée.");
  }
  const stored = value.data;
  const contents = new TextDecoder("utf-8", { fatal: true }).decode(stored.rawBytes);
  const result = revisionSchema.safeParse(parse(contents));
  if (!result.success || contents !== stored.payload
    || publicationJson(result.data) !== contents
    || canonical(result.data.document) !== result.data.contentSha256
    || result.data.recipeId !== stored.recipe_id || result.data.revisionId !== stored.id) {
    throw new EditorError(500, "Le contenu ou l'identité d'une version ne correspond plus à ses octets canoniques.");
  }
  return { sequence: stored.sequence, sha256: stored.sha256, revision: result.data };
}

const storeSchema = [
  "CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  "CREATE TABLE recipes (id TEXT PRIMARY KEY, state TEXT NOT NULL)",
  `CREATE TABLE revisions (
    sequence INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
    recipe_id TEXT NOT NULL REFERENCES recipes(id),
    payload TEXT NOT NULL, sha256 TEXT NOT NULL
  )`,
  "CREATE INDEX revisions_recipe ON revisions(recipe_id, sequence)"
];
function inspectStoreLayout(databasePath: string, validate: (database: DatabaseSync) => void) {
  const read = (filename = databasePath, readOnly = true) => {
    const probe = new DatabaseSync(filename, { readOnly });
    try {
      probe.exec("PRAGMA trusted_schema=OFF");
      const layout = {
        version: z.object({ user_version: z.number() }).parse(probe.prepare("PRAGMA user_version").get()).user_version,
        schema: probe.prepare("SELECT sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name")
          .all().map((row) => z.object({ sql: z.string() }).parse(row).sql)
      };
      const normalize = (sql: string) => sql.replace(/\s+/gu, "").toLowerCase();
      if (layout.version === 0 && layout.schema.length !== 0 || layout.version !== 0 && layout.version !== 1
        || layout.version === 1 && !isDeepStrictEqual(layout.schema.map(normalize).sort(), storeSchema.map(normalize).sort())) {
        throw new Error("Unsupported private store layout; nothing was migrated or overwritten.");
      }
      if (layout.version === 1) {
        validate(probe);
      }
      return layout;
    } finally {
      probe.close();
    }
  };
  try {
    return read();
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ERR_SQLITE_ERROR"
      || !error.message.includes("readonly database") || !existsSync(`${databasePath}-journal`)) {
      throw error;
    }
    return withPrivateRecoveryCopy(databasePath, (copy) => {
      const layout = read(copy, false);
      if (layout.version !== 1) {
        throw new Error("Interrupted unrecognized database requires administrator diagnosis; nothing was overwritten.");
      }
    }, () => read(databasePath, false));
  }
}

export class PrivateRecipeStore {
  private readonly database: DatabaseSync;
  readonly fixtures = fixtureCatalog();
  readonly categories: readonly ApprovedCategory[] = this.fixtures.categories;

  constructor(readonly directory: string, seed = true) {
    if (process.cwd() !== directory) {
      throw new Error("Load the harness only after entering its guarded empty private directory.");
    }
    const oldMask = process.umask(0o077);
    let opened: DatabaseSync | undefined;
    try {
      assertPrivateFiles(directory);
      const databasePath = prepareDatabaseFile(directory);
      inspectStoreLayout(databasePath, (database) => this.validateDatabase(database));
      this.database = opened = new DatabaseSync(databasePath);
      this.database.exec("PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA busy_timeout=2500;");
      const version = z.object({ user_version: z.number() }).parse(this.database.prepare("PRAGMA user_version").get()).user_version;
      if (version !== 0 && version !== 1) {
        throw new Error("Unsupported private store version; no migration or overwrite was performed.");
      }
      if (version === 0) {
        this.transaction(() => {
          this.database.exec(`${storeSchema.join(";\n")}; PRAGMA user_version=1;`);
          this.database.prepare("INSERT INTO metadata VALUES ('fixtureSha256', ?)").run(this.fixtures.sha256);
          if (seed) {
            for (const document of [...this.fixtures.documents, ...this.fixtures.authored]) {
              this.insertRoot(document, isImported(document) ? "original" : "authored-fixture");
            }
          }
        });
      }
      this.validateDatabase(this.database);
      assertPrivateFiles(directory);
    } catch (error) {
      opened?.close();
      throw error;
    } finally {
      process.umask(oldMask);
    }
  }
  private validateDatabase(database: DatabaseSync) {
    const metadata = database.prepare("SELECT key, value FROM metadata ORDER BY key LIMIT 2").all();
    if (!isDeepStrictEqual(metadata.map((row) => z.strictObject({ key: z.string(), value: z.string() }).parse(row)),
      [{ key: "fixtureSha256", value: this.fixtures.sha256 }])) {
      throw new Error("The private store belongs to a different fixture checkpoint; no overwrite was performed.");
    }
    const integrity = database.prepare("PRAGMA integrity_check").all();
    if (integrity.length !== 1 || z.object({ integrity_check: z.string() }).parse(integrity[0]).integrity_check !== "ok") {
      throw new Error("SQLite recovery/integrity failed; preserve this private store for administrator diagnosis.");
    }
    this.verifyBackup(this.snapshot(database));
  }

  close() {
    this.database.close();
    assertPrivateFiles(this.directory);
  }
  private transaction<T>(work: () => T): T {
    const oldMask = process.umask(0o077);
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.validateDatabase(this.database);
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    } finally {
      process.umask(oldMask);
    }
  }
  private assertCapacity() {
    const count = countSchema.parse(this.database.prepare("SELECT count(*) AS count FROM revisions").get()).count;
    if (count >= editorLimits.revisions) {
      throw new EditorError(507, "L'essai a atteint sa limite de versions. Exportez une sauvegarde et demandez une vérification technique ; aucune version n'a été supprimée.");
    }
  }
  private insertRevision(revision: Revision) {
    this.assertCapacity();
    const contents = publicationJson(revisionSchema.parse(revision));
    if (Buffer.byteLength(contents) > editorLimits.revisionBytes) {
      throw new EditorError(413, "Cette version dépasse la taille privée autorisée. Réduisez le texte ajouté ; la version précédente reste intacte.");
    }
    const total = countSchema.parse(this.database.prepare("SELECT coalesce(sum(length(CAST(payload AS BLOB))), 0) AS count FROM revisions").get()).count;
    if (total + Buffer.byteLength(contents) > editorLimits.archiveBytes - 1_048_576) {
      throw new EditorError(507, "La limite de sauvegarde portable est atteinte. La version précédente reste intacte ; exportez la sauvegarde privée avant une vérification technique. Rien n'a été supprimé.");
    }
    const sequence = countSchema.parse(this.database.prepare("SELECT coalesce(max(sequence), 0) AS count FROM revisions").get()).count + 1;
    this.database.prepare("INSERT INTO revisions VALUES (?, ?, ?, ?, ?)").run(
      sequence, revision.revisionId, revision.recipeId, contents, publicationDigest(contents)
    );
  }
  private writeState(state: RecipeState) {
    this.database.prepare("UPDATE recipes SET state=? WHERE id=?").run(publicationJson(recipeStateSchema.parse(state)), state.id);
  }
  private makeRevision(
    document: DraftDocument,
    options: {
      kind: Revision["kind"];
      parent: Revision | null;
      baseRevisionId: string | null;
      binding?: Revision["publicBinding"];
      actor: Revision["audit"]["actor"];
    }
  ): Revision {
    return {
      schemaVersion: 1, kind: options.kind, revisionId: randomUUID(), recipeId: document.id,
      parentRevisionId: options.parent?.revisionId ?? null, baseRevisionId: options.baseRevisionId,
      contentSha256: canonical(document), savedAt: new Date().toISOString(),
      publicBinding: options.binding ?? {
        kind: "synthetic-local-fixture", codeCheckpoint: foundationCheckpoint,
        gitCommit: null, gitBlob: null,
        contentSha256: document.origin?.sha256 ?? canonical(document)
      },
      document, form: documentToForm(document, this.categories), inputIssues: [], notices: [],
      audit: { actor: options.actor }, simulation: null
    };
  }
  private insertRoot(document: DraftDocument, kind: Revision["kind"]) {
    const revision = this.makeRevision(document, {
      kind, parent: null, baseRevisionId: null, actor: kind === "draft" ? "local-browser" : "synthetic-seed"
    });
    const state = {
      id: document.id, rootRevisionId: revision.revisionId, currentRevisionId: revision.revisionId,
      simulatedRevisionId: null, allocations: initialAllocations(document)
    };
    this.database.prepare("INSERT INTO recipes VALUES (?, ?)").run(document.id, publicationJson(state));
    this.insertRevision(revision);
    return revision;
  }
  states(): RecipeState[] {
    const rows = this.database.prepare("SELECT state FROM recipes ORDER BY id").all();
    if (rows.length > editorLimits.recipes) {
      throw new EditorError(413, "Le nombre de recettes dépasse les limites de cet essai.");
    }
    return rows.map((row) => recipeStateSchema.parse(parse(sqlState.parse(row).state)));
  }
  state(recipeId: string) {
    const row = this.database.prepare("SELECT state FROM recipes WHERE id=?").get(recipeId);
    if (row === undefined) {
      throw new EditorError(404, "Cette recette n'existe pas dans l'essai privé.");
    }
    return recipeStateSchema.parse(parse(sqlState.parse(row).state));
  }
  view(recipeId: string, revisionId: string): Revision {
    const row = this.database.prepare(`SELECT ${storedRowColumns} FROM revisions WHERE recipe_id=? AND id=?`)
      .get(recipeId, revisionId);
    if (row === undefined) {
      throw new EditorError(404, "Cette version n'appartient pas à la recette sélectionnée.");
    }
    const { revision } = parseStoredRevisionRow(row);
    if (revision.recipeId !== recipeId || revision.revisionId !== revisionId) {
      throw new EditorError(500, "Le contenu d'une version ne correspond plus à son empreinte.");
    }
    return revision;
  }
  current(recipeId: string) {
    return this.view(recipeId, this.state(recipeId).currentRevisionId);
  }
  private cas(current: Revision, expected: RevisionCAS) {
    try {
      assertRevisionCAS(current, expected);
    } catch (error) {
      if (!(error instanceof Error)) {
        throw error;
      }
      throw new EditorError(409, "Une autre fenêtre a enregistré une version plus récente. Votre saisie est encore dans cette fenêtre. Conservez-la comme copie de récupération, puis chargez la version récente.", [
        { field: "form", code: "conflict", message: "Aucune version n'a été écrasée." }
      ]);
    }
  }
  create(locale: "en" | "fr" | "ru", title: string) {
    return this.transaction(() => {
      const states = this.states();
      if (states.length >= editorLimits.recipes) {
        throw new EditorError(507, "La limite de recettes fictives est atteinte. Aucune recette n'a été supprimée.");
      }
      const slug = proposeAuthoredRecipeSlug(title, states.map((state) => this.current(state.id).document)
        .filter((document) => document.locale === locale).map((document) => document.slug));
      const recordId = randomUUID();
      const document = draftDocumentSchema.parse({
        schemaVersion: 2, kind: "recipe", id: `authored:recipe:${recordId}`, locale,
        translationGroupId: null, slug,
        source: { system: "authored", recordId, createdAt: new Date().toISOString() },
        origin: null, redirectFrom: [], title, description: null, publishedAt: null, modifiedAt: null,
        categories: [], recipe: {
          notes: null, servings: null,
          times: { prep: null, cook: null, rest: null, total: null, custom: null },
          ingredientGroups: [{ displayIndex: 0, name: null, items: [{ displayIndex: 0, raw: "", quantity: null, name: "", notes: null }] }],
          instructionGroups: [{ displayIndex: 0, name: null, steps: [{ displayIndex: 0, text: "" }] }]
        },
        seo: null
      });
      return this.insertRoot(document, "draft");
    });
  }
  save(recipeId: string, expected: RevisionCAS, form: RecipeForm, recovery = false) {
    return this.transaction(() => {
      const state = this.state(recipeId);
      const current = recovery ? this.view(recipeId, expected.revisionId) : this.current(recipeId);
      this.cas(current, expected);
      const result = applyForm({
        document: current.document, previousForm: current.form, form,
        allocations: state.allocations, previousIssues: current.inputIssues, categories: this.categories
      });
      const revision = this.makeRevision(result.document, {
        kind: recovery ? "recovery-draft" : "draft", parent: current,
        baseRevisionId: recovery ? current.baseRevisionId : state.simulatedRevisionId ?? state.rootRevisionId,
        binding: current.publicBinding, actor: "local-browser"
      });
      const input = savedForm(form, result.document, this.categories, result.issues);
      revision.form = input.form;
      revision.inputIssues = input.issues;
      revision.notices = result.notices;
      saveRevisionCAS(saved(current), expected, saved(revision), canonical, (before, after) => {
        if (!isDeepStrictEqual(before, after)) {
          throw new EditorError(422, "Les informations protégées ne peuvent pas être modifiées.");
        }
      });
      this.insertRevision(revision);
      this.writeState({
        ...state, allocations: result.allocations,
        currentRevisionId: recovery ? state.currentRevisionId : revision.revisionId
      });
      return revision;
    });
  }
  restore(recipeId: string, expected: RevisionCAS, historicalRevisionId: string) {
    return this.transaction(() => {
      const state = this.state(recipeId);
      const current = this.current(recipeId);
      this.cas(current, expected);
      const historical = this.view(recipeId, historicalRevisionId);
      const adapted = restoreRevision(saved(current), expected, saved(historical), randomUUID(), restoreDocument, canonical);
      const revision = this.makeRevision(adapted.editable, {
        kind: "draft", parent: current, baseRevisionId: state.simulatedRevisionId ?? state.rootRevisionId,
        binding: current.publicBinding, actor: "local-restore"
      });
      revision.revisionId = adapted.revisionId;
      revision.inputIssues = historical.inputIssues;
      revision.form = savedForm(historical.form, revision.document, this.categories, historical.inputIssues).form;
      this.insertRevision(revision);
      this.writeState({ ...state, currentRevisionId: revision.revisionId });
      return revision;
    });
  }
  accepted() {
    return this.states().flatMap((state) => state.simulatedRevisionId === null ? [] : [this.view(state.id, state.simulatedRevisionId)]);
  }
  base(state: RecipeState): CompleteDocument | null {
    if (state.simulatedRevisionId !== null) {
      return completeDocument(this.view(state.id, state.simulatedRevisionId).document);
    }
    return this.fixtures.documents.find((document) => document.id === state.id) ?? null;
  }
  blockers(revision: Revision) {
    const baseRevision = revision.baseRevisionId === null ? null : this.view(revision.recipeId, revision.baseRevisionId);
    const base = baseRevision?.kind === "simulated-export" ? completeDocument(baseRevision.document)
      : this.fixtures.documents.find((document) => document.id === revision.recipeId) ?? null;
    return previewBlockers(revision, base);
  }
  simulate(recipeId: string, expected: RevisionCAS) {
    return this.transaction(() => {
      const state = this.state(recipeId);
      const selected = this.current(recipeId);
      this.cas(selected, expected);
      const last = state.simulatedRevisionId === null ? null : this.view(recipeId, state.simulatedRevisionId);
      if (last?.simulation?.selectedRevisionId === selected.revisionId) {
        return last;
      }
      if (selected.baseRevisionId !== (state.simulatedRevisionId ?? state.rootRevisionId)
        && selected.revisionId !== state.rootRevisionId) {
        throw new EditorError(409, "La base simulée a changé. Restaurez cette version comme nouveau brouillon avant une nouvelle simulation.");
      }
      const revision = this.makeRevision(selected.document, {
        kind: "simulated-export", parent: selected, baseRevisionId: state.simulatedRevisionId ?? state.rootRevisionId,
        binding: selected.publicBinding, actor: "local-simulation"
      });
      const result = validateSimulation({
        fixtures: this.fixtures, selected, base: this.base(state), priorAccepted: this.accepted(),
        acceptedAt: revision.savedAt, simulationRevisionId: revision.revisionId
      });
      revision.document = result.document;
      revision.contentSha256 = canonical(result.document);
      revision.form = documentToForm(result.document, this.categories);
      revision.simulation = result.receipt;
      this.insertRevision(revision);
      this.writeState({ ...state, simulatedRevisionId: revision.revisionId });
      return revision;
    });
  }
  preview(recipeId: string, revisionId: string) {
    const revision = this.view(recipeId, revisionId);
    const blockers = this.blockers(revision);
    if (blockers.length > 0) {
      throw new EditorError(422, "Complétez ce brouillon avant l'aperçu.", blockers);
    }
    const document = completeDocument(revision.document);
    const catalog = [
      ...this.fixtures.originals.filter((original) => original.id !== recipeId
        && !this.accepted().some((accepted) => accepted.recipeId === original.id)),
      ...this.accepted().filter((accepted) => accepted.recipeId !== recipeId).map((accepted) => normalizeRecipeDocument(completeDocument(accepted.document))),
      normalizeRecipeDocument(document)
    ];
    return { revision, record: normalizeRecipeDocument(document), catalog };
  }
  history(recipeId: string, cursor: string | null, limit: number = editorLimits.historyDefault) {
    this.state(recipeId);
    if (!Number.isInteger(limit) || limit < 1 || limit > editorLimits.historyMax) {
      throw new EditorError(400, "L'historique affiche entre 1 et 100 versions par page.");
    }
    let before = Number.MAX_SAFE_INTEGER;
    if (cursor !== null) {
      if (!/^[A-Za-z0-9_-]{1,512}$/u.test(cursor)) {
        throw new EditorError(400, "La page d'historique n'est pas valide.");
      }
      const decoded = z.strictObject({ recipeId: z.string(), before: z.number().int().positive().safe() })
        .safeParse(parse(Buffer.from(cursor, "base64url").toString("utf8")));
      if (!decoded.success || decoded.data.recipeId !== recipeId) {
        throw new EditorError(400, "Cette page d'historique appartient à une autre recette.");
      }
      before = decoded.data.before;
      const exists = this.database.prepare("SELECT id FROM revisions WHERE recipe_id=? AND sequence=?").get(recipeId, before);
      if (exists === undefined) {
        throw new EditorError(400, "La page d'historique n'existe pas.");
      }
    }
    const rows = this.database.prepare("SELECT sequence, id, length(CAST(payload AS BLOB)) AS bytes FROM revisions WHERE recipe_id=? AND sequence<? ORDER BY sequence DESC LIMIT ?")
      .all(recipeId, before, limit + 1);
    let bytes = 0;
    const selected: Array<{ sequence: number; revision: Revision }> = [];
    for (const row of rows.slice(0, limit)) {
      const value = z.strictObject({ sequence: z.number(), id: z.string(), bytes: z.number() }).parse(row);
      if (bytes + value.bytes > 8_388_608) {
        break;
      }
      bytes += value.bytes;
      selected.push({ sequence: value.sequence, revision: this.view(recipeId, value.id) });
    }
    return {
      revisions: selected.map((entry) => entry.revision),
      nextCursor: rows.length > selected.length && selected.length > 0
        ? Buffer.from(publicationJson({ recipeId, before: selected.at(-1)!.sequence })).toString("base64url")
        : null
    };
  }
  exportBackup(): PrivateBackup {
    return this.snapshot(this.database);
  }
  private snapshot(database: DatabaseSync): PrivateBackup {
    const size = countSchema.parse(database.prepare("SELECT coalesce(sum(length(CAST(payload AS BLOB))), 0) AS count FROM revisions").get()).count;
    if (size > editorLimits.archiveBytes - 1_048_576) {
      throw new EditorError(413, "La sauvegarde dépasse la taille portable de cet essai. Aucune version n'a été supprimée.");
    }
    const revisions = database.prepare(`SELECT ${storedRowColumns} FROM revisions ORDER BY sequence`).all()
      .map((row) => revisionRowSchema.parse(parseStoredRevisionRow(row)));
    const recipes = database.prepare("SELECT state FROM recipes ORDER BY id").all()
      .map((row) => recipeStateSchema.parse(parse(sqlState.parse(row).state)));
    const payload = { schemaVersion: 1 as const, kind: "private-recipe-editor-backup" as const,
      fixtureSha256: this.fixtures.sha256, recipes, revisions };
    const backup = backupSchema.parse({ payload, sha256: publicationDigest(publicationJson(payload)) });
    if (Buffer.byteLength(publicationJson(backup)) > editorLimits.archiveBytes) {
      throw new EditorError(413, "La sauvegarde privée est trop volumineuse pour cet essai.");
    }
    return backup;
  }
  verifyBackup(input: unknown) {
    const backup = backupSchema.parse(input);
    if (Buffer.byteLength(publicationJson(backup)) > editorLimits.archiveBytes
      || backup.payload.fixtureSha256 !== this.fixtures.sha256
      || publicationDigest(publicationJson(backup.payload)) !== backup.sha256) {
      throw new EditorError(422, "La sauvegarde ne correspond pas à ses empreintes ou à cet essai.");
    }
    const rows = backup.payload.revisions;
    if (rows.reduce((sum, row) => sum + Buffer.byteLength(publicationJson(row.revision)), 0)
      > editorLimits.archiveBytes - 1_048_576) {
      throw new EditorError(413, "La sauvegarde dépasse la taille portable de cet essai. Rien n'a été importé ou supprimé.");
    }
    const revisions = new Map(rows.map((row) => [row.revision.revisionId, row]));
    const states = new Map(backup.payload.recipes.map((state) => [state.id, state]));
    if (revisions.size !== rows.length || states.size !== backup.payload.recipes.length
      || rows.some((row, position) => row.sequence !== position + 1)) {
      throw new EditorError(422, "L'ordre ou l'identité des versions de la sauvegarde est invalide.");
    }
    const accepted = new Map<string, Revision>();
    for (const row of rows) {
      const revision = row.revision;
      const state = states.get(revision.recipeId);
      const root = state === undefined ? undefined : revisions.get(state.rootRevisionId);
      if (root === undefined || root.revision.recipeId !== revision.recipeId
        || canonical(revision.document) !== revision.contentSha256
        || publicationDigest(publicationJson(revision)) !== row.sha256
        || Buffer.byteLength(publicationJson(revision)) > editorLimits.revisionBytes
        || revision.document.id !== revision.recipeId
        || !isDeepStrictEqual(revision.publicBinding, root.revision.publicBinding)) {
        throw new EditorError(422, "Une version privée manque, est trop grande ou a une empreinte incohérente.");
      }
      for (const pointer of [revision.parentRevisionId, revision.baseRevisionId]) {
        const referenced = pointer === null ? null : revisions.get(pointer);
        if (pointer !== null && (referenced === undefined || referenced === null
          || referenced.revision.recipeId !== revision.recipeId || referenced.sequence >= row.sequence)) {
          throw new EditorError(422, "Une relation parent/base de la sauvegarde est invalide.");
        }
      }
      if ((revision.parentRevisionId === null) !== (revision.revisionId === state!.rootRevisionId)) {
        throw new EditorError(422, "La sauvegarde contient une racine inattendue.");
      }
      const fixture = [...this.fixtures.documents, ...this.fixtures.authored].find((document) => document.id === revision.recipeId);
      if (revision.revisionId === state!.rootRevisionId && (revision.parentRevisionId !== null
        || revision.baseRevisionId !== null
        || fixture === undefined && (isImported(revision.document) || revision.kind !== "draft")
        || fixture !== undefined && revision.kind !== (isImported(fixture) ? "original" : "authored-fixture"))) {
        throw new EditorError(422, "La sauvegarde contient une racine privée non autorisée.");
      }
      if (revision.revisionId === state!.rootRevisionId && fixture !== undefined
        && !isDeepStrictEqual(revision.document, fixture)) {
        throw new EditorError(422, "L'original synthétique immuable a été modifié.");
      }
      assertOrdinaryLocks(root.revision.document, revision.document, revision.kind !== "simulated-export");
      const parent = revision.parentRevisionId === null ? null : revisions.get(revision.parentRevisionId)?.revision;
      if (parent !== undefined && parent !== null && Date.parse(revision.savedAt) < Date.parse(parent.savedAt)
        || !isDeepStrictEqual(revision.publicBinding, root.revision.publicBinding)
        || revision.publicBinding.contentSha256 !== (root.revision.document.origin?.sha256 ?? root.revision.contentSha256)) {
        throw new EditorError(422, "Une date privée ou une liaison à l'original est incohérente.");
      }
      let previousForm = parent?.form ?? null;
      if (revision.audit.actor === "local-restore" && parent != null) {
        const historical = rows.find((entry) => entry.sequence < row.sequence
          && entry.revision.recipeId === revision.recipeId
          && isDeepStrictEqual(restoreDocument(entry.revision.document, parent.document), revision.document)
          && isDeepStrictEqual(entry.revision.inputIssues, revision.inputIssues)
          && isDeepStrictEqual(entry.revision.form, revision.form))?.revision;
        if (historical === undefined) {
          throw new EditorError(422, "Le brouillon restauré ne correspond pas à une version privée précédente.");
        }
        previousForm = historical.form;
      }
      validateStoredForm(revision.document, revision.form, revision.inputIssues, this.categories, previousForm);
      const allocations = state!.allocations;
      if ((revision.document.recipe.equipment ?? []).some((item, position) =>
        !allocations.equipment.includes(item.displayIndex ?? position))) {
        throw new EditorError(422, "Une identité de matériel de la sauvegarde n'est pas réservée.");
      }
      for (const [groups, registry, nested] of [
        [revision.document.recipe.ingredientGroups, allocations.ingredientGroups, allocations.ingredientItems],
        [revision.document.recipe.instructionGroups, allocations.instructionGroups, allocations.instructionSteps]
      ] as const) {
        for (const [groupPosition, group] of groups.entries()) {
          const groupIndex = group.displayIndex ?? groupPosition;
          const items = "items" in group ? group.items : group.steps;
          if (!registry.includes(groupIndex) || items.some((item, position) =>
            !nested[String(groupIndex)]?.includes(item.displayIndex ?? position))) {
            throw new EditorError(422, "Une identité imbriquée de la sauvegarde n'est pas réservée.");
          }
        }
      }
      if (revision.kind === "simulated-export") {
        const selected = revision.parentRevisionId === null ? undefined : revisions.get(revision.parentRevisionId)?.revision;
        if (selected === undefined || revision.simulation === null
          || revision.simulation.selectedRevisionId !== selected.revisionId
          || revision.baseRevisionId !== (accepted.get(revision.recipeId)?.revisionId ?? state!.rootRevisionId)
          || selected.baseRevisionId !== (accepted.get(revision.recipeId)?.revisionId ?? state!.rootRevisionId)
            && selected.revisionId !== state!.rootRevisionId) {
          throw new EditorError(422, "La simulation archivée ne correspond pas à une sélection immuable.");
        }
        const result = validateSimulation({
          fixtures: this.fixtures, selected,
          base: accepted.has(revision.recipeId) ? completeDocument(accepted.get(revision.recipeId)!.document)
            : this.fixtures.documents.find((document) => document.id === revision.recipeId) ?? null,
          priorAccepted: [...accepted.values()], acceptedAt: revision.simulation.acceptedAt,
          simulationRevisionId: revision.revisionId
        });
        if (!isDeepStrictEqual(result.document, revision.document) || !isDeepStrictEqual(result.receipt, revision.simulation)) {
          throw new EditorError(422, "La simulation archivée ne passe plus les validateurs complets.");
        }
        accepted.set(revision.recipeId, revision);
      } else if (revision.simulation !== null) {
        throw new EditorError(422, "Une version privée se présente à tort comme simulation.");
      }
    }
    for (const state of states.values()) {
      if ([state.currentRevisionId, state.rootRevisionId, state.simulatedRevisionId]
        .some((pointer) => pointer !== null && revisions.get(pointer)?.revision.recipeId !== state.id)
        || revisions.get(state.currentRevisionId)?.revision.kind === "simulated-export"
        || (accepted.get(state.id)?.revisionId ?? null) !== state.simulatedRevisionId) {
        throw new EditorError(422, "Les pointeurs courant/original/simulé de la sauvegarde sont incohérents.");
      }
      const related = rows.filter((row) => row.revision.recipeId === state.id
        && row.revision.kind !== "simulated-export" && row.revision.kind !== "recovery-draft");
      if (related.at(-1)?.revision.revisionId !== state.currentRevisionId
        || [...state.allocations.ingredientGroups, ...state.allocations.instructionGroups, ...state.allocations.equipment]
          .some((value) => !Number.isSafeInteger(value))
        || [state.allocations.ingredientGroups, state.allocations.instructionGroups, state.allocations.equipment,
          ...Object.values(state.allocations.ingredientItems), ...Object.values(state.allocations.instructionSteps)]
          .some((registry) => new Set(registry).size !== registry.length)) {
        throw new EditorError(422, "La version courante ou les identités réservées de la sauvegarde sont incohérentes.");
      }
    }
    return backup;
  }
  importBackup(input: unknown) {
    const backup = this.verifyBackup(input);
    return this.transaction(() => {
      if (this.states().length !== 0
        || countSchema.parse(this.database.prepare("SELECT count(*) AS count FROM revisions").get()).count !== 0) {
        throw new EditorError(409, "L'import exige un autre magasin privé vide. Aucun brouillon existant n'a été écrasé.");
      }
      for (const state of backup.payload.recipes) {
        this.database.prepare("INSERT INTO recipes VALUES (?, ?)").run(state.id, publicationJson(state));
      }
      for (const row of backup.payload.revisions) {
        this.database.prepare("INSERT INTO revisions VALUES (?, ?, ?, ?, ?)").run(
          row.sequence, row.revision.revisionId, row.revision.recipeId, publicationJson(row.revision), row.sha256
        );
      }
      return { recipes: backup.payload.recipes.length, revisions: backup.payload.revisions.length, sha256: backup.sha256 };
    });
  }
  overview() {
    return {
      notice: simulationNotice,
      recipes: this.states().map((state) => {
        const revision = this.current(state.id);
        const document = revision.document;
        const hero = isImported(document) ? document.media.find((media) => media.id === document.recipe.heroMediaId) : undefined;
        return {
          id: state.id, locale: document.locale, title: document.title, description: document.description,
          categoryNames: revision.form.categoryIds.map((identity) => {
            const category = this.categories.find((item) => item.identity === identity);
            if (category === undefined) {
              throw new EditorError(500, "Une catégorie privée a perdu son identité approuvée.");
            }
            return category.name;
          }),
          hero: hero === undefined ? null : { path: hero.path, alt: hero.alt },
          currentRevisionId: revision.revisionId, draft: revision.kind === "draft",
          simulated: state.simulatedRevisionId !== null
        };
      }),
      categories: this.categories.map(({ identity, locale, name }) => ({ identity, locale, name }))
    };
  }
}
