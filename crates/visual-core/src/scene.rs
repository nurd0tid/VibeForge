use crate::model::{
    multiply, Action, Application, ComponentPropertyKind, Direction, Document, Kind, Matrix, Node,
    Page, PropertyValue, Reaction, Scene, SceneNode, Sizing, StrokeAlign, Trigger,
    DOCUMENT_VERSION, IDENTITY, MAX_REVISION,
};
use crate::{CoreError, Result};
use std::collections::{BTreeMap, BTreeSet};

pub const MAX_PAGES: usize = 256;
pub const MAX_NODES: usize = 10_000;
pub const MAX_ASSETS: usize = 10_000;
pub const MAX_DEPTH: usize = 128;
pub const MAX_COORD: f64 = 10_000_000.0;
const MAX_TEXT_BYTES: usize = 65_536;

/// One layer waiting to be visited, with what it inherits from its ancestors.
struct Visit<'a> {
    id: &'a str,
    parent_id: Option<&'a str>,
    origin_x: f64,
    origin_y: f64,
    depth: usize,
    matrix: Matrix,
    alpha: f64,
    interactive: bool,
    clip_id: Option<&'a str>,
    masks: Vec<&'a str>,
    operand: bool,
}

impl Visit<'_> {
    fn root() -> Self {
        Visit {
            id: "",
            parent_id: None,
            origin_x: 0.0,
            origin_y: 0.0,
            depth: 0,
            matrix: IDENTITY,
            alpha: 1.0,
            interactive: true,
            clip_id: None,
            masks: Vec::new(),
            operand: false,
        }
    }
}

const fn parent_matrix_applied(matrix: Matrix) -> Matrix {
    matrix
}

/// Queue a container's children in paint order. A mask clips the siblings above it, until the next mask.
fn push_children<'a>(
    stack: &mut Vec<Visit<'a>>,
    document: &'a Document,
    children: &'a [String],
    parent: &Visit<'a>,
) {
    let mut masks = parent.masks.clone();
    let mut visits = Vec::with_capacity(children.len());
    for child in children {
        visits.push(Visit {
            id: child.as_str(),
            parent_id: parent.parent_id,
            origin_x: parent.origin_x,
            origin_y: parent.origin_y,
            depth: parent.depth + 1,
            matrix: parent.matrix,
            alpha: parent.alpha,
            interactive: parent.interactive,
            clip_id: parent.clip_id,
            masks: masks.clone(),
            operand: parent.operand,
        });
        if document
            .nodes
            .get(child)
            .is_some_and(|node| node.is_mask && !parent.operand)
        {
            masks = parent.masks.clone();
            masks.push(child.as_str());
        }
    }
    stack.extend(visits.into_iter().rev());
}

