//! Boolean operations, flatten, outline stroke, masks, variables and modes, variants and component
//! properties, prototype interactions and styled text ranges.
use serde_json::{json, Value};
use vibeforge_visual_core::handle_request;

fn request(request: Value) -> Value {
    serde_json::from_slice(&handle_request(request.to_string().as_bytes())).unwrap()
}

fn apply(document: &Value, operations: Value) -> Value {
    let revision = document["revision"].as_u64().unwrap();
    request(json!({
        "protocolVersion": 1, "action": "apply", "document": document,
        "expectedRevision": revision, "operations": operations
    }))
}

fn ok(response: Value) -> Value {
    assert_eq!(response["ok"], true, "{response}");
    response
}

fn scene_node<'a>(response: &'a Value, id: &str) -> &'a Value {
    response["scene"]["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|node| node["id"] == id)
        .unwrap_or_else(|| panic!("no scene node {id}"))
}

/// Signed area of every contour of a node (outer boundaries positive, holes negative, as returned).
fn area(node: &Value) -> f64 {
    let mut contours: Vec<&Value> = node["contours"]
        .as_array()
        .map(|all| all.iter().collect())
        .unwrap_or_default();
    if node["kind"] == "vector" {
        contours.insert(0, &node["path"]);
    }
    contours
        .iter()
        .map(|contour| {
            let points: Vec<(f64, f64)> = contour
                .as_array()
                .unwrap()
                .iter()
                .map(|p| (p["x"].as_f64().unwrap(), p["y"].as_f64().unwrap()))
                .collect();
            let mut sum = 0.0;
            for index in 0..points.len() {
                let (a, b) = (points[index], points[(index + 1) % points.len()]);
                sum += a.0 * b.1 - b.0 * a.1;
            }
            sum / 2.0
        })
        .sum::<f64>()
        .abs()
}

fn squares() -> Value {
    json!({
        "version": 1, "revision": 0, "name": "Shapes",
        "pages": [{"id": "p1", "name": "One", "children": ["a", "b", "line"]}],
        "nodes": {
            "a": {"kind": "rectangle", "name": "A", "x": 0, "y": 0, "width": 100, "height": 100, "fill": "#ff0000"},
            "b": {"kind": "rectangle", "name": "B", "x": 50, "y": 50, "width": 100, "height": 100, "fill": "#0000ff"},
            "line": {"kind": "line", "name": "Line", "x": 0, "y": 300, "width": 100, "height": 0, "stroke": "#000000", "strokeWidth": 10}
        }
    })
}

fn boolean(operation: &str) -> Value {
    ok(apply(
        &squares(),
        json!([{"type": "groupNodes", "id": "bool", "ids": ["a", "b"], "name": "Boolean", "operation": operation}]),
    ))
}

#[test]
fn boolean_operations_compute_editable_results() {
    for (operation, expected, x, width) in [
        ("union", 17_500.0, 0.0, 150.0),
        ("subtract", 7_500.0, 0.0, 100.0),
        ("intersect", 2_500.0, 50.0, 50.0),
        ("exclude", 15_000.0, 0.0, 150.0),
    ] {
        let result = boolean(operation);
        let node = &result["document"]["nodes"]["bool"];
        assert_eq!(node["kind"], "boolean");
        assert_eq!(node["booleanOperation"], operation);
        assert!(
            (area(node) - expected).abs() < 1.0,
            "{operation}: {}",
            area(node)
        );
        assert_eq!(node["x"].as_f64(), Some(x), "{operation}");
        assert_eq!(node["width"].as_f64(), Some(width), "{operation}");
        // Operands stay editable children, positioned relative to the result.
        assert_eq!(node["children"], json!(["a", "b"]));
        let scene_operand = scene_node(&result, "b");
        assert_eq!(scene_operand["operand"], true);
        assert_eq!(scene_node(&result, "b")["x"].as_f64(), Some(50.0));
        // The result takes the bottom operand's paint.
        assert_eq!(node["fill"], "#ff0000");
    }
    // Editing an operand recomputes the result; changing the operation does too.
    let union = boolean("union");
    let moved = ok(apply(
        &union["document"],
        json!([{"type": "updateNode", "id": "b", "patch": {"x": 100, "y": 0}}]),
    ));
    assert!((area(&moved["document"]["nodes"]["bool"]) - 20_000.0).abs() < 1.0);
    let changed = ok(apply(
        &union["document"],
        json!([{"type": "updateNode", "id": "bool", "patch": {"booleanOperation": "intersect"}}]),
    ));
    assert!((area(&changed["document"]["nodes"]["bool"]) - 2_500.0).abs() < 1.0);
    // Hit testing follows the result: the subtracted corner is empty.
    let subtract = boolean("subtract");
    let hit = |result: &Value, x: f64, y: f64| {
        request(json!({
        "protocolVersion": 1, "action": "hitTest", "document": result["document"], "pageId": "p1", "point": {"x": x, "y": y}
    }))["hitId"].clone()
    };
    assert_eq!(hit(&subtract, 25.0, 25.0), "bool");
    assert_eq!(hit(&subtract, 75.0, 75.0), Value::Null);
    // Ungrouping releases the operands where they were.
    let released = ok(apply(
        &union["document"],
        json!([{"type": "ungroupNode", "id": "bool"}]),
    ));
    assert_eq!(released["document"]["nodes"]["b"]["x"].as_f64(), Some(50.0));
    assert!(released["document"]["nodes"].get("bool").is_none());
}

#[test]
fn flatten_keeps_curves_and_boolean_results() {
    let shapes = json!({
        "version": 1, "revision": 0, "name": "Flat",
        "pages": [{"id": "p1", "name": "One", "children": ["e", "r"]}],
        "nodes": {
            "e": {"kind": "ellipse", "name": "E", "x": 10, "y": 10, "width": 100, "height": 50, "fill": "#00ff00"},
            "r": {"kind": "rectangle", "name": "R", "x": 0, "y": 100, "width": 80, "height": 40, "cornerRadius": 8, "fill": "#000000"}
        }
    });
    let flat = ok(apply(
        &shapes,
        json!([{"type": "flatten", "id": "e"}, {"type": "flatten", "id": "r"}]),
    ));
    let ellipse = &flat["document"]["nodes"]["e"];
    assert_eq!(ellipse["kind"], "vector");
    assert_eq!(ellipse["closed"], true);
    assert_eq!(ellipse["path"].as_array().unwrap().len(), 4);
    assert!(
        ellipse["path"][0].get("handleOut").is_some(),
        "the ellipse keeps cubic curves"
    );
    assert_eq!(ellipse["fill"], "#00ff00");
    let rect = &flat["document"]["nodes"]["r"];
    assert_eq!(rect["path"].as_array().unwrap().len(), 8);
    assert!(rect.get("cornerRadius").is_none());
    // Flatten a fresh boolean in the same transaction: one vector with the result.
    let merged = ok(apply(
        &squares(),
        json!([
            {"type": "groupNodes", "id": "bool", "ids": ["a", "b"], "name": "Union", "operation": "union"},
            {"type": "flatten", "id": "bool"}
        ]),
    ));
    let vector = &merged["document"]["nodes"]["bool"];
    assert_eq!(vector["kind"], "vector");
    assert!(merged["document"]["nodes"].get("a").is_none());
    assert!((area(vector) - 17_500.0).abs() < 1.0);
    // Resizing a vector scales its compound path too.
    let holed = ok(apply(
        &squares(),
        json!([
            {"type": "groupNodes", "id": "bool", "ids": ["a", "b"], "name": "Exclude", "operation": "exclude"},
            {"type": "flatten", "id": "bool"}
        ]),
    ));
    let resized = ok(apply(
        &holed["document"],
        json!([{"type": "updateNode", "id": "bool", "patch": {"width": 300, "height": 300}}]),
    ));
    assert!((area(&resized["document"]["nodes"]["bool"]) - 60_000.0).abs() < 5.0);
    // Text keeps its structure.
    let text = json!({
        "version": 1, "revision": 0, "name": "T",
        "pages": [{"id": "p1", "name": "One", "children": ["t"]}],
        "nodes": {"t": {"kind": "text", "name": "T", "x": 0, "y": 0, "width": 10, "height": 10, "text": "Hi"}}
    });
    assert_eq!(
        apply(&text, json!([{"type": "flatten", "id": "t"}]))["ok"],
        false
    );
}

