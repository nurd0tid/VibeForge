use crate::model::{
    Application, Asset, AutoLayout, BlendMode, BooleanOperation, Branch, ComponentProperty,
    Constraint, Constraints, DevStatus, Document, FillRule, Flow, Gradient, Guide, ImageCrop, Kind,
    LayoutGrid, MaskType, Node, Overflow, Page, Paint, PathPoint, PropertyValue, Reaction, Route,
    Shadow, SharedStyle, Sizing, StrokeAlign, StrokeCap, StrokeJoin, TextAlign, TextCase, TextPath,
    TextRange, TextResize, Variables, MAX_REVISION,
};
use crate::scene::{scene, validate_id, MAX_NODES, MAX_PAGES};
use crate::{components, geometry, layout, styles, variables};
use crate::{CoreError, Result};
use serde::{Deserialize, Deserializer};
use std::collections::BTreeMap;

const MAX_OPERATIONS: usize = 256;

#[derive(Debug, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Operation {
    AddNode {
        id: String,
        page_id: String,
        parent_id: Option<String>,
        kind: Kind,
        name: String,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        fill: Option<String>,
        text: Option<String>,
        asset_id: Option<String>,
        index: Option<usize>,
    },
    UpdateNode {
        id: String,
        patch: Box<NodePatch>,
    },
    MoveNode {
        id: String,
        page_id: String,
        parent_id: Option<String>,
        index: Option<usize>,
    },
    RemoveNode {
        id: String,
    },
    /// Scale a layer with everything in it: sizes, strokes, text, corners, effects and spacing.
    ScaleNode {
        id: String,
        factor: f64,
    },
    /// Copy a layer subtree directly above the original. Descendant copies use
    /// `{newId}-{n}` IDs in paint order.
    DuplicateNode {
        id: String,
        new_id: String,
        offset_x: Option<f64>,
        offset_y: Option<f64>,
    },
    ReorderPage {
        id: String,
        index: usize,
    },
    /// Wrap sibling layers in a new group placed where the top-most of them was.
    /// Children keep their paint order and their position on the canvas.
    GroupNodes {
        id: String,
        ids: Vec<String>,
        name: String,
        /// Make a boolean layer with this operation instead of a group.
        #[serde(default)]
        operation: Option<BooleanOperation>,
    },
    /// Replace a group with its children, keeping their order and canvas position.
    UngroupNode {
        id: String,
    },
    AddPage {
        id: String,
        name: String,
        index: Option<usize>,
    },
    RenamePage {
        id: String,
        name: String,
    },
    /// Set or clear (null) the page's canvas background.
    SetPageBackground {
        id: String,
        background: Option<String>,
    },
    RemovePage {
        id: String,
    },
    SetAsset {
        id: String,
        asset: Asset,
    },
    RemoveAsset {
        id: String,
    },
    SetApplication {
        application: Option<ApplicationPatch>,
    },
    RenameDocument {
        name: String,
    },
    /// Turn a frame into a main component.
    CreateComponent {
        id: String,
    },
    /// Place an instance of a main component.
    AddInstance {
        id: String,
        component_id: String,
        page_id: String,
        parent_id: Option<String>,
        name: Option<String>,
        x: f64,
        y: f64,
        index: Option<usize>,
    },
    /// Clear the overrides of an instance layer and its descendants.
    ResetOverrides {
        id: String,
    },
    /// Turn an instance into an ordinary frame.
    DetachInstance {
        id: String,
    },
    /// Replace a shape, boolean or group with one editable vector of the same outline.
    Flatten {
        id: String,
    },
    /// Add a filled vector of the layer's stroke outline above it and remove the stroke.
    OutlineStroke {
        id: String,
        new_id: String,
    },
    /// Replace the variable collections and variables. Bindings to removed variables keep their values.
    SetVariables {
        variables: Variables,
    },
    /// Bind (or with null unbind) a layer property to a variable.
    BindVariable {
        id: String,
        property: String,
        variable_id: Option<String>,
    },
    /// Choose (or with null clear) the mode a page or layer uses for a variable collection.
    SetVariableMode {
        page_id: Option<String>,
        id: Option<String>,
        collection_id: String,
        mode_id: Option<String>,
    },
    /// Combine sibling main components into a variant set.
    CombineAsVariants {
        id: String,
        ids: Vec<String>,
        name: String,
    },
    /// Switch an instance to the variant with a different value for one variant property.
    SetVariant {
        id: String,
        property: String,
        value: String,
    },
    /// Replace a page's prototype flows.
    SetFlows {
        page_id: String,
        flows: Vec<Flow>,
    },
    /// Replace a page's ruler guides.
    SetGuides {
        page_id: String,
        guides: Vec<Guide>,
    },
    /// Create or change a shared style; null removes it and leaves linked layers their values.
    SetStyle {
        id: String,
        style: Option<SharedStyle>,
    },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NodePatch {
    name: Option<String>,
    x: Option<f64>,
    y: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
    #[serde(default, deserialize_with = "text_override")]
    fill: Option<Option<String>>,
    #[serde(default, deserialize_with = "text_override")]
    text: Option<Option<String>>,
    #[serde(default, deserialize_with = "text_override")]
    asset_id: Option<Option<String>>,
    visible: Option<bool>,
    locked: Option<bool>,
    opacity: Option<f64>,
    rotation: Option<f64>,
    flip_x: Option<bool>,
    flip_y: Option<bool>,
    corner_radius: Option<f64>,
    #[serde(default, deserialize_with = "text_override")]
    corner_radii: Option<Option<[f64; 4]>>,
    corner_smoothing: Option<f64>,
    lock_aspect_ratio: Option<bool>,
    clips_content: Option<bool>,
    #[serde(default, deserialize_with = "text_override")]
    stroke: Option<Option<String>>,
    stroke_width: Option<f64>,
    #[serde(default, deserialize_with = "text_override")]
    stroke_weights: Option<Option<[f64; 4]>>,
    #[serde(default, deserialize_with = "text_override")]
    stroke_style: Option<Option<String>>,
    #[serde(default, deserialize_with = "text_override")]
    font_size: Option<Option<f64>>,
    #[serde(default, deserialize_with = "text_override")]
    font_weight: Option<Option<u16>>,
    #[serde(default, deserialize_with = "text_override")]
    text_align: Option<Option<TextAlign>>,
    #[serde(default, deserialize_with = "text_override")]
    point_count: Option<Option<u8>>,
    #[serde(default, deserialize_with = "text_override")]
    inner_radius: Option<Option<f64>>,
    end_arrow: Option<bool>,
    path: Option<Vec<PathPoint>>,
    closed: Option<bool>,
    #[serde(default, deserialize_with = "text_override")]
    gradient: Option<Option<Gradient>>,
    shadows: Option<Vec<Shadow>>,
    dash: Option<Vec<f64>>,
    stroke_align: Option<StrokeAlign>,
    #[serde(default, deserialize_with = "text_override")]
    stroke_join: Option<Option<StrokeJoin>>,
    #[serde(default, deserialize_with = "text_override")]
    stroke_cap: Option<Option<StrokeCap>>,
    blend_mode: Option<BlendMode>,
    blur: Option<f64>,
    letter_spacing: Option<f64>,
    paragraph_spacing: Option<f64>,
    #[serde(default, deserialize_with = "text_override")]
    max_lines: Option<Option<u16>>,
    #[serde(default, deserialize_with = "text_override")]
    min_width: Option<Option<f64>>,
    #[serde(default, deserialize_with = "text_override")]
    max_width: Option<Option<f64>>,
    #[serde(default, deserialize_with = "text_override")]
    min_height: Option<Option<f64>>,
    #[serde(default, deserialize_with = "text_override")]
    max_height: Option<Option<f64>>,
    #[serde(default, deserialize_with = "text_override")]
    font_family: Option<Option<String>>,
    #[serde(default, deserialize_with = "text_override")]
    line_height: Option<Option<f64>>,
    #[serde(default, deserialize_with = "text_override")]
    layout: Option<Option<AutoLayout>>,
    horizontal_sizing: Option<Sizing>,
    vertical_sizing: Option<Sizing>,
    layout_absolute: Option<bool>,
    boolean_operation: Option<BooleanOperation>,
    contours: Option<Vec<Vec<PathPoint>>>,
    branches: Option<Vec<Branch>>,
    #[serde(default, deserialize_with = "text_override")]
    fill_rule: Option<Option<FillRule>>,
    is_mask: Option<bool>,
    variant: Option<BTreeMap<String, String>>,
    component_properties: Option<BTreeMap<String, ComponentProperty>>,
    property_refs: Option<BTreeMap<String, String>>,
    property_values: Option<BTreeMap<String, PropertyValue>>,
    reactions: Option<Vec<Reaction>>,
    #[serde(default, deserialize_with = "text_override")]
    overflow: Option<Option<Overflow>>,
    text_ranges: Option<Vec<TextRange>>,
    #[serde(default, deserialize_with = "text_override")]
    constraints: Option<Option<Constraints>>,
    #[serde(default, deserialize_with = "text_override")]
    text_case: Option<Option<TextCase>>,
    #[serde(default, deserialize_with = "text_override")]
    text_resize: Option<Option<TextResize>>,
    #[serde(default, deserialize_with = "text_override")]
    text_path: Option<Option<TextPath>>,
    #[serde(default, deserialize_with = "text_override")]
    dev_status: Option<Option<DevStatus>>,
    annotations: Option<Vec<String>>,
    #[serde(default, deserialize_with = "text_override")]
    mask_type: Option<Option<MaskType>>,
    background_blur: Option<f64>,
    #[serde(default, deserialize_with = "text_override")]
    effect_style: Option<Option<String>>,
    layout_grids: Option<Vec<LayoutGrid>>,
    extra_fills: Option<Vec<Paint>>,
    #[serde(default, deserialize_with = "text_override")]
    image_crop: Option<Option<ImageCrop>>,
    #[serde(default, deserialize_with = "text_override")]
    fill_style: Option<Option<String>>,
    #[serde(default, deserialize_with = "text_override")]
    text_style: Option<Option<String>>,
}