pub fn scene(document: &Document) -> Result<Scene<'_>> {
    if document.version != DOCUMENT_VERSION {
        return Err(CoreError::new(
            "documentVersionUnsupported",
            "Unsupported visual document version.",
        ));
    }
    if document.revision > MAX_REVISION {
        return Err(CoreError::invalid(
            "The document revision exceeds the supported range.",
        ));
    }
    validate_name(&document.name)?;
    if document.pages.is_empty()
        || document.pages.len() > MAX_PAGES
        || document.nodes.len() > MAX_NODES
        || document.assets.len() > MAX_ASSETS
    {
        return Err(CoreError::invalid(
            "The document exceeds its supported page, node, or asset limits.",
        ));
    }

    for (id, asset) in &document.assets {
        validate_id(id)?;
        let sha = asset.sha256.as_bytes();
        if sha.len() != 64
            || !sha
                .iter()
                .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
        {
            return Err(CoreError::invalid(
                "An asset digest must be a lowercase SHA-256 string.",
            ));
        }
        let media = asset.media_type.split_once('/');
        if asset.media_type.len() > 127
            || !media.is_some_and(|(kind, subtype)| media_token(kind) && media_token(subtype))
            || asset.byte_length == 0
            || asset.byte_length > MAX_REVISION
        {
            return Err(CoreError::invalid(
                "An asset needs a media type and a positive byte length.",
            ));
        }
    }

    crate::variables::validate(&document.variables)?;
    crate::styles::validate(&document.styles)?;
    let mut pages = BTreeSet::new();
    let mut seen = BTreeSet::new();
    let mut nodes = Vec::with_capacity(document.nodes.len());
    for page in &document.pages {
        validate_id(&page.id)?;
        validate_name(&page.name)?;
        if let Some(color) = &page.background {
            let bytes = color.as_bytes();
            if bytes.len() != 7 || bytes[0] != b'#' || !bytes[1..].iter().all(u8::is_ascii_hexdigit)
            {
                return Err(CoreError::invalid("A page background must use #RRGGBB."));
            }
        }
        if !pages.insert(page.id.as_str()) {
            return Err(CoreError::invalid("Page IDs must be unique."));
        }

        validate_modes(document, &page.variable_modes)?;
        let mut stack: Vec<Visit> = Vec::new();
        push_children(&mut stack, document, &page.children, &Visit::root());
        while let Some(visit) = stack.pop() {
            let Visit {
                id,
                parent_id,
                origin_x,
                origin_y,
                depth,
                matrix: parent_matrix,
                alpha: parent_alpha,
                interactive: parent_interactive,
                clip_id,
                ref masks,
                operand,
            } = visit;
            if depth > MAX_DEPTH {
                return Err(CoreError::invalid(
                    "Visual layers exceed the supported nesting depth.",
                ));
            }
            if !seen.insert(id) {
                return Err(CoreError::invalid(
                    "A visual layer has multiple parents or forms a cycle.",
                ));
            }
            validate_id(id)?;
            let node = document
                .nodes
                .get(id)
                .ok_or_else(|| CoreError::invalid("A visual layer references a missing child."))?;
            validate_node(document, node)?;
            let parent_node = parent_id.and_then(|parent| document.nodes.get(parent));
            let parent_layout = parent_node.is_some_and(|parent| parent.layout.is_some());
            if !parent_layout
                && (node.horizontal_sizing == Sizing::Fill
                    || node.vertical_sizing == Sizing::Fill
                    || node.layout_absolute)
            {
                return Err(CoreError::invalid(
                    "Fill sizing and absolute position apply to children of an auto layout container.",
                ));
            }
            if node.kind == Kind::Section
                && parent_node.is_some_and(|parent| parent.kind != Kind::Section)
            {
                return Err(CoreError::invalid(
                    "A section sits on a page or inside another section.",
                ));
            }
            if (node.kind == Kind::Component && !node.variant.is_empty())
                != parent_node.is_some_and(|parent| parent.kind == Kind::ComponentSet)
            {
                return Err(CoreError::invalid(
                    "A variant set holds main components with variant values, and only those components have them.",
                ));
            }
            let (x, y) = (origin_x + node.x, origin_y + node.y);
            if !valid_coordinate(x) || !valid_coordinate(y) {
                return Err(CoreError::invalid(
                    "A visual layer's resolved geometry exceeds the supported range.",
                ));
            }
            let matrix: Matrix = multiply(&parent_matrix, &node.local_matrix());
            let alpha = if node.visible {
                parent_alpha * node.opacity
            } else {
                0.0
            };
            let interactive = parent_interactive && node.visible && !node.locked;
            let child_clip = if node.clips_content {
                Some(id)
            } else {
                clip_id
            };
            let this = Visit {
                id,
                parent_id: Some(id),
                origin_x: x,
                origin_y: y,
                depth: depth + 1,
                matrix,
                alpha,
                interactive,
                clip_id: child_clip,
                masks: masks.clone(),
                operand: operand || node.kind == Kind::Boolean,
            };
            push_children(&mut stack, document, &node.children, &this);
            nodes.push(SceneNode {
                id,
                page_id: &page.id,
                parent_id,
                kind: node.kind,
                name: &node.name,
                x,
                y,
                width: node.width,
                height: node.height,
                fill: node.fill.as_deref(),
                text: node.text.as_deref(),
                asset_id: node.asset_id.as_deref(),
                visible: node.visible,
                locked: node.locked,
                opacity: node.opacity,
                rotation: node.rotation,
                flip_x: node.flip_x,
                flip_y: node.flip_y,
                corner_radius: node.corner_radius,
                corner_radii: node.corner_radii,
                corner_smoothing: node.corner_smoothing,
                lock_aspect_ratio: node.lock_aspect_ratio,
                clips_content: node.clips_content,
                stroke: node.stroke.as_deref(),
                stroke_width: node.stroke_width,
                stroke_weights: node.stroke_weights,
                stroke_style: node.stroke_style.as_deref(),
                font_size: node.font_size,
                font_weight: node.font_weight,
                text_align: node.text_align,
                point_count: node.point_count,
                inner_radius: node.inner_radius,
                end_arrow: node.end_arrow,
                path: &node.path,
                closed: node.closed,
                gradient: node.gradient.as_ref(),
                shadows: &node.shadows,
                dash: &node.dash,
                stroke_align: node.stroke_align,
                stroke_join: node.stroke_join,
                stroke_cap: node.stroke_cap,
                blend_mode: node.blend_mode,
                blur: node.blur,
                letter_spacing: node.letter_spacing,
                paragraph_spacing: node.paragraph_spacing,
                max_lines: node.max_lines,
                min_width: node.min_width,
                max_width: node.max_width,
                min_height: node.min_height,
                max_height: node.max_height,
                font_family: node.font_family.as_deref(),
                line_height: node.line_height,
                layout: node.layout.as_ref(),
                horizontal_sizing: node.horizontal_sizing,
                vertical_sizing: node.vertical_sizing,
                layout_absolute: node.layout_absolute,
                component_id: node.component_id.as_deref(),
                main_id: node.main_id.as_deref(),
                overrides: &node.overrides,
                boolean_operation: node.boolean_operation,
                contours: &node.contours,
                branches: &node.branches,
                fill_rule: node.fill_rule,
                is_mask: node.is_mask,
                variant: &node.variant,
                component_properties: &node.component_properties,
                property_refs: &node.property_refs,
                property_values: &node.property_values,
                bindings: &node.bindings,
                variable_modes: &node.variable_modes,
                reactions: &node.reactions,
                overflow: node.overflow,
                text_ranges: &node.text_ranges,
                constraints: node.constraints,
                text_case: node.text_case,
                text_resize: node.text_resize,
                text_path: node.text_path,
                dev_status: node.dev_status,
                annotations: &node.annotations,
                mask_type: node.mask_type,
                background_blur: node.background_blur,
                effect_style: node.effect_style.as_deref(),
                layout_grids: &node.layout_grids,
                extra_fills: &node.extra_fills,
                image_crop: node.image_crop,
                fill_style: node.fill_style.as_deref(),
                text_style: node.text_style.as_deref(),
                mask_ids: masks.clone(),
                operand,
                matrix: parent_matrix_applied(matrix),
                alpha,
                interactive,
                clip_id,
            });
        }
        validate_flows(document, page)?;
        if page.guides.len() > 200
            || page
                .guides
                .iter()
                .any(|guide| !valid_coordinate(guide.position))
        {
            return Err(CoreError::invalid(
                "A page has up to 200 ruler guides at finite positions.",
            ));
        }
    }
    if seen.len() != document.nodes.len() {
        return Err(CoreError::invalid(
            "Every visual layer must be connected to exactly one page.",
        ));
    }
    if let Some(application) = &document.application {
        validate_application(application, &pages)?;
    }
    Ok(Scene { nodes })
}

