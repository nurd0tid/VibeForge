//! Stroke placement, joins and caps, blend modes, layer blur, inner shadows and spread, gradient kinds,
//! text spacing and truncation, wrapping auto layout and minimum/maximum sizes.
use serde_json::{json, Value};
use vibeforge_visual_core::handle_request;

fn request(request: Value) -> Value {
    serde_json::from_slice(&handle_request(request.to_string().as_bytes())).unwrap()
}

fn fixture() -> Value {
    json!({
        "version": 1, "revision": 0, "name": "Appearance",
        "pages": [{"id": "p1", "name": "One", "children": ["card", "line"]}],
        "nodes": {
            "card": {"kind": "frame", "name": "Card", "x": 0, "y": 0, "width": 200, "height": 100,
                     "children": ["label", "a", "b", "c"]},
            "label": {"kind": "text", "name": "Label", "x": 10, "y": 10, "width": 80, "height": 20, "text": "Hi"},
            "a": {"kind": "rectangle", "name": "A", "x": 0, "y": 0, "width": 80, "height": 20},
            "b": {"kind": "rectangle", "name": "B", "x": 0, "y": 0, "width": 80, "height": 30},
            "c": {"kind": "rectangle", "name": "C", "x": 0, "y": 0, "width": 80, "height": 10},
            "line": {"kind": "line", "name": "Line", "x": 0, "y": 200, "width": 100, "height": 0, "stroke": "#000000", "strokeWidth": 2}
        }
    })
}

fn apply(document: &Value, revision: u64, operations: Value) -> Value {
    request(json!({
        "protocolVersion": 1, "action": "apply", "document": document,
        "expectedRevision": revision, "operations": operations
    }))
}

fn scene_node<'a>(response: &'a Value, id: &str) -> &'a Value {
    response["scene"]["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|node| node["id"] == id)
        .unwrap()
}

#[test]
fn stroke_options_blend_blur_and_effects_round_trip() {
    let edited = apply(
        &fixture(),
        0,
        json!([
            {"type": "updateNode", "id": "a", "patch": {
                "stroke": "#112233", "strokeWidth": 4, "strokeAlign": "inside", "strokeJoin": "bevel",
                "blendMode": "multiply", "blur": 6,
                "shadows": [
                    {"x": 0, "y": 4, "blur": 8, "color": "#00000040", "spread": 2},
                    {"x": 1, "y": 1, "blur": 2, "color": "#ffffff80", "inner": true}
                ],
                "gradient": {"kind": "radial", "angle": 0, "center": [0.25, 0.75], "radius": [0.5, 0.25],
                             "stops": [{"color": "#ff0000", "position": 0}, {"color": "#0000ff", "position": 1}]}
            }},
            {"type": "updateNode", "id": "line", "patch": {"strokeCap": "square"}},
            {"type": "updateNode", "id": "label", "patch": {"letterSpacing": -0.5, "paragraphSpacing": 8, "maxLines": 2}}
        ]),
    );
    assert_eq!(edited["ok"], true, "{edited}");
    let a = &edited["document"]["nodes"]["a"];
    assert_eq!(a["strokeAlign"], "inside");
    assert_eq!(a["strokeJoin"], "bevel");
    assert_eq!(a["blendMode"], "multiply");
    assert_eq!(a["blur"].as_f64(), Some(6.0));
    assert_eq!(a["shadows"][0]["spread"].as_f64(), Some(2.0));
    assert!(a["shadows"][0].get("inner").is_none());
    assert_eq!(a["shadows"][1]["inner"], true);
    assert_eq!(a["gradient"]["kind"], "radial");
    assert_eq!(a["gradient"]["center"], json!([0.25, 0.75]));
    let scene = scene_node(&edited, "a");
    assert_eq!(scene["strokeAlign"], "inside");
    assert_eq!(scene["blendMode"], "multiply");
    assert_eq!(scene_node(&edited, "line")["strokeCap"], "square");
    let label = scene_node(&edited, "label");
    assert_eq!(label["letterSpacing"].as_f64(), Some(-0.5));
    assert_eq!(label["paragraphSpacing"].as_f64(), Some(8.0));
    assert_eq!(label["maxLines"], 2);
    // Defaults stay out of the file, so older documents keep their bytes.
    let b = &edited["document"]["nodes"]["b"];
    for field in [
        "strokeAlign",
        "strokeJoin",
        "strokeCap",
        "blendMode",
        "blur",
        "minWidth",
    ] {
        assert!(b.get(field).is_none(), "{field}");
    }
    // A linear gradient keeps its old shape.
    let linear = apply(
        &edited["document"],
        1,
        json!([{"type": "updateNode", "id": "b", "patch": {"gradient": {"angle": 90, "stops": [{"color": "#000000", "position": 0}, {"color": "#ffffff", "position": 1}]}}}]),
    );
    assert_eq!(linear["ok"], true, "{linear}");
    assert_eq!(
        linear["document"]["nodes"]["b"]["gradient"],
        json!({"angle": 90.0, "stops": [{"color": "#000000", "position": 0.0}, {"color": "#ffffff", "position": 1.0}]})
    );
    // Clearing the join and cap returns to the legacy defaults.
    let cleared = apply(
        &linear["document"],
        2,
        json!([{"type": "updateNode", "id": "a", "patch": {"strokeJoin": null, "blendMode": "normal", "blur": 0}}]),
    );
    let a = &cleared["document"]["nodes"]["a"];
    assert!(
        a.get("strokeJoin").is_none() && a.get("blendMode").is_none() && a.get("blur").is_none()
    );
}

