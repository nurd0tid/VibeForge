import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  devIndicators: false,
  allowedDevOrigins: ["127.0.0.1"],
  serverExternalPackages: ["ssh2", "pg", "mysql2", "node-pty", "prettier"],
  outputFileTracingIncludes: { "/api/workspace/terminal/session": ["./node_modules/node-pty/prebuilds/**/*"] },
  outputFileTracingExcludes: {
    "*": ["./release/**", "./desktop/server/**", "./.git/**", "./.vibeforge/providers.local.json*", "./.vibeforge/connections.local.json*"],
  },
  async redirects() {
    return [
      {
        source: "/",
        destination: "/dashboard",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
