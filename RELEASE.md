# Releasing @takazudo/zudo-image-compressor

Agents must enter through `l-make-release` for every release, including the first. Claude Code uses [.claude/skills/l-make-release](.claude/skills/l-make-release/SKILL.md). Codex discovers the same skill through `.agents/skills`, with a compatibility link in `.codex/skills`. This document is authoritative.

**Live status — blocked.** Preparation and dry-run are available once the package and CI prerequisites are met. Do not dispatch publish or resume or activate npm trust. Effective source and deployment protections, trusted owner dispatch and a durable one-shot claim have yet to be verified together. The deployment authorization section explains the required follow-up. The live steps below are a plan for after that review.

## Authority and prerequisites

Record the authorization for this version or level. Separate preparation from live approval. For the first release, require manager acceptance of #3 and #4, Moya's registry confirmation and explicit #8 publication approval. Confirm the source-built encoder and notices, advisory review, bounded decode, independent pixel comparisons, browser matrix, offline and restrictive CSP packed-consumer tests. Include the evidence links in the PR. Stop if any are missing.

Use a fresh full checkout with tags. Use Linux x64, Git, authenticated GitHub CLI, Python 3, Node 24.19.0, npm 11.21.3 and pnpm 11.25.0. Use no npm credentials. Check GitHub access to the public repository, branch pushes, PR creation, Actions reads and dispatch. The hosted finish job needs permission to create tags and releases. A read probe cannot prove write permission. Report any refusal without changing settings. Maintain a quiet main through delivery.

The package must have a frozen pnpm lockfile, an ESM root entry, declarations, TypeScript and Playwright as dev dependencies, build and test scripts and CI in `.github/workflows/ci.yml` on PRs and pushes to main. Required package metadata includes the scoped name and a Git repository object with URL `git+https://github.com/Takazudo/zudo-image-compressor.git`. Use a squash merge or a merge commit with the tested base as first parent. The release workflow has no push, tag or scheduled trigger. It fails closed while package metadata, tests or CI are missing.

## Prepare

Run from clean current main.

```sh
git fetch origin main --tags
node --test scripts/release/test.mjs
node scripts/release/prepare.mjs
```

The probe checks Git remotes, checkout, GitHub access, active workflow, tool versions and public registry state. Review changes since the last usable stable release and compare the helper's conventional-commit suggestion with actual API impact. Use patch for fixes, minor for additive features and explicitly confirm any major, including a major prerelease. Start with 0.1.0 if unused. Check staged reservations with Moya. If occupied, choose the next appropriate unused stable. A 404 permits preparation and dry-run only. Resolve ambiguous reads before proceeding.

Set V to the selected version and NOTES to an external Markdown file. Use plain release notes without level-two headings. The helper also accepts patch, minor or major as the version argument. For a major, append `--confirm-major "$V"` only after explicit confirmation. Prereleases use an exact `X.Y.Z-next.N` and npm next. Promote by preparing a new stable version without the suffix. Stable versions publish with latest. No separate channel mutation is needed.

```sh
node scripts/release/prepare.mjs --version "$V" --notes "$NOTES"
pnpm install --frozen-lockfile --ignore-scripts
pnpm run build
pnpm test
out=$(mktemp -d)
file=$(npm pack --silent --ignore-scripts --pack-destination "$out")
python3 scripts/release/archive.py "$out/$file" --list > "$out/files.json"
cat "$out/files.json"
sha256sum "$out/$file"
```

Review every member and the actual unpacked content in an isolated directory after the safety check. Require the intended entry, types, worker, notices, license and README. Reject unrelated code, credentials, test artifacts and unexpected binaries. Inspect build reproducibility and explain any changed bytes. Copy the reviewed list to `scripts/release/files.json`. The root pnpm lock has no project version. Do not regenerate dependencies. Commit only package.json, CHANGELOG.md and the inventory on the created branch.

```sh
git add package.json CHANGELOG.md scripts/release/files.json
git diff --cached --check
git diff --cached
git commit -m "Release v$V"
git push -u origin "release/v$V"
gh pr create --base main --title "Release v$V" --body-file "$PR_EVIDENCE"
```

Use a prepared external PR_EVIDENCE file with rationale, tests, artifact review, digest and authorization scope. Watch all required checks on the current PR head. Obtain manager review and authorized integration. If main changes before integration, refresh, review and retest. Record the PR number as PR and its accepted merge commit as SHA. Verify the actual integration diff and successful main CI before dispatch. A PR head or temporary merge ref cannot replace SHA.

## Rehearse on main

