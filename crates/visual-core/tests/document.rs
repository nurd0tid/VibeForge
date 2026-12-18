use serde_json::{json, Value};
use std::io::Write;
use std::process::{Command, Stdio};
use vibeforge_visual_core::{handle_request, MAX_REQUEST_BYTES};

const OVERLAP: &str = include_str!("fixtures/overlap.json");
const ROUTES: &str = include_str!("fixtures/routes.json");

fn request(request: Value) -> Value {
    let result = handle_request(request.to_string().as_bytes());
    serde_json::from_slice(&result).unwrap()
}

fn fixture(data: &str) -> Value {
    serde_json::from_str(data).unwrap()
}

#[test]
fn builds_stable_absolute_scene_in_paint_order_from_a_nested_document() {
    let document = fixture(OVERLAP);
    let response =
        request(json!({ "protocolVersion": 1, "action": "inspect", "document": document }));
    assert_eq!(response["ok"], true, "{response}");
    assert_eq!(response["document"]["pages"], document["pages"]);
    assert_eq!(
        response["document"]["nodes"]["base"]["width"].as_f64(),
        Some(100.0)
    );
    let layer = &response["scene"]["nodes"];
    let ids: Vec<_> = layer
        .as_array()
        .unwrap()
        .iter()
        .map(|node| node["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["poster", "base", "mark", "caption"]);
    assert_eq!(layer[1]["x"].as_f64(), Some(48.0));
    assert_eq!(layer[1]["y"].as_f64(), Some(-12.0));
    assert_eq!(layer[1]["parentId"], "poster");
    assert_eq!(layer[3]["text"], "حروف · 日本語 · 👋");
}

#[test]
fn preserves_opaque_extension_bytes_through_asset_and_application_round_trip() {
    let input = format!(r#"{{"protocolVersion":1,"action":"inspect","document":{ROUTES}}}"#);
    let output = String::from_utf8(handle_request(input.as_bytes())).unwrap();
    let response: Value = serde_json::from_str(&output).unwrap();
    assert_eq!(response["ok"], true, "{response}");
    assert_eq!(
        response["document"]["application"]["startRouteId"],
        "homepage"
    );
    assert_eq!(response["scene"]["nodes"][0]["assetId"], "cover-art");
    assert!(output.contains(r#"{"x-u":1.25e+1, "data": [ 1,    2 ], "label":"\u4e16"}"#));
    let edit = request(json!({
        "protocolVersion": 1, "action": "apply", "documentJson": ROUTES, "includeDocumentJson": true,
        "expectedRevision": 7, "operations": [{"type":"renameDocument","name":"Updated catalog"}]
    }));
    let archived = edit["documentJson"].as_str().unwrap();
    assert!(archived.contains(r#"{"x-u":1.25e+1, "data": [ 1,    2 ], "label":"\u4e16"}"#));
    assert_eq!(fixture(archived)["name"], "Updated catalog");
}

#[test]
fn applies_and_reverses_related_edits_with_monotonic_revisions() {
    let original =
        request(json!({ "protocolVersion": 1, "action": "inspect", "documentJson": OVERLAP }))
            ["document"]
            .clone();
    let response = request(json!({
        "protocolVersion": 1, "action": "apply", "document": original, "expectedRevision": 17,
        "operations": [
            {"type": "updateNode", "id": "mark", "patch": {"fill": null, "x": 12}},
            {"type": "moveNode", "id": "base", "pageId": "archive", "index": 0},
            {"type": "renamePage", "id": "archive", "name": "Working copies"}
        ]
    }));
    assert_eq!(response["ok"], true, "{response}");
    let result = &response["document"];
    assert_eq!(result["revision"], 18);
    assert_eq!(result["pages"][1]["children"], json!(["base"]));
    assert!(result["nodes"]["mark"].get("fill").is_none());
    assert_eq!(result["nodes"]["caption"], original["nodes"]["caption"]);
    let undone = request(json!({
        "protocolVersion": 1, "action": "restore", "document": result, "expectedRevision": 18,
        "snapshot": original
    }));
    assert_eq!(undone["ok"], true, "{undone}");
    assert_eq!(undone["document"]["revision"], 19);
    assert_eq!(undone["document"]["nodes"], original["nodes"]);
    let redone = request(json!({
        "protocolVersion": 1, "action": "restore", "document": undone["document"], "expectedRevision": 19,
        "snapshot": result
    }));
    assert_eq!(redone["ok"], true, "{redone}");
    assert_eq!(redone["document"]["revision"], 20);
    assert_eq!(redone["document"]["pages"], result["pages"]);
}

#[test]
fn rejects_stale_revision_and_an_entire_invalid_transaction() {
    let document = fixture(OVERLAP);
    let request_for = |revision, operations| {
        request(json!({
            "protocolVersion": 1, "action": "apply", "document": document,
            "expectedRevision": revision, "operations": operations
        }))
    };
    let stale = request_for(16, json!([{"type":"removeNode","id":"mark"}]));
    assert_eq!(stale["error"]["code"], "revisionConflict");
    let invalid = request_for(
        17,
        json!([
            {"type":"removeNode","id":"mark"},
            {"type":"updateNode","id":"base","patch":{"width":0}}
        ]),
    );
    assert_eq!(invalid["error"]["code"], "invalidDocument");
    assert!(invalid.get("document").is_none());
    let cycle = request_for(
        17,
        json!([
            {"type":"addNode","id":"child-frame","pageId":"page-1","parentId":"poster","kind":"frame","name":"Child frame","x":0,"y":0,"width":50,"height":50},
            {"type":"moveNode","id":"poster","pageId":"page-1","parentId":"child-frame"}
        ]),
    );
    assert_eq!(cycle["error"]["code"], "invalidDocument");
    assert!(cycle["error"]["message"]
        .as_str()
        .unwrap()
        .contains("descendants"));
}

#[test]
fn rejects_invalid_asset_and_route_mutations_instead_of_silently_rewriting_them() {
    let document = fixture(ROUTES);
    for operations in [
        json!([{"type":"removeAsset","id":"cover-art"}]),
        json!([{"type":"removePage","id":"item"}]),
        json!([{"type":"setApplication","application":{
            "startRouteId":"homepage",
            "routes":[{"id":"homepage","path":"/:a","pageId":"index"},{"id":"details","path":"/:b","pageId":"item"}]
        }}]),
    ] {
        let response = request(json!({
            "protocolVersion": 1, "action": "apply", "document": document,
            "expectedRevision": 7, "operations": operations
        }));
        assert_eq!(response["error"]["code"], "invalidDocument", "{response}");
        assert!(response.get("document").is_none());
    }
}

#[test]
fn uses_reverse_paint_order_and_real_ellipse_geometry_on_each_page() {
    let document = fixture(OVERLAP);
    let hit = |page, x, y| {
        request(json!({
            "protocolVersion": 1, "action": "hitTest", "document": document, "pageId": page,
            "point": {"x": x, "y": y}
        }))
    };
    assert_eq!(hit("page-1", 98, 38)["hitId"], "mark");
    assert_eq!(hit("page-1", 48, -12)["hitId"], "base");
    assert_eq!(hit("archive", 98, 38)["hitId"], Value::Null);
}

#[test]
fn rejects_malformed_unknown_and_over_budget_requests() {
    let unknown = request(json!({
        "protocolVersion": 2, "action": "futureAction"
    }));
    assert_eq!(unknown["error"]["code"], "protocolVersionUnsupported");
    let stale_version = request(json!({
        "protocolVersion": 1, "action": "inspect", "document": {"version":0,"unrecognized":true}
    }));
    assert_eq!(stale_version["error"]["code"], "documentVersionUnsupported");
    let future_version = request(json!({
        "protocolVersion": 1, "action": "inspect", "document": {"version":2,"unrecognized":true}
    }));
    assert_eq!(
        future_version["error"]["code"],
        "documentVersionUnsupported"
    );
    let mut shape = fixture(OVERLAP);
    shape["nodes"]["mark"]["unsupported"] = json!({ "anything": 1 });
    let loss = request(json!({ "protocolVersion": 1, "action": "inspect", "document": shape }));
    assert_eq!(loss["error"]["code"], "invalidDocument");
    let huge = vec![b' '; MAX_REQUEST_BYTES + 1];
    let huge: Value = serde_json::from_slice(&handle_request(&huge)).unwrap();
    assert_eq!(huge["error"]["code"], "requestTooLarge");
    let duplicate_ids = r#"{"version":1,"revision":0,"name":"Duplicate","pages":[{"id":"page-1","name":"Page","children":["layer"]}],"nodes":{"layer":{"kind":"rectangle","name":"A","x":0,"y":0,"width":4,"height":4},"layer":{"kind":"rectangle","name":"B","x":0,"y":0,"width":4,"height":4}}}"#;
    let duplicate = request(
        json!({ "protocolVersion": 1, "action": "inspect", "documentJson": duplicate_ids }),
    );
    assert_eq!(duplicate["error"]["code"], "invalidDocument");
}

#[test]
fn actual_native_stdio_bridge_creates_and_reopens_a_document() {
    fn cli(value: Value) -> Value {
        let mut child = Command::new(env!("CARGO_BIN_EXE_vibeforge-visual-core"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(value.to_string().as_bytes())
            .unwrap();
        let result = child.wait_with_output().unwrap();
        assert!(result.status.success());
        serde_json::from_slice(&result.stdout).unwrap()
    }
    let created = cli(json!({"protocolVersion":1,"action":"create","name":"New artwork"}));
    assert_eq!(created["document"]["name"], "New artwork");
    assert_eq!(created["scene"]["nodes"], json!([]));
    let reopened =
        cli(json!({"protocolVersion":1,"action":"inspect","document":created["document"]}));
    assert_eq!(reopened, created);
}

fn styled_fixture() -> Value {
    json!({
        "version": 1, "revision": 0, "name": "Styles",
        "pages": [
            {"id": "p1", "name": "One", "children": ["card"]},
            {"id": "p2", "name": "Two", "children": []}
        ],
        "nodes": {
            "card": {"kind": "frame", "name": "Card", "x": 100, "y": 50, "width": 200, "height": 100,
                     "children": ["label", "dot"]},
            "label": {"kind": "text", "name": "Label", "x": 10, "y": 10, "width": 80, "height": 20, "text": "Hi"},
            "dot": {"kind": "ellipse", "name": "Dot", "x": 150, "y": 50, "width": 20, "height": 20}
        }
    })
}

fn apply(document: &Value, revision: u64, operations: Value) -> Value {
    request(json!({
        "protocolVersion": 1, "action": "apply", "document": document,
        "expectedRevision": revision, "operations": operations
    }))
}

#[test]
fn legacy_documents_keep_their_bytes_and_default_appearance() {
    let response =
        request(json!({ "protocolVersion": 1, "action": "inspect", "document": styled_fixture() }));
    assert_eq!(response["ok"], true, "{response}");
    let card = &response["document"]["nodes"]["card"];
    assert!(
        card.get("visible").is_none()
            && card.get("opacity").is_none()
            && card.get("rotation").is_none()
    );
    let scene = &response["scene"]["nodes"][0];
    assert_eq!(scene["visible"], true);
    assert_eq!(scene["alpha"].as_f64(), Some(1.0));
    assert_eq!(scene["matrix"], json!([1.0, 0.0, 0.0, 1.0, 100.0, 50.0]));
}

#[test]
fn rotation_flip_opacity_and_visibility_compose_through_ancestors() {
    let edited = apply(
        &styled_fixture(),
        0,
        json!([
            {"type": "updateNode", "id": "card", "patch": {"rotation": 90, "opacity": 0.5, "cornerRadius": 12}},
            {"type": "updateNode", "id": "label", "patch": {"opacity": 0.5, "fontSize": 24, "fontWeight": 700, "textAlign": "center"}},
            {"type": "updateNode", "id": "dot", "patch": {"visible": false}}
        ]),
    );
    assert_eq!(edited["ok"], true, "{edited}");
    let nodes = edited["scene"]["nodes"].as_array().unwrap();
    // A 90° turn about the card center (200, 100) maps local (0,0) to (250, 0).
    let m: Vec<f64> = nodes[0]["matrix"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_f64().unwrap())
        .collect();
    assert!(
        (m[0]).abs() < 1e-9
            && (m[1] - 1.0).abs() < 1e-9
            && (m[4] - 250.0).abs() < 1e-9
            && m[5].abs() < 1e-9,
        "{m:?}"
    );
    assert_eq!(nodes[1]["alpha"].as_f64(), Some(0.25));
    assert_eq!(nodes[1]["fontWeight"], 700);
    assert_eq!(nodes[2]["alpha"].as_f64(), Some(0.0));
    assert_eq!(nodes[2]["interactive"], false);
    // The hidden dot cannot be hit; the rotated card is hit where it now lies.
    let document = &edited["document"];
    let hit = |x: f64, y: f64| {
        let response = request(
            json!({"protocolVersion": 1, "action": "hitTest", "document": document, "pageId": "p1", "point": {"x": x, "y": y}}),
        );
        assert_eq!(response["ok"], true, "{response}");
        response["hitId"].clone()
    };
    assert_eq!(hit(200.0, 10.0), "card");
    assert_eq!(hit(290.0, 60.0), Value::Null);
    let flipped = apply(
        document,
        1,
        json!([{"type": "updateNode", "id": "card", "patch": {"rotation": 0, "flipX": true}}]),
    );
    let m = &flipped["scene"]["nodes"][0]["matrix"];
    assert_eq!(m, &json!([-1.0, 0.0, 0.0, 1.0, 300.0, 50.0]));
}

#[test]
fn rejects_invalid_appearance_values_atomically() {
    for patch in [
        json!({"id": "card", "patch": {"opacity": 1.5}}),
        json!({"id": "card", "patch": {"rotation": 720}}),
        json!({"id": "dot", "patch": {"cornerRadius": 4}}),
        json!({"id": "card", "patch": {"fontSize": 12}}),
        json!({"id": "label", "patch": {"fontWeight": 450}}),
        json!({"id": "card", "patch": {"stroke": "red"}}),
    ] {
        let mut op = patch.clone();
        op["type"] = json!("updateNode");
        let response = apply(
            &styled_fixture(),
            0,
            json!([{"type": "renameDocument", "name": "Changed"}, op]),
        );
        assert_eq!(response["ok"], false, "{patch} should be rejected");
    }
    let locked = apply(
        &styled_fixture(),
        0,
        json!([{"type": "updateNode", "id": "card", "patch": {"locked": true, "stroke": "#ff0000", "strokeWidth": 2}}]),
    );
    assert_eq!(locked["scene"]["nodes"][1]["interactive"], false);
    let cleared = apply(
        &locked["document"],
        1,
        json!([{"type": "updateNode", "id": "card", "patch": {"stroke": null}}]),
    );
    assert!(cleared["document"]["nodes"]["card"].get("stroke").is_none());
}

#[test]
fn duplicates_subtrees_above_the_original_and_reorders_pages() {
    let response = apply(
        &styled_fixture(),
        0,
        json!([
            {"type": "duplicateNode", "id": "card", "newId": "copy", "offsetX": 20, "offsetY": 0},
            {"type": "reorderPage", "id": "p2", "index": 0}
        ]),
    );
    assert_eq!(response["ok"], true, "{response}");
    let document = &response["document"];
    assert_eq!(document["pages"][0]["id"], "p2");
    assert_eq!(document["pages"][1]["children"], json!(["card", "copy"]));
    assert_eq!(document["nodes"]["copy"]["name"], "Card copy");
    assert_eq!(document["nodes"]["copy"]["x"].as_f64(), Some(120.0));
    let children = document["nodes"]["copy"]["children"].as_array().unwrap();
    assert_eq!(children.len(), 2);
    for child in children {
        let id = child.as_str().unwrap();
        assert!(id.starts_with("copy-"));
        assert_eq!(
            document["nodes"][id]["x"],
            document["nodes"][if document["nodes"][id]["kind"] == "text" {
                "label"
            } else {
                "dot"
            }]["x"]
        );
    }
    assert_eq!(document["nodes"].as_object().unwrap().len(), 6);
    let collision = apply(
        document,
        1,
        json!([{"type": "duplicateNode", "id": "card", "newId": "copy"}]),
    );
    assert_eq!(collision["ok"], false);
    let bad_index = apply(
        document,
        1,
        json!([{"type": "reorderPage", "id": "p2", "index": 2}]),
    );
    assert_eq!(bad_index["ok"], false);
}

#[test]
fn groups_follow_their_children_and_ungroup_keeps_canvas_positions() {
    // label: card-relative (10,10) 80x20; dot: (150,50) 20x20. Card at (100,50).
    let grouped = apply(
        &styled_fixture(),
        0,
        json!([{"type": "groupNodes", "id": "g", "ids": ["dot", "label"], "name": "Group"}]),
    );
    assert_eq!(grouped["ok"], true, "{grouped}");
    let nodes = &grouped["document"]["nodes"];
    assert_eq!(
        grouped["document"]["nodes"]["card"]["children"],
        json!(["g"])
    );
    assert_eq!(
        nodes["g"]["children"],
        json!(["label", "dot"]),
        "paint order is kept"
    );
    assert_eq!(
        [
            nodes["g"]["x"].as_f64(),
            nodes["g"]["y"].as_f64(),
            nodes["g"]["width"].as_f64(),
            nodes["g"]["height"].as_f64()
        ],
        [Some(10.0), Some(10.0), Some(160.0), Some(60.0)]
    );
    assert_eq!(
        [nodes["dot"]["x"].as_f64(), nodes["dot"]["y"].as_f64()],
        [Some(140.0), Some(40.0)]
    );
    let scene: Vec<_> = grouped["scene"]["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| {
            (
                n["id"].as_str().unwrap().to_string(),
                n["x"].as_f64().unwrap(),
                n["y"].as_f64().unwrap(),
            )
        })
        .collect();
    assert!(
        scene.contains(&("dot".into(), 250.0, 100.0)),
        "canvas position unchanged: {scene:?}"
    );

    // Moving a child refits the group without moving the other child on the canvas.
    let document = grouped["document"].clone();
    let moved = apply(
        &document,
        1,
        json!([{"type": "updateNode", "id": "dot", "patch": {"x": 200, "y": -20}}]),
    );
    assert_eq!(moved["ok"], true, "{moved}");
    let nodes = &moved["document"]["nodes"];
    assert_eq!(
        [
            nodes["g"]["x"].as_f64(),
            nodes["g"]["y"].as_f64(),
            nodes["g"]["width"].as_f64(),
            nodes["g"]["height"].as_f64()
        ],
        [Some(10.0), Some(-10.0), Some(220.0), Some(40.0)]
    );
    assert_eq!(
        [nodes["label"]["x"].as_f64(), nodes["label"]["y"].as_f64()],
        [Some(0.0), Some(20.0)]
    );

    // Ungroup restores the children to the card at their canvas positions.
    let ungrouped = apply(
        &moved["document"],
        2,
        json!([{"type": "ungroupNode", "id": "g"}]),
    );
    assert_eq!(ungrouped["ok"], true, "{ungrouped}");
    let nodes = &ungrouped["document"]["nodes"];
    assert!(nodes.get("g").is_none());
    assert_eq!(nodes["card"]["children"], json!(["label", "dot"]));
    assert_eq!(
        [nodes["label"]["x"].as_f64(), nodes["label"]["y"].as_f64()],
        [Some(10.0), Some(10.0)]
    );
    assert_eq!(
        [nodes["dot"]["x"].as_f64(), nodes["dot"]["y"].as_f64()],
        [Some(210.0), Some(-10.0)]
    );
}

#[test]
fn removing_the_last_child_removes_the_group_and_invalid_groups_are_rejected() {
    let grouped = apply(
        &styled_fixture(),
        0,
        json!([{"type": "groupNodes", "id": "g", "ids": ["dot"], "name": "Group"}]),
    );
    let emptied = apply(
        &grouped["document"],
        1,
        json!([{"type": "removeNode", "id": "dot"}]),
    );
    assert_eq!(emptied["ok"], true, "{emptied}");
    assert!(emptied["document"]["nodes"].get("g").is_none());
    assert_eq!(
        emptied["document"]["nodes"]["card"]["children"],
        json!(["label"])
    );

    let moved_out = apply(
        &grouped["document"],
        1,
        json!([{"type": "moveNode", "id": "dot", "pageId": "p2", "parentId": null}]),
    );
    assert_eq!(moved_out["ok"], true, "{moved_out}");
    assert!(moved_out["document"]["nodes"].get("g").is_none());

    for (operations, label) in [
        (
            json!([{"type": "groupNodes", "id": "g", "ids": ["dot", "card"], "name": "G"}]),
            "different containers",
        ),
        (
            json!([{"type": "groupNodes", "id": "g", "ids": ["dot", "dot"], "name": "G"}]),
            "duplicate IDs",
        ),
        (
            json!([{"type": "groupNodes", "id": "card", "ids": ["dot"], "name": "G"}]),
            "existing ID",
        ),
        (
            json!([{"type": "ungroupNode", "id": "card"}]),
            "a frame is not a group",
        ),
    ] {
        let response = apply(&styled_fixture(), 0, operations);
        assert_eq!(response["ok"], false, "{label}: {response}");
    }
    let painted = apply(
        &grouped["document"],
        1,
        json!([{"type": "updateNode", "id": "g", "patch": {"rotation": 15}}]),
    );
    assert_eq!(painted["ok"], false, "a group has no rotation of its own");
    let empty = json!({"version": 1, "revision": 0, "name": "Bad", "pages": [{"id": "p", "name": "P", "children": ["g"]}],
        "nodes": {"g": {"kind": "group", "name": "G", "x": 0, "y": 0, "width": 1, "height": 1}}});
    let response = request(json!({ "protocolVersion": 1, "action": "inspect", "document": empty }));
    assert_eq!(response["ok"], false, "an empty group is invalid");
}

#[test]
fn clipping_frames_mark_descendants_and_limit_hit_testing() {
    // Card spans canvas y 50..150; moving the dot to card-relative y 90 puts it at canvas y 140..160.
    let straddling = apply(
        &styled_fixture(),
        0,
        json!([{"type": "updateNode", "id": "dot", "patch": {"y": 90}}]),
    );
    assert_eq!(straddling["ok"], true, "{straddling}");
    let clipped = apply(
        &straddling["document"],
        1,
        json!([{"type": "updateNode", "id": "card", "patch": {"clipsContent": true}}]),
    );
    assert_eq!(clipped["ok"], true, "{clipped}");
    assert_eq!(clipped["document"]["nodes"]["card"]["clipsContent"], true);
    let scene = clipped["scene"]["nodes"].as_array().unwrap();
    let find = |id: &str| scene.iter().find(|node| node["id"] == id).unwrap();
    assert_eq!(find("card")["clipsContent"], true);
    assert!(find("card").get("clipId").is_none());
    assert_eq!(find("dot")["clipId"], "card");

    let hit = |document: &Value, x: f64, y: f64| {
        let response = request(
            json!({"protocolVersion": 1, "action": "hitTest", "document": document, "pageId": "p1", "point": {"x": x, "y": y}}),
        );
        assert_eq!(response["ok"], true, "{response}");
        response["hitId"].clone()
    };
    // Canvas point (260, 155) is inside the dot but below the card.
    assert_eq!(
        hit(&straddling["document"], 260.0, 155.0),
        "dot",
        "unclipped content stays reachable"
    );
    assert_eq!(
        hit(&clipped["document"], 260.0, 155.0),
        Value::Null,
        "clipped content outside the frame is not hit"
    );
    assert_eq!(hit(&clipped["document"], 260.0, 145.0), "dot");

    let unclipped = apply(
        &clipped["document"],
        2,
        json!([{"type": "updateNode", "id": "card", "patch": {"clipsContent": false}}]),
    );
    assert!(
        unclipped["document"]["nodes"]["card"]
            .get("clipsContent")
            .is_none(),
        "the default is not serialized"
    );
    let invalid = apply(
        &styled_fixture(),
        0,
        json!([{"type": "updateNode", "id": "dot", "patch": {"clipsContent": true}}]),
    );
    assert_eq!(invalid["ok"], false, "only frames clip");
}

#[test]
fn lines_polygons_stars_and_sections_validate_their_own_properties() {
    let base = styled_fixture();
    let added = apply(
        &base,
        0,
        json!([
            {"type": "addNode", "id": "rule", "pageId": "p1", "kind": "line", "name": "Line", "x": 0, "y": 300, "width": 120, "height": 0},
            {"type": "updateNode", "id": "rule", "patch": {"stroke": "#ffffff", "strokeWidth": 2, "endArrow": true, "rotation": 90}},
            {"type": "addNode", "id": "tri", "pageId": "p1", "kind": "polygon", "name": "Polygon", "x": 300, "y": 300, "width": 60, "height": 60, "fill": "#859aff"},
            {"type": "addNode", "id": "spark", "pageId": "p1", "kind": "star", "name": "Star", "x": 400, "y": 300, "width": 60, "height": 60, "fill": "#859aff"},
            {"type": "addNode", "id": "zone", "pageId": "p1", "kind": "section", "name": "Section", "x": 600, "y": 0, "width": 400, "height": 400}
        ]),
    );
    assert_eq!(added["ok"], true, "{added}");
    let nodes = &added["document"]["nodes"];
    assert_eq!(nodes["tri"]["pointCount"], 3, "a new polygon is a triangle");
    assert_eq!(
        nodes["spark"]["pointCount"], 5,
        "a new star has five points"
    );
    assert_eq!(nodes["spark"]["innerRadius"].as_f64(), Some(0.382));
    assert_eq!(nodes["rule"]["endArrow"], true);
    assert_eq!(nodes["rule"]["height"].as_f64(), Some(0.0));

    let document = &added["document"];
    let hit = |x: f64, y: f64| {
        let response = request(
            json!({"protocolVersion": 1, "action": "hitTest", "document": document, "pageId": "p1", "point": {"x": x, "y": y}}),
        );
        assert_eq!(response["ok"], true, "{response}");
        response["hitId"].clone()
    };
    // The 120-unit line rotated 90 degrees about its center (60, 300) runs from (60, 240) to (60, 360).
    assert_eq!(hit(60.0, 250.0), "rule");
    assert_eq!(hit(61.5, 350.0), "rule", "within the hit reach");
    assert_eq!(hit(10.0, 300.0), Value::Null, "the unrotated span is empty");

    let edited = apply(
        document,
        1,
        json!([{"type": "updateNode", "id": "spark", "patch": {"pointCount": 8, "innerRadius": 0.5}},
               {"type": "updateNode", "id": "tri", "patch": {"pointCount": 6}},
               {"type": "addNode", "id": "inner", "pageId": "p1", "parentId": "zone", "kind": "section", "name": "Inner", "x": 10, "y": 10, "width": 100, "height": 100}]),
    );
    assert_eq!(edited["ok"], true, "{edited}");
    assert_eq!(edited["document"]["nodes"]["spark"]["pointCount"], 8);

    for (operations, reason) in [
        (
            json!([{"type": "updateNode", "id": "tri", "patch": {"pointCount": 2}}]),
            "too few points",
        ),
        (
            json!([{"type": "updateNode", "id": "tri", "patch": {"pointCount": 61}}]),
            "too many points",
        ),
        (
            json!([{"type": "updateNode", "id": "tri", "patch": {"innerRadius": 0.5}}]),
            "a polygon has no inner radius",
        ),
        (
            json!([{"type": "updateNode", "id": "spark", "patch": {"innerRadius": 0}}]),
            "inner radius above zero",
        ),
        (
            json!([{"type": "updateNode", "id": "card", "patch": {"pointCount": 4}}]),
            "a frame has no points",
        ),
        (
            json!([{"type": "updateNode", "id": "card", "patch": {"endArrow": true}}]),
            "only lines end in arrows",
        ),
        (
            json!([{"type": "updateNode", "id": "rule", "patch": {"fill": "#ffffff"}}]),
            "a line has no fill",
        ),
        (
            json!([{"type": "updateNode", "id": "rule", "patch": {"height": 4}}]),
            "a line has no height",
        ),
        (
            json!([{"type": "updateNode", "id": "tri", "patch": {"height": 0}}]),
            "shapes need a height",
        ),
        (
            json!([{"type": "addNode", "id": "boxed", "pageId": "p1", "parentId": "card", "kind": "section", "name": "S", "x": 0, "y": 0, "width": 10, "height": 10}]),
            "a section cannot sit in a frame",
        ),
    ] {
        assert_eq!(apply(document, 1, operations)["ok"], false, "{reason}");
    }
    let framed = apply(
        document,
        1,
        json!([{"type": "addNode", "id": "screen", "pageId": "p1", "parentId": "zone", "kind": "frame", "name": "Screen", "x": 20, "y": 20, "width": 100, "height": 100}]),
    );
    assert_eq!(framed["ok"], true, "a section holds frames: {framed}");
}

#[test]
fn page_backgrounds_are_set_validated_and_cleared() {
    let set = apply(
        &styled_fixture(),
        0,
        json!([{"type": "setPageBackground", "id": "p1", "background": "#0b0f1a"}]),
    );
    assert_eq!(set["ok"], true, "{set}");
    assert_eq!(set["document"]["pages"][0]["background"], "#0b0f1a");
    assert!(set["document"]["pages"][1].get("background").is_none());
    let cleared = apply(
        &set["document"],
        1,
        json!([{"type": "setPageBackground", "id": "p1", "background": null}]),
    );
    assert!(cleared["document"]["pages"][0].get("background").is_none());
    for (operations, reason) in [
        (
            json!([{"type": "setPageBackground", "id": "p1", "background": "#0b0f1a80"}]),
            "no page transparency",
        ),
        (
            json!([{"type": "setPageBackground", "id": "p1", "background": "navy"}]),
            "hex only",
        ),
        (
            json!([{"type": "setPageBackground", "id": "missing", "background": "#000000"}]),
            "unknown page",
        ),
    ] {
        assert_eq!(
            apply(&styled_fixture(), 0, operations)["ok"],
            false,
            "{reason}"
        );
    }
}

#[test]
fn vector_paths_scale_with_their_box_and_hit_along_the_path() {
    let path = json!([{"x": 0, "y": 40}, {"x": 50, "y": 0, "handleIn": [30, 0], "handleOut": [70, 0]}, {"x": 100, "y": 40}]);
    let added = apply(
        &styled_fixture(),
        0,
        json!([
            {"type": "addNode", "id": "chart", "pageId": "p1", "kind": "vector", "name": "Vector", "x": 400, "y": 400, "width": 100, "height": 40},
            {"type": "updateNode", "id": "chart", "patch": {"path": path, "stroke": "#22c55e", "strokeWidth": 2}}
        ]),
    );
    assert_eq!(added["ok"], true, "{added}");
    assert_eq!(
        added["scene"]["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|node| node["id"] == "chart")
            .unwrap()["path"][1]["handleIn"],
        json!([30.0, 0.0])
    );
    let document = &added["document"];
    let hit = |document: &Value, x: f64, y: f64| {
        request(json!({"protocolVersion": 1, "action": "hitTest", "document": document, "pageId": "p1", "point": {"x": x, "y": y}}))["hitId"].clone()
    };
    assert_eq!(hit(document, 450.0, 401.0), "chart", "on the curve's top");
    assert_eq!(
        hit(document, 450.0, 430.0),
        Value::Null,
        "an open path is not hit inside its box"
    );

    let scaled = apply(
        document,
        1,
        json!([{"type": "updateNode", "id": "chart", "patch": {"width": 200, "height": 80}}]),
    );
    assert_eq!(scaled["ok"], true, "{scaled}");
    let point = &scaled["document"]["nodes"]["chart"]["path"][1];
    assert_eq!(
        (point["x"].as_f64(), point["y"].as_f64()),
        (Some(100.0), Some(0.0))
    );
    assert_eq!(point["handleOut"], json!([140.0, 0.0]));

    let filled = apply(
        &scaled["document"],
        2,
        json!([{"type": "updateNode", "id": "chart", "patch": {"closed": true, "fill": "#22c55e"}}]),
    );
    assert_eq!(
        hit(&filled["document"], 500.0, 450.0),
        "chart",
        "a closed filled path is hit inside"
    );

    for (operations, reason) in [
        (
            json!([{"type": "updateNode", "id": "chart", "patch": {"path": [{"x": 0, "y": 0}]}}]),
            "two points at least",
        ),
        (
            json!([{"type": "updateNode", "id": "chart", "patch": {"path": [{"x": 0, "y": 0}, {"x": 150, "y": 0}]}}]),
            "anchors inside the box",
        ),
        (
            json!([{"type": "updateNode", "id": "card", "patch": {"closed": true}}]),
            "only vectors close",
        ),
        (
            json!([{"type": "addNode", "id": "empty", "pageId": "p1", "kind": "vector", "name": "V", "x": 0, "y": 0, "width": 10, "height": 10}]),
            "a vector needs a path",
        ),
    ] {
        assert_eq!(apply(document, 1, operations)["ok"], false, "{reason}");
    }
}

#[test]
fn gradients_and_drop_shadows_validate_and_round_trip() {
    let gradient = json!({"angle": 90, "stops": [{"color": "#22c55e66", "position": 0}, {"color": "#22c55e00", "position": 1}]});
    let shadows = json!([{"x": 0, "y": 4, "blur": 16, "color": "#0000001a"}]);
    let styled = apply(
        &styled_fixture(),
        0,
        json!([{"type": "updateNode", "id": "card", "patch": {"gradient": gradient, "shadows": shadows}}]),
    );
    assert_eq!(styled["ok"], true, "{styled}");
    assert_eq!(
        styled["document"]["nodes"]["card"]["gradient"]["stops"][1]["color"],
        "#22c55e00"
    );
    assert_eq!(
        styled["document"]["nodes"]["card"]["shadows"][0]["blur"].as_f64(),
        Some(16.0)
    );
    let cleared = apply(
        &styled["document"],
        1,
        json!([{"type": "updateNode", "id": "card", "patch": {"gradient": null, "shadows": []}}]),
    );
    assert!(cleared["document"]["nodes"]["card"]
        .get("gradient")
        .is_none());
    assert!(cleared["document"]["nodes"]["card"]
        .get("shadows")
        .is_none());
    for (patch, reason) in [
        (
            json!({"gradient": {"angle": 0, "stops": [{"color": "#000000", "position": 0}]}}),
            "two stops",
        ),
        (
            json!({"gradient": {"angle": 0, "stops": [{"color": "#000000", "position": 1}, {"color": "#ffffff", "position": 0}]}}),
            "ordered stops",
        ),
        (
            json!({"gradient": {"angle": 0, "stops": [{"color": "red", "position": 0}, {"color": "#ffffff", "position": 1}]}}),
            "hex colors",
        ),
        (
            json!({"shadows": [{"x": 0, "y": 0, "blur": -1, "color": "#000000"}]}),
            "non-negative blur",
        ),
    ] {
        assert_eq!(
            apply(
                &styled_fixture(),
                0,
                json!([{"type": "updateNode", "id": "card", "patch": patch}])
            )["ok"],
            false,
            "{reason}"
        );
    }
}

fn blank() -> Value {
    json!({"version": 1, "revision": 0, "name": "Kit", "pages": [{"id": "p1", "name": "Page 1", "children": []}], "nodes": {}})
}

fn ids_with(document: &Value, main: &str) -> Vec<String> {
    document["nodes"]
        .as_object()
        .unwrap()
        .iter()
        .filter(|(_, node)| node["mainId"] == main)
        .map(|(id, _)| id.clone())
        .collect()
}

#[test]
fn auto_layout_hugs_fills_spaces_and_nests() {
    let built = apply(
        &blank(),
        0,
        json!([
            {"type": "addNode", "id": "row", "pageId": "p1", "kind": "frame", "name": "Row", "x": 10, "y": 10, "width": 50, "height": 50},
            {"type": "addNode", "id": "a", "pageId": "p1", "parentId": "row", "kind": "rectangle", "name": "A", "x": 0, "y": 0, "width": 20, "height": 30},
            {"type": "addNode", "id": "col", "pageId": "p1", "parentId": "row", "kind": "frame", "name": "Col", "x": 0, "y": 0, "width": 10, "height": 10},
            {"type": "addNode", "id": "b", "pageId": "p1", "parentId": "col", "kind": "rectangle", "name": "B", "x": 0, "y": 0, "width": 40, "height": 10},
            {"type": "addNode", "id": "c", "pageId": "p1", "parentId": "col", "kind": "rectangle", "name": "C", "x": 0, "y": 0, "width": 30, "height": 12},
            {"type": "updateNode", "id": "col", "patch": {"layout": {"direction": "vertical", "gap": 4}, "horizontalSizing": "hug", "verticalSizing": "hug"}},
            {"type": "updateNode", "id": "row", "patch": {"layout": {"direction": "horizontal", "gap": 8, "padding": [5, 6, 7, 6], "counterAlign": "center"}, "horizontalSizing": "hug", "verticalSizing": "hug"}}
        ]),
    );
    assert_eq!(built["ok"], true, "{built}");
    let nodes = &built["document"]["nodes"];
    // The nested column hugs: 40 wide, 10 + 4 + 12 tall; its children stack.
    assert_eq!(nodes["col"]["width"], 40.0);
    assert_eq!(nodes["col"]["height"], 26.0);
    assert_eq!(nodes["c"]["y"], 14.0);
    // The row hugs both and centres them across.
    assert_eq!(nodes["row"]["width"], 6.0 + 20.0 + 8.0 + 40.0 + 6.0);
    assert_eq!(nodes["row"]["height"], 5.0 + 30.0 + 7.0);
    assert_eq!(nodes["col"]["x"], 34.0);
    assert_eq!(nodes["col"]["y"], 5.0 + 2.0);
    // Growing a nested child resizes both containers.
    let grown = apply(
        &built["document"],
        1,
        json!([{"type": "updateNode", "id": "b", "patch": {"height": 30}}]),
    );
    assert_eq!(grown["document"]["nodes"]["col"]["height"], 46.0);
    assert_eq!(grown["document"]["nodes"]["row"]["height"], 58.0);
    // Fixed width with a fill child and space-between.
    let filled = apply(
        &grown["document"],
        2,
        json!([
            {"type": "updateNode", "id": "row", "patch": {"horizontalSizing": "fixed", "width": 200}},
            {"type": "updateNode", "id": "a", "patch": {"horizontalSizing": "fill"}}
        ]),
    );
    assert_eq!(filled["ok"], true, "{filled}");
    assert_eq!(
        filled["document"]["nodes"]["a"]["width"],
        200.0 - 12.0 - 8.0 - 40.0
    );
    // Removing auto layout keeps sizes: the fill child and the hugging container become fixed.
    let released = apply(
        &filled["document"],
        3,
        json!([{"type": "updateNode", "id": "row", "patch": {"layout": null}}]),
    );
    assert_eq!(released["ok"], true, "{released}");
    assert!(released["document"]["nodes"]["a"]
        .get("horizontalSizing")
        .is_none());
    assert!(released["document"]["nodes"]["row"]
        .get("verticalSizing")
        .is_none());
    assert_eq!(released["document"]["nodes"]["row"]["height"], 58.0);
    // Hug without auto layout, and fill outside auto layout, are refused.
    let refused = apply(
        &blank(),
        0,
        json!([
            {"type": "addNode", "id": "f", "pageId": "p1", "kind": "frame", "name": "F", "x": 0, "y": 0, "width": 5, "height": 5},
            {"type": "updateNode", "id": "f", "patch": {"horizontalSizing": "hug"}}
        ]),
    );
    assert_eq!(refused["ok"], false);
    let refused = apply(
        &blank(),
        0,
        json!([
            {"type": "addNode", "id": "f", "pageId": "p1", "kind": "rectangle", "name": "F", "x": 0, "y": 0, "width": 5, "height": 5},
            {"type": "updateNode", "id": "f", "patch": {"horizontalSizing": "fill"}}
        ]),
    );
    assert_eq!(refused["ok"], false);
}

#[test]
fn instances_follow_their_main_component_and_keep_overrides() {
    let built = apply(
        &blank(),
        0,
        json!([
            {"type": "addNode", "id": "card", "pageId": "p1", "kind": "frame", "name": "Card", "x": 0, "y": 0, "width": 100, "height": 40},
            {"type": "addNode", "id": "title", "pageId": "p1", "parentId": "card", "kind": "text", "name": "Title", "x": 8, "y": 8, "width": 80, "height": 20, "text": "Apple"},
            {"type": "updateNode", "id": "title", "patch": {"fontFamily": "Inter", "lineHeight": 24, "fill": "#111111"}},
            {"type": "updateNode", "id": "card", "patch": {"dash": [4, 2], "stroke": "#000000", "strokeWidth": 1}},
            {"type": "createComponent", "id": "card"},
            {"type": "addInstance", "id": "one", "componentId": "card", "pageId": "p1", "x": 200, "y": 0},
            {"type": "addInstance", "id": "two", "componentId": "card", "pageId": "p1", "name": "Second", "x": 200, "y": 100}
        ]),
    );
    assert_eq!(built["ok"], true, "{built}");
    let document = &built["document"];
    assert_eq!(document["nodes"]["card"]["kind"], "component");
    assert_eq!(document["nodes"]["one"]["name"], "Card");
    assert_eq!(document["nodes"]["two"]["name"], "Second");
    let copies = ids_with(document, "title");
    assert_eq!(copies.len(), 2);
    let copy_one = document["nodes"]["one"]["children"][0]
        .as_str()
        .unwrap()
        .to_string();
    let copy_two = document["nodes"]["two"]["children"][0]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(document["nodes"][&copy_one]["text"], "Apple");
    assert_eq!(document["nodes"][&copy_one]["fontFamily"], "Inter");
    assert_eq!(document["nodes"][&copy_one]["lineHeight"], 24.0);
    assert_eq!(document["nodes"]["one"]["dash"], json!([4.0, 2.0]));

    // Override the second instance's text, then change the main component.
    let edited = apply(
        document,
        1,
        json!([
            {"type": "updateNode", "id": copy_two, "patch": {"text": "Tesla"}},
            {"type": "updateNode", "id": "title", "patch": {"text": "Google", "fill": "#ff0000"}},
            {"type": "addNode", "id": "badge", "pageId": "p1", "parentId": "card", "kind": "ellipse", "name": "Badge", "x": 80, "y": 4, "width": 10, "height": 10},
            {"type": "updateNode", "id": "card", "patch": {"fill": "#eeeeee"}}
        ]),
    );
    assert_eq!(edited["ok"], true, "{edited}");
    let document = &edited["document"];
    assert_eq!(
        document["nodes"][&copy_one]["text"], "Google",
        "unoverridden text follows"
    );
    assert_eq!(
        document["nodes"][&copy_two]["text"], "Tesla",
        "override kept"
    );
    assert_eq!(
        document["nodes"][&copy_two]["fill"], "#ff0000",
        "other properties still follow"
    );
    assert_eq!(document["nodes"]["two"]["fill"], "#eeeeee");
    assert_eq!(
        document["nodes"]["one"]["children"]
            .as_array()
            .unwrap()
            .len(),
        2,
        "new layer reaches instances"
    );
    assert_eq!(
        document["nodes"]["two"]["x"], 200.0,
        "instance keeps its own position"
    );
    assert_eq!(document["nodes"][&copy_two]["overrides"], json!(["text"]));

    // Instance structure follows the main component.
    for op in [
        json!({"type": "removeNode", "id": copy_one}),
        json!({"type": "addNode", "id": "x", "pageId": "p1", "parentId": "one", "kind": "rectangle", "name": "X", "x": 0, "y": 0, "width": 4, "height": 4}),
        json!({"type": "removeNode", "id": "card"}),
        json!({"type": "addInstance", "id": "loop", "componentId": "card", "pageId": "p1", "parentId": "card", "x": 0, "y": 0}),
    ] {
        let refused = apply(document, 2, json!([op]));
        assert_eq!(refused["ok"], false, "{op} must be refused");
    }

    // Reset restores the main component's text; detach leaves an ordinary frame.
    let reset = apply(
        document,
        2,
        json!([{"type": "resetOverrides", "id": "two"}]),
    );
    assert_eq!(reset["document"]["nodes"][&copy_two]["text"], "Google");
    let detached = apply(
        &reset["document"],
        3,
        json!([
            {"type": "detachInstance", "id": "two"},
            {"type": "updateNode", "id": "title", "patch": {"text": "Meta"}}
        ]),
    );
    assert_eq!(detached["ok"], true, "{detached}");
    let nodes = &detached["document"]["nodes"];
    assert_eq!(nodes["two"]["kind"], "frame");
    assert_eq!(
        nodes[&copy_two]["text"], "Google",
        "a detached copy no longer follows"
    );
    assert!(nodes[&copy_two].get("mainId").is_none());
    assert_eq!(nodes[&copy_one]["text"], "Meta");
    // With the remaining instance detached too, the component can be deleted.
    let removed = apply(
        &detached["document"],
        4,
        json!([
            {"type": "detachInstance", "id": "one"},
            {"type": "removeNode", "id": "card"}
        ]),
    );
    assert_eq!(removed["ok"], true, "{removed}");
}

#[test]
fn nested_instances_carry_their_overrides_into_outer_instances() {
    let built = apply(
        &blank(),
        0,
        json!([
            {"type": "addNode", "id": "chip", "pageId": "p1", "kind": "frame", "name": "Chip", "x": 0, "y": 0, "width": 40, "height": 20},
            {"type": "addNode", "id": "label", "pageId": "p1", "parentId": "chip", "kind": "text", "name": "Label", "x": 0, "y": 0, "width": 40, "height": 20, "text": "Chip"},
            {"type": "createComponent", "id": "chip"},
            {"type": "addNode", "id": "bar", "pageId": "p1", "kind": "frame", "name": "Bar", "x": 0, "y": 100, "width": 200, "height": 30},
            {"type": "addInstance", "id": "chip1", "componentId": "chip", "pageId": "p1", "parentId": "bar", "x": 0, "y": 0},
            {"type": "updateNode", "id": "bar", "patch": {"layout": {"direction": "horizontal", "gap": 10}, "horizontalSizing": "hug", "verticalSizing": "hug"}}
        ]),
    );
    assert_eq!(built["ok"], true, "{built}");
    let inner = built["document"]["nodes"]["chip1"]["children"][0]
        .as_str()
        .unwrap()
        .to_string();
    let next = apply(
        &built["document"],
        1,
        json!([
            {"type": "updateNode", "id": inner, "patch": {"text": "Home"}},
            {"type": "createComponent", "id": "bar"},
            {"type": "addInstance", "id": "bar2", "componentId": "bar", "pageId": "p1", "x": 0, "y": 300}
        ]),
    );
    assert_eq!(next["ok"], true, "{next}");
    let nodes = &next["document"]["nodes"];
    let nested = nodes["bar2"]["children"][0].as_str().unwrap();
    assert_eq!(nodes[nested]["kind"], "instance");
    let label = nodes[nested]["children"][0].as_str().unwrap();
    assert_eq!(nodes[label]["text"], "Home");
    assert_eq!(nodes["bar2"]["width"], 40.0);
    // Changing the innermost main component reaches the outer instance's nested copy.
    let restyled = apply(
        &next["document"],
        2,
        json!([{"type": "updateNode", "id": "label", "patch": {"fill": "#00ff00"}}]),
    );
    assert_eq!(restyled["document"]["nodes"][label]["fill"], "#00ff00");
    assert_eq!(restyled["document"]["nodes"][label]["text"], "Home");
}
