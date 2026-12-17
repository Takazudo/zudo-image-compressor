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

## Release gates

The guide tracks draft #9. Before enabling the example, install the exact published package in an isolated client, test both worker modes under CSP, and verify local processing, keyboard controls, cancellation, original fallback and preview cleanup. Replace the installation placeholder and update both changelogs together.

## Future hosting inputs for C6

The adapter builds dist/_worker.js and static assets. Keep .assetsignore with the output. Use cloudflare.config.ts in production mode with the ASSETS binding, nodejs_compat and static-first 404-page handling. The only intended custom domain is zudo-image-compressor.zudolab.dev on Worker zudo-image-compressor-docs. Worker previews and workers.dev are disabled.

After manager approval and a fresh hostname, zone and Worker ownership check, a separate protected main job can validate the same revision, run `npm exec -- zfb-adapter-cloudflare package --mode production` and review `npm exec -- cf deploy --prebuilt --mode production --dry-run` before deployment. Only that protected workflow should receive scoped CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID. Verify HTTPS, both locale roots and deep links, assets, search, theme, navigation and a missing route returning HTTP 404. The PR workflow has no deployment step.
