---
name: l-make-release
description: Prepare, rehearse, publish or resume an authorized release of @takazudo/zudo-image-compressor. Use for the first release and every subsequent release.
---

Read [RELEASE.md](../../../RELEASE.md) in full before making changes. It is the canonical procedure. Confirm the authorized scope and report the proposed version and rationale. An implementation request, merged PR or green build alone cannot authorize publication.

- Live publishing and recovery are blocked pending a separately reviewed verifier for administrator bypass in both environments. Stop after rehearsal and report the missing evidence. Never activate trust or treat UI inspection alone as authorization.
- With no version, judge patch or minor from the changes. Accept an explicit version, patch, minor, major or X.Y.Z-next.N. Obtain explicit confirmation of the exact major version before preparation.
- With `--confirm`, pause after the accepted main rehearsal and present its evidence. Wait for approval before live dispatch.
- Use the protected npm-release job only after CI and independent GitHub authorization. With `resume`, reconcile public state first and require separate release-recovery approval against the original PR, source SHA and digest receipt. Use the readback-only publication recovery route in RELEASE.md. Never resubmit an uncertain publication.
- Stop at failed gates and report the missing evidence. Never change account settings, handle bootstrap credentials, run a local publish or push a tag. Return the delivery report specified in RELEASE.md.
