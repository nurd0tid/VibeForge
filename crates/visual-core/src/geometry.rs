//! Vector geometry: layer outlines, boolean operations, flattening and stroke outlines.
//!
//! Curves are flattened to polygons for boolean operations and stroke outlines, which run on the iOverlay
//! polygon engine. Flattening a single shape keeps its exact cubic curves.

use crate::model::{
    branch_paths, BooleanOperation, Document, FillRule, Kind, Matrix, Node, PathPoint, StrokeAlign,
    StrokeCap, StrokeJoin,
};
use i_overlay::core::fill_rule::FillRule as OverlayFill;
use i_overlay::core::overlay_rule::OverlayRule;
use i_overlay::float::single::SingleFloatOverlay;
use i_overlay::mesh::float::stroke::offset::StrokeOffset;
use i_overlay::mesh::float::style::{LineCap, LineJoin, StrokeStyle};

pub type Contour = Vec<[f64; 2]>;

const KAPPA: f64 = 0.552_284_749_8;
const CURVE_STEPS: usize = 48;

fn apply(matrix: &Matrix, [x, y]: [f64; 2]) -> [f64; 2] {
    let [a, b, c, d, e, f] = *matrix;
    [a * x + c * y + e, b * x + d * y + f]
}

fn polygon_points(node: &Node) -> Vec<[f64; 2]> {
    let count = usize::from(node.point_count.unwrap_or(3));
    let star = node.kind == Kind::Star;
    let steps = if star { count * 2 } else { count };
    let inner = node.inner_radius.unwrap_or(0.382);
    (0..steps)
        .map(|index| {
            let angle = -std::f64::consts::FRAC_PI_2
                + (index as f64 * 2.0 * std::f64::consts::PI) / steps as f64;
            let radius = if star && index % 2 == 1 { inner } else { 1.0 };
            [
                node.width / 2.0 + angle.cos() * radius * node.width / 2.0,
                node.height / 2.0 + angle.sin() * radius * node.height / 2.0,
            ]
        })
        .collect()
}

fn point(x: f64, y: f64) -> PathPoint {
    PathPoint {
        x,
        y,
        handle_in: None,
        handle_out: None,
    }
}

