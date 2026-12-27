---
name: l-release-recover
description: Reconcile a PR, run or version and resume only incomplete authorized release steps.
---

Read RELEASE.md in full. Resolve the supplied PR, run or version to the original ledger from remote facts including attempts, markers, base/head, accepted tree, authorization, receipts, npm bytes, provenance, channel, tags, GitHub Release and docs deployment. Stop on ambiguity, missing access or mismatches. Re-query unknown registry status once then park. Verify the persistent refs/heads/release/round-main still points at the original M and matches the owner ledger even when GitHub has deleted the PR head. Stop on uncertainty and never reacquire it during recovery. Preserve destination, version and permission boundaries. Record completed targets and never resend. If only sync failed, retry only the main to current develop PR.

For transient ordinary PR validation retry one full run at unchanged base/head, then stop. Never rerun delivery, claim, rehearsal or deployment jobs. Fix source through fresh reviewed checks on the open PR or a corrective PR after merge. Rehearse afresh when allowed. Follow the manual's read-only resume using original values and fresh owner authorization at current protected main only after the same verified live protections as l-release. Never adopt a marker, republish, move tags, replace a release or generalize finish-020. Report evidence and remaining gaps per target.
