use serde::{de, Deserialize, Deserializer, Serialize};
use serde_json::value::RawValue;
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::marker::PhantomData;

pub const DOCUMENT_VERSION: u32 = 1;
pub const MAX_REVISION: u64 = 9_007_199_254_740_991;

// Extensions are explicit namespaces. Retain each opaque JSON payload as read.
pub type Extensions = BTreeMap<String, Box<RawValue>>;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Document {
    pub version: u32,
    pub revision: u64,
    pub name: String,
    pub pages: Vec<Page>,
    #[serde(deserialize_with = "unique_map")]
    pub nodes: BTreeMap<String, Node>,
    #[serde(
        default,
        deserialize_with = "unique_map",
        skip_serializing_if = "BTreeMap::is_empty"
    )]
    pub assets: BTreeMap<String, Asset>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub application: Option<Application>,
    /// Variable collections, their modes and variables.
    #[serde(default, skip_serializing_if = "Variables::is_empty")]
    pub variables: Variables,
    /// Shared paint and text styles by ID.
    #[serde(
        default,
        deserialize_with = "unique_map",
        skip_serializing_if = "BTreeMap::is_empty"
    )]
    pub styles: BTreeMap<String, SharedStyle>,
    #[serde(
        default,
        deserialize_with = "unique_map",
        skip_serializing_if = "BTreeMap::is_empty"
    )]
    pub extensions: Extensions,
}

impl Document {
    pub fn new(name: String) -> Self {
        Self {
            version: DOCUMENT_VERSION,
            revision: 0,
            name,
            pages: vec![Page {
                id: "page-1".into(),
                name: "Page 1".into(),
                background: None,
                children: Vec::new(),
                variable_modes: BTreeMap::new(),
                flows: Vec::new(),
                guides: Vec::new(),
                extensions: BTreeMap::new(),
            }],
            nodes: BTreeMap::new(),
            assets: BTreeMap::new(),
            application: None,
            variables: Variables::default(),
            styles: BTreeMap::new(),
            extensions: BTreeMap::new(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Page {
    pub id: String,
    pub name: String,
    /// Canvas background behind the page's layers, as #RRGGBB.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background: Option<String>,
    pub children: Vec<String>,
    /// The mode of each variable collection on this page (collection ID to mode ID); layers can set their own.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub variable_modes: BTreeMap<String, String>,
    /// Prototype flows: named starting frames on this page.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub flows: Vec<Flow>,
    /// Ruler guides across the page's canvas.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub guides: Vec<Guide>,
    #[serde(
        default,
        deserialize_with = "unique_map",
        skip_serializing_if = "BTreeMap::is_empty"
    )]
    pub extensions: Extensions,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Frame,
    /// A container whose bounds always follow its children. It has no paint or transform of its own.
    Group,
    Rectangle,
    Ellipse,
    Text,
    /// A straight segment along the unrotated box's horizontal center line; its height is zero.
    Line,
    /// A regular polygon inscribed in the box, starting at the top center.
    Polygon,
    /// A star inscribed in the box, starting at the top center.
    Star,
    /// An export region. It is never painted; exporting it draws what lies inside its box.
    Slice,
    /// A canvas region that organizes frames. It sits on a page or inside another section.
    Section,
    /// A pen path of straight and cubic segments in the layer's local box.
    Vector,
    /// A main component: a frame whose subtree instances reproduce.
    Component,
    /// A copy of a main component. Its descendants follow the main component except for overridden properties.
    Instance,
    /// A boolean operation: its children are editable operands and its geometry is their combined outline.
    Boolean,
    /// A variant set: a frame of main components that differ by variant property values.
    ComponentSet,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum BooleanOperation {
    Union,
    Subtract,
    Intersect,
    Exclude,
}

/// Which areas of a compound path are inside: non-zero winding (the default) or even-odd.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FillRule {
    Nonzero,
    Evenodd,
}

/// How a frame's content scrolls in a prototype when it is larger than the frame.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Overflow {
    Vertical,
    Horizontal,
    Both,
}

/// A starting point of a prototype.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Flow {
    pub id: String,
    pub name: String,
    pub start_id: String,
}

