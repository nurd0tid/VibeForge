//! Variables: collections of named values with one value per mode, bound to layer properties.
//!
//! A binding names a layer property and a variable. After each transaction the engine resolves every
//! binding with the mode the layer uses for the variable's collection (its own, the nearest ancestor's,
//! the page's, or the collection's first mode) and writes the value into the property, so renderers and
//! exporters read ordinary resolved properties. Aliases resolve with the layer's mode for the aliased
//! variable's own collection.

use crate::model::{Document, Kind, Node, VariableKind, VariableValue, Variables};
use crate::scene::{hex_color, label, validate_id, validate_name};
use crate::{CoreError, Result};
use std::collections::{BTreeMap, BTreeSet};

const MAX_VARIABLES: usize = 5000;
const MAX_ALIAS_DEPTH: usize = 32;

/// Layer properties that can be bound, with the variable kind each takes.
pub const BINDABLE: &[(&str, VariableKind)] = &[
    ("fill", VariableKind::Color),
    ("stroke", VariableKind::Color),
    ("width", VariableKind::Number),
    ("height", VariableKind::Number),
    ("opacity", VariableKind::Number),
    ("cornerRadius", VariableKind::Number),
    ("strokeWidth", VariableKind::Number),
    ("fontSize", VariableKind::Number),
    ("lineHeight", VariableKind::Number),
    ("letterSpacing", VariableKind::Number),
    ("paragraphSpacing", VariableKind::Number),
    ("gap", VariableKind::Number),
    ("paddingTop", VariableKind::Number),
    ("paddingRight", VariableKind::Number),
    ("paddingBottom", VariableKind::Number),
    ("paddingLeft", VariableKind::Number),
    ("text", VariableKind::String),
    ("fontFamily", VariableKind::String),
    ("visible", VariableKind::Boolean),
];

pub fn bindable_kind(property: &str) -> Option<VariableKind> {
    BINDABLE
        .iter()
        .find(|(name, _)| *name == property)
        .map(|(_, kind)| *kind)
}

/// Whether a layer of this kind has the property a binding would set.
pub fn applies_to(node: &Node, property: &str) -> bool {
    let text = node.kind == Kind::Text;
    match property {
        "fill" => !matches!(node.kind, Kind::Line | Kind::Group),
        "stroke" | "strokeWidth" => node.kind != Kind::Group,
        "width" => !matches!(node.kind, Kind::Group | Kind::Vector | Kind::Boolean),
        "height" => !matches!(
            node.kind,
            Kind::Group | Kind::Line | Kind::Vector | Kind::Boolean
        ),
        "opacity" | "visible" => true,
        "cornerRadius" => node.is_frame_like() || node.kind == Kind::Rectangle,
        "fontSize" | "lineHeight" | "letterSpacing" | "paragraphSpacing" | "text"
        | "fontFamily" => text,
        "gap" | "paddingTop" | "paddingRight" | "paddingBottom" | "paddingLeft" => {
            node.is_frame_like()
        }
        _ => false,
    }
}

fn fits(kind: VariableKind, value: &VariableValue) -> bool {
    match (kind, value) {
        (VariableKind::Color, VariableValue::Text(color)) => hex_color(color),
        (VariableKind::Number, VariableValue::Number(number)) => {
            number.is_finite() && number.abs() <= 1e7
        }
        (VariableKind::String, VariableValue::Text(text)) => text.len() <= 65_536,
        (VariableKind::Boolean, VariableValue::Boolean(_)) => true,
        _ => false,
    }
}

