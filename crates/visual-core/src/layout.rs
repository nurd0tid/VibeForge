//! Auto layout: frames, components and instances that stack their children in one direction.
//!
//! Layout runs after every transaction. A first pass, innermost first, sizes containers that hug
//! their contents. A second pass, outermost first, gives fill children their share of the free
//! space and positions every participating child. Hidden children and absolutely positioned
//! children do not take part. Child rotation is not considered: the unrotated box is laid out.

use crate::model::{CounterAlign, Direction, Document, Node, PrimaryAlign, Sizing};

/// Layers in post-order (children before their parent).
fn post_order(document: &Document) -> Vec<String> {
    let mut order = Vec::new();
    let mut stack: Vec<(String, bool)> = document
        .pages
        .iter()
        .flat_map(|page| page.children.iter().rev().map(|id| (id.clone(), false)))
        .collect();
    while let Some((id, visited)) = stack.pop() {
        let Some(node) = document.nodes.get(&id) else {
            continue;
        };
        if visited {
            order.push(id);
            continue;
        }
        stack.push((id.clone(), true));
        stack.extend(
            node.children
                .iter()
                .rev()
                .map(|child| (child.clone(), false)),
        );
    }
    order
}

fn participants(document: &Document, id: &str) -> Vec<String> {
    document.nodes[id]
        .children
        .iter()
        .filter(|child| {
            let node = &document.nodes[*child];
            node.visible && !node.layout_absolute
        })
        .cloned()
        .collect()
}

pub fn relayout(document: &mut Document) {
    let order = post_order(document);
    for id in &order {
        clamp(document.nodes.get_mut(id).expect("listed"));
        hug(document, id);
    }
    for id in order.iter().rev() {
        arrange(document, id);
    }
}

/// Keep a layer within its minimum and maximum width and height.
fn clamp(node: &mut Node) {
    if let Some(min) = node.min_width {
        node.width = node.width.max(min);
    }
    if let Some(max) = node.max_width {
        node.width = node.width.min(max);
    }
    if let Some(min) = node.min_height {
        node.height = node.height.max(min);
    }
    if let Some(max) = node.max_height {
        node.height = node.height.min(max);
    }
}

/// Rows of a wrapping layout: children are placed left to right and start a new row when the next
/// one would pass the inner width. Each row holds at least one child.
fn rows(sizes: &[(f64, f64)], inner: f64, gap: f64) -> Vec<std::ops::Range<usize>> {
    let mut rows = Vec::new();
    let mut start = 0;
    let mut used = 0.0;
    for (index, (width, _)) in sizes.iter().enumerate() {
        if index > start && used + gap + width > inner + 1e-9 {
            rows.push(start..index);
            start = index;
            used = *width;
        } else {
            used += if index > start { gap + width } else { *width };
        }
    }
    if start < sizes.len() {
        rows.push(start..sizes.len());
    }
    rows
}

fn wraps(node: &Node) -> bool {
    node.layout.as_ref().is_some_and(|layout| {
        layout.wrap
            && layout.direction == Direction::Horizontal
            && node.horizontal_sizing != Sizing::Hug
    })
}

fn hug(document: &mut Document, id: &str) {
    let node = &document.nodes[id];
    let Some(layout) = node.layout.clone() else {
        return;
    };
    if node.horizontal_sizing != Sizing::Hug && node.vertical_sizing != Sizing::Hug {
        return;
    }
    let wrapping = wraps(node);
    let own_width = node.width;
    let children = participants(document, id);
    let sizes: Vec<(f64, f64)> = children
        .iter()
        .map(|child| (document.nodes[child].width, document.nodes[child].height))
        .collect();
    let [top, right, bottom, left] = layout.padding;
    let gaps = layout.gap * children.len().saturating_sub(1) as f64;
    let (sum_w, max_w) = sizes
        .iter()
        .fold((0.0, 0.0f64), |(sum, max), (w, _)| (sum + w, max.max(*w)));
    let (sum_h, max_h) = sizes
        .iter()
        .fold((0.0, 0.0f64), |(sum, max), (_, h)| (sum + h, max.max(*h)));
    let (width, height) = match layout.direction {
        Direction::Horizontal if layout.columns.is_some() => {
            let columns = usize::from(layout.columns.unwrap_or(1)).max(1);
            let used = columns as f64;
            let tall: f64 = grid_rows(&sizes, columns).iter().sum();
            let lines = sizes.len().div_ceil(columns);
            (
                max_w * used + layout.gap * (used - 1.0) + left + right,
                tall + layout.counter_gap * lines.saturating_sub(1) as f64 + top + bottom,
            )
        }
        Direction::Horizontal if wrapping => {
            let lines = rows(&sizes, own_width - left - right, layout.gap);
            let tall: f64 = lines
                .iter()
                .map(|line| {
                    sizes[line.clone()]
                        .iter()
                        .fold(0.0f64, |max, (_, h)| max.max(*h))
                })
                .sum();
            let between = layout.counter_gap * lines.len().saturating_sub(1) as f64;
            (own_width, tall + between + top + bottom)
        }
        Direction::Horizontal => (sum_w + gaps + left + right, max_h + top + bottom),
        Direction::Vertical => (max_w + left + right, sum_h + gaps + top + bottom),
    };
    let node = document.nodes.get_mut(id).expect("listed");
    if node.horizontal_sizing == Sizing::Hug {
        node.width = width.max(1.0);
    }
    if node.vertical_sizing == Sizing::Hug {
        node.height = height.max(1.0);
    }
    clamp(node);
}

