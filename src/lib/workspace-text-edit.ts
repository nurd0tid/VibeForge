export type WorkspaceTextEdit = {
  content: string;
  matches: number;
};

/** Replace a known source span without rebuilding the rest of a Workspace file. */
export function replaceWorkspaceText(
  source: string,
  oldText: string,
  newText: string,
  replaceAll = false,
): WorkspaceTextEdit {
  if (!oldText) throw new Error('The text to find cannot be empty.');

  const first = source.indexOf(oldText);
  if (first < 0) throw new Error('The requested text was not found in the current file. Read the file again and use an exact, current snippet.');

  const second = source.indexOf(oldText, first + oldText.length);
  if (!replaceAll && second >= 0) {
    throw new Error('The requested text appears more than once. Include more surrounding lines or explicitly replace all occurrences.');
  }

  const matches = replaceAll ? source.split(oldText).length - 1 : 1;
  const content = replaceAll ? source.split(oldText).join(newText) : `${source.slice(0, first)}${newText}${source.slice(first + oldText.length)}`;
  return { content, matches };
}