pub fn validate(variables: &Variables) -> Result<()> {
    if variables.collections.len() > 256 || variables.variables.len() > MAX_VARIABLES {
        return Err(CoreError::invalid(
            "A design has up to 256 variable collections and 5000 variables.",
        ));
    }
    for (id, collection) in &variables.collections {
        validate_id(id)?;
        validate_name(&collection.name)?;
        let mut ids = BTreeSet::new();
        if collection.modes.is_empty() || collection.modes.len() > 40 {
            return Err(CoreError::invalid(
                "A variable collection has from 1 to 40 modes.",
            ));
        }
        for mode in &collection.modes {
            validate_id(&mode.id)?;
            if !label(&mode.name) || !ids.insert(mode.id.as_str()) {
                return Err(CoreError::invalid(
                    "Modes have unique IDs and names of 1–64 characters.",
                ));
            }
        }
    }
    for (id, variable) in &variables.variables {
        validate_id(id)?;
        validate_name(&variable.name)?;
        let Some(collection) = variables.collections.get(&variable.collection_id) else {
            return Err(CoreError::invalid(
                "A variable belongs to a collection that does not exist.",
            ));
        };
        let modes: BTreeSet<&str> = collection
            .modes
            .iter()
            .map(|mode| mode.id.as_str())
            .collect();
        let keys: BTreeSet<&str> = variable.values.keys().map(String::as_str).collect();
        if modes != keys {
            return Err(CoreError::invalid(
                "A variable has exactly one value for each mode of its collection.",
            ));
        }
        for value in variable.values.values() {
            match value {
                VariableValue::Alias { alias } => {
                    if alias == id
                        || variables
                            .variables
                            .get(alias)
                            .is_none_or(|target| target.kind != variable.kind)
                    {
                        return Err(CoreError::invalid(
                            "A variable aliases another existing variable of the same type.",
                        ));
                    }
                }
                literal if !fits(variable.kind, literal) => {
                    return Err(CoreError::invalid(
                        "A variable value must match its type: a #RRGGBB(AA) color, a number, text or true/false.",
                    ));
                }
                _ => {}
            }
        }
        if variable.scopes.len() > 32
            || variable
                .scopes
                .iter()
                .any(|scope| bindable_kind(scope) != Some(variable.kind))
        {
            return Err(CoreError::invalid(
                "A variable's scopes name properties of its type.",
            ));
        }
    }
    // Aliases must not form a cycle.
    for start in variables.variables.keys() {
        let mut pending = vec![(start.as_str(), 0usize)];
        while let Some((current, depth)) = pending.pop() {
            if depth > MAX_ALIAS_DEPTH {
                return Err(CoreError::invalid(
                    "Variable aliases form a cycle or exceed 32 levels.",
                ));
            }
            for value in variables.variables[current].values.values() {
                if let VariableValue::Alias { alias } = value {
                    if alias == start {
                        return Err(CoreError::invalid(
                            "Variable aliases form a cycle or exceed 32 levels.",
                        ));
                    }
                    pending.push((alias.as_str(), depth + 1));
                }
            }
        }
    }
    Ok(())
}

pub fn validate_bindings(variables: &Variables, node: &Node) -> Result<()> {
    if node.bindings.len() > 32 {
        return Err(CoreError::invalid(
            "A layer has up to 32 variable bindings.",
        ));
    }
    for (property, id) in &node.bindings {
        let Some(kind) = bindable_kind(property) else {
            return Err(CoreError::invalid(
                "A variable binding names a property that cannot use variables.",
            ));
        };
        let Some(variable) = variables.variables.get(id) else {
            return Err(CoreError::invalid(
                "A variable binding names a variable that does not exist.",
            ));
        };
        if variable.kind != kind
            || (!variable.scopes.is_empty()
                && !variable.scopes.iter().any(|scope| scope == property))
        {
            return Err(CoreError::invalid(
                "A variable binding needs a variable of the property's type and scope.",
            ));
        }
    }
    Ok(())
}

/// A value assigned to a variable at prototype run time.
pub fn check_value(variables: &Variables, id: &str, value: &VariableValue) -> Result<()> {
    let variable = variables.variables.get(id).ok_or_else(|| {
        CoreError::invalid("A prototype action names a variable that does not exist.")
    })?;
    let valid = match value {
        VariableValue::Alias { alias } => variables
            .variables
            .get(alias)
            .is_some_and(|target| target.kind == variable.kind),
        literal => fits(variable.kind, literal),
    };
    if !valid {
        return Err(CoreError::invalid(
            "A prototype action sets a variable to a value of its type.",
        ));
    }
    Ok(())
}

/// The literal a variable holds for the given modes, following aliases.
pub fn resolve_value<'a>(
    variables: &'a Variables,
    id: &str,
    modes: &BTreeMap<String, String>,
) -> Option<&'a VariableValue> {
    let mut current = variables.variables.get(id)?;
    for _ in 0..=MAX_ALIAS_DEPTH {
        let collection = variables.collections.get(&current.collection_id)?;
        let mode = modes
            .get(&current.collection_id)
            .filter(|mode| current.values.contains_key(*mode))
            .or_else(|| collection.modes.first().map(|mode| &mode.id))?;
        match current.values.get(mode)? {
            VariableValue::Alias { alias } => current = variables.variables.get(alias)?,
            literal => return Some(literal),
        }
    }
    None
}