/// Place the children of a wrapping layout row by row. Children keep their own sizes there: fill sizing
/// does not stretch a child inside a wrapped row.
fn arrange_rows(document: &mut Document, id: &str, children: &[String]) {
    let node = &document.nodes[id];
    let layout = node.layout.clone().expect("wrapping layout");
    let [top, right, _, left] = layout.padding;
    let inner = node.width - left - right;
    let sizes: Vec<(f64, f64)> = children
        .iter()
        .map(|child| (document.nodes[child].width, document.nodes[child].height))
        .collect();
    let mut y = top;
    for line in rows(&sizes, inner, layout.gap) {
        let members = &sizes[line.clone()];
        let tall = members.iter().fold(0.0f64, |max, (_, h)| max.max(*h));
        let used: f64 = members.iter().map(|(w, _)| w).sum();
        let count = members.len();
        let free = inner - used - layout.gap * count.saturating_sub(1) as f64;
        let (mut x, step) = match layout.primary_align {
            PrimaryAlign::Start => (0.0, layout.gap),
            PrimaryAlign::Center => (free / 2.0, layout.gap),
            PrimaryAlign::End => (free, layout.gap),
            PrimaryAlign::SpaceBetween if count > 1 => (0.0, (inner - used) / (count - 1) as f64),
            PrimaryAlign::SpaceBetween => (0.0, 0.0),
        };
        let top_line = children[line.clone()]
            .iter()
            .map(|id| baseline(&document.nodes[id]))
            .fold(0.0f64, f64::max);
        for (index, child) in children[line].iter().enumerate() {
            let (width, height) = members[index];
            let offset = match layout.counter_align {
                CounterAlign::Start => 0.0,
                CounterAlign::Center => (tall - height) / 2.0,
                CounterAlign::End => tall - height,
                CounterAlign::Baseline => top_line - baseline(&document.nodes[child]),
            };
            let node = document.nodes.get_mut(child).expect("listed");
            node.x = left + x;
            node.y = y + offset;
            x += width + step;
        }
        y += tall + layout.counter_gap;
    }
}

/// Height of each row of a grid: its tallest child.
fn grid_rows(sizes: &[(f64, f64)], columns: usize) -> Vec<f64> {
    sizes
        .chunks(columns)
        .map(|row| row.iter().fold(0.0f64, |max, (_, h)| max.max(*h)))
        .collect()
}

/// Place children in equal columns, row by row. Fill children take their cell; others align inside it.
fn arrange_grid(document: &mut Document, id: &str, children: &[String], columns: usize) {
    let node = &document.nodes[id];
    let layout = node.layout.clone().expect("grid layout");
    let [top, right, _, left] = layout.padding;
    let inner = node.width - left - right;
    let cell = ((inner - layout.gap * (columns - 1) as f64) / columns as f64).max(1.0);
    for child in children {
        let node = document.nodes.get_mut(child).expect("listed");
        if node.horizontal_sizing == Sizing::Fill {
            node.width = cell;
            clamp(node);
        }
    }
    // A child that fills its row's height does not set it, unless the whole row fills.
    let sizes: Vec<(f64, f64)> = children
        .iter()
        .enumerate()
        .map(|(index, child)| {
            let node = &document.nodes[child];
            let start = index - index % columns;
            let row = &children[start..(start + columns).min(children.len())];
            let others = row
                .iter()
                .any(|id| document.nodes[id].vertical_sizing != Sizing::Fill);
            let fills = node.vertical_sizing == Sizing::Fill && others;
            (node.width, if fills { 0.0 } else { node.height })
        })
        .collect();
    let mut y = top;
    for (row, tall) in grid_rows(&sizes, columns).into_iter().enumerate() {
        let members: Vec<&String> = children.iter().skip(row * columns).take(columns).collect();
        for (column, child) in members.into_iter().enumerate() {
            let node = document.nodes.get_mut(child).expect("listed");
            if node.vertical_sizing == Sizing::Fill {
                node.height = tall.max(1.0);
                clamp(node);
            }
            let along = match layout.primary_align {
                PrimaryAlign::Start | PrimaryAlign::SpaceBetween => 0.0,
                PrimaryAlign::Center => (cell - node.width) / 2.0,
                PrimaryAlign::End => cell - node.width,
            };
            let across = match layout.counter_align {
                CounterAlign::Start | CounterAlign::Baseline => 0.0,
                CounterAlign::Center => (tall - node.height) / 2.0,
                CounterAlign::End => tall - node.height,
            };
            node.x = left + column as f64 * (cell + layout.gap) + along;
            node.y = y + across;
        }
        y += tall + layout.counter_gap;
    }
}

