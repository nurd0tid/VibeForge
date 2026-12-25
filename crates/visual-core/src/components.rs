//! Main components and instances.
//!
//! An instance is a real layer subtree: its root names the main component (`componentId`) and every
//! descendant names the main-component layer it reproduces (`mainId`). After each transaction the
//! engine copies every property an instance layer has not overridden from its source, and adds,
//! removes and reorders instance layers so they follow the main component's structure. A nested
//! instance inside a main component is synchronised first, so its overrides reach every copy.

use crate::model::{ComponentProperty, Document, Kind, Node, PropertyValue};
use crate::{CoreError, Result};
use std::collections::{BTreeMap, BTreeSet};

/// Properties an instance layer can override, named as in edit patches.
pub const PROPERTIES: &[&str] = &[
    "name",
    "x",
    "y",
    "width",
    "height",
    "fill",
    "text",
    "assetId",
    "visible",
    "opacity",
    "rotation",
    "flipX",
    "flipY",
    "cornerRadius",
    "cornerRadii",
    "cornerSmoothing",
    "lockAspectRatio",
    "clipsContent",
    "stroke",
    "strokeWidth",
    "strokeWeights",
    "strokeStyle",
    "fontSize",
    "fontWeight",
    "textAlign",
    "fontFamily",
    "lineHeight",
    "pointCount",
    "innerRadius",
    "endArrow",
    "path",
    "closed",
    "gradient",
    "shadows",
    "dash",
    "strokeAlign",
    "strokeJoin",
    "strokeCap",
    "blendMode",
    "blur",
    "letterSpacing",
    "paragraphSpacing",
    "maxLines",
    "minWidth",
    "maxWidth",
    "minHeight",
    "maxHeight",
    "layout",
    "horizontalSizing",
    "verticalSizing",
    "layoutAbsolute",
    "booleanOperation",
    "contours",
    "branches",
    "fillRule",
    "isMask",
    "propertyValues",
    "bindings",
    "variableModes",
    "reactions",
    "overflow",
    "textRanges",
    "constraints",
    "textCase",
    "textResize",
    "textPath",
    "maskType",
    "backgroundBlur",
    "effectStyle",
    "layoutGrids",
    "extraFills",
    "imageCrop",
    "fillStyle",
    "textStyle",
];

/// Copy (or compare) each property that is not overridden. `$skip` lists properties never copied.
macro_rules! each_property {
    ($apply:ident) => {
        $apply!("name", name);
        $apply!("x", x);
        $apply!("y", y);
        $apply!("width", width);
        $apply!("height", height);
        $apply!("fill", fill);
        $apply!("text", text);
        $apply!("assetId", asset_id);
        $apply!("visible", visible);
        $apply!("opacity", opacity);
        $apply!("rotation", rotation);
        $apply!("flipX", flip_x);
        $apply!("flipY", flip_y);
        $apply!("cornerRadius", corner_radius);
        $apply!("cornerRadii", corner_radii);
        $apply!("cornerSmoothing", corner_smoothing);
        $apply!("lockAspectRatio", lock_aspect_ratio);
        $apply!("clipsContent", clips_content);
        $apply!("stroke", stroke);
        $apply!("strokeWidth", stroke_width);
        $apply!("strokeWeights", stroke_weights);
        $apply!("strokeStyle", stroke_style);
        $apply!("fontSize", font_size);
        $apply!("fontWeight", font_weight);
        $apply!("textAlign", text_align);
        $apply!("fontFamily", font_family);
        $apply!("lineHeight", line_height);
        $apply!("pointCount", point_count);
        $apply!("innerRadius", inner_radius);
        $apply!("endArrow", end_arrow);
        $apply!("path", path);
        $apply!("closed", closed);
        $apply!("gradient", gradient);
        $apply!("shadows", shadows);
        $apply!("dash", dash);
        $apply!("strokeAlign", stroke_align);
        $apply!("strokeJoin", stroke_join);
        $apply!("strokeCap", stroke_cap);
        $apply!("blendMode", blend_mode);
        $apply!("blur", blur);
        $apply!("letterSpacing", letter_spacing);
        $apply!("paragraphSpacing", paragraph_spacing);
        $apply!("maxLines", max_lines);
        $apply!("minWidth", min_width);
        $apply!("maxWidth", max_width);
        $apply!("minHeight", min_height);
        $apply!("maxHeight", max_height);
        $apply!("layout", layout);
        $apply!("horizontalSizing", horizontal_sizing);
        $apply!("verticalSizing", vertical_sizing);
        $apply!("layoutAbsolute", layout_absolute);
        $apply!("booleanOperation", boolean_operation);
        $apply!("contours", contours);
        $apply!("branches", branches);
        $apply!("fillRule", fill_rule);
        $apply!("isMask", is_mask);
        $apply!("propertyValues", property_values);
        $apply!("bindings", bindings);
        $apply!("variableModes", variable_modes);
        $apply!("reactions", reactions);
        $apply!("overflow", overflow);
        $apply!("textRanges", text_ranges);
        $apply!("constraints", constraints);
        $apply!("textCase", text_case);
        $apply!("textResize", text_resize);
        $apply!("textPath", text_path);
        $apply!("maskType", mask_type);
        $apply!("backgroundBlur", background_blur);
        $apply!("effectStyle", effect_style);
        $apply!("layoutGrids", layout_grids);
        $apply!("extraFills", extra_fills);
        $apply!("imageCrop", image_crop);
        $apply!("fillStyle", fill_style);
        $apply!("textStyle", text_style);
    };
}

