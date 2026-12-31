# Private recipe editor: local M2/B2 proof

This is an **exploratory local harness**, not a deployed editor, production CMS
choice, authenticated service, or publisher. The owner authorized the local-only
prototype on October 11, 2026 with **French-default forms** and explicitly
simulated publication. It depends on the accepted M1 checkpoint
`386c61863efa8dac3c5735bc46bbc6deaaca735d`. M2 code remains a separate review
layer. The clean-copy stack is authorized for commits and review publication to
`cndelepine/MyCafeGourmand`; that does not authorize live recipe publishing,
settings, services or deployment.

Only deliberately synthetic EN/FR/RU recipes and two generated SVG illustrations
are used. No family recipe, WordPress backup, private migration input, original
media download, or actual export/index activation is an input. The public Next
application and its original-only recipe resolver are unchanged.

## Start and stop: technical administrator only

Use exactly Node **24.20.0** and the locked dependencies. From this checkout:

```sh
npm run editor:local -- \
  --state-dir /absolute/private/parent/new-editor-state \
  --port 4318
```

The parent must exist. The exact state directory must be outside every Git
checkout and public application directory, owned by the current user, with
permissions `0700`, and have no symlinks in its path. Startup creates only that
final directory and a `0600` SQLite database. It rejects unexpected files,
world/group-readable state, hard links, an unsupported store version, changed
fixture checkpoint, or inconsistent history instead of overwriting anything.
Database creation is exclusive; startup rechecks the private files before using
the database. Fixture images and styles are read through the same descriptor
that was checked for regular-file type, link count and size.
Unset public site/media/family deployment environment values first.

The listener binds only **`127.0.0.1`**. Open **`http://127.0.0.1:4318`**, not
`localhost` or a network hostname. Foreign Host/Origin, cross-site requests and
untrusted writes are rejected. No CORS or credentials are provided. Stop the
foreground command with **Ctrl+C**. Check servers are stopped by the proof runner;
this implementation does not leave a user preview running after review handoff.

Mom uses the browser only. The administrator is responsible for the startup,
private backup location and later review/launch. No hosting or account choice is
implicit. Loopback isolation is not authentication against other processes owned
by the local user; a trusted workstation and private state are required.

## Ordinary browser workflow

**Find a recipe → Edit → Save private draft → Preview → Publish (simulation)**.
French labels stay French when content is explicitly switched between EN/FR/RU;
there is no automatic translation. Cards can be searched by localized title,
description and approved category. Title edits never change an existing address.
A new image-free draft receives its address once from the real M1 address helper.

Forms expose title, description, notes, ingredients, quantities/units, optional
plural and notes, servings, all five time fields, steps and optional group
headings, equipment, existing category selection and existing author-supplied
image descriptions. IDs, provenance, JSON, null syntax, filenames and Git are not
ordinary controls. SEO/editorial/nutrition/advanced servings and ordered
noncategory taxonomies are protected, not arbitrary textareas. New categories,
uploads, delete/unpublish, URL moves and translation linking are unavailable.

Structured quantity edits use the shared whole-tuple serializers. Positive
decimals with `.` or `,` and bounded numeric ranges such as `1–2` are supported;
fractions or words are not guessed. Use **Texte libre** for unsupported wording:
ingredient raw text is retained exactly, stale quantity/plural/notes are cleared,
and it is explicitly non-scalable. Text-first durations retain raw text and use
unknown minutes; no `overnight → number` inference occurs. The French notice
explains the interpretation. Untouched wording and optional absence/null/empty
values stay exact.

The preview renders the actual shared **RecipeView**, Recipe JSON-LD, metadata
and scaling helpers. It is served by the separate loopback harness, not a Next
private route or public bundle. Its 1x/2x/3x controls call the real scaling
functions; times, equipment and nutrition are not scaled. Local SVG files are
served directly because there is no Next image optimization server in this
harness; shared RecipeView still uses `next/image`. Navigation cannot open a
real recipe/Git/Blob page and stays within the local form. Noindex is only
defense in depth, not the privacy boundary.

