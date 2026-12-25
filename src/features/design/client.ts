import { withChanges, type SceneChanges as Changes } from '@/lib/design-changes';

type SceneChanges = Changes<DesignNode>;
export type DesignKind = 'frame' | 'section' | 'slice' | 'group' | 'rectangle' | 'line' | 'ellipse' | 'polygon' | 'star' | 'vector' | 'text'
  | 'component' | 'instance' | 'boolean' | 'componentSet';
export type BooleanOperation = 'union' | 'subtract' | 'intersect' | 'exclude';
export type FillRule = 'nonzero' | 'evenodd';
/** A value a variable holds in one mode: a literal, or an alias of another variable. */
export type VariableValue = string | number | boolean | { alias: string };
export type VariableKind = 'color' | 'number' | 'string' | 'boolean';
export type Variable = {
  name: string; collectionId: string; kind: VariableKind; values: Record<string, VariableValue>;
  /** Properties it can bind to; empty means every property of its kind. */
  scopes?: string[];
};
export type VariableCollection = { name: string; modes: { id: string; name: string }[] };
export type Variables = { collections?: Record<string, VariableCollection>; variables?: Record<string, Variable> };
export type ComponentProperty = { kind: 'boolean' | 'text' | 'instanceSwap'; defaultValue: string | boolean };
export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'easeInBack' | 'easeOutBack' | 'easeInOutBack';
export type TransitionKind = 'instant' | 'dissolve' | 'moveIn' | 'moveOut' | 'push' | 'slideIn' | 'slideOut' | 'smartAnimate';
export type Transition = { kind: TransitionKind; duration: number; easing: Easing; direction?: 'left' | 'right' | 'up' | 'down' };
export type Trigger = { type: 'click' } | { type: 'hover' } | { type: 'press' } | { type: 'drag' } | { type: 'afterDelay'; delay: number } | { type: 'key'; key: string };
export type PrototypeAction =
  | { type: 'navigate'; destination: string; transition?: Transition }
  | { type: 'back' }
  | { type: 'openOverlay'; destination: string; transition?: Transition; closeOnOutside?: boolean }
  | { type: 'closeOverlay' }
  | { type: 'changeTo'; destination: string; transition?: Transition }
  | { type: 'scrollTo'; destination: string }
  | { type: 'openUrl'; url: string }
  | { type: 'setVariable'; variableId: string; value: VariableValue }
  | { type: 'conditional'; variableId: string; equals: VariableValue; then: PrototypeAction[]; otherwise?: PrototypeAction[] };
export type Reaction = { trigger: Trigger; actions: PrototypeAction[] };
export type Flow = { id: string; name: string; startId: string };
/** A styled run of a text layer; offsets count Unicode code points. */
export type TextRange = {
  start: number; end: number; fill?: string; fontFamily?: string; fontWeight?: number; fontSize?: number; italic?: boolean;
  letterSpacing?: number; decoration?: 'none' | 'underline' | 'strikethrough';
};
export type Sizing = 'fixed' | 'hug' | 'fill';
/** Auto layout: children stacked in one direction. Padding is top, right, bottom, left. */
export type AutoLayout = {
  direction: 'horizontal' | 'vertical'; gap: number; padding: [number, number, number, number];
  primaryAlign: 'start' | 'center' | 'end' | 'spaceBetween'; counterAlign: 'start' | 'center' | 'end' | 'baseline';
  /** A horizontal layout that wraps children onto more rows; `counterGap` separates the rows. */
  wrap?: boolean; counterGap?: number;
  /** A grid of this many equal columns, filled row by row; `gap` separates columns and `counterGap` rows. */
  columns?: number;
};
/** A vector anchor in local box coordinates; handles are absolute local positions. */
export type PathPoint = { x: number; y: number; handleIn?: [number, number]; handleOut?: [number, number] };
export type GradientKind = 'linear' | 'radial' | 'angular' | 'diamond';
/**
 * A gradient fill. Linear runs along `angle`; angular starts at `angle` (0 points right); radial and diamond
 * spread from `center` (fractions of the box, default its middle) over `radius` (fractions, default half the box).
 */
