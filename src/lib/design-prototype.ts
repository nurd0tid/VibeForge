// Prototype player logic: which interaction a gesture triggers, what its actions do to the presentation
// (screen history, overlays, variables), and how transitions animate. Pure, so it is tested without a canvas.
import { cornersOf, type Corners } from './design-corners.ts';
import type { DesignNode, Easing, Matrix, PrototypeAction, Reaction, Transition, Trigger, VariableValue } from '../features/design/client';

export type Overlay = { id: string; closeOnOutside: boolean; transition?: Transition };
export type PresentationState = {
  /** Screens visited, the current one last. */
  history: string[];
  overlays: Overlay[];
  /** Variable values set while presenting, by variable ID. */
  variables: Record<string, VariableValue>;
  /** Interactive components: the variant each instance shows in place of its own, by instance ID. */
  swaps?: Record<string, string>;
};

export type Effect =
  | { kind: 'show'; from: string; to: string; transition?: Transition; back?: boolean }
  | { kind: 'overlay'; id: string; transition?: Transition }
  | { kind: 'closeOverlay'; id: string }
  | { kind: 'scroll'; id: string }
  | { kind: 'change'; id: string; transition?: Transition }
  | { kind: 'url'; url: string };

type InteractionNode = Pick<DesignNode, 'id' | 'parentId' | 'reactions'>;

export const start = (screen: string): PresentationState => ({ history: [screen], overlays: [], variables: {} });

export const current = (state: PresentationState) => state.history.at(-1)!;

/**
 * The reaction for a gesture on a layer: the deepest layer at or above the hit layer whose interactions
 * include the trigger, as in the reference player.
 */
export function reactionFor(nodes: InteractionNode[], hitId: string | undefined, trigger: Trigger['type'], key?: string): { node: InteractionNode; reaction: Reaction } | undefined {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (let node = hitId ? byId.get(hitId) : undefined; node; node = node.parentId ? byId.get(node.parentId) : undefined) {
    const reaction = node.reactions?.find((candidate) => candidate.trigger.type === trigger && (trigger !== 'key' || (candidate.trigger.type === 'key' && candidate.trigger.key.toLowerCase() === key?.toLowerCase())));
    if (reaction) return { node, reaction };
  }
  return undefined;
}

const same = (left: VariableValue | undefined, right: VariableValue) => typeof left === typeof right && JSON.stringify(left) === JSON.stringify(right);

/**
 * Run a reaction's actions in order. `valueOf` reads a variable's current value (presentation overrides first);
 * `isTopLevel` says whether a destination is a screen (top-level frame) rather than a layer inside one.
 */
export function runActions(
  state: PresentationState,
  actions: PrototypeAction[],
  valueOf: (id: string, variables: Record<string, VariableValue>) => VariableValue | undefined,
  isTopLevel: (id: string) => boolean,
  /** The instance (or main component) that holds the reacting layer, for Change to. */
  instanceId?: string,
): { state: PresentationState; effects: Effect[] } {
  let next = state;
  const effects: Effect[] = [];
  const run = (list: PrototypeAction[]) => {
    for (const action of list) {
      switch (action.type) {
        case 'navigate': {
          if (!isTopLevel(action.destination) || action.destination === current(next)) break;
          effects.push({ kind: 'show', from: current(next), to: action.destination, transition: action.transition });
          next = { ...next, history: [...next.history, action.destination], overlays: [] };
          break;
        }
        case 'back': {
          if (next.overlays.length) {
            const top = next.overlays.at(-1)!;
            effects.push({ kind: 'closeOverlay', id: top.id });
            next = { ...next, overlays: next.overlays.slice(0, -1) };
          } else if (next.history.length > 1) {
            effects.push({ kind: 'show', from: current(next), to: next.history.at(-2)!, back: true });
            next = { ...next, history: next.history.slice(0, -1) };
          }
          break;
        }
        case 'openOverlay': {
          if (next.overlays.some((overlay) => overlay.id === action.destination)) break;
          effects.push({ kind: 'overlay', id: action.destination, transition: action.transition });
          next = { ...next, overlays: [...next.overlays, { id: action.destination, closeOnOutside: action.closeOnOutside ?? true, transition: action.transition }] };
          break;
        }
        case 'closeOverlay': {
          const top = next.overlays.at(-1);
          if (!top) break;
          effects.push({ kind: 'closeOverlay', id: top.id });
          next = { ...next, overlays: next.overlays.slice(0, -1) };
          break;
        }
        case 'scrollTo': effects.push({ kind: 'scroll', id: action.destination }); break;
        case 'changeTo': {
          if (!instanceId || next.swaps?.[instanceId] === action.destination) break;
          effects.push({ kind: 'change', id: instanceId, transition: action.transition });
          next = { ...next, swaps: { ...next.swaps, [instanceId]: action.destination } };
          break;
        }
        case 'openUrl': effects.push({ kind: 'url', url: action.url }); break;
        case 'setVariable': next = { ...next, variables: { ...next.variables, [action.variableId]: action.value } }; break;
        case 'conditional': run(same(valueOf(action.variableId, next.variables), action.equals) ? action.then : action.otherwise ?? []); break;
      }
    }
  };
  run(actions);
  return { state: next, effects };
}