impl NodePatch {
    /// Whether the patch sets a property a text style holds.
    fn sets_text_style(&self) -> bool {
        self.font_family.is_some()
            || self.font_weight.is_some()
            || self.font_size.is_some()
            || self.line_height.is_some()
            || self.letter_spacing.is_some()
            || self.paragraph_spacing.is_some()
    }

    /// The properties this patch sets, named as instance overrides.
    fn names(&self) -> Vec<&'static str> {
        let mut names = Vec::new();
        macro_rules! named {
            ($($name:literal => $field:ident),* $(,)?) => {
                $(if self.$field.is_some() { names.push($name); })*
            };
        }
        named!(
            "name" => name, "x" => x, "y" => y, "width" => width, "height" => height, "fill" => fill,
            "text" => text, "assetId" => asset_id, "visible" => visible, "opacity" => opacity,
            "rotation" => rotation, "flipX" => flip_x, "flipY" => flip_y, "cornerRadius" => corner_radius, "cornerRadii" => corner_radii, "cornerSmoothing" => corner_smoothing, "lockAspectRatio" => lock_aspect_ratio,
            "clipsContent" => clips_content, "stroke" => stroke, "strokeWidth" => stroke_width, "strokeWeights" => stroke_weights, "strokeStyle" => stroke_style,
            "fontSize" => font_size, "fontWeight" => font_weight, "textAlign" => text_align,
            "fontFamily" => font_family, "lineHeight" => line_height, "pointCount" => point_count,
            "innerRadius" => inner_radius, "endArrow" => end_arrow, "path" => path, "closed" => closed,
            "gradient" => gradient, "shadows" => shadows, "dash" => dash, "strokeAlign" => stroke_align, "strokeJoin" => stroke_join, "strokeCap" => stroke_cap, "blendMode" => blend_mode, "blur" => blur, "letterSpacing" => letter_spacing, "paragraphSpacing" => paragraph_spacing, "maxLines" => max_lines, "minWidth" => min_width, "maxWidth" => max_width, "minHeight" => min_height, "maxHeight" => max_height, "layout" => layout,
            "horizontalSizing" => horizontal_sizing, "verticalSizing" => vertical_sizing,
            "layoutAbsolute" => layout_absolute, "booleanOperation" => boolean_operation,
            "contours" => contours, "branches" => branches, "fillRule" => fill_rule, "isMask" => is_mask,
            "propertyValues" => property_values, "reactions" => reactions, "overflow" => overflow,
            "textRanges" => text_ranges, "constraints" => constraints, "textCase" => text_case, "textResize" => text_resize, "textPath" => text_path, "devStatus" => dev_status, "annotations" => annotations,
            "maskType" => mask_type, "backgroundBlur" => background_blur, "effectStyle" => effect_style, "layoutGrids" => layout_grids, "extraFills" => extra_fills, "imageCrop" => image_crop,
            "fillStyle" => fill_style, "textStyle" => text_style,
        );
        // A direct paint or text value breaks the link to the shared style that set it.
        if self.fill.is_some() || self.gradient.is_some() {
            names.push("fillStyle");
        }
        if self.sets_text_style() {
            names.push("textStyle");
        }
        // A linked style sets these, so on an instance they no longer follow the main component.
        if self.fill_style.is_some() {
            names.extend(["fill", "gradient"]);
        }
        if self.stroke_style.is_some() {
            names.extend(["stroke", "strokeWidth", "strokeWeights", "strokeAlign", "strokeJoin", "strokeCap", "dash"]);
        }
        if self.text_style.is_some() {
            names.extend([
                "fontFamily",
                "fontWeight",
                "fontSize",
                "lineHeight",
                "letterSpacing",
                "paragraphSpacing",
            ]);
        }
        if self.effect_style.is_some() {
            names.extend(["shadows", "blur", "backgroundBlur"]);
        }
        // A resized vector also changes its path.
        if (self.width.is_some() || self.height.is_some()) && !names.contains(&"path") {
            names.push("path");
            names.push("contours");
            names.push("branches");
        }
        names
    }
}

/// Binding names a patch replaces with a literal value.
const DIRECT: &[&str] = &[
    "fill",
    "stroke",
    "width",
    "height",
    "opacity",
    "cornerRadius",
    "strokeWidth",
    "fontSize",
    "lineHeight",
    "letterSpacing",
    "paragraphSpacing",
    "text",
    "fontFamily",
    "visible",
];

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApplicationPatch {
    start_route_id: String,
    routes: Vec<Route>,
}

/// Distinguish an absent patch field from an explicit `null` that clears it.
fn text_override<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    deserializer: D,
) -> std::result::Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(deserializer).map(Some)
}

pub fn apply(
    mut document: Document,
    expected_revision: u64,
    ops: Vec<Operation>,
) -> Result<Document> {
    check_revision(&document, expected_revision)?;
    if ops.is_empty() || ops.len() > MAX_OPERATIONS {
        return Err(CoreError::invalid(
            "A transaction must contain 1–256 operations.",
        ));
    }
    scene(&document)?;
    for op in ops {
        apply_op(&mut document, op)?;
    }
    settle(&mut document)?;
    document.revision += 1;
    Ok(document)
}

/// Bring derived values up to date after edits: variables, boolean results, group bounds, auto layout and instances.
pub fn settle(document: &mut Document) -> Result<()> {
    styles::validate(&document.styles)?;
    styles::resolve(document);
    variables::prune(document);
    prune_prototype(document);
    variables::resolve(document);
    normalize_groups(document);
    // Lay out main components, copy them into their instances, then lay out the instances.
    layout::relayout(document);
    components::sync(document)?;
    variables::resolve(document);
    normalize_groups(document);
    layout::relayout(document);
    Ok(())
}

pub fn restore(
    document: &Document,
    expected_revision: u64,
    mut snapshot: Document,
) -> Result<Document> {
    check_revision(document, expected_revision)?;
    scene(document)?;
    if snapshot.revision > expected_revision {
        return Err(CoreError::invalid(
            "A restore snapshot cannot come from a future revision.",
        ));
    }
    snapshot.revision = document.revision + 1;
    Ok(snapshot)
}

