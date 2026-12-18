import assert from 'node:assert/strict';
import test from 'node:test';
import { designLink, openDesign, requestFromLink, useDesignOpen } from './design-open.ts';

const draft = { location: { kind: 'library' as const }, id: 'a--Shop.vfdesign.json' };
const reset = () => useDesignOpen.setState({ ready: false, current: null, pending: undefined, asking: false });

test('a request opens Design Studio when it is not on screen and resolves with what the page reports', async () => {
  reset();
  const routes: string[] = [];
  const result = openDesign(draft, { navigate: (route) => { routes.push(route); } });
  assert.deepEqual(routes, ['/design']);
  useDesignOpen.setState({ ready: true });
  assert.deepEqual(useDesignOpen.getState().pending?.request, draft);
  useDesignOpen.getState().pending!.settle({ status: 'opened', name: 'Shop', pageId: 'p' });
  assert.deepEqual(await result, { status: 'opened', name: 'Shop', pageId: 'p' });
  assert.equal(useDesignOpen.getState().pending, undefined);
  let moved = false;
  const second = openDesign(draft, { navigate: () => { moved = true; } });
  useDesignOpen.getState().pending!.settle({ status: 'declined' });
  assert.deepEqual(await second, { status: 'declined' });
  assert.equal(moved, false, 'no navigation while the page is on screen');
});

test('a request ends when another replaces it, when it is aborted and when the page never appears', async () => {
  reset();
  const first = openDesign(draft);
  const stop = new AbortController();
  const second = openDesign({ ...draft, id: 'b' }, { signal: stop.signal });
  assert.deepEqual(await first, { status: 'replaced' });
  assert.equal(useDesignOpen.getState().pending?.request.id, 'b', 'ending the first leaves the second in place');
  stop.abort(new Error('stopped'));
  await assert.rejects(second, /stopped/);
  assert.equal(useDesignOpen.getState().pending, undefined);
  await assert.rejects(openDesign(draft, { showWithin: 5 }), /did not open/);
  await assert.rejects(openDesign(draft, { signal: stop.signal }), /stopped/);
});

test('links name drafts and designs of the open project, never a path', () => {
  const round = (link: string, project?: string) => requestFromLink(new URL(link, 'http://localhost').searchParams, project);
  const request = { ...draft, pageId: 'p 1', layerId: 'l&1' };
  assert.deepEqual(round(designLink(request)!), request);
  const inProject = { location: { kind: 'project' as const, path: '/work/shop' }, id: 'x' };
  assert.ok(!designLink(inProject)!.includes('work'));
  assert.deepEqual(round(designLink(inProject)!, '/work/shop'), inProject);
  assert.match((round(designLink(inProject)!) as { problem: string }).problem, /Open the project/);
  assert.equal(designLink({ location: { kind: 'file', path: '/a/b.vfdesign.json' }, id: 'f' }), undefined);
  assert.match((round('/design?open=x&in=elsewhere') as { problem: string }).problem, /does not name/);
  assert.equal(round('/design'), undefined);
});