During an in-flight save, recovery, preview auto-save or other local request,
all form and selection/navigation-changing controls are disabled. A synchronous
request guard also prevents overlapping handlers. Further input cannot race the
submitted snapshot; controls unlock on completion or an explicit error.

Incomplete drafts save privately with accessible field errors. Invalid structured
input is kept in the revision's private form data so it can be repaired after
reopen/restart; it never keeps an old parsed number behind changed text.
Switching from unsaved **Texte libre** to numeric entry keeps that wording in an
explicit bounded private text-recovery field. The inactive numeric raw field
returns to its exact saved base; the recovery text and base wording are recorded
separately, never guessed into a number or public recipe field. A French notice
shows the retained wording; switching back to Texte libre restores it, including
after save/restart/import or numeric repair. History View also shows these texts.
Existing revisions without this optional recovery field remain unchanged.
This declared private recovery metadata is excluded from recipe-tuple edit
detection, including nested ingredient-group index initialization. Numeric → text
→ numeric cycles with unchanged recipe fields preserve the exact original
document bytes and digest, even when a different private phrase was retained.
Metadata still passes its full scoped/base-bound archive validation; no unknown
fields are stripped or allowed.
Preview and simulation remain blocked until complete. A photographed step can
be removed in a private draft without deleting bytes, but simulation blocks until
the original reference is restored. The M1 retention/recovery gate is not bypassed.

## Private history, CAS and portable recovery

Node's existing **native SQLite** supplies atomic transactions with
`BEGIN IMMEDIATE`, full synchronous commits and rollback-journal recovery. There
is no new database framework or production service. Revisions are immutable,
digest-bound envelopes containing the full stored document, form input, parent,
base, factual private save time and locked public bindings. Original synthetic
snapshots and simulated last-accepted snapshots are retained. Public source dates
are never advanced by save/conversion.

Startup normally inspects the exact schema and committed state read-only. A
genuinely spilled hot rollback journal requires a writable SQLite recovery. Before
touching the original, startup copies its bounded owner-only database and journal
to a newly isolated private directory, recovers **only that copy**, and validates
the complete editor SQL schema, exact fixture metadata, integrity, archive bounds
and every committed revision/form/history digest. It rechecks original file
descriptors, path identities and bytes before admitting the original rollback.
The shared stored-row validator checks the actual SQLite payload byte size and
SHA-256 **before parsing**, then exact canonical bytes, SQL/envelope identities
and content digests. Startup, recovered-copy admission, View, export and every
transaction postcondition use the same validator: valid JSON with altered
whitespace is corruption, not permission to normalize or rehash the history.
The temporary copy is removed; unrecognized version-1 databases, wrong fixture
bindings or corrupt committed history leave **both original database and journal
byte-untouched**. SIGKILL tests force actual spilled journals with a one-page cache.

Every save uses the real M1 revision CAS helpers. A stale tab gets a French
conflict and does not overwrite either draft. **Conserver ma copie de
récupération** saves an immutable history branch without changing the current
head. A recovery permission binds the exact copied form/base, not a sticky flag:
every subsequent edit invalidates it and navigation warns until the new text is
copied or deliberately discarded. Then load the recent version, view the recovery copy and restore it as a
new draft. Restore retains current identity/routes/translation/origin/public
dates; it never deletes earlier history or deactivates an index.

History uses opaque recipe-bound cursors: default 25, maximum 100 revisions per
page, with an 8 MiB response-data limit. The proof store permits 24 recipes,
512 total revisions, 1 MiB per revision, 2 MiB per ordinary request and a
16 MiB portable archive. Reaching a bound produces a recoverable explicit error;
there is **no automatic purge**. Increasing bounds or operating a real store
requires a separate design/recovery review.

