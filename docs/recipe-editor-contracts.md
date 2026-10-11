# Recipe editor contracts and publication feasibility

This is the local M0/B1 contract for a future private browser editor covering
**existing and new recipes**, private drafts, per-recipe history/restore, and
Mom's content-only self-publication without per-recipe approval by Alex.
It specifies implementation boundaries; it does not activate an editor,
change a schema, grant standing publishing authority, or authorize services.
The separately owner-authorized [M2/B2 local proof](private-recipe-editor.md)
implements an exploratory French-default form/history/restore/simulation using
synthetic fixtures only. It does not activate public recipes or a real service.

The public site remains Next.js static export. No public API route, Server
Action, request-time backend, contact service, or email-link substitute is
introduced. Original v1 recipes stay frozen, but are **not excluded from
editing**: edits will publish complete separate exports.

## Status and decision boundary

| Decision | Local contract result |
| --- | --- |
| D1: storage/identity | Separate closed export tree, explicit index, digest-bound originals, exactly one effective recipe, monotonic activation. |
| D2: expanded v2 | Provisional strict imported/new branches implemented; existing authored semantics and complete original-corpus no-op consumer equivalence are exercised by local executable proof. No activation. |
| D3: raw/parsed pairs | Reviewed-base-relative validation; unchanged pairs lossless, changed pairs coherent or explicitly unparsed. |
| D4: revisions/authority | Private revision CAS; protected-main export authority; verified-live authority separate; restore creates a new revision. |
| D5: media | Exact current delivery, justified retained evidence, private uploads; reference-preserving first pilot. |
| D6: enforcement | Concrete external required-App-check/checkpoint-admission design is supported by documented GitHub primitives and owner-ratified for local proof only. Real standing authority and operational controls are neither granted nor configured/capability-tested. |

**M1 local implementation has been released by the coordinator**, not blocked
by absent future App installation or reviewer access. On October 4,
2026 the owner selected the independent-validator design for the local proof:
the external, candidate-independent required check and independently reviewed
application-checkpoint admission described below. No further owner choice on
that local architecture is pending. If contract assessment finds a material
enforcement gap, return to M0; do not substitute a
service-only allowlist, blanket bypass, external content bundle, or Alex's
per-recipe approval. The provisional expanded schema, converter, explicit resolver,
editing helpers, media partitions and offline policy are implemented separately
from this contract. The separately invoked local proof UI is outside the public
app; no runtime catalog activation is implemented.

The later capability experiment is separate: it needs authorization for a
scratch repository and its settings before M3. Documented design feasibility
does not stand in for that experiment or live readiness.
The owner's ratification accepts a design basis for local M1 proof only.
Real standing publisher delegation, checkpoint-store operation,
App provisioning/settings and deployment remain later, distinct approvals.

Read [content maintenance](../content/README.md),
[family maintenance](family-maintenance.md),
[repository operations](repository-operations.md),
[migration operations](migration-operations.md),
[release operations](release-operations.md),
[deployment](deployment.md), and
[family testing](azure-family-test.md) for the current operational contracts.
This future layer does not bypass them. The separate instruction-reconciliation
layer owns changes to the shared contract and operational guides.

## Evidence baseline

Inspection on October 4, 2026 used the maintained public fork
`AlexDelepine/MyCafeGourmand`, refreshed `origin/main`, at
`b34000712b2606edbf2010a08a753fb4b1a4d54b`. The clean topic branch required
no fast-forward. This is not upstream `cndelepine/MyCafeGourmand`; dependency
updates and infrastructure consolidation are separate scopes.

The approved R1 plan was read and verified privately.
Private plan/review artifacts are not copied into this repository.

Fresh read-only JSON inspection, not an execution of application validators:

| Observed property | Records |
| --- | ---: |
| Total, all schema v1 | 522 |
| EN / FR / RU | 162 / 172 / 188 |
| Media / step photos | 522 / 471 |
| Equipment field present / nonempty / empty | 198 / 1 / 197 |
| Nutrition present | 21 |
| Advanced servings object present | 166 |
| Advanced servings enabled `false` / `true` | 522 / 0 |
| Editorial content non-null / excerpt non-null | 522 / 79 |
| SEO non-null / real v2 records | 0 / 0 |

Equipment is absent in 324 records, nutrition in 501, and advanced servings
in 356. Presence is not equivalent to populated content. In particular, the
earlier statement that 198 recipes "have equipment" must not be interpreted
as 198 nonempty equipment lists.

The original byte-inventory aggregate is
`d57c4bce1828ad305e33c1c92fb75db57c2cd040b55ae4c1e9a58d83eb04b190`.
Its construction is SHA-256 over rows
`repository-relative-path + NUL + lowercase SHA-256(file bytes) + LF`,
in locale order `en, fr, ru`, with filenames sorted by JavaScript's default
code-unit ordering within each locale. This aggregate is evidence, **not**
the complete per-record trusted inventory needed by M1. M1 must generate
and independently compare every path/ID/digest at the reviewed checkpoint.
Counts are baseline observations, not permanent catalog constants.

### Actual consumers that constrain storage