#[test]
fn outline_stroke_creates_filled_geometry() {
    let line = ok(apply(
        &squares(),
        json!([{"type": "outlineStroke", "id": "line", "newId": "outlined"}]),
    ));
    let nodes = &line["document"]["nodes"];
    assert!(
        nodes.get("line").is_none(),
        "a stroke-only layer is replaced"
    );
    let outlined = &nodes["outlined"];
    assert_eq!(outlined["kind"], "vector");
    assert_eq!(outlined["fill"], "#000000");
    assert!((area(outlined) - 1_000.0).abs() < 1.0, "{}", area(outlined));
    assert_eq!(outlined["y"].as_f64(), Some(295.0));
    // A filled shape keeps its fill under an outlined inside stroke of the same thickness.
    let framed = ok(apply(
        &squares(),
        json!([
            {"type": "updateNode", "id": "a", "patch": {"stroke": "#00ff00", "strokeWidth": 10, "strokeAlign": "inside"}},
            {"type": "outlineStroke", "id": "a", "newId": "ring"}
        ]),
    ));
    let nodes = &framed["document"]["nodes"];
    assert!(nodes["a"].get("stroke").is_none());
    assert_eq!(nodes["a"]["fill"], "#ff0000");
    assert!(
        (area(&nodes["ring"]) - (10_000.0 - 6_400.0)).abs() < 2.0,
        "{}",
        area(&nodes["ring"])
    );
    assert_eq!(
        framed["document"]["pages"][0]["children"],
        json!(["a", "ring", "b", "line"])
    );
    // Dashes split the outline.
    let dashed = ok(apply(
        &squares(),
        json!([
            {"type": "updateNode", "id": "line", "patch": {"dash": [10, 10]}},
            {"type": "outlineStroke", "id": "line", "newId": "dashes"}
        ]),
    ));
    let dashes = &dashed["document"]["nodes"]["dashes"];
    assert_eq!(dashes["contours"].as_array().unwrap().len() + 1, 5);
    assert!((area(dashes) - 500.0).abs() < 1.0);
}

#[test]
fn masks_clip_the_siblings_above_them() {
    let document = json!({
        "version": 1, "revision": 0, "name": "Mask",
        "pages": [{"id": "p1", "name": "One", "children": ["f"]}],
        "nodes": {
            "f": {"kind": "frame", "name": "F", "x": 0, "y": 0, "width": 200, "height": 200, "children": ["under", "m", "x", "y", "m2", "z"]},
            "under": {"kind": "rectangle", "name": "Under", "x": 0, "y": 0, "width": 10, "height": 10},
            "m": {"kind": "ellipse", "name": "Mask", "x": 0, "y": 0, "width": 100, "height": 100},
            "x": {"kind": "rectangle", "name": "X", "x": 0, "y": 0, "width": 150, "height": 150, "fill": "#ff0000"},
            "y": {"kind": "group", "name": "Y", "x": 0, "y": 0, "width": 1, "height": 1, "children": ["yc"]},
            "yc": {"kind": "rectangle", "name": "YC", "x": 0, "y": 0, "width": 20, "height": 20},
            "m2": {"kind": "rectangle", "name": "Mask 2", "x": 0, "y": 0, "width": 50, "height": 50},
            "z": {"kind": "rectangle", "name": "Z", "x": 0, "y": 0, "width": 150, "height": 150}
        }
    });
    let masked = ok(apply(
        &document,
        json!([{"type": "updateNode", "id": "m", "patch": {"isMask": true}}, {"type": "updateNode", "id": "m2", "patch": {"isMask": true}}]),
    ));
    assert!(scene_node(&masked, "under").get("maskIds").is_none());
    assert!(scene_node(&masked, "m").get("maskIds").is_none());
    assert_eq!(scene_node(&masked, "x")["maskIds"], json!(["m"]));
    assert_eq!(
        scene_node(&masked, "yc")["maskIds"],
        json!(["m"]),
        "descendants inherit the mask"
    );
    assert_eq!(
        scene_node(&masked, "z")["maskIds"],
        json!(["m2"]),
        "the next mask starts a new range"
    );
    assert_eq!(scene_node(&masked, "m")["isMask"], true);
    // Hit testing honours the mask: the corner of X outside the circle is not X.
    let hit = |x: f64, y: f64| {
        request(json!({
        "protocolVersion": 1, "action": "hitTest", "document": masked["document"], "pageId": "p1", "point": {"x": x, "y": y}
    }))["hitId"].clone()
    };
    assert_eq!(hit(120.0, 120.0), "f");
    assert_ne!(hit(60.0, 60.0), "f");
    // A group cannot be a mask.
    assert_eq!(
        apply(
            &document,
            json!([{"type": "updateNode", "id": "y", "patch": {"isMask": true}}])
        )["ok"],
        false
    );
}

fn variables_fixture() -> Value {
    json!({
        "collections": {
            "theme": {"name": "Theme", "modes": [{"id": "light", "name": "Light"}, {"id": "dark", "name": "Dark"}]},
            "base": {"name": "Primitives", "modes": [{"id": "only", "name": "Value"}]}
        },
        "variables": {
            "white": {"name": "white", "collectionId": "base", "kind": "color", "values": {"only": "#ffffff"}},
            "ink": {"name": "ink", "collectionId": "base", "kind": "color", "values": {"only": "#111111"}},
            "surface": {"name": "surface", "collectionId": "theme", "kind": "color",
                        "values": {"light": {"alias": "white"}, "dark": {"alias": "ink"}}},
            "space": {"name": "space/md", "collectionId": "theme", "kind": "number", "values": {"light": 16, "dark": 24}, "scopes": ["width", "gap"]},
            "title": {"name": "title", "collectionId": "theme", "kind": "string", "values": {"light": "Day", "dark": "Night"}},
            "shown": {"name": "shown", "collectionId": "theme", "kind": "boolean", "values": {"light": true, "dark": false}}
        }
    })
}