/// The key that links a source layer to its instance copies.
fn key(id: &str, node: &Node) -> String {
    node.main_id.clone().unwrap_or_else(|| id.to_string())
}

/// Copy the source's properties onto an instance layer, except overridden ones.
/// The root of a top-level instance keeps its own position.
fn copy_properties(target: &mut Node, source: &Node, root: bool) {
    let overrides = target.overrides.clone();
    macro_rules! copy {
        ($name:literal, $field:ident) => {
            if !overrides.contains($name) && !(root && matches!($name, "x" | "y")) {
                target.$field = source.$field.clone();
            }
        };
    }
    each_property!(copy);
}

/// Names of the properties on which two layers differ (used to keep values when detaching).
fn differing(target: &Node, source: &Node) -> BTreeSet<String> {
    let mut names = BTreeSet::new();
    macro_rules! compare {
        ($name:literal, $field:ident) => {
            if target.$field != source.$field {
                names.insert($name.to_string());
            }
        };
    }
    each_property!(compare);
    names
}

fn fresh_id(document: &Document, owner: &str, key: &str) -> String {
    let readable = format!("{owner}_{key}");
    if readable.len() <= 128 && !document.nodes.contains_key(&readable) {
        return readable;
    }
    // FNV-1a keeps generated IDs short and deterministic for deep nesting.
    let mut salt = 0u64;
    loop {
        let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
        for byte in owner
            .bytes()
            .chain([0])
            .chain(key.bytes())
            .chain(salt.to_le_bytes())
        {
            hash ^= u64::from(byte);
            hash = hash.wrapping_mul(0x0100_0000_01b3);
        }
        let id = format!("i{hash:016x}");
        if !document.nodes.contains_key(&id) {
            return id;
        }
        salt += 1;
    }
}

fn subtree(document: &Document, root: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_string()];
    while let Some(id) = stack.pop() {
        if let Some(node) = document.nodes.get(&id) {
            stack.extend(node.children.iter().cloned());
            out.push(id);
        }
    }
    out
}

/// True when the layer is part of an instance (a reproduced layer, not the instance root).
pub fn inside_instance(document: &Document, id: &str) -> bool {
    document
        .nodes
        .get(id)
        .is_some_and(|node| node.main_id.is_some())
}

/// A layer that receives children: refuse instances and their layers, whose structure follows the main component.
pub fn check_structure_target(document: &Document, parent: &str) -> Result<()> {
    if document
        .nodes
        .get(parent)
        .is_some_and(|node| node.kind == Kind::Instance || node.main_id.is_some())
    {
        return Err(CoreError::invalid(
            "An instance's layers follow its main component. Edit the main component or detach the instance.",
        ));
    }
    Ok(())
}