pub fn hex_color(color: &str) -> bool {
    let bytes = color.as_bytes();
    matches!(bytes.len(), 7 | 9) && bytes[0] == b'#' && bytes[1..].iter().all(u8::is_ascii_hexdigit)
}

/// A gradient's stops, colors and angle.
pub fn valid_gradient(gradient: &crate::model::Gradient) -> bool {
    gradient.angle.is_finite()
        && gradient.angle.abs() <= 360.0
        && (2..=16).contains(&gradient.stops.len())
        && gradient
            .stops
            .windows(2)
            .all(|pair| pair[0].position <= pair[1].position)
        && gradient.stops.iter().all(|stop| {
            stop.position.is_finite()
                && (0.0..=1.0).contains(&stop.position)
                && hex_color(&stop.color)
        })
}

pub fn validate_id(value: &str) -> Result<()> {
    if value.len() > 128
        || !value
            .bytes()
            .next()
            .is_some_and(|initial| initial.is_ascii_alphanumeric())
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err(CoreError::invalid("IDs must begin with a letter or number and use only letters, numbers, hyphens, or underscores."));
    }
    Ok(())
}

pub fn validate_name(value: &str) -> Result<()> {
    if value.trim().is_empty() || value.len() > 512 || value.chars().any(char::is_control) {
        return Err(CoreError::invalid(
            "Names must contain 1–512 bytes and no control characters.",
        ));
    }
    Ok(())
}

pub fn valid_coordinate(value: f64) -> bool {
    value.is_finite() && value.abs() <= MAX_COORD
}

