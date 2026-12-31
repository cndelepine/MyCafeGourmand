import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readFileSync, realpathSync, writeFileSync
} from "node:fs";
import { request as httpRequest } from "node:http";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { z } from "zod";
import {
  backupSchema, overviewSchema, revisionResponseSchema, simulationNotice, type Revision
} from "../tools/recipe-editor/model";
import { preparePrivateDirectory } from "../tools/recipe-editor/private-path";

const repository = process.cwd();
const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
type Check = { name: string; status: "passed"; detail?: unknown };
const checks: Check[] = [];
const check = (name: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, name);
  checks.push({ name, status: "passed", ...(detail === undefined ? {} : { detail }) });
};

function privateArtifactDirectory(input: string) {
  const directory = path.resolve(input);
  if (!path.isAbsolute(input) || directory !== input || directory.startsWith(`${repository}${path.sep}`)
    || directory === repository || repository.startsWith(`${directory}${path.sep}`)) {
    throw new Error("An exact new private artifact directory outside the repository is required.");
  }
  preparePrivateDirectory(directory, repository);
  return directory;
}
function writeArtifact(directory: string, name: string, bytes: string | Uint8Array) {
  const filename = path.join(directory, name);
  const descriptor = openSync(filename, constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW | constants.O_WRONLY, 0o600);
  try {
    writeFileSync(descriptor, bytes);
    if ((fstatSync(descriptor).mode & 0o077) !== 0) {
      throw new Error("Proof artifact permissions are not private.");
    }
  } finally {
    closeSync(descriptor);
  }
  return { path: filename, sha256: digest(bytes), bytes: typeof bytes === "string" ? Buffer.byteLength(bytes) : bytes.byteLength };
}
type Running = { process: ChildProcess; origin: string; output: string; stopped: boolean };
async function launch(directory: string, empty = false): Promise<Running> {
  const process = spawn(globalThis.process.execPath, [
    "--import", "tsx", path.join(repository, "tools/recipe-editor/start.ts"),
    "--state-dir", directory, "--port", "0", ...(empty ? ["--empty"] : [])
  ], {
    cwd: repository, stdio: ["ignore", "pipe", "pipe"],
    env: { ...globalThis.process.env, TSX_TSCONFIG_PATH: path.join(repository, "tsconfig.json") }
  });
  const running: Running = { process, origin: "", output: "", stopped: false };
  process.stdout!.on("data", (chunk: Buffer) => { running.output += chunk.toString("utf8"); });
  process.stderr!.on("data", (chunk: Buffer) => { running.output += chunk.toString("utf8"); });
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Local fixture listener was not ready within 20 seconds.")), 20_000);
      process.once("error", reject);
      process.once("exit", (code) => {
        clearTimeout(timeout);
        if (running.origin === "") {
          reject(new Error(`Local fixture listener exited before readiness (${code}); startup log retained privately.`));
        }
      });
      process.stdout!.on("data", (chunk: Buffer) => {
        for (const line of chunk.toString("utf8").split("\n").filter(Boolean)) {
          let input: unknown;
          try {
            input = JSON.parse(line);
          } catch {
            continue;
          }
          const ready = z.object({
            kind: z.literal("local-fixture-editor-ready"), url: z.string().url(),
            pid: z.number(), publication: z.literal("simulation-only")
          }).safeParse(input);
          if (ready.success) {
            running.origin = ready.data.url;
            clearTimeout(timeout);
            resolve();
          }
        }
      });
    });
  } catch (error) {
    await stop(running);
    throw error;
  }
  const health = await fetch(`${running.origin}/api/health`);
  check("loopback listener is running and responsive", health.ok);
  const facts = z.object({ privateOnly: z.literal(true), realCatalogLoaded: z.literal(false), origin: z.string() }).parse(await health.json());
  check("public recipe/editorial/gallery catalogs are not loaded by the harness", facts.origin === running.origin);
  return running;
}
async function stop(running: Running) {
  if (!running.stopped) {
    running.stopped = true;
    if (running.process.exitCode !== null || running.process.signalCode !== null) {
      return;
    }
    const closed = new Promise<void>((resolve) => running.process.once("close", () => resolve()));
    running.process.kill("SIGTERM");
    await closed;
  }
}
async function api<T>(origin: string, pathname: string, schema: z.ZodType<T>, input?: unknown) {
  const response = await fetch(`${origin}${pathname}`, input === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json", "X-Local-Editor": "fixture-proof", Origin: origin },
    body: json(input)
  });
  if (!response.ok) {
    throw new Error(`Private proof API ${pathname} returned ${response.status}.`);
  }
  return schema.parse(await response.json());
}
async function view(origin: string, recipeId: string) {
  return api(origin, `/api/view?recipe=${encodeURIComponent(recipeId)}`, revisionResponseSchema);
}
async function settle(page: Page) {
  await page.getByRole("button", { name: "Enregistrer le brouillon", exact: true }).waitFor();
  await page.waitForFunction(() => {
    const button = [...document.querySelectorAll("button")].find((element) => element.textContent === "Enregistrer le brouillon");
    return button !== undefined && !button.disabled;
  });
}
async function openOriginal(page: Page, origin: string, locale: "en" | "fr" | "ru") {
  await page.goto(origin);
  await page.getByLabel("Langue du contenu (aucune traduction automatique)").selectOption(locale);
  const query = locale === "en" ? "Violet bowl" : locale === "fr" ? "Bol violet" : "Фиолетовая миска";
  await page.getByLabel("Rechercher une recette fictive").fill(query);
  await page.getByRole("button", { name: "Ouvrir la recette", exact: true }).click();
  await settle(page);
}
async function save(page: Page) {
  const response = page.waitForResponse((value) => value.url().endsWith("/api/save") && value.request().method() === "POST");
  await page.getByRole("button", { name: "Enregistrer le brouillon", exact: true }).click();
  const result = await response;
  assert.equal(result.status(), 201);
  await settle(page);
  return revisionResponseSchema.parse(await result.json());
}
async function preview(page: Page) {
  await page.getByRole("button", { name: "Aperçu", exact: true }).click();
  const frame = page.frameLocator('iframe[title="Aperçu privé de la recette"]');
  await frame.locator("article.recipe").waitFor();
  return frame;
}
async function simulate(page: Page, expectedStatus = 200) {
  await page.getByRole("button", { name: "Publier (simulation)", exact: true }).click();
  await page.getByRole("dialog").waitFor();
  check("simulation dialog explicitly says nothing is published", (await page.getByRole("dialog").innerText()).includes(simulationNotice));
  const response = page.waitForResponse((value) => value.url().endsWith("/api/simulate") && value.request().method() === "POST");
  await page.getByRole("button", { name: "Valider la simulation", exact: true }).click();
  const result = await response;
  assert.equal(result.status(), expectedStatus);
  await settle(page);
  return result;
}
async function restoreOriginal(page: Page) {
  await page.getByRole("button", { name: "Historique", exact: true }).click();
  const history = page.getByRole("region", { name: "Historique privé" });
  await history.waitFor();
  const originals = history.locator("li").filter({ hasText: "Original fictif immuable" });
  for (let pages = 0; await originals.count() === 0 && pages < 21; pages += 1) {
    const response = page.waitForResponse((value) => value.url().includes("/api/history?"));
    await history.getByRole("button", { name: "Versions précédentes", exact: true }).click();
    assert.equal((await response).status(), 200);
    await settle(page);
  }
  await originals.getByRole("button", { name: "Voir", exact: false }).click();
  await page.getByRole("article", { name: "Version historique en lecture seule" }).waitFor();
  const response = page.waitForResponse((value) => value.url().endsWith("/api/restore"));
  await page.getByRole("button", { name: "Restaurer cette version comme nouveau brouillon", exact: true }).click();
  assert.equal((await response).status(), 201);
  await settle(page);
}

