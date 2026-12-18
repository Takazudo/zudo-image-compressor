export interface CompressOptions {
  signal?: AbortSignal;
  workerUrl?: URL;
}
export type CompressionResult = {
  blob: Blob;
  width: number;
  height: number;
  originalSize: number;
  size: number;
} & (
  | { compressed: true; mimeType: "image/webp" }
  | { compressed: false; mimeType: "image/png" | "image/jpeg" }
);
export type CompressionErrorCode =
  | "UNSUPPORTED_FORMAT"
  | "ANIMATED"
  | "INVALID_IMAGE"
  | "LIMIT_EXCEEDED"
  | "DECODE_FAILED"
  | "WORKER_FAILED"
  | "WASM_FAILED"
  | "ENCODE_FAILED"
  | "TIMEOUT";
export class CompressionError extends Error {
  constructor(readonly code: CompressionErrorCode) {
    super(code);
    this.name = "CompressionError";
  }
}

const waiting = new Set<() => void>();
let busy = false;
function pump() {
  if (busy) return;
  const next = waiting.values().next().value;
  if (next) {
    waiting.delete(next);
    busy = true;
    next();
  }
}

function trustedWorker(url: URL): boolean {
  if (url.username || url.password) return false;
  if (url.protocol === "https:" || url.protocol === "http:")
    return url.origin === location.origin;

  // Only the fixed bundled asset is eligible. Opaque origins never match.
  const local = "tauri://localhost";
  if (
    url.href !== local + "/assets/compressor-worker.js" ||
    url.origin !== local ||
    globalThis.origin !== local ||
    location.origin !== local
  )
    return false;
  const page = new URL(location.href);
  return (
    page.origin === local &&
    page.protocol === "tauri:" &&
    page.host === "localhost" &&
    !page.username &&
    !page.password
  );
}

export async function compressImage(
  input: Blob,
  { signal, workerUrl }: CompressOptions = {},
): Promise<CompressionResult> {
  signal?.throwIfAborted();
  if (typeof Blob === "undefined" || !(input instanceof Blob) || !input.size)
    throw new CompressionError("INVALID_IMAGE");
  if (input.size > 33554432) throw new CompressionError("LIMIT_EXCEEDED");
  if (typeof Worker === "undefined")
    throw new CompressionError("WORKER_FAILED");
  let external: string | undefined;
  if (workerUrl !== undefined) {
    if (!(workerUrl instanceof URL))
      throw new CompressionError("WORKER_FAILED");
    try {
      const url = new URL(workerUrl.href);
      if (trustedWorker(url)) external = url.href;
    } catch {
      // Malformed URL or missing document context.
    }
    if (!external) throw new CompressionError("WORKER_FAILED");
  }
  return new Promise((resolve, reject) => {
    let active = false,
      done = false,
      worker: Worker | undefined,
      local: string | undefined,
      timer: number | undefined;
    function finish(result?: CompressionResult, error?: unknown) {
      if (done) return;
      done = true;
      waiting.delete(start);
      signal?.removeEventListener("abort", abort);
      clearTimeout(timer);
      if (worker) {
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        worker.terminate();
      }
      if (local) URL.revokeObjectURL(local);
      if (signal?.aborted) reject(signal.reason);
      else if (result) resolve(result);
      else reject(error);
      if (active) {
        busy = false;
        queueMicrotask(pump);
      }
    }
    function abort() {
      finish();
    }
    function failed() {
      finish(undefined, new CompressionError("WORKER_FAILED"));
    }
    async function start() {
      active = true;
      timer = setTimeout(
        () => finish(undefined, new CompressionError("TIMEOUT")),
        30000,
      );
      try {
        if (!external) {
          const { default: source } = await import("./source.js");
          if (done) return;
          local = URL.createObjectURL(
            new Blob([source], { type: "text/javascript" }),
          );
        }
        if (done || signal?.aborted) return abort();
        worker = new Worker(external ?? local!, { type: "module" });
        worker.onerror = worker.onmessageerror = failed;
        worker.onmessage = ({ data }) => {
          if (done) return;
          if (data?.error)
            return finish(undefined, new CompressionError(data.error));
          if (!data) return failed();
          const { width, height, mimeType, bytes } = data;
          if (
            !Number.isInteger(width) ||
            !Number.isInteger(height) ||
            width <= 0 ||
            height <= 0 ||
            width > 8192 ||
            height > 8192 ||
            width * height > 8388608 ||
            !["image/jpeg", "image/png"].includes(mimeType)
          )
            return failed();
          const common = { width, height, originalSize: input.size };
          if (bytes === null)
            return finish({
              ...common,
              compressed: false,
              blob: input,
              size: input.size,
              mimeType,
            });
          if (
            !(bytes instanceof ArrayBuffer) ||
            !bytes.byteLength ||
            bytes.byteLength >= input.size
          )
            return failed();
          const blob = new Blob([bytes], { type: "image/webp" });
          finish({
            ...common,
            compressed: true,
            blob,
            size: blob.size,
            mimeType: "image/webp",
          });
        };
        worker.postMessage(input);
      } catch {
        failed();
      }
    }
    signal?.addEventListener("abort", abort, { once: true });
    waiting.add(start);
    pump();
  });
}