/// A prototype interaction: a trigger on a layer and the actions it runs.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Reaction {
    pub trigger: Trigger,
    pub actions: Vec<Action>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Trigger {
    Click,
    Hover,
    Press,
    Drag,
    /// Runs once after the frame has been shown for `delay` milliseconds.
    AfterDelay {
        delay: f64,
    },
    /// A key or keyboard shortcut, such as "Enter" or "ArrowRight".
    Key {
        key: String,
    },
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Action {
    Navigate {
        destination: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        transition: Option<Transition>,
    },
    Back,
    OpenOverlay {
        destination: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        transition: Option<Transition>,
        /// Close the overlay when the area outside it is clicked.
        #[serde(default, skip_serializing_if = "is_false")]
        close_on_outside: bool,
    },
    CloseOverlay,
    /// Interactive components: show another variant of the same component set in place of the instance
    /// that holds the layer.
    ChangeTo {
        destination: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        transition: Option<Transition>,
    },
    /// Scroll the nearest scrolling frame so the destination layer is visible.
    ScrollTo {
        destination: String,
    },
    OpenUrl {
        url: String,
    },
    SetVariable {
        variable_id: String,
        value: VariableValue,
    },
    /// Run `then` when the variable equals the value, otherwise `otherwise`.
    Conditional {
        variable_id: String,
        equals: VariableValue,
        then: Vec<Action>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        otherwise: Vec<Action>,
    },
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Transition {
    pub kind: TransitionKind,
    /// Milliseconds.
    pub duration: f64,
    pub easing: Easing,
    /// Direction of move, push and slide transitions.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<TransitionDirection>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TransitionKind {
    Instant,
    Dissolve,
    MoveIn,
    MoveOut,
    Push,
    SlideIn,
    SlideOut,
    SmartAnimate,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TransitionDirection {
    Left,
    Right,
    Up,
    Down,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Easing {
    Linear,
    EaseIn,
    EaseOut,
    EaseInOut,
    EaseInBack,
    EaseOutBack,
    EaseInOutBack,
}

/// A value a variable holds in one mode: a literal, or an alias of another variable.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(untagged)]
pub enum VariableValue {
    Alias { alias: String },
    Boolean(bool),
    Number(f64),
    Text(String),
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum VariableKind {
    Color,
    Number,
    String,
    Boolean,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Mode {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Collection {
    pub name: String,
    /// The first mode is the default.
    pub modes: Vec<Mode>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Variable {
    pub name: String,
    pub collection_id: String,
    pub kind: VariableKind,
    /// Value per mode ID.
    pub values: BTreeMap<String, VariableValue>,
    /// Properties the variable can be bound to; empty means every property of its kind.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub scopes: Vec<String>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Variables {
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub collections: BTreeMap<String, Collection>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub variables: BTreeMap<String, Variable>,
}

impl Variables {
    pub fn is_empty(&self) -> bool {
        self.collections.is_empty() && self.variables.is_empty()
    }
}

/// A property a main component exposes on its instances.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ComponentProperty {
    pub kind: ComponentPropertyKind,
    pub default_value: PropertyValue,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ComponentPropertyKind {
    /// Shows or hides the layers bound to it.
    Boolean,
    /// Sets the text of the text layers bound to it.
    Text,
    /// Chooses the main component of the nested instances bound to it.
    InstanceSwap,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(untagged)]
pub enum PropertyValue {
    Boolean(bool),
    Text(String),
}

/// A run of characters in a text layer with its own style. Offsets count Unicode scalar values.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TextRange {
    pub start: usize,
    pub end: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_family: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_weight: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_size: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub italic: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub letter_spacing: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decoration: Option<TextDecoration>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TextDecoration {
    None,
    Underline,
    Strikethrough,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Direction {
    #[default]
    Horizontal,
    Vertical,
}

/// Placement of children along the layout direction.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum PrimaryAlign {
    #[default]
    Start,
    Center,
    End,
    SpaceBetween,
}

/// Placement of children across the layout direction.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum CounterAlign {
    #[default]
    Start,
    Center,
    End,
    /// Horizontal layouts: first text baselines line up (other layers by their bottom edge); vertical: start.
    Baseline,
}

/// How a layer is sized along one axis: fixed, hugging its children (auto layout containers), or filling its
/// auto layout parent.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Sizing {
    #[default]
    Fixed,
    Hug,
    Fill,
}

/// Auto layout of a frame, component or instance: children are stacked in one direction.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AutoLayout {
    pub direction: Direction,
    #[serde(default)]
    pub gap: f64,
    /// Top, right, bottom, left.
    #[serde(default)]
    pub padding: [f64; 4],
    #[serde(default)]
    pub primary_align: PrimaryAlign,
    #[serde(default)]
    pub counter_align: CounterAlign,
    /// A horizontal layout that wraps its children onto more rows when they exceed the width.
    #[serde(default, skip_serializing_if = "is_false")]
    pub wrap: bool,
    /// Space between wrapped rows.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub counter_gap: f64,
    /// A grid of this many equal columns: children fill it row by row. `gap` separates columns and `counterGap` rows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub columns: Option<u16>,
}

/// One anchor of a vector path, in local box coordinates. Handles are absolute local positions.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PathPoint {
    pub x: f64,
    pub y: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handle_in: Option<[f64; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handle_out: Option<[f64; 2]>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GradientStop {
    pub color: String,
    /// Offset along the gradient, from 0 to 1.
    pub position: f64,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum GradientKind {
    #[default]
    Linear,
    Radial,
    Angular,
    Diamond,
}

fn is_linear(value: &GradientKind) -> bool {
    *value == GradientKind::Linear
}

/// A gradient across the layer's box. It paints instead of the solid fill.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Gradient {
    #[serde(default, skip_serializing_if = "is_linear")]
    pub kind: GradientKind,
    /// Linear: direction in clockwise degrees, 90 runs from top to bottom. Angular: clockwise start angle,
    /// 0 points right. Radial and diamond: rotation of the radii.
    pub angle: f64,
    pub stops: Vec<GradientStop>,
    /// Radial, angular and diamond: center as a fraction of the box; absent means the box center.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub center: Option<[f64; 2]>,
    /// Radial and diamond: horizontal and vertical radii as fractions of the box; absent means half of it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub radius: Option<[f64; 2]>,
    /// Figma's normalized gradient handles: start, end and the perpendicular axis handle.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handles: Option<[[f64; 2]; 3]>,
}

/// A drop shadow cast by the layer's shape, or an inner shadow cast inside it.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Shadow {
    pub x: f64,
    pub y: f64,
    pub blur: f64,
    pub color: String,
    /// Grows (or with a negative value shrinks) the shadow's shape before it is blurred.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub spread: f64,
    /// An inner shadow, painted inside the shape over its fill.
    #[serde(default, skip_serializing_if = "is_false")]
    pub inner: bool,
}

/// Where a stroke sits on the shape's outline.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum StrokeAlign {
    #[default]
    Center,
    Inside,
    Outside,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum StrokeJoin {
    Miter,
    Round,
    Bevel,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum StrokeCap {
    None,
    Round,
    Square,
}

/// How a layer follows its parent frame's resize on one axis (frames without auto layout).
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Constraint {
    /// Keep the distance to the left or top edge.
    #[default]
    Min,
    /// Keep the distance to the right or bottom edge.
    Max,
    /// Keep the offset from the center.
    Center,
    /// Keep both distances; the layer resizes.
    Stretch,
    /// Keep position and size as fractions of the parent.
    Scale,
}

/// Horizontal and vertical resize constraints.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Constraints {
    #[serde(default)]
    pub horizontal: Constraint,
    #[serde(default)]
    pub vertical: Constraint,
}

/// Letter case a text layer is shown in; its characters are kept as typed.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TextCase {
    Upper,
    Lower,
    Title,
}

/// A ruler guide: a vertical line at an X position, or a horizontal one at a Y position.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Guide {
    pub axis: GuideAxis,
    pub position: f64,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum GuideAxis {
    X,
    Y,
}

/// A named value layers can link to.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SharedStyle {
    pub name: String,
    pub value: StyleValue,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum StyleValue {
    Paint {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fill: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        gradient: Option<Gradient>,
    },
    Text {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_family: Option<String>,
        font_weight: u16,
        font_size: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        line_height: Option<f64>,
        #[serde(default)]
        letter_spacing: f64,
        #[serde(default)]
        paragraph_spacing: f64,
    },
    Stroke {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stroke: Option<String>,
        #[serde(default)]
        stroke_width: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stroke_weights: Option<[f64; 4]>,
        #[serde(default)]
        stroke_align: StrokeAlign,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stroke_join: Option<StrokeJoin>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stroke_cap: Option<StrokeCap>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        dash: Vec<f64>,
    },
    Effect {
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        shadows: Vec<Shadow>,
        #[serde(default, skip_serializing_if = "is_zero")]
        blur: f64,
        #[serde(default, skip_serializing_if = "is_zero")]
        background_blur: f64,
    },
}

/// One more fill painted over the layer's base fill: a color or a gradient.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Paint {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gradient: Option<Gradient>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub hidden: bool,
}

/// How an image fill is cropped: a zoom over covering the box, and which part shows (0 to 1 per axis).
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImageCrop {
    pub zoom: f64,
    pub x: f64,
    pub y: f64,
}

/// Handoff status of a frame or section in Dev Mode.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum DevStatus {
    Ready,
    Completed,
}

/// How a text layer's box follows its text: absent keeps a fixed box.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TextResize {
    /// Width and height fit the text.
    AutoWidth,
    /// The width is kept; the height fits the lines.
    AutoHeight,
}

/// A branch of a vector network: more segments from an existing anchor, optionally ending at another one.
/// Anchors are numbered through the path first, then through each branch's points in order.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Branch {
    pub from: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<usize>,
    #[serde(default)]
    pub points: Vec<PathPoint>,
    /// The curve handle leaving the shared anchor the branch starts at, as an offset from that anchor.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from_handle: Option<[f64; 2]>,
    /// The curve handle arriving at the shared anchor the branch ends at, as an offset from that anchor.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to_handle: Option<[f64; 2]>,
}

