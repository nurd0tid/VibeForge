import { NextResponse } from 'next/server';

/** Lets the end-to-end harness confirm it drives the isolated test server (scripts/e2e-server.mjs), never real data. */
export function GET() {
  const isolated = process.env.VIBEFORGE_E2E_ISOLATED === '1';
  return NextResponse.json({
    isolated,
    nocodbConfigured: Boolean(process.env.NOCODB_BASE_ID && process.env.NOCODB_API_TOKEN),
    // The throwaway provider file of the isolated server, so a harness registers its fixture provider where this server
    // reads it. Only an isolated server answers it; the owner's file is never named.
    ...(isolated && process.env.VIBEFORGE_PROVIDER_CONFIG_FILE ? { providerConfigFile: process.env.VIBEFORGE_PROVIDER_CONFIG_FILE } : {}),
  });
}
