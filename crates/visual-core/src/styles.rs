//! Shared paint and text styles: named values that linked layers follow.
//!
//! A layer names its styles (`fillStyle`, `textStyle`); after each transaction the engine writes the style's
//! values into every linked layer, so a layer always carries its resolved paint and text properties. Setting one
//! of those properties directly breaks the link, and a removed style leaves its last values behind.

use crate::model::{Document, Kind, Node, SharedStyle, StyleValue};
use crate::scene::{hex_color, valid_gradient, validate_id, validate_name};
use crate::{CoreError, Result};
use std::collections::BTreeMap;

const MAX_STYLES: usize = 500;

pub fn validate(styles: &BTreeMap<String, SharedStyle>) -> Result<()> {
    if styles.len() > MAX_STYLES {
        return Err(CoreError::invalid("A design has up to 500 shared styles."));
    }
    for (id, style) in styles {
        validate_id(id)?;
        validate_name(&style.name)?;
        let valid = match &style.value {
            StyleValue::Paint { fill, gradient } => {
                (fill.is_some() || gradient.is_some())
                    && fill.as_deref().is_none_or(hex_color)
                    && gradient.as_ref().is_none_or(valid_gradient)
            }
            StyleValue::Text {
                font_family,
                font_weight,
                font_size,
                line_height,
                letter_spacing,
                paragraph_spacing,
            } => {
                font_family
                    .as_deref()
                    .is_none_or(|family| !family.trim().is_empty() && family.len() <= 128)
                    && (1..=1000).contains(font_weight)
                    && font_size.is_finite()
                    && (1.0..=1000.0).contains(font_size)
                    && line_height
                        .is_none_or(|value| value.is_finite() && value > 0.0 && value <= 1000.0)
                    && letter_spacing.is_finite()
                    && letter_spacing.abs() <= 1000.0
                    && paragraph_spacing.is_finite()
                    && (0.0..=1000.0).contains(paragraph_spacing)
            }
        };
        if !valid {
            return Err(CoreError::invalid(
                "A shared style needs a color or gradient, or valid text properties.",
            ));
        }
    }
    Ok(())
}

/// Whether a layer may link a style, by the style's type and the layer's kind.
pub fn check_link(document: &Document, node: &Node) -> Result<()> {
    let paint = node.fill_style.as_ref().is_none_or(|id| {
        match document.styles.get(id).map(|style| &style.value) {
            Some(StyleValue::Paint { gradient, .. }) => {
                !matches!(node.kind, Kind::Group | Kind::Line)
                    && (gradient.is_none() || node.kind != Kind::Text)
            }
            _ => false,
        }
    });
    let text = node.text_style.as_ref().is_none_or(|id| {
        node.kind == Kind::Text
            && matches!(
                document.styles.get(id).map(|style| &style.value),
                Some(StyleValue::Text { .. })
            )
    });
    if paint && text {
        Ok(())
    } else {
        Err(CoreError::invalid(
            "Link an existing paint style to a shape, frame or text, or a text style to text; text takes solid colors.",
        ))
    }
}

/// Write each linked style's values into its layers; links to removed styles are dropped.
pub fn resolve(document: &mut Document) {
    let styles = &document.styles;
    for node in document.nodes.values_mut() {
        match node.fill_style.as_ref().map(|id| styles.get(id)) {
            Some(Some(SharedStyle {
                value: StyleValue::Paint { fill, gradient },
                ..
            })) => {
                node.fill = fill.clone();
                node.gradient = gradient.clone();
            }
            Some(_) => node.fill_style = None,
            None => {}
        }
        match node.text_style.as_ref().map(|id| styles.get(id)) {
            Some(Some(SharedStyle {
                value:
                    StyleValue::Text {
                        font_family,
                        font_weight,
                        font_size,
                        line_height,
                        letter_spacing,
                        paragraph_spacing,
                    },
                ..
            })) => {
                node.font_family = font_family.clone();
                node.font_weight = Some(*font_weight);
                node.font_size = Some(*font_size);
                node.line_height = *line_height;
                node.letter_spacing = *letter_spacing;
                node.paragraph_spacing = *paragraph_spacing;
            }
            Some(_) => node.text_style = None,
            None => {}
        }
    }
}