fn validate_node(document: &Document, node: &Node) -> Result<()> {
    validate_name(&node.name)?;
    if !valid_coordinate(node.x)
        || !valid_coordinate(node.y)
        || !node.width.is_finite()
        || node.width < 0.0
        || (node.width == 0.0 && (node.kind != Kind::Vector || node.height == 0.0))
        || node.width > MAX_COORD
        || !node.height.is_finite()
        || node.height < 0.0
        || (node.height == 0.0 && !matches!(node.kind, Kind::Line | Kind::Vector))
        || (node.height > 0.0 && node.kind == Kind::Line)
        || node.height > MAX_COORD
    {
        return Err(CoreError::invalid(
            "Visual layer positions and dimensions are outside the supported range.",
        ));
    }
    if !node.is_container() && !node.children.is_empty() {
        return Err(CoreError::invalid(
            "Only a frame or group may contain visual layers.",
        ));
    }
    if node.kind == Kind::Group
        && (node.children.is_empty()
            || node.fill.is_some()
            || node.stroke.is_some()
            || node.stroke_width != 0.0
            || node.rotation != 0.0
            || node.flip_x
            || node.flip_y)
    {
        return Err(CoreError::invalid(
            "A group needs at least one layer and has no fill, stroke, rotation or flip of its own.",
        ));
    }
    for color in [&node.fill, &node.stroke].into_iter().flatten() {
        let bytes = color.as_bytes();
        if !matches!(bytes.len(), 7 | 9)
            || bytes[0] != b'#'
            || !bytes[1..].iter().all(u8::is_ascii_hexdigit)
        {
            return Err(CoreError::invalid(
                "A solid fill or stroke must use #RRGGBB or #RRGGBBAA.",
            ));
        }
    }
    if !(0.0..=1.0).contains(&node.opacity) {
        return Err(CoreError::invalid("Layer opacity must be between 0 and 1."));
    }
    if !node.rotation.is_finite() || node.rotation.abs() > 360.0 {
        return Err(CoreError::invalid(
            "Layer rotation must be between -360 and 360 degrees.",
        ));
    }
    let radii = node.corner_radii.unwrap_or([node.corner_radius; 4]);
    if [node.corner_radius]
        .iter()
        .chain(&radii)
        .any(|radius| !(0.0..=MAX_COORD).contains(radius))
        || ((node.corner_radius > 0.0 || node.corner_radii.is_some())
            && !matches!(
                node.kind,
                Kind::Frame
                    | Kind::Rectangle
                    | Kind::Component
                    | Kind::Instance
                    | Kind::ComponentSet
            ))
    {
        return Err(CoreError::invalid(
            "Corner radius must be non-negative and applies to frames and rectangles.",
        ));
    }
    if (node.kind == Kind::Vector || node.text_path.is_some()) == node.path.is_empty()
        || node.path.len() > 4096
    {
        return Err(CoreError::invalid(
            "A vector or text on a path needs 2 to 4096 path points, and no other layer has a path.",
        ));
    }
    if !node.path.is_empty() {
        let slack = 0.01;
        let inside = |[x, y]: [f64; 2]| {
            x.is_finite() && y.is_finite() && valid_coordinate(x) && valid_coordinate(y)
        };
        let anchors_inside = node.path.iter().all(|point| {
            point.x >= -slack
                && point.y >= -slack
                && point.x <= node.width + slack
                && point.y <= node.height + slack
        });
        let handles_valid = node
            .path
            .iter()
            .all(|point| point.handle_in.is_none_or(inside) && point.handle_out.is_none_or(inside));
        if node.path.len() < 2 || !anchors_inside || !handles_valid {
            return Err(CoreError::invalid(
                "Vector anchors must lie inside the layer's box and handles must be finite.",
            ));
        }
    } else if node.closed {
        return Err(CoreError::invalid("Only a vector path can be closed."));
    }
    if let Some(gradient) = &node.gradient {
        if matches!(node.kind, Kind::Group | Kind::Line) || !valid_gradient(gradient) {
            return Err(CoreError::invalid(
                "A gradient has 2 to 16 ordered stops from 0 to 1 with #RRGGBB or #RRGGBBAA colors, an angle within ±360°, and does not apply to groups or lines.",
            ));
        }
    }
    if node.shadows.len() > 8
        || (!node.shadows.is_empty() && node.kind == Kind::Group)
        || node.shadows.iter().any(|shadow| {
            !valid_coordinate(shadow.x)
                || !valid_coordinate(shadow.y)
                || !shadow.blur.is_finite()
                || !(0.0..=1000.0).contains(&shadow.blur)
                || !hex_color(&shadow.color)
        })
    {
        return Err(CoreError::invalid(
            "A layer has up to 8 drop shadows with a blur from 0 to 1000 and #RRGGBB or #RRGGBBAA colors; groups have none.",
        ));
    }
    if node.dash.len() > 8
        || node
            .dash
            .iter()
            .any(|length| !length.is_finite() || *length <= 0.0 || *length > 1000.0)
        || (!node.dash.is_empty() && node.kind == Kind::Group)
    {
        return Err(CoreError::invalid(
            "A dash pattern has up to 8 lengths from above 0 to 1000.",
        ));
    }
    if node.shadows.iter().any(|shadow| {
        !shadow.spread.is_finite()
            || shadow.spread.abs() > 1000.0
            || (shadow.inner && matches!(node.kind, Kind::Line | Kind::Text))
    }) {
        return Err(CoreError::invalid(
            "A shadow's spread is within ±1000, and lines and text have no inner shadow.",
        ));
    }
    if let Some(gradient) = &node.gradient {
        let center_valid = gradient.center.is_none_or(|[x, y]| {
            x.is_finite()
                && y.is_finite()
                && (-10.0..=10.0).contains(&x)
                && (-10.0..=10.0).contains(&y)
        });
        let radius_valid = gradient.radius.is_none_or(|[x, y]| {
            x.is_finite() && y.is_finite() && x > 0.0 && y > 0.0 && x <= 100.0 && y <= 100.0
        });
        let handles_valid = gradient.handles.is_none_or(|handles| handles.iter().flatten().all(|value| value.is_finite() && (-100.0..=100.0).contains(value)));
        if !center_valid || !radius_valid || !handles_valid {
            return Err(CoreError::invalid(
                "A gradient center lies within ±10 box sizes and its radii are above 0 and up to 100 box sizes.",
            ));
        }
    }
    if node.kind == Kind::Group
        && (node.stroke_align != StrokeAlign::Center
            || node.stroke_join.is_some()
            || node.stroke_cap.is_some()
            || node.blur != 0.0)
    {
        return Err(CoreError::invalid(
            "A group has no stroke or blur of its own.",
        ));
    }
    if node.stroke_align != StrokeAlign::Center && node.kind == Kind::Line {
        return Err(CoreError::invalid("A line's stroke is always centered."));
    }
    if !node.blur.is_finite() || !(0.0..=1000.0).contains(&node.blur) {
        return Err(CoreError::invalid("Layer blur is from 0 to 1000."));
    }
    if (node.kind != Kind::Text
        && (node.letter_spacing != 0.0
            || node.paragraph_spacing != 0.0
            || node.max_lines.is_some()))
        || !node.letter_spacing.is_finite()
        || node.letter_spacing.abs() > 1000.0
        || !node.paragraph_spacing.is_finite()
        || !(0.0..=1000.0).contains(&node.paragraph_spacing)
        || node
            .max_lines
            .is_some_and(|lines| lines == 0 || lines > 1000)
    {
        return Err(CoreError::invalid(
            "Letter spacing (±1000 px), paragraph spacing (0 to 1000 px) and a line limit (1 to 1000) apply to text.",
        ));
    }
    let bound_valid = |value: Option<f64>| {
        value.is_none_or(|value| value.is_finite() && value > 0.0 && value <= MAX_COORD)
    };
    if !bound_valid(node.min_width)
        || !bound_valid(node.max_width)
        || !bound_valid(node.min_height)
        || !bound_valid(node.max_height)
        || matches!((node.min_width, node.max_width), (Some(min), Some(max)) if min > max)
        || ((node.min_width.is_some()
            || node.max_width.is_some()
            || node.min_height.is_some()
            || node.max_height.is_some())
            && matches!(
                node.kind,
                Kind::Vector | Kind::Line | Kind::Group | Kind::Section | Kind::Slice
            ))
        || matches!((node.min_height, node.max_height), (Some(min), Some(max)) if min > max)
    {
        return Err(CoreError::invalid(
            "Minimum and maximum sizes are positive, a minimum is not above its maximum, and they do not apply to vectors, lines, groups or sections.",
        ));
    }
    if let Some(family) = &node.font_family {
        if node.kind != Kind::Text
            || family.trim().is_empty()
            || family.chars().count() > 64
            || family
                .chars()
                .any(|c| c.is_control() || matches!(c, ';' | '{' | '}' | '"' | '\\'))
        {
            return Err(CoreError::invalid(
                "A font family is a text layer's name of 1–64 characters.",
            ));
        }
    }
    if let Some(line_height) = node.line_height {
        if node.kind != Kind::Text
            || !line_height.is_finite()
            || line_height <= 0.0
            || line_height > 1000.0
        {
            return Err(CoreError::invalid(
                "Line height applies to text and is above 0 and up to 1000 px.",
            ));
        }
    }
    if let Some(layout) = &node.layout {
        let spacing_valid = |value: f64| value.is_finite() && (0.0..=MAX_COORD).contains(&value);
        if !node.is_frame_like()
            || !(layout.gap.is_finite() && layout.gap.abs() <= MAX_COORD)
            || !layout.padding.iter().all(|value| spacing_valid(*value))
            || !(layout.counter_gap.is_finite() && layout.counter_gap.abs() <= MAX_COORD)
            || (layout.wrap && layout.direction != Direction::Horizontal)
            || layout.columns.is_some_and(|columns| {
                !(1..=100).contains(&columns)
                    || layout.wrap
                    || layout.direction != Direction::Horizontal
            })
        {
            return Err(CoreError::invalid(
                "Auto layout applies to frames, components and instances, with finite gaps and non-negative padding; only a horizontal layout wraps.",
            ));
        }
    }
    for sizing in [node.horizontal_sizing, node.vertical_sizing] {
        if sizing == Sizing::Hug && node.layout.is_none() {
            return Err(CoreError::invalid(
                "Only an auto layout container can hug its contents.",
            ));
        }
        if sizing != Sizing::Fixed
            && (matches!(node.kind, Kind::Line | Kind::Section | Kind::Slice)
                || !node.path.is_empty())
        {
            return Err(CoreError::invalid(
                "Lines, vectors and sections keep a fixed size.",
            ));
        }
    }
    if node.component_id.is_some() != (node.kind == Kind::Instance) {
        return Err(CoreError::invalid(
            "An instance names its main component, and only an instance does.",
        ));
    }
    if let Some(component) = &node.component_id {
        if document
            .nodes
            .get(component)
            .is_none_or(|main| main.kind != Kind::Component)
        {
            return Err(CoreError::invalid(
                "An instance's main component no longer exists. Detach the instance or restore the component.",
            ));
        }
    }
    if node.overrides.len() > 64
        || node
            .overrides
            .iter()
            .any(|name| !crate::components::PROPERTIES.contains(&name.as_str()))
    {
        return Err(CoreError::invalid(
            "An instance override names an unknown property.",
        ));
    }
    if node.kind == Kind::Slice
        && (node.fill.is_some() || node.stroke.is_some() || node.gradient.is_some())
    {
        return Err(CoreError::invalid(
            "A slice marks an export area and has no paint.",
        ));
    }
    if node.kind == Kind::Line && node.fill.is_some() {
        return Err(CoreError::invalid("A line has a stroke and no fill."));
    }
    if node.end_arrow && node.kind != Kind::Line {
        return Err(CoreError::invalid("Only a line can end in an arrow."));
    }
    match (node.kind, node.point_count) {
        (Kind::Polygon | Kind::Star, Some(count)) if (3..=60).contains(&count) => {}
        (Kind::Polygon | Kind::Star, _) => {
            return Err(CoreError::invalid(
                "A polygon or star needs from 3 to 60 points.",
            ))
        }
        (_, Some(_)) => {
            return Err(CoreError::invalid(
                "Only a polygon or star has a point count.",
            ))
        }
        _ => {}
    }
    match (node.kind, node.inner_radius) {
        (Kind::Star, Some(ratio)) if ratio.is_finite() && (0.01..=1.0).contains(&ratio) => {}
        (Kind::Star, _) => {
            return Err(CoreError::invalid(
                "A star's inner radius is a ratio from 0.01 to 1.",
            ))
        }
        (_, Some(_)) => return Err(CoreError::invalid("Only a star has an inner radius.")),
        _ => {}
    }
    if node.clips_content && !node.is_frame_like() {
        return Err(CoreError::invalid("Only a frame can clip its content."));
    }
    if !node.stroke_width.is_finite() || node.stroke_width < 0.0 || node.stroke_width > 1000.0 {
        return Err(CoreError::invalid(
            "Stroke width must be between 0 and 1000.",
        ));
    }
    if !node.corner_smoothing.is_finite() || !(0.0..=1.0).contains(&node.corner_smoothing) {
        return Err(CoreError::invalid(
            "Corner smoothing must be between 0 and 1.",
        ));
    }
    if node.stroke_weights.is_some_and(|weights| {
        weights
            .iter()
            .any(|weight| !weight.is_finite() || !(0.0..=1000.0).contains(weight))
    }) {
        return Err(CoreError::invalid(
            "Independent stroke weights must each be between 0 and 1000.",
        ));
    }
    let text_style =
        node.font_size.is_some() || node.font_weight.is_some() || node.text_align.is_some();
    if text_style && node.kind != Kind::Text {
        return Err(CoreError::invalid("Text styles belong on a text layer."));
    }
    if node
        .font_size
        .is_some_and(|size| !size.is_finite() || !(1.0..=1000.0).contains(&size))
    {
        return Err(CoreError::invalid("Font size must be between 1 and 1000."));
    }
    if node
        .font_weight
        .is_some_and(|weight| !(100..=900).contains(&weight) || weight % 100 != 0)
    {
        return Err(CoreError::invalid(
            "Font weight must be a multiple of 100 from 100 to 900.",
        ));
    }
    if let Some(text) = &node.text {
        if node.kind != Kind::Text || text.len() > MAX_TEXT_BYTES {
            return Err(CoreError::invalid(
                "Text belongs on a text layer and must fit the supported size.",
            ));
        }
    }
    if let Some(asset_id) = &node.asset_id {
        if !document.assets.contains_key(asset_id) {
            return Err(CoreError::invalid(
                "A visual layer references an unknown asset.",
            ));
        }
    }
    validate_structure(document, node)?;
    validate_text_ranges(node)?;
    validate_extras(node)?;
    validate_modes(document, &node.variable_modes)?;
    crate::variables::validate_bindings(&document.variables, node)?;
    validate_reactions(document, &node.reactions)?;
    Ok(())
}