| Surface | Current implementation and consequence |
| --- | --- |
| Schema/loading | `src/content/schema.ts`, `catalog.ts`, `json-boundary.ts`: strict shapes, bounds, file identity, raw-Unicode filename closure; normalized records are not storage. |
| Identity/legacy routes | `catalog.ts`: WordPress identity and unique source-route checks currently branch on `source.system`; the new guard must instead anchor imported identity in the original digest inventory. |
| Categories | `categories.ts`: editorial scope plus taxonomy `category`, source term IDs, source slug and locale determine membership/identity; version-2 handling currently rejects WordPress category IDs. |
| Recipe/print | `src/components/recipe-view.tsx`, `recipe-scaling.tsx`: first taxonomy's name is the recipe eyebrow; group source indexes enter instruction heading anchors and React keys; notes/equipment/times/images are rendered. Print uses the same recipe DOM and print styling. |
| Scaling | `src/lib/scale-quantity.ts`: 1x uses raw text; 2x/3x use numeric quantities, units, name/plural/notes. Stale pairs cause visible contradictions. |
| Structured data | `src/lib/recipe-structured-data.ts`: all `category` taxonomy names in order, ingredients' raw text, step text/photos, tools, servings raw, parsed prep/cook/total, nutrition, source-based dates. Rest/custom durations are rendered but not emitted as invented JSON-LD properties. |
| Search/cards | `src/lib/recipe-search.ts`, `recipe-catalog-data.ts`, `recipe-search-index.ts`: all taxonomy type/name/slug strings, ingredient/group/step text, equipment, notes, hero metadata and category links matter. |
| Dates/sitemap | `recipe-dates.ts`, `src/lib/site-map.ts`: v1 uses source recipe dates, not editorial dates; sitemap uses modified then published date and hero images. |
| Media closure/output | `schema.ts`, `media-manifest.ts`, `validation.ts`, `scripts/validate-release-media-output.ts`: exact record references, exact manifest references and output seen-key coverage are coupled. |
| Field report/IDE schema | `recipe-field-usage.ts`, `scripts/recipes/schema-output.ts`, `content/schemas/recipe.schema.json`: existing broad usage labels are not exhaustive editor preservation rules. |

Observed taxonomy kinds include editorial `category`, `course`, `ingredient`,
`post_tag`, `wpurp_keyword`, and recipe `wprm_course`, `wprm_cuisine`,
`wprm_equipment`, `wprm_ingredient`, `wprm_ingredient_unit`, `wprm_keyword`.
Replacing all taxonomies with categories is not a lossless conversion.

## D1: closed storage, activation, original-derived invariants

Contract paths, not directories to create during M0:

```text
content/recipes/<locale>/<slug>.json            frozen original v1 bytes
content/published-recipes/<locale>/<slug>.json  complete public expanded-v2 export
content/recipe-publication-index.json          explicit effective selection
```

Each tree permits only its reviewed locale directories and bounded regular
JSON files, with no symlinks, nested directories, temporary files, private
drafts, or unknown entries. Preserve existing UTF-8/LF/formatting, strict JSON,
depth/string/file/array limits, filename/locale/slug checks, portable case and
encoding checks. The index is outside both locale trees. An export tree absent
before integration is not itself evidence of activation.

The strict index uses `schemaVersion: 1`,
`kind: "recipe-publication-index"` and a bounded `entries` array, with no
unknown fields. It has a sorted, unique entry for every logical recipe.
An entry binds `id`, `locale`, `slug`, `state`, and `origin` (imported origin or
`null` for a new recipe). `state: "original"` selects only its trusted original;
`state: "export"` additionally requires `path`, `sha256`, and an opaque
`revisionId`. No draft identity, editor email, display name, or private audit
metadata goes in the index. Sorting is by locale and logical ID, using code-unit
ordering; digest calculation uses canonical two-space JSON plus a final LF.
Index schema version is distinct from recipe schema version and revision IDs.

Resolver and guard requirements:

1. Load both complete bounded trees, the index, and the trusted original
   inventory. Verify every original byte digest before selecting anything.
2. An imported export's immutable `origin {schemaVersion: 1, id, path, sha256}`
   must match exactly one trusted original, with the same logical per-locale
   ID, locale and translation-group identity. Do not apply the authored UUID
   rule to imported IDs.
3. Select exactly one effective standalone record per indexed logical ID.
   Reject missing, invalid, mismatched, duplicate or unindexed exports, unknown
   originals, and unmatched original index entries. Do not deep-merge, choose
   by timestamp, or fall back to an original when an activated export fails.
4. Relative to the trusted prior accepted main index, `export` cannot become
   `original`, disappear, or be deleted. New recipes cannot be unpublished by
   index removal. Restoring old/original wording publishes another export.
   Index/export changes land atomically in one Git tree/commit.
5. Bound each physical tree separately and enforce existing 1,024 total /
   512-per-locale limits on the **effective** catalog. Do not count originals
   plus their replacements as two effective recipes or raise limits to mask
   duplicate resolution.

M1 must produce a trusted original inventory containing path, exact-byte SHA-256,
logical ID, locale, translation group, canonical ownership, every approved
`redirectFrom` spelling, and source-route attribution. Derive the uniquely
attributable WordPress route using the original editorial post ID/source slug
and locale prefix, across the **full original catalog**; shared source parents
remain ambiguous and receive no invented owner.

Routine exports must preserve current canonical slug/path, translation identity,
every approved legacy source and its owner. Validate both exact source spelling
and normalized path/collision semantics with `src/content/url-path.ts`.
Expected legacy coverage must come from the trusted inventory **and** current
accepted ownership, not only from mutable exports or their generated manifest.
An attacker dropping a route from both export and manifest must still fail.
These checks apply with or without a WordPress `source.system` discriminator.
Original-backed exports cannot impersonate new recipes to escape the checks.
Editorial/gallery/reserved paths, sitemap policy, output collisions and cycles
remain in complete prospective-catalog validation.

Title changes do not rename URLs. New source-neutral recipes keep genuine
`authored:recipe:<UUID>` identity and the existing authored `source.recordId`
relationship; no WordPress provenance is fabricated. New recipes start
ungrouped, image-free, using approved existing locale categories. A stable
address is proposed once by a separately tested deterministic helper using
existing validators; `url-path.ts` is not already a slug generator.
Deletes/unpublishes, moves and translation changes remain B6/policy work.

## D2: standalone expanded v2 and exhaustive preservation map

Recommend a strict expansion of v2, not saving `RecipeRecord` normalization
output. Existing image-free v2 documents must retain their meaning and remain
readable without rewriting absent optional fields to `null` or defaults.
Use an explicit imported/new union:

- Imported: exact original ID, immutable non-null `origin`, complete effective
  content, ordered taxonomies, preserved editorial HTML, public dates, media
  and all supported recipe fields. A proposed `source: {system: "imported"}`
  identifies the working document, not a new WordPress source record. Original
  source facts live in the immutable origin document. No authored UUID required.