export type Gradient = {
  kind?: GradientKind; angle: number; stops: { color: string; position: number }[];
  center?: [number, number]; radius?: [number, number];
  /** Figma's normalized gradient handles: start, end and the perpendicular axis handle. */
  handles?: [[number, number], [number, number], [number, number]];
};
/** A fill painted over the base fill: one color or one gradient. */
export type Paint = { fill?: string; gradient?: Gradient; hidden?: boolean };
/** How an image fill is cropped: zoom over covering the box, and which part shows (0 to 1 per axis). */
export type ImageCrop = { zoom: number; x: number; y: number };
/** A named paint or set of text properties that linked layers follow. */
export type SharedStyle = { name: string; value:
  | { type: 'paint'; fill?: string; gradient?: Gradient }
  | { type: 'text'; fontFamily?: string; fontWeight: number; fontSize: number; lineHeight?: number; letterSpacing?: number; paragraphSpacing?: number }
  | { type: 'stroke'; stroke?: string; strokeWidth: number; strokeWeights?: [number, number, number, number]; strokeAlign?: StrokeAlign; strokeJoin?: StrokeJoin; strokeCap?: StrokeCap; dash?: number[] }
  | { type: 'effect'; shadows?: Shadow[]; blur?: number; backgroundBlur?: number } };
/** A ruler guide: vertical at an X position or horizontal at a Y position. */
export type RulerGuide = { axis: 'x' | 'y'; position: number };
/** A drop shadow, or with `inner` an inner shadow; `spread` grows or shrinks the shape before blurring. */
export type Shadow = { x: number; y: number; blur: number; color: string; spread?: number; inner?: boolean };
export type StrokeAlign = 'center' | 'inside' | 'outside';
export type StrokeJoin = 'miter' | 'round' | 'bevel';
export type StrokeCap = 'none' | 'round' | 'square';
export const blendModes = [
  'normal', 'darken', 'multiply', 'colorBurn', 'lighten', 'screen', 'colorDodge', 'overlay', 'softLight', 'hardLight',
  'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity',
] as const;
export type BlendMode = (typeof blendModes)[number];
export type Geometry = { x: number; y: number; width: number; height: number };
export type TextAlign = 'left' | 'center' | 'right';
/** Canvas-order affine transform: x' = a*x + c*y + e, y' = b*x + d*y + f. */
export type Matrix = [number, number, number, number, number, number];