/// Every branch as an open path including the anchors it shares.
pub fn branch_paths(path: &[PathPoint], branches: &[Branch]) -> Vec<Vec<PathPoint>> {
    let anchors: Vec<&PathPoint> = path
        .iter()
        .chain(branches.iter().flat_map(|branch| &branch.points))
        .collect();
    // A shared anchor's own handles belong to the path it is part of; the branch brings its own.
    let shared = |index: usize, into: Option<[f64; 2]>, out: Option<[f64; 2]>| {
        anchors.get(index).map(|anchor| {
            let place = |[x, y]: [f64; 2]| [anchor.x + x, anchor.y + y];
            PathPoint {
                x: anchor.x,
                y: anchor.y,
                handle_in: into.map(place),
                handle_out: out.map(place),
            }
        })
    };
    branches
        .iter()
        .map(|branch| {
            shared(branch.from, None, branch.from_handle)
                .into_iter()
                .chain(branch.points.iter().cloned())
                .chain(branch.to.and_then(|to| shared(to, branch.to_handle, None)))
                .collect()
        })
        .collect()
}

/// Text that runs along the layer's own `path` instead of in lines.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TextPath {
    /// Where the text starts, from 0 to 1 along the path.
    #[serde(default)]
    pub start: f64,
    /// Runs the other way, on the other side of the path.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub flip: bool,
}

