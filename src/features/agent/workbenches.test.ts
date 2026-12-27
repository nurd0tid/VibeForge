import test from 'node:test';
import assert from 'node:assert/strict';
import { attachedProjectByName, isActiveWorkbench, nextWorkbenchHandoff, resolveAttachedProjectRoot, workbenchOpenToolDescription, workspaceProjectRoots } from './workbenches.ts';

test('workbench tool description explains shared context and sequential navigation without a local size cap', () => {
  assert.match(workbenchOpenToolDescription, /re-evaluate using its live context/);
  assert.match(workbenchOpenToolDescription, /conversation is shared across areas/);
});

test('same-workbench handoffs are detected across route aliases', () => {
  assert.equal(isActiveWorkbench('/workspace', 'workspace'), true);
  assert.equal(isActiveWorkbench('/workspace', 'Code Workspace'), true);
  assert.equal(isActiveWorkbench('/design', 'Design Studio'), true);
  assert.equal(isActiveWorkbench('/flutter-builder', 'Flutter'), true);
});

test('handoffs to another workbench remain available', () => {
  assert.equal(isActiveWorkbench('/workspace', 'design'), false);
  assert.equal(isActiveWorkbench('/design', 'workspace'), false);
  assert.equal(isActiveWorkbench('/settings/providers', 'workspace'), false);
});

test('handoffs can move between and return to previously visited workbenches', () => {
  assert.deepEqual(nextWorkbenchHandoff('/design', 'workspace'), { ok: true });
  assert.deepEqual(nextWorkbenchHandoff('/workspace', 'flutter-builder'), { ok: true });
  assert.deepEqual(nextWorkbenchHandoff('/flutter-builder', 'design'), { ok: true });
  assert.deepEqual(nextWorkbenchHandoff('/design', 'workspace'), { ok: true });
});

test('requesting the currently active workbench stays in place with a useful status', () => {
  assert.deepEqual(nextWorkbenchHandoff('/workspace', 'workspace'), {
    ok: false,
    reason: 'That workbench is already active. Continue with its available tools.',
  });
});

test('an attached project is reused by visible name without a case-sensitive duplicate', () => {
  const projects = [{ name: 'Foodieland Web', path: 'C:/Users/test/Downloads/Foodieland Web' }];
  assert.equal(attachedProjectByName(projects, 'foodieland web')?.path, projects[0].path);
  assert.equal(attachedProjectByName(projects, 'Another Project'), undefined);
});

test('the open Explorer folder suppresses stale persisted project metadata in agent roots', () => {
  const open = { name: 'Foodieland Web', path: 'C:/Users/test/Downloads/Foodieland Web' };
  const stale = { name: 'VibeForge', path: 'C:/Users/test/Documents/Work/VibeForge' };
  const other = { name: 'Second project', path: 'C:/Users/test/Work/Second project' };
  assert.deepEqual(workspaceProjectRoots(open, stale, [open, other]), [open, other]);
  assert.deepEqual(workspaceProjectRoots(null, stale, []), [stale]);
});

test('attached Explorer roots suppress stale persisted metadata even before openedFolder hydrates', () => {
  const explorerRoot = { name: 'Foodieland Web', path: 'C:/Users/test/Downloads/Foodieland Web' };
  const stale = { name: 'VibeForge', path: 'C:/Users/test/Documents/Work/VibeForge' };
  assert.deepEqual(workspaceProjectRoots(null, stale, [explorerRoot]), [explorerRoot]);
});

test('the agent dot root resolves to the active attached project', () => {
  const projects = [{ name: 'Foodieland Web', path: 'C:/Users/test/Downloads/Foodieland Web' }];
  assert.equal(resolveAttachedProjectRoot('.', undefined, projects), projects[0].path);
  assert.equal(resolveAttachedProjectRoot('./', undefined, projects), projects[0].path);
  assert.equal(resolveAttachedProjectRoot('.', projects[0].path, projects), projects[0].path);
  assert.equal(resolveAttachedProjectRoot('.', 'c:/users/TEST/downloads/foodieland web/', projects), projects[0].path);
  assert.equal(resolveAttachedProjectRoot('.', 'D:/stale', projects), projects[0].path);
  assert.equal(resolveAttachedProjectRoot('foodieland web', undefined, projects), projects[0].path);
  assert.equal(resolveAttachedProjectRoot('unknown', projects[0].path, projects), projects[0].path);
  assert.equal(resolveAttachedProjectRoot('unknown', undefined, []), undefined);
});