export type DesignNode = Geometry & {
  id: string;
  pageId: string;
  parentId?: string | null;
  kind: DesignKind;
  name: string;
  fill?: string | null;
  text?: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  rotation: number;
  flipX: boolean;
  flipY: boolean;
  cornerRadius: number;
  /** Independent radii, clockwise from the top left; they replace `cornerRadius`. */
  cornerRadii?: [number, number, number, number];
  /** Figma's corner smoothing, from 0 (round) to 1 (maximum smoothing). */
  cornerSmoothing?: number;
  /** Keep the width to height ratio when one of them changes. */
  lockAspectRatio?: boolean;
  /** A frame that clips its descendants to its box. */
  clipsContent: boolean;
  /** Nearest clipping ancestor frame, if any; follow its own clipId outward. */
  clipId?: string;
  stroke?: string | null;
  strokeWidth: number;
  /** Independent border widths in Figma order: top, right, bottom, left. */
  strokeWeights?: [number, number, number, number];
  fontSize?: number;
  fontWeight?: number;
  textAlign?: TextAlign;
  /** Corner count of a polygon or star. */
  pointCount?: number;
  /** A star's inner radius as a ratio of its outer radius. */
  innerRadius?: number;
  /** A line that ends in an arrowhead. */
  endArrow: boolean;
  path?: PathPoint[];
  closed: boolean;
  gradient?: Gradient;
  shadows?: Shadow[];
  /** An image fill: the digest of a placed image, drawn to cover the layer's shape. */
  assetId?: string;
  dash?: number[];
  strokeAlign: StrokeAlign;
  /** Absent: round joins, as documents made before this option. */
  strokeJoin?: StrokeJoin;
  /** Absent: round caps on solid strokes, flat caps on dashes and lines. */
  strokeCap?: StrokeCap;
  blendMode: BlendMode;
  /** Layer blur radius. */
  blur: number;
  letterSpacing: number;
  /** Extra space after each line break. */
  paragraphSpacing: number;
  /** Truncate after this many lines with an ellipsis. */
  maxLines?: number;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  fontFamily?: string;
  /** Line height in px; absent means automatic. */
  lineHeight?: number;
  layout?: AutoLayout;
  horizontalSizing: Sizing;
  verticalSizing: Sizing;
  layoutAbsolute: boolean;
  /** An instance's main component. */
  componentId?: string;
  /** A layer inside an instance: the main-component layer it reproduces. */
  mainId?: string;
  /** Properties set on this instance layer instead of taken from its main component. */
  overrides?: string[];
  booleanOperation?: BooleanOperation;
  /** More closed subpaths of a vector, or the computed outline of a boolean layer, in the local box. */
  contours?: PathPoint[][];
  /** Vector network: segments that branch off the path's anchors. */
  branches?: { from: number; to?: number; points?: PathPoint[]; fromHandle?: [number, number]; toHandle?: [number, number] }[];
  fillRule?: FillRule;
  /** A mask clips the siblings above it to its shape and is not painted. */
  isMask?: boolean;
  /** Masks that clip this layer, outermost first. */
  maskIds?: string[];
  /** An operand of a boolean layer: edited, not painted, on its own. */
  operand?: boolean;
  /** A main component in a variant set: its value per variant property. */
  variant?: Record<string, string>;
  componentProperties?: Record<string, ComponentProperty>;
  /** Inside a main component: "visible", "text" or "componentId" to a component property name. */
  propertyRefs?: Record<string, string>;
  propertyValues?: Record<string, string | boolean>;
  /** Property name to variable ID. */
  bindings?: Record<string, string>;
  /** Collection ID to mode ID. */
  variableModes?: Record<string, string>;
  reactions?: Reaction[];
  overflow?: 'vertical' | 'horizontal' | 'both';
  textRanges?: TextRange[];
  /** Resize constraints inside a frame without auto layout; absent means left and top. */
  constraints?: Constraints;
  textCase?: TextCase;
  /** How the box follows the text: absent keeps a fixed box. */
  textResize?: TextResize;
  /** Text that runs along the layer's own `path`. */
  textPath?: TextPath;
  /** Dev Mode handoff status of a frame, section or component. */
  devStatus?: 'ready' | 'completed';
  /** Handoff notes for developers. */
  annotations?: string[];
  /** How a mask clips: absent by its outline, alpha by its paint's opacity, luminance by its brightness. */
  maskType?: MaskType;
  /** Blur of whatever lies behind the layer, inside its shape. */
  backgroundBlur?: number;
  layoutGrids?: LayoutGrid[];
  /** Fills above the base fill, bottom to top. */
  extraFills?: Paint[];
  imageCrop?: ImageCrop;
  /** The shared paint style the fill follows. */
  fillStyle?: string;
  /** The shared stroke style this layer follows. */
  strokeStyle?: string;
  /** The shared effect style this layer follows. */
  effectStyle?: string;
  textStyle?: string;
  /** World transform of the unrotated local box (0, 0, width, height). */
  matrix: Matrix;
  /** Effective opacity; zero when the layer or an ancestor is hidden. */
  alpha: number;
  /** False when the layer or an ancestor is hidden or locked. */
  interactive: boolean;
};

