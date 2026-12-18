import assert from 'node:assert/strict';
import test from 'node:test';
import { capabilityIds, doctorOnlyNote, isCapability, progressFor, projectPlatforms, readinessStates, requirementsFor, runRoute, stateMeta, targetAvailability, type ReadinessResult } from './environment-readiness.ts';

const result = (capability: ReadinessResult['capability'], state: ReadinessResult['state']) => ({ capability, state } as ReadinessResult);

test('environment readiness: every state has a label and the probe module uses the same state list', async () => {
  for (const state of readinessStates) assert.ok(stateMeta[state].label);
  const probes = await import('../../desktop/environment-probes.cjs');
  assert.deepEqual([...probes.default.states].sort(), [...readinessStates].sort());
  assert.deepEqual([...probes.default.capabilities].sort(), [...capabilityIds].sort());
});

test('environment readiness: iOS is platform-aware and never offered off macOS', () => {
  assert.equal(targetAvailability('ios', 'darwin').available, true);
  assert.equal(targetAvailability('ios', 'win32').available, false);
  assert.match(targetAvailability('ios', 'linux').reason, /Mac/);
  assert.deepEqual(requirementsFor('ios', 'linux'), []);
  assert.ok(requirementsFor('desktop', 'darwin').some((entry) => entry.capability === 'ios' && entry.required));
  assert.ok(!requirementsFor('desktop', 'win32').some((entry) => entry.capability === 'ios'));
  assert.match(doctorOnlyNote('desktop', 'win32') ?? '', /Visual Studio/);
  assert.equal(doctorOnlyNote('android', 'win32'), null);
});

test('environment readiness: target requirements and progress', () => {
  const android = requirementsFor('android', 'darwin');
  assert.deepEqual(android.filter((entry) => entry.required).map((entry) => entry.capability), ['flutter', 'dart', 'android']);
  const web = requirementsFor('web', 'darwin');
  assert.equal(web.find((entry) => entry.capability === 'chrome')?.required, false);
  assert.deepEqual(progressFor(android, {}), { total: 3, ready: 0, blocking: [], unknown: ['flutter', 'dart', 'android'] });
  const progress = progressFor(android, { flutter: result('flutter', 'ready'), dart: result('dart', 'ready'), android: result('android', 'license'), git: result('git', 'not-installed') });
  assert.deepEqual(progress, { total: 3, ready: 2, blocking: ['android'], unknown: [] });
  assert.deepEqual(projectPlatforms('desktop', 'darwin'), ['macos']);
  assert.deepEqual(projectPlatforms('web', 'linux'), ['web']);
  assert.equal(runRoute('web'), '/flutter-builder?surface=web');
  assert.equal(runRoute('android'), '/flutter-builder?surface=devices');
  assert.equal(isCapability('docker'), true);
  assert.equal(isCapability('kernel'), false);
});