- New: existing authored source/ID rules, no imported origin (legacy authored
  documents may omit it; expanded new exports use `origin: null`), current
  image-free content meaning and factual publication dates.

The adapter must resolve this union explicitly, not route imported v2 through
the current image-free authored normalizer. Imported exports retain category
source identities where effective, rather than using the current
`schemaVersion === 2` category shortcut. New category lists remain the existing
authoring shape; any derived runtime taxonomy is deliberate and nonpersistent.
There must not be competing category lists and taxonomies with disagreeing
membership. For imported documents the ordered taxonomy list is authoritative.

If M1 finds the union cannot extend v2 while preserving existing v2
schema/fixture semantics, return for a version decision before UI work.
This document specifies compatibility obligations, not a passing round trip.

### Classification rules

**E** = editable supported content; editing still requires field validation.
**H** = effective but hidden/locked in the first ordinary form, carried in every
standalone export (including public behavior, preservation or safety facts).
**O** = origin-only; byte-preserved in v1 and available through origin/history,
not required as mutable duplicate provenance in the export.

Classification is about future storage/edit authority, not just whether a
React component prints a field. Required containers inherit their children's
rules; preserve array order, absent/null/empty distinctions and numeric union
variants. H fields cannot silently disappear on save. E does not grant real
publication, ingest, or route-mutation authority.

The following covers every v1 schema field, including optional fields not
populated in this corpus. `[]` means every array element; grouped paths enumerate
each named leaf, not arbitrary wildcard fields.

| Actual v1 path(s) | Class | Required expanded-export treatment / current consumer |
| --- | --- | --- |
| `schemaVersion`, `kind` | H | Export version becomes 2; kind remains recipe. Original version remains in origin. Both are validated discriminators. |
| `id`, `locale`, `translationGroupId`, `slug` | H | Preserve imported logical identity, translations and routes verbatim; catalog, navigation, language alternates, metadata. |
| `source.system`, `source.postId`, `source.recipeId`, `source.postType`, `source.plugin`, `source.sourceSlug` | O | Keep original facts in digest-bound origin; extract independent identity constraints before dropping duplicate provenance. |
| `source.createdAt`, `source.modifiedAt` | H | Project exactly to initial `publishedAt`, `modifiedAt`; JSON-LD/sitemap. Preserve `null`. |
| `source.editorialPostId`, `source.editorialSourceSlug` | O | Original-derived unique source-route ownership is mandatory independently of effective source discriminator. |
| `source.editorialPostType`, `source.editorialCreatedAt`, `source.editorialModifiedAt`, `source.wprmType`, `source.wprmTypePresent` | O | Source interpretation evidence; do not substitute editorial dates for recipe publication dates. |
| `redirectFrom[]` | H | Exact approved entries/ownership locked; original-inventory coverage plus current accepted routes. |
| `title`, `description` | E | Plain validated text; render, search, metadata/JSON-LD. |
| `editorial.content`, `editorial.excerpt` | H | Preserve exact HTML/text/null in export and history. Currently not rendered; never inject raw HTML into the form preview or page. |
| `taxonomies[].scope`, `taxonomies[].taxonomy` | H | Preserve every taxonomy type and order; scope/type gate categories; type is search input. |
| `taxonomies[].name`, `taxonomies[].slug` | H | Preserve all non-category entries and order: first name is eyebrow, all are searchable, every `category` name feeds JSON-LD. |
| Editorial-category membership in `taxonomies[]` | E | Select existing locale catalog identities only; retain source name/slug/IDs and deliberate insertion order. Do not reorder remaining taxonomies. Preview any first-taxonomy/eyebrow change. |
| `taxonomies[].sourceId`, `taxonomies[].sourceTaxonomyId` for editorial categories | H | Category identity/consistency and mixed catalog joins currently require both; retain exact original IDs. |
| `taxonomies[].sourceId`, `taxonomies[].sourceTaxonomyId` for other taxonomies | O | No runtime identity consumer found; retain original evidence, preserve effective scope/type/name/slug. |
| `recipe.notes` | E | Normal/print/search text, not a guessed structured-data property. |
| `recipe.servings.raw`, `.value`, `.min`, `.max`, `.unit`, `.scalable` | E | Preserve exact/range/unparsed variants; D3 pair validation, render/scaling/yield. Range is schema-supported even when absent in current servings. |
| `recipe.servingsAdvancedEnabled` | H | Preserve optional/null/false/true exactly; currently no rendering/scaling consumer. Do not infer enabled from object presence. |
| `recipe.servingsAdvanced.diameter`, `.height`, `.length`, `.shape`, `.unit`, `.width` | H | Preserve optional/null/object and every dimension; no current public consumer. Future advanced controls need separate proof. |
| `recipe.nutrition.calories.raw`, `.value`, `recipe.nutrition.servingSize.raw`, `.value`, `recipe.nutrition.servingUnit` | H | Preserve complete optional/null structure; numeric calories and raw serving size/unit affect JSON-LD. Expose editing only with D3 controls/proof, not form defaults. |
| `recipe.equipment[].name`, `.amount`, `.notes` | E | Preserve absence/null/empty distinction for imported lists; rendered/print/search/JSON-LD tools. |
| `recipe.equipment[].sourceIndex` | H | Preserve initial key behavior through a stable display index; no fabricated WordPress provenance for additions. |
| `recipe.equipment[].sourceId` | O | Migration evidence, no current display consumer; do not fabricate IDs for new equipment. |
| `recipe.times.prep.raw`, `.minutes`, `recipe.times.cook.raw`, `.minutes` | E | Paired duration; normal/print and JSON-LD. |
| `recipe.times.rest.raw`, `.minutes`, `recipe.times.total.raw`, `.minutes` | E | Paired duration; total affects JSON-LD; rest is not emitted as a fabricated property. |
| `recipe.times.custom.label`, `recipe.times.custom.duration.raw`, `.minutes` | E | Label/raw/minutes preserved; normal/print; no invented structured-data field. |
| `recipe.heroMediaId` | H | Reference-preserving pilot; image/card/sitemap/JSON-LD identity. Removal/replacement requires D5 evidence, byte ingest B5. |
| `recipe.ingredientGroups[].name` | E | Group headings/search; nullable, order retained. |
| `recipe.ingredientGroups[].sourceIndex` | H | Stable display index for existing keys; array order remains authoritative. |
| `recipe.ingredientGroups[].items[].sourceIndex` | H | Stable display key, not author-assigned migration provenance. |
| `recipe.ingredientGroups[].items[].raw`, `.name`, `.pluralName`, `.notes` | E | Raw at 1x/JSON-LD/search versus structured wording at scale; plural is optional, not invented. D3 validates the whole pair. |
| `recipe.ingredientGroups[].items[].quantity.raw`, `.value`, `.min`, `.max`, `.unit`, `.scalable` | E | Nullable quantity plus exact/range/unparsed union; D3 numeric coherence. |
| `recipe.instructionGroups[].name` | E | Group heading/search and order. |
| `recipe.instructionGroups[].sourceIndex` | H | Preserve initial `instruction-group-<index>-<array-position>` anchors; do not compact original indexes during a no-op conversion. |
| `recipe.instructionGroups[].steps[].sourceIndex` | H | Preserve display keys; additions get deterministic unique display indexes, not source IDs. |
| `recipe.instructionGroups[].steps[].text` | E | Normal/print/search/HowToStep; deleting a photographed step is a reference removal gated by D5. |
| `recipe.instructionGroups[].steps[].mediaId` | H | Reference-preserving first pilot; exact media resolution in page/JSON-LD. |
| `media[].id`, `media[].sourceId`, `media[].path` | H | Record closure, managed attachment identity, canonical namespace, current/master object validation; not merely provenance. |
| `media[].alt` | E | Preserve explicit null and real supplied text; no filename-generated description. |
| `media[].width`, `media[].height` | H | Preserve measured metadata/null and current image behavior; never infer fake dimensions. |
| `seo.title`, `seo.description` | E | Nullable SEO object/text; metadata consumers even though current corpus has only `seo: null`. |