fn arrange(document: &mut Document, id: &str) {
    let node = &document.nodes[id];
    let Some(layout) = node.layout.clone() else {
        return;
    };
    let (width, height) = (node.width, node.height);
    let children = participants(document, id);
    if children.is_empty() {
        return;
    }
    if let Some(columns) = layout.columns {
        arrange_grid(document, id, &children, usize::from(columns).max(1));
        return;
    }
    if wraps(node) {
        arrange_rows(document, id, &children);
        return;
    }
    let [top, right, bottom, left] = layout.padding;
    let horizontal = layout.direction == Direction::Horizontal;
    let (inner_main, inner_cross) = if horizontal {
        (width - left - right, height - top - bottom)
    } else {
        (height - top - bottom, width - left - right)
    };
    let main_sizing = |node: &crate::model::Node| {
        if horizontal {
            node.horizontal_sizing
        } else {
            node.vertical_sizing
        }
    };
    let cross_sizing = |node: &crate::model::Node| {
        if horizontal {
            node.vertical_sizing
        } else {
            node.horizontal_sizing
        }
    };
    let main_size = |node: &crate::model::Node| if horizontal { node.width } else { node.height };
    let count = children.len();
    let fills = children
        .iter()
        .filter(|child| main_sizing(&document.nodes[*child]) == Sizing::Fill)
        .count();
    let fixed: f64 = children
        .iter()
        .filter(|child| main_sizing(&document.nodes[*child]) != Sizing::Fill)
        .map(|child| main_size(&document.nodes[child]))
        .sum();
    let between = layout.primary_align == PrimaryAlign::SpaceBetween && count > 1;
    let gaps = if between {
        0.0
    } else {
        layout.gap * (count - 1) as f64
    };
    let fill_size = if fills > 0 {
        ((inner_main - fixed - gaps) / fills as f64).max(1.0)
    } else {
        0.0
    };
    // Sizes first, so the free space is known.
    for child in &children {
        let node = document.nodes.get_mut(child).expect("listed");
        if main_sizing(node) == Sizing::Fill {
            if horizontal {
                node.width = fill_size
            } else {
                node.height = fill_size
            }
        }
        if cross_sizing(node) == Sizing::Fill {
            if horizontal {
                node.height = inner_cross.max(1.0)
            } else {
                node.width = inner_cross.max(1.0)
            }
        }
        clamp(node);
    }
    let total: f64 = children
        .iter()
        .map(|child| main_size(&document.nodes[child]))
        .sum::<f64>()
        + gaps;
    let free = inner_main - total;
    let (mut cursor, step) = match layout.primary_align {
        PrimaryAlign::Start => (0.0, layout.gap),
        PrimaryAlign::Center => (free / 2.0, layout.gap),
        PrimaryAlign::End => (free, layout.gap),
        PrimaryAlign::SpaceBetween if count > 1 => (0.0, (inner_main - total) / (count - 1) as f64),
        PrimaryAlign::SpaceBetween => (free / 2.0, 0.0),
    };
    let top_line = if horizontal {
        children
            .iter()
            .map(|id| baseline(&document.nodes[id]))
            .fold(0.0f64, f64::max)
    } else {
        0.0
    };
    for child in &children {
        let child_baseline = baseline(&document.nodes[child]);
        let node = document.nodes.get_mut(child).expect("listed");
        let (main, cross) = if horizontal {
            (node.width, node.height)
        } else {
            (node.height, node.width)
        };
        let offset = match layout.counter_align {
            CounterAlign::Start => 0.0,
            CounterAlign::Center => (inner_cross - cross) / 2.0,
            CounterAlign::End => inner_cross - cross,
            CounterAlign::Baseline if horizontal => top_line - child_baseline,
            CounterAlign::Baseline => 0.0,
        };
        if horizontal {
            node.x = left + cursor;
            node.y = top + offset;
        } else {
            node.x = left + offset;
            node.y = top + cursor;
        }
        cursor += main + step;
    }
}

/// Distance from a layer's top to its first baseline: a text layer's first line is drawn centered on its line
/// height, so its alphabetic baseline sits about 0.35 em below that middle; other layers use their bottom edge.
fn baseline(node: &Node) -> f64 {
    if node.kind == crate::model::Kind::Text {
        let size = node.font_size.unwrap_or(16.0);
        node.line_height.unwrap_or(size * 1.2) / 2.0 + size * 0.35
    } else {
        node.height
    }
}
