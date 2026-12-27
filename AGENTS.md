# Compressor project rules

Use explicit invocation and authorization for writes. Keep shared rules here. Apply any narrower instructions in their directories. Read each requested skill directly at `.agents/skills/<name>/SKILL.md` if discovery is unavailable.

- `l-release` prepares a frozen round under [RELEASE.md](RELEASE.md). Legacy `l-make-release` forwards all arguments.
- `l-release-audit` inspects coverage without changes.
- `l-release-recover` reconciles interrupted work without resubmission.
- `l-zudo-bump` plans scoped updates. `l-deps-bump` includes that plan once with advisory and third-party review.

Use feature and sync PRs to develop after cutover. Until it exists use main. Reserve main thereafter for reviewed release integration, metadata and approved corrections. Require current package and documentation checks and handoff rehearsal. Only protected main can deploy docs automatically. A merge never authorizes npm publication. Never change trust, secrets, settings or tags. Preserve the single-attempt receipt and owner gates, including initial registration and the historical 0.2.0 exception.

Use mise.toml pins. At root run `pnpm install --frozen-lockfile`, `pnpm format:check`, `pnpm build` (includes tsc), verify unchanged THIRD_PARTY_NOTICES, `pnpm test`, `node --test scripts/release/test.mjs scripts/release/*.test.mjs`, and `pnpm test:packed` with Pillow 13 and Playwright Chromium, Firefox and WebKit. Follow [docs/README.md](docs/README.md) separately with Node 26.15.0 and npm ci. Keep EN/JA routes and examples paired. Review archive allowlists and generated docs for internal content.

Run `node scripts/agent-workflows/check.mjs` and `node --test scripts/agent-workflows/contract.test.mjs` before pushing. Regenerate thin entries with the checker's explicit `--write` option after canonical description changes. Keep regular files and one common body per skill. Do not copy user settings.
