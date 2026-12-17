import { compressImage, CompressionError } from "./compressor/dist/index.js";

const root = document.getElementById("compressor-demo");
const t = (en, ja) => document.documentElement.lang === "ja" ? ja : en;

// Only fixed UI strings enter the template. File names and contents stay local.
root.innerHTML = `
  <label>${t("Choose PNG or JPEG", "PNG または JPEG を選択")}
    <input type="file" accept="image/png,image/jpeg">
  </label>
  <div>
    <button type="button" id="sample">${t("Compress sample", "サンプルを圧縮")}</button>
    <button type="button" id="clear" disabled>${t("Clear", "クリア")}</button>
  </div>
  <div role="status" aria-atomic="true"></div>
  <img hidden alt="${t("Result preview", "結果のプレビュー")}">
  <a hidden download>${t("Download WebP", "WebP をダウンロード")}</a>
`;

const file = root.querySelector("input");
const sample = root.querySelector("#sample");
const clear = root.querySelector("#clear");
const status = root.querySelector('[role="status"]');
const preview = root.querySelector("img");
const download = root.querySelector("a");
let active;
let url;

function reset() {
  active?.abort();
  active = undefined;
  file.value = "";
  preview.hidden = download.hidden = true;
  preview.removeAttribute("src");
  download.removeAttribute("href");
  if (url) URL.revokeObjectURL(url);
  url = undefined;
  clear.disabled = true;
  clear.textContent = t("Clear", "クリア");
  status.textContent = "";
}

async function run(input) {
  reset();
  const controller = active = new AbortController();
  const { signal } = controller;
  clear.disabled = false;
  clear.textContent = t("Cancel", "キャンセル");
  status.textContent = t("Compressing…", "圧縮中…");
  try {
    const result = await compressImage(await input, { signal });
    signal.throwIfAborted();
    const { width, height, originalSize, size, mimeType, compressed } = result;
    const outcome = compressed ? t("Converted", "変換完了") : t("Original kept", "元の画像を保持");
    status.textContent = `${outcome} · ${mimeType} · ${width} × ${height} · ${originalSize} → ${size} ${t("bytes", "バイト")}`;
    // Use the detected type even when the input File has a misleading label.
    url = URL.createObjectURL(result.blob.slice(0, size, mimeType));
    preview.src = url;
    preview.hidden = false;
    if (compressed) {
      download.href = url;
      download.download = "compressed.webp";
      download.hidden = false;
    }
  } catch (error) {
    if (signal.aborted) return;
    const code = error instanceof CompressionError ? error.code : t("Browser error", "ブラウザーエラー");
    status.textContent = code + t(". Try another static PNG or JPEG, or check worker support.",
      "。別の静止 PNG・JPEG を試すか、ワーカーの対応状況を確認してください。");
  } finally {
    if (active === controller) {
      active = undefined;
      clear.textContent = t("Clear", "クリア");
    }
  }
}

sample.onclick = () => {
  const tile = document.createElement("canvas");
  tile.width = tile.height = 256;
  const ctx = tile.getContext("2d");
  run(new Promise((resolve, reject) => {
    ctx.fillStyle = "#116457";
    ctx.fillRect(32, 32, 192, 192);
    tile.toBlob(blob => blob ? resolve(blob) : reject(Error("PNG")));
  }));
};
file.onchange = () => {
  if (file.files.length) run(file.files[0]);
};
clear.onclick = () => {
  const cancelled = Boolean(active);
  reset();
  status.textContent = cancelled ? t("Cancelled", "キャンセルしました") : t("Cleared", "クリアしました");
  sample.focus();
};
window.addEventListener("pagehide", reset);
