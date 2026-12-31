import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  convertOriginalRecipe, createOriginalInventory, createOriginalPublicationIndex,
  loadRecipePublicationSources, parsePublicationSource, publicationDigest,
  publicationExportPath, publicationJson, recipePublicationIndexSchema, resolveRecipePublication
} from "../src/content/recipe-publication";
import { assertPublicationProjectionEquivalent } from "../src/content/recipe-publication-projection";
import { assertRecipeFieldCoverage } from "../src/content/recipe-editor-fields";
import { normalizeRecipeDocument, wordpressRecipeRecordV1Schema } from "../src/content/schema";
import { editorialCatalog } from "../src/content/editorial-catalog";
import { galleryCatalog } from "../src/content/gallery-catalog";
import { loadRecipeMediaManifest, validateRecipeMediaManifestClosure } from "../src/content/media-manifest";
import { loadEditorialGalleryMediaManifest } from "../src/content/editorial-media-manifest";
import { createRecipeMediaPartitions, validateRecipeMediaOutputClosure } from "../src/content/recipe-media-partitions";
import { validateCatalogBehavior, validateContent } from "../src/content/validation";
import { proveOfflineCorpusPolicy } from "./recipe-publication-proof-policy";
import { assertPublicationSchemasCurrent } from "./generate-recipe-publication-schemas";

function git(args: readonly string[]) {
  return execFileSync("git", [...args], { maxBuffer: 16_777_216 });
}

export function assertRecipePublicationCheckpointHistory(
  checkpoint: string,
  repositoryRoot: string = process.cwd()
) {
  if (!/^[a-f0-9]{40}$/u.test(checkpoint)) {
    throw new Error("Corpus proof requires an exact reviewed 40-character checkpoint commit.");
  }
  for (const [revision, label] of [
    [`${checkpoint}^{commit}`, "reviewed checkpoint"],
    [`${checkpoint}^1^{commit}`, "reviewed checkpoint's parent"]
  ] as const) {
    const result = spawnSync("git", ["rev-parse", "--verify", "--quiet", revision], {
      cwd: repositoryRoot, encoding: "utf8", maxBuffer: 1_048_576
    });
    if (result.error !== undefined) {
      throw new Error("Unable to run Git to inspect reviewed corpus history.", { cause: result.error });
    }
    if (result.status === 1) {
      throw new Error(
        `The ${label} is unavailable in this checkout. ` +
        "Fetch the exact reviewed commit and its parent from the approved repository " +
        "(for a shallow clone: git fetch --unshallow), then rerun the corpus proof. " +
        "Do not replace the reviewed checkpoint with HEAD or skip validation."
      );
    }
    if (result.status !== 0) {
      throw new Error(
        `Git could not inspect reviewed corpus history: ${result.stderr.trim() || `exit ${result.status}, signal ${result.signal}`}.`
      );
    }
    if (label === "reviewed checkpoint" && result.stdout.trim() !== checkpoint) {
      throw new Error("Corpus proof requires an exact reviewed checkpoint commit, not a tag object.");
    }
  }
}