/// A shape's exact outline as closed cubic paths in its local box, as the renderer draws it.
pub fn exact_paths(document: &Document, node: &Node) -> Vec<Vec<PathPoint>> {
    let (w, h) = (node.width, node.height);
    match node.kind {
        Kind::Ellipse => {
            let (rx, ry, cx, cy) = (w / 2.0, h / 2.0, w / 2.0, h / 2.0);
            let (ox, oy) = (rx * KAPPA, ry * KAPPA);
            vec![vec![
                PathPoint {
                    x: cx + rx,
                    y: cy,
                    handle_in: Some([cx + rx, cy - oy]),
                    handle_out: Some([cx + rx, cy + oy]),
                },
                PathPoint {
                    x: cx,
                    y: cy + ry,
                    handle_in: Some([cx + ox, cy + ry]),
                    handle_out: Some([cx - ox, cy + ry]),
                },
                PathPoint {
                    x: cx - rx,
                    y: cy,
                    handle_in: Some([cx - rx, cy + oy]),
                    handle_out: Some([cx - rx, cy - oy]),
                },
                PathPoint {
                    x: cx,
                    y: cy - ry,
                    handle_in: Some([cx - ox, cy - ry]),
                    handle_out: Some([cx + ox, cy - ry]),
                },
            ]]
        }
        Kind::Polygon | Kind::Star => vec![polygon_points(node)
            .into_iter()
            .map(|[x, y]| point(x, y))
            .collect()],
        Kind::Vector => std::iter::once(node.path.clone())
            .chain(node.contours.iter().cloned())
            .collect(),
        Kind::Boolean => node.contours.clone(),
        Kind::Line => vec![vec![point(0.0, 0.0), point(w, 0.0)]],
        Kind::Group => {
            // A group flattens to every child's outline in the group's box.
            node.children
                .iter()
                .filter_map(|child| document.nodes.get(child))
                .flat_map(|child| {
                    let matrix = child.local_matrix();
                    exact_paths(document, child).into_iter().map(move |path| {
                        path.into_iter()
                            .map(|anchor| PathPoint {
                                x: apply(&matrix, [anchor.x, anchor.y])[0],
                                y: apply(&matrix, [anchor.x, anchor.y])[1],
                                handle_in: anchor.handle_in.map(|handle| apply(&matrix, handle)),
                                handle_out: anchor.handle_out.map(|handle| apply(&matrix, handle)),
                            })
                            .collect()
                    })
                })
                .collect()
        }
        _ => {
            let [tl, tr, br, bl] = node.drawn_radii();
            if tl + tr + br + bl <= 0.0 {
                return vec![vec![
                    point(0.0, 0.0),
                    point(w, 0.0),
                    point(w, h),
                    point(0.0, h),
                ]];
            }
            // Each corner is one anchor, or two with the curve between them.
            let mut path = Vec::with_capacity(8);
            let mut corner = |r: f64, at: [f64; 2], from: [f64; 2], to: [f64; 2]| {
                if r <= 0.0 {
                    path.push(point(at[0], at[1]));
                    return;
                }
                let along = |towards: [f64; 2], distance: f64| {
                    [at[0] + towards[0] * distance, at[1] + towards[1] * distance]
                };
                let (start, end) = (along(from, r), along(to, r));
                path.push(PathPoint {
                    x: start[0],
                    y: start[1],
                    handle_in: None,
                    handle_out: Some(along(from, r * (1.0 - KAPPA))),
                });
                path.push(PathPoint {
                    x: end[0],
                    y: end[1],
                    handle_in: Some(along(to, r * (1.0 - KAPPA))),
                    handle_out: None,
                });
            };
            corner(tl, [0.0, 0.0], [0.0, 1.0], [1.0, 0.0]);
            corner(tr, [w, 0.0], [-1.0, 0.0], [0.0, 1.0]);
            corner(br, [w, h], [0.0, -1.0], [-1.0, 0.0]);
            corner(bl, [0.0, h], [1.0, 0.0], [0.0, -1.0]);
            vec![path]
        }
    }
}

/// A layer's filled area as closed polygons in its local box.
pub fn area(document: &Document, node: &Node) -> Vec<Contour> {
    match node.kind {
        Kind::Line | Kind::Slice => Vec::new(),
        Kind::Group => node
            .children
            .iter()
            .filter_map(|child| document.nodes.get(child))
            .filter(|child| child.visible)
            .flat_map(|child| {
                let matrix = child.local_matrix();
                area(document, child)
                    .into_iter()
                    .map(move |contour| contour.into_iter().map(|p| apply(&matrix, p)).collect())
            })
            .collect(),
        _ => exact_paths(document, node)
            .iter()
            .map(|path| {
                flatten_steps(path, true)
                    .into_iter()
                    .map(|(x, y)| [x, y])
                    .collect::<Contour>()
            })
            .filter(|contour| contour.len() > 2)
            .collect(),
    }
}

/// `flatten` with finer curve steps, for geometry that will be kept.
fn flatten_steps(path: &[PathPoint], closed: bool) -> Vec<(f64, f64)> {
    let mut points = Vec::with_capacity(path.len() * CURVE_STEPS + 1);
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
        for step in 1..=CURVE_STEPS {
            let t = step as f64 / CURVE_STEPS as f64;
            let u = 1.0 - t;
            let (a, b, c, d) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
            points.push((
                a * from.x + b * c1x + c * c2x + d * to.x,
                a * from.y + b * c1y + c * c2y + d * to.y,
            ));
        }
    }
    if closed && points.len() > 1 && points.first() == points.last() {
        points.pop();
    }
    points
}

fn fill_of(rule: Option<FillRule>) -> OverlayFill {
    match rule {
        Some(FillRule::Evenodd) => OverlayFill::EvenOdd,
        _ => OverlayFill::NonZero,
    }
}