Stable display indexes are an explicit expanded-storage/adapter requirement:
copy imported source indexes into hidden display indexes; new entries allocate
noncolliding indexes without relabeling existing entries. The WordPress source
indexes themselves remain in the original. The M1 projection must prove
unchanged keys/anchors; a blanket "sourceIndex is provenance-only" deletion
is insufficient. Container presence and optional `pluralName`, nutrition,
equipment, advanced fields, and `seo` must survive opening/saving unchanged.

## D3: publish-time raw/parsed consistency and dates

Validation compares the selected private revision against its exact reviewed
base document/digest, not against a newly normalized or reparsed baseline.
Track nested item identity privately so reorder cannot make a changed pair look
untouched. A new item is always changed. An export-side private base assertion
is verified by the trusted guard, not trusted from a browser flag.

| Pair | Unchanged | Changed/new |
| --- | --- | --- |
| Ingredient full raw plus quantity raw/numbers/unit/scalable and name/plural/notes | Preserve exact text, union, optional absence, null and order; no reparsing. | A demonstrated locale-aware deterministic parser/serializer must establish coherence of the whole tuple. Otherwise preserve the new raw wording, use `quantity: null` or a numeric-free unparsed quantity with `scalable: false`, and do not retain old numeric fields. |
| Servings raw/value or range/unit/scalable | Exact existing union, no coercion. | Coherent parsed union, or numeric-free `scalable: false` with new raw wording. |
| Every duration raw/minutes, including custom | Exact pair/null. | Proven parser/serializer correspondence, or new raw with `minutes: null`; never old minutes behind new text. |
| Nutrition amount raw/value and serving unit | Exact optional/null/raw/value. | Proven correspondence or omit numeric `value` for explicitly unparsed text. `null`, zero and absent remain distinct; never use zero as unknown. |

The ordinary M1 publication lane additionally locks the complete existing hidden
nutrition container, including presence, null, amounts and serving unit, against
the accepted imported or authored base. D3 coherence helpers alone do not grant
advanced editing authority; later nutrition controls require separately reviewed
authority/proof. Legitimate title or ingredient edits retain nutrition verbatim.

Turning scalability off while retaining a stale numeric value is **not**
unparsed. Structured edits to name/unit/plural/notes must also update ingredient
raw coherently; numeric-only changes must update both raw layers. Text-first
unparsed fallback retains real text and gives a plain-language notice, not
guesswork. For an entirely unparsed ingredient, retain the exact new full raw
text, set quantity to null, use that same text as the noninterpreted name, omit
plural and clear notes rather than retain stale structured wording. For an
unparsed quantity/serving, clear unsupported structured unit as well as numbers.
These are explicit raw-only representations, not inferred ingredient names.
Unsupported edits block Publish with field-level messages when no lossless
unparsed representation is possible. Private incomplete drafts may still save.
Preview original and selected revision at 1x/2x/3x, print and JSON-LD;
do not scale times, equipment or nutrition as an incidental feature.

Public imported dates initialize from the exact current source recipe dates.
Draft saves, history imports, schema conversion and no-op round trips do not
change them. A factual accepted content publication sets `modifiedAt` once at
public-export acceptance, while preserving the first `publishedAt`; a new
recipe gets a factual first-publication timestamp. Failed pre-export attempts
do not create a public date. A later deployment failure does not erase the
already factual public export/date. Retry of the same accepted export does not
advance it. Restoration publication is a new modification, not backdating the
site to a historical revision's modified date. Where original dates are null,
do not invent past dates; future factual publication supplies only known facts.

## D4: private drafts/history, authoritative Git and verified live

Private bounded revision envelopes carry stable opaque revision ID, recipe ID,
parent/base revision ID, exact content digest, base public commit/blob/digest,
schema version, factual save time and private audit metadata. They may hold
incomplete field values and validation errors; incomplete envelopes are never
catalog documents, build inputs, or public branches. Publishing takes an exact
immutable selected revision, not the editor's mutable latest draft.

