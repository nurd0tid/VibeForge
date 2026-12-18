import type { NextConfig } from "next";
import { cpSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import monaco from "monaco-editor/package.json";

/**
 * The code editor is served from this app, never from a CDN, so it opens offline (src/components/common/monaco.ts
 * loads /monaco/vs). Copied once per version; the folder is ignored by Git. Editor interface translations are left
 * out: the app does not select one.
 */
function copyEditorAssets() {
  const target = path.join(process.cwd(), "public", "monaco");
  const marker = path.join(target, `version-${monaco.version}`);
  if (existsSync(marker)) return;
  const temporary = `${target}.${process.pid}.tmp`;
  const source = path.join(process.cwd(), "node_modules", "monaco-editor");
  cpSync(path.join(source, "min", "vs"), path.join(temporary, "vs"), {
    recursive: true, dereference: true, filter: (file) => !/nls\.messages\.[a-z-]+\.js(\.js)?$/.test(file),
  });
  cpSync(path.join(source, "LICENSE"), path.join(temporary, "LICENSE"), { dereference: true });
  mkdirSync(path.join(temporary, path.basename(marker)));
  rmSync(target, { recursive: true, force: true });
  renameSync(temporary, target);
}
copyEditorAssets();

const nextConfig: NextConfig = {
  output: "standalone",
  devIndicators: false,
  // Images are local files served as they are. Without the optimizer, sharp and its LGPL libvips binary (about
  // 17 MB) are not traced into the desktop server (docs/legal/ASSET_PROVENANCE.md).
  images: { unoptimized: true },
  // The desktop opens a single workspace. Other routes load on first use.
  // src/proxy.ts sits in front of the API; past this size a request body would be cut off (chat attachments, file saves).
  experimental: { preloadEntriesOnStart: false, proxyClientMaxBodySize: "200mb" },
  allowedDevOrigins: ["127.0.0.1"],
  serverExternalPackages: ["ssh2", "pg", "mysql2", "node-pty", "prettier"],
  outputFileTracingIncludes: { "/api/workspace/terminal/session": ["./node_modules/node-pty/prebuilds/**/*"] },
  outputFileTracingExcludes: {
    "*": ["./release/**", "./desktop/server/**", "./crates/**/target/**", "./.git/**", "./.env*", "./.vibeforge/**", "./node_modules/sharp/**", "./node_modules/@img/**", "./node_modules/.pnpm/sharp@*/**", "./node_modules/.pnpm/@img+*/**"],
  },
  async redirects() {
    return [
      {
        source: "/",
        destination: "/dashboard",
        permanent: false,
      },
      // Flutter Devices and Flutter Web Preview are surfaces of Flutter Builder; keep old links working.
      { source: "/flutter", destination: "/flutter-builder?surface=devices", permanent: false },
      { source: "/flutter-preview", destination: "/flutter-builder?surface=web", permanent: false },
    ];
  },
};

export default nextConfig;
