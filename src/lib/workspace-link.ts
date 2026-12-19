/** Where a link such as `/workspace?file=lib/main.dart&line=12&column=3` points inside the open project. */
export type FileLink = { file: string; line?: number; column?: number };

/** What the address asks for: nothing, a file, or the reason it cannot be opened. The server also refuses links that leave the project. */
export function fileFromLink(params: Pick<URLSearchParams, 'get'>): FileLink | { problem: string } | undefined {
  const file = params.get('file');
  if (file === null) return undefined;
  const parts = file.split(/[/\\]/);
  if (!file || /^([/\\~]|[a-z]:)/i.test(file) || file.includes('\0') || parts.includes('..')) return { problem: 'Path is outside the project.' };
  const position: { line?: number; column?: number } = {};
  for (const name of ['line', 'column'] as const) {
    const value = params.get(name);
    if (value === null) continue;
    if (!/^[1-9]\d{0,8}$/.test(value)) return { problem: `The link has no valid ${name} number.` };
    position[name] = Number(value);
  }
  return { file, ...position };
}

/** Dart the Flutter Builder writes; its widgets carry keys like `ValueKey('vf:<id>')`. */
export const isBuilderFile = (projectPath: string, path: string) =>
  (() => {
    if (!projectPath || !path.endsWith('.dart')) return false;
    const normalize = (value: string) => value.replaceAll('\\', '/').replace(/\/$/, '');
    const root = normalize(projectPath);
    const target = normalize(path);
    // Monaco may lowercase the drive/path portion of a Windows file URI while the selected folder keeps its casing.
    const compare = /^[A-Za-z]:\//.test(root) || /^[A-Za-z]:\//.test(target) ? (value: string) => value.toLowerCase() : (value: string) => value;
    const rootWithoutDrive = root.replace(/^[A-Za-z]:/, '');
    return compare(target).startsWith(`${compare(root)}/lib/vibeforge/`)
      || compare(target).startsWith(`${compare(rootWithoutDrive)}/lib/vibeforge/`);
  })();

/** The id of the Builder widget at an offset: the innermost one whose code surrounds it, otherwise the nearest key. */
export function builderWidgetAt(source: string, offset: number): string | undefined {
  const token = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'''[\s\S]*?'''|"""[\s\S]*?"""|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|[()]/g;
  type Call = { start: number; end?: number };
  const open: Call[] = [];
  const keys: { id: string; at: number; call?: Call }[] = [];
  for (const match of source.matchAll(token)) {
    const at = match.index;
    if (match[0] === '(') {
      const name = /[\w.<>]*$/.exec(source.slice(Math.max(0, at - 200), at))![0];
      open.push({ start: at - name.length });
    } else if (match[0] === ')') {
      const call = open.pop();
      if (call) call.end = at + 1;
    } else {
      const id = /^'vf:([^':$]+)(?::\$[^']*)?'$/.exec(match[0])?.[1];
      // The string is in ValueKey(…), which is in the widget's own call.
      if (id && /ValueKey(?:<\w+>)?\(\s*$/.test(source.slice(Math.max(0, at - 40), at))) keys.push({ id, at, call: open.at(-2) });
    }
  }
  const around = keys.filter(({ call }) => call && call.start <= offset && offset <= (call.end ?? source.length));
  const innermost = around.sort((a, b) => b.call!.start - a.call!.start)[0];
  return (innermost ?? keys.sort((a, b) => Math.abs(a.at - offset) - Math.abs(b.at - offset))[0])?.id;
}
