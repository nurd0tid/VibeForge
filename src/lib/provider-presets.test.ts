import assert from 'node:assert/strict';
import test from 'node:test';
import { presetForStored } from './provider-presets.ts';

test('a saved provider without a presetId opens Edit on the preset its type names', () => {
  // NocoDB records saved before presetId existed only carry a type.
  assert.equal(presetForStored(undefined, 'openai-compatible').id, 'openai-compatible');
  assert.equal(presetForStored(undefined, 'anthropic').id, 'anthropic');
  assert.equal(presetForStored('groq', 'openai-compatible').id, 'groq');
});

test('an unknown or missing type opens Edit on Custom instead of no preset', () => {
  assert.equal(presetForStored(undefined, 'openagentic').id, 'custom');
  assert.equal(presetForStored(undefined, undefined).id, 'custom');
  assert.equal(presetForStored('removed-preset', '').id, 'custom');
});