/// Booleans, compound paths, masks, variant sets, component properties and scrolling.
fn validate_structure(document: &Document, node: &Node) -> Result<()> {
    if (node.kind == Kind::Boolean) != node.boolean_operation.is_some() {
        return Err(CoreError::invalid(
            "A boolean layer names its operation, and only a boolean layer has one.",
        ));
    }
    if node.kind == Kind::Boolean
        && (node.children.is_empty() || node.rotation != 0.0 || node.flip_x || node.flip_y)
    {
        return Err(CoreError::invalid(
            "A boolean layer needs at least one operand and has no rotation or flip of its own.",
        ));
    }
    if !node.contours.is_empty() && !matches!(node.kind, Kind::Vector | Kind::Boolean) {
        return Err(CoreError::invalid(
            "Only vectors and boolean layers have compound paths.",
        ));
    }
    if node.fill_rule.is_some() && !matches!(node.kind, Kind::Vector | Kind::Boolean) {
        return Err(CoreError::invalid(
            "Only vectors and boolean layers have a fill rule.",
        ));
    }
    let points: usize = node.contours.iter().map(Vec::len).sum();
    let slack = 0.5;
    let finite = |[x, y]: [f64; 2]| valid_coordinate(x) && valid_coordinate(y);
    let bad_point = |point: &crate::model::PathPoint| {
        !(point.x >= -slack
            && point.y >= -slack
            && point.x <= node.width + slack
            && point.y <= node.height + slack)
            || !point.handle_in.is_none_or(finite)
            || !point.handle_out.is_none_or(finite)
    };
    if node.contours.len() > 4096
        || points > 65_536
        || node
            .contours
            .iter()
            .any(|contour| contour.len() < 2 || contour.iter().any(bad_point))
    {
        return Err(CoreError::invalid(
            "A compound path has up to 4096 subpaths of at least 2 anchors inside the layer's box.",
        ));
    }
    let anchors = node.path.len()
        + node
            .branches
            .iter()
            .map(|branch| branch.points.len())
            .sum::<usize>();
    if !node.branches.is_empty()
        && (node.kind != Kind::Vector
            || node.branches.len() > 1024
            || anchors > 65_536
            || node.branches.iter().any(|branch| {
                branch.from >= anchors
                    || branch.to.is_some_and(|to| to >= anchors)
                    || (branch.points.is_empty() && branch.to.is_none_or(|to| to == branch.from))
                    || branch.points.iter().any(bad_point)
                    || !branch.from_handle.is_none_or(finite)
                    || !branch.to_handle.is_none_or(finite)
                    || (branch.to.is_none() && branch.to_handle.is_some())
            }))
    {
        return Err(CoreError::invalid(
            "A vector network has up to 1024 branches, each starting at one of its anchors and leading somewhere.",
        ));
    }
    if node.is_mask
        && matches!(
            node.kind,
            Kind::Group | Kind::Section | Kind::ComponentSet | Kind::Slice
        )
    {
        return Err(CoreError::invalid(
            "A mask is a shape, frame or vector layer, not a group, section or variant set.",
        ));
    }
    if node.overflow.is_some() && !node.is_frame_like() {
        return Err(CoreError::invalid("Only a frame can scroll its content."));
    }
    if node.kind == Kind::ComponentSet {
        let mut keys: Option<Vec<&String>> = None;
        let mut combinations = BTreeSet::new();
        for child in &node.children {
            let Some(component) = document.nodes.get(child) else {
                continue;
            };
            if component.kind != Kind::Component || component.variant.is_empty() {
                return Err(CoreError::invalid(
                    "A variant set contains only main components with variant values.",
                ));
            }
            let names: Vec<&String> = component.variant.keys().collect();
            if keys.get_or_insert_with(|| names.clone()) != &names {
                return Err(CoreError::invalid(
                    "Every variant in a set has a value for the same variant properties.",
                ));
            }
            if !combinations.insert(component.variant.values().collect::<Vec<_>>()) {
                return Err(CoreError::invalid(
                    "Two variants in a set have the same property values.",
                ));
            }
        }
    }
    if node.variant.len() > 32
        || node
            .variant
            .iter()
            .any(|(name, value)| !label(name) || !label(value))
    {
        return Err(CoreError::invalid(
            "Variant property names and values have 1–64 characters, without commas or equals signs.",
        ));
    }
    if !node.component_properties.is_empty() && node.kind != Kind::Component {
        return Err(CoreError::invalid(
            "Only a main component defines component properties.",
        ));
    }
    for (name, property) in &node.component_properties {
        let fits = match (property.kind, &property.default_value) {
            (ComponentPropertyKind::Boolean, PropertyValue::Boolean(_)) => true,
            (ComponentPropertyKind::Text, PropertyValue::Text(text)) => {
                text.len() <= MAX_TEXT_BYTES
            }
            (ComponentPropertyKind::InstanceSwap, PropertyValue::Text(id)) => document
                .nodes
                .get(id)
                .is_some_and(|main| main.kind == Kind::Component),
            _ => false,
        };
        if !label(name) || !fits || node.component_properties.len() > 64 {
            return Err(CoreError::invalid(
                "A component property has a name and a default of its kind; an instance swap names a main component.",
            ));
        }
    }
    for (field, name) in &node.property_refs {
        let fits = match field.as_str() {
            "visible" => true,
            "text" => node.kind == Kind::Text,
            "componentId" => node.kind == Kind::Instance,
            _ => false,
        };
        if !fits || !label(name) {
            return Err(CoreError::invalid(
                "Visibility, a text layer's text or a nested instance's component can follow a component property.",
            ));
        }
    }
    if !node.property_values.is_empty() && node.kind != Kind::Instance {
        return Err(CoreError::invalid(
            "Only an instance sets component property values.",
        ));
    }
    for (name, value) in &node.property_values {
        let valid = match value {
            PropertyValue::Boolean(_) => true,
            PropertyValue::Text(text) => text.len() <= MAX_TEXT_BYTES,
        };
        if !label(name) || !valid {
            return Err(CoreError::invalid("A component property value is invalid."));
        }
    }
    Ok(())
}