#[test]
fn rejects_invalid_appearance_options() {
    for op in [
        json!({"id": "a", "patch": {"strokeAlign": "middle"}}),
        json!({"id": "line", "patch": {"strokeAlign": "inside"}}),
        json!({"id": "a", "patch": {"blendMode": "plusDarker"}}),
        json!({"id": "a", "patch": {"blur": -1}}),
        json!({"id": "a", "patch": {"blur": 1001}}),
        json!({"id": "a", "patch": {"letterSpacing": 2}}),
        json!({"id": "label", "patch": {"maxLines": 0}}),
        json!({"id": "label", "patch": {"paragraphSpacing": -1}}),
        json!({"id": "label", "patch": {"shadows": [{"x": 0, "y": 0, "blur": 0, "color": "#000000", "inner": true}]}}),
        json!({"id": "a", "patch": {"shadows": [{"x": 0, "y": 0, "blur": 0, "color": "#000000", "spread": 5000}]}}),
        json!({"id": "a", "patch": {"gradient": {"kind": "radial", "angle": 0, "radius": [0, 1], "stops": [{"color": "#000000", "position": 0}, {"color": "#ffffff", "position": 1}]}}}),
        json!({"id": "a", "patch": {"minWidth": 50, "maxWidth": 40}}),
        json!({"id": "line", "patch": {"minWidth": 50}}),
        json!({"id": "card", "patch": {"layout": {"direction": "vertical", "gap": 0, "wrap": true}}}),
    ] {
        let mut op = op.clone();
        op["type"] = json!("updateNode");
        let response = apply(&fixture(), 0, json!([op]));
        assert_eq!(response["ok"], false, "{op}");
    }
}

#[test]
fn wrapping_layout_breaks_rows_and_hugs_their_height() {
    let edited = apply(
        &fixture(),
        0,
        json!([
            {"type": "updateNode", "id": "card", "patch": {
                "layout": {"direction": "horizontal", "gap": 10, "padding": [5, 5, 5, 5], "wrap": true, "counterGap": 4},
                "verticalSizing": "hug"
            }}
        ]),
    );
    assert_eq!(edited["ok"], true, "{edited}");
    let nodes = &edited["document"]["nodes"];
    // Inner width 190: label (80) + 10 + a (80) = 170 fits, b (80) starts row two, then c (80) fits beside it.
    let at = |id: &str| {
        (
            nodes[id]["x"].as_f64().unwrap(),
            nodes[id]["y"].as_f64().unwrap(),
        )
    };
    assert_eq!(at("label"), (5.0, 5.0));
    assert_eq!(at("a"), (95.0, 5.0));
    assert_eq!(at("b"), (5.0, 5.0 + 20.0 + 4.0));
    assert_eq!(at("c"), (95.0, 29.0));
    // Two rows of 20 and 30, one row gap and the padding.
    assert_eq!(
        nodes["card"]["height"].as_f64(),
        Some(5.0 + 20.0 + 4.0 + 30.0 + 5.0)
    );
    // Narrowing the card puts every child on its own row.
    let narrow = apply(
        &edited["document"],
        1,
        json!([{"type": "updateNode", "id": "card", "patch": {"width": 100}}]),
    );
    let nodes = &narrow["document"]["nodes"];
    assert_eq!(
        nodes["c"]["y"].as_f64(),
        Some(5.0 + 20.0 + 4.0 + 20.0 + 4.0 + 30.0 + 4.0)
    );
    assert_eq!(
        nodes["card"]["height"].as_f64(),
        Some(5.0 + 80.0 + 12.0 + 5.0)
    );
}

#[test]
fn minimum_and_maximum_sizes_clamp_hugging_and_filling() {
    let edited = apply(
        &fixture(),
        0,
        json!([
            {"type": "updateNode", "id": "card", "patch": {
                "layout": {"direction": "vertical", "gap": 0, "padding": [0, 0, 0, 0]},
                "horizontalSizing": "hug", "verticalSizing": "hug", "minWidth": 120, "maxHeight": 60
            }},
            {"type": "updateNode", "id": "a", "patch": {"horizontalSizing": "fill", "maxWidth": 100}}
        ]),
    );
    assert_eq!(edited["ok"], true, "{edited}");
    let nodes = &edited["document"]["nodes"];
    // Hug would give 80 × 80; the minimum width and maximum height win.
    assert_eq!(nodes["card"]["width"].as_f64(), Some(120.0));
    assert_eq!(nodes["card"]["height"].as_f64(), Some(60.0));
    // Fill would give 120; the child's maximum width wins.
    assert_eq!(nodes["a"]["width"].as_f64(), Some(100.0));
    // Removing the limit lets the size follow again.
    let freed = apply(
        &edited["document"],
        1,
        json!([{"type": "updateNode", "id": "card", "patch": {"maxHeight": null}}]),
    );
    assert_eq!(
        freed["document"]["nodes"]["card"]["height"].as_f64(),
        Some(80.0)
    );
}
