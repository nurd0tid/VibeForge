/** What an edit did to a list of layers: the ones that are new or differ, and the run of IDs that replaces `removed` of them at `at`. */
export type SceneChanges<Node extends { id: string }> = { nodes: Node[]; at: number; removed: number; ids: string[] };

/** The list after the edit; a layer the edit left alone stays the same object. */
export function withChanges<Node extends { id: string }>(before: readonly Node[], { nodes, at, removed, ids }: SceneChanges<Node>): Node[] {
  const known = new Map([...before, ...nodes].map((node) => [node.id, node]));
  return [...before.slice(0, at).map((node) => node.id), ...ids, ...before.slice(at + removed).map((node) => node.id)].map((id) => {
    const node = known.get(id);
    if (!node) throw new Error('The change to this design could not be followed. Reopen the design.');
    return node;
  });
}