fn check_revision(document: &Document, expected_revision: u64) -> Result<()> {
    if document.revision != expected_revision {
        return Err(CoreError::new(
            "revisionConflict",
            "The design changed. Reload the latest revision before editing.",
        ));
    }
    if document.revision >= MAX_REVISION {
        return Err(CoreError::invalid(
            "The document has reached its maximum revision.",
        ));
    }
    Ok(())
}

fn apply_op(document: &mut Document, op: Operation) -> Result<()> {
    match op {
        Operation::AddNode {
            id,
            page_id,
            parent_id,
            kind,
            name,
            x,
            y,
            width,
            height,
            fill,
            text,
            asset_id,
            index,
        } => {
            validate_id(&id)?;
            if document.nodes.contains_key(&id) {
                return Err(CoreError::invalid(
                    "A visual layer with that ID already exists.",
                ));
            }
            if document.nodes.len() >= MAX_NODES {
                return Err(CoreError::invalid(
                    "The document has reached its visual layer limit.",
                ));
            }
            if matches!(kind, Kind::Component | Kind::Instance) {
                return Err(CoreError::invalid(
                    "Create components from frames and place instances with their own operations.",
                ));
            }
            if let Some(parent) = &parent_id {
                components::check_structure_target(document, parent)?;
            }
            let target = destination(document, &page_id, parent_id.as_deref())?;
            insert(target, index, id.clone())?;
            let mut node = Node::new(kind, name, x, y, width, height);
            node.fill = fill;
            node.text = text;
            node.asset_id = asset_id;
            // Reference defaults: a triangle and a five-point star.
            node.point_count = match kind {
                Kind::Polygon => Some(3),
                Kind::Star => Some(5),
                _ => None,
            };
            node.inner_radius = (kind == Kind::Star).then_some(0.382);
            document.nodes.insert(id, node);
        }
        Operation::UpdateNode { id, patch } => {
            let patch = *patch;
            let names = patch.names();
            let (text_changed, layout_changed) = (patch.text.is_some(), patch.layout.is_some());
            let named = patch.name.is_some();
            let (paint_set, text_set) = (
                patch.fill.is_some() || patch.gradient.is_some(),
                patch.sets_text_style(),
            );
            let effect_set = patch.shadows.is_some() || patch.blur.is_some() || patch.background_blur.is_some();
            let links = patch.fill_style.is_some() || patch.text_style.is_some() || patch.stroke_style.is_some() || patch.effect_style.is_some();
            let mut pending_reactions: Option<String> = None;
            let node = node(document, &id)?;
            components::record_overrides(node, &names);
            // A literal value replaces a variable binding of the same property.
            let unbound: Vec<&str> = names
                .iter()
                .copied()
                .filter(|name| DIRECT.contains(name) && node.bindings.contains_key(*name))
                .collect();
            if !unbound.is_empty() {
                for name in &unbound {
                    node.bindings.remove(*name);
                }
                components::record_overrides(node, &["bindings"]);
            }
            if let Some(value) = patch.name {
                node.name = value;
            }
            if let Some(value) = patch.x {
                node.x = value;
            }
            if let Some(value) = patch.y {
                node.y = value;
            }
            // Resizing a vector scales its anchors and handles with its box, unless the patch sets a new path.
            if !node.path.is_empty() && patch.path.is_none() {
                let sx = patch.width.map_or(1.0, |width| {
                    if node.width > 0.0 {
                        width / node.width
                    } else {
                        1.0
                    }
                });
                let sy = patch.height.map_or(1.0, |height| {
                    if node.height > 0.0 {
                        height / node.height
                    } else {
                        1.0
                    }
                });
                scale_paths(node, sx, sy);
            }
            let before = (node.width, node.height);
            if let Some(value) = patch.width {
                node.width = value;
            }
            if let Some(value) = patch.height {
                node.height = value;
            }
            let resized = before != (node.width, node.height) && node.is_frame_like();
            if let Some(value) = patch.fill {
                node.fill = value;
            }
            if let Some(value) = patch.text {
                node.text = value;
            }
            if let Some(value) = patch.asset_id {
                node.asset_id = value;
            }
            if let Some(value) = patch.visible {
                node.visible = value;
            }
            if let Some(value) = patch.locked {
                node.locked = value;
            }
            if let Some(value) = patch.opacity {
                node.opacity = value;
            }
            if let Some(value) = patch.rotation {
                node.rotation = value;
            }
            if let Some(value) = patch.flip_x {
                node.flip_x = value;
            }
            if let Some(value) = patch.flip_y {
                node.flip_y = value;
            }
            if let Some(value) = patch.corner_radius {
                node.corner_radius = value;
                // One radius for all corners replaces independent ones.
                if patch.corner_radii.is_none() && node.corner_radii.take().is_some() {
                    components::record_overrides(node, &["cornerRadii"]);
                }
            }
            if let Some(value) = patch.corner_radii {
                node.corner_radii = value;
            }
            if let Some(value) = patch.corner_smoothing {
                node.corner_smoothing = value;
            }
            if let Some(value) = patch.lock_aspect_ratio {
                node.lock_aspect_ratio = value;
            }
            if let Some(value) = patch.clips_content {
                node.clips_content = value;
            }
            if let Some(value) = patch.stroke {
                node.stroke = value;
            }
            if let Some(value) = patch.stroke_width {
                node.stroke_width = value;
            }
            if let Some(value) = patch.stroke_weights {
                node.stroke_weights = value;
            }
            if let Some(value) = patch.font_size {
                node.font_size = value;
            }
            if let Some(value) = patch.font_weight {
                node.font_weight = value;
            }
            if let Some(value) = patch.text_align {
                node.text_align = value;
            }
            if let Some(value) = patch.point_count {
                node.point_count = value;
            }
            if let Some(value) = patch.inner_radius {
                node.inner_radius = value;
            }
            if let Some(value) = patch.end_arrow {
                node.end_arrow = value;
            }
            if let Some(value) = patch.path {
                node.path = value;
            }
            if let Some(value) = patch.closed {
                node.closed = value;
            }
            if let Some(value) = patch.gradient {
                node.gradient = value;
            }
            if let Some(value) = patch.shadows {
                node.shadows = value;
            }
            if let Some(value) = patch.dash {
                node.dash = value;
            }
            if let Some(value) = patch.stroke_align {
                node.stroke_align = value;
            }
            if let Some(value) = patch.stroke_join {
                node.stroke_join = value;
            }
            if let Some(value) = patch.stroke_cap {
                node.stroke_cap = value;
            }
            if let Some(value) = patch.blend_mode {
                node.blend_mode = value;
            }
            if let Some(value) = patch.blur {
                node.blur = value;
            }
            if let Some(value) = patch.letter_spacing {
                node.letter_spacing = value;
            }
            if let Some(value) = patch.paragraph_spacing {
                node.paragraph_spacing = value;
            }
            if let Some(value) = patch.max_lines {
                node.max_lines = value;
            }
            if let Some(value) = patch.min_width {
                node.min_width = value;
            }
            if let Some(value) = patch.max_width {
                node.max_width = value;
            }
            if let Some(value) = patch.min_height {
                node.min_height = value;
            }
            if let Some(value) = patch.max_height {
                node.max_height = value;
            }
            if let Some(value) = patch.font_family {
                node.font_family = value;
            }
            if let Some(value) = patch.line_height {
                node.line_height = value;
            }
            let removed_layout = matches!(patch.layout, Some(None)) && node.layout.is_some();
            if let Some(value) = patch.layout {
                node.layout = value;
            }
            if let Some(value) = patch.horizontal_sizing {
                node.horizontal_sizing = value;
            }
            if let Some(value) = patch.vertical_sizing {
                node.vertical_sizing = value;
            }
            if let Some(value) = patch.layout_absolute {
                node.layout_absolute = value;
            }
            if let Some(value) = patch.boolean_operation {
                if node.kind != Kind::Boolean {
                    return Err(CoreError::invalid("Only a boolean layer has an operation."));
                }
                node.boolean_operation = Some(value);
            }
            if let Some(value) = patch.contours {
                node.contours = value;
            }
            if let Some(value) = patch.branches {
                node.branches = value;
            }
            if let Some(value) = patch.fill_rule {
                node.fill_rule = value;
            }
            if let Some(value) = patch.is_mask {
                node.is_mask = value;
                if !value {
                    node.mask_type = None;
                }
            }
            if let Some(value) = patch.constraints {
                node.constraints = value;
            }
            if let Some(value) = patch.text_case {
                node.text_case = value;
            }
            if let Some(value) = patch.text_resize {
                node.text_resize = value;
            }
            if let Some(value) = patch.text_path {
                node.text_path = value;
                // Text taken off its path is ordinary text again.
                if value.is_none() && node.kind == Kind::Text {
                    node.path.clear();
                    node.closed = false;
                }
            }
            if let Some(value) = patch.dev_status {
                node.dev_status = value;
            }
            if let Some(value) = patch.annotations.clone() {
                node.annotations = value;
            }
            if let Some(value) = patch.mask_type {
                node.mask_type = value;
            }
            if let Some(value) = patch.background_blur {
                node.background_blur = value;
            }
            if let Some(value) = patch.layout_grids {
                node.layout_grids = value;
            }
            if let Some(value) = patch.extra_fills {
                node.extra_fills = value;
            }
            if let Some(value) = patch.image_crop {
                node.image_crop = value;
            }
            if node.asset_id.is_none() {
                node.image_crop = None;
            }
            match patch.fill_style {
                Some(value) => node.fill_style = value,
                None if paint_set => node.fill_style = None,
                None => {}
            }
            match patch.stroke_style {
                Some(value) => node.stroke_style = value,
                None if paint_set => node.stroke_style = None,
                None => {}
            }
            match patch.text_style {
                Some(value) => node.text_style = value,
                None if text_set => node.text_style = None,
                None => {}
            }
            match patch.effect_style {
                Some(value) => node.effect_style = value,
                None if effect_set => node.effect_style = None,
                None => {}
            }
            if let Some(value) = patch.variant {
                // A variant is named after its property values, as in the reference editor.
                if !named && !value.is_empty() {
                    node.name = components::variant_name(&value);
                }
                node.variant = value;
            }
            if let Some(value) = patch.component_properties {
                node.component_properties = value;
            }
            if let Some(value) = patch.property_refs {
                node.property_refs = value;
            }
            if let Some(value) = patch.property_values {
                node.property_values = value;
            }
            if let Some(value) = patch.reactions {
                node.reactions = value;
                pending_reactions = Some(id.clone());
            }
            if let Some(value) = patch.overflow {
                node.overflow = value;
            }
            if let Some(value) = patch.text_ranges {
                node.text_ranges = value;
            } else if text_changed {
                let length = node.text.as_deref().map_or(0, |text| text.chars().count());
                node.text_ranges.retain_mut(|range| {
                    range.end = range.end.min(length);
                    range.start < range.end
                });
            }
            if let Some(owner) = pending_reactions {
                // New connections must lead to layers that exist now; removals later prune them instead.
                let missing = document.nodes[&owner].reactions.iter().any(|reaction| {
                    reaction.actions.is_empty()
                        || reaction
                            .actions
                            .iter()
                            .any(|action| dangling(document, action))
                });
                if missing {
                    return Err(CoreError::invalid(
                        "A prototype connection leads to a layer that does not exist.",
                    ));
                }
            }
            if links {
                styles::check_link(document, &document.nodes[&id])?;
            }
            if resized {
                apply_constraints(document, &id, before.0, before.1);
            }
            let node = self::node(document, &id)?;
            if layout_changed {
                let layout = node.layout.clone();
                node.bindings.retain(|name, _| {
                    !(name == "gap" || name.starts_with("padding")) || layout.is_some()
                });
            }
            // Removing auto layout keeps the current sizes: hugging and filling become fixed.
            if removed_layout {
                for sizing in [&mut node.horizontal_sizing, &mut node.vertical_sizing] {
                    if *sizing == Sizing::Hug {
                        *sizing = Sizing::Fixed;
                    }
                }
                let children = node.children.clone();
                release_layout_children(document, &children);
            }
        }
        Operation::DuplicateNode {
            id,
            new_id,
            offset_x,
            offset_y,
        } => {
            validate_id(&new_id)?;
            if components::inside_instance(document, &id) {
                return Err(CoreError::invalid(
                    "An instance's layers follow its main component. Edit the main component or detach the instance.",
                ));
            }
            let container = container_of(document, &id)?;
            let mut copies: Vec<(String, Node)> = Vec::new();
            let mut pending = vec![(id.clone(), new_id.clone())];
            let mut counter = 0usize;
            while let Some((source, target)) = pending.pop() {
                validate_id(&target)?;
                if document.nodes.contains_key(&target) {
                    return Err(CoreError::invalid("A duplicated layer ID already exists."));
                }
                let mut copy = document.nodes[&source].clone();
                let mut children = Vec::with_capacity(copy.children.len());
                for child in &copy.children {
                    counter += 1;
                    let child_id = format!("{new_id}-{counter}");
                    pending.push((child.clone(), child_id.clone()));
                    children.push(child_id);
                }
                copy.children = children;
                copies.push((target, copy));
            }
            if document.nodes.len() + copies.len() > MAX_NODES {
                return Err(CoreError::invalid(
                    "The document has reached its visual layer limit.",
                ));
            }
            if let Some(root) = copies.first_mut() {
                root.1.x += offset_x.unwrap_or(0.0);
                root.1.y += offset_y.unwrap_or(0.0);
                root.1.name = format!("{} copy", root.1.name);
            }
            // A duplicated variant gets an unused value for its last variant property.
            if let (Some(root), Container::Node(set)) = (copies.first_mut(), &container) {
                if let Some(last) = root.1.variant.keys().last().cloned() {
                    let taken: Vec<BTreeMap<String, String>> = document.nodes[set]
                        .children
                        .iter()
                        .map(|child| document.nodes[child].variant.clone())
                        .collect();
                    let mut number = taken.len() + 1;
                    loop {
                        let mut candidate = root.1.variant.clone();
                        candidate.insert(last.clone(), format!("Variant {number}"));
                        if !taken.contains(&candidate) {
                            root.1.name = components::variant_name(&candidate);
                            root.1.variant = candidate;
                            break;
                        }
                        number += 1;
                    }
                }
            }
            let siblings = match container {
                Container::Page(index) => &mut document.pages[index].children,
                Container::Node(parent) => &mut node(document, &parent)?.children,
            };
            let position = siblings
                .iter()
                .position(|child| child == &id)
                .unwrap_or(siblings.len());
            siblings.insert(position + 1, new_id);
            document.nodes.extend(copies);
        }
        Operation::ReorderPage { id, index } => {
            let from = document
                .pages
                .iter()
                .position(|page| page.id == id)
                .ok_or_else(|| CoreError::invalid("The requested page does not exist."))?;
            if index >= document.pages.len() {
                return Err(CoreError::invalid(
                    "The page position is outside the page list.",
                ));
            }
            let page = document.pages.remove(from);
            document.pages.insert(index, page);
        }
        Operation::MoveNode {
            id,
            page_id,
            parent_id,
            index,
        } => {
            let source = document
                .nodes
                .get(&id)
                .ok_or_else(|| CoreError::invalid("The requested visual layer does not exist."))?;
            if parent_id
                .as_deref()
                .is_some_and(|parent| parent == id || contains(document, &source.children, parent))
            {
                return Err(CoreError::invalid(
                    "A frame cannot be moved inside itself or its descendants.",
                ));
            }
            if components::inside_instance(document, &id) {
                return Err(CoreError::invalid(
                    "An instance's layers follow its main component. Edit the main component or detach the instance.",
                ));
            }
            if let Some(parent) = &parent_id {
                components::check_structure_target(document, parent)?;
            }
            // Check the destination while the original tree is intact.
            destination(document, &page_id, parent_id.as_deref())?;
            detach(document, &id)?;
            let target = destination(document, &page_id, parent_id.as_deref())?;
            insert(target, index, id.clone())?;
            // A layer leaving auto layout keeps its size and position.
            let into_layout = parent_id
                .as_deref()
                .and_then(|parent| document.nodes.get(parent))
                .is_some_and(|parent| parent.layout.is_some());
            if !into_layout {
                release_layout_children(document, &[id]);
            }
        }
        Operation::GroupNodes {
            id,
            ids,
            name,
            operation,
        } => {
            validate_id(&id)?;
            if document.nodes.contains_key(&id) {
                return Err(CoreError::invalid(
                    "A visual layer with that ID already exists.",
                ));
            }
            if ids.is_empty() || ids.len() > MAX_OPERATIONS {
                return Err(CoreError::invalid("Select 1–256 layers to group."));
            }
            if ids
                .iter()
                .any(|child| components::inside_instance(document, child))
            {
                return Err(CoreError::invalid(
                    "An instance's layers follow its main component. Edit the main component or detach the instance.",
                ));
            }
            let container = container_of(document, &ids[0])?;
            for (index, child) in ids.iter().enumerate() {
                if ids[..index].contains(child) || container_of(document, child)? != container {
                    return Err(CoreError::invalid(
                        "Grouped layers must be distinct siblings in the same container.",
                    ));
                }
            }
            let siblings = match &container {
                Container::Page(index) => &mut document.pages[*index].children,
                Container::Node(parent) => &mut node(document, parent)?.children,
            };
            let mut ordered = Vec::with_capacity(ids.len());
            let mut top = 0;
            for (index, child) in siblings.iter().enumerate() {
                if ids.contains(child) {
                    ordered.push(child.clone());
                    top = index;
                }
            }
            let position = top + 1 - ordered.len();
            siblings.retain(|child| !ids.contains(child));
            siblings.insert(position, id.clone());
            let mut group = Node::new(
                if operation.is_some() {
                    Kind::Boolean
                } else {
                    Kind::Group
                },
                name,
                0.0,
                0.0,
                1.0,
                1.0,
            );
            group.boolean_operation = operation;
            if operation.is_some() {
                // The result takes the bottom operand's paint, as in the reference editor.
                let bottom = &document.nodes[&ordered[0]];
                group.fill = bottom.fill.clone().or_else(|| Some("#d9d9d9".into()));
                group.gradient = bottom.gradient.clone();
                group.stroke = bottom.stroke.clone();
                group.stroke_width = bottom.stroke_width;
            }
            group.children = ordered;
            document.nodes.insert(id, group);
        }
        Operation::UngroupNode { id } => {
            if components::inside_instance(document, &id) {
                return Err(CoreError::invalid(
                    "An instance's layers follow its main component. Edit the main component or detach the instance.",
                ));
            }
            let group = document
                .nodes
                .get(&id)
                .ok_or_else(|| CoreError::invalid("The requested visual layer does not exist."))?;
            if !matches!(group.kind, Kind::Group | Kind::Boolean) {
                return Err(CoreError::invalid(
                    "Only a group or boolean layer can be ungrouped.",
                ));
            }
            let (dx, dy, children) = (group.x, group.y, group.children.clone());
            let container = container_of(document, &id)?;
            for child in &children {
                let child = node(document, child)?;
                child.x += dx;
                child.y += dy;
            }
            let siblings = match &container {
                Container::Page(index) => &mut document.pages[*index].children,
                Container::Node(parent) => &mut node(document, parent)?.children,
            };
            let position = siblings
                .iter()
                .position(|child| child == &id)
                .expect("container_of found the group");
            siblings.splice(position..=position, children);
            document.nodes.remove(&id);
        }
        Operation::RemoveNode { id } => {
            if components::inside_instance(document, &id) {
                return Err(CoreError::invalid(
                    "An instance's layers follow its main component. Edit the main component or detach the instance.",
                ));
            }
            if components::orphaned_by_removal(document, &components::subtree_ids(document, &id)) {
                return Err(CoreError::invalid(
                    "Instances use this main component. Detach or delete them first.",
                ));
            }
            detach(document, &id)?;
            remove_tree(document, vec![id]);
        }
        Operation::AddPage { id, name, index } => {
            validate_id(&id)?;
            if document.pages.iter().any(|page| page.id == id) || document.pages.len() >= MAX_PAGES
            {
                return Err(CoreError::invalid(
                    "The page ID already exists or the document has reached its page limit.",
                ));
            }
            let index = index.unwrap_or(document.pages.len());
            if index > document.pages.len() {
                return Err(CoreError::invalid(
                    "The page insertion position is outside the page list.",
                ));
            }
            document.pages.insert(
                index,
                Page {
                    id,
                    name,
                    background: None,
                    children: Vec::new(),
                    variable_modes: BTreeMap::new(),
                    flows: Vec::new(),
                    guides: Vec::new(),
                    extensions: BTreeMap::new(),
                },
            );
        }
        Operation::RenamePage { id, name } => {
            let page = document
                .pages
                .iter_mut()
                .find(|page| page.id == id)
                .ok_or_else(|| CoreError::invalid("The requested page does not exist."))?;
            page.name = name;
        }
        Operation::SetPageBackground { id, background } => {
            let page = document
                .pages
                .iter_mut()
                .find(|page| page.id == id)
                .ok_or_else(|| CoreError::invalid("The requested page does not exist."))?;
            page.background = background;
        }
        Operation::RemovePage { id } => {
            if document.pages.len() == 1 {
                return Err(CoreError::invalid("A design must have at least one page."));
            }
            let index = document
                .pages
                .iter()
                .position(|page| page.id == id)
                .ok_or_else(|| CoreError::invalid("The requested page does not exist."))?;
            let page = document.pages.remove(index);
            remove_tree(document, page.children);
        }
        Operation::RenameDocument { name } => document.name = name,
        Operation::SetGuides { page_id, guides } => {
            document
                .pages
                .iter_mut()
                .find(|page| page.id == page_id)
                .ok_or_else(|| CoreError::invalid("The requested page does not exist."))?
                .guides = guides;
        }
        Operation::SetStyle { id, style } => {
            match style {
                Some(style) => document.styles.insert(id, style),
                None => document.styles.remove(&id),
            };
        }
        Operation::CreateComponent { id } => components::create_component(document, &id)?,
        Operation::AddInstance {
            id,
            component_id,
            page_id,
            parent_id,
            name,
            x,
            y,
            index,
        } => {
            validate_id(&id)?;
            if document.nodes.contains_key(&id) {
                return Err(CoreError::invalid(
                    "A visual layer with that ID already exists.",
                ));
            }
            let node = components::instance_node(document, &component_id, name, x, y)?;
            if let Some(parent) = &parent_id {
                components::check_structure_target(document, parent)?;
            }
            let target = destination(document, &page_id, parent_id.as_deref())?;
            insert(target, index, id.clone())?;
            document.nodes.insert(id, node);
        }
        Operation::ResetOverrides { id } => components::reset_overrides(document, &id)?,
        Operation::DetachInstance { id } => components::detach(document, &id)?,
        Operation::ScaleNode { id, factor } => scale_node(document, &id, factor)?,
        Operation::Flatten { id } => flatten_node(document, &id)?,
        Operation::OutlineStroke { id, new_id } => outline_stroke(document, &id, new_id)?,
        Operation::SetVariables { variables: value } => {
            document.variables = value;
            variables::prune(document);
        }
        Operation::BindVariable {
            id,
            property,
            variable_id,
        } => {
            let kind = variables::bindable_kind(&property)
                .ok_or_else(|| CoreError::invalid("This property cannot use a variable."))?;
            let target = document
                .nodes
                .get(&id)
                .ok_or_else(|| CoreError::invalid("The requested visual layer does not exist."))?;
            if !variables::applies_to(target, &property) {
                return Err(CoreError::invalid(
                    "This layer has no such property to bind.",
                ));
            }
            if let Some(variable) = &variable_id {
                let found = document
                    .variables
                    .variables
                    .get(variable)
                    .ok_or_else(|| CoreError::invalid("The variable does not exist."))?;
                if found.kind != kind
                    || (!found.scopes.is_empty() && !found.scopes.contains(&property))
                {
                    return Err(CoreError::invalid(
                        "Choose a variable of this property's type and scope.",
                    ));
                }
            }
            let target = node(document, &id)?;
            components::record_overrides(target, &["bindings"]);
            match variable_id {
                Some(variable) => {
                    target.bindings.insert(property, variable);
                }
                None => {
                    target.bindings.remove(&property);
                }
            }
        }
        Operation::SetVariableMode {
            page_id,
            id,
            collection_id,
            mode_id,
        } => {
            if !document
                .variables
                .collections
                .get(&collection_id)
                .is_some_and(|collection| {
                    mode_id.as_ref().is_none_or(|mode| {
                        collection
                            .modes
                            .iter()
                            .any(|candidate| &candidate.id == mode)
                    })
                })
            {
                return Err(CoreError::invalid(
                    "Choose a mode of an existing variable collection.",
                ));
            }
            let modes = match (page_id, id) {
                (Some(page), None) => {
                    &mut document
                        .pages
                        .iter_mut()
                        .find(|candidate| candidate.id == page)
                        .ok_or_else(|| CoreError::invalid("The requested page does not exist."))?
                        .variable_modes
                }
                (None, Some(id)) => {
                    let target = node(document, &id)?;
                    components::record_overrides(target, &["variableModes"]);
                    &mut target.variable_modes
                }
                _ => {
                    return Err(CoreError::invalid(
                        "Set a variable mode on one page or one layer.",
                    ))
                }
            };
            match mode_id {
                Some(mode) => {
                    modes.insert(collection_id, mode);
                }
                None => {
                    modes.remove(&collection_id);
                }
            }
        }
        Operation::CombineAsVariants { id, ids, name } => {
            components::combine_as_variants(document, &id, &ids, name)?;
        }
        Operation::SetVariant {
            id,
            property,
            value,
        } => components::set_variant(document, &id, &property, &value)?,
        Operation::SetFlows { page_id, flows } => {
            let nodes = &document.nodes;
            let page = document
                .pages
                .iter_mut()
                .find(|candidate| candidate.id == page_id)
                .ok_or_else(|| CoreError::invalid("The requested page does not exist."))?;
            if flows.iter().any(|flow| {
                !page.children.contains(&flow.start_id)
                    || !nodes.get(&flow.start_id).is_some_and(Node::is_frame_like)
            }) {
                return Err(CoreError::invalid(
                    "A prototype flow starts at a top-level frame on its page.",
                ));
            }
            page.flows = flows;
        }
        Operation::SetAsset { id, asset } => {
            validate_id(&id)?;
            document.assets.insert(id, asset);
        }
        Operation::RemoveAsset { id } => {
            if document.assets.remove(&id).is_none() {
                return Err(CoreError::invalid("The requested asset does not exist."));
            }
        }
        Operation::SetApplication { application } => {
            let extensions = document
                .application
                .take()
                .map(|current| current.extensions)
                .unwrap_or_default();
            document.application = application.map(|patch| Application {
                start_route_id: patch.start_route_id,
                routes: patch.routes,
                extensions,
            });
        }
    }
    Ok(())
}

