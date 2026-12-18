'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Database } from 'lucide-react';
import { workbenchRequest, type Connection } from '@/features/remote/client';
import { docker } from './client';
import { buttonClass, useConfirm } from './ui';

type Candidate = {
  engine: 'postgres' | 'mysql'; host: string; port: number; username: string; database: string;
  password: string; passwordSource: string; passwordKnown: boolean; vpsId?: string;
  container: { id: string; name: string; image: string }; compose: { project: string; service: string | null } | null; suggestedName: string;
};

const engineName = { postgres: 'PostgreSQL', mysql: 'MySQL' } as const;

/**
 * XWB-0002: build a Database Workbench connection from a database container's published port and environment, confirm
 * it (password masked), save it through the normal connection-profile API and open it. An identical saved connection
 * is reused rather than duplicated. New connections are read-only unless the user allows writes.
 */
export function OpenInDatabase({ context, containerId, label = 'Open in Database…' }: { context: string; containerId: string; label?: string }) {
  const confirm = useConfirm();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function open() {
    setBusy(true);
    setError('');
    try {
      const found = await docker<Candidate>({ action: 'database-candidate', context, id: containerId });
      const database = found.database || (found.engine === 'mysql' ? 'information_schema' : found.username);
      const answer = await confirm({
        title: `Open ${found.container.name} in the Database Workbench?`, context,
        resources: [
          `${engineName[found.engine]} · ${found.username}@${found.host}:${found.port}/${database}${found.vpsId ? ' (on the server, through its SSH tunnel)' : ''}`,
          `Password: ${found.passwordKnown ? '••••••' : 'not saved'} (${found.passwordSource})`,
          found.compose ? `Compose ${found.compose.project}${found.compose.service ? ` · service ${found.compose.service}` : ''}` : `Container ${found.container.name} (${found.container.image})`,
        ],
        description: 'VibeForge saves this connection with the password from the container environment and opens it. The connection is read-only unless you allow writes. Nothing is changed in the container.',
        confirmLabel: 'Save and open', option: 'Allow writes from this connection',
      });
      if (!answer.confirmed) return;
      const { profiles } = await workbenchRequest<{ profiles: Connection[] }>('/api/remote/profiles');
      const same = profiles.find((profile) => profile.kind === 'database' && profile.engine === found.engine && profile.host === found.host
        && profile.port === found.port && profile.username === found.username && profile.database === database && (profile.vpsId ?? null) === (found.vpsId ?? null) && !profile.socketPath);
      let id = same?.id;
      if (!id || (same && same.kind === 'database' && same.readOnly === answer.option)) {
        const saved = await workbenchRequest<{ profile?: { id: string }; id?: string }>('/api/remote/profiles', {
          ...(id ? { id } : {}),
          kind: 'database', name: same?.name ?? `${found.suggestedName} (container)`.slice(0, 120), engine: found.engine, host: found.host, port: found.port,
          username: found.username, database, tls: false, readOnly: !answer.option, ...(found.vpsId ? { vpsId: found.vpsId } : {}),
          ...(found.passwordKnown && found.password ? { password: found.password } : {}),
        });
        id = saved.profile?.id ?? saved.id;
      }
      if (!id) throw new Error('The connection was not saved.');
      try { localStorage.setItem('vibeforge.selected.database', id); } catch { /* the page falls back to the first connection */ }
      await queryClient.invalidateQueries({ queryKey: ['workbench-connections'] });
      router.push('/database');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1">
      <button type="button" className={buttonClass} disabled={busy} onClick={() => void open()} data-docker-open-database={containerId}>
        <Database className="size-3.5" />{busy ? 'Reading container…' : label}
      </button>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** Containers worth offering "Open in Database" for: a PostgreSQL or MySQL port, or a database image. */
export function looksLikeDatabase(image: string, ports: number[]) {
  return ports.includes(5432) || ports.includes(3306) || /(^|\/)(postgres|postgresql|postgis|timescaledb|mysql|mariadb|percona)(:|@|$)/i.test(image);
}