#[test]
fn variables_resolve_by_mode_and_follow_aliases() {
    let document = json!({
        "version": 1, "revision": 0, "name": "Vars",
        "pages": [{"id": "p1", "name": "One", "children": ["card", "other"]}],
        "nodes": {
            "card": {"kind": "frame", "name": "Card", "x": 0, "y": 0, "width": 100, "height": 100, "children": ["label"]},
            "label": {"kind": "text", "name": "Label", "x": 0, "y": 0, "width": 50, "height": 20, "text": "?"},
            "other": {"kind": "rectangle", "name": "Other", "x": 200, "y": 0, "width": 10, "height": 10}
        }
    });
    let bound = ok(apply(
        &document,
        json!([
            {"type": "setVariables", "variables": variables_fixture()},
            {"type": "bindVariable", "id": "card", "property": "fill", "variableId": "surface"},
            {"type": "bindVariable", "id": "card", "property": "width", "variableId": "space"},
            {"type": "bindVariable", "id": "label", "property": "text", "variableId": "title"},
            {"type": "bindVariable", "id": "other", "property": "visible", "variableId": "shown"},
            {"type": "bindVariable", "id": "other", "property": "fill", "variableId": "surface"}
        ]),
    ));
    let nodes = &bound["document"]["nodes"];
    assert_eq!(nodes["card"]["fill"], "#ffffff");
    assert_eq!(nodes["card"]["width"].as_f64(), Some(16.0));
    assert_eq!(nodes["label"]["text"], "Day");
    // Switching a frame's mode changes it and its descendants, not other layers.
    let dark = ok(apply(
        &bound["document"],
        json!([{"type": "setVariableMode", "id": "card", "collectionId": "theme", "modeId": "dark"}]),
    ));
    let nodes = &dark["document"]["nodes"];
    assert_eq!(nodes["card"]["fill"], "#111111");
    assert_eq!(nodes["card"]["width"].as_f64(), Some(24.0));
    assert_eq!(nodes["label"]["text"], "Night");
    assert_eq!(nodes["other"]["fill"], "#ffffff");
    assert!(nodes["other"].get("visible").is_none(), "still visible");
    // A page mode reaches every layer without its own mode.
    let page_dark = ok(apply(
        &bound["document"],
        json!([{"type": "setVariableMode", "pageId": "p1", "collectionId": "theme", "modeId": "dark"}]),
    ));
    assert_eq!(page_dark["document"]["nodes"]["other"]["visible"], false);
    assert_eq!(
        page_dark["document"]["pages"][0]["variableModes"]["theme"],
        "dark"
    );
    // Editing a variable's value updates bound layers.
    let mut changed = variables_fixture();
    changed["variables"]["white"]["values"]["only"] = json!("#fafafa");
    let edited = ok(apply(
        &bound["document"],
        json!([{"type": "setVariables", "variables": changed}]),
    ));
    assert_eq!(edited["document"]["nodes"]["card"]["fill"], "#fafafa");
    // A literal edit detaches the binding; removing a variable keeps the resolved value.
    let literal = ok(apply(
        &bound["document"],
        json!([{"type": "updateNode", "id": "card", "patch": {"fill": "#123456"}}]),
    ));
    assert!(literal["document"]["nodes"]["card"]["bindings"]
        .get("fill")
        .is_none());
    assert_eq!(
        literal["document"]["nodes"]["card"]["bindings"]["width"],
        "space"
    );
    let mut removed = variables_fixture();
    removed["variables"]
        .as_object_mut()
        .unwrap()
        .remove("title");
    let pruned = ok(apply(
        &bound["document"],
        json!([{"type": "setVariables", "variables": removed}]),
    ));
    assert_eq!(pruned["document"]["nodes"]["label"]["text"], "Day");
    assert!(pruned["document"]["nodes"]["label"]
        .get("bindings")
        .is_none());
    // Scope, type, cycle and mode checks.
    assert_eq!(
        apply(
            &bound["document"],
            json!([{"type": "bindVariable", "id": "card", "property": "cornerRadius", "variableId": "space"}])
        )["ok"],
        false
    );
    assert_eq!(
        apply(
            &bound["document"],
            json!([{"type": "bindVariable", "id": "card", "property": "fill", "variableId": "space"}])
        )["ok"],
        false
    );
    let mut cycle = variables_fixture();
    cycle["variables"]["white"]["values"]["only"] = json!({"alias": "surface"});
    cycle["variables"]["white"]["collectionId"] = json!("base");
    assert_eq!(
        apply(
            &document,
            json!([{"type": "setVariables", "variables": cycle}])
        )["ok"],
        false
    );
    assert_eq!(
        apply(
            &bound["document"],
            json!([{"type": "setVariableMode", "id": "card", "collectionId": "theme", "modeId": "nope"}])
        )["ok"],
        false
    );
}

fn component_doc() -> Value {
    json!({
        "version": 1, "revision": 0, "name": "Kit",
        "pages": [{"id": "p1", "name": "One", "children": ["small", "large", "star", "dot"]}],
        "nodes": {
            "small": {"kind": "component", "name": "Small", "x": 0, "y": 0, "width": 100, "height": 40, "fill": "#ffffff", "children": ["s-label", "s-icon"]},
            "s-label": {"kind": "text", "name": "Label", "x": 4, "y": 4, "width": 80, "height": 20, "text": "Button"},
            "s-icon": {"kind": "instance", "name": "Icon", "componentId": "star", "x": 80, "y": 4, "width": 16, "height": 16},
            "large": {"kind": "component", "name": "Large", "x": 0, "y": 100, "width": 200, "height": 60, "fill": "#eeeeee", "children": ["l-label"]},
            "l-label": {"kind": "text", "name": "Label", "x": 8, "y": 8, "width": 160, "height": 30, "text": "Button"},
            "star": {"kind": "component", "name": "Star", "x": 400, "y": 0, "width": 16, "height": 16, "children": ["star-shape"]},
            "star-shape": {"kind": "star", "name": "Shape", "x": 0, "y": 0, "width": 16, "height": 16, "pointCount": 5, "innerRadius": 0.4},
            "dot": {"kind": "component", "name": "Dot", "x": 450, "y": 0, "width": 16, "height": 16, "children": ["dot-shape"]},
            "dot-shape": {"kind": "ellipse", "name": "Shape", "x": 0, "y": 0, "width": 16, "height": 16}
        }
    })
}

#[test]
fn variant_sets_switch_variants_and_keep_overrides() {
    let combined = ok(apply(
        &component_doc(),
        json!([
            {"type": "combineAsVariants", "id": "set", "ids": ["small", "large"], "name": "Button"},
            {"type": "updateNode", "id": "small", "patch": {"variant": {"Size": "Small"}, "name": "Size=Small"}},
            {"type": "updateNode", "id": "large", "patch": {"variant": {"Size": "Large"}, "name": "Size=Large"}},
            {"type": "addInstance", "id": "btn", "componentId": "small", "pageId": "p1", "x": 600, "y": 0}
        ]),
    ));
    let nodes = &combined["document"]["nodes"];
    assert_eq!(nodes["set"]["kind"], "componentSet");
    assert_eq!(nodes["set"]["children"], json!(["small", "large"]));
    assert_eq!(
        nodes["small"]["name"], "Size=Small",
        "variants are named after their values"
    );
    assert_eq!(nodes["small"]["x"].as_f64(), Some(20.0));
    let label = nodes["btn"]["children"][0].as_str().unwrap().to_string();
    let overridden = ok(apply(
        &combined["document"],
        json!([{"type": "updateNode", "id": label, "patch": {"text": "Buy"}}]),
    ));
    let switched = ok(apply(
        &overridden["document"],
        json!([{"type": "setVariant", "id": "btn", "property": "Size", "value": "Large"}]),
    ));
    let nodes = &switched["document"]["nodes"];
    assert_eq!(nodes["btn"]["componentId"], "large");
    assert_eq!(nodes["btn"]["width"].as_f64(), Some(200.0));
    assert_eq!(nodes["btn"]["children"].as_array().unwrap().len(), 1);
    assert_eq!(
        nodes[&label]["text"], "Buy",
        "the override survives the variant switch"
    );
    assert_eq!(nodes[&label]["mainId"], "l-label");
    assert_eq!(
        apply(
            &switched["document"],
            json!([{"type": "setVariant", "id": "btn", "property": "Size", "value": "Huge"}])
        )["ok"],
        false
    );
    // Duplicating a variant gives it a unique value; equal values are refused.
    let duplicated = ok(apply(
        &combined["document"],
        json!([{"type": "duplicateNode", "id": "large", "newId": "large2"}]),
    ));
    assert_eq!(
        duplicated["document"]["nodes"]["large2"]["variant"]["Size"],
        "Variant 3"
    );
    assert_eq!(
        apply(
            &combined["document"],
            json!([{"type": "updateNode", "id": "large", "patch": {"variant": {"Size": "Small"}}}])
        )["ok"],
        false
    );
}