#[derive(PartialEq)]
enum Container {
    Page(usize),
    Node(String),
}

fn container_of(document: &Document, id: &str) -> Result<Container> {
    if let Some(index) = document
        .pages
        .iter()
        .position(|page| page.children.iter().any(|child| child == id))
    {
        return Ok(Container::Page(index));
    }
    document
        .nodes
        .iter()
        .find(|(_, node)| node.children.iter().any(|child| child == id))
        .map(|(parent, _)| Container::Node(parent.clone()))
        .ok_or_else(|| CoreError::invalid("The requested visual layer does not exist."))
}

/// Scale a vector's or boolean's anchors and handles with its box.
fn scale_paths(node: &mut Node, sx: f64, sy: f64) {
    if sx == 1.0 && sy == 1.0 {
        return;
    }
    let scale = |[x, y]: [f64; 2]| [x * sx, y * sy];
    for point in node
        .path
        .iter_mut()
        .chain(node.contours.iter_mut().flatten())
        .chain(
            node.branches
                .iter_mut()
                .flat_map(|branch| branch.points.iter_mut()),
        )
    {
        point.x *= sx;
        point.y *= sy;
        point.handle_in = point.handle_in.map(scale);
        point.handle_out = point.handle_out.map(scale);
    }
    for branch in &mut node.branches {
        branch.from_handle = branch.from_handle.map(scale);
        branch.to_handle = branch.to_handle.map(scale);
    }
}