async function localeTask(context: BrowserContext, origin: string, locale: "en" | "fr" | "ru", position: number, artifacts: string) {
  const page = await context.newPage();
  const id = `wordpress:wprm:${880001 + position}`;
  await openOriginal(page, origin, locale);
  const original = (await view(origin, id)).revision;
  check(`${locale}: explicit content language with French form labels`, await page.locator("html").getAttribute("lang") === "fr");
  check(`${locale}: old recipe found via localized search`, original.document.locale === locale);
  check(`${locale}: opening a recipe moves keyboard focus to its heading`,
    await page.getByRole("heading", { name: /Modifier la recette/u }).evaluate((element) => element === document.activeElement));
  const unchanged = await save(page);
  check(`${locale}: real browser no-op save preserves canonical full document bytes`,
    json(unchanged.revision.document) === json(original.document), { sha256: original.contentSha256 });
  await page.getByLabel("Titre", { exact: true }).focus();
  await page.keyboard.press("Tab");
  const focus = await page.evaluate(() => {
    const element = document.activeElement;
    if (!(element instanceof HTMLElement)) {
      return false;
    }
    return getComputedStyle(element).outlineStyle !== "none" && getComputedStyle(element).outlineWidth !== "0px";
  });
  check(`${locale}: Tab focus is visible`, focus);
  const amount = page.getByTestId("ingredient-0-0").getByLabel("Quantité", { exact: true });
  await amount.fill("3");
  await page.getByRole("button", { name: "Ajouter une étape", exact: true }).first().click();
  const stepText = locale === "en" ? "A new imaginary observation." : locale === "fr" ? "Une nouvelle observation imaginaire." : "Новое воображаемое наблюдение.";
  await page.getByTestId("step-0-2").getByLabel("Texte de l'étape", { exact: true }).fill(stepText);
  const changed = await save(page);
  check(`${locale}: changed amount and added step persisted`, changed.revision.form.ingredientGroups[0]!.items[0]!.amount === "3"
    && changed.revision.document.recipe.instructionGroups[0]!.steps.at(-1)!.text === stepText);
  check(`${locale}: hidden nutrition/advanced/editorial/SEO/media/taxonomy order retained`,
    json({
      nutrition: changed.revision.document.recipe.nutrition,
      advanced: changed.revision.document.recipe.servingsAdvanced,
      seo: changed.revision.document.seo,
      editorial: isImportedForReport(changed.revision) ? changed.revision.document.editorial : null,
      taxonomy: isImportedForReport(changed.revision) ? changed.revision.document.taxonomies : null,
      media: isImportedForReport(changed.revision) ? changed.revision.document.media : null
    }) === json({
      nutrition: original.document.recipe.nutrition, advanced: original.document.recipe.servingsAdvanced, seo: original.document.seo,
      editorial: isImportedForReport(original) ? original.document.editorial : null,
      taxonomy: isImportedForReport(original) ? original.document.taxonomies : null,
      media: isImportedForReport(original) ? original.document.media : null
    }));
  const frame = await preview(page);
  const scaleText: string[] = [];
  for (const factor of [1, 2, 3]) {
    await frame.getByRole("button", { name: `${factor}x`, exact: true }).click();
    scaleText.push(await frame.locator(".ingredient-group").first().locator("li").first().innerText());
  }
  const noun = locale === "en" ? "apples" : locale === "fr" ? "pommes" : "яблоки";
  check(`${locale}: real shared preview shows exact 1x/2x/3x amounts`, json(scaleText) === json([`3 ${noun}`, `6 ${noun}`, `9 ${noun}`]));
  check(`${locale}: instruction heading anchors keep original display identity`, await frame.locator("#instruction-group-9-0").count() === 1);
  check(`${locale}: fixture photos load without network media`, await frame.locator("img").evaluateAll((images) =>
    images.length === 2 && images.every((image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth === 160)));
  const metadata = await frame.locator("#preview-metadata").textContent();
  check(`${locale}: shared metadata includes original stable canonical`, metadata !== null && metadata.includes(original.document.slug));
  const structuredData = await frame.locator('script[type="application/ld+json"]').textContent();
  check(`${locale}: actual JSON-LD retains changed raw ingredient and hidden nutrition`,
    structuredData !== null && structuredData.includes(`3 ${noun}`) && (locale !== "fr" || structuredData.includes("123 calories")));
  const screenshot = await page.screenshot({ fullPage: false });
  writeArtifact(artifacts, `browser-${locale}.png`, screenshot);
  await page.getByRole("button", { name: "Fermer l’aperçu", exact: true }).click();
  await page.getByRole("button", { name: "Retour aux recettes", exact: true }).click();
  await page.getByLabel("Rechercher une recette fictive").fill(locale === "en" ? "Violet" : locale === "fr" ? "Bol violet" : "Фиолетовая");
  await page.getByRole("button", { name: "Ouvrir la recette", exact: true }).click();
  await settle(page);
  check(`${locale}: saved recipe reopens after returning to cards`, await page.getByTestId("ingredient-0-0").getByLabel("Quantité", { exact: true }).inputValue() === "3");
  await page.getByLabel("Titre", { exact: true }).fill(`${original.document.title} — changed only for local proof`);
  const retitled = await save(page);
  check(`${locale}: title editing never renames existing address`, retitled.revision.document.slug === original.document.slug);
  await simulate(page);
  check(`${locale}: simulated last-accepted snapshot is historical and never marks a website live`, (await view(origin, id)).state.simulatedRevisionId !== null);
  await restoreOriginal(page);
  const restored = (await view(origin, id)).revision;
  check(`${locale}: History/View/Restore creates a NEW draft with exact original hidden content`, restored.revisionId !== original.revisionId
    && json(restored.document) === json(original.document));
  await page.close();
  return { locale, status: "passed", scaleText, noOpSha256: original.contentSha256, restoredSha256: restored.contentSha256 };
}
function isImportedForReport(revision: Revision): revision is Revision & { document: import("../tools/recipe-editor/model").ImportedDraft } {
  return "media" in revision.document;
}

async function newRecipeTask(context: BrowserContext, origin: string, locale: "en" | "fr" | "ru") {
  const page = await context.newPage();
  await page.goto(origin);
  await page.getByLabel("Langue du contenu (aucune traduction automatique)").selectOption(locale);
  await page.getByRole("button", { name: "Nouvelle recette", exact: true }).click();
  const title = locale === "en" ? "New fictional lime" : locale === "fr" ? "Nouveau citron fictif" : "Новый вымышленный лимон";
  await page.getByLabel("Titre de la nouvelle recette").fill(title);
  const createdResponse = page.waitForResponse((response) => response.url().endsWith("/api/create"));
  await page.getByRole("button", { name: "Créer le brouillon privé", exact: true }).click();
  const created = revisionResponseSchema.parse(await (await createdResponse).json());
  await settle(page);
  check(`${locale}: new incomplete image-free recipe saves privately`, created.revision.document.source.system === "authored"
    && !("media" in created.revision.document) && created.blockers.length > 0);
  await page.getByTestId("ingredient-0-0").getByLabel("Quantité", { exact: true }).fill("2");
  await page.getByTestId("ingredient-0-0").getByLabel("Nom de l'ingrédient", { exact: true }).fill(locale === "ru" ? "лимон" : locale === "fr" ? "citron" : "lime");
  await page.getByTestId("ingredient-0-0").getByLabel("Nom au pluriel (facultatif)").fill(locale === "ru" ? "лимоны" : locale === "fr" ? "citrons" : "limes");
  await page.getByTestId("step-0-0").getByLabel("Texte de l'étape", { exact: true }).fill(locale === "ru" ? "Воображаемая подготовка." : locale === "fr" ? "Préparation imaginaire." : "Imaginary preparation.");
  await page.locator("#servings-mode").selectOption("structured");
  await page.getByLabel("Nombre de portions", { exact: true }).fill("2");
  await page.getByLabel("Mot pour les portions").fill(locale === "ru" ? "порции" : locale === "fr" ? "portions" : "servings");
  await page.locator("#times\\.prep\\.mode").selectOption("minutes");
  await page.locator("#times\\.prep").fill("5");
  await page.locator("#categories input[type=checkbox]").first().check();
  const saved = await save(page);
  check(`${locale}: complete new recipe passes ordinary form adapter`, saved.blockers.length === 0 && saved.revision.document.slug === created.revision.document.slug);
  const frame = await preview(page);
  check(`${locale}: actual new shared preview is image-free`, await frame.locator("img").count() === 0);
  await page.getByRole("button", { name: "Fermer l’aperçu", exact: true }).click();
  await simulate(page);
  const overview = await api(origin, "/api/overview", overviewSchema);
  check(`${locale}: new recipe simulation retained without activating public catalog`, overview.recipes.some((recipe) => recipe.id === saved.revision.recipeId && recipe.simulated));
  await page.close();
  return saved.revision.recipeId;
}

async function conflictAndErrors(context: BrowserContext, origin: string) {
  const id = "wordpress:wprm:880002";
  const one = await context.newPage();
  const two = await context.newPage();
  await openOriginal(one, origin, "fr");
  await openOriginal(two, origin, "fr");
  const before = (await view(origin, id)).revision;
  await one.getByLabel("Titre", { exact: true }).fill("Bol violet — fenêtre une");
  await save(one);
  await two.getByLabel("Titre", { exact: true }).fill("Bol violet — fenêtre deux à récupérer");
  const rejectedResponse = two.waitForResponse((response) => response.url().endsWith("/api/save"));
  await two.getByRole("button", { name: "Enregistrer le brouillon", exact: true }).click();
  check("two real tabs reject stale CAS with HTTP 409", (await rejectedResponse).status() === 409);
  await two.getByRole("alert", { name: "Conflit entre fenêtres" }).waitFor();
  check("stale-tab French recovery keeps unsaved text", await two.getByLabel("Titre", { exact: true }).inputValue() === "Bol violet — fenêtre deux à récupérer");
  const response = two.waitForResponse((value) => value.url().endsWith("/api/recover"));
  await two.getByRole("button", { name: "Conserver ma copie de récupération", exact: true }).click();
  const recovery = revisionResponseSchema.parse(await (await response).json());
  check("stale tab stores immutable recovery branch without replacing current draft", recovery.revision.kind === "recovery-draft"
    && (await view(origin, id)).revision.document.title === "Bol violet — fenêtre une");
  await two.getByRole("button", { name: "Charger la version récente", exact: true }).click();
  await settle(two);
  await two.getByRole("button", { name: "Historique", exact: true }).click();
  await two.getByRole("region", { name: "Historique privé" }).getByRole("button", { name: "Voir la version 1", exact: true }).click();
  check("recovery version can be viewed in real History UI",
    (await two.getByRole("article", { name: "Version historique en lecture seule" }).innerText()).includes("fenêtre deux"));
  await two.getByRole("button", { name: "Restaurer cette version comme nouveau brouillon", exact: true }).click();
  await settle(two);
  check("recovery restores as a new draft without losing tab-one history", (await view(origin, id)).revision.document.title.includes("fenêtre deux"));
  await one.close();

  await two.getByLabel("Titre", { exact: true }).fill("");
  await two.getByTestId("ingredient-0-0").getByLabel("Quantité", { exact: true }).fill("3–1");
  await two.locator("#times\\.prep").fill("unknown");
  const invalid = await save(two);
  check("real incomplete drafts save but field-level errors are accessible", invalid.blockers.length > 0
    && await two.locator('[aria-invalid="true"]').count() >= 2
    && await two.getByTestId("ingredient-0-0").getByLabel("Quantité", { exact: true }).inputValue() === "3–1");
  await simulate(two, 422);
  check("incomplete simulation fails while draft remains", (await view(origin, id)).revision.revisionId === invalid.revision.revisionId);
  await two.getByLabel("Titre", { exact: true }).fill(before.document.title);
  await two.getByTestId("ingredient-0-0").getByLabel("Quantité", { exact: true }).fill("2");
  await two.locator("#times\\.prep").fill("15");
  const repaired = await save(two);
  check("invalid quantities/duration recover without stale parsed numbers", repaired.blockers.length === 0);
  await two.getByTestId("ingredient-0-0").getByLabel("Mode de l’ingrédient").selectOption("text");
  await two.getByTestId("ingredient-0-0").getByLabel("Texte de l'ingrédient", { exact: true }).fill("quelques fruits imaginaires, sans quantité devinée");
  await two.locator("#times\\.prep\\.mode").selectOption("text");
  await two.getByLabel("Durée en mots", { exact: true }).first().fill("jusqu'à la cloche imaginaire");
  const rawOnly = await save(two);
  check("real text-first form shows explicit non-scalable interpretation notice",
    rawOnly.revision.notices.some((notice) => notice.includes("n'est pas multipliable"))
    && rawOnly.revision.document.recipe.ingredientGroups[0]!.items[0]!.quantity === null
    && rawOnly.revision.document.recipe.times.prep?.minutes === null);
  const rawFrame = await preview(two);
  for (const factor of [1, 2, 3]) {
    await rawFrame.getByRole("button", { name: `${factor}x`, exact: true }).click();
    check(`real raw-only ingredient stays verbatim at ${factor}x`, await rawFrame.locator(".ingredient-group").first().locator("li").first().innerText()
      === "quelques fruits imaginaires, sans quantité devinée");
  }
  await two.getByRole("button", { name: "Fermer l’aperçu", exact: true }).click();
  await restoreOriginal(two);
  await two.getByTestId("step-0-0").getByRole("button", { name: "Retirer l’étape", exact: true }).click();
  const removed = await save(two);
  check("photo step can be removed from private draft but media gate is visible", removed.blockers.some((issue) => issue.code === "media"));
  await simulate(two, 422);
  await restoreOriginal(two);
  // The original raw tuple is intentionally noncanonical. A later acceptance
  // compares against the already edited base, so make an explicit numeric edit.
  await two.getByTestId("ingredient-0-0").getByLabel("Quantité", { exact: true }).fill("3");
  await save(two);
  await simulate(two);
  check("photo gate recovery restores exact local references then simulates", (await view(origin, id)).state.simulatedRevisionId !== null);
  await two.close();
}

async function securityProbes(origin: string) {
  const hostStatus = await new Promise<number>((resolve, reject) => {
    const request = httpRequest(`${origin}/api/overview`, { headers: { Host: "example.invalid" } }, (response) => {
      response.resume(); resolve(response.statusCode ?? 0);
    });
    request.on("error", reject); request.end();
  });
  check("non-loopback Host rejected", hostStatus === 403);
  const blockedHeaders: Record<string, string>[] = [
    { Origin: "https://example.invalid", "Content-Type": "application/json", "X-Local-Editor": "fixture-proof" },
    { Origin: origin, "Content-Type": "application/json", "X-Local-Editor": "fixture-proof", "Sec-Fetch-Site": "cross-site" },
    { Origin: origin, "Content-Type": "application/json" }
  ];
  for (const headers of blockedHeaders) {
    const response = await fetch(`${origin}/api/create`, { method: "POST", headers, body: json({ locale: "fr", title: "Blocked unsafe request" }) });
    check("untrusted Origin/cross-site/missing local header writes rejected", response.status === 403);
  }
  check("unknown path cannot browse Git/public/private files", (await fetch(`${origin}/.git/config`)).status === 404
    && (await fetch(`${origin}/store.sqlite`)).status === 404
    && (await fetch(`${origin}/content/recipes/fr/test.json`)).status === 404);
  const response = await fetch(`${origin}/api/create`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Local-Editor": "fixture-proof" },
    body: '{"locale":"fr","locale":"en","title":"Duplicate key"}'
  });
  check("strict JSON boundary rejects duplicate keys", response.status === 400);
}