#[test]
fn component_properties_drive_instance_layers() {
    let document = ok(apply(
        &component_doc(),
        json!([
            {"type": "updateNode", "id": "small", "patch": {"componentProperties": {
                "Label": {"kind": "text", "defaultValue": "Button"},
                "Show icon": {"kind": "boolean", "defaultValue": true},
                "Icon": {"kind": "instanceSwap", "defaultValue": "star"}
            }}},
            {"type": "updateNode", "id": "s-label", "patch": {"propertyRefs": {"text": "Label"}}},
            {"type": "updateNode", "id": "s-icon", "patch": {"propertyRefs": {"visible": "Show icon", "componentId": "Icon"}}},
            {"type": "addInstance", "id": "one", "componentId": "small", "pageId": "p1", "x": 600, "y": 0},
            {"type": "addInstance", "id": "two", "componentId": "small", "pageId": "p1", "x": 600, "y": 100}
        ]),
    ));
    let set = ok(apply(
        &document["document"],
        json!([
            {"type": "updateNode", "id": "two", "patch": {"propertyValues": {"Label": "Checkout", "Show icon": false}}},
            {"type": "updateNode", "id": "one", "patch": {"propertyValues": {"Icon": "dot"}}}
        ]),
    ));
    let nodes = &set["document"]["nodes"];
    let child = |instance: &str, index: usize| {
        nodes[nodes[instance]["children"][index].as_str().unwrap()].clone()
    };
    assert_eq!(child("two", 0)["text"], "Checkout");
    assert_eq!(child("two", 1)["visible"], false);
    assert_eq!(child("one", 0)["text"], "Button");
    assert!(child("one", 1).get("visible").is_none());
    // Instance swap: the nested instance follows the chosen component.
    let icon = child("one", 1);
    assert_eq!(icon["componentId"], "dot");
    let shape = &nodes[icon["children"][0].as_str().unwrap()];
    assert_eq!(shape["kind"], "ellipse");
    assert_eq!(child("two", 1)["componentId"], "star");
    // Only an instance can set values; refs need a fitting layer.
    assert_eq!(
        apply(
            &set["document"],
            json!([{"type": "updateNode", "id": "small", "patch": {"propertyValues": {"Label": "x"}}}])
        )["ok"],
        false
    );
    assert_eq!(
        apply(
            &set["document"],
            json!([{"type": "updateNode", "id": "large", "patch": {"propertyRefs": {"text": "Label"}}}])
        )["ok"],
        false
    );
}