```sh
SHA=$(gh pr view "$PR" --json mergeCommit --jq .mergeCommit.oid)
test "$SHA" = "$(gh api repos/Takazudo/zudo-image-compressor/commits/main --jq .sha)"
workflow=publish-zudo-image-compressor.yml
gh workflow run "$workflow" --ref main -f mode=dry-run -f version="$V" -f pr="$PR" -f source="$SHA"
gh run list --workflow "$workflow" --commit "$SHA" --event workflow_dispatch
```

Identify the exact run by actor, inputs, time and title. Record its ID as DRY. Watch with `gh run watch "$DRY" --exit-status`. Require candidate and receipt to succeed. The policy, publish, recover, verify and finish jobs must be skipped. Download the immutable rehearsal archive and compare its SHA-256 to the summary and independently reviewed build. Stop on differences.

```sh
review=$(mktemp -d)
gh run download "$DRY" -n "candidate-$DRY" -D "$review"
cmp "$out/$file" "$review/package.tgz"
DIGEST=$(sha256sum "$review/package.tgz" | cut -d ' ' -f1)
```

The successful receipt job records the exact archive SHA-256 in its name. Keep the run ID and this digest with the PR evidence. The reusable candidate workflow binds the merged metadata-only PR, CI on both revisions, main tip, version, inventory and fresh TypeScript and Chromium consumer. Publication requires that same successful first-attempt dry-run, its digest and an identical rebuild. Dry-run proves neither npm ownership nor OIDC authorization. For `--confirm`, show PR, SHA, CI, notes, version, channel, DRY and DIGEST and wait here.

## Deployment authorization

An explicit release request from Takazudo authorizes one version. Do not reuse earlier approvals. After activation, an agent acting through the authenticated owner session can dispatch the requested version once its evidence is complete. No second release reviewer or routine confirmation is required. Preserve ordinary PR review and CI. Honor explicit major confirmation and `--confirm`. A different account must stop.

The owner gate compares GitHub's event sender, run actor and triggering actor against Takazudo (User 128233) and checks repository 1500327437. It requires the first attempt of the specified workflow on main, a matching event payload and the exact workflow commit supplied as `control`. For publish that commit must equal the accepted integration SHA. Resume binds today's control commit separately. The gate trusts GitHub-hosted runner context and authenticated API reads. An offline payload proves no identity. Before activation verify real event shape and permissions, and independently validate the immutable request and job identity at the claim provider.

Keep both credential-free environments restricted to exactly the main branch with no tags or required reviewers. Use `npm-release` for publication and `release-recovery` for verification only. Missing policies, ambiguous pagination and unexpected rules stop processing. Never override existing reviews. The owner reported no environments and unprotected main at design time. Require verified effective main, workflow and release ref protections, including protection from alternate branches minting usable npm tokens. The REST environment response cannot establish disabled admin bypass. Require enforceable provider restrictions or remain blocked. Never create environments or change protections as part of a release.

**Two stops remain.** The policy job always blocks both modes, even with valid snapshots. Submission also refuses to emit a channel. Before any OIDC-capable job starts, an independent service must authenticate the owner dispatch, check current protected main, exact PR base/head/tree and integration, workflow commit, successful CI run IDs, rehearsal receipt and actual archive bytes. Atomically reserve both the unique dispatch attempt and package/version across all runners and new dispatches. Bind operation, repository, owner, workflow, source, version, channel and digest to the same immutable receipt. Require independent authoritative readback and exclusive one-shot consumption by the bound job before submission. Recheck the exact bytes, main and registry immediately before submitting. A lost acknowledgement, existing reservation, divergent read or unknown submission consumes the opportunity pending reconciliation. Never retry a write on ambiguity. Resume must match the original receipt and published bytes and can never acquire submission rights. GitHub concurrency alone cannot enforce this.

### Historical offline experiments

The former two-person [signature model](scripts/release/attestation.mjs) and its SQLite fixtures are isolated regression tests. They supply no current authority. No reviewer enrollment, observation or signatures are required. Run `node --test scripts/release/test.mjs scripts/release/*.test.mjs`.

### Offline replay test

The [local ledger](scripts/release/replay.mjs) models a single authority on a trusted local filesystem with Node 24.19.0 and SQLite. Tests use private temporary directories and synthetic records. The verifier passes the verified operation, run and attempt, reviewer ID, signer fingerprint and statement digest to the claim callback. One transaction inserts one row with unique attempt and nonce identifiers. The attempt identifier binds the offline domain, repository, run and attempt. Neither changing the operation or signer nor supplying a new nonce frees that attempt. The nonce index stores SHA-256 of the lowercase hexadecimal nonce text.

Both inspection and reservation reject unknown claim fields before opening the ledger. The only accepted claim fields are the attempt identifier derived from signed run data, nonce, run ID, attempt, operation, reviewer ID, signer fingerprint and digest of the verified statement. The storage helper expects the verifier to supply these values. It cannot authenticate a standalone record.