async function pendingAndRecoveryRegressions(context: BrowserContext, origin: string) {
  const page = await context.newPage();
  await openOriginal(page, origin, "fr");
  for (const operation of ["save", "preview"] as const) {
    const title = `Bol violet — réponse différée ${operation}`;
    await page.getByLabel("Titre", { exact: true }).fill(title);
    let release: () => void = () => {};
    let reached: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const held = new Promise<void>((resolve) => { reached = resolve; });
    await page.route("**/api/save", async (route) => {
      const response = await route.fetch();
      reached();
      await gate;
      await route.fulfill({ response });
    });
    try {
      const response = page.waitForResponse((value) => value.url().endsWith("/api/save"));
      await page.getByRole("button", { name: operation === "save" ? "Enregistrer le brouillon" : "Aperçu", exact: true }).click();
      await held;
      check(`review R1: delayed ${operation} locks ALL form and selection controls`,
        await page.locator(".editor-main").evaluate((main) =>
          [...main.querySelectorAll("input,textarea,select,button")].every((control) => control.matches(":disabled"))));
      await page.getByLabel("Titre", { exact: true }).pressSequentially(" — tentative tardive");
      check(`review R1: further typing during delayed ${operation} is prevented, not discarded`,
        await page.getByLabel("Titre", { exact: true }).inputValue() === title);
      release();
      assert.equal((await response).status(), 201);
      await settle(page);
      check(`review R1: ${operation} response preserves exact submitted text`, await page.getByLabel("Titre", { exact: true }).inputValue() === title);
    } finally {
      release();
      await page.unroute("**/api/save");
    }
    if (operation === "preview") {
      await page.frameLocator('iframe[title="Aperçu privé de la recette"]').locator("article.recipe").waitFor();
      await page.getByRole("button", { name: "Fermer l’aperçu", exact: true }).click();
    }
    await page.getByLabel("Titre", { exact: true }).fill(`${title} — après réponse`);
    const later = await save(page);
    check(`review R1: editing after ${operation} unlock persists`, later.revision.document.title.endsWith("après réponse"));
  }
  const stale = await context.newPage();
  await openOriginal(stale, origin, "fr");
  await page.getByLabel("Titre", { exact: true }).fill("Bol violet — fenêtre récente A");
  await save(page);
  await stale.getByLabel("Titre", { exact: true }).fill("Bol violet — copie B");
  const conflict = stale.waitForResponse((value) => value.url().endsWith("/api/save"));
  await stale.getByRole("button", { name: "Enregistrer le brouillon", exact: true }).click();
  assert.equal((await conflict).status(), 409);
  await stale.getByRole("alert", { name: "Conflit entre fenêtres" }).waitFor();
  const recovery = async () => {
    const response = stale.waitForResponse((value) => value.url().endsWith("/api/recover"));
    await stale.getByRole("button", { name: "Conserver ma copie de récupération", exact: true }).click();
    const revision = revisionResponseSchema.parse(await (await response).json()).revision;
    await settle(stale);
    check("review R2: recovery permission binds exactly the copied form", await stale.getByRole("button", { name: "Conserver ma copie de récupération", exact: true }).isDisabled());
    return revision;
  };
  const copyB = await recovery();
  await stale.getByLabel("Titre", { exact: true }).fill("Bol violet — copie C");
  check("review R2: editing after copy B invalidates saved-recovery status", await stale.getByRole("button", { name: "Conserver ma copie de récupération", exact: true }).isEnabled());
  const dialog = stale.waitForEvent("dialog");
  const load = stale.getByRole("button", { name: "Charger la version récente", exact: true }).click();
  const warning = await dialog;
  check("review R2: load recent warns before losing new text C", warning.message().includes("n'est pas enregistrée"));
  await warning.dismiss();
  await load;
  check("review R2: dismissing navigation warning retains C", await stale.getByLabel("Titre", { exact: true }).inputValue() === "Bol violet — copie C");
  const copyC = await recovery();
  check("review R2: B and C are separate immutable recovery revisions", copyB.revisionId !== copyC.revisionId
      && copyB.document.title.endsWith("copie B") && copyC.document.title.endsWith("copie C"));
  await stale.getByTestId("ingredient-0-0").getByLabel("Quantité", { exact: true }).fill("4");
  check("review R2: amount change invalidates recovery snapshot", await stale.getByRole("button", { name: "Conserver ma copie de récupération", exact: true }).isEnabled());
  await recovery();
  await stale.locator("#times\\.prep").fill("0");
  check("review R2: time change invalidates recovery snapshot", await stale.getByRole("button", { name: "Conserver ma copie de récupération", exact: true }).isEnabled());
  await recovery();
  await stale.getByRole("button", { name: "Ajouter une étape", exact: true }).first().click();
  await stale.getByTestId("step-0-2").getByLabel("Texte de l'étape", { exact: true }).fill("Étape C de récupération.");
  check("review R2: group/step mutation invalidates recovery snapshot", await stale.getByRole("button", { name: "Conserver ma copie de récupération", exact: true }).isEnabled());
  let release: () => void = () => {};
  let reached: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const held = new Promise<void>((resolve) => { reached = resolve; });
  await stale.route("**/api/recover", async (route) => {
    const response = await route.fetch();
    reached();
    await gate;
    await route.fulfill({ response });
  });
  try {
    const done = recovery();
    await held;
    check("review R2: delayed recovery cannot race a further form or locale mutation",
      await stale.getByLabel("Titre", { exact: true }).isDisabled()
        && await stale.getByLabel("Langue du contenu (aucune traduction automatique)").isDisabled());
    await stale.getByLabel("Titre", { exact: true }).pressSequentially(" tentative");
    release();
    const latest = await done;
    check("review R2: delayed copy records exact C plus amount/time/step without later edits",
      latest.document.title.endsWith("copie C") && latest.form.ingredientGroups[0]!.items[0]!.amount === "4"
        && latest.document.recipe.times.prep?.minutes === 0 && latest.form.instructionGroups[0]!.steps.at(-1)!.text === "Étape C de récupération.");
  } finally {
    release();
    await stale.unroute("**/api/recover");
  }
  await stale.getByRole("button", { name: "Charger la version récente", exact: true }).click();
  await settle(stale);
  await restoreOriginal(stale);
  await stale.close();
  await page.close();
}
const transitionWords = {
  ingredient: "Quelques fruits imaginaires, formulation à retrouver.",
  duration: "Jusqu'à la cloche imaginaire, formulation à retrouver.",
  servings: "Une tablée imaginaire, formulation à retrouver."
};
function hiddenDigest(revision: Revision) {
  return digest(json({
    identity: {
      id: revision.document.id, locale: revision.document.locale, origin: revision.document.origin,
      slug: revision.document.slug, redirectFrom: revision.document.redirectFrom,
      translationGroupId: revision.document.translationGroupId,
      source: revision.document.source, publishedAt: revision.document.publishedAt, modifiedAt: revision.document.modifiedAt
    },
    seo: revision.document.seo,
    nutrition: revision.document.recipe.nutrition,
    nutritionPresent: Object.hasOwn(revision.document.recipe, "nutrition"),
    advanced: revision.document.recipe.servingsAdvanced,
    advancedPresent: Object.hasOwn(revision.document.recipe, "servingsAdvanced"),
    enabled: revision.document.recipe.servingsAdvancedEnabled,
    ...(isImportedForReport(revision) ? {
      editorial: revision.document.editorial, taxonomies: revision.document.taxonomies, media: revision.document.media
    } : {})
  }));
}
async function checkTransitionForm(page: Page) {
  check("review B: reopened invalid numeric inputs remain active and unchanged",
    await page.getByTestId("ingredient-0-0").getByLabel("Quantité", { exact: true }).inputValue() === "3–1"
    && await page.locator("#times\\.prep").inputValue() === "unknown"
    && await page.getByLabel("Nombre de portions", { exact: true }).inputValue() === "3–1");
  for (const wording of Object.values(transitionWords)) {
    check("review B: retained unsaved wording is visible and recoverable", await page.getByText(wording, { exact: true }).count() > 0);
  }
}
async function unsavedModeTransitionTask(context: BrowserContext, origin: string) {
  const page = await context.newPage();
  await openOriginal(page, origin, "fr");
  const before = (await view(origin, "wordpress:wprm:880002")).revision;
  const ingredient = page.getByTestId("ingredient-0-0");
  await ingredient.getByLabel("Mode de l’ingrédient").selectOption("text");
  await ingredient.getByLabel("Texte de l'ingrédient", { exact: true }).fill(transitionWords.ingredient);
  await ingredient.getByLabel("Mode de l’ingrédient").selectOption("structured");
  await ingredient.getByLabel("Quantité", { exact: true }).fill("3–1");
  await page.locator("#times\\.prep\\.mode").selectOption("text");
  await page.locator("#times\\.prep").fill(transitionWords.duration);
  await page.locator("#times\\.prep\\.mode").selectOption("minutes");
  await page.locator("#times\\.prep").fill("unknown");
  await page.locator("#servings-mode").selectOption("text");
  await page.getByLabel("Portions en mots", { exact: true }).fill(transitionWords.servings);
  await page.locator("#servings-mode").selectOption("structured");
  await page.getByLabel("Nombre de portions", { exact: true }).fill("3–1");
  const saved = await save(page);
  check("review B: all three UNSAVED text-to-numeric transitions save as a private incomplete draft",
    saved.revision.inputIssues.length === 3 && saved.revision.form.ingredientGroups[0]!.items[0]!.retainedText?.raw === transitionWords.ingredient
    && saved.revision.form.times.prep.retainedText?.raw === transitionWords.duration
    && saved.revision.form.servings.retainedText?.raw === transitionWords.servings);
  check("review B: transitions preserve exact hidden content and locked public facts", hiddenDigest(saved.revision) === hiddenDigest(before));
  check("review B: retained wording is PRIVATE form state, never public document metadata",
    !json(saved.revision.document).includes("retainedText")
    && saved.revision.document.recipe.ingredientGroups[0]!.items[0]!.quantity === null
    && saved.revision.document.recipe.times.prep?.minutes === null
    && saved.revision.document.recipe.servings?.value === undefined);
  await page.getByRole("button", { name: "Historique", exact: true }).click();
  await page.getByRole("region", { name: "Historique privé" }).getByRole("button", { name: "Voir la version 1", exact: true }).click();
  const historical = page.getByRole("article", { name: "Version historique en lecture seule" });
  await historical.waitFor();
  check("review B: immutable history View retains all pre-transition wordings",
    Object.values(transitionWords).every((wording) => saved.revision.form.ingredientGroups[0]!.items[0]!.retainedText?.raw === wording
      || saved.revision.form.times.prep.retainedText?.raw === wording || saved.revision.form.servings.retainedText?.raw === wording)
    && (await historical.innerText()).includes(transitionWords.ingredient)
    && (await historical.innerText()).includes(transitionWords.duration)
    && (await historical.innerText()).includes(transitionWords.servings));
  await page.reload();
  await page.getByLabel("Rechercher une recette fictive").fill("Bol violet");
  await page.getByRole("button", { name: "Ouvrir la recette", exact: true }).click();
  await settle(page);
  await checkTransitionForm(page);
  await page.close();
  return { recipeId: saved.revision.recipeId, hiddenSha256: hiddenDigest(saved.revision), revisionId: saved.revision.revisionId };
}
async function repairModeTransitions(page: Page, origin: string, hiddenSha256: string) {
  await checkTransitionForm(page);
  await page.getByTestId("ingredient-0-0").getByLabel("Quantité", { exact: true }).fill("3");
  await page.locator("#times\\.prep").fill("0");
  await page.getByLabel("Nombre de portions", { exact: true }).fill("4");
  const repaired = await save(page);
  check("review B: after restart/import, numeric repair is complete without losing recovery wording",
    repaired.blockers.length === 0 && repaired.revision.inputIssues.length === 0
    && repaired.revision.form.ingredientGroups[0]!.items[0]!.retainedText?.raw === transitionWords.ingredient
    && repaired.revision.form.times.prep.retainedText?.raw === transitionWords.duration
    && repaired.revision.form.servings.retainedText?.raw === transitionWords.servings);
  check("review B: repairing transitions does not change protected facts or hidden fields", hiddenDigest(repaired.revision) === hiddenSha256);
  const frame = await preview(page);
  await frame.getByRole("button", { name: "3x", exact: true }).click();
  check("review B: repaired amount uses actual shared scaling", await frame.locator(".ingredient-group").first().locator("li").first().innerText() === "9 pommes");
  await page.getByRole("button", { name: "Fermer l’aperçu", exact: true }).click();
  const ingredient = page.getByTestId("ingredient-0-0");
  await ingredient.getByLabel("Mode de l’ingrédient").selectOption("text");
  await page.locator("#times\\.prep\\.mode").selectOption("text");
  await page.locator("#servings-mode").selectOption("text");
  check("review B: switching BACK to text restores every unsaved pre-transition phrase",
    await ingredient.getByLabel("Texte de l'ingrédient", { exact: true }).inputValue() === transitionWords.ingredient
    && await page.locator("#times\\.prep").inputValue() === transitionWords.duration
    && await page.getByLabel("Portions en mots", { exact: true }).inputValue() === transitionWords.servings);
  await ingredient.getByLabel("Mode de l’ingrédient").selectOption("structured");
  await page.locator("#times\\.prep\\.mode").selectOption("minutes");
  await page.locator("#servings-mode").selectOption("structured");
  const resaved = await save(page);
  check("review B: repeated unsaved mode transitions remain valid and lossless", resaved.blockers.length === 0
    && hiddenDigest(resaved.revision) === hiddenSha256 && (await view(origin, repaired.revision.recipeId)).revision.revisionId === resaved.revision.revisionId);
}