fn shapes_to_contours(shapes: Vec<Vec<Contour>>) -> Vec<Contour> {
    shapes
        .into_iter()
        .flatten()
        .filter(|contour| contour.len() > 2)
        .collect()
}

/// Combine operand areas (bottom first) with a boolean operation.
pub fn combine(
    operation: BooleanOperation,
    operands: Vec<(Vec<Contour>, Option<FillRule>)>,
) -> Vec<Contour> {
    let empty: Vec<Contour> = Vec::new();
    let mut normalized = operands.into_iter().map(|(contours, rule)| {
        shapes_to_contours(contours.overlay(&empty, OverlayRule::Subject, fill_of(rule)))
    });
    let Some(first) = normalized.next() else {
        return Vec::new();
    };
    match operation {
        BooleanOperation::Subtract => {
            let rest: Vec<Contour> = normalized.flatten().collect();
            let others = shapes_to_contours(rest.overlay(
                &empty,
                OverlayRule::Subject,
                OverlayFill::NonZero,
            ));
            shapes_to_contours(first.overlay(
                &others,
                OverlayRule::Difference,
                OverlayFill::NonZero,
            ))
        }
        _ => {
            let rule = match operation {
                BooleanOperation::Union => OverlayRule::Union,
                BooleanOperation::Intersect => OverlayRule::Intersect,
                _ => OverlayRule::Xor,
            };
            normalized.fold(first, |acc, next| {
                shapes_to_contours(acc.overlay(&next, rule, OverlayFill::NonZero))
            })
        }
    }
}

/// The combined outline of a boolean layer's visible operands, in its local box.
pub fn boolean_area(document: &Document, node: &Node) -> Vec<Contour> {
    let operation = node.boolean_operation.unwrap_or(BooleanOperation::Union);
    let operands = node
        .children
        .iter()
        .filter_map(|child| document.nodes.get(child))
        .filter(|child| child.visible)
        .map(|child| {
            let matrix = child.local_matrix();
            let contours = area(document, child)
                .into_iter()
                .map(|contour| contour.into_iter().map(|p| apply(&matrix, p)).collect())
                .collect();
            (
                contours,
                if child.kind == Kind::Boolean {
                    None
                } else {
                    child.fill_rule
                },
            )
        })
        .collect();
    combine(operation, operands)
}

/// Bounds of contours as (min x, min y, max x, max y).
pub fn bounds(contours: &[Contour]) -> Option<(f64, f64, f64, f64)> {
    let mut points = contours.iter().flatten().peekable();
    points.peek()?;
    Some(points.fold(
        (
            f64::INFINITY,
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::NEG_INFINITY,
        ),
        |(x0, y0, x1, y1), &[x, y]| (x0.min(x), y0.min(y), x1.max(x), y1.max(y)),
    ))
}

/// Split polylines into the dashes of a dash pattern.
fn dashed(lines: Vec<(Contour, bool)>, pattern: &[f64]) -> Vec<(Contour, bool)> {
    let total: f64 = pattern.iter().sum();
    if pattern.is_empty() || total <= 0.0 {
        return lines;
    }
    let mut out = Vec::new();
    for (mut line, closed) in lines {
        if closed {
            if let Some(&first) = line.first() {
                line.push(first);
            }
        }
        let (mut index, mut left, mut on) = (0usize, pattern[0], true);
        let mut current: Contour = line.first().copied().into_iter().collect();
        for pair in line.windows(2) {
            let [a, b] = [pair[0], pair[1]];
            let mut length = ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)).sqrt();
            let mut start = a;
            while length > 0.0 {
                let step = left.min(length);
                let t = step / length;
                let next = [
                    start[0] + (b[0] - start[0]) * t,
                    start[1] + (b[1] - start[1]) * t,
                ];
                if on {
                    current.push(next);
                }
                length -= step;
                left -= step;
                start = next;
                if left <= 1e-9 {
                    if on && current.len() > 1 {
                        out.push((std::mem::take(&mut current), false));
                    }
                    on = !on;
                    index = (index + 1) % pattern.len();
                    left = pattern[index];
                    current = if on { vec![start] } else { Vec::new() };
                }
            }
        }
        if on && current.len() > 1 {
            out.push((current, false));
        }
    }
    out
}

