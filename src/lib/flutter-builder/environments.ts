// App environments, such as Development and Staging: the same values under each, used as [env:name] in API calls and as
// environment variables elsewhere. The app is generated with the active environment; a release build names its own.
import { isReservedName, namePattern, type StateVariable } from './logic.ts';

export type Environment = { id: string; name: string; values: Record<string, string> };
/** A private value is never stored in the app's files; each computer keeps its own (desktop/flutter-environments.cjs). */
export type EnvironmentVariable = { name: string; private?: true };
export type Environments = { environments: Environment[]; variables: EnvironmentVariable[]; active: string };
type Holder = { environments?: Environment[]; environmentVariables?: EnvironmentVariable[]; activeEnvironment?: string };

export const MAX_ENVIRONMENTS = 10;
export const MAX_ENVIRONMENT_VARIABLES = 50;
export const envPattern = /\[env:([a-z][A-Za-z0-9]{0,63})\]/g;
const anyEnv = /\[env:[^\]]*\]/;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export const activeEnvironment = (document: Holder): Environment | undefined => document.environments?.find((entry) => entry.id === document.activeEnvironment);
/** Environment values as read-only variables, with the active environment's values for the canvas. */
export const environmentVariables = (document: Holder): StateVariable[] =>
  (document.environmentVariables ?? []).map(({ name }) => ({ name, type: 'String', initial: activeEnvironment(document)?.values[name] ?? '' }));
export const withEnvironment = (text: string, values: Record<string, string>) => text.replace(envPattern, (_, name: string) => values[name] ?? '');
export const usesEnvironmentFile = (document: Holder) => Boolean(document.environments?.length);

export function checkEnvironments(document: Holder, fail: (message: string) => never) {
  const { environments, environmentVariables: variables, activeEnvironment: active } = document;
  if (environments === undefined && variables === undefined && active === undefined) return;
  if (!Array.isArray(environments) || !environments.length || environments.length > MAX_ENVIRONMENTS) fail(`An app has 1 to ${MAX_ENVIRONMENTS} environments.`);
  if (variables !== undefined && (!Array.isArray(variables) || variables.length > MAX_ENVIRONMENT_VARIABLES)) fail(`An app can have at most ${MAX_ENVIRONMENT_VARIABLES} environment values.`);
  const names = new Map<string, EnvironmentVariable>();
  for (const variable of variables ?? []) {
    if (!variable || typeof variable !== 'object' || Object.keys(variable).some((key) => key !== 'name' && key !== 'private') || (variable.private !== undefined && variable.private !== true)) fail('An environment value is invalid.');
    if (typeof variable.name !== 'string' || !namePattern.test(variable.name)) fail(`Environment value names start with a lowercase letter and use only letters and digits (${String(variable.name)}).`);
    if (isReservedName(variable.name) || variable.name === 'environment') fail(`${variable.name} is reserved in Dart or in generated code. Choose another name.`);
    if (names.has(variable.name)) fail(`There is already an environment value named ${variable.name}.`);
    names.set(variable.name, variable);
  }
  const ids = new Set<string>();
  const titles = new Set<string>();
  for (const entry of environments!) {
    if (!entry || typeof entry !== 'object' || Object.keys(entry).some((key) => !['id', 'name', 'values'].includes(key)) || !entry.values || typeof entry.values !== 'object') fail('An environment is invalid.');
    if (typeof entry.id !== 'string' || !idPattern.test(entry.id) || ids.has(entry.id)) fail('Environment IDs must be unique.');
    ids.add(entry.id);
    if (typeof entry.name !== 'string' || !entry.name.trim() || entry.name !== entry.name.trim() || entry.name.length > 40) fail('Environments need a name of 1 to 40 characters.');
    if (titles.has(entry.name.toLowerCase())) fail(`There is already an environment named ${entry.name}.`);
    titles.add(entry.name.toLowerCase());
    for (const [name, value] of Object.entries(entry.values)) {
      if (!names.has(name)) fail(`${entry.name} has a value for ${name}, which is not in the list of environment values.`);
      if (names.get(name)!.private) fail(`${name} is private, so its value is kept on this computer and not in the app.`);
      if (typeof value !== 'string' || value.length > 2048 || /[\r\n]/.test(value)) fail(`The value of ${name} in ${entry.name} must be one line of at most 2048 characters.`);
    }
  }
  if (typeof active !== 'string' || !ids.has(active)) fail('Choose which environment is active.');
}

/** The environment values a template uses must exist, and be written with a name. */
export function checkEnvironmentNames(text: string, document: Holder | undefined, where: string, fail: (message: string) => never) {
  for (const [, name] of text.matchAll(envPattern)) {
    if (!document?.environmentVariables?.some((variable) => variable.name === name)) fail(`${where} uses [env:${name}], which is not one of the app's environment values.`);
  }
  if (anyEnv.test(text.replace(envPattern, ''))) fail(`An environment value in ${where} is written [env:name], with the name of the value.`);
}

/**
 * The generated constants. They hold the active environment; --dart-define-from-file gives a build the values of another
 * one, and is the only way a private value gets in.
 */
export function environmentFile(document: Holder, dartString: (value: string) => string): string {
  const active = activeEnvironment(document)!;
  return [
    '/// The values of the environment this app was built for.',
    'abstract final class Environment {',
    `  static const environment = String.fromEnvironment('VF_ENVIRONMENT', defaultValue: ${dartString(active.name)});`,
    ...(document.environmentVariables ?? []).flatMap((variable) => [
      ...(variable.private ? ['', '  /// Private: given when the app is built, and readable by anyone who has the built app.'] : []),
      `  static const ${variable.name} = String.fromEnvironment('VF_${variable.name}'${!variable.private && active.values[variable.name] ? `, defaultValue: ${dartString(active.values[variable.name])}` : ''});`,
    ]),
    '}',
    '',
  ].join('\n');
}

/** The values a test request from the Builder can use: everything but private ones. */
export const testableValues = (document: Holder): Record<string, string> => {
  const values = activeEnvironment(document)?.values ?? {};
  return Object.fromEntries((document.environmentVariables ?? []).filter((variable) => !variable.private).map(({ name }) => [name, values[name] ?? '']));
};