export type DesignPatch = Partial<Geometry & {
  name: string; fill: string | null; text: string; visible: boolean; locked: boolean; opacity: number; rotation: number;
  flipX: boolean; flipY: boolean; cornerRadius: number; cornerRadii: [number, number, number, number] | null; cornerSmoothing: number; lockAspectRatio: boolean; clipsContent: boolean; stroke: string | null; strokeWidth: number; strokeWeights: [number, number, number, number] | null;
  fontSize: number | null; fontWeight: number | null; textAlign: TextAlign | null;
  pointCount: number; innerRadius: number; endArrow: boolean;
  path: PathPoint[]; closed: boolean; gradient: Gradient | null; shadows: Shadow[]; assetId: string | null;
  dash: number[]; fontFamily: string | null; lineHeight: number | null; layout: AutoLayout | null;
  strokeAlign: StrokeAlign; strokeJoin: StrokeJoin | null; strokeCap: StrokeCap | null; blendMode: BlendMode; blur: number;
  letterSpacing: number; paragraphSpacing: number; maxLines: number | null;
  minWidth: number | null; maxWidth: number | null; minHeight: number | null; maxHeight: number | null;
  horizontalSizing: Sizing; verticalSizing: Sizing; layoutAbsolute: boolean;
  booleanOperation: BooleanOperation; contours: PathPoint[][]; branches: NonNullable<DesignNode['branches']>; fillRule: FillRule | null; isMask: boolean;
  variant: Record<string, string>; componentProperties: Record<string, ComponentProperty>; propertyRefs: Record<string, string>;
  propertyValues: Record<string, string | boolean>; reactions: Reaction[]; overflow: 'vertical' | 'horizontal' | 'both' | null; textRanges: TextRange[];
  constraints: Constraints | null; textCase: TextCase | null; textResize: TextResize | null; textPath: TextPath | null; devStatus: 'ready' | 'completed' | null; annotations: string[]; maskType: MaskType | null; backgroundBlur: number; layoutGrids: LayoutGrid[];
  extraFills: Paint[]; imageCrop: ImageCrop | null; fillStyle: string | null; strokeStyle: string | null; effectStyle: string | null; textStyle: string | null;
}>;

export type Constraint = 'min' | 'max' | 'center' | 'stretch' | 'scale';
export type Constraints = { horizontal?: Constraint; vertical?: Constraint };
export type TextCase = 'upper' | 'lower' | 'title';
/** Where text on a path starts (0 to 1 along it), and whether it runs the other way on the other side. */
export type TextPath = { start: number; flip?: boolean };
export type TextResize = 'autoWidth' | 'autoHeight';
/** A named snapshot kept beside a design (local version history). */
export type DesignVersion = { id: string; name: string; created: string; revision: number; auto: boolean };
/** The design a local branch came from; the name is missing when that design is. */
export type BranchInfo = { source: DesignRef; name?: string; created: string };
/** One difference a branch merge brings: what changed, and the properties both designs changed differently. */
export type BranchChange = {
  key: string; entity: 'layer' | 'page' | 'style' | 'variable' | 'collection'; id: string; name: string; pageId?: string;
  change: 'added' | 'removed' | 'changed'; properties: string[]; conflicts: string[];
};
export type BranchReview = {
  source: DesignRef & { name: string }; changes: BranchChange[]; before: DesignNode[]; after: DesignNode[]; problem?: string; revision: number; sourceRevision: number;
};
export type LibraryItem = { key: string; kind: 'component' | 'componentSet' | 'paintStyle' | 'textStyle' | 'collection'; name: string; id: string };
/** A local library as one design sees it: its latest version, and the version of each item the design took. */
export type DesignLibrary = {
  id: string; name: string; version?: number; created?: string; description?: string; own: boolean; missing?: boolean; unpublished?: boolean;
  items: LibraryItem[]; installed: Record<string, number>; updates: number;
};
export type PublishReview = { name: string; version: number; items: number; revision: number; changes: { key: string; kind: LibraryItem['kind']; name: string; change: 'added' | 'changed' | 'removed' }[] };
export type LibraryReview = {
  id: string; name: string; version: number; description: string; before: DesignNode[]; after: DesignNode[]; revision: number;
  changes: { key: string; id: string; name: string; kind: LibraryItem['kind'] | 'style'; change: 'changed' | 'removed'; version: number; edited?: boolean }[];
};
/** A local comment thread anchored to a layer (or to its page). */
export type CommentThread = {
  id: string; nodeId?: string; pageId?: string;
  /** The pin: in the layer's own coordinates, or on the page. */
  x?: number; y?: number; resolved: boolean;
  messages: { id: string; text: string; author?: string; created?: string }[];
};
export type MaskType = 'alpha' | 'luminance';
export type LayoutGrid = {
  pattern: 'columns' | 'rows' | 'grid';
  /** Columns or rows; unused by a square grid. */
  count?: number;
  /** Cell size of a square grid, or the column or row width when not stretched. */
  size: number;
  gutter: number;
  /** Margin when stretched, otherwise the offset from the aligned edge. */
  offset: number;
  align: 'stretch' | 'min' | 'center' | 'max';
  color: string;
  visible?: boolean;
};

