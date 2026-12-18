const tokenPattern = /\/\*![\s\S]*?\*\/|\/\*[\s\S]*?\*\/|--[^\S\r\n][^\r\n]*|#[^\r\n]*|'(?:\\.|''|[^'\\])*'|"(?:\\.|""|[^"\\])*"|`(?:\\.|``|[^`\\])*`|\$\$[\s\S]*?\$\$|[a-zA-Z_][a-zA-Z_0-9$]*|\S/g;

/** SQL tokens without comments: words are upper-cased, literals and punctuation kept as written. */
export function sqlTokens(sql: string, mysql: boolean, { rejectExecutableComments = false } = {}) {
  const tokens = sql.match(tokenPattern) ?? [];
  return tokens.flatMap((token) => {
    if (rejectExecutableComments && mysql && /^\/\*(?:M)?!/i.test(token)) throw new Error('Executable SQL comments are disabled in read-only mode.');
    if (token.startsWith('/*') || token.startsWith('--') || (mysql && token.startsWith('#'))) return [];
    return [/^[a-zA-Z_]/.test(token) ? token.toUpperCase() : token];
  });
}

/** Blocks statements that can bypass transaction-level read-only mode. */
export function assertReadOnlyQuery(sql: string, mysql: boolean) {
  const keywords = sqlTokens(sql, mysql, { rejectExecutableComments: true });
  if (!['SELECT', 'WITH', 'SHOW', 'EXPLAIN', 'DESCRIBE', 'DESC', 'VALUES', 'TABLE'].includes(keywords[0])) {
    throw new Error('This statement is disabled in read-only mode.');
  }
  if (mysql && keywords.some((keyword, index) => keyword === 'INTO' && ['OUTFILE', 'DUMPFILE'].includes(keywords[index + 1]))) {
    throw new Error('Writing files on the database server is disabled in read-only mode.');
  }
  // EXPLAIN ANALYZE executes the statement it explains.
  if (keywords[0] === 'EXPLAIN' && keywords.slice(1, 4).includes('ANALYZE') && !['SELECT', 'WITH', 'VALUES', 'TABLE'].includes(keywords.find((word, index) => index > 1 && /^[A-Z]/.test(word) && !['ANALYZE', 'VERBOSE', 'FORMAT', 'JSON', 'TEXT', 'TREE', 'COSTS', 'BUFFERS'].includes(word)) ?? '')) {
    throw new Error('EXPLAIN ANALYZE of a write statement is disabled in read-only mode.');
  }
}

/** Whether the text holds more than one statement (a trailing semicolon does not count). */
export function hasMultipleStatements(sql: string, mysql: boolean) {
  const tokens = sqlTokens(sql, mysql);
  const last = tokens.length - 1 - [...tokens].reverse().findIndex((token) => token !== ';');
  return tokens.slice(0, last + 1).includes(';');
}

/** What a statement removes for good without naming rows (DROP TABLE, DELETE without WHERE, …), to ask about first. */
export function destructiveStatement(sql: string, mysql: boolean): string | undefined {
  let statement: string[] = [];
  for (const token of [...sqlTokens(sql, mysql), ';']) {
    if (token !== ';') { statement.push(token); continue; }
    const words = statement;
    statement = [];
    let depth = 0;
    // Only the statement's own words: what stands in parentheses is a subquery, a common table or a list.
    const own = words.filter((word) => { if (word === ')') depth--; const outside = depth === 0; if (word === '(') depth++; return outside; });
    const verb = own[0] === 'WITH' ? own.find((word) => word === 'DELETE' || word === 'UPDATE') : own[0];
    if (verb === 'TRUNCATE') return verb;
    if (verb === 'DROP') return `DROP ${own[1] ?? ''}`.trim();
    if (verb === 'ALTER' && own.includes('DROP')) return 'ALTER … DROP';
    if ((verb === 'DELETE' || verb === 'UPDATE') && !own.includes('WHERE')) return `${verb} without WHERE`;
  }
  return undefined;
}

/** Row-returning statements that can be wrapped as a subquery for paging. */
export function pageableStatement(sql: string, mysql: boolean) {
  const tokens = sqlTokens(sql, mysql);
  if (!['SELECT', 'WITH', 'VALUES', 'TABLE'].includes(tokens[0])) return false;
  if (hasMultipleStatements(sql, mysql)) return false;
  // Locking reads and SELECT INTO keep their own semantics; they are not wrapped.
  return !tokens.some((token, index) => (token === 'FOR' && ['UPDATE', 'SHARE', 'NO', 'KEY'].includes(tokens[index + 1])) || token === 'INTO');
}

export const maxPageSize = 1000;