Every mutation, including create/import/recovery, checks the same exact private
store-validity and exportability postcondition **inside its transaction** before
commit. Both aggregate revision bytes and serialized archive bytes are bounded;
rejection rolls back the whole operation and preserves the earlier usable backup.
Archived invalid input grants exceptions only to precisely identified numeric
fields with a reproducible error reason and raw-only document representation.
Retained mode text is accepted only in its declared ingredient/servings/duration
scope with a bound saved base (or exact inherited recovery data); it never
permits unrelated title/key/hidden-field drift or an unexplained inactive raw
change. Numeric-error path, mode, reason and deterministic fallback checks remain
required even when recovery text exists.
All unrelated form values, stable keys and protected fields still match exactly.
Deleting or reordering legacy authored groups materializes surviving previous
display identities only where positions change; genuine no-op absence remains
lossless.

**Exporter la sauvegarde privée** downloads a full portable archive, not public
JSON. Keep it outside Git/public folders. Import is available only in a separately
empty store started with:

```sh
npm run editor:local -- \
  --state-dir /absolute/private/parent/another-empty-state \
  --port 4319 --empty
```

The browser selects a backup file; it cannot request arbitrary destination paths.
Import validates archive bounds, exact digests, fixture and retained-media byte
bindings, sequence,
parent/base closure, current/original/simulated pointers, stable indexes and
protected content. Historical simulation receipts are rechecked against the real
full fixture catalog. It either commits the whole archive or leaves the empty
store unchanged. Nothing cleans up owner private artifacts.

Git binding fields are retained but explicitly **synthetic**: codeCheckpoint
names the accepted M1 commit, while public Git commit/blob are `null`. There is
no invented real published snapshot or authority. Portable recovery is a local
proof, not real Git reconciliation, remote photo recovery or live rollback.

## Simulated publication

The visible message is **“Simulation uniquement — rien n'est publié”**. The
button checks the selected immutable current revision, strict complete union,
coherent changed tuples, ordinary locks, approved categories and media, original
inventory, prospective fixture index/catalog and the real media partition
validators. There is no unconditional mock-green path.

Only after these checks does a private **simulated-export** revision record the
selected digest, candidate/index/catalog digests and acceptance time. Trusted
date helpers may exercise simulated future acceptance; these dates remain in the
simulated snapshot, not in the original/current private draft or public tree.
Repeated simulation of the same selected revision is idempotent. Save, preview,
validation-blocked and simulated-accepted states are separate. No state claims
“Published on the website”, and no Git commit/ref/PR, public export, Blob upload,
deployment or `.deployment` write occurs.

The confirmation explains **future**, nonactivated disclosure: family-gated pages
would not make public Git JSON or Blob photos private. This is not an admission
store, required App check, standing publisher delegation, authenticated role or
real shared mutation queue.

## Bounded existing-editor evidence

Existing tools were evaluated before committing to a custom production design.
Private reproducible evidence uses pinned source/package versions:

| Tested implementation | Actual result |
| --- | --- |
| Decap `decap-cms-core@3.19.1` actual JSON formatter | 21 complete imported/authored variants plus two title edits preserve semantics. Its serializer drops the final LF; browser widgets/reducers/backends were not tested. |
| Tina `@tinacms/graphql@3.0.0` actual isolated JSON serializer | Same 23 cases preserve semantics. This is an executed source fragment, not the installed full framework. |
| Tina `@tinacms/schema-tools@2.10.1` standard flat adapter plus actual mutation builders | 2 non-null-object cases pass; 19 otherwise valid nullable documents fail with “this cannot be null”. |
| Tina omitted-hidden schema plus actual mutation/legacy path | Root SEO/editorial survive, but nested nutrition/advanced/enabled fields disappear in two title-edit probes. Optional-shape validation alone still passes; independent comparison finds loss. |
| Tina standard template union | Marker-free imported/authored documents fail; retaining `_template` produces two outputs rejected by the actual strict recipe union. |

