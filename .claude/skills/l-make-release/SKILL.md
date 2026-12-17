---
name: l-make-release
description: Prepare, rehearse, publish or resume an authorized release of @takazudo/zudo-image-compressor. Use for the first release and every subsequent release.
---

Read [RELEASE.md](../../../RELEASE.md) in full before making changes. It is the canonical procedure. Confirm the authorized scope and report the proposed version and rationale. An implementation request, merged PR or green build alone cannot authorize publication.

- Live publishing and recovery remain blocked. Stop after rehearsal until effective protections, owner dispatch and a provider-backed atomic one-shot claim with authoritative readback are verified and wired. Never activate trust.
- With no version, judge patch or minor from the changes. Accept an explicit version, patch, minor, major or X.Y.Z-next.N. Obtain explicit confirmation of the exact major version before preparation.
- With `--confirm`, pause after the accepted main rehearsal and present its evidence. Wait for approval before live dispatch.
- After activation, dispatch only an explicitly requested release through authenticated Takazudo on protected main with exact workflow SHA, accepted source, PR, CI and rehearsal digest. No second release reviewer is required. Preserve ordinary PR review and CI. Resume requires a fresh owner request for verification only. Reconcile the original receipt and public bytes. Never resubmit.
- Stop at failed gates and report the missing evidence. Never change account settings, handle bootstrap credentials, run a local publish or push a tag. Return the delivery report specified in RELEASE.md.