Save uses CAS on the expected revision/digest. A stale tab fails explicitly
without overwriting either version; the conflicting revision remains recoverable.
History includes the original and actual published snapshots. Import authorized
out-of-band Git changes using real repository/commit/tree/blob identifiers plus
SHA-256 of exact bytes; Git object SHA and byte SHA-256 are different facts.
An imported Git publication updates public-base tracking, not silently merges
into an in-progress draft. Git on protected main is the only public export
authority, not a competing "published" row in the private database.

Restore copies editable content into a **new draft** with a new parent/base CAS.
Retain **current** ID, locale, origin, canonical/legacy route ownership and
translation-group identity; retain current factual public-date policy.
Historical content is not permission to resurrect old routing metadata.
Preserve selected hidden effective fields under the current schema, using a
versioned lossless adapter or an explicit unsupported-restore error.
Old photos must resolve to retained exact bytes, or restore fails actionably.
No original overwrite, index deactivation, silent format downgrade or purge.

History reads use opaque cursor pagination (default 25, maximum 100 revisions),
bounded revision/document sizes and permission checks per recipe. Portable
private export includes versioned envelopes, ordered parent links, raw content,
absent/null distinctions, all byte digests, Git bindings and retained-media
references. Before M3, drill export -> separate private empty store -> import ->
history/view/restore with exact digest equality, pagination, stale CAS and
original/current public-base reconciliation. No automatic history/media purge
or private cleanup is authorized.

Public-export, build and live status are separate:

| State | Evidence required / truthful UI |
| --- | --- |
| Private draft / validation blocked | Saved revision/CAS; no public disclosure or claim of publication. |
| Queued | Durable request ID and selected immutable revision; not live. |
| Publicly exported | Actual protected-main commit/blob/index digests; exports are public even if every later stage fails. |
| Building / artifact validated | Bound trusted code/catalog/target build and exact output digest; not deployed. |
| Deploying | Authorized serialized upload started; do not claim old live bytes remain untouched. |
| Failed / live unverified | Failure phase and preserved export/artifact facts; upload or verification ambiguity is not "unchanged". |
| Verified live | Exact accepted target artifact, required live checks and durable receipt; only now show Published on the website. |

Retain last verified release separately from last exported revision. A failed
new live check cannot erase public Git disclosure or move the last-verified
pointer. Rollback uses retained exact verified bytes under separate authority,
not a rebuild or recipe deactivation.

## D5: current media, retention and private uploads

Keep the original authenticated WordPress manifests/upload-plan evidence
unchanged; they are not rewritten into current-reference subsets.
Define three partitions before any destructive reference edit:

| Partition | Closure and authority |
| --- | --- |
| Verified master facts and original/history retention | Immutable key/byte SHA-256/size/MIME/dimensions plus specific original or revision justification. Original public facts are distinct from private history/audit metadata. Never a blanket orphan exemption. |
| Current-public delivery | Deterministic exact subset referenced by the effective catalog, derived from verified master facts; only this delivery subset feeds rendering and output seen-key coverage. |
| Private draft uploads | Private byte store/references, never public manifest/build/Git inputs; B5 authorization needed for new ingest/public upload. |

Imported record references must equal its media asset set. Current recipe
delivery plus unchanged editorial/gallery delivery must exactly match catalog
references. Master/retention closure must justify every retained key and prove
every current key exists with the same bytes. Output HTML/CSS/JS/JSON-LD/Flight
scans must observe every **current delivery** key and reject unapproved keys,
without requiring retained-only originals/history objects to be rendered.
Update record closure, master/current manifest closure and output seen-key
checks **together** in M1; current validators cannot just accept extra objects.

The initial content-lane allowlist excludes manifests. Trusted code derives
the current delivery subset from immutable master facts and effective records;
it cannot accept new media keys supplied by a content export. Versioning master
facts/partition validators belongs to the independent code/policy lane.
Private history justification must not be put in public artifact metadata.

First activation/pilot preserves every original photo reference. Text edits
preserving references are not destructive. Removal/replacement of any hero or
step reference, including removing a photographed step or its last reference,
waits for partition closure, portable history restoration and real retained-byte
recovery evidence. Before then Publish gives a field-level restriction; private
draft saves do not delete objects. Local indexes alone do not prove remote Blob
retention controls or restore availability. New byte ingest is B5; no upload,
retention-setting change or deletion is performed here.

Family authentication protects family pages, **not public Blob object URLs**
or JSON in the public Git repository. Preview/save stays private/local/in-editor,
never an SWA staging site or public branch. Confirm every disclosure venue on
future Publish; a failed deployment cannot undo a public export.

## D6: concrete candidate-independent enforcement design

### Read-only live policy observations

Explicit `gh api` GETs against `AlexDelepine/MyCafeGourmand` observed:

| Scope | October 4, 2026 result |
| --- | --- |
| Repository | Public, default `main`, parent `cndelepine/MyCafeGourmand`; authenticated inspection has admin access (not authorization to mutate). |
| Main | PR required, general approvals 0, code-owner reviews false, stale dismissal true, last-push approval false, resolved conversations required. |
| Checks | Strict/up-to-date `Validate on Linux`, `Validate Windows launcher`, `Analyze JavaScript and TypeScript`, each bound to Actions App ID 15368. |
| Safety | Administrators enforced; force pushes/deletion false; no returned rulesets. |
| Review capacity | One collaborator, role admin; no independent reviewer currently established. No checked-in CODEOWNERS at any of GitHub's three locations. |
| Family environment | Only `family-test` returned, branch-policy rule, custom branch policies, exactly `main` of type `branch`; no required reviewer rule returned. |

Read-only endpoints were repository metadata, main protection, rulesets with
parents, collaborator roles, environments and family deployment-branch policies.
No credential/secret values or family identities were read. REST does not prove
the environment UI's administrator-bypass setting.

The three existing workflows use candidate-context `pull_request`/merge-group
checks. An Actions-app binding proves check issuer, not which workflow/code
generated the result. Candidate code can change workflow/script bytes or add
an identically named Actions job. These checks remain required, but **are not
the new authoritative publishing guard**.