#[test]
fn prototype_interactions_and_flows_validate() {
    let document = json!({
        "version": 1, "revision": 0, "name": "Proto",
        "pages": [{"id": "p1", "name": "One", "children": ["home", "detail"]}],
        "nodes": {
            "home": {"kind": "frame", "name": "Home", "x": 0, "y": 0, "width": 375, "height": 812, "children": ["cta"]},
            "cta": {"kind": "rectangle", "name": "CTA", "x": 10, "y": 10, "width": 100, "height": 40},
            "detail": {"kind": "frame", "name": "Detail", "x": 400, "y": 0, "width": 375, "height": 812}
        }
    });
    let linked = ok(apply(
        &document,
        json!([
            {"type": "updateNode", "id": "cta", "patch": {"reactions": [
                {"trigger": {"type": "click"}, "actions": [{"type": "navigate", "destination": "detail",
                    "transition": {"kind": "slideIn", "duration": 300, "easing": "easeOut", "direction": "left"}}]},
                {"trigger": {"type": "key", "key": "Enter"}, "actions": [{"type": "openUrl", "url": "https://example.com"}]}
            ]}},
            {"type": "updateNode", "id": "detail", "patch": {"overflow": "vertical", "reactions": [
                {"trigger": {"type": "afterDelay", "delay": 1500}, "actions": [{"type": "back"}]}
            ]}},
            {"type": "setFlows", "pageId": "p1", "flows": [{"id": "flow-1", "name": "Flow 1", "startId": "home"}]}
        ]),
    ));
    assert_eq!(
        scene_node(&linked, "cta")["reactions"][0]["actions"][0]["transition"]["kind"],
        "slideIn"
    );
    assert_eq!(
        linked["document"]["pages"][0]["flows"][0]["startId"],
        "home"
    );
    assert_eq!(scene_node(&linked, "detail")["overflow"], "vertical");
    for bad in [
        json!([{"type": "updateNode", "id": "cta", "patch": {"reactions": [{"trigger": {"type": "click"}, "actions": [{"type": "navigate", "destination": "missing"}]}]}}]),
        json!([{"type": "updateNode", "id": "cta", "patch": {"reactions": [{"trigger": {"type": "click"}, "actions": [{"type": "openUrl", "url": "javascript:alert(1)"}]}]}}]),
        json!([{"type": "updateNode", "id": "cta", "patch": {"reactions": [{"trigger": {"type": "click"}, "actions": []}]}}]),
        json!([{"type": "setFlows", "pageId": "p1", "flows": [{"id": "f", "name": "F", "startId": "cta"}]}]),
        json!([{"type": "updateNode", "id": "cta", "patch": {"overflow": "vertical"}}]),
    ] {
        assert_eq!(
            apply(&linked["document"], bad.clone())["ok"],
            false,
            "{bad}"
        );
    }
    // Removing a destination frame removes the connections to it; other interactions stay.
    let removed = ok(apply(
        &linked["document"],
        json!([{"type": "removeNode", "id": "detail"}, {"type": "removeNode", "id": "home"}]),
    ));
    assert!(removed["document"]["pages"][0].get("flows").is_none());
    let kept = ok(apply(
        &linked["document"],
        json!([{"type": "removeNode", "id": "detail"}]),
    ));
    assert_eq!(
        kept["document"]["nodes"]["cta"]["reactions"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn text_ranges_style_runs_and_follow_text_edits() {
    let document = json!({
        "version": 1, "revision": 0, "name": "Text",
        "pages": [{"id": "p1", "name": "One", "children": ["t"]}],
        "nodes": {"t": {"kind": "text", "name": "T", "x": 0, "y": 0, "width": 200, "height": 20, "text": "Hello world"}}
    });
    let styled = ok(apply(
        &document,
        json!([{"type": "updateNode", "id": "t", "patch": {"textRanges": [
            {"start": 0, "end": 5, "fontWeight": 700, "fill": "#ff0000"},
            {"start": 6, "end": 11, "fontSize": 20, "italic": true, "decoration": "underline", "fontFamily": "Inter"}
        ]}}]),
    ));
    assert_eq!(
        scene_node(&styled, "t")["textRanges"][1]["fontSize"].as_f64(),
        Some(20.0)
    );
    let shortened = ok(apply(
        &styled["document"],
        json!([{"type": "updateNode", "id": "t", "patch": {"text": "Hello wo"}}]),
    ));
    let ranges = &shortened["document"]["nodes"]["t"]["textRanges"];
    assert_eq!(ranges[1]["end"], 8);
    for bad in [
        json!([{"start": 3, "end": 2}]),
        json!([{"start": 0, "end": 4}, {"start": 3, "end": 6}]),
        json!([{"start": 0, "end": 40}]),
        json!([{"start": 0, "end": 2, "fontWeight": 750}]),
    ] {
        assert_eq!(
            apply(
                &document,
                json!([{"type": "updateNode", "id": "t", "patch": {"textRanges": bad}}])
            )["ok"],
            false
        );
    }
}

#[test]
fn constraints_follow_a_frame_resize() {
    let doc = json!({
        "version": 1, "revision": 0, "name": "Constraints",
        "pages": [{"id": "p1", "name": "One", "children": ["f"]}],
        "nodes": {
            "f": {"kind": "frame", "name": "F", "x": 0, "y": 0, "width": 200, "height": 100, "children": ["l", "r", "c", "s", "k", "v", "inner"]},
            "l": {"kind": "rectangle", "name": "Left", "x": 10, "y": 10, "width": 20, "height": 20},
            "r": {"kind": "rectangle", "name": "Right", "x": 170, "y": 70, "width": 20, "height": 20, "constraints": {"horizontal": "max", "vertical": "max"}},
            "c": {"kind": "rectangle", "name": "Center", "x": 90, "y": 40, "width": 20, "height": 20, "constraints": {"horizontal": "center", "vertical": "center"}},
            "s": {"kind": "rectangle", "name": "Stretch", "x": 10, "y": 40, "width": 180, "height": 10, "constraints": {"horizontal": "stretch"}},
            "k": {"kind": "rectangle", "name": "Scale", "x": 50, "y": 0, "width": 50, "height": 50, "constraints": {"horizontal": "scale", "vertical": "scale"}},
            "v": {"kind": "vector", "name": "V", "x": 0, "y": 60, "width": 100, "height": 10, "closed": true,
                  "path": [{"x": 0, "y": 0}, {"x": 100, "y": 0}, {"x": 100, "y": 10}], "constraints": {"horizontal": "stretch"}},
            "inner": {"kind": "frame", "name": "Inner", "x": 0, "y": 80, "width": 200, "height": 20, "constraints": {"horizontal": "stretch"}, "children": ["pin"]},
            "pin": {"kind": "rectangle", "name": "Pin", "x": 190, "y": 0, "width": 10, "height": 10, "constraints": {"horizontal": "max"}}
        }
    });
    let response = ok(apply(
        &doc,
        json!([{"type": "updateNode", "id": "f", "patch": {"width": 400, "height": 200}}]),
    ));
    let d = &response["document"]["nodes"];
    let at = |id: &str| {
        [
            d[id]["x"].as_f64().unwrap(),
            d[id]["y"].as_f64().unwrap(),
            d[id]["width"].as_f64().unwrap(),
            d[id]["height"].as_f64().unwrap(),
        ]
    };
    assert_eq!(at("l"), [10.0, 10.0, 20.0, 20.0]);
    assert_eq!(at("r"), [370.0, 170.0, 20.0, 20.0]);
    assert_eq!(at("c"), [190.0, 90.0, 20.0, 20.0]);
    assert_eq!(at("s"), [10.0, 40.0, 380.0, 10.0]);
    assert_eq!(at("k"), [100.0, 0.0, 100.0, 100.0]);
    assert_eq!(at("v")[2], 300.0);
    assert_eq!(
        d["v"]["path"][1]["x"], 300.0,
        "a stretched vector scales its anchors"
    );
    assert_eq!(at("inner")[2], 400.0);
    assert_eq!(
        at("pin")[0],
        390.0,
        "nested frames apply their children's constraints"
    );
    // A frame with auto layout places its children itself.
    let auto = ok(apply(
        &doc,
        json!([
            {"type": "updateNode", "id": "f", "patch": {"layout": {"direction": "horizontal", "gap": 0, "padding": [0, 0, 0, 0], "primaryAlign": "start", "counterAlign": "start"}}},
        ]),
    ));
    let response = ok(apply(
        &auto["document"],
        json!([{"type": "updateNode", "id": "f", "patch": {"width": 900}}]),
    ));
    assert_eq!(response["document"]["nodes"]["s"]["width"], 180.0);
}

#[test]
fn text_case_mask_type_background_blur_and_layout_grids_validate() {
    let doc = json!({
        "version": 1, "revision": 0, "name": "Extras",
        "pages": [{"id": "p1", "name": "One", "children": ["f", "g"]}],
        "nodes": {
            "f": {"kind": "frame", "name": "F", "x": 0, "y": 0, "width": 200, "height": 100, "children": ["t", "m", "r"]},
            "t": {"kind": "text", "name": "T", "x": 0, "y": 0, "width": 100, "height": 20, "text": "hello world"},
            "m": {"kind": "ellipse", "name": "Mask", "x": 0, "y": 0, "width": 50, "height": 50, "fill": "#ffffff80", "isMask": true},
            "r": {"kind": "rectangle", "name": "R", "x": 0, "y": 0, "width": 50, "height": 50, "fill": "#ff0000"},
            "g": {"kind": "group", "name": "G", "x": 300, "y": 0, "width": 10, "height": 10, "children": ["q"]},
            "q": {"kind": "rectangle", "name": "Q", "x": 0, "y": 0, "width": 10, "height": 10}
        }
    });
    let grids = json!([
        {"pattern": "columns", "count": 4, "gutter": 20, "offset": 16, "align": "stretch", "color": "#ff000019"},
        {"pattern": "grid", "size": 8, "color": "#0000ff19", "visible": false}
    ]);
    let response = ok(apply(
        &doc,
        json!([
            {"type": "updateNode", "id": "t", "patch": {"textCase": "title"}},
            {"type": "updateNode", "id": "m", "patch": {"maskType": "luminance"}},
            {"type": "updateNode", "id": "r", "patch": {"backgroundBlur": 12}},
            {"type": "updateNode", "id": "f", "patch": {"layoutGrids": grids}},
        ]),
    ));
    assert_eq!(scene_node(&response, "t")["textCase"], "title");
    assert_eq!(scene_node(&response, "m")["maskType"], "luminance");
    assert_eq!(scene_node(&response, "r")["backgroundBlur"], 12.0);
    assert_eq!(
        scene_node(&response, "f")["layoutGrids"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    // Removing the mask clears its type.
    let unmasked = ok(apply(
        &response["document"],
        json!([{"type": "updateNode", "id": "m", "patch": {"isMask": false}}]),
    ));
    assert!(unmasked["document"]["nodes"]["m"].get("maskType").is_none());
    for (id, patch) in [
        ("r", json!({"textCase": "upper"})),
        ("r", json!({"maskType": "alpha"})),
        ("g", json!({"backgroundBlur": 4})),
        (
            "r",
            json!({"layoutGrids": [{"pattern": "rows", "count": 2, "color": "#000000"}]}),
        ),
        (
            "f",
            json!({"layoutGrids": [{"pattern": "columns", "count": 0, "color": "#000000"}]}),
        ),
        (
            "f",
            json!({"layoutGrids": [{"pattern": "grid", "size": 0, "color": "#000000"}]}),
        ),
        (
            "f",
            json!({"layoutGrids": [{"pattern": "columns", "count": 2, "color": "red"}]}),
        ),
    ] {
        let response = apply(
            &doc,
            json!([{"type": "updateNode", "id": id, "patch": patch}]),
        );
        assert_eq!(response["ok"], false, "{id} {patch} should be refused");
    }
}

#[test]
fn change_to_interactions_lead_to_variants_in_place() {
    let combined = ok(apply(
        &component_doc(),
        json!([
            {"type": "combineAsVariants", "id": "set", "ids": ["small", "large"], "name": "Button"},
            {"type": "updateNode", "id": "small", "patch": {"variant": {"Size": "Small"}}},
            {"type": "updateNode", "id": "large", "patch": {"variant": {"Size": "Large"}}},
            {"type": "updateNode", "id": "small", "patch": {"reactions": [{"trigger": {"type": "hover"}, "actions": [
                {"type": "changeTo", "destination": "large", "transition": {"kind": "smartAnimate", "duration": 250, "easing": "easeOut"}}
            ]}]}},
            {"type": "addInstance", "id": "btn", "componentId": "small", "pageId": "p1", "x": 600, "y": 0}
        ]),
    ));
    assert_eq!(
        scene_node(&combined, "btn")["reactions"][0]["actions"][0]["type"],
        "changeTo",
        "instances carry the main component's interactions"
    );
    // Change to needs a variant of a component set: a plain component or a frame is refused.
    for destination in ["star", "s-label", "missing"] {
        assert_eq!(
            apply(
                &combined["document"],
                json!([{"type": "updateNode", "id": "small", "patch": {"reactions": [
                    {"trigger": {"type": "click"}, "actions": [{"type": "changeTo", "destination": destination}]}
                ]}}])
            )["ok"],
            false,
            "{destination}"
        );
    }
    // Removing the destination variant drops the connection.
    let removed = ok(apply(
        &combined["document"],
        json!([{"type": "removeNode", "id": "large"}]),
    ));
    assert!(removed["document"]["nodes"]["small"]
        .get("reactions")
        .is_none());
}

#[test]
fn baseline_alignment_and_text_resize_modes() {
    let document = json!({
        "version": 1, "revision": 0, "name": "Row",
        "pages": [{"id": "p1", "name": "One", "children": ["row"]}],
        "nodes": {
            "row": {"kind": "frame", "name": "Row", "x": 0, "y": 0, "width": 300, "height": 100, "children": ["big", "small", "box"],
                "layout": {"direction": "horizontal", "gap": 8, "padding": [10, 10, 10, 10], "primaryAlign": "start", "counterAlign": "baseline"}},
            "big": {"kind": "text", "name": "Big", "x": 0, "y": 0, "width": 80, "height": 40, "text": "Big", "fontSize": 32, "lineHeight": 40},
            "small": {"kind": "text", "name": "Small", "x": 0, "y": 0, "width": 40, "height": 16, "text": "small", "fontSize": 12, "lineHeight": 16, "textResize": "autoWidth"},
            "box": {"kind": "rectangle", "name": "Box", "x": 0, "y": 0, "width": 20, "height": 20}
        }
    });
    let laid = ok(apply(
        &document,
        json!([{"type": "updateNode", "id": "row", "patch": {"name": "Row"}}]),
    ));
    // Baselines: big 20 + 11.2 = 31.2, small 8 + 4.2 = 12.2, box 20 (its bottom). The deepest is 31.2.
    let y = |id: &str| scene_node(&laid, id)["y"].as_f64().unwrap();
    assert!((y("big") - 10.0).abs() < 1e-6);
    assert!(
        (y("small") - (10.0 + 31.2 - 12.2)).abs() < 1e-6,
        "{}",
        y("small")
    );
    assert!((y("box") - (10.0 + 31.2 - 20.0)).abs() < 1e-6);
    assert_eq!(scene_node(&laid, "small")["textResize"], "autoWidth");
    // A resize mode belongs to text only.
    assert_eq!(
        apply(
            &laid["document"],
            json!([{"type": "updateNode", "id": "box", "patch": {"textResize": "autoHeight"}}])
        )["ok"],
        false
    );
    let fixed = ok(apply(
        &laid["document"],
        json!([{"type": "updateNode", "id": "small", "patch": {"textResize": null}}]),
    ));
    assert!(scene_node(&fixed, "small").get("textResize").is_none());
}

#[test]
fn ready_for_development_and_annotations() {
    let document = component_doc();
    let marked = ok(apply(
        &document,
        json!([
            {"type": "updateNode", "id": "small", "patch": {"devStatus": "ready", "annotations": ["Use the brand token", "Hit area 44 px"]}}
        ]),
    ));
    assert_eq!(scene_node(&marked, "small")["devStatus"], "ready");
    assert_eq!(
        scene_node(&marked, "small")["annotations"][1],
        "Hit area 44 px"
    );
    // Only frame-like layers carry a status; annotations are bounded and never blank.
    for patch in [
        json!({"id": "s-label", "patch": {"devStatus": "ready"}}),
        json!({"id": "small", "patch": {"annotations": [" "]}}),
        json!({"id": "small", "patch": {"annotations": vec!["note"; 21]}}),
    ] {
        let mut operation = patch.clone();
        operation["type"] = json!("updateNode");
        assert_eq!(
            apply(&marked["document"], json!([operation]))["ok"],
            false,
            "{patch}"
        );
    }
    let done = ok(apply(
        &marked["document"],
        json!([{"type": "updateNode", "id": "small", "patch": {"devStatus": "completed", "annotations": []}}]),
    ));
    assert_eq!(scene_node(&done, "small")["devStatus"], "completed");
    assert!(scene_node(&done, "small").get("annotations").is_none());
}

#[test]
fn shared_styles_link_propagate_and_detach() {
    let document = component_doc();
    let linked = ok(apply(
        &document,
        json!([
            {"type": "setStyle", "id": "brand", "style": {"name": "Brand", "value": {"type": "paint", "fill": "#112233"}}},
            {"type": "setStyle", "id": "title", "style": {"name": "Title", "value": {"type": "text", "fontWeight": 700, "fontSize": 24}}},
            {"type": "updateNode", "id": "small", "patch": {"fillStyle": "brand"}},
            {"type": "updateNode", "id": "s-label", "patch": {"textStyle": "title"}}
        ]),
    ));
    assert_eq!(scene_node(&linked, "small")["fill"], "#112233");
    assert_eq!(scene_node(&linked, "s-label")["fontSize"], 24.0);
    let changed = ok(apply(
        &linked["document"],
        json!([
            {"type": "setStyle", "id": "brand", "style": {"name": "Brand", "value": {"type": "paint", "fill": "#445566"}}}
        ]),
    ));
    assert_eq!(scene_node(&changed, "small")["fill"], "#445566");
    assert_eq!(scene_node(&changed, "small")["fillStyle"], "brand");
    let own = ok(apply(
        &changed["document"],
        json!([
            {"type": "updateNode", "id": "small", "patch": {"fill": "#ffffff"}},
            {"type": "setStyle", "id": "title", "style": null}
        ]),
    ));
    assert!(scene_node(&own, "small").get("fillStyle").is_none());
    assert!(scene_node(&own, "s-label").get("textStyle").is_none());
    assert_eq!(scene_node(&own, "s-label")["fontSize"], 24.0);
    // Wrong types, missing styles and invalid values are refused.
    for operation in [
        json!({"type": "updateNode", "id": "s-label", "patch": {"textStyle": "brand"}}),
        json!({"type": "updateNode", "id": "small", "patch": {"fillStyle": "missing"}}),
        json!({"type": "setStyle", "id": "bad", "style": {"name": "Bad", "value": {"type": "paint", "fill": "red"}}}),
    ] {
        assert_eq!(
            apply(&linked["document"], json!([operation]))["ok"],
            false,
            "{operation}"
        );
    }
}

#[test]
fn stacked_fills_guides_and_grid_layout() {
    let mut operations = vec![
        json!({"type": "addNode", "id": "grid", "pageId": "p1", "kind": "frame", "name": "Grid", "x": 0, "y": 0, "width": 320, "height": 200}),
        json!({"type": "updateNode", "id": "grid", "patch": {"extraFills": [{"fill": "#ff000080"}, {"gradient": {"angle": 0, "stops": [{"color": "#000000", "position": 0}, {"color": "#ffffff", "position": 1}]}, "hidden": true}]}}),
        json!({"type": "setGuides", "pageId": "p1", "guides": [{"axis": "x", "position": 100}, {"axis": "y", "position": -20.5}]}),
    ];
    for index in 0..5 {
        operations.push(json!({"type": "addNode", "id": format!("c{index}"), "pageId": "p1", "parentId": "grid", "kind": "rectangle", "name": "Cell", "x": 0, "y": 0, "width": 40, "height": 30 + index * 10}));
    }
    operations.push(json!({"type": "updateNode", "id": "grid", "patch": {"verticalSizing": "hug", "layout": {"direction": "horizontal", "columns": 3, "gap": 10, "counterGap": 20, "padding": [5, 10, 5, 10]}}}));
    operations.push(json!({"type": "updateNode", "id": "c1", "patch": {"horizontalSizing": "fill", "verticalSizing": "fill"}}));
    let document = component_doc();
    let view = ok(apply(&document, json!(operations)));
    // Three columns of (320 - 20 - 20) / 3; rows are as tall as their tallest child (50 and 70).
    let cell = 280.0 / 3.0;
    let at = |id: &str, key: &str| scene_node(&view, id)[key].as_f64().unwrap();
    assert!((at("c1", "x") - (10.0 + cell + 10.0)).abs() < 1e-9);
    assert!((at("c1", "width") - cell).abs() < 1e-9);
    assert_eq!(at("c1", "height"), 50.0);
    assert_eq!((at("c3", "x"), at("c3", "y")), (10.0, 75.0));
    assert_eq!(at("grid", "height"), 5.0 + 50.0 + 20.0 + 70.0 + 5.0);
    assert_eq!(
        scene_node(&view, "grid")["extraFills"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let page = &view["document"]["pages"][0];
    assert_eq!(page["guides"][1]["position"], -20.5);
    for patch in [
        json!({"extraFills": [{}]}),
        json!({"imageCrop": {"zoom": 2, "x": 0.5, "y": 0.5}}),
        json!({"layout": {"direction": "vertical", "columns": 2}}),
    ] {
        let operation = json!({"type": "updateNode", "id": "grid", "patch": patch});
        let result = apply(&view["document"], json!([operation]));
        // A crop without an image is dropped rather than stored.
        if operation["patch"].get("imageCrop").is_some() {
            assert!(scene_node(&ok(result), "grid").get("imageCrop").is_none());
        } else {
            assert_eq!(result["ok"], false, "{operation}");
        }
    }
}

#[test]
fn text_runs_along_a_path_of_its_own() {
    let document = json!({
        "version": 1, "revision": 0, "name": "Path",
        "pages": [{"id": "p1", "name": "One", "children": ["t"]}],
        "nodes": {"t": {"kind": "text", "name": "T", "x": 0, "y": 0, "width": 100, "height": 50, "text": "around"}}
    });
    let path = json!([{"x": 0, "y": 50}, {"x": 50, "y": 0, "handleIn": [20, 0], "handleOut": [80, 0]}, {"x": 100, "y": 50}]);
    let placed = ok(apply(
        &document,
        json!([{"type": "updateNode", "id": "t", "patch": {"path": path, "textPath": {"start": 0.25}}}]),
    ));
    assert_eq!(scene_node(&placed, "t")["textPath"], json!({"start": 0.25}));
    // Resizing scales the path with the box.
    let wide = ok(apply(
        &placed["document"],
        json!([{"type": "updateNode", "id": "t", "patch": {"width": 200}}]),
    ));
    assert_eq!(
        scene_node(&wide, "t")["path"][1]["handleOut"],
        json!([160.0, 0.0])
    );
    // Taking the text off the path removes both.
    let plain = ok(apply(
        &wide["document"],
        json!([{"type": "updateNode", "id": "t", "patch": {"textPath": null}}]),
    ));
    assert!(scene_node(&plain, "t").get("textPath").is_none());
    assert_eq!(plain["document"]["nodes"]["t"].get("path"), None);
    for patch in [
        json!({"textPath": {"start": 0}}),
        json!({"path": path, "textPath": {"start": 2}}),
        json!({"path": path}),
        json!({"path": path, "textPath": {}, "textResize": "autoWidth"}),
    ] {
        let refused = apply(
            &document,
            json!([{"type": "updateNode", "id": "t", "patch": patch}]),
        );
        assert_eq!(refused["ok"], false);
    }
}

#[test]
fn a_snapshot_put_together_by_hand_is_settled_on_request() {
    let document = component_doc();
    let placed = ok(apply(
        &document,
        json!([{"type": "addInstance", "id": "use", "componentId": "star", "pageId": "p1", "parentId": null, "x": 0, "y": 0}]),
    ));
    let mut snapshot = placed["document"].clone();
    snapshot["nodes"]["star"]["cornerRadius"] = json!(7);
    let restore = |settle: bool| {
        ok(request(json!({
            "protocolVersion": 1, "action": "restore", "document": placed["document"], "snapshot": snapshot,
            "expectedRevision": placed["document"]["revision"], "settle": settle
        })))
    };
    assert_eq!(
        scene_node(&restore(false), "use")["cornerRadius"],
        json!(0.0)
    );
    assert_eq!(
        scene_node(&restore(true), "use")["cornerRadius"],
        json!(7.0)
    );
}

#[test]
fn a_vector_network_branches_off_an_anchor() {
    let document = json!({
        "version": 1, "revision": 0, "name": "Net",
        "pages": [{"id": "p1", "name": "One", "children": ["v"]}],
        "nodes": {"v": {"kind": "vector", "name": "V", "x": 0, "y": 0, "width": 100, "height": 100, "stroke": "#ffffff", "strokeWidth": 2,
            "path": [{"x": 0, "y": 0}, {"x": 50, "y": 0}, {"x": 100, "y": 0}]}}
    });
    let update = |document: &Value, patch: Value| {
        apply(
            document,
            json!([{"type": "updateNode", "id": "v", "patch": patch}]),
        )
    };
    let hit = |document: &Value, x: f64, y: f64| {
        let response = ok(request(
            json!({"protocolVersion": 1, "action": "hitTest", "document": document, "pageId": "p1", "point": {"x": x, "y": y}}),
        ));
        response["hitId"] == json!("v")
    };
    assert!(!hit(&document, 50.0, 40.0));
    // Down from the middle anchor (1), then from the new anchor (3) back to the last one (2).
    let branched = ok(update(
        &document,
        json!({"branches": [{"from": 1, "points": [{"x": 50, "y": 100}]}, {"from": 3, "to": 2}]}),
    ));
    assert_eq!(scene_node(&branched, "v")["branches"][1]["from"], json!(3));
    assert!(hit(&branched["document"], 50.0, 40.0), "the branch is hit");
    assert!(
        hit(&branched["document"], 75.0, 50.0),
        "and the segment that joins back"
    );
    assert!(!hit(&branched["document"], 20.0, 60.0));
    let wide = ok(update(&branched["document"], json!({"width": 200})));
    assert_eq!(
        wide["document"]["nodes"]["v"]["branches"][0]["points"][0]["x"],
        json!(100.0)
    );
    for branches in [
        json!([{"from": 9, "points": [{"x": 1, "y": 1}]}]),
        json!([{"from": 1}]),
        json!([{"from": 1, "to": 1}]),
        json!([{"from": 1, "points": [{"x": 900, "y": 1}]}]),
        json!([{"from": 1, "points": [{"x": 50, "y": 9}], "toHandle": [1, 1]}]),
    ] {
        assert_eq!(
            update(&document, json!({"branches": branches}))["ok"],
            json!(false)
        );
    }
    // A branch between two anchors curves with handles of its own, kept as offsets and scaled with the box.
    let curved = ok(update(
        &document,
        json!({"branches": [{"from": 0, "to": 2, "fromHandle": [10, 40], "toHandle": [-10, 40]}]}),
    ));
    assert!(hit(&curved["document"], 50.0, 30.0), "the curve is hit");
    assert!(!hit(&curved["document"], 50.0, 12.0));
    let wide = ok(update(&curved["document"], json!({"width": 200})));
    let branch = &wide["document"]["nodes"]["v"]["branches"][0];
    assert_eq!(branch["fromHandle"], json!([20.0, 40.0]));
    assert_eq!(branch["toHandle"], json!([-20.0, 40.0]));
    let flat = apply(
        &branched["document"],
        json!([{"type": "flatten", "id": "v"}]),
    );
    assert!(flat["error"]["message"]
        .as_str()
        .unwrap()
        .contains("Outline stroke"));
    let outlined = ok(apply(
        &branched["document"],
        json!([{"type": "outlineStroke", "id": "v", "newId": "o"}]),
    ));
    let outline = outlined["document"]["nodes"]["o"].clone();
    assert_eq!(
        outline["height"].as_f64().map(|height| height > 100.0),
        Some(true),
        "the outline covers the branches: {outline}"
    );
}

#[test]
fn corners_are_independent_clamp_together_and_scale_with_the_layer() {
    let document = json!({
        "version": 1, "revision": 0, "name": "Corners",
        "pages": [{"id": "p1", "name": "One", "children": ["r"]}],
        "nodes": {"r": {"kind": "rectangle", "name": "R", "x": 0, "y": 0, "width": 100, "height": 50, "fill": "#ffffff", "cornerRadius": 4}}
    });
    let update = |document: &Value, patch: Value| {
        apply(
            document,
            json!([{"type": "updateNode", "id": "r", "patch": patch}]),
        )
    };
    let one = ok(update(&document, json!({"cornerRadii": [20, 4, 4, 4]})));
    assert_eq!(
        scene_node(&one, "r")["cornerRadii"],
        json!([20.0, 4.0, 4.0, 4.0])
    );
    // 40 + 40 does not fit along the 50 high side: every radius shrinks by 50/80.
    let clamped = ok(update(&document, json!({"cornerRadii": [40, 0, 0, 40]})));
    let flat = ok(apply(
        &clamped["document"],
        json!([{"type": "flatten", "id": "r"}]),
    ));
    let path = &flat["document"]["nodes"]["r"]["path"];
    assert_eq!(path[0]["y"], json!(25.0), "{path}");
    assert_eq!(
        path.as_array().unwrap().len(),
        6,
        "two round and two square corners"
    );
    let uniform = ok(update(&one["document"], json!({"cornerRadius": 8})));
    assert!(
        uniform["document"]["nodes"]["r"]["cornerRadii"].is_null(),
        "one radius replaces them"
    );
    assert_eq!(
        update(&document, json!({"cornerRadii": [-1, 0, 0, 0]}))["ok"],
        json!(false)
    );

    let scaled = ok(apply(
        &one["document"],
        json!([{"type": "scaleNode", "id": "r", "factor": 2}]),
    ));
    let node = &scaled["document"]["nodes"]["r"];
    assert_eq!(
        (&node["width"], &node["cornerRadii"]),
        (&json!(200.0), &json!([40.0, 8.0, 8.0, 8.0]))
    );
    assert_eq!(
        apply(
            &one["document"],
            json!([{"type": "scaleNode", "id": "r", "factor": 0}])
        )["ok"],
        json!(false)
    );
}

#[test]
fn scaling_a_frame_scales_everything_in_it() {
    let document = json!({
        "version": 1, "revision": 0, "name": "Scale",
        "pages": [{"id": "p1", "name": "One", "children": ["f"]}],
        "nodes": {
            "f": {"kind": "frame", "name": "F", "x": 10, "y": 10, "width": 100, "height": 60, "children": ["t", "v"],
                "layout": {"direction": "horizontal", "gap": 10, "padding": [5, 5, 5, 5]}},
            "t": {"kind": "text", "name": "T", "x": 5, "y": 5, "width": 30, "height": 20, "text": "Hi", "textRanges": [{"start": 0, "end": 1, "fontSize": 20}]},
            "v": {"kind": "vector", "name": "V", "x": 45, "y": 5, "width": 20, "height": 20, "stroke": "#ffffff", "strokeWidth": 2, "path": [{"x": 0, "y": 0}, {"x": 20, "y": 20}]}
        }
    });
    let scaled = ok(apply(
        &document,
        json!([{"type": "scaleNode", "id": "f", "factor": 1.5}]),
    ));
    let nodes = &scaled["document"]["nodes"];
    assert_eq!(
        (
            &nodes["f"]["x"],
            &nodes["f"]["width"],
            &nodes["f"]["layout"]["gap"]
        ),
        (&json!(10.0), &json!(150.0), &json!(15.0))
    );
    assert_eq!(
        (
            &nodes["t"]["x"],
            &nodes["t"]["fontSize"],
            &nodes["t"]["textRanges"][0]["fontSize"]
        ),
        (&json!(7.5), &json!(24.0), &json!(30.0))
    );
    assert_eq!(
        (
            &nodes["v"]["x"],
            &nodes["v"]["strokeWidth"],
            &nodes["v"]["path"][1]["x"]
        ),
        (&json!(67.5), &json!(3.0), &json!(30.0))
    );
}

#[test]
fn a_slice_marks_an_area_without_paint() {
    let document = json!({"version": 1, "revision": 0, "name": "S", "pages": [{"id": "p1", "name": "One", "children": []}], "nodes": {}});
    let added = ok(apply(
        &document,
        json!([{"type": "addNode", "id": "s", "pageId": "p1", "kind": "slice", "name": "Slice", "x": 0, "y": 0, "width": 50, "height": 50}]),
    ));
    let hit = |x: f64| {
        ok(request(json!({"protocolVersion": 1, "action": "hitTest", "document": added["document"], "pageId": "p1", "point": {"x": x, "y": 25}})))["hitId"].clone()
    };
    assert_eq!((hit(1.0), hit(25.0)), (json!("s"), Value::Null));
    assert_eq!(
        apply(
            &added["document"],
            json!([{"type": "updateNode", "id": "s", "patch": {"fill": "#ffffff"}}])
        )["ok"],
        json!(false)
    );
}