/// A property, variant or mode label: 1–64 characters without control characters, commas or equals signs.
pub fn label(value: &str) -> bool {
    !value.trim().is_empty()
        && value.chars().count() <= 64
        && !value
            .chars()
            .any(|c| c.is_control() || matches!(c, ',' | '='))
}

fn valid_family(family: &str) -> bool {
    !family.trim().is_empty()
        && family.chars().count() <= 64
        && !family
            .chars()
            .any(|c| c.is_control() || matches!(c, ';' | '{' | '}' | '"' | '\\'))
}

fn validate_extras(node: &Node) -> Result<()> {
    if node.text_path.is_some_and(|text| {
        node.kind != Kind::Text || node.text_resize.is_some() || !(0.0..=1.0).contains(&text.start)
    }) {
        return Err(CoreError::invalid(
            "Text on a path starts from 0 to 1 along it and has no resize mode.",
        ));
    }
    if (node.text_case.is_some() || node.text_resize.is_some()) && node.kind != Kind::Text {
        return Err(CoreError::invalid(
            "Only text has a letter case or a text resize mode.",
        ));
    }
    if node.dev_status.is_some()
        && !matches!(
            node.kind,
            Kind::Frame | Kind::Section | Kind::Component | Kind::ComponentSet
        )
    {
        return Err(CoreError::invalid(
            "Frames, sections and components can be marked ready for development.",
        ));
    }
    if node.annotations.len() > 20
        || node
            .annotations
            .iter()
            .any(|note| note.trim().is_empty() || note.len() > 2000)
    {
        return Err(CoreError::invalid(
            "A layer has up to 20 annotations of 1–2000 characters.",
        ));
    }
    if node.mask_type.is_some() && !node.is_mask {
        return Err(CoreError::invalid("Only a mask has a mask type."));
    }
    if !node.background_blur.is_finite()
        || !(0.0..=1000.0).contains(&node.background_blur)
        || (node.background_blur > 0.0 && matches!(node.kind, Kind::Group | Kind::Line))
    {
        return Err(CoreError::invalid(
            "Background blur is from 0 to 1000, on shapes, frames and text.",
        ));
    }
    if node.extra_fills.len() > 16
        || (!node.extra_fills.is_empty()
            && matches!(node.kind, Kind::Group | Kind::Line | Kind::Text))
        || node.extra_fills.iter().any(|paint| {
            paint.fill.is_some() == paint.gradient.is_some()
                || !paint.fill.as_deref().is_none_or(hex_color)
                || !paint.gradient.as_ref().is_none_or(valid_gradient)
        })
    {
        return Err(CoreError::invalid(
            "A shape or frame has up to 16 more fills, each one color or one gradient.",
        ));
    }
    if node.image_crop.is_some_and(|crop| {
        node.asset_id.is_none()
            || !(1.0..=100.0).contains(&crop.zoom)
            || !(0.0..=1.0).contains(&crop.x)
            || !(0.0..=1.0).contains(&crop.y)
    }) {
        return Err(CoreError::invalid(
            "An image crop needs an image fill, a zoom from 1 to 100 and a position from 0 to 1.",
        ));
    }
    if !node.layout_grids.is_empty() && !node.is_frame_like() {
        return Err(CoreError::invalid("Only frames have layout grids."));
    }
    let length = |value: f64| value.is_finite() && (0.0..=10_000.0).contains(&value);
    if node.layout_grids.len() > 32
        || node.layout_grids.iter().any(|grid| {
            !length(grid.size)
                || !length(grid.gutter)
                || !length(grid.offset)
                || !hex_color(&grid.color)
                || grid.count.is_some_and(|count| count == 0 || count > 1000)
                || (grid.pattern == crate::model::GridPattern::Grid && grid.size < 1.0)
        })
    {
        return Err(CoreError::invalid(
            "A frame has up to 32 layout grids with sizes, gutters and offsets from 0 to 10000, 1 to 1000 columns or rows, and a color.",
        ));
    }
    Ok(())
}

