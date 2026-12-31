# Recipe content maintenance

Recipe JSON remains the canonical source for the static site. This directory
supports two strict persisted document versions:

- **v1** is frozen WordPress migration output. Do not clean up its IDs, source
  indexes, taxonomy metadata, raw editorial HTML, historical slugs, or media
  provenance.
- **v2 authored** remains source-neutral and image-free. Existing documents keep
  optional absence and explicit null semantics. Optional stable display indexes,
  advanced servings and nutrition are now supported without inventing source IDs.
- **v2 imported** is a provisional complete standalone working/export document
  with digest-bound original identity, ordered taxonomies, editorial HTML,
  original public dates, media and stable hidden display indexes. It is accepted
  only by the explicit proof resolver, **not** the original runtime recipe tree.

The browser editor is a separate [local M2 proof](../docs/private-recipe-editor.md)
using only synthetic fixtures outside the public application. URL moves,
translation mutation, provenance locks, format rewrites and authored media
ingest are not part of this foundation.

The separate [recipe editor contract](../docs/recipe-editor-contracts.md)
specifies the M0/B1 contract for editing **both existing and new recipes**:
immutable v1 originals, complete standalone expanded-v2 exports, private
drafts/history, and content-only publication enforcement. The local M1 foundation
implements the provisional schemas, converter, resolver, editing helpers,
media partitions and offline policy proof. The owner ratified the independent
validator architecture for local proof only. The separate local form does not
imply real activation, standing publishing authority or service readiness.

## Local publication foundation proof

The public application still loads the original recipe tree. No checked-in
publication index or recipe exports activate this layer. The proposed export
root is `content/published-recipes/<locale>/<slug>.json`; its separate index is
`content/recipe-publication-index.json`. An imported file in the original tree
fails explicitly. Complete exports are not overlays or normalized runtime records.

Run with the exact `.nvmrc` runtime and an explicitly reviewed checkpoint:

```sh
npm run recipes:prove-publication -- \
  --checkpoint <exact-reviewed-40-character-commit> \
  --report <new-absolute-private-report-path> \
  --check --build-ci
```

