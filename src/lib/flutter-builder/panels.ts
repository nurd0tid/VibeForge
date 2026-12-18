// The Builder's panel layout for a given width, kept apart from React so it can be tested.
export type PanelSide = 'left' | 'right';
/** Panels opened (true) or closed (false) by hand; a side that is left out follows the available width. */
export type PanelChoices = Partial<Record<PanelSide, boolean>>;

/** The section rail, each panel at its narrowest, and the least canvas that keeps its toolbars on one row. */
export const panelWidths = { rail: 48, left: 208, right: 240, canvas: 400 } as const;

/** The properties stay longest: the rail always offers a way back to the other panel. */
export function panelLayout(room: number, choices: PanelChoices): { left: boolean; right: boolean; canvasFits: boolean } {
  const { rail, left: leftWidth, right: rightWidth, canvas } = panelWidths;
  const spare = room - rail - canvas;
  const right = choices.right ?? spare >= rightWidth + (choices.left ? leftWidth : 0);
  const left = choices.left ?? spare >= leftWidth + (right ? rightWidth : 0);
  return { left, right, canvasFits: spare >= (left ? leftWidth : 0) + (right ? rightWidth : 0) };
}