async function metadataOnlyCycles(browser: Browser) {
  const parent = realpathSync(mkdtempSync(path.join(os.tmpdir(), "m2-metadata-cycle-")));
  const directory = preparePrivateDirectory(path.join(parent, "source"), repository);
  const importedDirectory = preparePrivateDirectory(path.join(parent, "imported"), repository);
  const services: Running[] = [];
  const contexts: BrowserContext[] = [];
  const id = "wordpress:wprm:880002";
  try {
    const service = await launch(directory);
    services.push(service);
    const context = await browser.newContext({ serviceWorkers: "block" });
    contexts.push(context);
    const page = await context.newPage();
    await openOriginal(page, service.origin, "fr");
    const original = (await view(service.origin, id)).revision;
    check("review C: browser starts with exact rich ORIGINAL noncanonical prep wording",
      original.document.recipe.times.prep?.raw === "15 original imaginary minutes");
    const cycle = async (differentPhrase: boolean) => {
      const item = page.getByTestId("ingredient-0-0");
      await item.getByLabel("Mode de l’ingrédient").selectOption("text");
      if (differentPhrase) {
        await item.getByLabel("Texte de l'ingrédient", { exact: true }).fill("Phrase privée sans changement de quantité.");
      }
      await item.getByLabel("Mode de l’ingrédient").selectOption("structured");
      await page.locator("#servings-mode").selectOption("text");
      if (differentPhrase) { await page.getByLabel("Portions en mots", { exact: true }).fill("Tablée privée sans changement de portions."); }
      await page.locator("#servings-mode").selectOption("structured");
      for (const field of ["prep", "cook", "rest", "total", "custom"] as const) {
        await page.locator(`#times\\.${field}\\.mode`).selectOption("text");
        if (differentPhrase) { await page.locator(`#times\\.${field}`).fill(`Phrase privée ${field}, durée inchangée.`); }
        await page.locator(`#times\\.${field}\\.mode`).selectOption("minutes");
      }
    };
    await cycle(false);
    const saved = await save(page);
    check("review C: untouched numeric/text/numeric Save preserves EXACT full original document bytes/digest",
      json(saved.revision.document) === json(original.document) && saved.revision.contentSha256 === original.contentSha256);
    await cycle(true);
    const response = page.waitForResponse((value) => value.url().endsWith("/api/save"));
    const frame = await preview(page);
    const previewSaved = revisionResponseSchema.parse(await (await response).json());
    check("review C: changed private wording plus unchanged numbers Preview auto-save keeps EXACT full document",
      json(previewSaved.revision.document) === json(original.document) && previewSaved.revision.contentSha256 === original.contentSha256);
    check("review C: private phrase remains recoverable while original preview wording is untouched",
      previewSaved.revision.form.ingredientGroups[0]!.items[0]!.retainedText?.raw === "Phrase privée sans changement de quantité."
      && (await frame.locator(".details").innerText()).includes("15 original imaginary minutes"));
    const backup = await api(service.origin, "/api/backup", backupSchema);
    await context.close();
    await stop(service);
    const restarted = await launch(directory);
    services.push(restarted);
    const again = await view(restarted.origin, id);
    check("review C: metadata-only original no-op persists through process restart",
      again.revision.contentSha256 === original.contentSha256 && json(again.revision.form) === json(previewSaved.revision.form));
    const imported = await launch(importedDirectory, true);
    services.push(imported);
    await api(imported.origin, "/api/import", z.object({ recipes: z.number(), revisions: z.number(), sha256: z.string() }), backup);
    check("review C: private backup/import preserves exact original bytes AND recovery phrases",
      json(await api(imported.origin, "/api/backup", backupSchema)) === json(backup));
    const restoredContext = await browser.newContext({ serviceWorkers: "block" });
    contexts.push(restoredContext);
    const restoredPage = await restoredContext.newPage();
    await openOriginal(restoredPage, imported.origin, "fr");
    const recoveredItem = restoredPage.getByTestId("ingredient-0-0");
    await recoveredItem.getByLabel("Mode de l’ingrédient").selectOption("text");
    check("review C: import/reopen return to Text retrieves different private ingredient phrase",
      await recoveredItem.getByLabel("Texte de l'ingrédient", { exact: true }).inputValue() === "Phrase privée sans changement de quantité.");
    await recoveredItem.getByLabel("Mode de l’ingrédient").selectOption("structured");
    await restoredPage.getByRole("button", { name: "Historique", exact: true }).click();
    await restoredPage.getByRole("region", { name: "Historique privé" }).getByRole("button", { name: "Voir la version 1", exact: true }).click();
    check("review C: immutable history shows retained phrase, without changing recipe digest",
      (await restoredPage.getByRole("article", { name: "Version historique en lecture seule" }).innerText()).includes("Phrase privée sans changement de quantité.")
      && (await view(imported.origin, id)).revision.contentSha256 === original.contentSha256);
    await restoredPage.getByRole("button", { name: "Fermer l’historique", exact: true }).click();
    await restoredPage.getByTestId("ingredient-0-0").getByLabel("Quantité", { exact: true }).fill("3");
    const changed = await save(restoredPage);
    check("review C: real numeric edit still persists after metadata-only cycles", changed.revision.document.recipe.ingredientGroups[0]!.items[0]!.quantity?.value === 3);
    const changedFrame = await preview(restoredPage);
    await changedFrame.getByRole("button", { name: "3x", exact: true }).click();
    check("review C: genuine numeric edit still uses shared scaling", await changedFrame.locator(".ingredient-group").first().locator("li").first().innerText() === "9 pommes");
    return { status: "passed", originalDocumentSha256: original.contentSha256, source: directory, imported: importedDirectory };
  } finally {
    for (const context of contexts) { await context.close(); }
    for (const service of services) { await stop(service); }
  }
}