/** The nearest layer at or above `id` that is an instance or a main component: what Change to swaps in place. */
export function instanceOf(nodes: Pick<DesignNode, 'id' | 'parentId' | 'kind'>[], id: string): string | undefined {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (let node = byId.get(id); node; node = node.parentId ? byId.get(node.parentId) : undefined) {
    if (node.kind === 'instance' || node.kind === 'component') return node.id;
  }
  return undefined;
}

const multiply = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
function invert([a, b, c, d, e, f]: Matrix): Matrix {
  const det = a * d - b * c || 1;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/**
 * The layers as presented with interactive components swapped: each swapped instance shows a copy of the variant's
 * layers (with the variant's interactions) at the instance's place. Copies get IDs `<instance>::<layer>`.
 */
export function swapInstances(nodes: DesignNode[], swaps: Record<string, string> | undefined): DesignNode[] {
  if (!swaps || !Object.keys(swaps).length) return nodes;
  let result = nodes;
  for (const [instanceId, componentId] of Object.entries(swaps)) {
    const byId = new Map(result.map((node) => [node.id, node]));
    const instance = byId.get(instanceId);
    const component = byId.get(componentId);
    if (!instance || !component || instance.componentId === componentId || instance.id === componentId) continue;
    const inside = (node: DesignNode, rootId: string) => {
      for (let at: DesignNode | undefined = node; at; at = at.parentId ? byId.get(at.parentId) : undefined) if (at.id === rootId) return true;
      return false;
    };
    const place = multiply(instance.matrix, invert(component.matrix));
    const copyId = (id: string) => (id === componentId ? instanceId : `${instanceId}::${id}`);
    const copies = result.filter((node) => inside(node, componentId)).map((node): DesignNode => node.id === componentId
      ? { ...node, id: instanceId, name: instance.name, kind: instance.kind, parentId: instance.parentId, componentId: instance.kind === 'instance' ? componentId : undefined,
        matrix: instance.matrix, x: instance.x, y: instance.y, alpha: instance.alpha, interactive: instance.interactive, maskIds: instance.maskIds, isMask: instance.isMask }
      : { ...node, id: copyId(node.id), parentId: node.parentId ? copyId(node.parentId) : node.parentId, matrix: multiply(place, node.matrix),
        alpha: component.alpha > 0 ? node.alpha / component.alpha * instance.alpha : 0, maskIds: node.maskIds?.map(copyId), interactive: true });
    // The instance's own layers make way for the copies, which keep the instance's place in paint order.
    const index = result.findIndex((node) => node.id === instanceId);
    const kept = result.filter((node) => !inside(node, instanceId));
    const at = kept.findIndex((node, position) => position >= index || result.indexOf(node) > index);
    result = [...kept.slice(0, at < 0 ? kept.length : at), ...copies, ...kept.slice(at < 0 ? kept.length : at)];
  }
  return result;
}

const lerp = (from: number, to: number, t: number) => from + (to - from) * t;
function mixColor(from: string | null | undefined, to: string | null | undefined, t: number): string | null | undefined {
  const parse = (hex: string) => (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex) ? [1, 3, 5, 7].map((at) => (at === 7 && hex.length === 7 ? 255 : parseInt(hex.slice(at, at + 2), 16))) : undefined);
  const a = from && parse(from);
  const b = to && parse(to);
  if (!a || !b) return t < 0.5 ? from : to;
  const mixed = a.map((value, index) => Math.round(lerp(value, b[index], t)));
  return `#${mixed.slice(0, 3).map((value) => value.toString(16).padStart(2, '0')).join('')}${mixed[3] === 255 ? '' : mixed[3].toString(16).padStart(2, '0')}`;
}