### Alternatives assessed, not silently selected

| Mechanism | Evidence / feasibility disposition |
| --- | --- |
| Repository Contents token restricted to paths | GitHub documents repository/resource permissions, not a general native path-scoped Contents write token. Do not rely on this. Service restrictions alone are insufficient. |
| Zero general approvals plus required CODEOWNERS on noncontent | Official API documents independent count/code-owner flags, accepts count 0, and code-owner docs show unowned exceptions and base-branch ownership. That alone does not demonstrate the combined zero-count enforcement semantics. No such setting is live here. Treat as **unproven**, not the chosen enforcement dependency. |
| Base/default-context Actions guard | `pull_request_target` documents trusted default-branch context, but Actions-app-bound check names do not uniquely authenticate that workflow. Never execute candidate code, reuse its caches, or give it a check credential. Requires additional trusted issuer/provenance architecture; not accepted merely by adding this trigger. |
| Distinct external required GitHub App check | GitHub documents required checks bound to a specific App and App-only check-run creation for a specific commit. Separating its execution/credential from candidate code supplies a concrete enforceable issuer boundary; **owner-ratified design for local proof only**. |

The recommendation is an enforcement **architecture**, not a selected App,
provider, auth system, host, account, installation or paid service.

### Recommended trust and review mechanism

Use one distinct validator App identity for a required check named, provisionally,
`Recipe publication policy`. Administrator setup must bind that context to the
**actual installed validator App ID**, never any source or Actions ID 15368.
Keep all three existing strict checks, PR/conversation/admin protections and
owner-only deployment guards. Give neither writer nor validator any bypass.
Do not enable a global last-push/general-approval requirement that would
reintroduce per-recipe human approval in this lane.

Separate trust domains:

| Principal | Required boundary |
| --- | --- |
| Private content writer | Future approved server-side authentication; Contents/PR permissions for this repository only; no Checks write, administration, workflow or deployment authority. Token is not natively path-scoped; branch enforcement is mandatory. |
| Validator App | Checks write, repository contents/PR read, metadata read as needed; no Contents write, review submission/dismissal, administration or deployment credentials. Its check-signing credential never enters this repository's Actions jobs or candidate workspace. |
| Independently reviewed validator implementation/policy | Immutable version/digest and dependency lock outside candidate control, with separate reviewed promotion. No mutable import of candidate workflow/script/package/schema, cache or executable bytes. |
| Application checkpoint admission | Durable, digest-bound acceptance of repository, complete noncontent tree, original inventory, schemas/validators and allowed fields/paths, approved by owner and an independent authorized human code reviewer. Neither author, writer service, nor last pusher supplies that independent approval. |

Checkpoint admission is the concrete **code-review lane**. Before any changed
noncontent bytes can receive a passing policy check, independently review that
exact prospective tree, record the approval against its digest in the trusted
policy store, and promote a new checkpoint through the separately controlled
admission mechanism. Candidate PR labels, JSON, commit messages, stale review
counts or a green candidate CI job cannot admit a checkpoint. Code-review
attestations bind exact bytes; changes need a new review/admission, not an old
approval on a nearby commit. Reviewer eligibility and owner approval are trusted
policy, not lists editable in the candidate.

GitHub's review API exposes review ID, state, submitting user and `commit_id`;
the admission procedure must verify the actual submitted non-dismissed approval
for the exact reviewed head, permission/eligibility and independence, and
record a durable checkpoint acceptance. It must not mistake a COMMENT, PENDING,
REQUEST_CHANGES, self-review, bot approval or outdated commit for acceptance.
Record the reviewed base/tree as well as head. A rebased tree needs renewed
acceptance unless it is byte-identical under the expressly approved comparison.
The procedure for accepting/revoking checkpoints is administrator-owned and
must be explicitly ratified; it is not a mutable review flag inside the editor.
Code acceptance does not grant deployment, production or DNS authority.

The validator's decision algorithm runs for **every** candidate targeting main,
without trusting a writer-supplied lane label:

1. Resolve exact repository, protected base SHA, candidate head SHA and complete
   prospective merged tree. Exhaustively enumerate paths/modes/blob IDs;
   reject truncation or fetch bounded subtrees until complete. Do not rely on
   a capped changed-file list. Reject unsafe paths, symlinks, submodules,
   mode changes and ambiguous encodings in content paths.
2. Compare all bytes/modes outside the narrow export/index set against the
   currently admitted application checkpoint. Compare content changes against
   current accepted main, not just the author's claimed base.
3. If any noncontent bytes differ, enter the code-review lane: require an
   independently admitted checkpoint matching those exact prospective
   noncontent bytes. Do not convert review failure into a content-only success.
   Originals remain immutable even after ordinary code review; source-correction
   or migration policy changes require their own explicit scope.
4. In the content-only lane, permit only regular canonical
   `content/published-recipes/en/<slug>.json`,
   `content/published-recipes/fr/<slug>.json`,
   `content/published-recipes/ru/<slug>.json`, and the exact
   `content/recipe-publication-index.json`. The apparent pattern is reduced to
   validated exact candidate paths; no arbitrary depth or `content/**`.
   Other recipe exports must remain unchanged except the deterministically
   regenerated index. Ordinary publication selects one recipe revision.
5. Run checkpoint code against data-only candidate exports and the complete
   prospective catalog: strict schema/bounds, immutable original bytes,
   original-derived identities/legacy ownership, current locked routes and
   translations, changed-pair coherence, monotonic prior activation, approved
   categories/media, exact closure and public-only fields. Never execute raw
   editorial HTML or load candidate JavaScript/package hooks to validate JSON.
   Verify an authorized immutable publication-ledger receipt binding the
   selected revision, content/export digests and expected same-recipe public
   base; an opaque ID or claimed browser approval alone is not authority.
   The checker receives only the necessary private receipt facts, not arbitrary
   draft/history contents or the private audit identity for public logs.
