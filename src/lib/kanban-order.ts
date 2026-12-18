// Card order inside a Kanban column. Each task may carry a Sort Order; tasks without one sort by Id. Moving a card
// gives it an order between its new neighbours, so normally only the moved card is written. The whole column is
// renumbered when neighbours are too close for a midpoint, or when a card in it has no saved order yet: an order taken
// from Ids would not survive moving the records to another store, where Ids differ.

export interface OrderedTask { Id: number; status: string; sort_order?: number | null }

const STEP = 1024;
export const orderOf = (task: OrderedTask) => (typeof task.sort_order === 'number' && Number.isFinite(task.sort_order) ? task.sort_order : task.Id * STEP);
export const byOrder = (a: OrderedTask, b: OrderedTask) => orderOf(a) - orderOf(b) || a.Id - b.Id;

export interface KanbanMove { id: number; status: string; sort_order: number }

/**
 * The writes that move task `activeId` onto `overId`, which is a column (status) or another task. Returns [] when the
 * card would stay where it is.
 */
export function planKanbanMove(tasks: OrderedTask[], activeId: number, overId: string | number, columns: readonly string[]): KanbanMove[] {
  const active = tasks.find((task) => task.Id === activeId);
  if (!active) return [];
  const overTask = typeof overId === 'number' || /^\d+$/.test(String(overId)) ? tasks.find((task) => task.Id === Number(overId)) : undefined;
  const status = overTask ? overTask.status : columns.includes(String(overId)) ? String(overId) : null;
  if (!status) return [];
  const before = tasks.filter((task) => task.status === status).sort(byOrder);
  const column = before.filter((task) => task.Id !== activeId);
  let index = column.length;
  if (overTask && overTask.Id !== activeId) {
    index = column.findIndex((task) => task.Id === overTask.Id);
    // Dragging down within a column drops below the card it is over; otherwise above it.
    const from = before.findIndex((task) => task.Id === activeId);
    const to = before.findIndex((task) => task.Id === overTask.Id);
    if (active.status === status && from >= 0 && from < to) index += 1;
  } else if (overTask) {
    return [];
  }
  if (active.status === status && before.findIndex((task) => task.Id === activeId) === index) return [];
  const prev = column[index - 1];
  const next = column[index];
  const low = prev ? orderOf(prev) : (next ? orderOf(next) - STEP : STEP);
  const high = next ? orderOf(next) : low + 2 * STEP;
  const middle = prev ? (low + high) / 2 : (next ? orderOf(next) - STEP : STEP);
  const allSaved = column.every((task) => typeof task.sort_order === 'number');
  if (allSaved && (high - low > 1e-6 || !prev || !next)) return [{ id: activeId, status, sort_order: middle }];
  // Renumber the column with the card in place.
  const placed = [...column.slice(0, index), active, ...column.slice(index)];
  return placed.map((task, position) => ({ id: task.Id, status, sort_order: (position + 1) * STEP }))
    .filter((move) => { const task = tasks.find((item) => item.Id === move.id)!; return move.id === activeId || task.sort_order !== move.sort_order; });
}