/// Synchronise every instance with its main component.
pub fn sync(document: &mut Document) -> Result<()> {
    let roots: Vec<String> = document
        .nodes
        .iter()
        .filter(|(_, node)| node.kind == Kind::Instance && node.main_id.is_none())
        .map(|(id, _)| id.clone())
        .collect();
    // A second pass settles instances whose swapped-in components were synchronised after them.
    for _ in 0..2 {
        let mut done = BTreeSet::new();
        let mut active = BTreeSet::new();
        for root in &roots {
            if document.nodes.contains_key(root) {
                sync_root(document, root, &mut done, &mut active)?;
            }
        }
    }
    if document.nodes.len() > crate::scene::MAX_NODES {
        return Err(CoreError::invalid(
            "The document has reached its visual layer limit.",
        ));
    }
    Ok(())
}

fn sync_root(
    document: &mut Document,
    id: &str,
    done: &mut BTreeSet<String>,
    active: &mut BTreeSet<String>,
) -> Result<()> {
    if done.contains(id) {
        return Ok(());
    }
    if !active.insert(id.to_string()) {
        return Err(CoreError::invalid(
            "A component cannot contain an instance of itself.",
        ));
    }
    let component = document.nodes[id]
        .component_id
        .clone()
        .ok_or_else(|| CoreError::invalid("An instance names its main component."))?;
    if document
        .nodes
        .get(&component)
        .is_none_or(|main| main.kind != Kind::Component)
    {
        return Err(CoreError::invalid(
            "An instance's main component no longer exists. Detach the instance or restore the component.",
        ));
    }
    let inner = subtree(document, &component);
    if inner.iter().any(|layer| layer == id) {
        return Err(CoreError::invalid(
            "A component cannot contain an instance of itself.",
        ));
    }
    for layer in inner {
        let nested = document
            .nodes
            .get(&layer)
            .is_some_and(|node| node.kind == Kind::Instance && node.main_id.is_none());
        if nested {
            sync_root(document, &layer, done, active)?;
        }
    }
    let values = properties_of(document, id);
    sync_node(document, id, &component, true, &values)?;
    active.remove(id);
    done.insert(id.to_string());
    Ok(())
}

/// Component property values in effect inside an instance: its own values over its component's defaults.
type Values = BTreeMap<String, PropertyValue>;

fn properties_of(document: &Document, instance: &str) -> Values {
    let Some(node) = document.nodes.get(instance) else {
        return Values::new();
    };
    let mut values: Values = node
        .component_id
        .as_ref()
        .and_then(|component| document.nodes.get(component))
        .map(|main| {
            main.component_properties
                .iter()
                .map(|(name, ComponentProperty { default_value, .. })| {
                    (name.clone(), default_value.clone())
                })
                .collect()
        })
        .unwrap_or_default();
    values.extend(
        node.property_values
            .iter()
            .map(|(name, value)| (name.clone(), value.clone())),
    );
    values
}