export function proveRecipePublicationCorpus(checkpoint: string, privateCanary?: string) {
  assertRecipePublicationCheckpointHistory(checkpoint);
  assertPublicationSchemasCurrent(process.cwd());
  const sources = loadRecipePublicationSources(process.cwd(), "content/recipes");
  const checkpointPaths = git(["ls-tree", "-r", "-z", "--name-only", checkpoint, "--", "content/recipes"])
    .toString("utf8").split("\0").filter(Boolean);
  if (checkpointPaths.length !== sources.length
    || sources.some((source) => !checkpointPaths.includes(source.path))) {
    throw new Error("Original corpus enumeration differs from reviewed checkpoint.");
  }
  const preservation = sources.map((source) => {
    const accepted = git(["show", `${checkpoint}:${source.path}`]);
    if (!Buffer.from(source.bytes).equals(accepted)) {
      throw new Error("Original recipe bytes differ from reviewed checkpoint.");
    }
    return { path: source.path, bytes: source.bytes.byteLength, sha256: publicationDigest(source.bytes) };
  });
  const inventory = createOriginalInventory(sources);
  const originals = sources.map((source) => wordpressRecipeRecordV1Schema.parse(parsePublicationSource(source)));
  const origins = new Map(inventory.entries.map((entry) => [entry.id, entry.origin]));
  const documents = originals.map((record) => convertOriginalRecipe(record, origins.get(record.id)!));
  const exports = documents.map((document) => ({
    path: publicationExportPath(document), bytes: Buffer.from(publicationJson(document))
  }));
  const exportByPath = new Map(exports.map((source) => [source.path, source]));
  const priorIndex = createOriginalPublicationIndex(inventory);
  const index = recipePublicationIndexSchema.parse({
    ...priorIndex,
    entries: priorIndex.entries.map((entry) => {
      const source = exportByPath.get(publicationExportPath(entry))!;
      return {
        ...entry, state: "export", path: source.path, sha256: publicationDigest(source.bytes),
        revisionId: `proof_${publicationDigest(source.bytes)}`
      };
    })
  });
  const resolved = resolveRecipePublication({
    originals: sources, exports, index, priorIndex,
    trustedInventory: inventory, trustedInventoryDigest: publicationDigest(publicationJson(inventory)),
    editorial: editorialCatalog, galleries: galleryCatalog
  });
  if (privateCanary !== undefined && (
    exports.some((source) => Buffer.from(source.bytes).includes(Buffer.from(privateCanary)))
    || publicationJson(index).includes(privateCanary)
    || publicationJson(resolved.records).includes(privateCanary)
  )) {
    throw new Error("Private draft canary leaked into candidate exports/index/effective content.");
  }
  validateContent();
  const behavior = validateCatalogBehavior(resolved.records);
  const manifest = loadRecipeMediaManifest();
  validateRecipeMediaManifestClosure(resolved.records, manifest);
  const editorialGalleryManifest = loadEditorialGalleryMediaManifest();
  for (const filename of ["content/media-manifest.json", "content/editorial-gallery-media-manifest.json"]) {
    if (!readFileSync(filename).equals(git(["show", `${checkpoint}:${filename}`]))) {
      throw new Error("Authenticated master facts differ from reviewed checkpoint.");
    }
  }
  const partitions = createRecipeMediaPartitions({
    records: resolved.records,
    trusted: {
      masterManifest: manifest, originals: originals.map(normalizeRecipeDocument),
      editorialGalleryManifest, editorialRecords: editorialCatalog, galleryRecords: galleryCatalog
    }
  });
  const projection = assertPublicationProjectionEquivalent(
    originals.map(normalizeRecipeDocument), resolved.records, editorialCatalog, galleryCatalog
  );
  const after = loadRecipePublicationSources(process.cwd(), "content/recipes");
  if (after.length !== sources.length || after.some((source, index) =>
    source.path !== sources[index]!.path || !Buffer.from(source.bytes).equals(sources[index]!.bytes)
  )) {
    throw new Error("Original bytes changed during corpus proof.");
  }
  return {
    schemaVersion: 1,
    kind: "recipe-publication-corpus-proof",
    checkpoint,
    originalInventoryDigest: publicationDigest(publicationJson(inventory)),
    originalByteAggregate: publicationDigest(preservation.map((file) => `${file.path}\0${file.sha256}\n`).join("")),
    preservation: preservation.map((file) => ({ ...file, checkpointMatches: true, afterMatches: true })),
    inventory,
    effectiveRecords: resolved.records.length,
    schemaVersions: { originalV1: originals.length, realV2: 0, projectedImportedV2: documents.length },
    fieldCoverage: assertRecipeFieldCoverage(originals),
    behavior,
    media: {
      currentKeys: partitions.currentKeys.length, retainedOnlyKeys: partitions.retainedOnlyKeys.length,
      masterSha256: publicationDigest(publicationJson(manifest)), partitions
    },
    offlinePolicy: proveOfflineCorpusPolicy({ checkpoint, inventory, originals, documents, sources }),
    projection,
    activation: "in-memory-only",
    publicExports: exports.map((source) => ({ path: source.path, sha256: publicationDigest(source.bytes) })),
    indexSha256: publicationDigest(publicationJson(index))
  };
}