/** Layers under a root, keyed by their name path from it (repeated names counted), as smart animate matches them. */
function namePaths(nodes: DesignNode[], rootId: string): Map<string, DesignNode> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const keys = new Map<string, string>([[rootId, '']]);
  const result = new Map<string, DesignNode>();
  const root = byId.get(rootId);
  if (root) result.set('', root);
  const seen = new Map<string, number>();
  for (const node of nodes) {
    if (node.id === rootId || !node.parentId || !keys.has(node.parentId)) continue;
    const base = `${keys.get(node.parentId)}/${node.name}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    const key = count ? `${base}#${count}` : base;
    keys.set(node.id, key);
    result.set(key, node);
  }
  return result;
}

/**
 * Smart animate at progress `t` (0 to 1, eased): the destination's layers, where each layer with the same name path
 * in the source starts at the source's place, size, opacity and colors; new layers fade in, and source layers with
 * no match fade out on top.
 */
export function smartAnimate(fromNodes: DesignNode[], fromRoot: string, toNodes: DesignNode[], toRoot: string, t: number): DesignNode[] {
  const source = namePaths(fromNodes, fromRoot);
  const target = namePaths(toNodes, toRoot);
  const fromBase = source.get('');
  const toBase = target.get('');
  if (!fromBase || !toBase) return toNodes;
  const shift = multiply(toBase.matrix, invert(fromBase.matrix));
  const matched = new Map<string, DesignNode>();
  for (const [key, node] of target) {
    const from = source.get(key);
    if (from && from.kind === node.kind) matched.set(node.id, from);
  }
  const tween = (node: DesignNode): DesignNode => {
    const from = matched.get(node.id);
    if (node.id === toRoot) return node;
    if (!from) return { ...node, alpha: node.alpha * t };
    const start = multiply(shift, from.matrix);
    return {
      ...node,
      matrix: start.map((value, index) => lerp(value, node.matrix[index], t)) as Matrix,
      width: lerp(from.width, node.width, t), height: lerp(from.height, node.height, t),
      alpha: lerp(from.alpha, node.alpha, t), opacity: lerp(from.opacity, node.opacity, t),
      cornerRadius: lerp(from.cornerRadius, node.cornerRadius, t),
      ...(from.cornerRadii || node.cornerRadii ? { cornerRadii: cornersOf(from).map((radius, index) => lerp(radius, cornersOf(node)[index], t)) as Corners } : {}), strokeWidth: lerp(from.strokeWidth, node.strokeWidth, t),
      fill: mixColor(from.fill, node.fill, t) ?? node.fill, stroke: mixColor(from.stroke, node.stroke, t) ?? node.stroke,
      ...(node.fontSize !== undefined && from.fontSize !== undefined ? { fontSize: lerp(from.fontSize, node.fontSize, t) } : {}),
    };
  };
  const matchedSources = new Set([...matched.values()].map((node) => node.id));
  const toKeyOf = new Map([...target].map(([key, node]) => [key, node.id]));
  const sourceKeyOf = new Map([...source].map(([key, node]) => [node.id, key]));
  const leaving = fromNodes.filter((node) => node.id !== fromRoot && sourceKeyOf.has(node.id) && !matchedSources.has(node.id)).map((node): DesignNode => {
    const parentKey = node.parentId ? sourceKeyOf.get(node.parentId) : undefined;
    const parentId = parentKey !== undefined && toKeyOf.has(parentKey) ? toKeyOf.get(parentKey)! : toRoot;
    return { ...node, id: `leaving::${node.id}`, parentId, matrix: multiply(shift, node.matrix), alpha: node.alpha * (1 - t), maskIds: undefined };
  });
  const targetIds = new Set([...target.values()].map((node) => node.id));
  return [...toNodes.map((node) => (targetIds.has(node.id) ? tween(node) : node)), ...leaving];
}

/** Progress along an easing curve at time fraction `t`, for transitions animated frame by frame. */
export function easeAt(easing: Easing, t: number): number {
  const points: Record<Easing, [number, number, number, number]> = {
    linear: [0, 0, 1, 1], easeIn: [0.42, 0, 1, 1], easeOut: [0, 0, 0.58, 1], easeInOut: [0.42, 0, 0.58, 1],
    easeInBack: [0.3, -0.05, 0.7, -0.5], easeOutBack: [0.45, 1.45, 0.8, 1], easeInOutBack: [0.7, -0.4, 0.4, 1.4],
  };
  const [x1, y1, x2, y2] = points[easing];
  const clamped = Math.min(1, Math.max(0, t));
  const bezier = (a: number, b: number, u: number) => 3 * a * u * (1 - u) ** 2 + 3 * b * u * u * (1 - u) + u ** 3;
  let [low, high] = [0, 1];
  for (let step = 0; step < 40; step++) {
    const middle = (low + high) / 2;
    if (bezier(x1, x2, middle) < clamped) low = middle;
    else high = middle;
  }
  return bezier(y1, y2, (low + high) / 2);
}

