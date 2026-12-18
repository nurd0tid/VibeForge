'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

const STATES = {
  ready: { label: 'On', variant: 'outline', text: 'Passwords, SSH keys, API keys and tokens are encrypted before they are saved on this computer.' },
  locked: { label: 'Locked', variant: 'destructive', text: 'Saved secrets are encrypted, but their key cannot be unlocked. New secrets are refused until it is. Quit VibeForge, open it again and allow access to the system key store when asked.' },
  none: { label: 'Off', variant: 'destructive', text: 'This computer offers no system key store to VibeForge, so saved passwords, keys and tokens are stored as plain text in files only your user account can read.' },
} as const;

type Affected = { label: string; items: string[] }[];
type KeyBridge = { resetSecretKey?: (request: { step: 'prepare' | 'commit' }) => Promise<{ ok?: boolean; error?: string; backup?: string | null }> };
const keyBridge = () => (window as Window & { vibeforgeDesktop?: KeyBridge }).vibeforgeDesktop?.resetSecretKey;

/** Last resort for a key that is lost for good. Offered only while secrets are locked. */
function ResetKey({ affected, problem }: { affected: Affected; problem?: string }) {
  const [step, setStep] = useState<'closed' | 'review' | 'working' | 'done'>('closed');
  const [error, setError] = useState('');
  const [backups, setBackups] = useState<string[]>([]);
  const count = affected.reduce((total, group) => total + group.items.length, 0);

  async function reset() {
    const reset = keyBridge();
    if (!reset) { setError('Open the VibeForge desktop app to reset the key.'); return; }
    setStep('working');
    setError('');
    try {
      const ready = await reset({ step: 'prepare' });
      if (ready.error) throw new Error(ready.error);
      const response = await fetch('/api/system/encryption', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' }, body: JSON.stringify({ action: 'reset', confirmed: affected }) });
      const result = await response.json() as { backups?: string[]; error?: string };
      if (!response.ok) throw new Error(result.error ?? 'The reset did not finish.');
      const finished = await reset({ step: 'commit' });
      if (finished.error) throw new Error(finished.error);
      setBackups([...(finished.backup ? [finished.backup] : []), ...(result.backups ?? [])]);
      setStep('done');
    } catch (failure) { setError((failure as Error).message); setStep('review'); }
  }

  if (step === 'done') {
    return (
      <div role="status" data-key-reset="done" className="space-y-2 text-sm">
        <p><strong>The key was reset.</strong> Quit VibeForge and open it again, then enter the removed secrets again. Until you do, new secrets are still refused.</p>
        {backups.length > 0 && <p className="text-muted-foreground">Kept as backups beside the originals: <span className="break-all font-mono text-xs">{backups.join(', ')}</span></p>}
      </div>
    );
  }
  if (step === 'closed') {
    return <Button variant="outline" disabled={Boolean(problem)} title={problem} onClick={() => setStep('review')}>Reset encryption key…</Button>;
  }
  return (
    <div role="alertdialog" aria-label="Reset the encryption key?" data-key-reset="review" className="space-y-3 rounded-md border border-destructive/50 bg-destructive/5 p-3 text-sm">
      <p>Try unlocking first: quit VibeForge, open it again and allow access to the system key store. A reset is for a key that is lost for good.</p>
      {count > 0 ? (
        <>
          <p><strong>{count === 1 ? 'This saved secret' : `These ${count} saved secrets`} will no longer be usable</strong> and must be entered again. Names, addresses and other settings stay.</p>
          <div className="max-h-60 space-y-2 overflow-auto rounded border border-border bg-background p-2" tabIndex={0} role="group" aria-label="Secrets that will no longer be usable">
            {affected.map((group) => <div key={group.label}><p className="font-medium">{group.label}</p><ul className="list-disc pl-5">{group.items.map((item, index) => <li key={index} className="break-words">{item}</li>)}</ul></div>)}
          </div>
        </>
      ) : <p>No saved secret is affected.</p>}
      <p className="text-muted-foreground">The old key file and the encrypted files are kept as renamed backups. Nothing is deleted.</p>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" autoFocus disabled={step === 'working'} onClick={() => { setStep('closed'); setError(''); }}>Cancel</Button>
        <Button data-key-reset-accept disabled={step === 'working'} className="bg-destructive text-white hover:bg-destructive/90" onClick={() => void reset()}>{step === 'working' ? 'Resetting…' : 'Reset key'}</Button>
      </div>
    </div>
  );
}

/** P0-SEC-0002: says whether saved secrets are encrypted, instead of assuming it. */
export function SecretEncryptionSection() {
  const { data, isPending, isError } = useQuery<{ state: keyof typeof STATES; affected?: Affected; problem?: string }>({
    queryKey: ['secret-encryption'],
    queryFn: async () => {
      const res = await fetch('/api/system/encryption');
      if (!res.ok) throw new Error('Could not check encryption.');
      return res.json();
    },
  });
  const state = data && STATES[data.state];
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <KeyRound className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <CardTitle>Saved secrets</CardTitle>
            <CardDescription>Encryption of connection, provider and integration credentials.</CardDescription>
          </div>
          {state && <Badge variant={state.variant}>{state.label}</Badge>}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <p role="status" className="text-sm text-muted-foreground" data-encryption-state={data?.state}>
          {isPending ? 'Checking…' : isError ? 'Could not check whether secrets are encrypted. Reload this page to try again.' : state?.text}
        </p>
        {data?.problem && <p role="alert" className="text-sm text-destructive">{data.problem}</p>}
        {data?.state === 'locked' && <ResetKey affected={data.affected ?? []} problem={data.problem} />}
      </CardContent>
    </Card>
  );
}
