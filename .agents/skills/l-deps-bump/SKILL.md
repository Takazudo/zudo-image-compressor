---
name: l-deps-bump
description: Review native advisories and scoped and third-party updates in one dependency pass.
---

Use one invocation of `node scripts/agent-workflows/resolve-bumps.mjs --composite --json`. It inventories both lock roots once, runs pnpm audit --json at root and npm audit --json in docs before resolution, and includes the l-zudo-bump plan exactly once. Follow its review and installation procedure using those rows. Forward --dry-run, never write files, install, copy, regenerate or commit during dry-run. Treat unavailable, malformed, network or auth results as blockers, never as clean.

Reconcile published advisories, vulnerable ranges, dependency paths and verified remediation versions with compatible patch/minor proposals. Review pre-1.0 compatibility separately. Prefer narrow fixes. Hold unplanned fixes for separate review. Never force fixes, suppress findings, relax age/trust rules, override broadly or include unrelated majors. Retain scoped exceptions. Never install with npm in the pnpm project.

On separate explicit authorization apply the single reviewed array grouped by lock root with --composite --apply FILE. Revalidation is mandatory. Install and test each affected root once per plan as in l-zudo-bump. Run the resolver with --composite --after --json for final native reports only. Compare each advisory and severity to baseline, list new, resolved and outstanding risks, failed checks and blockers with reasons. Never release.