export type DesignView = {
  id: string;
  document: {
    version: number; revision: number; name: string;
    pages: { id: string; name: string; background?: string; variableModes?: Record<string, string>; flows?: Flow[]; guides?: RulerGuide[] }[];
    variables?: Variables;
    styles?: Record<string, SharedStyle>;
  };
  scene: { nodes: DesignNode[] };
  history: { canUndo: boolean; canRedo: boolean };
  location?: DesignLocation;
  /** Names this view to the main process, which then answers the next edit with the layers that changed. */
  stamp?: string;
  /** The page that was open last, when the design is opened. */
  lastPage?: string;
};

export type DesignOperation =
  | ({ type: 'addNode'; id: string; pageId: string; parentId?: string | null; kind: DesignKind; name: string; fill?: string | null; text?: string; index?: number } & Geometry)
  | { type: 'updateNode'; id: string; patch: DesignPatch }
  | { type: 'moveNode'; id: string; pageId: string; parentId?: string | null; index?: number }
  | { type: 'removeNode'; id: string }
  | { type: 'scaleNode'; id: string; factor: number }
  | { type: 'duplicateNode'; id: string; newId: string; offsetX?: number; offsetY?: number }
  | { type: 'addPage'; id: string; name: string; index?: number }
  | { type: 'renamePage'; id: string; name: string }
  | { type: 'setPageBackground'; id: string; background: string | null }
  | { type: 'removePage'; id: string }
  | { type: 'reorderPage'; id: string; index: number }
  | { type: 'groupNodes'; id: string; ids: string[]; name: string; operation?: BooleanOperation }
  | { type: 'ungroupNode'; id: string }
  | { type: 'setAsset'; id: string; asset: { sha256: string; mediaType: string; byteLength: number } }
  | { type: 'createComponent'; id: string }
  | { type: 'addInstance'; id: string; componentId: string; pageId: string; parentId?: string | null; name?: string; x: number; y: number; index?: number }
  | { type: 'resetOverrides'; id: string }
  | { type: 'detachInstance'; id: string }
  | { type: 'flatten'; id: string }
  | { type: 'outlineStroke'; id: string; newId: string }
  | { type: 'setVariables'; variables: Variables }
  | { type: 'bindVariable'; id: string; property: string; variableId: string | null }
  | { type: 'setVariableMode'; pageId?: string; id?: string; collectionId: string; modeId: string | null }
  | { type: 'combineAsVariants'; id: string; ids: string[]; name: string }
  | { type: 'setVariant'; id: string; property: string; value: string }
  | { type: 'setFlows'; pageId: string; flows: Flow[] }
  | { type: 'setGuides'; pageId: string; guides: RulerGuide[] }
  | { type: 'setStyle'; id: string; style: SharedStyle | null };
/** An arrow is a line that ends in an arrowhead. */
export type DesignTool = 'select' | 'pan' | 'scale' | 'arrow' | 'image' | 'pen' | 'pencil' | 'comment' | Exclude<DesignKind, 'group' | 'vector' | 'component' | 'instance'>;

/** Where a design document is stored: the local design library (drafts), a project, or a file chosen in a dialog. */
export type DesignLocation = { kind: 'library' } | { kind: 'project'; path: string } | { kind: 'file'; path: string };
export type DesignRef = { location: DesignLocation; id: string };
export type RecentDesign = DesignRef & { name: string; openedAt: string; pageId?: string };