The reviewed commit **and its parent** must exist in the local Git history.
In a Codex/ChatGPT cloud checkout or other shallow clone, fetch the approved
history before running checks: use `git fetch --unshallow`, or explicitly fetch
the exact reviewed commit with its parent from the approved repository. The proof
fails with an actionable diagnostic if either is missing; never replace the
checkpoint with `HEAD`, skip the test, or invent an acceptance result.
Copilot's cloud host overrides checkout depth, so setup YAML is not proof that
the required history is available. See
[repository operations](../docs/repository-operations.md#copilot-customization).

The report must be new and outside the checkout. It contains aggregate results,
per-file original digests, original identity/route evidence and consumer digests,
not recipe wording or private drafts. This dry projection writes no original,
export or activation index. The optional checks generate only nondeployable local
build artifacts. A unique sanitized incomplete draft exists in controlled private
scratch during checks/build; exact candidate exports, repository refs, public
output (including Flight/search/sitemap), deployment metadata and captured logs
are checked for its absence. Only that newly created scratch is removed.

The complete corpus is compared through the actual shared recipe renderer,
print article, 1x/2x/3x scaling helpers, JSON-LD, metadata, category identity,
search cards/documents, public static routes, legacy manifest and sitemap.
No rendered content or consumer value is normalized away. Whole-build IDs,
hashed bundle filenames and Flight transport representations are not compared;
the generated artifact remains subject to ordinary output checks.
Module-scope tests seed data loss, stale tuples, routes, missing activation,
media, CAS, checkpoint/receipt and checker-issuer corruption.

`src/content/recipe-editor-fields.ts` enumerates the reviewed field preservation
rules. Noncategory taxonomy source IDs are conservatively retained as locked
evidence; they are not invented for additions or used as mutable provenance.
Original display indexes become hidden `displayIndex` fields and the adapter
restores the existing runtime keys/anchors. New indexes use unused values.
Legacy authored documents can initialize these indexes from the exact reviewed
base before form editing without rewriting the original file.

Changed ingredient/quantity/servings/duration/nutrition tuples require the
deterministic editing serializers or an explicit raw-only representation.
Untouched imported tuples are not reparsed. Unsupported ingredient text clears
quantity, plural and notes and retains exact text as the uninterpreted name;
unsupported quantity/servings clears numbers/unit/scaling, duration clears
minutes, and nutrition omits value. Numeric helper output is deliberately narrow;
it does not guess locale grammar. Draft saves/no-op conversion do not advance
public dates; changed/new exports require exact externally trusted acceptance
facts. A restore is a new CAS revision/export, never index deactivation.

Ordinary publication preserves hidden nutrition exactly against the accepted
base, including absent/null containers, amounts and serving unit, for imported
and existing authored exports. The pure nutrition serializers and raw-only
helpers prove coherence only; they do not grant advanced editing authority.
Exposing nutrition editing still requires separate reviewed D3 controls/proof.
The publication index loader uses shared Windows-aware cross-API identity
matching while retaining full same-API descriptor, path and parent snapshots.

Media partitions validate record references, authenticated master/current
delivery/justified retention, and exact output-seen keys together. The provisional
resolver remains reference-preserving: removed/replaced photo bindings are
blocked while real retention/recovery is unverified. Local partition simulations
are not proof that remote objects are retained or recoverable. New media ingest
is still B5.

The offline policy accepts only one exact selected export plus the exact
regenerated index. It compares the complete noncontent tree against an externally
admitted checkpoint and binds an externally authorized immutable revision receipt.
Its real full-corpus callback validates the resolver and media closures. Synthetic
App/reviewer/receipt facts in the proof are explicitly **offline fixtures**, not
real GitHub admission or authority. No candidate code is executed by that callback.
Browser/private storage, real required-App capability, standing delegation,
service setup, runtime activation and deployment remain separate gates.

## Requirements

Run commands from the repository root with the Node.js version in `.nvmrc`:

```sh
npm ci
npm run recipes -- --help
```

Every recipe file must be strict UTF-8 JSON with two-space indentation and a
final newline. Git attributes pin recipe and generated schema JSON to LF line
endings, including on Windows, so checkout does not change canonical bytes.
Filenames must exactly match the raw-Unicode NFC slug:

```text
content/recipes/<locale>/<slug>.json
```

The only locales are `en`, `fr`, and `ru`.

Recipe slugs must also be portable across the supported Windows/macOS/Linux
workspaces. They cannot contain Windows-illegal filename characters, end in a
dot or space, or use a reserved basename such as `CON`, `AUX`, `NUL`, `COM1`,
or `LPT1` (including case variants and names with extensions). Each locale is
bounded to 512 records, matching discovery and prospective creation checks.
The complete `<slug>.json` component is bounded for both UTF-8 bytes and UTF-16
units, and same-locale filenames cannot differ only by case.

## Catalog and publication boundaries

The recipe tree is closed: its root permits only the three locale directories,
and each locale permits only bounded regular `<slug>.json` files. Bounded
strict-JSON loading rejects malformed UTF-8, excessive nesting, duplicate
object keys, oversized strings and arrays, and catalog overflow before
rendering. Preserved WordPress editorial HTML is provenance, not rendered HTML.
Source-backed WordPress URLs identifying a promoted recipe remain in
`redirectFrom`; shared ambiguous parent URLs are not assigned without evidence.

Recipe loading checks captured file identities and revalidates the root and
locale tree after reading. Node does not expose portable `openat` traversal, so
a hostile local process that swaps and restores ancestor directories entirely
between checks remains outside this boundary. Builds and validation require a
trusted local workspace.

Promoted media uses canonical object keys, not deployment-specific URLs.
`content:validate` checks exact reference closure against the public recipe and
editorial/gallery media manifests. The manifests contain only public metadata,
not source bytes. Local fixture media must resolve to regular files below
`public/`; release builds require the separately verified HTTPS media origin.

Category archives use validated editorial category memberships, not tags,
ingredients, or WPRM taxonomies. Authored categories use the same runtime
shape. Category translation groups are not yet modeled, so archives
intentionally omit cross-language category `hreflang` links.

Static catalog pages show 24 cards per page. Page one is canonical at the locale
root or category root; later pages use `/page/<n>/`. The generated, ignored
`/_search/<locale>.json` index lets enhanced search cover the complete locale
without putting the entire catalog in page HTML or Flight data. Category links
and pagination work without JavaScript.

## Create an authored recipe

Prepare a source-neutral input file outside `content/recipes/`. The input must
contain real recipe wording; the command never invents placeholders,
translations, dates, categories, SEO text, or image descriptions.

```json
{
  "locale": "en",
  "slug": "baked-apples",
  "title": "Baked apples",
  "description": null,
  "publishedAt": null,
  "modifiedAt": null,
  "categories": [],
  "recipe": {
    "notes": null,
    "servings": {
      "raw": "2 servings",
      "value": 2,
      "unit": "servings",
      "scalable": true
    },
    "times": {
      "prep": {
        "raw": "10 minutes",
        "minutes": 10
      },
      "cook": {
        "raw": "30 minutes",
        "minutes": 30
      },
      "rest": null,
      "total": {
        "raw": "40 minutes",
        "minutes": 40
      },
      "custom": null
    },
    "ingredientGroups": [
      {
        "name": null,
        "items": [
          {
            "raw": "2 apples",
            "quantity": {
              "raw": "2",
              "value": 2,
              "unit": null,
              "scalable": true
            },
            "name": "apple",
            "pluralName": "apples",
            "notes": null
          }
        ]
      }
    ],
    "instructionGroups": [
      {
        "name": null,
        "steps": [
          {
            "text": "Bake the apples until tender."
          }
        ]
      }
    ]
  },
  "seo": null
}
```

`recipe.equipment` and an ingredient's `pluralName` are optional. Other
nullable values shown above are required and must remain explicit when their
meaning is "known to be absent." Omitting a field is not equivalent to writing
`null`.

First run a dry run:

```sh
npm run recipes -- new --input ../baked-apples.input.json
```

The output shows the exact destination and complete v2 document, including its
generated stable UUID and source-record creation timestamp. Review it, then
replay those two values with `--write` so the written document is exactly the
reviewed proposal:

```sh
npm run recipes -- new --input ../baked-apples.input.json \
  --id <reviewed-source-record-uuid> \
  --created-at <reviewed-source-created-at> \
  --write
```

`--write` validates the complete prospective catalog and exclusively creates
one file while holding the repository recipe-authoring lock. It never
overwrites an existing destination. If a process dies while holding
`.recipe-authoring.lock`, confirm that process is no longer running before
removing the exact stale lock and repeating the dry run.

The command reports `mode: "write"` only after the target is installed and
post-link finalization succeeds. If a post-link failure can be rolled back, the
command fails with no target. If the recipe is committed but only lock cleanup
fails, the CLI reports `mode: "committed-with-cleanup-error"` and identifies the
cleanup problem; inspect the committed target and named cleanup artifact before
retrying.

On POSIX systems, successful installation and rollback sync both the recipe
destination and staging directories. A rollback durability failure is reported
as `INDETERMINATE`, not as an ordinary uncommitted failure. A combined committed
write and lock-cleanup failure remains a `COMMITTED` error so automation cannot
mistake it for a safe retry.

On Windows, Node does not expose `openat`/directory-handle operations that can
make a staged pathname race-proof. The command therefore avoids hard-linking a
staged path: it opens the final destination with `O_EXCL`, writes the already
validated in-memory bytes through that handle, syncs and verifies those bytes,
and rejects a reparse/non-file destination immediately around creation.
Synchronous failures use identity-bound cleanup. A process or machine crash
during the direct write can leave a partial destination and is indeterminate;
inspect that exact file before removing or retrying it. As elsewhere in the
content boundary, malicious concurrent local filesystem mutation is outside
the guarantee: run authoring commands only in a trusted local workspace.

## Authored timestamp semantics

Authored dates are never guessed:

- `source.createdAt` records when the repository document was created. It is
  provenance only.
- `publishedAt` is emitted as Recipe JSON-LD `datePublished` only when a
  maintainer supplies a factual publication timestamp.
- `modifiedAt` is emitted as Recipe JSON-LD `dateModified` and sitemap
  `lastModified` only when supplied.
- When `modifiedAt` is absent, the sitemap may use `publishedAt`.
- If both are present, `modifiedAt` cannot precede `publishedAt`.

## Categories, translations, and media

An authored category has only a reviewed `name` and canonical `slug`. When that
locale/slug already belongs to a WordPress category, the display name must
match and the recipe joins the existing archive. A conflicting name or route
fails validation.

New recipes begin ungrouped. Do not casually edit `translationGroupId`, a slug,
or a filename: translation link/unlink and URL-preserving move commands are the
next stacked maintenance layer. Existing partial groups remain valid, and the
report labels their absent locales as review gaps rather than claiming the
absence is intentional.

Authored v2 is deliberately image-free. It has no media array, hero image, or
step image fields. Do not add an ad hoc public path or WordPress attachment ID.
A later reviewed layer must define authenticated authored-media ingest, stable
Blob keys, manifest closure, rollback, and remote verification.

Recipe `notes` and optional `equipment` are rendered in normal and print views
and included in search. Equipment is also emitted through Recipe/HowTo JSON-LD
`tool`; notes have no dedicated Recipe structured-data property and remain
rendered/searchable text only.

Recipe details also render every provided preparation, cooking, rest, total,
and custom duration in normal and print views. Original duration text and custom
labels are preserved; missing durations are not calculated or invented, and
serving scaling does not change cooking times.

## Inspect and validate

Print the human-readable catalog report:

```sh
npm run recipes -- report
```

Use `--json` for deterministic machine-readable output. The report includes
exact filenames, canonical paths, schema versions, provenance, translation
groups/gaps, ungrouped records, and a field-usage classification:

- `published` affects rendered pages, navigation, routes, or search;
- `structured-data` affects Recipe JSON-LD or sitemap metadata;
- `provenance-only` preserves origin or migration interpretation.

Regenerate the checked-in IDE schema after changing the persisted schema or
upgrading Zod's JSON Schema generator:

```sh
npm run recipes -- schema --write
npm run recipes:publication-schema
```

Review the generated diff rather than weakening the stale-schema check.
Generator upgrades can change union representation, timestamp constraints, and
numeric bounds without changing any recipe record. Qualified timestamps use
RFC 3339 seconds (`T12:00:00Z`, not `T12:00Z`).

VS Code associates `content/schemas/recipe.schema.json` with all three recipe
locale folders and provisional export folders. The exact publication-index path
has its own strict IDE schema; a separate inventory schema describes externally
admitted original evidence. JSON Schema provides strict structural assistance, not complete
standalone publication validation. Its machine-readable
`x-runtime-invariants` array enumerates checks that require repository runtime
logic:

- `recipe-slug-path-and-filename-safety`;
- `category-slug-path-safety`;
- `quantity-range-order`;
- `redirect-route-closure`;
- `recipe-media-path-safety`;
- `wordpress-managed-media-identity`;
- `recipe-media-reference-closure`;
- `authored-id-source-match`;
- `authored-timestamp-order`;
- `catalog-record-and-file-closure`;
- `wordpress-source-identity-and-route`;
- `normalized-display-text`.

The schema structurally distinguishes exact, range, and unparsed quantities and
rejects lossy combinations. `recipes check` additionally enforces the runtime
invariants above, cross-record uniqueness, translation locale closure,
redirect conflicts/cycles, category identity, and media references.

Before committing any direct content edit:

```sh
npm run recipes -- check
npm run check
npm run build:ci
```

`recipes check` is read-only. It rejects malformed or unknown fields,
noncanonical formatting, invalid runtime behavior, and stale generated schema;
it does not rewrite a record.

## Deferred maintenance commands

The next stacked layer should add reviewable, URL-safe commands for:

- move/rename with automatic preservation of the old canonical URL;
- translation link/unlink plus durable intentional-missing metadata;
- provenance locks and explicit acceptance of source corrections;
- generalized lossless formatting writes and any required multi-file rollback.

Raw WordPress HTML sidecars and a Git-backed browser editor remain separate
decisions. No CMS has been selected.