/** CSS timing function of an easing, matching the reference presets. */
export function easingCurve(easing: Easing): string {
  return {
    linear: 'linear', easeIn: 'cubic-bezier(0.42, 0, 1, 1)', easeOut: 'cubic-bezier(0, 0, 0.58, 1)', easeInOut: 'cubic-bezier(0.42, 0, 0.58, 1)',
    easeInBack: 'cubic-bezier(0.3, -0.05, 0.7, -0.5)', easeOutBack: 'cubic-bezier(0.45, 1.45, 0.8, 1)', easeInOutBack: 'cubic-bezier(0.7, -0.4, 0.4, 1.4)',
  }[easing];
}

type Frames = { incoming: Keyframe[]; outgoing?: Keyframe[] };

/**
 * Keyframes for the incoming screen and, for push, slide-out and move-out, the outgoing one. Offsets are in percent
 * of the screen; going back plays the transition in the opposite direction.
 */
export function transitionFrames(transition: Transition, back = false): Frames {
  const direction = transition.direction ?? 'left';
  // "Left" moves content toward the left: the new screen enters from the right.
  const sign = { left: [1, 0], right: [-1, 0], up: [0, 1], down: [0, -1] }[direction].map((value) => (back ? -value : value));
  const offset = (scale: number) => `translate(${sign[0] * 100 * scale}%, ${sign[1] * 100 * scale}%)`;
  switch (transition.kind) {
    case 'instant': return { incoming: [] };
    case 'dissolve': return { incoming: [{ opacity: 0 }, { opacity: 1 }] };
    // Smart animate tweens matching layers frame by frame (see smartAnimate); the screen itself does not move.
    case 'smartAnimate': return { incoming: [] };
    case 'moveIn': return { incoming: [{ transform: offset(1) }, { transform: 'translate(0, 0)' }] };
    case 'moveOut': return { incoming: [], outgoing: [{ transform: 'translate(0, 0)' }, { transform: offset(-1) }] };
    case 'push': return { incoming: [{ transform: offset(1) }, { transform: 'translate(0, 0)' }], outgoing: [{ transform: 'translate(0, 0)' }, { transform: offset(-1) }] };
    case 'slideIn': return { incoming: [{ transform: offset(1), opacity: 0.4 }, { transform: 'translate(0, 0)', opacity: 1 }] };
    case 'slideOut': return { incoming: [], outgoing: [{ transform: 'translate(0, 0)' }, { transform: offset(-0.3), opacity: 0 }] };
  }
}

export const triggerLabels: Record<Trigger['type'], string> = {
  click: 'On click', hover: 'While hovering', press: 'While pressing', drag: 'On drag', afterDelay: 'After delay', key: 'Key/Gamepad',
};
export const actionLabels: Record<PrototypeAction['type'], string> = {
  navigate: 'Navigate to', back: 'Back', openOverlay: 'Open overlay', closeOverlay: 'Close overlay', scrollTo: 'Scroll to',
  openUrl: 'Open link', setVariable: 'Set variable', conditional: 'Conditional', changeTo: 'Change to',
};
export const transitionLabels: Record<Transition['kind'], string> = {
  instant: 'Instant', dissolve: 'Dissolve', smartAnimate: 'Smart animate', moveIn: 'Move in', moveOut: 'Move out', push: 'Push', slideIn: 'Slide in', slideOut: 'Slide out',
};
export const easingLabels: Record<Easing, string> = {
  linear: 'Linear', easeIn: 'Ease in', easeOut: 'Ease out', easeInOut: 'Ease in and out', easeInBack: 'Ease in back', easeOutBack: 'Ease out back', easeInOutBack: 'Ease in and out back',
};

/** One line describing an interaction, for the connection list. */
export function describe(reaction: Reaction, nameOf: (id: string) => string): string {
  const trigger = reaction.trigger.type === 'afterDelay' ? `After ${reaction.trigger.delay} ms` : reaction.trigger.type === 'key' ? `Key ${reaction.trigger.key}` : triggerLabels[reaction.trigger.type];
  const action = reaction.actions[0];
  if (!action) return trigger;
  const target = 'destination' in action ? ` ${nameOf(action.destination)}` : action.type === 'openUrl' ? ` ${action.url}` : '';
  return `${trigger} → ${actionLabels[action.type]}${target}${reaction.actions.length > 1 ? ` +${reaction.actions.length - 1}` : ''}`;
}