type DesignRequest =
  | { action: 'list'; location: DesignLocation }
  | { action: 'recent' }
  | { action: 'open-file' }
  | { action: 'deleted'; location: DesignLocation }
  | { action: 'delete-document' | 'restore-document' | 'erase-document'; location: DesignLocation; id: string }
  | { action: 'rename-document'; location: DesignLocation; id: string; name: string }
  | { action: 'move-document'; location: DesignLocation; id: string; target: DesignLocation }
  | { action: 'remember-page'; location: DesignLocation; id: string; pageId: string }
  | { action: 'copy-image'; location: DesignLocation; data: string }
  | { action: 'copy-layers'; location: DesignLocation; id: string; ids: string[]; at: Record<string, { x: number; y: number }> }
  | { action: 'paste'; location: DesignLocation; id: string; revision: number; pageId: string; parentId?: string | null; index?: number; at: { x: number; y: number }; origin: { x: number; y: number }; within?: { width: number; height: number }; over?: boolean; remove?: string[] }
  | { action: 'open' | 'save-as' | 'remove-recent'; location: DesignLocation; id: string }
  | { action: 'create'; location: DesignLocation; name: string }
  | { action: 'apply'; location: DesignLocation; id: string; revision: number; operations: DesignOperation[]; amend?: boolean; known?: string }
  | { action: 'undo' | 'redo'; location: DesignLocation; id: string; revision: number; known?: string }
  | { action: 'put-image'; location: DesignLocation; id: string; data: string }
  | { action: 'versions'; location: DesignLocation; id: string }
  | { action: 'save-version'; location: DesignLocation; id: string; name: string }
  | { action: 'delete-version'; location: DesignLocation; id: string; version: string }
  | { action: 'restore-version'; location: DesignLocation; id: string; version: string; revision: number }
  | { action: 'branch-version'; location: DesignLocation; id: string; version?: string; name: string }
  | { action: 'libraries' | 'publish-review' | 'unpublish-library'; location: DesignLocation; id: string }
  | { action: 'publish-library'; location: DesignLocation; id: string; revision: number; description?: string }
  | { action: 'library-add'; location: DesignLocation; id: string; libraryId: string; keys: string[]; revision: number }
  | { action: 'library-review'; location: DesignLocation; id: string; libraryId: string }
  | { action: 'library-update'; location: DesignLocation; id: string; libraryId: string; version: number; keys: string[]; revision: number }
  | { action: 'branch-info'; location: DesignLocation; id: string }
  | { action: 'branch-review'; location: DesignLocation; id: string; direction: 'merge' | 'update'; choices?: Record<string, 'ours' | 'theirs'> }
  | { action: 'branch-apply'; location: DesignLocation; id: string; direction: 'merge' | 'update'; choices?: Record<string, 'ours' | 'theirs'>; revision: number; sourceRevision: number }
  | { action: 'comments'; location: DesignLocation; id: string }
  | { action: 'put-comments'; location: DesignLocation; id: string; threads: CommentThread[] }
  | { action: 'get-image'; location: DesignLocation; id: string; sha256: string };
type Bridge = {
  openFolder: () => Promise<string | null>;
  design: (request: DesignRequest) => Promise<{ data: unknown } | { error: string }>;
};

export const desktop = () => (window as Window & { vibeforgeDesktop?: Bridge }).vibeforgeDesktop;

export async function designRequest<T>(request: DesignRequest): Promise<T> {
  const bridge = desktop();
  if (!bridge?.design) throw new Error('Open Design Studio in VibeForge Desktop.');
  const response = await bridge.design(request);
  if ('error' in response) throw new Error(response.error);
  return response.data as T;
}

/** Edit the design seen in `previous`: only what changed comes back, and every other layer stays the same object. */
export async function designEdit(previous: DesignView, request: Extract<DesignRequest, { action: 'apply' | 'undo' | 'redo' }>): Promise<DesignView> {
  const answer = await designRequest<DesignView | (Omit<DesignView, 'scene'> & { changes: SceneChanges })>({ ...request, known: previous.stamp });
  if (!('changes' in answer)) return answer;
  const { changes, ...rest } = answer;
  return { ...rest, scene: { nodes: withChanges(previous.scene.nodes, changes) } };
}

/** The design that publishes a library owns its components; the copies a design takes sit on a hidden page of their own. */
export const isLibraryPage = (id: string) => id.startsWith('library-');

export const locationKey = (location: DesignLocation) => (location.kind === 'library' ? 'library' : `${location.kind}:${location.path}`);
export const locationLabel = (location: DesignLocation) => (location.kind === 'library' ? 'Drafts'
  : location.kind === 'project' ? location.path.split(/[/\\]/).filter(Boolean).at(-1) ?? location.path
    : location.path.split(/[/\\]/).filter(Boolean).at(-1) ?? location.path);
