import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import path from "node:path";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { z } from "zod";
import { RecipeView } from "../../src/components/recipe-view";
import { recipeCatalog } from "../../src/content/catalog";
import { editorialCatalog } from "../../src/content/editorial-catalog";
import { galleryCatalog } from "../../src/content/gallery-catalog";
import { parseJsonAtBoundary } from "../../src/content/json-boundary";
import { publicationDigest, publicationJson } from "../../src/content/recipe-publication";
import { getRecipeMetadata } from "../../src/lib/site";
import { fixtureMediaFiles } from "./fixtures";
import {
  backupSchema, createRequestSchema, editorLimits, EditorError, restoreRequestSchema,
  saveRequestSchema, simulateRequestSchema, simulationNotice
} from "./model";
import { PrivateRecipeStore } from "./store";

function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
const scriptJson = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c");
function boundedAsset(filename: string, maximum: number) {
  const stats = lstatSync(filename);
  if (stats.isSymbolicLink() || !stats.isFile() || stats.nlink !== 1 || stats.size > maximum) {
    throw new Error("Only bounded regular local proof assets are allowed.");
  }
  return readFileSync(filename);
}
function body(request: IncomingMessage, maximum: number): Promise<unknown> {
  const length = request.headers["content-length"];
  if (length !== undefined && (!/^\d+$/u.test(length) || Number(length) > maximum)) {
    throw new EditorError(413, "La saisie dépasse la taille privée autorisée.");
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    let exceeded = false;
    request.on("data", (chunk: Buffer) => {
      bytes += chunk.byteLength;
      if (bytes > maximum) {
        if (!exceeded) {
          exceeded = true;
          reject(new EditorError(413, "La saisie dépasse la taille privée autorisée."));
        }
        return;
      }
      chunks.push(chunk);
    });
    request.on("error", reject);
    request.on("end", () => {
      if (exceeded) {
        return;
      }
      try {
        const contents = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
        resolve(parseJsonAtBoundary(contents, { maxDepth: 48 }));
      } catch (error) {
        if (!(error instanceof Error)) {
          reject(error);
          return;
        }
        reject(new EditorError(400, "La saisie n'est pas un document privé valide. Aucun fichier n'a été écrit."));
      }
    });
  });
}
function validated<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new EditorError(422, "Le formulaire ou la sauvegarde contient des champs invalides.", [
      { field: "form", code: "contract", message: "Rechargez une version enregistrée ou utilisez une sauvegarde complète de cet essai." }
    ]);
  }
  return result.data;
}
export function enforceLoopback(request: IncomingMessage, origin: string) {
  const parsed = new URL(origin);
  const site = request.headers["sec-fetch-site"];
  if (request.socket.remoteAddress !== "127.0.0.1" || request.headers.host !== parsed.host
    || site === "cross-site" || site === "same-site"
    || (request.headers.origin !== undefined && request.headers.origin !== origin)) {
    throw new EditorError(403, "Cet essai est accessible uniquement dans son navigateur local.");
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    if (request.headers.origin !== origin || request.headers["x-local-editor"] !== "fixture-proof"
      || request.headers["content-type"] !== "application/json"
      || site !== undefined && site !== "same-origin" && site !== "none") {
      throw new EditorError(403, "Cette écriture ne vient pas du formulaire local autorisé.");
    }
  }
}