fn sync_node(
    document: &mut Document,
    target: &str,
    source: &str,
    root: bool,
    values: &Values,
) -> Result<()> {
    let source_node = document.nodes[source].clone();
    let mut children_source = source_node.clone();
    {
        let node = document
            .nodes
            .get_mut(target)
            .expect("instance layer exists");
        copy_properties(node, &source_node, root);
        if !root {
            node.kind = source_node.kind;
            node.component_id = source_node.component_id.clone();
        }
        clamp_ranges(node);
    }
    // Layers bound to component properties take the instance's values.
    let mut swapped = None;
    if !root {
        let node = document
            .nodes
            .get_mut(target)
            .expect("instance layer exists");
        for (field, name) in &source_node.property_refs {
            match (field.as_str(), values.get(name)) {
                ("visible", Some(PropertyValue::Boolean(flag)))
                    if !node.overrides.contains("visible") =>
                {
                    node.visible = *flag;
                }
                ("text", Some(PropertyValue::Text(text)))
                    if node.kind == Kind::Text && !node.overrides.contains("text") =>
                {
                    node.text = Some(text.clone());
                    clamp_ranges(node);
                }
                ("componentId", Some(PropertyValue::Text(component)))
                    if node.kind == Kind::Instance
                        && node.component_id.as_ref() != Some(component) =>
                {
                    swapped = Some(component.clone());
                }
                _ => {}
            }
        }
    }
    if let Some(component) = swapped.filter(|component| {
        document
            .nodes
            .get(component)
            .is_some_and(|main| main.kind == Kind::Component)
    }) {
        let main = document.nodes[&component].clone();
        let node = document
            .nodes
            .get_mut(target)
            .expect("instance layer exists");
        let (x, y, visible) = (node.x, node.y, node.visible);
        copy_properties(node, &main, true);
        node.x = x;
        node.y = y;
        node.visible = visible;
        node.component_id = Some(component);
        children_source = main;
    }
    // Inside a nested instance, its own property values apply.
    let nested_values;
    let values = if !root && document.nodes[target].kind == Kind::Instance {
        nested_values = properties_of(document, target);
        &nested_values
    } else {
        values
    };
    let source_node = children_source;
    let mut existing: BTreeMap<String, String> = BTreeMap::new();
    for child in document.nodes[target].children.clone() {
        if let Some(main) = document
            .nodes
            .get(&child)
            .and_then(|node| node.main_id.clone())
        {
            existing.insert(main, child);
        }
    }
    let mut children = Vec::with_capacity(source_node.children.len());
    for source_child in &source_node.children {
        let child_key = key(source_child, &document.nodes[source_child]);
        let child = match existing.remove(&child_key) {
            Some(child) => child,
            None => {
                let id = fresh_id(document, target, &child_key);
                let original = &document.nodes[source_child];
                let mut copy = Node::new(
                    original.kind,
                    original.name.clone(),
                    original.x,
                    original.y,
                    original.width,
                    original.height,
                );
                copy.main_id = Some(child_key);
                document.nodes.insert(id.clone(), copy);
                id
            }
        };
        sync_node(document, &child, source_child, false, values)?;
        children.push(child);
    }
    let mut stale: Vec<String> = existing.into_values().collect();
    while let Some(id) = stale.pop() {
        if let Some(node) = document.nodes.remove(&id) {
            stale.extend(node.children);
        }
    }
    document
        .nodes
        .get_mut(target)
        .expect("instance layer exists")
        .children = children;
    Ok(())
}

