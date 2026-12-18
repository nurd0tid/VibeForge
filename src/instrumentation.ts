/** Runs once when the server starts, before it handles requests. Next.js also compiles this file for the Edge runtime. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { registerNode } = await import('./instrumentation-node.ts');
    await registerNode();
  }
}