fn scale_node(document: &mut Document, id: &str, factor: f64) -> Result<()> {
    if !factor.is_finite() || !(0.001..=1000.0).contains(&factor) {
        return Err(CoreError::invalid(
            "Scale a layer by a factor from 0.001 to 1000.",
        ));
    }
    if !document.nodes.contains_key(id) {
        return Err(CoreError::invalid(
            "The requested visual layer does not exist.",
        ));
    }
    for layer in components::subtree_ids(document, id) {
        let inside = layer != id;
        let Some(node) = document.nodes.get_mut(&layer) else {
            continue;
        };
        let before = node.clone();
        if inside {
            node.x *= factor;
            node.y *= factor;
        }
        node.width *= factor;
        node.height *= factor;
        scale_paths(node, factor, factor);
        node.stroke_width = (node.stroke_width * factor).min(1000.0);
        node.corner_radius *= factor;
        node.corner_radii = node
            .corner_radii
            .map(|radii| radii.map(|radius| radius * factor));
        node.stroke_weights = node
            .stroke_weights
            .map(|weights| weights.map(|weight| (weight * factor).min(1000.0)));
        for dash in &mut node.dash {
            *dash *= factor;
        }
        for shadow in &mut node.shadows {
            for value in [
                &mut shadow.x,
                &mut shadow.y,
                &mut shadow.blur,
                &mut shadow.spread,
            ] {
                *value *= factor;
            }
        }
        node.blur *= factor;
        node.background_blur *= factor;
        if node.kind == Kind::Text {
            node.font_size = Some((node.font_size.unwrap_or(16.0) * factor).clamp(1.0, 1000.0));
        }
        node.line_height = node
            .line_height
            .map(|height| (height * factor).clamp(0.01, 1000.0));
        node.letter_spacing *= factor;
        node.paragraph_spacing *= factor;
        for range in &mut node.text_ranges {
            range.font_size = range
                .font_size
                .map(|size| (size * factor).clamp(1.0, 1000.0));
            range.letter_spacing = range.letter_spacing.map(|spacing| spacing * factor);
        }
        if let Some(layout) = &mut node.layout {
            layout.gap *= factor;
            layout.counter_gap *= factor;
            layout.padding = layout.padding.map(|side| side * factor);
        }
        for bound in [
            &mut node.min_width,
            &mut node.max_width,
            &mut node.min_height,
            &mut node.max_height,
        ] {
            *bound = bound.map(|size| size * factor);
        }
        for grid in &mut node.layout_grids {
            grid.size *= factor;
            grid.gutter *= factor;
            grid.offset *= factor;
        }
        components::record_changes(&before, node);
    }
    Ok(())
}

