import { defineConfig } from "zfb/config";
import { zudoDoc } from "@takazudo/zudo-doc/config";

export default defineConfig(
  zudoDoc({
    chromeBindingsModule: "./src/chrome-bindings.ts",
    siteName: "zudo-image-compressor",
    siteDescription: "Compress PNG and JPEG images locally in a browser worker.",
    siteUrl: "https://zudo-image-compressor.zudolab.dev",
    adapter: "@takazudo/zfb-adapter-cloudflare",
    logo: "/favicon.svg",
    headerBrand: { icon: "/favicon.svg" },
    favicon: {
      svg: "/favicon.svg",
      ico: "/favicon.ico",
      png32: "/favicon-32x32.png",
      png16: "/favicon-16x16.png",
    },
    metaTags: {
      description: true,
      keywords: false,
      ogImage: "/img/social-card.png",
      ogSiteName: true,
      twitterCard: "summary_large_image",
    },
    home: {
      wide: true,
      introMarkdown: "Try version 0.2.0 in your browser.\n\nKeep every pixel of a transparent PNG or trade JPEG detail for a smaller file. If WebP would take as much space or more, you get the original back.",
      sections: [
        { type: "doc-cards", docs: ["getting-started/installation", "getting-started/usage", "reference/api", "reference/formats", "reference/workers", "getting-started/example"] },
        { type: "site-tree" },
      ],
    },
    locales: {
      ja: {
        label: "JA",
        description: "ブラウザーのワーカーで PNG と JPEG を端末内で圧縮します。",
        introMarkdown: "ブラウザーでバージョン 0.2.0 を試せます。\n\n透過 PNG は画素値を保ち、JPEG は画質と容量のバランスを取って WebP に変換します。サイズが小さくならない場合は元の画像を返します。",
        dir: "src/content/docs-ja",
      },
    },
    githubUrl: "https://github.com/Takazudo/zudo-image-compressor",
    sidebarResizer: true,
    sidebarToggle: true,
    tocToggle: true,
    headerNav: [
      { label: "Guide", path: "/docs/getting-started", categoryMatch: "getting-started" },
      { label: "Reference", path: "/docs/reference", categoryMatch: "reference" },
    ],
    headerRightItems: [
      {
        type: "component",
        component: "github-link",
      },
      {
        type: "component",
        component: "theme-toggle",
      },
      {
        type: "component",
        component: "search",
      },
      {
        type: "component",
        component: "language-switcher",
      },
    ],
  }),
);