6. Bind a successful check receipt to repository, head/base/prospective tree,
   validator version, admitted code checkpoint, original/prior-index digests,
   complete catalog digest and selected public revision. Publish the check on
   the candidate commit used by branch enforcement; prove correct
   head/test-merge association in the capability experiment. Incomplete,
   unavailable, cancelled or unsupported validation is failure/pending, never
   skipped/neutral "success"; GitHub accepts skipped/neutral required checks.
7. Refresh head/base/checkpoint/policy immediately before acceptance; strict
   up-to-date requirements and expected-head merge CAS prevent accepting a
   different candidate. Revalidate after base movement. Any target mutation
   additionally uses the shared durable lease and prior-release CAS below.

Content-only edits do not require independent per-recipe code admission or
Alex's review: they use the already accepted checkpoint. All application,
workflow, configuration, lockfile, policy, inventory, manifest and documentation
changes are outside the content lane. Mixed changes cannot sneak code past the
check by adding an export.

Check-name spoofing from candidate Actions or the content writer is rejected
by the **different required App issuer**. Candidate files cannot update the
validator binary, its signing credential, trusted original inventory, admitted
checkpoint or standing policy. Credential compromise or a repository
administrator deliberately changing protections is outside the ordinary-writer
threat boundary and requires audit/revocation/recovery; do not claim code can
prevent administrator reconfiguration.

### Feasibility verdict and ratification scope

Documented GitHub primitives support the distinct-App required-check design;
it does not depend on native path tokens, CODEOWNERS/count-0 interaction,
an automatic human-review exemption, service-only filtering or a bypass.
The design relocates conditional code-review enforcement into the required
trusted check/checkpoint admission, **not** into the publishing writer.

The owner ratified independent checkpoint admission as the local proof's
enforcement design. The coordinator released local M1 work against this exact contract; no repeat
owner architecture choice is required. Independent assessment of the M1 code and
evidence remains a gate before the private editor layer. This ratification does not grant real standing authority or operate an
external admission store. A later proposal to require GitHub's native review
gate directly instead would reopen the design decision: the zero-general-
approval/CODEOWNERS combination remains unproven here and would need explicit
new evidence or an alternative, not an assumed exemption.
There is no claim that today's fork permits Mom publication or that an App has
been selected. Absence of installed controls/reviewer membership is a later
readiness gate, not by itself a design-feasibility failure.

### Separately authorized capability experiment before M3

Use a scratch repository, not settings changes to either real repository.
Verify this exact architecture end to end, record real App ID/check issuer and
head/merge association, and demonstrate:

- Content-only export/index changes merge with mandatory checks and no human
  recipe approval; writer cannot direct-push/bypass protected main.
- Noncontent and mixed changes fail absent independently admitted exact
  checkpoints; candidate changes to workflow/schema/guard/policy/CODEOWNERS
  cannot admit themselves. Code-review admission succeeds only with real
  independent eligible approval and correct exact digests.
- Same-named Actions jobs or another App/status cannot satisfy the required
  issuer; missing/failed checks block; the trusted checker never emits neutral
  or skipped results as a pass.
- Deleted/changed originals, lost legacy ownership, missing exports,
  deactivation, stale pairs, unapproved media, private fields, truncated
  enumeration and absent full-catalog validation all fail.
- Synchronization, dismissed/outdated reviews before checkpoint admission,
  base/head movement, retries and stale check receipts do not accept different
  bytes; checkpoint promotion/revocation has explicit recovery semantics.

Permission for this experiment, App creation/installation/credentials and
external settings is not granted by M0. Failed capability results return to
the design gate before M3, not a relaxed real-repository policy.

## Publication binding and shared mutation queue

The future request is an immutable private ledger record binding request ID,
selected private revision/content digest, same-recipe public base commit/blob,
approved code checkpoint/validator version, prospective full catalog/index
digest, exact repository/branch, exact approved family-test target/configuration,
and expected prior accepted target release/artifact digest.
Only opaque public revision identifiers enter public Git metadata; no private
editor identity or history. Server-side role checks distinguish Mom's
publisher role from ordinary family viewers.

Use a durable shared queue/lease with fencing tokens keyed by the **actual
target**, not repository/workflow names. All mutation lanes must participate:
future content publication, owner manual site/bootstrap upload, rollback and
authorized emergency operations. Cross-repository rebinding needs the same
queue and separate authorization. Manual lanes/owner guards are not changed
in M0; real publishing stays disabled until their participation is implemented
and approved. Workflow concurrency is defense in depth, not durable lossless
queue authority: current documentation allows pending cancellation and even
`queue: max` has a finite 100-pending limit.

On dequeue, reread accepted main/index and target release. If unrelated recipes
changed, preserve the selected private revision exactly, rebase onto accepted
content, regenerate the shared index deterministically, recompute full catalog
digests, and revalidate/rebuild. No lost edits or forced Mom resave. If the
selected recipe base changed, retain both versions and stop with a same-recipe
conflict. An independently accepted code checkpoint change requires revalidation
and rebuild at that checkpoint, not editing the private draft.

Lease/fence and expected-head/prior-release CAS apply before merge and upload;
after a crash, reconcile actual Git and target/artifact evidence before retrying.
Expired workers cannot mutate; indeterminate uploads remain live-unverified.
Record idempotent phase transitions and retain last verified artifact bytes.
Releasing the lease does not delete the ledger or any history/media.
Target access outside participating lanes must be controlled operationally;
a database lease cannot fence an independently held Azure deployment token.

The initial future target is the separately approved **family-test only**.
Existing owner-only dispatch restrictions remain until an explicitly reviewed
content-lane policy adds Mom authority. No production credentials, staging
approval bypass, production promotion, resource teardown or DNS action.

## M1 local proof and remaining acceptance boundary