fn validate_text_ranges(node: &Node) -> Result<()> {
    if node.text_ranges.is_empty() {
        return Ok(());
    }
    let length = node.text.as_deref().map_or(0, |text| text.chars().count());
    let mut previous_end = 0;
    for range in &node.text_ranges {
        let sized = range
            .font_size
            .is_none_or(|size| size.is_finite() && (1.0..=1000.0).contains(&size));
        let weighted = range
            .font_weight
            .is_none_or(|weight| (100..=900).contains(&weight) && weight % 100 == 0);
        let spaced = range
            .letter_spacing
            .is_none_or(|spacing| spacing.is_finite() && spacing.abs() <= 1000.0);
        if node.kind != Kind::Text
            || node.text_ranges.len() > 1024
            || range.start >= range.end
            || range.start < previous_end
            || range.end > length
            || !sized
            || !weighted
            || !spaced
            || !range.font_family.as_deref().is_none_or(valid_family)
            || range.fill.as_deref().is_some_and(|fill| !hex_color(fill))
        {
            return Err(CoreError::invalid(
                "Text ranges are ordered, non-overlapping runs within the text, with valid fonts, sizes, weights and colors.",
            ));
        }
        previous_end = range.end;
    }
    Ok(())
}

fn validate_modes(document: &Document, modes: &BTreeMap<String, String>) -> Result<()> {
    for (collection, mode) in modes {
        let known = document
            .variables
            .collections
            .get(collection)
            .is_some_and(|collection| {
                collection
                    .modes
                    .iter()
                    .any(|candidate| &candidate.id == mode)
            });
        if !known {
            return Err(CoreError::invalid(
                "A layer or page uses a variable mode that does not exist.",
            ));
        }
    }
    Ok(())
}

fn validate_reactions(document: &Document, reactions: &[Reaction]) -> Result<()> {
    if reactions.len() > 32 {
        return Err(CoreError::invalid("A layer has up to 32 interactions."));
    }
    for reaction in reactions {
        let trigger_valid = match &reaction.trigger {
            Trigger::AfterDelay { delay } => delay.is_finite() && (0.0..=600_000.0).contains(delay),
            Trigger::Key { key } => {
                !key.is_empty() && key.chars().count() <= 32 && !key.chars().any(char::is_control)
            }
            _ => true,
        };
        if !trigger_valid || reaction.actions.is_empty() {
            return Err(CoreError::invalid(
                "An interaction has a valid trigger and at least one action.",
            ));
        }
        validate_actions(document, &reaction.actions, 0)?;
    }
    Ok(())
}