async function responsive(context: BrowserContext, origin: string, artifacts: string) {
  const page = await context.newPage();
  for (const [locale, width] of [["en", 390], ["fr", 390], ["ru", 390], ["fr", 1200]] as const) {
    await page.setViewportSize({ width, height: 850 });
    await openOriginal(page, origin, locale);
    await page.waitForFunction(() => [...document.styleSheets].some((sheet) => sheet.href?.endsWith("/style.css")));
    const layout = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      labels: [...document.querySelectorAll("input:not([type=checkbox]),select,textarea")]
        .every((element) => element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement
          ? element.labels !== null && element.labels.length > 0 : false),
      shortButtons: [...document.querySelectorAll("button")].filter((button) => button.getClientRects().length > 0
        && button.getBoundingClientRect().height < 44)
        .map((button) => ({ label: button.textContent, height: button.getBoundingClientRect().height })),
      focusable: [...document.querySelectorAll("button")].filter((button) => button.getClientRects().length > 0)
        .every((button) => button.getBoundingClientRect().height >= 44)
    }));
    check(`${locale}: responsive ${width}px form has no horizontal overflow and labelled controls (${json(layout).trim()})`,
      !layout.overflow && layout.labels && layout.focusable);
    const palette = await page.evaluate(() => {
      const ink = document.querySelector(".editor-main");
      const background = getComputedStyle(document.body).backgroundColor;
      const button = document.querySelector(".editor-toolbar button[type=submit]");
      if (ink === null || button === null) { return null; }
      const label = getComputedStyle(ink); const control = getComputedStyle(button);
      return { label: label.color, background, control: control.color, controlBackground: control.backgroundColor };
    });
    assert.notEqual(palette, null);
    const luminance = (value: string) => {
      const rgb = (value.match(/\d+(?:\.\d+)?/gu)?.slice(0, 3).map(Number) ?? [])
        .map((component) => component / 255).map((component) =>
          component <= .04045 ? component / 12.92 : ((component + .055) / 1.055) ** 2.4);
      return .2126 * rgb[0]! + .7152 * rgb[1]! + .0722 * rgb[2]!;
    };
    const ratio = (foreground: string, backdrop: string) => {
      const first = luminance(foreground); const second = luminance(backdrop);
      return (Math.max(first, second) + .05) / (Math.min(first, second) + .05);
    };
    const contrast = Math.min(ratio(palette!.label, palette!.background), ratio(palette!.control, palette!.controlBackground));
    check(`${locale}: rendered body and primary control contrast is at least 4.5:1`, contrast >= 4.5, { ratio: contrast });
    if (locale === "fr" && width === 390) {
      writeArtifact(artifacts, "browser-fr-mobile.png", await page.screenshot({ fullPage: false }));
    }
  }
  await page.close();
}

