import { createHash } from 'node:crypto';

export function GET() {
  const challenge = process.env.VIBEFORGE_DESKTOP_CHALLENGE;
  if (!challenge) return new Response(null, { status: 404 });
  return new Response(null, {
    status: 204,
    headers: {
      'Cache-Control': 'no-store',
      'X-VibeForge-Server-Proof': createHash('sha256').update(challenge).digest('hex'),
    },
  });
}
