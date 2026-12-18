import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { isSealed, migrateFile, open, openOrKeep, seal, sealFor, secretBoxAvailable, writePrivateFile } from '../secret-box.ts';

const host = z.string().trim().min(1).max(255).regex(/^[a-zA-Z0-9_.:-]+$/);
const port = z.number().int().min(1).max(65535);
const label = z.string().trim().min(1).max(100);
const password = z.string().max(8192).optional();
const id = z.uuid();

const profileSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('vps'), id: id.optional(), name: label, host, port,
    username: label, password, privateKey: z.string().max(65536).optional(),
    passphrase: password,
    useSshAgent: z.boolean().optional(),
    // An explicit agent socket (OpenSSH agent, 1Password, gpg-agent) or Windows named pipe; empty uses SSH_AUTH_SOCK.
    agentSocket: z.string().trim().max(4096)
      .refine((value) => path.isAbsolute(value) || /^\\\\[.?]\\pipe\\[^\\]+$/i.test(value) || value === 'pageant', 'agentSocket')
      .optional(),
    fingerprint: z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/),
  }),
  z.object({
    kind: z.literal('database'), id: id.optional(), name: label, host, port,
    username: label, password, engine: z.enum(['postgres', 'mysql']), database: label,
    vpsId: id.optional(), tls: z.boolean(), readOnly: z.boolean(),
    socketPath: z.string().max(4096).refine(path.isAbsolute).optional(),
    tlsCa: z.string().trim().max(65536).optional(),
    mysqlPublicKey: z.string().trim().max(16384).regex(/^-----BEGIN (?:RSA )?PUBLIC KEY-----[\s\S]+-----END (?:RSA )?PUBLIC KEY-----$/).optional(),
  }),
]);

type Input = z.infer<typeof profileSchema>;
export type VpsProfile = Omit<Extract<Input, { kind: 'vps' }>, 'id'> & { id: string };
export type DatabaseProfile = Omit<Extract<Input, { kind: 'database' }>, 'id'> & { id: string };
type Profile = VpsProfile | DatabaseProfile;

export function profileFile() {
  return process.env.VIBEFORGE_CONNECTIONS_FILE
    || path.join(/* turbopackIgnore: true */ process.cwd(), '.vibeforge', 'connections.local.json');
}

// P0-SEC-0002: passwords, private keys and passphrases are sealed at rest (see secret-box.ts).
const secretFields = ['password', 'privateKey', 'passphrase'] as const;
type SecretField = typeof secretFields[number];
const mapSecrets = (profiles: Profile[], change: (value: string | undefined) => string | undefined) =>
  profiles.map((profile) => {
    const next = { ...profile } as Record<string, unknown>;
    for (const field of secretFields) if (typeof next[field] === 'string') next[field] = change(next[field] as string);
    return next as Profile;
  });

function readProfiles(): Profile[] {
  const file = profileFile();
  let stored: Profile[];
  try { stored = JSON.parse(readFileSync(file, 'utf8')); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new Error('Could not read the local connection profiles.', { cause: error });
  }
  const plain = mapSecrets(stored, openOrKeep);
  const legacy = stored.some((profile) => secretFields.some((field: SecretField) => {
    const value = (profile as Record<string, unknown>)[field];
    return typeof value === 'string' && value !== '' && !isSealed(value);
  }));
  if (legacy && secretBoxAvailable()) {
    migrateFile(file, JSON.stringify(mapSecrets(plain, seal), null, 2), (written) => {
      const reread = mapSecrets(JSON.parse(written) as Profile[], openOrKeep);
      return JSON.stringify(reread) === JSON.stringify(plain);
    });
  }
  return plain;
}

function writeProfiles(profiles: Profile[]) {
  writePrivateFile(profileFile(), JSON.stringify(mapSecrets(profiles, sealFor(profileFile())), null, 2));
}

/** Whether saved connection secrets are encrypted at rest on this server. */
export const connectionSecretsEncrypted = secretBoxAvailable;

function publicProfile(profile: Profile) {
  if (profile.kind === 'vps') {
    const { password, privateKey, passphrase, ...fields } = profile;
    return { ...fields, hasPassword: Boolean(password), hasPrivateKey: Boolean(privateKey), hasPassphrase: Boolean(passphrase) };
  }
  const { password, ...fields } = profile;
  return { ...fields, hasPassword: Boolean(password) };
}

export function listProfiles() {
  return readProfiles().map(publicProfile);
}

export function getProfile(kind: 'vps', id: string): VpsProfile;
export function getProfile(kind: 'database', id: string): DatabaseProfile;
export function getProfile(kind: Profile['kind'], id: string) {
  const profile = readProfiles().find((entry) => entry.kind === kind && entry.id === id);
  if (!profile) throw new Error('Connection profile was not found.');
  // A secret that stayed sealed is reported here, when it is needed.
  return mapSecrets([profile], open)[0];
}

function resolveProfile(input: unknown, profiles: Profile[]) {
  const parsed = profileSchema.safeParse(input);
  if (!parsed.success) throw new Error(`Invalid connection field: ${parsed.error.issues[0]?.path.join('.') || 'profile'}.`);
  const next = parsed.data;
  const previous = profiles.find((item) => item.id === next.id);
  if (next.id && previous?.kind !== next.kind) throw new Error('Connection profile was not found.');
  if (next.kind === 'database' && next.vpsId && !profiles.some((item) => item.kind === 'vps' && item.id === next.vpsId)) {
    throw new Error('Select a saved VPS for the SSH tunnel.');
  }
  if (next.kind === 'database' && next.socketPath && (next.vpsId || next.tls)) throw new Error('A database socket is a local connection. Select Direct and disable TCP TLS for this profile.');
  const sameAccount = previous?.host === next.host && previous.port === next.port && previous.username === next.username
    && (next.kind === 'vps' || (previous.kind === 'database' && next.socketPath === previous.socketPath && next.vpsId === previous.vpsId && next.engine === previous.engine));
  const profile: Profile = {
    ...next,
    id: next.id || randomUUID(),
    password: next.password || (sameAccount ? previous?.password : undefined),
    ...(next.kind === 'vps' ? {
      privateKey: next.privateKey || (sameAccount && previous.kind === 'vps' ? previous.privateKey : undefined),
      passphrase: next.passphrase || (!next.privateKey && sameAccount && previous.kind === 'vps' ? previous.passphrase : undefined),
    } : {}),
  };
  return profile;
}

export function testDatabaseProfile(input: unknown) {
  const profile = resolveProfile(input, readProfiles());
  if (profile.kind !== 'database') throw new Error('Select a database engine.');
  return mapSecrets([profile], open)[0] as DatabaseProfile;
}

export function saveProfile(input: unknown) {
  const profiles = readProfiles();
  const profile = resolveProfile(input, profiles);
  writeProfiles([...profiles.filter((entry) => entry.id !== profile.id), profile]);
  return publicProfile(profile);
}

export function removeProfile(id: string) {
  const profiles = readProfiles();
  if (profiles.some((item) => item.kind === 'database' && item.vpsId === id)) {
    throw new Error('Change or remove the database profiles that use this SSH tunnel first.');
  }
  writeProfiles(profiles.filter((entry) => entry.id !== id));
}

export const sshAddressSchema = z.object({ host, port });
