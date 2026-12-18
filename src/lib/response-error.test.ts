import assert from 'node:assert/strict';
import test from 'node:test';
import { responseError } from './response-error.ts';

test('responseError uses the server reason, else names the status', async () => {
  const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  assert.equal((await responseError(json({ error: 'Task 3 is locked.' }, 409), 'Failed to delete task')).message, 'Task 3 is locked.');
  assert.equal((await responseError(json({ message: 'Not allowed' }, 403), 'Failed')).message, 'Not allowed');
  assert.equal((await responseError(new Response('<html>oops</html>', { status: 502 }), 'Failed to delete task')).message, 'Failed to delete task (the server answered 502).');
  assert.equal((await responseError(json({ error: '' }, 500), 'Failed to save')).message, 'Failed to save (the server answered 500).');
});