/// The area a layer's stroke covers, in its local box: alignment, joins, caps and dashes applied.
pub fn stroke_area(document: &Document, node: &Node) -> Vec<Contour> {
    if node.stroke_width <= 0.0 {
        return Vec::new();
    }
    let open = matches!(node.kind, Kind::Line) || (node.kind == Kind::Vector && !node.closed);
    let lines: Vec<(Contour, bool)> = if node.kind == Kind::Line {
        vec![(vec![[0.0, 0.0], [node.width, 0.0]], false)]
    } else if open {
        vec![(
            flatten_steps(&node.path, false)
                .into_iter()
                .map(|(x, y)| [x, y])
                .collect(),
            false,
        )]
    } else {
        area(document, node)
            .into_iter()
            .map(|contour| (contour, true))
            .collect()
    };
    // Branches have no area of their own, so their strokes are always centered.
    let branches: Vec<(Contour, bool)> = branch_paths(&node.path, &node.branches)
        .iter()
        .map(|branch| {
            let line = flatten_steps(branch, false);
            (line.into_iter().map(|(x, y)| [x, y]).collect(), false)
        })
        .collect();
    let lines = dashed(lines, &node.dash);
    let branches = dashed(branches, &node.dash);
    let align = if open {
        StrokeAlign::Center
    } else {
        node.stroke_align
    };
    let width = if align == StrokeAlign::Center {
        node.stroke_width
    } else {
        node.stroke_width * 2.0
    };
    let join = match node.stroke_join {
        Some(StrokeJoin::Miter) => LineJoin::Miter(0.2),
        Some(StrokeJoin::Bevel) => LineJoin::Bevel,
        _ => LineJoin::Round(0.2),
    };
    let dashed = !node.dash.is_empty();
    let cap = match node.stroke_cap {
        Some(StrokeCap::Round) => LineCap::Round(0.2),
        Some(StrokeCap::Square) => LineCap::Square,
        Some(StrokeCap::None) => LineCap::Butt,
        None if dashed || node.kind == Kind::Line => LineCap::Butt,
        None => LineCap::Round(0.2),
    };
    let styled = |width: f64| {
        StrokeStyle::new(width)
            .line_join(join.clone())
            .start_cap(cap.clone())
            .end_cap(cap.clone())
    };
    let style = styled(width);
    let mut pieces: Vec<Contour> = Vec::new();
    for (line, closed) in lines {
        if line.len() < 2 {
            continue;
        }
        pieces.extend(shapes_to_contours(line.stroke(style.clone(), closed)));
    }
    let empty: Vec<Contour> = Vec::new();
    let stroke =
        shapes_to_contours(pieces.overlay(&empty, OverlayRule::Subject, OverlayFill::NonZero));
    let stroke = match align {
        StrokeAlign::Center => stroke,
        StrokeAlign::Inside => {
            let shape = area(document, node);
            shapes_to_contours(stroke.overlay(&shape, OverlayRule::Intersect, OverlayFill::NonZero))
        }
        StrokeAlign::Outside => {
            let shape = area(document, node);
            shapes_to_contours(stroke.overlay(
                &shape,
                OverlayRule::Difference,
                OverlayFill::NonZero,
            ))
        }
    };
    if branches.is_empty() {
        return stroke;
    }
    let centered = styled(node.stroke_width);
    let mut pieces = stroke;
    for (line, _) in branches {
        if line.len() > 1 {
            pieces.extend(shapes_to_contours(line.stroke(centered.clone(), false)));
        }
    }
    shapes_to_contours(pieces.overlay(&empty, OverlayRule::Subject, OverlayFill::NonZero))
}
