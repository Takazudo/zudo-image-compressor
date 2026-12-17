# Compressor documentation

Generated with create-zudo-doc 17.0.2. Run these commands in docs/ with Node 26.15.0.

```sh
npm ci --ignore-scripts
npm run validate
CHROME_BIN="$(command -v google-chrome)" npm run check:browser
npm run dev
```

The docs use their own npm lock. The pinned pnpm executable is for ZFB adapter dispatch only. Keep the package build and release jobs independent.

Edit matching MDX paths under src/content/docs and src/content/docs-ja. Getting started covers the first browser integration. Reference covers API contracts, format limits, operations and release status. Keep code blocks identical. Validation builds the site, checks types and collections, compares routes and snippets, checks internal links, anchors and images, and validates HTML content models.

## Demo and upgrades

The demo uses npm 0.1.0. Development and build copy the locked package's browser modules, matching worker and license notices into public/compressor/. Keep these generated files out of Git. The demo processes a generated tile or a local file without uploading it. The browser check compares the built assets to the installed files and exercises both CSP modes, keyboard controls, cancellation, invalid input, original fallback, preview cleanup and actual PNG and JPEG conversion.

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

On protected upstream main pushes the deployment candidate workflow independently rebuilds with the lockfile. It verifies the protected head and effective rules, both first-attempt push workflows and successful named jobs, the retained artifact ID, expiry, tarball digest in the artifact name and the outer provider digest. The read-only Actions token retrieves the archive by ID. It must match the independent archive and manifest byte for byte. The job checks the receipt and repeats admission. Missing or ambiguous evidence, older artifact names, retries, API errors, pagination or timeouts stop the candidate. Only queued or running checks are polled, at most 15 times with 30-second spacing. No external credential is required for this job.

For [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) the equivalent **candidate only** command from docs/ is `bash scripts/workers-candidate.sh` on Node 26.15.0 with Git metadata and GNU tar. It requires WORKERS_CI, build UUID, branch main and a commit SHA matching HEAD. Public GitHub reads bind the rebuild to the CI digest without relying on anonymous artifact downloads. This compares compiled bytes against the browser-tested build. The archive still comes from the local rebuild in this mode.

Do not connect a second push deploy. Workers Builds uses a user token and runs its own deploy command after the build. Production branch and [preview triggers](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/) are provider settings. Public GitHub reads cannot verify those settings or the live Worker. Neither option atomically locks GitHub main across a Cloudflare traffic change. Actions serializes candidates, retrieves the actual CI archive, isolates the rollout job and can recheck before submission. A newer push after the final check still requires reconciliation. If atomic cross-provider exclusion is mandatory, keep rollout disabled.

The rollout job is hard-disabled. Before separate activation review:

1. Verify a successful protected main candidate, including the authenticated archive read. Configure a main-only docs-production environment separately from npm. Recheck the current head and both runs immediately before submission. Never enable a PR or preview path.
2. Add authenticated provider preflight and post-deploy readback to the rollout. Log the immutable artifact ID, provider digest and both CI runs. Do not automatically retry an uncertain change.
3. Confirm existing Worker, account, canonical custom domain, zone, bindings and single active version. Record prior deployment and version IDs. Stop on unexpected routes, previews, traffic splits or drift. Do not force replacement. Preserve the domain and disabled public alternatives.
4. [Actions authentication](https://developers.cloudflare.com/cf/ci/) currently documents an API token and account ID. No direct GitHub OIDC exchange is established here. Reuse an approved scoped mechanism if available. Otherwise the owner must authorize a narrowly scoped token before automation. Limit Workers Scripts edit to the target account and any required domain permissions to the target zone. Verify exact permissions before enabling. Keep credentials confined to the final protected main step with a trusted pinned cf binary, no checkout scripts or dependency installs. With verified .cloudflare/output/v1 in a clean directory, the future command is `cf deploy --prebuilt --mode production`. Never run a second build or publish a preview.
5. Record source, CI URLs, hashes, new deployment and version IDs and traffic. Check HTTPS, EN/JA roots and example routes, JS MIME, icons, local conversion without image egress, search, navigation and a real 404. On uncertain submission inspect provider state before retrying. For a regression, pause automation and [roll back](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) to the retained known-good version, then verify assets, domain and traffic again. Rollback does not restore external resources or zone settings.