Absent/null/empty equipment, optional plural, exact/range/raw-only quantities,
array order, zero, hidden fields and EN/RU Unicode were included. Optional
`pluralName: null` is correctly rejected by the recipe schema, not attributed to
a serializer. Custom null wrappers, split collections, aliases, full CMS widgets,
authentication, private CAS/history/backup and Mom usability remain **UNTESTED**.
The evidence does not claim all adaptations are impossible.

Official documents observed October 11 distinguish ordinary Decap Save (a commit
to its publication branch) from editorial Save (public `cms/*` branches/PRs),
require GitHub push accounts/authentication, and document that the local proxy
does not support editorial workflow:
[workflow](https://decapcms.org/docs/editorial-workflows/),
[GitHub backend](https://decapcms.org/docs/github-backend/),
[local proxy](https://decapcms.org/docs/decap-proxy/).
Tina documents
[nested objects/templates](https://tina.io/docs/reference/types/object/) and
[self-hosted components](https://tina.io/docs/self-hosted/overview/);
these are not executed privacy/recovery evidence.

Neither bounded candidate proves this complete private contract at reasonable
adaptation scope. The purpose-built form is therefore **exploratory only**.
It does not silently select a production CMS/provider/service. Evaluation
dependencies have their own private manifests/locks; full CMS frameworks and
live credentials were not installed. The complete private evaluation report
and source pins belong to the review handoff, not public drafts.

## Executable proof and human acceptance

Focused module-scope tests cover canonical no-op losslessness, absence/null/empty,
hidden preservation, coherent/raw-only edits, stable identities, incomplete
save/restart repair, media-gate restore, stale CAS/recovery, full prospective
simulation, portable backup/import, archive corruption, pagination and
interrupted SQLite transactions. Browser automation uses the already installed
Chrome with a new isolated profile through the minimal locked `playwright-core`:

```sh
npm run editor:prove -- \
  --artifacts /absolute/private/parent/new-browser-proof-directory
```

The runner starts loopback-only helpers, exercises EN/FR/RU tasks, saves a unique
runtime-only synthetic privacy canary, reopens/views/exports it privately, checks
restart and browser backup/import/restore, and stops all helpers/browser. Its
canary literal and actual state are outside Git. The separate final regression
proof scans public exports/refs/output/deployment/search/sitemap/Flight/logs and
repeats the full M1 dry corpus projection. Run focused tests, then `npm run check`
and `npm run build:ci`; do not change release guards to make the prototype pass.

**Mom's actual unassisted session: UNPERFORMED.** Automation does not satisfy it.
Give her only this French task script after administrator code review/local launch:

1. Choisissez FR, retrouvez le bol violet, changez une quantité et vérifiez
   l'aperçu 1x, 2x et 3x.
2. Ajoutez une étape, enregistrez, revenez aux cartes et rouvrez la recette.
3. Créez une recette fictive sans image, renseignez ingrédients, portions,
   durée et étapes, puis choisissez une catégorie existante.
4. Ouvrez l'historique, regardez une ancienne version et restaurez-la comme
   nouveau brouillon.
5. Cliquez sur Publier (simulation), lisez le message et validez uniquement
   cette simulation.

Record completion/time, errors, assistance and recovery for each task in a
private report. Any explanation of a technical operation, rescue by the operator,
inability to finish, or **any unintended field loss** fails unassisted acceptance.
Safety intervention is allowed but must be recorded as assistance, never hidden.
All intended changes must persist; protected content must remain exact.

Remaining gates are independent Mom acceptance, CMS adaptation decision, authorized
scratch-repository required-App/head/merge capability experiment, real independent
checkpoint admission, authenticated private hosting/service/roles, production
recovery/Git reconciliation, standing content-only publishing approval, exact
family-target disclosure/queue/verification and later media/URL/translation
authority. M2 does not perform B3 activation, B5 ingest, B6 mutation or deployment.
