---
name: l-zudo-bump
description: Plan or explicitly apply reviewed @takazudo dependency updates across both lock roots.
---

Run `node scripts/agent-workflows/resolve-bumps.mjs all --json` from root. Replace all with space-separated exact scoped names. Default is plan only. Forward --dry-run throughout. In dry-run never write, redirect output to files, install, regenerate, copy, commit or push. Stop on any lookup, parse or inventory problem. If called by l-deps-bump use its existing scoped rows instead of running another resolver.

Compare published release notes and npm package diffs from installed to proposed versions. Review breaking APIs, defaults, browser support, peer ranges, stale tags, catalogs, overrides, templates, generated or vendored assets and ZUDO_DEPS_PINS.md if present, even with no changes. Keep exact/caret/tilde style, preserve indirect specs, never downgrade. Require an explicit decision before graduating a prerelease. Keep ZFB packages aligned and the compressor demo on a verified published version. Review both locale guides and changelogs and docs/scripts/assets.js.

Only on explicit apply authorization, supply the reviewed subset of the changes array as external JSON to the same command with --apply FILE. It revalidates candidates before editing manifests only. Reconcile consumer changes and pins, inspect each diff, update affected locks with pnpm 11.25.0 install at root or npm install --ignore-scripts --no-audit inside docs, then repeat frozen installs and impacted AGENTS.md checks. Report previous/new, rationale, tests, skipped specs and unresolved decisions. No publication.