/// Record which properties an edit sets on an instance layer, so later syncs keep them.
pub fn record_overrides(node: &mut Node, names: &[&'static str]) {
    if node.kind != Kind::Instance && node.main_id.is_none() {
        return;
    }
    let root = node.main_id.is_none();
    for name in names {
        // A top-level instance owns its position; it is never synchronised, so it is not an override.
        if root && matches!(*name, "x" | "y") {
            continue;
        }
        node.overrides.insert((*name).to_string());
    }
}

/// Record every property an operation changed on an instance layer.
pub fn record_changes(before: &Node, node: &mut Node) {
    if node.kind != Kind::Instance && node.main_id.is_none() {
        return;
    }
    let root = node.main_id.is_none();
    let changed = differing(node, before);
    node.overrides.extend(
        changed
            .into_iter()
            .filter(|name| !(root && matches!(name.as_str(), "x" | "y"))),
    );
}

/// Convert a frame into a main component.
pub fn create_component(document: &mut Document, id: &str) -> Result<()> {
    let node = document
        .nodes
        .get(id)
        .ok_or_else(|| CoreError::invalid("The requested visual layer does not exist."))?;
    if node.kind != Kind::Frame || node.main_id.is_some() {
        return Err(CoreError::invalid(
            "Select a frame outside an instance to create a component.",
        ));
    }
    let nested_component = subtree(document, id)
        .iter()
        .skip(1)
        .any(|layer| document.nodes[layer].kind == Kind::Component);
    let parent_component = ancestors(document, id)
        .iter()
        .any(|layer| document.nodes[layer].kind == Kind::Component);
    if nested_component || parent_component {
        return Err(CoreError::invalid(
            "A main component cannot contain or sit inside another main component.",
        ));
    }
    document.nodes.get_mut(id).expect("checked").kind = Kind::Component;
    Ok(())
}

fn ancestors(document: &Document, id: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = id.to_string();
    while let Some((parent, _)) = document
        .nodes
        .iter()
        .find(|(_, node)| node.children.contains(&current))
    {
        out.push(parent.clone());
        current = parent.clone();
    }
    out
}

/// Clear every override in an instance layer and its descendants.
pub fn reset_overrides(document: &mut Document, id: &str) -> Result<()> {
    let node = document
        .nodes
        .get(id)
        .ok_or_else(|| CoreError::invalid("The requested visual layer does not exist."))?;
    if node.kind != Kind::Instance && node.main_id.is_none() {
        return Err(CoreError::invalid(
            "Select an instance or one of its layers.",
        ));
    }
    for layer in subtree(document, id) {
        document
            .nodes
            .get_mut(&layer)
            .expect("listed")
            .overrides
            .clear();
    }
    Ok(())
}

/// Turn a top-level instance into an ordinary frame with ordinary layers. Nested instances inside it
/// become top-level instances that keep their current values as overrides.
pub fn detach(document: &mut Document, id: &str) -> Result<()> {
    let node = document
        .nodes
        .get(id)
        .ok_or_else(|| CoreError::invalid("The requested visual layer does not exist."))?;
    if node.kind != Kind::Instance || node.main_id.is_some() {
        return Err(CoreError::invalid(
            "Select a top-level instance to detach it.",
        ));
    }
    // Walk the tree; below a nested instance, layers stay linked to that instance's component.
    let mut stack = vec![(id.to_string(), true)];
    while let Some((layer, detaching)) = stack.pop() {
        let children = document.nodes[&layer].children.clone();
        let nested = layer != id && document.nodes[&layer].kind == Kind::Instance;
        if detaching && !nested {
            let node = document.nodes.get_mut(&layer).expect("listed");
            if layer == id {
                node.kind = Kind::Frame;
                node.component_id = None;
            }
            node.main_id = None;
            node.overrides.clear();
            stack.extend(children.into_iter().map(|child| (child, true)));
        } else if detaching && nested {
            // The nested instance becomes a top-level instance of its own component.
            let node = document.nodes.get_mut(&layer).expect("listed");
            node.main_id = None;
            node.overrides = BTreeSet::new();
            freeze_values(document, &layer)?;
        }
    }
    Ok(())
}

/// Mark every property that differs from the main component as overridden, so values survive the next sync.
fn freeze_values(document: &mut Document, instance: &str) -> Result<()> {
    let component = document.nodes[instance]
        .component_id
        .clone()
        .ok_or_else(|| CoreError::invalid("An instance names its main component."))?;
    let mut pairs = vec![(instance.to_string(), component.clone(), true)];
    while let Some((layer, main, root)) = pairs.pop() {
        let (Some(target), Some(source)) = (document.nodes.get(&layer), document.nodes.get(&main))
        else {
            continue;
        };
        let mut names = differing(target, source);
        if root {
            names.remove("x");
            names.remove("y");
        }
        let sources: BTreeMap<String, String> = source
            .children
            .iter()
            .map(|child| (key(child, &document.nodes[child]), child.clone()))
            .collect();
        for child in &target.children {
            if let Some(main_key) = &document.nodes[child].main_id {
                if let Some(source_child) = sources.get(main_key) {
                    pairs.push((child.clone(), source_child.clone(), false));
                }
            }
        }
        document
            .nodes
            .get_mut(&layer)
            .expect("listed")
            .overrides
            .extend(names);
    }
    Ok(())
}

/// Add an instance of a main component.
pub fn instance_node(
    document: &Document,
    component: &str,
    name: Option<String>,
    x: f64,
    y: f64,
) -> Result<Node> {
    let main = document
        .nodes
        .get(component)
        .filter(|node| node.kind == Kind::Component)
        .ok_or_else(|| CoreError::invalid("Choose a main component to place an instance of."))?;
    let mut node = Node::new(
        Kind::Instance,
        name.clone().unwrap_or_else(|| main.name.clone()),
        x,
        y,
        main.width,
        main.height,
    );
    if name.is_some() {
        node.overrides.insert("name".into());
    }
    node.component_id = Some(component.to_string());
    Ok(node)
}

/// True when removing these layers would leave an instance without its main component.
pub fn orphaned_by_removal(document: &Document, removed: &BTreeSet<String>) -> bool {
    document.nodes.iter().any(|(id, node)| {
        !removed.contains(id)
            && node
                .component_id
                .as_ref()
                .is_some_and(|component| removed.contains(component))
    })
}

pub fn subtree_ids(document: &Document, root: &str) -> BTreeSet<String> {
    subtree(document, root).into_iter().collect()
}

/// The default name of a variant: its property values, as in "Size=Large, State=Hover".
pub fn variant_name(variant: &BTreeMap<String, String>) -> String {
    variant
        .iter()
        .map(|(name, value)| format!("{name}={value}"))
        .collect::<Vec<_>>()
        .join(", ")
}

/// Wrap sibling main components in a variant set, giving each a value of a first variant property.
pub fn combine_as_variants(
    document: &mut Document,
    id: &str,
    ids: &[String],
    name: String,
) -> Result<()> {
    crate::scene::validate_id(id)?;
    if document.nodes.contains_key(id) {
        return Err(CoreError::invalid(
            "A visual layer with that ID already exists.",
        ));
    }
    if ids.is_empty() || ids.len() > 256 {
        return Err(CoreError::invalid("Select 1–256 main components."));
    }
    let parent_of = |document: &Document, child: &str| -> Option<String> {
        document
            .nodes
            .iter()
            .find(|(_, node)| node.children.iter().any(|candidate| candidate == child))
            .map(|(parent, _)| parent.clone())
    };
    let page_of = |document: &Document, child: &str| {
        document
            .pages
            .iter()
            .position(|page| page.children.iter().any(|candidate| candidate == child))
    };
    let first_parent = parent_of(document, &ids[0]);
    let first_page = page_of(document, &ids[0]);
    for (index, member) in ids.iter().enumerate() {
        let node = document
            .nodes
            .get(member)
            .ok_or_else(|| CoreError::invalid("The requested visual layer does not exist."))?;
        if node.kind != Kind::Component
            || !node.variant.is_empty()
            || ids[..index].contains(member)
            || parent_of(document, member) != first_parent
            || page_of(document, member) != first_page
        {
            return Err(CoreError::invalid(
                "Combine distinct sibling main components that are not yet variants.",
            ));
        }
    }
    if first_parent
        .as_ref()
        .is_some_and(|parent| document.nodes[parent].kind == Kind::ComponentSet)
    {
        return Err(CoreError::invalid("These components are already variants."));
    }
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    );
    for member in ids {
        let node = &document.nodes[member];
        min_x = min_x.min(node.x);
        min_y = min_y.min(node.y);
        max_x = max_x.max(node.x + node.width);
        max_y = max_y.max(node.y + node.height);
    }
    let padding = 20.0;
    let (x, y) = (min_x - padding, min_y - padding);
    // Members leave their container in paint order; the set takes the place of the top-most one.
    let siblings: &mut Vec<String> = match &first_parent {
        Some(parent) => {
            &mut document
                .nodes
                .get_mut(parent)
                .expect("parent exists")
                .children
        }
        None => &mut document.pages[first_page.expect("on a page")].children,
    };
    let ordered: Vec<String> = siblings
        .iter()
        .filter(|child| ids.contains(child))
        .cloned()
        .collect();
    let top = siblings
        .iter()
        .rposition(|child| ids.contains(child))
        .expect("members exist");
    let position = top + 1 - ordered.len();
    siblings.retain(|child| !ids.contains(child));
    siblings.insert(position, id.to_string());
    for (index, member) in ordered.iter().enumerate() {
        let node = document.nodes.get_mut(member).expect("member exists");
        node.x -= x;
        node.y -= y;
        let value = if index == 0 {
            "Default".to_string()
        } else {
            format!("Variant {}", index + 1)
        };
        node.variant = BTreeMap::from([("Property 1".to_string(), value)]);
        node.name = variant_name(&node.variant);
    }
    let mut set = Node::new(
        Kind::ComponentSet,
        name,
        x,
        y,
        max_x - min_x + 2.0 * padding,
        max_y - min_y + 2.0 * padding,
    );
    set.stroke = Some("#9747ff".into());
    set.stroke_width = 1.0;
    set.dash = vec![10.0, 5.0];
    set.corner_radius = 5.0;
    set.children = ordered;
    document.nodes.insert(id.to_string(), set);
    Ok(())
}