export function scanLocalMediaOutput(outputRoot: string, expectedKeys: readonly string[]) {
  const seen = new Set<string>();
  const expected = new Set(expectedKeys);
  let documents = 0;
  const walk = (filename: string) => {
    const stats = lstatSync(filename);
    if (stats.isSymbolicLink()) {
      throw new Error("Local media output scan refuses symlinks.");
    }
    if (stats.isDirectory()) {
      for (const entry of readdirSync(filename)) {
        walk(path.join(filename, entry));
      }
      return;
    }
    if (!stats.isFile() || stats.size > 32_000_000) {
      throw new Error("Local media output scan exceeds file bounds.");
    }
    if (!/\.(?:html|css|js|json|txt|xml)$/u.test(filename)) {
      return;
    }
    const contents = readFileSync(filename, "utf8").replaceAll("\\/", "/");
    const keys = contents.match(/\/(?:recipes|editorial|gallery)\/media\/(?:wordpress|wordpress-bwg)\/[^ \t\r\n"'<>\\?&#;)\]}]+/gu) ?? [];
    for (const key of keys) {
      if (!expected.has(key)) {
        throw new Error("Local public output contains unapproved managed media.");
      }
      seen.add(key);
    }
    documents += 1;
  };
  walk(outputRoot);
  return { seen, documents };
}

export function assertCanaryAbsent(canary: string, roots: readonly string[]) {
  let files = 0;
  let bytes = 0;
  const walk = (filename: string) => {
    const stats = lstatSync(filename);
    if (stats.isSymbolicLink()) {
      throw new Error("Privacy scan refuses symlinks.");
    }
    if (stats.isDirectory()) {
      for (const entry of readdirSync(filename).sort()) {
        walk(path.join(filename, entry));
      }
      return;
    }
    if (!stats.isFile() || stats.size > 32_000_000 || files > 15_000 || bytes > 300_000_000) {
      throw new Error("Privacy scan exceeds regular-file artifact bounds.");
    }
    const contents = readFileSync(filename);
    if (contents.includes(Buffer.from(canary))) {
      throw new Error("Private draft canary leaked into a public artifact.");
    }
    files += 1;
    bytes += contents.byteLength;
  };
  for (const root of roots) {
    walk(root);
  }
  return { files, bytes };
}

function runLocalValidation(command: "check" | "build:ci", canary: string) {
  const result = spawnSync("npm", ["run", command], {
    encoding: "utf8", maxBuffer: 32_000_000,
    env: { ...process.env, FAMILY_TEST_SITE_ORIGIN: "https://family-test-fixture.azurestaticapps.net" }
  });
  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  if (result.error !== undefined || result.status !== 0) {
    if (stdout.includes(canary) || stderr.includes(canary)) {
      throw new Error("Private canary detected in validation logs.");
    }
    process.stderr.write(stdout + stderr);
    throw new Error(`npm run ${command} failed: ${result.error?.message ?? `exit ${result.status}, signal ${result.signal}`}.`);
  }
  if (stdout.includes(canary) || stderr.includes(canary)) {
    throw new Error("Private canary detected in validation logs.");
  }
  return { command: `npm run ${command}`, node: process.version, status: "passed", log: stdout + stderr };
}

function main() {
  const args = process.argv.slice(2);
  const value = (flag: string) => {
    const index = args.indexOf(flag);
    if (index < 0 || args[index + 1] === undefined) {
      throw new Error(`Missing ${flag} value.`);
    }
    return args[index + 1]!;
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === "--checkpoint" || arg === "--report") {
      index += 1;
    } else if (arg !== "--check" && arg !== "--build-ci") {
      throw new Error("Unsupported corpus proof argument.");
    }
  }
  const pinned = readFileSync(".nvmrc", "utf8").trim();
  if (process.version !== `v${pinned}`) {
    throw new Error("Run the corpus proof with the exact .nvmrc Node runtime.");
  }
  const reportPath = path.resolve(value("--report"));
  const repositoryRoot = process.cwd();
  if (reportPath === repositoryRoot || reportPath.startsWith(`${repositoryRoot}${path.sep}`)) {
    throw new Error("Proof report belongs outside the public repository.");
  }
  const scratch = mkdtempSync(path.join(os.tmpdir(), "recipe-private-proof-"));
  const canary = randomUUID();
  const checks: ReturnType<typeof runLocalValidation>[] = [];
  try {
    writeFileSync(path.join(scratch, "incomplete-draft.json"), publicationJson({
      revisionId: randomUUID(), content: { title: canary }, audit: { sanitized: true }
    }), { mode: 0o600, flag: "wx" });
    const proof = proveRecipePublicationCorpus(value("--checkpoint"), canary);
    if (publicationJson(proof).includes(canary)) {
      throw new Error("Private canary leaked into candidate proof/export references.");
    }
    if (args.includes("--check")) {
      checks.push(runLocalValidation("check", canary));
    }
    if (args.includes("--build-ci")) {
      checks.push(runLocalValidation("build:ci", canary));
    }
    const artifacts = args.includes("--build-ci")
      ? assertCanaryAbsent(canary, ["out", ".deployment", "public/_search"])
      : null;
    let mediaOutput = null;
    if (args.includes("--build-ci")) {
      const scanned = scanLocalMediaOutput("out", proof.media.partitions.currentKeys);
      validateRecipeMediaOutputClosure(proof.media.partitions, scanned.seen);
      mediaOutput = { documents: scanned.documents, exactCurrentKeysSeen: scanned.seen.size, retainedOnlyRendered: false };
    }
    const refs = git(["for-each-ref", "--format=%(refname)"]).toString("utf8").trim().split("\n").filter(Boolean);
    const grep = spawnSync("git", ["grep", "--quiet", "--fixed-strings", "-e", canary, "HEAD", ...refs, "--"], {
      encoding: "utf8", maxBuffer: 1_048_576
    });
    if (grep.error !== undefined || grep.status !== 1) {
      throw new Error("Private canary Git-ref exclusion failed.");
    }
    const current = loadRecipePublicationSources(repositoryRoot, "content/recipes");
    if (current.length !== proof.preservation.length || current.some((source, index) =>
      publicationDigest(source.bytes) !== proof.preservation[index]!.sha256
    )) {
      throw new Error("Original preservation failed after local checks/build.");
    }
    rmSync(scratch, { recursive: true });
    if (lstatSync(scratch, { throwIfNoEntry: false }) !== undefined) {
      throw new Error("Owned sanitized private scratch cleanup could not be verified.");
    }
    const report = {
      ...proof,
      branch: git(["branch", "--show-current"]).toString("utf8").trim(),
      head: git(["rev-parse", "HEAD"]).toString("utf8").trim(),
      node: process.version,
      checks: checks.map((check) => ({ command: check.command, node: check.node, status: check.status })),
      mediaOutput,
      seededNegativeCoverage: [
        "taxonomy/eyebrow order", "indexes/anchors", "absent/null/empty loss", "nutrition/equipment/advanced omission",
        "legacy source loss independent of mutable manifest", "activated export loss/deactivation",
        "origin digest/identity", "stale ingredients/servings/durations/nutrition", "media removal and all three partition closures",
        "stale save/restore/publication CAS", "same-recipe conflict/unrelated queued rebase",
        "whole-tree noncontent bytes/modes, unsafe paths and truncated enumeration",
        "workflow/guard/schema/inventory changes", "checkpoint exact independent admission and spoofed issuer",
        "receipt/head/base/catalog/media/revision bindings", "runtime-only private canary leaked-artifact seed",
        "ordinary imported/authored hidden nutrition loss despite trusted acceptance",
        "Windows cross-API device normalization with complete descriptor/path/parent mutation rejection"
      ],
      privacy: {
        uniqueRuntimeOnlyPrivateDraft: true, incompleteDraftPersistedDuringChecks: true,
        candidateExportsAndReferencesAbsent: true, gitRefsAbsent: true,
        artifacts, publicLogsAbsent: true, privateScratchRemoved: true,
        scanScope: ["generated in-memory exports/index/report", "repository refs", ...(artifacts === null ? [] : ["out including Flight/search/sitemap", ".deployment", "public/_search"]), "captured local validation stdout/stderr"]
      },
      remainingGates: [
        "Independent review/admission of this uncommitted M1 code and evidence",
        "M2 private editor/history-store round trip, restore/recovery and French unassisted usability",
        "Scratch-repository real required-App issuer/head-merge/checkpoint capability experiment",
        "Standing authority, independently operated checkpoint/receipt store and approved App/auth/host",
        "B3 effective catalog runtime activation, no activation performed here",
        "Exact target/disclosure authorization and shared durable publication queue/service",
        "Live media retention/recovery, authored-media ingest B5 and advanced operations B6",
        "Deployment, production, DNS and other unchanged external gates"
      ]
    };
    mkdirSync(path.dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, publicationJson(report), { flag: "wx", mode: 0o600 });
    for (const check of checks) {
      writeFileSync(`${reportPath}.${check.command.endsWith("check") ? "check" : "build-ci"}.log`, check.log,
        { flag: "wx", mode: 0o600 });
    }
    process.stdout.write(publicationJson({
      status: "passed", records: report.effectiveRecords, byLocale: report.behavior.byLocale,
      originalByteAggregate: report.originalByteAggregate, meaningfulDifferences: report.projection.meaningfulDifferences,
      checks: report.checks, privacyArtifactScan: report.privacy.artifacts, report: reportPath
    }));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error: unknown) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
