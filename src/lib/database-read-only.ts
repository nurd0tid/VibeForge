/** Blocks statements that can bypass transaction-level read-only mode. */
export function assertReadOnlyQuery(sql: string, mysql: boolean) {
  const tokens = sql.match(/\/\*![\s\S]*?\*\/|\/\*[\s\S]*?\*\/|--[^\S\r\n][^\r\n]*|#[^\r\n]*|'(?:\\.|''|[^'\\])*'|"(?:\\.|""|[^"\\])*"|`(?:\\.|``|[^`\\])*`|[a-zA-Z_][a-zA-Z_0-9$]*|\S/g) ?? [];
  const keywords = tokens.flatMap((token) => {
    if (mysql && /^\/\*(?:M)?!/i.test(token)) throw new Error('Executable SQL comments are disabled in read-only mode.');
    if (token.startsWith('/*') || token.startsWith('--') || (mysql && token.startsWith('#'))) return [];
    return [token.toUpperCase()];
  });
  if (!['SELECT', 'WITH', 'SHOW', 'EXPLAIN', 'DESCRIBE', 'DESC', 'VALUES', 'TABLE'].includes(keywords[0])) {
    throw new Error('This statement is disabled in read-only mode.');
  }
  if (mysql && keywords.some((keyword, index) => keyword === 'INTO' && ['OUTFILE', 'DUMPFILE'].includes(keywords[index + 1]))) {
    throw new Error('Writing files on the database server is disabled in read-only mode.');
  }
}