async function main() {
  process.umask(0o077);
  if (process.versions.node !== "24.20.0") {
    throw new Error("Use pinned Node 24.20.0 for the private browser proof.");
  }
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--artifacts" || args[1] === undefined) {
    throw new Error("Usage: npm run editor:prove -- --artifacts <new-absolute-private-report-directory>");
  }
  const artifacts = privateArtifactDirectory(args[1]);
  const stateParent = realpathSync(mkdtempSync(path.join(os.tmpdir(), "m2-private-browser-proof-")));
  const directory = preparePrivateDirectory(path.join(stateParent, "source"), repository);
  const importedDirectory = preparePrivateDirectory(path.join(stateParent, "restored"), repository);
  const running: Running[] = [];
  let browser: Browser | undefined;
  const canary = `private-${randomUUID()}-${randomUUID()}`;
  const privateMarker = digest(canary);
  const browserErrors: string[] = [];
  const networkOrigins = new Set<string>();
  try {
    const source = await launch(directory);
    running.push(source);
    browser = await chromium.launch({
      executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      headless: true, args: ["--disable-background-networking", "--disable-component-update", "--disable-sync"]
    });
    const metadataCycles = await metadataOnlyCycles(browser);
    const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, serviceWorkers: "block" });
    await context.route("**/*", async (route) => {
      const origin = new URL(route.request().url()).origin;
      networkOrigins.add(origin);
      if (origin !== source.origin) {
        await route.abort("blockedbyclient");
        return;
      }
      await route.continue();
    });
    context.on("page", (page) => page.on("pageerror", (error) => browserErrors.push(error.message)));
    const localeResults = [];
    for (const [position, locale] of (["en", "fr", "ru"] as const).entries()) {
      localeResults.push(await localeTask(context, source.origin, locale, position, artifacts));
    }
    const newRecipes: string[] = [];
    for (const locale of ["en", "fr", "ru"] as const) {
      newRecipes.push(await newRecipeTask(context, source.origin, locale));
    }
    await conflictAndErrors(context, source.origin);
    await pendingAndRecoveryRegressions(context, source.origin);
    const transition = await unsavedModeTransitionTask(context, source.origin);
    await securityProbes(source.origin);
    await responsive(context, source.origin, artifacts);
    const page = await context.newPage();
    await openOriginal(page, source.origin, "fr");
    await page.getByLabel("Notes de la recette (facultatives)").fill(canary);
    const canaryRevision = await save(page);
    check("runtime-only private canary saved through real browser", canaryRevision.revision.document.recipe.notes === canary);
    await page.reload();
    await page.getByLabel("Rechercher une recette fictive").fill("Bol violet");
    await page.getByRole("button", { name: "Ouvrir la recette", exact: true }).click();
    await settle(page);
    check("runtime-only canary reopens after browser reload", await page.getByLabel("Notes de la recette (facultatives)").inputValue() === canary);
    const backup = await api(source.origin, "/api/backup", backupSchema);
    check("runtime-only canary is retained in portable private backup", json(backup).includes(canary));
    const backupArtifact = writeArtifact(artifacts, "private-backup.json", json(backup));
    await page.getByText("Sauvegarde privée de l’essai", { exact: true }).click();
    const downloadEvent = page.waitForEvent("download");
    await page.getByRole("button", { name: "Exporter la sauvegarde privée", exact: true }).click();
    const download = await downloadEvent;
    const browserBackup = path.join(artifacts, "browser-private-backup.json");
    await download.saveAs(browserBackup);
    check("real browser Export downloads an exact owner-only private archive",
      readFileSync(browserBackup, "utf8") === json(backup) && (lstatSync(browserBackup).mode & 0o077) === 0);
    await page.getByRole("button", { name: "Historique", exact: true }).click();
    await page.getByRole("region", { name: "Historique privé" }).getByRole("button", { name: "Voir la version 1", exact: true }).click();
    check("runtime-only canary can be viewed through real history", (await page.getByRole("article", { name: "Version historique en lecture seule" }).innerText()).includes(canary));
    await context.close();
    await stop(source);
    check("temporary source server stops before restart", source.stopped);

    const restarted = await launch(directory);
    running.push(restarted);
    const restartView = await view(restarted.origin, canaryRevision.revision.recipeId);
    check("successful private save persists after process restart", restartView.revision.contentSha256 === canaryRevision.revision.contentSha256);
    check("review B: process restart retains exact transition form and invalid-input provenance",
      json(restartView.revision.form) === json(canaryRevision.revision.form));
    const restartContext = await browser.newContext({ viewport: { width: 1200, height: 900 }, serviceWorkers: "block" });
    const restartPage = await restartContext.newPage();
    await openOriginal(restartPage, restarted.origin, "fr");
    await checkTransitionForm(restartPage);
    await restartContext.close();
    const imported = await launch(importedDirectory, true);
    running.push(imported);
    const importedContext = await browser.newContext({ viewport: { width: 1200, height: 900 }, serviceWorkers: "block" });
    const importedPage = await importedContext.newPage();
    await importedPage.goto(imported.origin);
    await importedPage.getByText("Sauvegarde privée de l’essai", { exact: true }).click();
    const importedResponse = importedPage.waitForResponse((response) => response.url().endsWith("/api/import"));
    await importedPage.getByLabel("Importer la sauvegarde privée", { exact: true }).setInputFiles(browserBackup);
    const importedResult = z.object({ recipes: z.number(), revisions: z.number(), sha256: z.string() })
      .parse(await (await importedResponse).json());
    check("real browser Import recovers backup into separately empty private store", importedResult.sha256 === backup.sha256);
    await importedContext.close();
    const exportedAgain = await api(imported.origin, "/api/backup", backupSchema);
    check("portable archive preserves exact revision/order/parent/Git/hidden digests", json(exportedAgain) === json(backup));
    const restoredRevision = await view(imported.origin, canaryRevision.revision.recipeId);
    check("imported canary current content is exact", restoredRevision.revision.contentSha256 === canaryRevision.revision.contentSha256);
    const stale = await fetch(`${imported.origin}/api/save`, {
      method: "POST", headers: { Origin: imported.origin, "Content-Type": "application/json", "X-Local-Editor": "fixture-proof" },
      body: json({ recipeId: canaryRevision.revision.recipeId, expected: { revisionId: backup.payload.recipes.find((state) => state.id === canaryRevision.revision.recipeId)!.rootRevisionId,
        contentSha256: backup.payload.revisions.find((row) => row.revision.recipeId === canaryRevision.revision.recipeId)!.revision.contentSha256 }, form: canaryRevision.revision.form })
    });
    check("stale CAS still fails after portable import", stale.status === 409);
    const restoredContext = await browser.newContext({ viewport: { width: 1200, height: 900 }, serviceWorkers: "block" });
    await restoredContext.route("**/*", async (route) => {
      const origin = new URL(route.request().url()).origin;
      if (origin !== imported.origin) { await route.abort("blockedbyclient"); } else { await route.continue(); }
    });
    const restoredPage = await restoredContext.newPage();
    await openOriginal(restoredPage, imported.origin, "fr");
    check("imported history/current canary is usable in real browser", await restoredPage.getByLabel("Notes de la recette (facultatives)").inputValue() === canary);
    await repairModeTransitions(restoredPage, imported.origin, transition.hiddenSha256);
    await restoreOriginal(restoredPage);
    check("restore after import creates a new draft without deleting private canary history", (await view(imported.origin, canaryRevision.revision.recipeId)).revision.revisionId !== canaryRevision.revision.revisionId
      && json(await api(imported.origin, "/api/backup", backupSchema)).includes(canary));
    await restoredContext.close();
    await browser.close();
    browser = undefined;
    for (const service of running) {
      if (service.output.includes(canary)) {
        throw new Error("Private canary leaked into a public console log.");
      }
      await stop(service);
    }
    check("all temporary check listeners and browser are stopped", running.every((service) => service.stopped));
    check("real browser code produced zero uncaught errors", browserErrors.length === 0, browserErrors);
    check("all browser requests remained same-origin loopback", networkOrigins.size === 1 && networkOrigins.has(source.origin));
    writeArtifact(artifacts, "private-canary.json", json({
      kind: "runtime-only-synthetic-canary", canary, sha256: privateMarker,
      recipeId: canaryRevision.revision.recipeId, revisionId: canaryRevision.revision.revisionId,
      documentSha256: canaryRevision.revision.contentSha256, stateDirectory: directory
    }));
    const sourceLog = running.map((service) => ({ origin: service.origin, output: service.output, stopped: service.stopped }));
    writeArtifact(artifacts, "loopback-check-logs.json", json(sourceLog));
    const report = {
      schemaVersion: 1, kind: "private-recipe-editor-browser-proof", status: "passed",
      node: process.version, browser: "Installed Google Chrome (fresh isolated automation context)",
      observedAt: new Date().toISOString(), localeResults, newRecipes: newRecipes.map((id) => ({ syntheticIdSha256: digest(id), status: "passed" })),
      checks, checksPassed: checks.length, browserErrors, networkOrigins: [...networkOrigins],
      modeTransitions: { ingredient: "passed", duration: "passed", servings: "passed",
        saveReopenRestartHistoryBackupImportRepairReturnToText: "passed", hiddenSha256: transition.hiddenSha256 },
      metadataOnlyCycles: metadataCycles,
      privateState: { source: directory, imported: importedDirectory, permissions: "directories 0700; database/artifacts 0600; no symlinks" },
      backup: backupArtifact,
      privacyCanary: { literalInRepository: false, sha256: privateMarker, saveReopenHistoryExportRestartImportRestore: "passed", publicArtifactScan: "pending separate build/output proof" },
      humanUsability: "UNPERFORMED — Mom's unassisted session is not inferred from automation",
      productionChoices: "UNPERFORMED — no CMS/provider/auth/host/service/App or real publication selected",
      temporaryServices: running.map((service) => ({ origin: service.origin, stopped: service.stopped }))
    };
    const artifact = writeArtifact(artifacts, "browser-proof.json", json(report));
    process.stdout.write(json({ status: "passed", checks: checks.length, report: artifact }));
  } catch (error) {
    if (browser !== undefined) {
      await browser.close();
    }
    for (const service of running) {
      await stop(service);
    }
    const sanitizedError = (error instanceof Error ? error.message : "Unknown proof failure").replaceAll(canary, "[private runtime canary]");
    writeArtifact(artifacts, "browser-failure.json", json({
      status: "failed", error: sanitizedError, checks, browserErrors,
      services: running.map((service) => ({ origin: service.origin, stopped: service.stopped, output: service.output.replaceAll(canary, "[private runtime canary]") }))
    }));
    throw new Error(sanitizedError);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`Private browser proof failed: ${error instanceof Error ? error.message : "unknown failure"}\n`);
  process.exitCode = 1;
});