/// Drop bindings and modes that refer to removed variables, collections or modes. Values stay as resolved.
pub fn prune(document: &mut Document) {
    let variables = &document.variables;
    let mode_exists = |collection: &String, mode: &String| {
        variables
            .collections
            .get(collection)
            .is_some_and(|found| found.modes.iter().any(|candidate| &candidate.id == mode))
    };
    for page in &mut document.pages {
        page.variable_modes
            .retain(|collection, mode| mode_exists(collection, mode));
    }
    for node in document.nodes.values_mut() {
        node.variable_modes
            .retain(|collection, mode| mode_exists(collection, mode));
        node.bindings.retain(|property, id| {
            variables.variables.get(id).is_some_and(|variable| {
                bindable_kind(property) == Some(variable.kind)
                    && (variable.scopes.is_empty()
                        || variable.scopes.iter().any(|scope| scope == property))
            })
        });
    }
}

/// Write every bound property's resolved value into its layer.
pub fn resolve(document: &mut Document) {
    if document.variables.variables.is_empty() {
        return;
    }
    // Effective modes per layer, from the page down.
    let mut modes_of: BTreeMap<String, BTreeMap<String, String>> = BTreeMap::new();
    let mut stack: Vec<(String, BTreeMap<String, String>)> = Vec::new();
    for page in &document.pages {
        for child in &page.children {
            stack.push((child.clone(), page.variable_modes.clone()));
        }
    }
    while let Some((id, mut modes)) = stack.pop() {
        let Some(node) = document.nodes.get(&id) else {
            continue;
        };
        modes.extend(
            node.variable_modes
                .iter()
                .map(|(collection, mode)| (collection.clone(), mode.clone())),
        );
        for child in &node.children {
            stack.push((child.clone(), modes.clone()));
        }
        if !node.bindings.is_empty() {
            modes_of.insert(id, modes);
        }
    }
    let variables = std::mem::take(&mut document.variables);
    for (id, modes) in modes_of {
        let node = document.nodes.get_mut(&id).expect("listed");
        let bindings = node.bindings.clone();
        for (property, variable) in &bindings {
            if !applies_to(node, property) {
                continue;
            }
            if let Some(value) = resolve_value(&variables, variable, &modes) {
                set(node, property, value);
            }
        }
    }
    document.variables = variables;
}

fn set(node: &mut Node, property: &str, value: &VariableValue) {
    match value {
        VariableValue::Text(text) => match property {
            "fill" => node.fill = Some(text.clone()),
            "stroke" => node.stroke = Some(text.clone()),
            "text" => node.text = Some(text.clone()),
            "fontFamily"
                if !text.trim().is_empty()
                    && text.chars().count() <= 64
                    && !text
                        .chars()
                        .any(|c| c.is_control() || matches!(c, ';' | '{' | '}' | '"' | '\\')) =>
            {
                node.font_family = Some(text.clone());
            }
            _ => {}
        },
        VariableValue::Boolean(flag) => {
            if property == "visible" {
                node.visible = *flag;
            }
        }
        VariableValue::Number(number) => {
            let number = *number;
            let size = number.clamp(0.01, 1e7);
            match property {
                "width" => node.width = size,
                "height" => node.height = size,
                // Opacity variables hold a percentage, as in the reference editor.
                "opacity" => node.opacity = (number / 100.0).clamp(0.0, 1.0),
                "cornerRadius" => {
                    node.corner_radius = number.clamp(0.0, 1e7);
                    node.corner_radii = None;
                }
                "strokeWidth" => node.stroke_width = number.clamp(0.0, 1000.0),
                "fontSize" => node.font_size = Some(number.clamp(1.0, 1000.0)),
                "lineHeight" => node.line_height = Some(number.clamp(0.01, 1000.0)),
                "letterSpacing" => node.letter_spacing = number.clamp(-1000.0, 1000.0),
                "paragraphSpacing" => node.paragraph_spacing = number.clamp(0.0, 1000.0),
                "gap" => {
                    if let Some(layout) = &mut node.layout {
                        layout.gap = number.clamp(-1e7, 1e7);
                    }
                }
                "paddingTop" | "paddingRight" | "paddingBottom" | "paddingLeft" => {
                    if let Some(layout) = &mut node.layout {
                        let index = ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"]
                            .iter()
                            .position(|name| *name == property)
                            .expect("listed");
                        layout.padding[index] = number.clamp(0.0, 1e7);
                    }
                }
                _ => {}
            }
        }
        VariableValue::Alias { .. } => {}
    }
}