/// How a mask clips: absent clips by its outline; alpha uses its paint's opacity; luminance its brightness.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum MaskType {
    Alpha,
    Luminance,
}

/// Layout grid kind: columns, rows, or a square grid.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum GridPattern {
    Columns,
    Rows,
    Grid,
}

/// Where columns or rows sit in the frame.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum GridAlign {
    #[default]
    Stretch,
    Min,
    Center,
    Max,
}

/// A layout grid drawn over a frame in the editor (not exported).
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LayoutGrid {
    pub pattern: GridPattern,
    /// Number of columns or rows; unused by a square grid.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub count: Option<u16>,
    /// Cell size of a square grid, or the column/row width when not stretched.
    #[serde(default)]
    pub size: f64,
    #[serde(default)]
    pub gutter: f64,
    /// Margin (stretch) or offset from the aligned edge.
    #[serde(default)]
    pub offset: f64,
    #[serde(default)]
    pub align: GridAlign,
    pub color: String,
    #[serde(default = "yes", skip_serializing_if = "is_true")]
    pub visible: bool,
}

/// How a layer's paint combines with the layers below it.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum BlendMode {
    #[default]
    Normal,
    Darken,
    Multiply,
    ColorBurn,
    Lighten,
    Screen,
    ColorDodge,
    Overlay,
    SoftLight,
    HardLight,
    Difference,
    Exclusion,
    Hue,
    Saturation,
    Color,
    Luminosity,
}

