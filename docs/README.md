# Compressor documentation

Generated with create-zudo-doc 19.1.1. Run these commands in docs/ with Node 26.15.0.

```sh
npm ci --ignore-scripts
npm run validate
CHROME_BIN="$(command -v google-chrome)" npm run check:browser
npm run dev
```

The docs use their own npm lock. The pinned pnpm executable is for ZFB adapter dispatch only. Keep the package build and release jobs independent.

Edit matching MDX paths under src/content/docs and src/content/docs-ja. Getting started covers the first browser integration. Reference covers API contracts, format limits, operations and release status. Keep code blocks identical. Validation builds the site, checks types and collections, compares routes and snippets, checks internal links, anchors and images, and validates HTML content models.

## Demo and upgrades

The demo uses npm 0.2.0. Development and build copy the locked package's browser modules, matching worker and license notices into public/compressor/. Keep these generated files out of Git. The demo processes a generated tile or a local file without uploading it. The browser check compares the built assets to the installed files and exercises both CSP modes, keyboard controls, cancellation, invalid input, original fallback, preview cleanup and actual PNG and JPEG conversion.

When upgrading, pin the reviewed version with npm install --save-exact, update both guides and changelogs, then repeat validation and the Chromium check from a clean install.

## Production build inputs

The adapter builds dist/_worker.js and static assets. Keep .assetsignore with the output. Use cloudflare.config.ts in production mode with the ASSETS binding, nodejs_compat and static-first 404-page handling. The only intended custom domain is zudo-image-compressor.zudolab.dev on Worker zudo-image-compressor-docs. Worker previews and workers.dev are disabled.

### Repeatable handoff

The docs checks run on PRs that touch docs and on every push to main. They never deploy. After the clean install and browser checks above, use these commands in a clean Linux checkout with GNU tar and a fresh temporary directory.

```sh
export RUNNER_TEMP="$(mktemp -d)"
npm run check:prebuilt
node scripts/prebuilt.js > "$RUNNER_TEMP/SHA256SUMS"
bash scripts/handoff.sh
```

The locked adapter converts the tested dist into Cloudflare Build Output v1. The pinned cf CLI performs a [credential-free dry run](https://developers.cloudflare.com/cf/ci/). The verifier compares both bundled modules and every asset against dist, checks the complete evaluated configuration, then hashes the files in bytewise path order. The archive round trip checks those hashes again. This proves local input consistency only. The CLI cannot verify remote ownership, current traffic, effective headers or authorization in a dry run.

Only a protected main push in the upstream repo retains `docs-<sha>-<run>-<attempt>-<tarball-sha256>` for 30 days, subject to repository limits. It contains production.tar.gz, SHA256SUMS and receipt.txt. Keep the outer Actions artifact ID and digest separate from the archive and manifest hashes. A successful upload alone grants no deployment authority.

### Admission

On protected upstream main pushes the candidate job of the Docs deployment workflow independently rebuilds with the lockfile. It verifies the protected head and effective rules, both first-attempt push workflows and successful named jobs, the retained artifact ID, expiry, tarball digest in the artifact name and the outer provider digest. The read-only Actions token authenticates these GitHub reads and retrieves the archive by ID. It must match the independent archive and manifest byte for byte. The job checks the receipt and repeats admission. Missing or ambiguous evidence, older artifact names, retries, API errors, pagination or timeouts stop the candidate. Only queued or running checks are polled, at most 15 times with 30-second spacing. If main moves on meanwhile, the run stops without failing, because the newer push deploys itself. No external credential is required for this job.

For [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) the equivalent **candidate only** command from docs/ is `bash scripts/workers-candidate.sh` on Node 26.15.0 with Git metadata and GNU tar. It requires WORKERS_CI, build UUID, branch main and a commit SHA matching HEAD. Public GitHub reads bind the rebuild to the CI digest without relying on anonymous artifact downloads. This compares compiled bytes against the browser-tested build. The archive still comes from the local rebuild in this mode.

Do not connect a second push deploy.

### Automatic deployment

Every push to main deploys the docs once Documentation checks, Package CI and the candidate job have passed. The deploy job verifies the retained archive again, checks that main has not moved, runs one `cf deploy --prebuilt`, reads back the active version and compares the public site with the archive, including the 404 responses. It never submits twice and never rolls back.

It needs these GitHub settings:

- Repository variable `CF_WORKERS_DEPLOY` set to `true`. With any other value the deploy job is skipped, so this is also the off switch.
- Environment `docs-production`, limited to the `main` branch, with the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

The token needs one permission on one account: **Workers Scripts: Edit**. It covers the asset upload, the version, the deployment and the existing custom domain. No zone permission is needed. Cloudflare has no narrower grant for this: the [API schema](https://github.com/cloudflare/api-schemas/blob/main/openapi.json) accepts only **Workers Admin** or **Workers Scripts Write** for the asset upload session. The token can therefore change every Worker in that account, which is why it is an environment secret that only main can read.

cf stops when the Worker was last changed outside cf, and that stop is kept. The one exception is the version uploaded by hand on 2026-12-17: the first automatic deploy may replace it with `--force`, but only while that exact version is active and none of its settings would change. To see the live settings and what a deploy would change, run the workflow with **inspect** checked. It only reads, and works while the off switch is set.

To deploy the current main again, run the workflow from the Actions tab on main. Reruns are refused. If a deploy fails, read the logged version change first: a failed command can still have moved traffic. For a regression, set `CF_WORKERS_DEPLOY` to `false`, then [roll back](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) to the logged previous version or fix main. Rollback does not restore zone settings or external resources.