/// After a frame resizes from `old_width` by `old_height`, move and resize its free children by their constraints.
/// Children of auto layout are placed by the layout instead, except absolutely positioned ones.
fn apply_constraints(document: &mut Document, id: &str, old_width: f64, old_height: f64) {
    let Some(frame) = document.nodes.get(id) else {
        return;
    };
    let (width, height) = (frame.width, frame.height);
    let auto = frame.layout.is_some();
    let (dw, dh) = (width - old_width, height - old_height);
    let ratio = |new: f64, old: f64| if old > 0.0 { new / old } else { 1.0 };
    let (rx, ry) = (ratio(width, old_width), ratio(height, old_height));
    for child_id in frame.children.clone() {
        let Some(child) = document.nodes.get_mut(&child_id) else {
            continue;
        };
        if auto && !child.layout_absolute {
            continue;
        }
        let constraints = child.constraints.unwrap_or_default();
        let (x, w) = follow(constraints.horizontal, child.x, child.width, dw, rx);
        let (y, h) = follow(constraints.vertical, child.y, child.height, dh, ry);
        // Groups size to their content and lines have no height: they only move.
        let sizable = !matches!(child.kind, Kind::Group);
        let w = if sizable { w.max(0.01) } else { child.width };
        let h = if sizable && child.kind != Kind::Line {
            h.max(0.01)
        } else {
            child.height
        };
        if (x, y, w, h) == (child.x, child.y, child.width, child.height) {
            continue;
        }
        let (child_old_w, child_old_h) = (child.width, child.height);
        if child.kind == Kind::Boolean || !child.path.is_empty() {
            scale_paths(child, ratio(w, child_old_w), ratio(h, child_old_h));
        }
        child.x = x;
        child.y = y;
        child.width = w;
        child.height = h;
        components::record_overrides(child, &["x", "y", "width", "height"]);
        if child.is_frame_like() && (w, h) != (child_old_w, child_old_h) {
            apply_constraints(document, &child_id, child_old_w, child_old_h);
        }
    }
}