fn is_center(value: &StrokeAlign) -> bool {
    *value == StrokeAlign::Center
}
fn is_normal(value: &BlendMode) -> bool {
    *value == BlendMode::Normal
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TextAlign {
    Left,
    Center,
    Right,
}

fn yes() -> bool {
    true
}
fn one() -> f64 {
    1.0
}
fn is_true(value: &bool) -> bool {
    *value
}
fn is_false(value: &bool) -> bool {
    !*value
}
fn is_one(value: &f64) -> bool {
    *value == 1.0
}
fn is_zero(value: &f64) -> bool {
    *value == 0.0
}

/// A 2D affine transform in canvas order: x' = a*x + c*y + e, y' = b*x + d*y + f.
pub type Matrix = [f64; 6];

pub fn multiply(left: &Matrix, right: &Matrix) -> Matrix {
    let [a, b, c, d, e, f] = *left;
    let [g, h, i, j, k, l] = *right;
    [
        a * g + c * h,
        b * g + d * h,
        a * i + c * j,
        b * i + d * j,
        a * k + c * l + e,
        b * k + d * l + f,
    ]
}

pub const IDENTITY: Matrix = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

fn is_fixed(value: &Sizing) -> bool {
    *value == Sizing::Fixed
}

impl Node {
    /// A layer with default properties.
    pub fn new(kind: Kind, name: String, x: f64, y: f64, width: f64, height: f64) -> Self {
        Node {
            kind,
            name,
            x,
            y,
            width,
            height,
            fill: None,
            text: None,
            asset_id: None,
            visible: true,
            locked: false,
            opacity: 1.0,
            rotation: 0.0,
            flip_x: false,
            flip_y: false,
            corner_radius: 0.0,
            corner_radii: None,
            corner_smoothing: 0.0,
            lock_aspect_ratio: false,
            clips_content: false,
            stroke: None,
            stroke_width: 0.0,
            stroke_weights: None,
            stroke_style: None,
            font_size: None,
            font_weight: None,
            text_align: None,
            point_count: None,
            inner_radius: None,
            end_arrow: false,
            path: Vec::new(),
            closed: false,
            gradient: None,
            shadows: Vec::new(),
            dash: Vec::new(),
            stroke_align: StrokeAlign::Center,
            stroke_join: None,
            stroke_cap: None,
            blend_mode: BlendMode::Normal,
            blur: 0.0,
            letter_spacing: 0.0,
            paragraph_spacing: 0.0,
            max_lines: None,
            min_width: None,
            max_width: None,
            min_height: None,
            max_height: None,
            font_family: None,
            line_height: None,
            layout: None,
            horizontal_sizing: Sizing::Fixed,
            vertical_sizing: Sizing::Fixed,
            layout_absolute: false,
            component_id: None,
            main_id: None,
            overrides: BTreeSet::new(),
            boolean_operation: None,
            contours: Vec::new(),
            branches: Vec::new(),
            fill_rule: None,
            is_mask: false,
            variant: BTreeMap::new(),
            component_properties: BTreeMap::new(),
            property_refs: BTreeMap::new(),
            property_values: BTreeMap::new(),
            bindings: BTreeMap::new(),
            variable_modes: BTreeMap::new(),
            reactions: Vec::new(),
            overflow: None,
            text_ranges: Vec::new(),
            constraints: None,
            text_case: None,
            text_resize: None,
            text_path: None,
            dev_status: None,
            annotations: Vec::new(),
            mask_type: None,
            background_blur: 0.0,
            effect_style: None,
            layout_grids: Vec::new(),
            extra_fills: Vec::new(),
            image_crop: None,
            fill_style: None,
            text_style: None,
            children: Vec::new(),
            extensions: BTreeMap::new(),
        }
    }

    /// The radii that are drawn, clockwise from the top left. Radii that do not fit along a side shrink together.
    pub fn drawn_radii(&self) -> [f64; 4] {
        let radii = self.corner_radii.unwrap_or([self.corner_radius; 4]);
        let [a, b, c, d] = radii;
        let fit = [
            (self.width, a + b),
            (self.height, b + c),
            (self.width, c + d),
            (self.height, d + a),
        ]
        .into_iter()
        .filter(|(_, sum)| *sum > 0.0)
        .map(|(side, sum)| side / sum)
        .fold(1.0, f64::min);
        radii.map(|radius| radius * fit)
    }

    pub fn is_container(&self) -> bool {
        matches!(
            self.kind,
            Kind::Frame
                | Kind::Group
                | Kind::Section
                | Kind::Component
                | Kind::Instance
                | Kind::Boolean
                | Kind::ComponentSet
        )
    }

    /// Frames, components, instances and variant sets: boxes with their own paint that can clip and lay out children.
    pub fn is_frame_like(&self) -> bool {
        matches!(
            self.kind,
            Kind::Frame | Kind::Component | Kind::Instance | Kind::ComponentSet
        )
    }

    /// Parent-space transform of this layer's local box (0, 0, width, height).
    pub fn local_matrix(&self) -> Matrix {
        let (cx, cy) = (self.width / 2.0, self.height / 2.0);
        let (sin, cos) = self.rotation.to_radians().sin_cos();
        let sx = if self.flip_x { -1.0 } else { 1.0 };
        let sy = if self.flip_y { -1.0 } else { 1.0 };
        // translate(x + cx, y + cy) * rotate * scale(sx, sy) * translate(-cx, -cy)
        let linear = [cos * sx, sin * sx, -sin * sy, cos * sy];
        [
            linear[0],
            linear[1],
            linear[2],
            linear[3],
            self.x + cx - (linear[0] * cx + linear[2] * cy),
            self.y + cy - (linear[1] * cx + linear[3] * cy),
        ]
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Node {
    pub kind: Kind,
    pub name: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_id: Option<String>,
    #[serde(default = "yes", skip_serializing_if = "is_true")]
    pub visible: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub locked: bool,
    #[serde(default = "one", skip_serializing_if = "is_one")]
    pub opacity: f64,
    /// Clockwise degrees about the center of the unrotated box.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub rotation: f64,
    #[serde(default, skip_serializing_if = "is_false")]
    pub flip_x: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub flip_y: bool,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub corner_radius: f64,
    /// Independent radii, clockwise from the top left corner. They replace `corner_radius`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub corner_radii: Option<[f64; 4]>,
    /// Figma corner smoothing, from 0 (round) to 1 (maximum smoothing).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub corner_smoothing: f64,
    /// The editor keeps the width to height ratio when one of them changes.
    #[serde(default, skip_serializing_if = "is_false")]
    pub lock_aspect_ratio: bool,
    /// A frame that clips its descendants to its own box.
    #[serde(default, skip_serializing_if = "is_false")]
    pub clips_content: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<String>,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub stroke_width: f64,
    /// Independent border widths in top, right, bottom, left order.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_weights: Option<[f64; 4]>,
    /// The shared stroke style this layer follows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_size: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_weight: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_align: Option<TextAlign>,
    /// Corner count of a polygon or star.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub point_count: Option<u8>,
    /// Inner radius of a star as a ratio of its outer radius.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inner_radius: Option<f64>,
    /// An arrowhead at the end of a line.
    #[serde(default, skip_serializing_if = "is_false")]
    pub end_arrow: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub path: Vec<PathPoint>,
    /// A closed vector path joins its last anchor to its first and can be filled.
    #[serde(default, skip_serializing_if = "is_false")]
    pub closed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gradient: Option<Gradient>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub shadows: Vec<Shadow>,
    /// Stroke dash pattern: alternating dash and gap lengths.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dash: Vec<f64>,
    #[serde(default, skip_serializing_if = "is_center")]
    pub stroke_align: StrokeAlign,
    /// Absent: round joins, as documents made before this option.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_join: Option<StrokeJoin>,
    /// Absent: round caps on solid strokes and flat caps on dashes and lines, as documents made before this option.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_cap: Option<StrokeCap>,
    #[serde(default, skip_serializing_if = "is_normal")]
    pub blend_mode: BlendMode,
    /// Layer blur radius.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub blur: f64,
    /// Extra space between characters, in pixels.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub letter_spacing: f64,
    /// Extra space after each paragraph (line break), in pixels.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub paragraph_spacing: f64,
    /// Truncate text after this many lines with an ellipsis.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_lines: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_height: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_height: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_family: Option<String>,
    /// Line height in pixels; absent means automatic (1.2 × font size).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_height: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<AutoLayout>,
    #[serde(default, skip_serializing_if = "is_fixed")]
    pub horizontal_sizing: Sizing,
    #[serde(default, skip_serializing_if = "is_fixed")]
    pub vertical_sizing: Sizing,
    /// A child of an auto layout container that keeps its own position.
    #[serde(default, skip_serializing_if = "is_false")]
    pub layout_absolute: bool,
    /// The main component of an instance.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub component_id: Option<String>,
    /// For a layer inside an instance: the main-component layer it reproduces.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub main_id: Option<String>,
    /// Properties of an instance layer set on the instance rather than taken from the main component.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub overrides: BTreeSet<String>,
    /// A boolean layer's operation.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub boolean_operation: Option<BooleanOperation>,
    /// More closed subpaths of a vector (a compound path), or the computed outline of a boolean layer.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub contours: Vec<Vec<PathPoint>>,
    /// Vector network branches off the path's anchors.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub branches: Vec<Branch>,
    /// Absent: non-zero winding.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill_rule: Option<FillRule>,
    /// A mask clips the siblings above it, up to the next mask, to its shape. It is not painted.
    #[serde(default, skip_serializing_if = "is_false")]
    pub is_mask: bool,
    /// A main component in a variant set: its value for each variant property.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub variant: BTreeMap<String, String>,
    /// A main component's properties, by name.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub component_properties: BTreeMap<String, ComponentProperty>,
    /// A layer inside a main component: which of its properties follow a component property
    /// ("visible", "text" or "componentId", to the property name).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub property_refs: BTreeMap<String, String>,
    /// An instance's component property values, by property name.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub property_values: BTreeMap<String, PropertyValue>,
    /// Properties that take their value from a variable (property name to variable ID).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub bindings: BTreeMap<String, String>,
    /// The mode this layer and its descendants use for each variable collection.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub variable_modes: BTreeMap<String, String>,
    /// Prototype interactions.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub reactions: Vec<Reaction>,
    /// Prototype scrolling of a frame's overflowing content.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overflow: Option<Overflow>,
    /// Styled character runs of a text layer.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub text_ranges: Vec<TextRange>,
    /// Resize constraints inside a frame without auto layout; absent means left and top.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub constraints: Option<Constraints>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_case: Option<TextCase>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_resize: Option<TextResize>,
    /// Present on text that runs along `path`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_path: Option<TextPath>,
    /// Ready for development or completed (frames, sections, components).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dev_status: Option<DevStatus>,
    /// Handoff notes for developers, shown in Dev Mode.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub annotations: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mask_type: Option<MaskType>,
    /// Blur of whatever lies behind the layer, inside its shape.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub background_blur: f64,
    /// The shared effect style this layer follows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effect_style: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub layout_grids: Vec<LayoutGrid>,
    /// Fills above the base fill, bottom to top.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extra_fills: Vec<Paint>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_crop: Option<ImageCrop>,
    /// The shared paint style this layer's fill follows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill_style: Option<String>,
    /// The shared text style this text follows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_style: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<String>,
    #[serde(
        default,
        deserialize_with = "unique_map",
        skip_serializing_if = "BTreeMap::is_empty"
    )]
    pub extensions: Extensions,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Asset {
    pub sha256: String,
    pub media_type: String,
    pub byte_length: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Application {
    pub start_route_id: String,
    pub routes: Vec<Route>,
    #[serde(
        default,
        deserialize_with = "unique_map",
        skip_serializing_if = "BTreeMap::is_empty"
    )]
    pub extensions: Extensions,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Route {
    pub id: String,
    pub path: String,
    pub page_id: String,
}

#[derive(Debug, Serialize)]
pub struct Scene<'a> {
    pub nodes: Vec<SceneNode<'a>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneNode<'a> {
    pub id: &'a str,
    pub page_id: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<&'a str>,
    pub kind: Kind,
    pub name: &'a str,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset_id: Option<&'a str>,
    pub visible: bool,
    pub locked: bool,
    pub opacity: f64,
    pub rotation: f64,
    pub flip_x: bool,
    pub flip_y: bool,
    pub corner_radius: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub corner_radii: Option<[f64; 4]>,
    pub corner_smoothing: f64,
    #[serde(skip_serializing_if = "is_false")]
    pub lock_aspect_ratio: bool,
    pub clips_content: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stroke: Option<&'a str>,
    pub stroke_width: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stroke_weights: Option<[f64; 4]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stroke_style: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_size: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_weight: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_align: Option<TextAlign>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub point_count: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inner_radius: Option<f64>,
    pub end_arrow: bool,
    #[serde(skip_serializing_if = "<[PathPoint]>::is_empty")]
    pub path: &'a [PathPoint],
    pub closed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gradient: Option<&'a Gradient>,
    #[serde(skip_serializing_if = "<[Shadow]>::is_empty")]
    pub shadows: &'a [Shadow],
    #[serde(skip_serializing_if = "<[f64]>::is_empty")]
    pub dash: &'a [f64],
    pub stroke_align: StrokeAlign,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stroke_join: Option<StrokeJoin>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stroke_cap: Option<StrokeCap>,
    pub blend_mode: BlendMode,
    pub blur: f64,
    pub letter_spacing: f64,
    pub paragraph_spacing: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_lines: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_width: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_width: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_height: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_height: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_family: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_height: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub layout: Option<&'a AutoLayout>,
    pub horizontal_sizing: Sizing,
    pub vertical_sizing: Sizing,
    pub layout_absolute: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub component_id: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub main_id: Option<&'a str>,
    #[serde(skip_serializing_if = "BTreeSet::is_empty")]
    pub overrides: &'a BTreeSet<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub boolean_operation: Option<BooleanOperation>,
    #[serde(skip_serializing_if = "<[Vec<PathPoint>]>::is_empty")]
    pub contours: &'a [Vec<PathPoint>],
    #[serde(skip_serializing_if = "<[Branch]>::is_empty")]
    pub branches: &'a [Branch],
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill_rule: Option<FillRule>,
    pub is_mask: bool,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub variant: &'a BTreeMap<String, String>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub component_properties: &'a BTreeMap<String, ComponentProperty>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub property_refs: &'a BTreeMap<String, String>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub property_values: &'a BTreeMap<String, PropertyValue>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub bindings: &'a BTreeMap<String, String>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub variable_modes: &'a BTreeMap<String, String>,
    #[serde(skip_serializing_if = "<[Reaction]>::is_empty")]
    pub reactions: &'a [Reaction],
    #[serde(skip_serializing_if = "Option::is_none")]
    pub overflow: Option<Overflow>,
    #[serde(skip_serializing_if = "<[TextRange]>::is_empty")]
    pub text_ranges: &'a [TextRange],
    #[serde(skip_serializing_if = "Option::is_none")]
    pub constraints: Option<Constraints>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_case: Option<TextCase>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_resize: Option<TextResize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_path: Option<TextPath>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dev_status: Option<DevStatus>,
    #[serde(skip_serializing_if = "<[String]>::is_empty")]
    pub annotations: &'a [String],
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mask_type: Option<MaskType>,
    #[serde(skip_serializing_if = "is_zero")]
    pub background_blur: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effect_style: Option<&'a str>,
    #[serde(skip_serializing_if = "<[LayoutGrid]>::is_empty")]
    pub layout_grids: &'a [LayoutGrid],
    #[serde(skip_serializing_if = "<[Paint]>::is_empty")]
    pub extra_fills: &'a [Paint],
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_crop: Option<ImageCrop>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill_style: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_style: Option<&'a str>,
    /// Masks that clip this layer, outermost first. A mask clips to its own shape.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub mask_ids: Vec<&'a str>,
    /// True for an operand of a boolean layer: it is edited, not painted, on its own.
    #[serde(skip_serializing_if = "is_false")]
    pub operand: bool,
    /// World transform of the local box, including every ancestor.
    pub matrix: Matrix,
    /// Effective opacity after ancestors; zero when this layer or an ancestor is hidden.
    pub alpha: f64,
    /// False when this layer or an ancestor is hidden or locked.
    pub interactive: bool,
    /// Nearest ancestor frame that clips this layer; follow its own `clipId` for outer clips.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clip_id: Option<&'a str>,
}

impl SceneNode<'_> {
    pub fn contains(&self, x: f64, y: f64) -> bool {
        self.interactive && !self.operand && self.shape_contains(x, y)
    }

    /// Whether a world point lies inside this layer's shape, ignoring visibility and locking.
    pub fn shape_contains(&self, x: f64, y: f64) -> bool {
        match self.kind {
            // A group is selected through its children, never through gaps between them.
            Kind::Group => false,
            // A slice is picked by its edge, so the layers it covers stay reachable.
            Kind::Slice => self.local(x, y).is_some_and(|(x, y)| {
                let edge = x.min(y).min(self.width - x).min(self.height - y);
                (-3.0..=3.0).contains(&edge)
            }),
            Kind::Ellipse => self
                .unit(x, y)
                .is_some_and(|(x, y)| ((x - 0.5) * 2.0).powi(2) + ((y - 0.5) * 2.0).powi(2) <= 1.0),
            // A line is hit within half its stroke width (at least 2 units) of its segment.
            Kind::Line => self.local(x, y).is_some_and(|(x, y)| {
                let reach = (self.stroke_width / 2.0).max(2.0);
                (-reach..=self.width + reach).contains(&x) && y.abs() <= reach
            }),
            Kind::Vector | Kind::Boolean => self.local(x, y).is_some_and(|point| {
                let polyline = flatten(self.path, self.closed);
                let reach = (self.stroke_width / 2.0).max(3.0);
                let filled =
                    self.fill.is_some() || self.gradient.is_some() || self.kind == Kind::Boolean;
                let contours: Vec<Vec<(f64, f64)>> = self
                    .contours
                    .iter()
                    .map(|contour| flatten(contour, true))
                    .collect();
                let branches: Vec<Vec<(f64, f64)>> = branch_paths(self.path, self.branches)
                    .iter()
                    .map(|branch| flatten(branch, false))
                    .collect();
                (filled
                    && ((self.closed && inside_polygon(&polyline, point))
                        || inside_compound(&contours, point, self.fill_rule)))
                    || polyline
                        .windows(2)
                        .chain(contours.iter().flat_map(|contour| contour.windows(2)))
                        .chain(branches.iter().flat_map(|branch| branch.windows(2)))
                        .any(|pair| segment_distance(point, pair[0], pair[1]) <= reach)
            }),
            _ => self.box_contains(x, y),
        }
    }

    /// Whether a world point lies inside this layer's transformed box, ignoring shape and state.
    pub fn box_contains(&self, x: f64, y: f64) -> bool {
        self.unit(x, y)
            .is_some_and(|(x, y)| (0.0..=1.0).contains(&x) && (0.0..=1.0).contains(&y))
    }

    /// A world point in this layer's box coordinates, scaled so the box spans 0..1.
    fn unit(&self, x: f64, y: f64) -> Option<(f64, f64)> {
        if self.height == 0.0 {
            return None;
        }
        self.local(x, y)
            .map(|(x, y)| (x / self.width, y / self.height))
    }

    /// A world point in this layer's unscaled local box coordinates.
    fn local(&self, x: f64, y: f64) -> Option<(f64, f64)> {
        let [a, b, c, d, e, f] = self.matrix;
        let determinant = a * d - b * c;
        if determinant.abs() < f64::EPSILON {
            return None;
        }
        let (px, py) = (x - e, y - f);
        let local_x = (d * px - c * py) / determinant;
        let local_y = (a * py - b * px) / determinant;
        Some((local_x, local_y))
    }
}

/// Points along a vector path, with each cubic segment split into 16 steps.
pub fn flatten(path: &[PathPoint], closed: bool) -> Vec<(f64, f64)> {
    let mut points = Vec::with_capacity(path.len() * 16 + 1);
    let Some(first) = path.first() else {
        return points;
    };
    points.push((first.x, first.y));
    let segments = path.len() - 1 + usize::from(closed && path.len() > 2);
    for index in 0..segments {
        let (from, to) = (&path[index], &path[(index + 1) % path.len()]);
        if from.handle_out.is_none() && to.handle_in.is_none() {
            points.push((to.x, to.y));
            continue;
        }
        let [c1x, c1y] = from.handle_out.unwrap_or([from.x, from.y]);
        let [c2x, c2y] = to.handle_in.unwrap_or([to.x, to.y]);
        for step in 1..=16 {
            let t = f64::from(step) / 16.0;
            let u = 1.0 - t;
            let (a, b, c, d) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
            points.push((
                a * from.x + b * c1x + c * c2x + d * to.x,
                a * from.y + b * c1y + c * c2y + d * to.y,
            ));
        }
    }
    points
}

fn segment_distance((px, py): (f64, f64), (ax, ay): (f64, f64), (bx, by): (f64, f64)) -> f64 {
    let (dx, dy) = (bx - ax, by - ay);
    let length = dx * dx + dy * dy;
    let t = if length == 0.0 {
        0.0
    } else {
        (((px - ax) * dx + (py - ay) * dy) / length).clamp(0.0, 1.0)
    };
    ((px - ax - t * dx).powi(2) + (py - ay - t * dy).powi(2)).sqrt()
}

fn inside_polygon(points: &[(f64, f64)], (px, py): (f64, f64)) -> bool {
    let mut inside = false;
    let mut previous = match points.last() {
        Some(point) => *point,
        None => return false,
    };
    for &(x, y) in points {
        if (y > py) != (previous.1 > py) && px < (previous.0 - x) * (py - y) / (previous.1 - y) + x
        {
            inside = !inside;
        }
        previous = (x, y);
    }
    inside
}

/// Whether a point is inside a compound path of closed contours.
fn inside_compound(
    contours: &[Vec<(f64, f64)>],
    (px, py): (f64, f64),
    rule: Option<FillRule>,
) -> bool {
    let mut winding = 0i32;
    for contour in contours {
        let Some(&last) = contour.last() else {
            continue;
        };
        let mut previous = last;
        for &(x, y) in contour {
            if (y > py) != (previous.1 > py)
                && px < (previous.0 - x) * (py - y) / (previous.1 - y) + x
            {
                winding += if y > previous.1 { 1 } else { -1 };
            }
            previous = (x, y);
        }
    }
    match rule {
        Some(FillRule::Evenodd) => winding % 2 != 0,
        _ => winding != 0,
    }
}

fn unique_map<'de, D, T>(deserializer: D) -> std::result::Result<BTreeMap<String, T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    struct UniqueKeys<T>(PhantomData<T>);

    impl<'de, T: Deserialize<'de>> de::Visitor<'de> for UniqueKeys<T> {
        type Value = BTreeMap<String, T>;

        fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
            formatter.write_str("a record with unique IDs")
        }

        fn visit_map<M: de::MapAccess<'de>>(
            self,
            mut map: M,
        ) -> std::result::Result<Self::Value, M::Error> {
            let mut values = BTreeMap::new();
            while let Some((key, value)) = map.next_entry()? {
                if values.insert(key, value).is_some() {
                    return Err(de::Error::custom(
                        "a visual document record contains a duplicate key",
                    ));
                }
            }
            Ok(values)
        }
    }

    deserializer.deserialize_map(UniqueKeys(PhantomData))
}