The separate M1 implementation provides expanded v2 schemas, complete converter,
closed tree loading, explicit selection/original-inventory schemas, original-derived
route/translation identity enforcement, stable-index reviewed-base editing
validation, public-date acceptance helpers, media partitions and offline policy/CAS.
`npm run recipes:prove-publication` projects the refreshed original corpus in
memory; it does not activate real exports or rewrite originals. Its new private
machine report binds an explicit reviewed commit, every exact original byte digest,
the complete inventory, consumer projections and actual invoked validation results.
Use [the command and boundaries](../content/README.md#local-publication-foundation-proof).

Imported equipment source IDs stay in original evidence and do not enter new
equipment. Taxonomy source IDs are conservatively retained locked in the complete
export, including noncategory provenance-only IDs; no mutable WordPress provenance
is fabricated. This retention is not a change in edit authority. Existing authored
v2 fields retain optional absence/null semantics; optional display indexes,
nutrition and advanced servings support lossless future form adapters. Authored
media remains unavailable.

The real shared consumers compare exact normal markup, print article,
storage/optional presence, taxonomy order, indexes, scaling, structured data,
metadata, category/search/route/legacy/sitemap projections. No-op index sorting
does not reorder the effective catalog: resolution preserves locale/filename
ordering. Tests seed corruption rather than trusting a self-consistent generated
manifest. The full original corpus also runs through the offline policy's actual
resolver/media callback for one selected export in each locale. Whole checkpoint
bytes/modes are enumerated; App/reviewer/receipt/head/tree facts are deliberately
synthetic offline test authority, **not real GitHub checks, independent approval,
admitted M1 code, or created/merged candidates**.

Media partition code supports exact externally supplied retention/recovery
authorization for sanitized simulations. The provisional resolver itself stays
reference-preserving until live retained-byte recovery and portable history restore
are demonstrated under separate approval. The existing original-only release
scanner remains strict, with an explicit exact current-partition mode for future
integration. Private audit/revision evidence is not emitted into partitions or
public build inputs.

Every original is accounted for exactly once, and all exact-byte original
digests remain unchanged. Compare meaningful normal/print DOM text/order and
anchors, all taxonomies/eyebrow/category identity, media URLs/alt/dimensions,
1x/2x/3x scaling, equipment/nutrition/advanced/hidden storage, Recipe JSON-LD,
canonical/hreflang, route/legacy ownership, search cards/documents and sitemap
dates. Compare full catalog behavior, not one representative recipe.
Document narrowly excluded build IDs, hashed bundle names and Flight transport
noise; never normalize away public content, metadata, routes or asset changes.

Seed negative mutations into the comparison so it cannot pass vacuously:
dropped/reordered taxonomies, lost source indexes/anchors, absent/null/empty
changes, lost nutrition/advanced fields/equipment, dropped historical sources
from both export and manifest, changed origin digest, missing activated export,
deactivation, stale numeric pairs, photo removal, stale save/publication CAS,
unrelated queued edits, mixed code/content and spoofed guard results.
Use module-scope Node tests and extend existing suites, not dynamic nested tests.

A unique **sanitized** private draft canary must be absent from public exports,
Git refs, `out/`, `.deployment/`, search, sitemap, Flight and public logs.
Never put real private drafts in public branches as a privacy test.
M1 requires focused checks, pinned Node `.nvmrc`, `npm run check` and
`npm run build:ci`; the generated report records the actual executions. The
docs-only M0 commit did not execute them. A unique runtime-only sanitized incomplete
draft remains private while the optional checks/build run; the canary scanner also
has a seeded-leak negative test. No fixed canary or real unpublished source is stored
in Git.

M2 is a separately authorized private/local sanitized editor proof with
chosen Mom UI language, shared-renderer private preview, history/view/restore,
stale-tab recovery and visibly simulated Publish. The unassisted task script
must persist all intended edits with zero unintended loss before service
selection/integration. B5 byte ingest and B6 URLs/translations stay deferred.
No CMS/provider/auth/host is selected as an incidental contract decision.
Its [implementation and evidence boundaries](private-recipe-editor.md) keep
Mom's unassisted acceptance **UNPERFORMED** until the actual human session.

## Official GitHub evidence

Official documentation read for this assessment on October 4, 2026:

| Source | Claim actually supported / limit |
| --- | --- |
| [Protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) | Required checks can select an expected App; strict checks require up-to-date branches; admins can be enforced. Required successful/skipped/neutral conclusions are accepted, so the trusted guard must not skip. App binding alone does not identify a particular Actions workflow. |
| [Branch-protection REST API](https://docs.github.com/en/rest/branches/branch-protection#update-branch-protection) | Count 0 is supported; code-owner flag is separate; expected `checks[].app_id` is configurable; protection exists for public personal repositories. Does not prove count-0 plus CODEOWNERS conditional enforcement. Organization-only restrictions cannot be assumed on this personal fork. |
| [CODEOWNERS](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners) | Base-branch ownership, explicit write access, last matching pattern and empty-owner exceptions; protect CODEOWNERS itself. Syntax does not establish the zero-general-count interaction. |
| [Workflow events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request_target) | `pull_request` uses merge context; `pull_request_target` uses default-branch context and warns against running candidate code. Neither supplies unique Actions check provenance. |
| [Checks API](https://docs.github.com/en/rest/checks/runs#create-a-check-run) | App-created check runs attach to a specific commit and expose issuing App. Enables distinct required issuer outside candidate Actions; exact head/merge behavior still needs the scratch capability test. |
| [App permissions](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app) | Repository/resource permissions and least privilege; no general per-export Contents path permission is documented. Credential scope is not an export validator. |
| [Git trees API](https://docs.github.com/en/rest/git/trees#get-a-tree) | Modes/blob identities and truncation flag; incomplete recursive enumeration requires subtree reads, not assuming a complete allowlist check. |
| [PR reviews API](https://docs.github.com/en/rest/pulls/reviews#list-reviews-for-a-pull-request) | Chronological reviews, state/user/commit ID; usable evidence for exact independent checkpoint admission, not automatic authority from review count alone. |
| [Workflow concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) | Default pending replacement and bounded optional queue; not the shared durable publication ledger or a cross-repository target lock. |

These sources demonstrate available primitives, not an installed publisher,
administrator authorization, private-store round trip, full-corpus conversion,
Mom usability, media recovery, deployment acceptance or production readiness.
