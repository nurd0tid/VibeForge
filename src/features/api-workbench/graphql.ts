// Track C — GraphQL helpers for API Workbench: the introspection query, schema parsing for the browser and
// error extraction from responses. Pure functions only (no React, no path aliases) so unit tests can import it.

export const introspectionQuery = `query IntrospectionQuery {
  __schema {
    queryType { name }
    mutationType { name }
    subscriptionType { name }
    types {
      kind name description
      fields(includeDeprecated: true) { name description isDeprecated args { name description type { ...TypeRef } defaultValue } type { ...TypeRef } }
      inputFields { name description type { ...TypeRef } defaultValue }
      interfaces { ...TypeRef }
      enumValues(includeDeprecated: true) { name description isDeprecated }
      possibleTypes { ...TypeRef }
    }
  }
}
fragment TypeRef on __Type {
  kind name
  ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name } } } } } }
}`;

export type SchemaField = { name: string; type: string; description: string; args: { name: string; type: string }[]; deprecated: boolean };
export type SchemaType = { kind: string; name: string; description: string; fields: SchemaField[]; values: string[] };
export type Schema = { queryType: string | null; mutationType: string | null; subscriptionType: string | null; types: SchemaType[] };
export type GraphqlError = { message: string; path: string; locations: string };

type Json = Record<string, unknown>;
const record = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const str = (value: unknown, max = 2000) => typeof value === 'string' ? value.slice(0, max) : '';

/** Render a nested type reference as GraphQL SDL, such as [User!]!. */
export function typeLabel(value: unknown, depth = 0): string {
  const type = record(value);
  if (depth > 8) return '…';
  if (type.kind === 'NON_NULL') return `${typeLabel(type.ofType, depth + 1)}!`;
  if (type.kind === 'LIST') return `[${typeLabel(type.ofType, depth + 1)}]`;
  return str(type.name, 200) || '?';
}

/** Read an introspection response body into a bounded, browsable schema; throws when it is not one. */
export function parseSchema(body: string): Schema {
  let value: unknown;
  try { value = JSON.parse(body); } catch { throw new Error('The introspection response is not JSON.'); }
  const root = record(value);
  const schema = record(record(root.data).__schema);
  if (!Array.isArray(schema.types)) {
    const errors = graphqlErrors(body);
    throw new Error(errors.length ? `Introspection failed: ${errors[0].message}` : 'The response has no data.__schema; the server may have introspection disabled.');
  }
  const types = list(schema.types).slice(0, 2000).map((item) => {
    const type = record(item);
    const fields = [...list(type.fields), ...list(type.inputFields)].slice(0, 500).map((entry) => {
      const field = record(entry);
      return {
        name: str(field.name, 200), type: typeLabel(field.type), description: str(field.description), deprecated: field.isDeprecated === true,
        args: list(field.args).slice(0, 100).map((arg) => ({ name: str(record(arg).name, 200), type: typeLabel(record(arg).type) })),
      };
    });
    return {
      kind: str(type.kind, 40), name: str(type.name, 200), description: str(type.description), fields,
      values: list(type.enumValues).slice(0, 500).map((entry) => str(record(entry).name, 200)),
    };
  }).filter((type) => type.name);
  const rootName = (key: string) => str(record(schema[key]).name, 200) || null;
  const roots = [rootName('queryType'), rootName('mutationType'), rootName('subscriptionType')];
  // Root operation types first, then user types alphabetically, then built-in __ types.
  types.sort((a, b) => {
    const rank = (type: SchemaType) => roots.includes(type.name) ? roots.indexOf(type.name) : type.name.startsWith('__') ? 10 : 5;
    return rank(a) - rank(b) || a.name.localeCompare(b.name);
  });
  return { queryType: roots[0], mutationType: roots[1], subscriptionType: roots[2], types };
}

/** The `errors` array of a GraphQL response, if any. */
export function graphqlErrors(body: string): GraphqlError[] {
  let value: unknown;
  try { value = JSON.parse(body); } catch { return []; }
  return list(record(value).errors).slice(0, 50).map((item) => {
    const error = record(item);
    return {
      message: str(error.message) || 'Unknown GraphQL error',
      path: list(error.path).map((part) => String(part)).join('.'),
      locations: list(error.locations).map((location) => `${record(location).line}:${record(location).column}`).join(', '),
    };
  });
}