/// New position and size on one axis for a constraint, when the parent grew by `delta` (or by `ratio`).
fn follow(constraint: Constraint, position: f64, size: f64, delta: f64, ratio: f64) -> (f64, f64) {
    match constraint {
        Constraint::Min => (position, size),
        Constraint::Max => (position + delta, size),
        Constraint::Center => (position + delta / 2.0, size),
        Constraint::Stretch => (position, size + delta),
        Constraint::Scale => (position * ratio, size * ratio),
    }
}

fn node<'a>(document: &'a mut Document, id: &str) -> Result<&'a mut Node> {
    document
        .nodes
        .get_mut(id)
        .ok_or_else(|| CoreError::invalid("The requested visual layer does not exist."))
}

fn destination<'a>(
    document: &'a mut Document,
    page_id: &str,
    parent_id: Option<&str>,
) -> Result<&'a mut Vec<String>> {
    let page_index = document
        .pages
        .iter()
        .position(|page| page.id == page_id)
        .ok_or_else(|| CoreError::invalid("The destination page does not exist."))?;
    let Some(parent_id) = parent_id else {
        return Ok(&mut document.pages[page_index].children);
    };
    if !contains(document, &document.pages[page_index].children, parent_id) {
        return Err(CoreError::invalid(
            "The destination frame is not on the selected page.",
        ));
    }
    let parent = node(document, parent_id)?;
    if !parent.is_container() {
        return Err(CoreError::invalid(
            "Only frames and groups can contain layers.",
        ));
    }
    Ok(&mut parent.children)
}

fn contains(document: &Document, children: &[String], id: &str) -> bool {
    let mut stack: Vec<&str> = children.iter().map(String::as_str).collect();
    while let Some(child) = stack.pop() {
        if child == id {
            return true;
        }
        if let Some(node) = document.nodes.get(child) {
            stack.extend(node.children.iter().map(String::as_str));
        }
    }
    false
}

fn detach(document: &mut Document, id: &str) -> Result<()> {
    let children = document
        .pages
        .iter_mut()
        .map(|page| &mut page.children)
        .chain(document.nodes.values_mut().map(|node| &mut node.children));
    for container in children {
        if let Some(index) = container.iter().position(|child| child == id) {
            container.remove(index);
            return Ok(());
        }
    }
    Err(CoreError::invalid(
        "The requested visual layer does not exist.",
    ))
}

fn insert(children: &mut Vec<String>, index: Option<usize>, id: String) -> Result<()> {
    let index = index.unwrap_or(children.len());
    if index > children.len() {
        return Err(CoreError::invalid(
            "The layer insertion position is outside its container.",
        ));
    }
    children.insert(index, id);
    Ok(())
}

/// Children that leave auto layout keep their size: fill becomes fixed and absolute positioning ends.
fn release_layout_children(document: &mut Document, children: &[String]) {
    for child in children {
        if let Some(child) = document.nodes.get_mut(child) {
            for sizing in [&mut child.horizontal_sizing, &mut child.vertical_sizing] {
                if *sizing == Sizing::Fill {
                    *sizing = Sizing::Fixed;
                }
            }
            child.layout_absolute = false;
        }
    }
}

fn remove_tree(document: &mut Document, mut pending: Vec<String>) {
    while let Some(id) = pending.pop() {
        if let Some(node) = document.nodes.remove(&id) {
            pending.extend(node.children);
        }
    }
}

/// Fit every group to its children, recompute boolean results, and remove groups and booleans left
/// empty, innermost first. Groups and booleans have no rotation or flip, so shifting their origin and
/// the opposite shift on their children keeps every layer's canvas position.
fn normalize_groups(document: &mut Document) {
    loop {
        let mut order = Vec::new();
        let mut stack: Vec<(String, bool)> = document
            .pages
            .iter()
            .flat_map(|page| page.children.iter().map(|id| (id.clone(), false)))
            .collect();
        while let Some((id, visited)) = stack.pop() {
            let Some(current) = document.nodes.get(&id) else {
                continue;
            };
            if visited {
                if matches!(current.kind, Kind::Group | Kind::Boolean) {
                    order.push(id);
                }
                continue;
            }
            stack.push((id.clone(), true));
            stack.extend(current.children.iter().map(|child| (child.clone(), false)));
        }
        let mut removed = false;
        for id in order {
            let children = document.nodes[&id].children.clone();
            if children.is_empty() {
                let _ = detach(document, &id);
                document.nodes.remove(&id);
                removed = true;
                continue;
            }
            let (mut min_x, mut min_y, mut max_x, mut max_y) = (
                f64::INFINITY,
                f64::INFINITY,
                f64::NEG_INFINITY,
                f64::NEG_INFINITY,
            );
            for child in &children {
                let child = &document.nodes[child];
                let [a, b, c, d, e, f] = child.local_matrix();
                for (x, y) in [
                    (0.0, 0.0),
                    (child.width, 0.0),
                    (0.0, child.height),
                    (child.width, child.height),
                ] {
                    let (px, py) = (a * x + c * y + e, b * x + d * y + f);
                    min_x = min_x.min(px);
                    min_y = min_y.min(py);
                    max_x = max_x.max(px);
                    max_y = max_y.max(py);
                }
            }
            // A boolean layer's box is its result's bounds; an empty result keeps the operands' bounds.
            let mut result = Vec::new();
            if document.nodes[&id].kind == Kind::Boolean {
                result = geometry::boolean_area(document, &document.nodes[&id]);
                if let Some((x0, y0, x1, y1)) = geometry::bounds(&result) {
                    (min_x, min_y, max_x, max_y) = (x0, y0, x1, y1);
                }
            }
            for child in &children {
                let child = document.nodes.get_mut(child).expect("child exists");
                child.x -= min_x;
                child.y -= min_y;
            }
            let group = document.nodes.get_mut(&id).expect("group exists");
            group.x += min_x;
            group.y += min_y;
            group.width = (max_x - min_x).max(f64::MIN_POSITIVE);
            group.height = (max_y - min_y).max(f64::MIN_POSITIVE);
            if group.kind == Kind::Boolean {
                group.contours = result
                    .iter()
                    .map(|contour| {
                        contour
                            .iter()
                            .map(|&[x, y]| PathPoint {
                                x: (x - min_x).clamp(0.0, group.width),
                                y: (y - min_y).clamp(0.0, group.height),
                                handle_in: None,
                                handle_out: None,
                            })
                            .collect()
                    })
                    .collect();
            }
        }
        if !removed {
            break;
        }
    }
}

