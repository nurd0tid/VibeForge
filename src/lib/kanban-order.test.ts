import assert from 'node:assert/strict';
import test from 'node:test';
import { byOrder, planKanbanMove, type OrderedTask } from './kanban-order.ts';

const columns = ['backlog', 'todo', 'in_progress', 'done'];
const apply = (tasks: OrderedTask[], moves: ReturnType<typeof planKanbanMove>) => tasks.map((task) => { const move = moves.find((item) => item.id === task.Id); return move ? { ...task, status: move.status, sort_order: move.sort_order } : task; });
const column = (tasks: OrderedTask[], status: string) => tasks.filter((task) => task.status === status).sort(byOrder).map((task) => task.Id);

test('cards without an order keep Id order; moving between columns changes status and places the card', () => {
  let tasks: OrderedTask[] = [{ Id: 1, status: 'todo' }, { Id: 2, status: 'todo' }, { Id: 3, status: 'todo' }, { Id: 4, status: 'done' }];
  assert.deepEqual(column(tasks, 'todo'), [1, 2, 3]);
  let moves = planKanbanMove(tasks, 3, 4, columns);
  assert.deepEqual(moves.map((move) => move.id).sort(), [3, 4], 'cards without a saved order get one, so the order does not depend on Ids');
  tasks = apply(tasks, moves);
  assert.deepEqual(column(tasks, 'done'), [3, 4], 'dropped on a card in another column: above it');
  moves = planKanbanMove(tasks, 1, 'in_progress', columns);
  tasks = apply(tasks, moves);
  assert.deepEqual(column(tasks, 'in_progress'), [1], 'dropped on an empty column');
  assert.deepEqual(planKanbanMove(tasks, 2, 'todo', columns), [], 'dropping the last card on its own column changes nothing');
});

test('reordering within a column: down lands below the target, up lands above it', () => {
  let tasks: OrderedTask[] = [1, 2, 3, 4].map((Id) => ({ Id, status: 'todo' }));
  tasks = apply(tasks, planKanbanMove(tasks, 1, 3, columns));
  assert.deepEqual(column(tasks, 'todo'), [2, 3, 1, 4]);
  tasks = apply(tasks, planKanbanMove(tasks, 4, 2, columns));
  assert.deepEqual(column(tasks, 'todo'), [4, 2, 3, 1]);
  assert.deepEqual(planKanbanMove(tasks, 4, 4, columns), []);
});

test('once a column has saved orders, only the moved card is written', () => {
  const tasks: OrderedTask[] = [1, 2, 3].map((Id) => ({ Id, status: 'todo', sort_order: Id * 100 }));
  const moves = planKanbanMove(tasks, 3, 1, columns);
  assert.equal(moves.length, 1);
  assert.deepEqual(column(apply(tasks, moves), 'todo'), [3, 1, 2]);
});

test('when neighbours have no room left, the column is renumbered', () => {
  const tasks: OrderedTask[] = [{ Id: 1, status: 'todo', sort_order: 1 }, { Id: 2, status: 'todo', sort_order: 1 + 1e-9 }, { Id: 3, status: 'todo', sort_order: 5 }];
  const moves = planKanbanMove(tasks, 3, 2, columns);
  assert.ok(moves.length > 1);
  assert.deepEqual(column(apply(tasks, moves), 'todo'), [1, 3, 2]);
});
