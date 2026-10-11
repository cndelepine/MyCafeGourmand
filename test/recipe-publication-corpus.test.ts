import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { assertCanaryAbsent, proveRecipePublicationCorpus } from "../scripts/prove-recipe-publication";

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