/// Replace a shape, boolean layer or group with one vector of the same outline, keeping its paint.
fn flatten_node(document: &mut Document, id: &str) -> Result<()> {
    // Booleans made earlier in the same transaction need their result first.
    normalize_groups(document);
    if components::inside_instance(document, id) {
        return Err(CoreError::invalid(
            "An instance's layers follow its main component. Edit the main component or detach the instance.",
        ));
    }
    let source = document
        .nodes
        .get(id)
        .ok_or_else(|| CoreError::invalid("The requested visual layer does not exist."))?;
    if !matches!(
        source.kind,
        Kind::Rectangle
            | Kind::Ellipse
            | Kind::Polygon
            | Kind::Star
            | Kind::Vector
            | Kind::Boolean
            | Kind::Line
            | Kind::Group
    ) {
        return Err(CoreError::invalid(
            "Flatten shapes, vectors, boolean layers and groups. Text and frames keep their structure.",
        ));
    }
    let networked = components::subtree_ids(document, id)
        .iter()
        .any(|layer| !document.nodes[layer].branches.is_empty());
    if networked {
        return Err(CoreError::invalid(
            "A branching path has no single outline to flatten. Use Outline stroke instead.",
        ));
    }
    let mut paths = geometry::exact_paths(document, source);
    paths.retain(|path| path.len() > 1);
    if paths.is_empty() {
        return Err(CoreError::invalid("There is no outline to flatten."));
    }
    // A flattened group takes the paint of its bottom-most painted layer.
    let paint = if source.kind == Kind::Group {
        source
            .children
            .iter()
            .filter_map(|child| document.nodes.get(child))
            .find(|child| child.fill.is_some() || child.stroke.is_some())
            .cloned()
    } else {
        None
    };
    let open = source.kind == Kind::Line || (source.kind == Kind::Vector && !source.closed);
    let children = source.children.clone();
    remove_tree(document, children);
    let node = node(document, id)?;
    if let Some(paint) = paint {
        node.fill = paint.fill;
        node.gradient = paint.gradient;
        node.stroke = paint.stroke;
        node.stroke_width = paint.stroke_width;
    }
    let first = paths.remove(0);
    node.kind = Kind::Vector;
    node.path = first;
    node.contours = paths;
    node.closed = !open;
    node.children = Vec::new();
    node.corner_radius = 0.0;
    node.corner_radii = None;
    node.point_count = None;
    node.inner_radius = None;
    node.boolean_operation = None;
    node.end_arrow = false;
    for sizing in [&mut node.horizontal_sizing, &mut node.vertical_sizing] {
        *sizing = Sizing::Fixed;
    }
    node.min_width = None;
    node.max_width = None;
    node.min_height = None;
    node.max_height = None;
    if open {
        node.fill = None;
        node.gradient = None;
    }
    Ok(())
}

/// Add a vector of a layer's stroke outline, filled with the stroke color, directly above the layer.
/// The layer keeps its fill without the stroke; a layer with nothing else to paint is replaced.
fn outline_stroke(document: &mut Document, id: &str, new_id: String) -> Result<()> {
    normalize_groups(document);
    validate_id(&new_id)?;
    if document.nodes.contains_key(&new_id) {
        return Err(CoreError::invalid(
            "A visual layer with that ID already exists.",
        ));
    }
    if components::inside_instance(document, id) {
        return Err(CoreError::invalid(
            "An instance's layers follow its main component. Edit the main component or detach the instance.",
        ));
    }
    let source = document
        .nodes
        .get(id)
        .ok_or_else(|| CoreError::invalid("The requested visual layer does not exist."))?;
    let Some(color) = source.stroke.clone().filter(|_| source.stroke_width > 0.0) else {
        return Err(CoreError::invalid("The layer has no stroke to outline."));
    };
    if matches!(
        source.kind,
        Kind::Text
            | Kind::Group
            | Kind::Section
            | Kind::Slice
            | Kind::Instance
            | Kind::ComponentSet
    ) {
        return Err(CoreError::invalid(
            "Outline the stroke of a shape, vector, frame or boolean layer.",
        ));
    }
    let matrix = source.local_matrix();
    let [a, b, c, d, e, f] = matrix;
    let contours: Vec<geometry::Contour> = geometry::stroke_area(document, source)
        .into_iter()
        .map(|contour| {
            contour
                .into_iter()
                .map(|[x, y]| [a * x + c * y + e, b * x + d * y + f])
                .collect()
        })
        .collect();
    let Some((x0, y0, x1, y1)) = geometry::bounds(&contours) else {
        return Err(CoreError::invalid("The stroke has no area to outline."));
    };
    let mut paths: Vec<Vec<PathPoint>> = contours
        .iter()
        .map(|contour| {
            contour
                .iter()
                .map(|&[x, y]| PathPoint {
                    x: x - x0,
                    y: y - y0,
                    handle_in: None,
                    handle_out: None,
                })
                .collect()
        })
        .collect();
    let mut vector = Node::new(
        Kind::Vector,
        format!("{} stroke", source.name),
        x0,
        y0,
        (x1 - x0).max(0.01),
        (y1 - y0).max(0.01),
    );
    vector.fill = Some(color);
    vector.opacity = source.opacity;
    vector.blend_mode = source.blend_mode;
    vector.path = paths.remove(0);
    vector.contours = paths;
    vector.closed = true;
    let keep = source.fill.is_some()
        || source.gradient.is_some()
        || source.asset_id.is_some()
        || !source.children.is_empty();
    let container = container_of(document, id)?;
    if let Container::Node(parent) = &container {
        vector.layout_absolute = document.nodes[parent].layout.is_some();
    }
    let siblings = match &container {
        Container::Page(index) => &mut document.pages[*index].children,
        Container::Node(parent) => &mut node(document, parent)?.children,
    };
    let position = siblings
        .iter()
        .position(|child| child == id)
        .expect("container_of found the layer");
    siblings.insert(position + 1, new_id.clone());
    document.nodes.insert(new_id, vector);
    if keep {
        let source = node(document, id)?;
        source.stroke = None;
        source.stroke_width = 0.0;
        source.dash = Vec::new();
    } else {
        if components::orphaned_by_removal(document, &components::subtree_ids(document, id)) {
            return Err(CoreError::invalid(
                "Instances use this main component. Detach or delete them first.",
            ));
        }
        detach(document, id)?;
        remove_tree(document, vec![id.to_string()]);
    }
    Ok(())
}

/// Drop prototype connections and flows whose destination or start layer was removed.
fn prune_prototype(document: &mut Document) {
    use crate::model::Action;
    fn keep(actions: &mut Vec<Action>, exists: &dyn Fn(&str) -> bool) {
        actions.retain_mut(|action| match action {
            Action::Navigate { destination, .. }
            | Action::OpenOverlay { destination, .. }
            | Action::ChangeTo { destination, .. }
            | Action::ScrollTo { destination } => exists(destination),
            Action::Conditional {
                then, otherwise, ..
            } => {
                keep(then, exists);
                keep(otherwise, exists);
                !then.is_empty() || !otherwise.is_empty()
            }
            _ => true,
        });
    }
    let ids: std::collections::BTreeSet<String> = document.nodes.keys().cloned().collect();
    let exists = |id: &str| ids.contains(id);
    for node in document.nodes.values_mut() {
        if node.reactions.is_empty() {
            continue;
        }
        for reaction in &mut node.reactions {
            keep(&mut reaction.actions, &exists);
        }
        node.reactions
            .retain(|reaction| !reaction.actions.is_empty());
    }
    for page in &mut document.pages {
        let children = page.children.clone();
        page.flows.retain(|flow| children.contains(&flow.start_id));
    }
}

fn dangling(document: &Document, action: &crate::model::Action) -> bool {
    use crate::model::Action;
    match action {
        Action::Navigate { destination, .. }
        | Action::OpenOverlay { destination, .. }
        | Action::ChangeTo { destination, .. }
        | Action::ScrollTo { destination } => !document.nodes.contains_key(destination),
        Action::Conditional {
            then, otherwise, ..
        } => then
            .iter()
            .chain(otherwise)
            .any(|inner| dangling(document, inner)),
        _ => false,
    }
}
