# Releasing @takazudo/zudo-image-compressor

Agents must enter through `l-make-release` for every release, including the first. Claude Code uses [.claude/skills/l-make-release](.claude/skills/l-make-release/SKILL.md). Codex discovers the same skill through `.agents/skills`, with a compatibility link in `.codex/skills`. This document is authoritative.

## Authority and prerequisites

Record the authorization for this version or level. Separate preparation from live approval. For the first release, require manager acceptance of #3 and #4, Moya's registry confirmation and explicit #8 publication approval. Confirm the source-built encoder and notices, advisory review, bounded decode, independent pixel comparisons, browser matrix, offline and restrictive CSP packed-consumer tests. Include the evidence links in the PR. Stop if any are missing.

Use a fresh full checkout with tags. Use Linux x64, Git, authenticated GitHub CLI, Python 3, Node 24.19.0, npm 11.21.3 and pnpm 11.25.0. Use no npm credentials. Check GitHub access to the public repository, branch pushes, PR creation, Actions reads and dispatch. The hosted finish job needs permission to create tags and releases. A read probe cannot prove write permission. Report any refusal without changing settings. Maintain a quiet main through delivery.

The package must have a frozen pnpm lockfile, an ESM root entry, declarations, TypeScript and Playwright as dev dependencies, build and test scripts and CI in `.github/workflows/ci.yml` on PRs and pushes to main. Required package metadata includes the scoped name and a Git repository object with URL `git+https://github.com/Takazudo/zudo-image-compressor.git`. The release workflow has no push, tag or scheduled trigger. It fails closed while package metadata, tests or CI are missing.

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

Identify the exact run by actor, inputs, time and title. Record its ID as DRY. Watch with `gh run watch "$DRY" --exit-status`. Require the candidate job to succeed and publish, verify and finish to be skipped. Download the immutable rehearsal archive and compare its SHA-256 to the summary and independently reviewed build. Stop on differences.

```sh
review=$(mktemp -d)
gh run download "$DRY" -n "candidate-$DRY" -D "$review"
cmp "$out/$file" "$review/package.tgz"
DIGEST=$(sha256sum "$review/package.tgz" | cut -d ' ' -f1)
```

The reusable candidate workflow binds the merged metadata-only PR, CI on both revisions, main tip, version, inventory and fresh TypeScript and Chromium consumer. Publication requires that same successful first-attempt dry-run, its digest and an identical rebuild. Dry-run proves neither npm ownership nor OIDC authorization. For `--confirm`, show PR, SHA, CI, notes, version, channel, DRY and DIGEST and wait here.

## Owner setup for the first publication

Moya alone handles registration. Check [npm staged publishing](https://docs.npmjs.com/staged-publishing/) and [trusted publishers](https://docs.npmjs.com/trusted-publishers/) immediately before setup. If absent, Moya can stage an owner-reviewed, distinct bootstrap version from an authenticated owner session using npm stage publish. Keep credentials outside chats, repo, logs and Actions. The public 0.0.0-stage placeholder reserves the name. It is unusable. Confirm ownership, visibility, pending stages and the exact free release version. Do not approve or publish a competing stage. Resolve owner authentication and 2FA on npm directly.

Immediately before live delivery, Moya configures GitHub Actions for owner Takazudo, repository zudo-image-compressor, workflow filename publish-zudo-image-compressor.yml, blank environment, direct npm publish enabled, separate dist-tag management disabled. Complete the first successful publish within npm's current two-day validation window. If expired, Moya must recreate trust before use. The exact workflow must already be on main.

## Submit once

Require explicit live authority, current main and CI, registration and an unambiguous public record. Recheck the version is free and no prior submission is pending. Use only this direct GitHub-hosted dispatch. Never publish locally, supply tokens, weaken provenance or bypass a failed check.

```sh
gh workflow run "$workflow" --ref main -f mode=publish -f version="$V" -f pr="$PR" -f source="$SHA" -f rehearsal="$DRY" -f digest="$DIGEST"
```

Watch that specific run. Publication is serialized. Only submit has OIDC, with no dependency installation or package scripts. It rechecks main, CI, registry, inventory and the approved digest. An independent read-only job checks the public channel, repository, tarball bytes, SHA-512 integrity, SLSA subject, workflow and commit, npm audit signatures, clean public installation, strict TypeScript compilation and actual image compression in Chromium. Only after verification can finish create the lightweight vX.Y.Z tag at SHA and the matching GitHub Release, marked prerelease for next.

## Resume and report

Reconcile the PR, exact integration SHA, run attempts, artifacts, registry versions and channels, signed evidence, tag and Release first. Recover existing values from the original record. Never rerun a publish job. Retry only reads during propagation.

- Before submission, fix the failed prerequisite and rehearse again as needed. If a submission might have occurred, wait for definitive registry and workflow evidence. A stale 404 cannot prove failure.
- For an already public matching version, use the original DRY, DIGEST, SHA, V and PR with the same dispatch command and `-f mode=resume` in place of publish. Resume cannot submit to npm. It rebuilds, verifies public delivery and completes missing GitHub records. An existing tag must be a direct commit reference to SHA. An existing release must match.
- Stop on any conflicting bytes, identity, tag, channel, release, moved main or expired rehearsal artifact (14-day retention). Escalate for reviewed recovery. Never move tags, overwrite releases, downgrade latest or republish a version. If the release is already complete, report existing evidence.

Return version and channel, npm and GitHub Release URLs, PR URL and head, accepted SHA and tag target, CI and rehearsal and delivery run URLs, archive SHA-256 and public SHA-512, provenance URL and matching workflow and revision, signatures and install, TypeScript and browser results, and any outstanding owner action. Distinguish rehearsal from public delivery.