fn validate_actions(document: &Document, actions: &[Action], depth: usize) -> Result<()> {
    if depth > 4 || actions.len() > 16 {
        return Err(CoreError::invalid(
            "An interaction has up to 16 actions, nested up to 4 conditions deep.",
        ));
    }
    let frame = |id: &String| {
        document
            .nodes
            .get(id)
            .is_some_and(|node| node.is_frame_like() || node.kind == Kind::Group)
    };
    for action in actions {
        let transition = match action {
            Action::Navigate { transition, .. }
            | Action::OpenOverlay { transition, .. }
            | Action::ChangeTo { transition, .. } => transition.as_ref(),
            _ => None,
        };
        if transition.is_some_and(|transition| {
            !transition.duration.is_finite() || !(0.0..=10_000.0).contains(&transition.duration)
        }) {
            return Err(CoreError::invalid(
                "A transition lasts from 0 to 10 seconds.",
            ));
        }
        match action {
            Action::Navigate { destination, .. } | Action::OpenOverlay { destination, .. } => {
                if !frame(destination) {
                    return Err(CoreError::invalid(
                        "A prototype connection leads to a frame that exists.",
                    ));
                }
            }
            Action::ChangeTo { destination, .. } => {
                let variant = document
                    .nodes
                    .get(destination)
                    .is_some_and(|node| node.kind == Kind::Component)
                    && document.nodes.values().any(|parent| {
                        parent.kind == Kind::ComponentSet && parent.children.contains(destination)
                    });
                if !variant {
                    return Err(CoreError::invalid(
                        "Change to leads to a variant of a component set.",
                    ));
                }
            }
            Action::ScrollTo { destination } => {
                if !document.nodes.contains_key(destination) {
                    return Err(CoreError::invalid("Scroll to a layer that exists."));
                }
            }
            Action::OpenUrl { url } => {
                let lower = url.to_ascii_lowercase();
                if url.len() > 2048
                    || url.chars().any(|c| c.is_control() || c.is_whitespace())
                    || !["https://", "http://", "mailto:"]
                        .iter()
                        .any(|scheme| lower.starts_with(scheme))
                {
                    return Err(CoreError::invalid(
                        "A prototype link is an http, https or mailto URL.",
                    ));
                }
            }
            Action::SetVariable { variable_id, value } => {
                crate::variables::check_value(&document.variables, variable_id, value)?;
            }
            Action::Conditional {
                variable_id,
                equals,
                then,
                otherwise,
            } => {
                crate::variables::check_value(&document.variables, variable_id, equals)?;
                validate_actions(document, then, depth + 1)?;
                validate_actions(document, otherwise, depth + 1)?;
            }
            Action::Back | Action::CloseOverlay => {}
        }
    }
    Ok(())
}

fn validate_flows(document: &Document, page: &Page) -> Result<()> {
    let mut ids = BTreeSet::new();
    if page.flows.len() > 64 {
        return Err(CoreError::invalid("A page has up to 64 prototype flows."));
    }
    for flow in &page.flows {
        validate_id(&flow.id)?;
        validate_name(&flow.name)?;
        let starts_on_page = page.children.contains(&flow.start_id)
            && document
                .nodes
                .get(&flow.start_id)
                .is_some_and(Node::is_frame_like);
        if !ids.insert(flow.id.as_str()) || !starts_on_page {
            return Err(CoreError::invalid(
                "A prototype flow starts at a top-level frame on its page and has a unique ID.",
            ));
        }
    }
    Ok(())
}

fn media_token(value: &str) -> bool {
    !value.is_empty()
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'+' | b'-'))
}

fn validate_application(application: &Application, page_ids: &BTreeSet<&str>) -> Result<()> {
    if application.routes.is_empty() || application.routes.len() > MAX_PAGES {
        return Err(CoreError::invalid(
            "An application needs at least one route within the supported route count.",
        ));
    }
    let mut ids = BTreeSet::new();
    let mut paths = BTreeSet::new();
    for route in &application.routes {
        validate_id(&route.id)?;
        if !ids.insert(route.id.as_str()) {
            return Err(CoreError::invalid("Application route IDs must be unique."));
        }
        if !page_ids.contains(route.page_id.as_str()) {
            return Err(CoreError::invalid(
                "An application route refers to an unknown page.",
            ));
        }
        let shape = route_shape(&route.path)?;
        if !paths.insert(shape) {
            return Err(CoreError::invalid(
                "Application routes must have distinct URL patterns.",
            ));
        }
    }
    if !ids.contains(application.start_route_id.as_str()) {
        return Err(CoreError::invalid(
            "The application start route is missing.",
        ));
    }
    Ok(())
}

fn route_shape(path: &str) -> Result<Vec<&str>> {
    if path == "/" {
        return Ok(Vec::new());
    }
    let Some(rest) = path.strip_prefix('/').filter(|_| path.len() <= 512) else {
        return Err(CoreError::invalid(
            "Application routes must be absolute paths.",
        ));
    };
    let mut names = BTreeSet::new();
    rest.split('/')
        .map(|segment| {
            if let Some(parameter) = segment.strip_prefix(':') {
                validate_id(parameter)?;
                if !names.insert(parameter) {
                    return Err(CoreError::invalid(
                        "A route cannot reuse a URL parameter name.",
                    ));
                }
                Ok(":")
            } else {
                validate_id(segment)?;
                Ok(segment)
            }
        })
        .collect()
}