export async function startEditor(options: { repository: string; directory: string; port: number; seed: boolean }) {
  if (process.cwd() !== options.directory || recipeCatalog.length !== 0
    || editorialCatalog.length !== 0 || galleryCatalog.length !== 0) {
    throw new Error("The harness must load shared consumers in an empty private CWD, never the real public catalog.");
  }
  const store = new PrivateRecipeStore(options.directory, options.seed);
  let bundles: Awaited<ReturnType<typeof build>>;
  try {
    bundles = await build({
      entryPoints: {
        app: path.join(options.repository, "tools/recipe-editor/browser.tsx"),
        preview: path.join(options.repository, "tools/recipe-editor/preview.ts")
      },
      tsconfig: path.join(options.repository, "tsconfig.json"),
      bundle: true, write: false, outdir: "memory-only", platform: "browser",
      format: "esm", target: "es2022", minify: true,
      define: { "process.env.NODE_ENV": '"production"' },
      logLevel: "silent"
    });
  } catch (error) {
    store.close();
    throw error;
  }
  const assets = new Map<string, { contents: Uint8Array; type: string }>();
  for (const output of bundles.outputFiles ?? []) {
    assets.set(`/${path.basename(output.path)}`, { contents: output.contents, type: "text/javascript; charset=utf-8" });
  }
  if (!assets.has("/app.js") || !assets.has("/preview.js")) {
    store.close();
    throw new Error("The in-memory private browser bundles were not produced.");
  }
  assets.set("/style.css", {
    contents: boundedAsset(path.join(options.repository, "tools/recipe-editor/style.css"), 65_536),
    type: "text/css; charset=utf-8"
  });
  assets.set("/site-style.css", {
    contents: boundedAsset(path.join(options.repository, "src/app/globals.css"), 65_536),
    type: "text/css; charset=utf-8"
  });
  const mediaDigests: Array<{ path: string; sha256: string; bytes: number }> = [];
  for (const [url, filename] of Object.entries(fixtureMediaFiles)) {
    const contents = boundedAsset(path.join(options.repository, "tools/recipe-editor/media", filename), 4096);
    const expected = store.fixtures.mediaFacts.find((asset) => asset.path === url);
    if (expected?.sha256 !== publicationDigest(contents) || expected.bytes !== contents.byteLength) {
      store.close();
      throw new Error("The exact retained fixture media bytes changed during startup.");
    }
    assets.set(url, { contents, type: "image/svg+xml" });
    mediaDigests.push({ path: url, sha256: publicationDigest(contents), bytes: contents.byteLength });
  }
  let origin = "";
  const server = createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Robots-Tag", "noindex, nofollow");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; form-action 'self'; base-uri 'none'; object-src 'none'");
    const send = (status: number, value: unknown) => {
      response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      response.end(publicationJson(value));
    };
    const html = (contents: string) => {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(contents);
    };
    const revisionReply = (recipeId: string, revisionId: string) => {
      const revision = store.view(recipeId, revisionId);
      return { revision, state: store.state(recipeId), blockers: store.blockers(revision) };
    };
    const run = async () => {
      enforceLoopback(request, origin);
      const url = new URL(request.url ?? "/", origin);
      if (url.origin !== origin) {
        throw new EditorError(403, "Adresse locale requise.");
      }
      const recipeId = () => validated(z.string().min(1).max(256), url.searchParams.get("recipe"));
      if (request.method === "GET" && url.pathname === "/") {
        html(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Atelier privé — essai local</title><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><noscript>Le formulaire local nécessite JavaScript. Aucun brouillon n'est envoyé au site public.</noscript><script type="module" src="/app.js"></script></body></html>`);
      } else if (request.method === "GET" && assets.has(url.pathname)) {
        const asset = assets.get(url.pathname)!;
        response.writeHead(200, { "Content-Type": asset.type });
        response.end(asset.contents);
      } else if (request.method === "GET" && url.pathname === "/favicon.ico") {
        response.writeHead(204);
        response.end();
      } else if (request.method === "GET" && url.pathname === "/api/health") {
        send(200, { kind: "local-fixture-editor", origin, privateOnly: true,
          realCatalogLoaded: false, media: mediaDigests, pid: process.pid });
      } else if (request.method === "GET" && url.pathname === "/api/overview") {
        send(200, store.overview());
      } else if (request.method === "GET" && url.pathname === "/api/view") {
        const id = recipeId();
        send(200, revisionReply(id, url.searchParams.get("revision") ?? store.state(id).currentRevisionId));
      } else if (request.method === "GET" && url.pathname === "/api/history") {
        send(200, store.history(recipeId(), url.searchParams.get("cursor"),
          url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : editorLimits.historyDefault));
      } else if (request.method === "GET" && url.pathname === "/api/backup") {
        response.setHeader("Content-Disposition", 'attachment; filename="private-recipe-editor-backup.json"');
        send(200, store.exportBackup());
      } else if (request.method === "GET" && url.pathname === "/preview") {
        const id = recipeId();
        const selected = store.preview(id, validated(z.uuid(), url.searchParams.get("revision")));
        for (const media of selected.record.media) {
          if (!assets.has(media.path)) {
            throw new EditorError(422, "Une illustration retenue n'est plus disponible localement.");
          }
        }
        const metadata = getRecipeMetadata(selected.record, selected.catalog);
        const markup = renderToStaticMarkup(createElement(RecipeView, { recipe: selected.record, catalog: selected.catalog }));
        const preview = {
          servings: selected.record.recipe.servings,
          ingredientGroups: selected.record.recipe.ingredientGroups.map((group) => ({
            name: group.name, sourceIndex: group.sourceIndex,
            items: group.items.map((item) => ({
              sourceIndex: item.sourceIndex, raw: item.raw, quantity: item.quantity, name: item.name,
              ...(Object.hasOwn(item, "pluralName") ? { pluralName: item.pluralName } : {}), notes: item.notes
            }))
          }))
        };
        html(`<!doctype html><html lang="${selected.record.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escape(typeof metadata.title === "string" ? metadata.title : selected.record.title)}</title><link rel="stylesheet" href="/site-style.css"><link rel="stylesheet" href="/style.css"></head><body class="private-preview"><aside class="preview-notice" lang="fr">${escape(simulationNotice)}. Aperçu privé de la version enregistrée.</aside>${markup}<script type="application/json" id="preview-model">${scriptJson(preview)}</script><script type="application/json" id="preview-metadata">${scriptJson(metadata)}</script><script type="module" src="/preview.js"></script></body></html>`);
      } else if (request.method === "POST") {
        const input = await body(request, url.pathname === "/api/import" ? editorLimits.archiveBytes : editorLimits.requestBytes);
        if (url.pathname === "/api/create") {
          const value = validated(createRequestSchema, input);
          const revision = store.create(value.locale, value.title);
          send(201, revisionReply(revision.recipeId, revision.revisionId));
        } else if (url.pathname === "/api/save" || url.pathname === "/api/recover") {
          const value = validated(saveRequestSchema, input);
          const revision = store.save(value.recipeId, value.expected, value.form, url.pathname === "/api/recover");
          send(201, revisionReply(revision.recipeId, revision.revisionId));
        } else if (url.pathname === "/api/restore") {
          const value = validated(restoreRequestSchema, input);
          const revision = store.restore(value.recipeId, value.expected, value.historicalRevisionId);
          send(201, revisionReply(revision.recipeId, revision.revisionId));
        } else if (url.pathname === "/api/simulate") {
          const value = validated(simulateRequestSchema, input);
          const revision = store.simulate(value.recipeId, value.expected);
          send(200, revisionReply(revision.recipeId, revision.revisionId));
        } else if (url.pathname === "/api/import") {
          send(201, store.importBackup(validated(backupSchema, input)));
        } else {
          throw new EditorError(404, "Cette action n'existe pas dans l'essai local.");
        }
      } else {
        throw new EditorError(404, "Cette page n'existe pas dans l'essai local.");
      }
    };
    run().catch((error: unknown) => {
      if (response.headersSent) {
        response.destroy(error instanceof Error ? error : undefined);
        return;
      }
      if (error instanceof EditorError) {
        send(error.status, { message: error.message, issues: error.issues });
        return;
      }
      const reference = randomUUID();
      process.stderr.write(`Local proof error ${reference} (${error instanceof Error ? error.name : "unknown"}); no draft content logged.\n`);
      send(500, { message: `Erreur interne de l'essai local (${reference}). La version précédente reste disponible ; demandez une vérification technique.`, issues: [] });
    });
  });
  server.maxHeadersCount = 32;
  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  server.setTimeout(10_000, (socket) => socket.destroy());
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(options.port, "127.0.0.1", resolve);
    });
  } catch (error) {
    store.close();
    throw error;
  }
  const address = server.address();
  if (address === null || typeof address === "string") {
    server.close();
    store.close();
    throw new Error("Cannot establish the exact loopback listener.");
  }
  origin = `http://127.0.0.1:${address.port}`;
  let closed = false;
  const close = () => {
    if (!closed) {
      closed = true;
      server.closeAllConnections();
      server.close(() => store.close());
    }
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  return { server, store, origin, close };
}