Each transaction validates the application and format IDs, schema generation, exact SQLite definitions, index properties and integrity against the checked-in schema before accessing ledger rows. A changed or legacy schema stops processing without migration or repair. Inspection uses a read-only connection. These checks detect structural drift on a trusted local filesystem. They cannot detect a same-schema rollback or authenticate files against a local attacker.

Only a new commit followed by an exact read through a separate connection returns success. On interruption, reconcile both identifiers against the original ledger identity. A matching record means consumed. A partial or different match is a conflict. A missing database, failed read or unknown result stops processing. Even an absence report cannot authorize deployment. Do not release reservations, retry an uncertain operation or infer publication from a reservation. Independently reconcile npm and GitHub before any recovery.

The tests race six processes, restart readers, interrupt writers around commit and simulate lost readback. They cover process failure on one machine. They do not establish resistance to filesystem tampering, rollback, power loss or concurrent runners with separate disks. No remote writer is configured. Both live modes remain blocked.

### GitHub reservation adapter and activation evidence

[The adapter](scripts/release/reservation.mjs) targets GitHub GraphQL [createCommitOnBranch](https://docs.github.com/en/graphql/reference/mutations#createcommitonbranch). It has no workflow entry point. The read queries were exercised on main. The mutation has only been tested against a disposable Git implementation of the expected-tip check. No remote reservation has been made.

Each commit on a dedicated orphan branch holds one canonical receipt as the entire tree. Both uniqueness keys, dispatch run and package/version, are in that same receipt. The audit scans every immutable ancestor to a separately pinned empty root. It rejects merges, malformed trees, duplicate keys and conflicting receipts. The mutation pins the Ref node ID and [expectedHeadOid](https://docs.github.com/en/graphql/reference/input-objects#createcommitonbranchinput). Only the acknowledged child of the observed tip followed by matching fresh readback can return a new reservation. A stale writer stops. Each scan costs one query per commit. Rate limits or incomplete reads stop the release.

Reservation burns the opportunity before submission. Preserve the exact original request and receipt outside runner storage. A returned commit ID identifies evidence and cannot by itself authorize a job. On any interruption use only `inspect` and independent registry and workflow reconciliation. Consumed includes a crash before npm submission. Unobserved may mean a stale read. Neither state permits resubmission. Never rewind, delete, retry, or infer success from the ledger. Use verification-only recovery for proven published bytes.

**Provider checks before activation**

1. Recheck the following with authorized read access. At 47c2c7b main was unprotected, with no active branch rules, rulesets, environments or reservation ref. The integration reported ADMIN but could not read default workflow permissions (403). Never infer job access from viewer permissions.

```sh
r=repos/Takazudo/zudo-image-compressor
gh api "$r/branches/main" --jq .protected
gh api "$r/rules/branches/main"
gh api "$r/rules/branches/release-reservations"
gh api --paginate "$r/rulesets?includes_parents=true"
gh api "$r/environments"
gh api "$r/git/matching-refs/heads/release-reservations"
gh api graphql -f query='query { __type(name:"CreateCommitOnBranchInput"){inputFields{name description}} }'
```

2. Before any trust, have the owner verify effective main, workflow, release-tag and environment restrictions from the deployment section. Require exactly one branch-policy rule and one main branch selection per environment. Review each [ruleset](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets) including bypass actors. Require separate retention rules with no bypass for deletion, non-fast-forward or nonlinear updates. Restrict creation and updates to a dedicated writer alone. Pin the reviewed empty root and Ref ID outside dispatch inputs. A repository administrator can change rules. If protection against an administrator changing policy is required, this personal repository alone cannot provide it.
3. Prefer an existing isolated GitHub App with short-lived credentials, restricted to the intended repository and denied writes to protected source and release refs. Verify independent read access. Repository contents write permission alone is too broad and cannot identify a particular workflow. A shared Actions identity, local disk and concurrency group cannot enforce writer isolation. Without a qualified writer or equivalent independently protected transactional store, keep both stops. Do not enroll credentials during a release.
4. In an authorized isolated provider trial prove simultaneous same-tip writes yield exactly one success, stale writes fail, other actors cannot append, nobody can rewrite or delete, and lost acknowledgement or stale reads cannot grant a second submission. Verify the provider independently authenticates the job and constructs the exact receipt from trusted GitHub and byte evidence. Prove only that first bound job can consume the result once, including across reruns. Review that wiring separately before enabling any OIDC job. A Git commit alone cannot enforce job identity or prevent a different workflow using npm trust.

## Owner setup for the first publication

Moya alone handles registration. Check [npm staged publishing](https://docs.npmjs.com/staged-publishing/) and [trusted publishers](https://docs.npmjs.com/trusted-publishers/) immediately before setup. Only after explicit authorization for public name reservation, if absent, Moya can stage an owner-reviewed, distinct bootstrap version from an authenticated owner session using npm stage publish. Keep credentials outside chats, repo, logs and Actions. The public 0.0.0-stage placeholder reserves the name. It is unusable. Inspect latest before and after reservation and stop on any unexpected channel change. Confirm ownership, visibility, pending stages and the exact free release version. Do not approve or publish a competing stage. Resolve owner authentication and 2FA on npm directly.

For new configurations npm always allows staging. Direct publish is a separate permission and avoids interactive stage approval. Never fall back to stage-only or use a stage for routine releases. Immediately before live delivery, Moya configures GitHub Actions for owner Takazudo, repository zudo-image-compressor, workflow filename publish-zudo-image-compressor.yml, environment name `npm-release`, direct npm publish enabled, separate dist-tag management disabled. Complete the first successful publish within npm's current two-day validation window. If expired, Moya must recreate trust before use. The exact workflow must already be on main.

## Submit once

Require explicit live authority, current main and CI, registration and an unambiguous public record. Recheck the version is free and no prior submission is pending. Use only this direct GitHub-hosted dispatch. Never publish locally, supply tokens, weaken provenance or bypass a failed check.

```sh
gh workflow run "$workflow" --ref main -f mode=publish -f control="$SHA" -f version="$V" -f pr="$PR" -f source="$SHA" -f rehearsal="$DRY" -f digest="$DIGEST"
```

Watch that specific run. Publication is serialized. Only submit has OIDC, with no dependency installation or package scripts. It rechecks main, the complete accepted PR tree against the integration tree, the tested first parent, the PR number and base and head in CI, registry, inventory and approved digest. Only the root version may change in package.json. Existing changelog history must remain intact and the pnpm lock cannot change. An independent read-only job checks the public channel, repository, tarball bytes, SHA-512 integrity, the SLSA package URL and SHA-512, workflow and Git source URI and commit, npm audit signatures as a separate cryptographic check, installed license, ordered exports and dependency maps, clean public installation, strict TypeScript compilation and actual image compression in Chromium. Only after verification can finish create the lightweight vX.Y.Z tag at SHA and the matching GitHub Release, marked prerelease for next.

### Registry metadata and archive contents

Use the full public registry document. Compare the canonical package and version IDs, repository, license, exports and dependency maps with the accepted source. Absent and empty dependency maps are equivalent. Registry responses can omit `scripts`, `engines` or `typesVersions`. Compare each whenever present, preserving resolution order for `typesVersions`. A missing field in that projection is never evidence of its contents. The installed manifest must match all three, allowing only absent versus empty maps. The archive check still requires full manifest equality with source and exact byte equality between the approved archive and public tarball. Registry-generated fields such as `dist` and `_id` are checked separately. Publishing credentials, registry timestamps and maintainers are outside the source manifest.

## Resume and report

Reconcile the PR, exact integration SHA, run attempts, artifacts, registry versions and channels, signed evidence, tag and Release first. Recover existing values from the original record. Never rerun a publish job. Retry only reads during propagation.

- Before submission, fix the failed prerequisite and rehearse again as needed. If a submission might have occurred, wait for definitive registry and workflow evidence. A stale 404 cannot prove failure.
- For an already public matching version, use the original DRY, DIGEST, SHA, V and PR with the same dispatch command and `-f mode=resume` in place of publish. Resume cannot submit to npm. Dispatch from current main with the original source SHA, even when main has advanced or the 14-day archive has expired. Use a fresh owner recovery request with `-f control="$CURRENT_MAIN_SHA"` instead of the historical control value. Current control code checks the original SHA is an ancestor, checks its accepted PR, tree, CI and rehearsal receipt, and reads its package metadata and notes directly from Git. It recovers bytes only from the exact public npm version, matches the original digest and provenance, repeats clean installation and verification, then completes missing GitHub records at the historical SHA. No rebuild or replacement archive is permitted. An existing tag must be a direct commit reference to SHA. An existing release must match.
- If main changes during recovery, restart recovery from the new main with the same original evidence and fresh recovery authority. Stop on any conflicting bytes, identity, tag, channel, release, unrelated history, missing CI or lost rehearsal run or digest receipt. Escalate for reviewed recovery. Never move tags, overwrite releases, downgrade latest or republish a version. If the release is already complete, report existing evidence.

Return version and channel, npm and GitHub Release URLs, PR URL and head, accepted SHA and tag target, CI and rehearsal and delivery run URLs, archive SHA-256 and public SHA-512, provenance URL and matching workflow and revision, signatures and install, TypeScript and browser results, and any outstanding owner action. Distinguish rehearsal from public delivery.
