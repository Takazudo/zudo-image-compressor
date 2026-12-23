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

The docs workflow validates PRs and pushes to main affecting docs or the workflow. It never deploys. After the clean install and browser checks above, use these commands in a clean Linux checkout with GNU tar and a fresh temporary directory.

```sh
export RUNNER_TEMP="$(mktemp -d)"
npm run check:prebuilt
node scripts/prebuilt.js > "$RUNNER_TEMP/SHA256SUMS"
bash scripts/handoff.sh
```

The locked adapter converts the tested dist into Cloudflare Build Output v1. The pinned cf CLI performs a [credential-free dry run](https://developers.cloudflare.com/cf/ci/). The verifier compares both bundled modules and every asset against dist, checks the complete evaluated configuration, then hashes the files in bytewise path order. The archive round trip checks those hashes again. This proves local input consistency only. The CLI cannot verify remote ownership, current traffic, effective headers or authorization in a dry run.

Only a protected main push in the upstream repo retains `docs-<sha>-<run>-<attempt>-<tarball-sha256>` for 30 days, subject to repository limits. It contains production.tar.gz, SHA256SUMS and receipt.txt. Keep the outer Actions artifact ID and digest separate from the archive and manifest hashes. A successful upload alone grants no deployment authority.

### Admission and production hold

On protected upstream main pushes the deployment candidate workflow independently rebuilds with the lockfile. It verifies the protected head and effective rules, both first-attempt push workflows and successful named jobs, the retained artifact ID, expiry, tarball digest in the artifact name and the outer provider digest. The read-only Actions token authenticates these GitHub reads and retrieves the archive by ID. It must match the independent archive and manifest byte for byte. The job checks the receipt and repeats admission. Missing or ambiguous evidence, older artifact names, retries, API errors, pagination or timeouts stop the candidate. Only queued or running checks are polled, at most 15 times with 30-second spacing. No external credential is required for this job.

For [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) the equivalent **candidate only** command from docs/ is `bash scripts/workers-candidate.sh` on Node 26.15.0 with Git metadata and GNU tar. It requires WORKERS_CI, build UUID, branch main and a commit SHA matching HEAD. Public GitHub reads bind the rebuild to the CI digest without relying on anonymous artifact downloads. This compares compiled bytes against the browser-tested build. The archive still comes from the local rebuild in this mode.

Do not connect a second push deploy. Workers Builds uses a user token and runs its own deploy command after the build. Production branch and [preview triggers](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/) are provider settings. Public GitHub reads cannot verify those settings or the live Worker. Neither option atomically locks GitHub main across a Cloudflare traffic change. Actions serializes candidates, retrieves the actual CI archive, isolates the rollout job and can recheck before submission. A newer push after the final check still requires reconciliation. If atomic cross-provider exclusion is mandatory, keep rollout disabled.

### Rollout remains disabled

The first protected [candidate run](https://github.com/Takazudo/zudo-image-compressor/actions/runs/50045972757) for `05b657c354de5afcfe3075a8b81e2f579c41ef38` passed. It matched Documentation checks 50045972721 and Package CI 50045972731, downloaded artifact 17110733156, reproduced 308 files and skipped rollout. That run predates the raw ZIP and provider checks below.

- Compare the entire admission record again in the isolated rollout job, including both run IDs. Download the ZIP without automatic extraction. Check its digest, exact receipt, unique safe regular files and reconstructed manifest before writing files into a fresh directory. No Cloudflare access is needed. The candidate also compares the archive and manifest to its own rebuild.
- Before activation, confirm a fresh protected candidate passes this path. Independently verify a main-only docs-production environment and the provider response contract. The disabled job expects an approved DOCS_BASELINE JSON record with account, zone, domain, deployment and version IDs. It rejects a changed baseline, an unserved newer version, split traffic, routes for the Worker or overlapping the hostname in the target zone, extra domains, unexpected bindings, workers.dev or previews. Missing evidence must stop rollout. This cannot certify routes in other zones or prevent concurrent external writes.
- The final job would compare admission before and after one submission, log prior and observed IDs, and require a new single active version with the source and artifact marker. Confirm the actual settings annotation and domain fields with read-only provider evidence before activation. No retry on timeout, changed main, failed post-check or uncertain outcome. Freeze subsequent submissions, compare deployment and version history and inspect the public site even if the runner died. A hard interruption can prevent in-process readback. Advance the trusted baseline only after reconciling the previous outcome. Durable automated baseline advancement is outside this disabled change.
- Check HTTPS, both locale roots and demo routes, JS MIME, icons, browser conversion without image uploads, and a genuine 404. If a regression requires [rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/), pause automation, verify the prior version and its assets are retained, restore it and recheck traffic, assets and domain. Rollback does not restore zone settings or external resources.

### Permission blocker

The [Cloudflare API schema](https://github.com/cloudflare/api-schemas/blob/main/openapi.json) lists **Individual Workers Editor** for POST versions and deployments. For this existing Worker, POST `/accounts/{account_id}/workers/scripts/{script_name}/assets-upload-session` lists only **Workers Admin** or **Workers Scripts Write**. These are account-level grants. GET `/accounts/{account_id}/workers/domains` also has no individual Worker scope. Zone route inspection requires separate read access. Dispatch namespace endpoints target different resources. No verified worker-only alternative covers this complete Workers Assets deployment.

[cf in CI](https://developers.cloudflare.com/cf/ci/) uses CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN. The hard-disabled job references them only for the final step. Do not provision broad credentials to bypass the gap. Keep deployment off pending an approved authorization boundary and independent review. Never enable a parallel native Git deploy, previews, automatic retry or force replacement.
