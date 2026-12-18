# Changelog

## 0.2.0

Allow an explicit bundled worker on verified `tauri://localhost` origins at `/assets/compressor-worker.js`. HTTP(S) and default worker delivery remain unchanged. See the README for tested scope and runtime requirements.

## 0.1.0

Compress static PNG and JPEG images locally in a browser worker with `compressImage`. PNG conversion preserves RGBA8 pixels. JPEG conversion respects image orientation. When WebP would not be smaller, the result returns the original input.

Includes TypeScript declarations, cancellation via AbortSignal, and a standalone worker export for same-origin deployment.
