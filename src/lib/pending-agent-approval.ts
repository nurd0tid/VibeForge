import { randomUUID } from 'node:crypto';

const runtime = globalThis as typeof globalThis & {
  vibeForgeApprovals?: Map<string, (allow: boolean) => void>;
};
const pending = runtime.vibeForgeApprovals ??= new Map<string, (allow: boolean) => void>();

export function requestAgentApproval(signal: AbortSignal) {
  signal.throwIfAborted();
  const id = randomUUID();
  const decision = new Promise<boolean>((resolve, reject) => {
    const abort = () => {
      pending.delete(id);
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
    pending.set(id, (allow) => {
      signal.removeEventListener('abort', abort);
      resolve(allow);
    });
  });
  return { id, decision };
}

export function decideAgentApproval(id: string, allow: boolean) {
  const decide = pending.get(id);
  if (!decide) return false;
  pending.delete(id);
  decide(allow);
  return true;
}
