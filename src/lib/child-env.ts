// The environment for programs VibeForge starts in a user's project: terminals, agent commands, Git (and its hooks),
// package managers, builds, debuggers and language servers. VibeForge's own settings, stored credentials (the NocoDB
// token, the encryption key) and packaging variables stay out. NODE_ENV and NODE_PATH are left out too: the packaged
// server sets them for itself, and an inherited NODE_ENV=production makes npm skip a project's dev dependencies.
const OWN = /^(VIBEFORGE_|NOCODB_|NEXT_|__NEXT|TURBOPACK|ELECTRON_|NODE_PATH$|NODE_ENV$|PORT$|HOSTNAME$)/i;

export function childEnvironment(extra: Record<string, string> = {}, base: Record<string, string | undefined> = process.env): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(Object.entries(base).filter(([name]) => !OWN.test(name))), ...extra } as unknown as NodeJS.ProcessEnv;
}
