# Repository operations

This document covers repository automation, GitHub settings, and session
coordination. It does not provision Azure resources, deploy the site, or select
an external service.

## Provisional content-publication policy

The local M1 foundation in `src/content/recipe-publication-policy.ts` models the
[reviewed independent-validator contract](recipe-editor-contracts.md#d6-concrete-candidate-independent-enforcement-design).
It is not an Actions workflow or installed App. An exhaustive bounded whole-tree
comparison permits only the one selected canonical EN/FR/RU export and the exact
publication index, with regular-file modes and exact noncontent checkpoint bytes.
Originals, code, schemas, inventory, manifests, workflows, lockfiles and documents
are outside that content lane. The mandatory trusted callback validates the full
prospective catalog and media closure, not a changed-file subset.

Checkpoint admission and immutable publication receipts are separate externally
authenticated inputs, never browser/candidate flags. Code admission requires exact
owner and independent eligible human review bindings; the distinct validator-App
issuer cannot be the writer or Actions App. Head/base/tree/checkpoint, original and
prior-index digests, selected revision/public base/export and catalog/media facts
are bound and refreshed through explicit CAS. Unrelated queued edits regenerate a
sorted index without losing the selected revision; same-recipe conflicts fail
explicitly. Pure save/restore/fence helpers are **not a durable queue or private
store**, and workflow concurrency is not substituted for either.

Local tests use explicitly synthetic authority/issuer facts. The full-corpus proof
exercises the real catalog callback against a complete reviewed Git checkpoint tree.
It does not establish real required-check head/merge association, an App installation,
independent reviewer access, standing Mom authority or configured GitHub enforcement.
Those require the separately authorized scratch experiment and later service/policy
approval. The current owner-only family workflow and all production/upstream gates
are unchanged; routine Mom publication is the product goal, not a claim about today's
settings. No settings, credentials or external service are changed by this code.

## Versioned automation

| File | Responsibility |
| --- | --- |
| `.github/workflows/ci.yml` | Linux checks/static build and Windows launcher/build validation |
| `.github/workflows/codeql.yml` | JavaScript and TypeScript security analysis |
| `.github/workflows/copilot-setup-steps.yml` | Node and locked dependency setup for Copilot cloud agent |
| `.github/workflows/family-test.yml` | Protected manual bootstrap/site uploads to the dedicated NONPROMOTABLE family dev/test app |
| `.github/dependabot.yml` | Weekly npm and GitHub Actions update pull requests |
| `scripts/check-forbidden-migration-inputs.mjs` | Reject tracked paths matching forbidden migration-input names, except the SQL fixture boundary |

CI and CodeQL run for all pull requests, including stacked pull requests whose
base is another feature branch, merge-queue check requests, pushes to `main`,
and manual dispatch. CodeQL also runs weekly.
Concurrency groups isolate pull request numbers and merge-group head SHAs so
superseded runs cancel without crossing changes. Every job has a timeout, and
workflows default to read-only repository permissions. CodeQL receives only the
additional `security-events: write` permission needed to publish its analysis.
Linux checks include the fixture family-test origin environment so release
test fixtures cannot accidentally inherit the deployment profile. This does
not configure a live Azure origin or provide credentials.
Every workflow job running `npm run check` fetches complete Git history: Linux CI,
deployment preparation, and the family-test build job. The publication-corpus
proof verifies an exact reviewed checkpoint, its parent, and its complete tree.
A shallow checkout cannot satisfy that evidence requirement; credentials,
manual dispatch, environment approvals, and upload boundaries are unchanged.

All third-party workflow steps use immutable commit SHAs with a nearby release
comment. Dependabot proposes action updates, but a reviewer must verify that a
new SHA belongs to the stated official release before merging it.
CodeQL's `init` and `analyze` must use the same release; the Dependabot
`codeql` group keeps those updates together. Verify action ancestry as well as
repository ownership: the Azure action's `v0.0.1-preview` branch is older than
the maintained `v1` pin and is not an upgrade.

The Copilot setup workflow has the required single `copilot-setup-steps` job.
It must exist on the default branch before Copilot cloud agent uses it. Its
manual trigger exists only to test setup; it is not CI or deployment.
GitHub may continue the agent session after a failed setup step, so setup success
is not a validation gate. Inspect setup logs when dependencies are missing and
use the ordinary repository checks to establish correctness.

## Copilot customization

Keep each customization focused:

| File | Purpose |
| --- | --- |
| `AGENTS.md` | Shared Copilot and Codex repository invariants and links to task guides |
| `.github/copilot-instructions.md` | Compatibility entry point directing Copilot to that contract |
| `.agents/skills/family-site-maintainer/SKILL.md` | Plain-language recipe, preview, review-preparation, and release-status entry point |
| `.agents/skills/migration-operator/SKILL.md` | Task-specific guidance for private migration work |
| `.github/agents/migration-release-reviewer.agent.md` | Optional review focus with file-read/search tools only |

GitHub Copilot coding agent and CLI and OpenAI Codex all document `AGENTS.md`
discovery. Copilot also reads `.github/copilot-instructions.md`; Codex does not
document that path. Copilot can combine applicable instruction files without a
general precedence order, while Codex reads one instruction file per directory
from repository root toward the working directory and gives closer guidance
greater weight. Keep the GitHub-specific file short and nonconflicting. A
Markdown link requests reading another file, not automatic inclusion.

Both harnesses discover project skills under
`.agents/skills/<name>/SKILL.md`, so that is the single canonical skill
location. Do not add duplicate `.github/skills` copies or rely on
skill-directory symlinks: Codex documents symlink support, but GitHub does not.
Portable YAML frontmatter uses only `name` and `description`. The name must
match its folder, use lowercase ASCII letters, digits, and single hyphens, and
be at most 64 characters. The description must be at most 1,024 characters,
contain no angle brackets, and explain what the skill does and when it applies.

Descriptions help automatic selection; they do not guarantee activation. In
Copilot CLI, use `/skills list` to inspect discovery and mention
`/family-site-maintainer` or `/migration-operator` explicitly. In Codex, use
`/skills` or mention `$family-site-maintainer` or `$migration-operator`. If a
skill is unavailable, read its linked canonical guide directly; reload or start
a new agent session after adding discovery files. Do not put critical
validation solely in skill instructions or add shell preapproval to avoid
operation-specific authorization.

Custom agent profiles live under `.github/agents/` with a required description.
The reviewer's `read` and `search` entries are documented tool aliases for file
reading and code/file search. It intentionally has no execution, edit, web, or
delegation tools. Supply its diff (or readable before/after artifacts) and test
results; do not expect it to obtain a Git diff through a shell or run validation.
A profile describes a review role, not a sandbox or mandatory approval gate.

The Copilot setup workflow installs dependencies; it does not run the full
corpus check. Copilot's cloud host overrides `actions/checkout` fetch depth, so
adding `fetch-depth: 0` there would not guarantee checkpoint availability.
For Copilot, Codex/ChatGPT cloud, and other limited-history workspaces, verify
the exact reviewed commit and its parent locally before running checks. If
either is absent, fetch the approved history (`git fetch --unshallow` for a
shallow clone, or fetch the reviewed commit and its parent explicitly). The
corpus proof fails closed with this recovery guidance; do not skip it or
substitute the current checkout as the reviewed checkpoint.

Keep discovery/frontmatter/tool assumptions aligned with the official references:

- [Custom instruction support](https://docs.github.com/en/copilot/reference/custom-instructions-support)
- [Copilot CLI custom instructions](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-custom-instructions)
- [Adding agent skills](https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/customize-cloud-agent/add-skills)
- [Copilot CLI skills](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills)
- [Custom agent configuration and tool aliases](https://docs.github.com/en/copilot/reference/custom-agents-configuration)
- [Cloud-agent environment setup](https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/customize-cloud-agent/customize-the-agent-environment)
- [Codex `AGENTS.md` discovery](https://developers.openai.com/codex/guides/agents-md/)
- [Codex Agent Skills](https://developers.openai.com/codex/skills/)

## Multi-session coordination

Use one executing session per shared mutation scope; do not start competing
uploads or deployments while that session is still working. Independent
investigation and disjoint scopes may run in parallel. Handoffs should identify
the repository/ref, relevant artifact identity, completed actions, the bounds
of existing authorization, and the next unresolved gate. Keep private evidence
private and report sanitized results and coded failures.

When the harness supports completion notifications, wait for an actionable
handoff rather than repeatedly issuing blocking status reads or unchanged
waiting messages. Pause execution that depends on an owner decision or another
session's result; continuation reminders are neither approval nor evidence that
the dependency is ready. Refresh live status when the user asks for it.

An idle session is not proof that its requested outcome is complete. Check the
handoff against the requested boundary: local edits, a commit, an open pull
request, an upload, and acceptance are different outcomes. Idleness does not
authorize archival of a worktree holding private inputs or unfinished work.

### Fork handoffs

Before GitHub operations, verify the exact selected repository and the pull
request's base/head repositories where applicable. Explicitly target that
repository rather than relying on a client's fork/upstream default. Git
synchronization transfers code, not branch protections, required checks,
environments, variables, secrets, or authorization. Verify those separately in
the destination repository; a fork-specific test exception does not apply to
upstream or production.

## Administrator-owned launch gates

The invited-family testing workflow separately requires a real `family-test`
environment with independent required review and main-only deployment
protection, except for the explicitly owner-approved solo dev/test policy
in `AlexDelepine/MyCafeGourmand`. That fork's family environment has no
required human reviewer; it still requires protected main, an exact main-only
branch policy, manual owner dispatch and serialized NONPROMOTABLE deployment.
Neither `staging` nor `production` credentials or review policies are changed.
See [the family-test operator guide](azure-family-test.md) for administrator
setup, secret binding and manual invitations. The workflow has no PR-triggered
credential path, production promotion, DNS operation or automatic teardown.
For the temporary owner-owned fork, follow the
[explicit repository targeting and return-upstream plan](azure-family-test.md#temporary-owner-owned-fork-and-return-upstream).
Forking does not transfer administrator protections, reviewers or secrets.

The files in this repository do **not** configure GitHub repository rules or
security settings. A repository administrator must configure and verify the
following before launch.

The read-only audit on 2026-09-05 found the repository public and `main`
without branch protection, rulesets, or required checks. The auditing identity
did not have administrator or maintain permission, so it could not configure
them. GitHub returned no usable `security_and_analysis` state; that is unknown,
not evidence that security features are disabled. Treat every item below as
unresolved until an owner or administrator verifies the live setting.

### Protect `main`

Create a branch ruleset (or equivalent branch protection) targeting `main`:

For the temporary solo dev/test fork only, use the
[family-test settings recipe](azure-family-test.md#temporary-owner-owned-fork-and-return-upstream):
retain the PR requirement and mandatory CI, but omit required human approvals,
stale-approval dismissal and last-push approval. The production/upstream
requirements below remain unchanged.

- require changes through a pull request;
- require at least one approval and dismiss stale approvals after new commits;
- require all review conversations to be resolved;
- require the branch to be current before merge, or use a configured merge
  queue;
- require these checks after they have run at least once:
  - `CI / Validate on Linux`;
  - `CI / Validate Windows launcher`;
  - `CodeQL / Analyze JavaScript and TypeScript`;
- block force pushes and branch deletion;
- limit bypass permission to the smallest owner/admin set and audit every use.

Do not type required-check names before GitHub has observed the workflows; select
the exact check names shown by the first successful pull request run.

### Enable repository security

In repository security settings:

1. Enable the dependency graph.
2. Enable Dependabot alerts and Dependabot security updates.
3. Enable secret scanning and push protection for contributors.
4. Confirm CodeQL advanced setup is active after `.github/workflows/codeql.yml`
   reaches `main`. Do not enable a duplicate default setup.
5. Configure notifications so a maintained owner receives dependency, secret,
   and code-scanning alerts.

Public repositories can use these native controls without adding a
credential-bearing third-party scanner. Their enabled state must be verified in
GitHub; the presence of this document or a workflow is not proof that the
settings are active.

### Review repository access

- Require two-factor authentication for collaborators where the organization
  supports it.
- Grant write/admin access only where needed.
- Review deploy keys, GitHub Apps, Actions secrets, environments, and webhook
  integrations before launch.
- Keep release credentials out of ordinary CI and Copilot agent setup.

## Routine maintenance

- Review Dependabot pull requests as ordinary code changes; do not auto-merge a
  major runtime, framework, build, or action update.
- Keep Next.js and `eslint-config-next` aligned. The Next.js PostCSS override
  retains the patched 8.5.25 release over its older exact dependency. The
  `typescript-estree`-scoped minimatch override uses the patched 11.x API because
  the advisories affect its upstream 10.x range; do not apply that major
  override to ESLint's separate 3.x consumers. Recheck both overrides against
  upstream ranges and `npm audit` during dependency updates.
- After upgrading Zod, review and regenerate the derived IDE schema as described
  in [`content/README.md`](../content/README.md). Assert structured validation
  issue codes and paths rather than library-owned English error wording.
- Keep `.nvmrc`, `package.json` engines, Node type major, Windows launcher
  check, CI, Copilot setup, and user documentation aligned.
- Resolve CodeQL findings at their source. Suppression requires a documented,
  reviewed reason tied to a specific false positive.
- Re-run the migration-input guard after changing ignore rules or fixture
  locations. It checks tracked path names only: it does not inspect file bytes,
  prove a fixture is sanitized, find arbitrary renamed secrets, or scan untracked
  files and Git history. Diff review and GitHub security controls remain separate.
- Revisit the Node LTS line before its maintenance or end-of-life date.

The current Node 24 LTS line reaches end of life in April 2028. Upgrade through
a dedicated pull request that validates the Windows launcher, full checks, and
static build.
