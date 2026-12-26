/** Empty assistant prose is valid while the model is calling tools; an empty final turn is not a reply. */
export function assistantTurnWireContent(raw: string, toolCallCount: number): string | undefined {
  const content = raw.trim();
  if (content) return raw;
  if (toolCallCount > 0) return undefined;
  throw new Error('The model returned an empty response. Your prompt is still in the conversation; no tools ran.');
}