/// Switch an instance to the sibling variant whose values differ only in one property. Instance layers
/// keep their overrides when the new variant has a layer at the same name path.
pub fn set_variant(document: &mut Document, id: &str, property: &str, value: &str) -> Result<()> {
    let instance = document
        .nodes
        .get(id)
        .ok_or_else(|| CoreError::invalid("The requested visual layer does not exist."))?;
    if instance.kind != Kind::Instance {
        return Err(CoreError::invalid(
            "Select an instance to change its variant.",
        ));
    }
    let current = instance
        .component_id
        .clone()
        .expect("an instance names its component");
    let set = document
        .nodes
        .iter()
        .find(|(_, node)| node.kind == Kind::ComponentSet && node.children.contains(&current))
        .map(|(set, _)| set.clone())
        .ok_or_else(|| {
            CoreError::invalid("This instance's component is not part of a variant set.")
        })?;
    let mut wanted = document.nodes[&current].variant.clone();
    if !wanted.contains_key(property) {
        return Err(CoreError::invalid("The variant set has no such property."));
    }
    wanted.insert(property.to_string(), value.to_string());
    let target = document.nodes[&set]
        .children
        .iter()
        .find(|child| document.nodes[*child].variant == wanted)
        .cloned()
        .ok_or_else(|| CoreError::invalid("No variant has that combination of values."))?;
    if target == current {
        return Ok(());
    }
    // Name paths of the old variant's layers, by instance key, and keys of the new variant's layers, by name path.
    let paths = |document: &Document, root: &str| -> Vec<(String, String)> {
        let mut out = Vec::new();
        let mut stack: Vec<(String, String)> = document.nodes[root]
            .children
            .iter()
            .map(|child| (child.clone(), String::new()))
            .collect();
        while let Some((layer, prefix)) = stack.pop() {
            let node = &document.nodes[&layer];
            let path = format!("{prefix}/{}", node.name);
            out.push((key(&layer, node), path.clone()));
            stack.extend(
                node.children
                    .iter()
                    .map(|child| (child.clone(), path.clone())),
            );
        }
        out
    };
    let old_paths: BTreeMap<String, String> = paths(document, &current).into_iter().collect();
    let new_keys: BTreeMap<String, String> = paths(document, &target)
        .into_iter()
        .map(|(key, path)| (path, key))
        .collect();
    for layer in subtree(document, id).into_iter().skip(1) {
        let node = document.nodes.get_mut(&layer).expect("listed");
        if let Some(new_key) = node
            .main_id
            .as_ref()
            .and_then(|old| old_paths.get(old))
            .and_then(|path| new_keys.get(path))
        {
            node.main_id = Some(new_key.clone());
        }
    }
    document.nodes.get_mut(id).expect("checked").component_id = Some(target);
    Ok(())
}

/// Keep only the styled runs that fit an instance layer's (possibly overridden) text.
fn clamp_ranges(node: &mut Node) {
    if node.text_ranges.is_empty() {
        return;
    }
    let length = node.text.as_deref().map_or(0, |text| text.chars().count());
    node.text_ranges.retain_mut(|range| {
        range.end = range.end.min(length);
        range.start < range.end
    });
}