/** `sql` limited to one page. Fetches one extra row to tell whether another page exists. */
export function pagedQuery(sql: string, mysql: boolean, page: number, pageSize: number) {
  const size = Math.min(Math.max(Math.trunc(pageSize) || 100, 1), maxPageSize);
  const offset = Math.max(Math.trunc(page) || 0, 0) * size;
  const body = sql.trim().replace(/;+\s*$/, '');
  return { sql: `SELECT * FROM (${body}) AS vf_page LIMIT ${size + 1} OFFSET ${offset}`, size, offset };
}

/** Plan request for one statement: JSON format, never ANALYZE (that would execute it). */
export function explainQuery(sql: string, mysql: boolean) {
  const body = sql.trim().replace(/;+\s*$/, '');
  if (!body) throw new Error('Enter a statement to explain.');
  if (hasMultipleStatements(body, mysql)) throw new Error('Explain one statement at a time.');
  const first = sqlTokens(body, mysql)[0];
  if (first === 'EXPLAIN') throw new Error('Remove EXPLAIN from the statement; the Explain button adds it.');
  return mysql ? `EXPLAIN FORMAT=JSON ${body}` : `EXPLAIN (FORMAT JSON) ${body}`;
}

export type PlanNode = { label: string; relation?: string; cost?: string; rows?: number; children: PlanNode[] };

/** A readable tree from PostgreSQL or MySQL JSON plans. */
export function planTree(raw: unknown): PlanNode[] {
  let value = raw;
  if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return [{ label: String(raw), children: [] }]; } }
  const roots = Array.isArray(value) ? value : [value];
  const node = (entry: Record<string, unknown>): PlanNode => {
    const children = Array.isArray(entry.Plans) ? (entry.Plans as Record<string, unknown>[]).map(node) : [];
    const cost = entry['Total Cost'] !== undefined ? `${entry['Startup Cost'] ?? 0}..${entry['Total Cost']}` : undefined;
    return { label: String(entry['Node Type'] ?? 'Plan'), relation: entry['Relation Name'] as string | undefined, cost, rows: entry['Plan Rows'] as number | undefined, children };
  };
  const mysqlNode = (entry: Record<string, unknown>): PlanNode => {
    const table = entry.table as Record<string, unknown> | undefined;
    const children: PlanNode[] = [];
    for (const [key, child] of Object.entries(entry)) {
      if (key === 'table' || !child || typeof child !== 'object') continue;
      if (Array.isArray(child)) {
        for (const item of child) if (item && typeof item === 'object') children.push(mysqlNode(item as Record<string, unknown>));
      } else if (key.endsWith('block') || key === 'nested_loop' || key === 'ordering_operation' || key === 'grouping_operation') {
        children.push(mysqlNode(child as Record<string, unknown>));
      }
    }
    const costInfo = (table?.cost_info ?? entry.cost_info) as Record<string, unknown> | undefined;
    return {
      label: table ? `${String(table.access_type ?? 'scan')} scan` : String(entry.select_id ? `Query block ${entry.select_id}` : 'Operation'),
      relation: table?.table_name as string | undefined, cost: costInfo?.query_cost as string ?? costInfo?.prefix_cost as string,
      rows: table?.rows_examined_per_scan as number | undefined, children,
    };
  };
  return roots.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const record = entry as Record<string, unknown>;
    if (record.Plan) return [node(record.Plan as Record<string, unknown>)];
    if (record.query_block) return [mysqlNode(record.query_block as Record<string, unknown>)];
    return [node(record)];
  });
}

/** RFC 4180 CSV. Cells that a spreadsheet would run as formulas are prefixed with a quote. */
export function toCsv(columns: string[], rows: Record<string, unknown>[]) {
  const cell = (value: unknown) => {
    if (value === null || value === undefined) return '';
    const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    const safe = typeof value === 'string' && /^\s*[=+@-]/.test(text) ? `'${text}` : text;
    return /[",\r\n]/.test(safe) || safe !== text ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  return [columns.map(cell), ...rows.map((row) => columns.map((column) => cell(row[column])))].map((line) => line.join(',')).join('\r\n') + '\r\n';
}

export function toJsonExport(columns: string[], rows: Record<string, unknown>[]) {
  return JSON.stringify(rows.map((row) => Object.fromEntries(columns.map((column) => [column, row[column] ?? null]))), null, 2) + '\n';
}

/** Parses RFC 4180 CSV (quoted fields, doubled quotes, CR/LF inside quotes). */
export function parseCsv(text: string, limit = 50000) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let index = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
      if (rows.length > limit) throw new Error(`The file has more than ${limit} rows. Split it into smaller files.`);
    } else cell += char;
  }
  if (quoted) throw new Error('The CSV file ends inside a quoted value.');
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const [header = [], ...body] = rows;
  const width = header.length;
  const bad = body.findIndex((entry) => entry.length !== width);
  if (bad >= 0) throw new Error(`Row ${bad + 2} has ${body[bad].length} values; the header has ${width}.`);
  return { columns: header.map((name) => name.trim()), rows: body };
}
