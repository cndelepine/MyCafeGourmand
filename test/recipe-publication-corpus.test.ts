import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  assertCanaryAbsent, assertRecipePublicationCheckpointHistory, proveRecipePublicationCorpus
} from "../scripts/prove-recipe-publication";

function withCheckpointHistory(run: (fixture: { source: string; shallow: string; checkpoint: string; head: string }) => void) {
  const root = mkdtempSync(path.join(os.tmpdir(), "recipe-checkpoint-history-"));
  const source = path.join(root, "source");
  const shallow = path.join(root, "shallow");
  const git = (args: readonly string[]) => execFileSync("git", [...args], {
    cwd: root, encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Recipe history fixture",
      GIT_AUTHOR_EMAIL: "history@example.invalid",
      GIT_COMMITTER_NAME: "Recipe history fixture",
      GIT_COMMITTER_EMAIL: "history@example.invalid"
    }
  }).trim();
  try {
    git(["init", "--quiet", source]);
    let checkpoint = "";
    for (let revision = 0; revision < 3; revision += 1) {
      writeFileSync(path.join(source, "fixture.txt"), `${revision}\n`);
      git(["-C", source, "add", "fixture.txt"]);
      git(["-C", source, "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Sanitized history fixture"]);
      if (revision === 1) {
        checkpoint = git(["-C", source, "rev-parse", "HEAD"]);
      }
    }
    const head = git(["-C", source, "rev-parse", "HEAD"]);
    git(["clone", "--quiet", "--depth", "1", pathToFileURL(source).href, shallow]);
    run({ source, shallow, checkpoint, head });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("missing reviewed checkpoint fails closed with actionable shallow-history guidance", () => {
  withCheckpointHistory(({ shallow, checkpoint }) => {
    assert.throws(() => assertRecipePublicationCheckpointHistory(checkpoint, shallow), (error) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /reviewed checkpoint is unavailable/u);
      assert.match(error.message, /exact reviewed commit and its parent/u);
      assert.match(error.message, /git fetch --unshallow/u);
      assert.doesNotMatch(error.message, /ambiguous argument|Command failed|fatal:/u);
      return true;
    });
  });
});

test("present reviewed checkpoint without its parent still fails closed actionably", () => {
  withCheckpointHistory(({ shallow, head }) => {
    assert.throws(() => assertRecipePublicationCheckpointHistory(head, shallow), (error) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /reviewed checkpoint's parent is unavailable/u);
      assert.match(error.message, /git fetch --unshallow/u);
      assert.match(error.message, /Do not replace the reviewed checkpoint with HEAD or skip validation/u);
      return true;
    });
  });
});

test("complete reviewed checkpoint history permits the corpus preflight", () => {
  withCheckpointHistory(({ source, checkpoint, head }) => {
    assert.doesNotThrow(() => assertRecipePublicationCheckpointHistory(checkpoint, source));
    assert.doesNotThrow(() => assertRecipePublicationCheckpointHistory(head, source));
  });
});

test("missing-history CLI prints actionable recovery guidance without a Git stack trace", () => {
  withCheckpointHistory(({ shallow, checkpoint }) => {
    const result = spawnSync(process.execPath, [
      "--import", "tsx", "scripts/prove-recipe-publication.ts",
      "--checkpoint", checkpoint, "--report", path.join(path.dirname(shallow), "report.json")
    ], {
      cwd: process.cwd(), encoding: "utf8",
      env: { ...process.env, GIT_DIR: path.join(shallow, ".git"), GIT_WORK_TREE: shallow }
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /reviewed checkpoint is unavailable/u);
    assert.match(result.stderr, /git fetch --unshallow/u);
    assert.doesNotMatch(result.stderr, /ambiguous argument|Command failed|fatal:|node:internal|\n\s+at /u);
  });
});

test("entire reviewed original corpus dry-resolves losslessly through real shared consumers", () => {
  const report = proveRecipePublicationCorpus("cb54c55bf5a84981e9494b7156b5f92f8633a2f4");
  assert.equal(report.effectiveRecords, report.preservation.length);
  assert.equal(report.projection.meaningfulDifferences, 0);
  assert.ok(report.preservation.every((file) => file.checkpointMatches && file.afterMatches));
  assert.ok(report.behavior.byLocale.en > 0 && report.behavior.byLocale.fr > 0 && report.behavior.byLocale.ru > 0);
});

test("runtime-only sanitized draft canary absence scanner detects seeded public leakage", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "recipe-canary-fixture-"));
  const canary = randomUUID();
  try {
    writeFileSync(path.join(root, "public.json"), "{}");
    assert.doesNotThrow(() => assertCanaryAbsent(canary, [root]));
    writeFileSync(path.join(root, "public.json"), JSON.stringify({ leaked: canary }));
    assert.throws(() => assertCanaryAbsent(canary, [root]), /canary leaked/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
