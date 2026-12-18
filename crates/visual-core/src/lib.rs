mod components;
mod geometry;
mod layout;
mod model;
mod operations;
mod scene;
mod styles;
mod variables;

use model::{Document, Scene, DOCUMENT_VERSION};
use operations::Operation;
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

pub const MAX_REQUEST_BYTES: usize = 10 * 1024 * 1024;
const MAX_DOCUMENT_BYTES: usize = 4 * 1024 * 1024;
pub const PROTOCOL_VERSION: u32 = 1;

type Result<T> = std::result::Result<T, CoreError>;

#[derive(Debug, Serialize)]
pub struct CoreError {
    pub code: &'static str,
    pub message: String,
}

impl CoreError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    fn invalid(message: &str) -> Self {
        Self::new("invalidDocument", message)
    }

    fn missing(message: &str) -> Self {
        Self::new("invalidRequest", message)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProtocolHeader {
    protocol_version: u32,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Action {
    Create,
    Inspect,
    Apply,
    Restore,
    HitTest,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    #[serde(rename = "protocolVersion")]
    _protocol_version: u32,
    action: Action,
    name: Option<String>,
    document: Option<Box<RawValue>>,
    document_json: Option<String>,
    expected_revision: Option<u64>,
    operations: Option<Vec<Operation>>,
    snapshot: Option<Box<RawValue>>,
    snapshot_json: Option<String>,
    page_id: Option<String>,
    point: Option<Point>,
    #[serde(default)]
    include_document_json: bool,
    /// With `restore`: work out layout, instances, styles and variables of a snapshot put together by hand.
    #[serde(default)]
    settle: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Point {
    x: f64,
    y: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Success<'a> {
    ok: bool,
    document: &'a RawValue,
    scene: Scene<'a>,
    #[serde(skip_serializing_if = "Option::is_none")]
    document_json: Option<&'a str>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Hit<'a> {
    ok: bool,
    hit_id: Option<&'a str>,
}

#[derive(Serialize)]
struct Failure<'a> {
    ok: bool,
    error: &'a CoreError,
}

pub fn failure_json(error: &CoreError) -> Vec<u8> {
    let failure = Failure { ok: false, error };
    // The response contains only strings, so serialization is infallible.
    serde_json::to_vec(&failure).expect("serializable error response")
}

pub fn handle_request(input: &[u8]) -> Vec<u8> {
    match handle(input) {
        Ok(response) => response,
        Err(error) => failure_json(&error),
    }
}

fn handle(input: &[u8]) -> Result<Vec<u8>> {
    if input.len() > MAX_REQUEST_BYTES {
        return Err(CoreError::new(
            "requestTooLarge",
            "The visual engine request exceeds 10 MiB.",
        ));
    }
    let header: ProtocolHeader = serde_json::from_slice(input).map_err(malformed)?;
    if header.protocol_version != PROTOCOL_VERSION {
        return Err(CoreError::new(
            "protocolVersionUnsupported",
            "This visual engine uses protocol version 1.",
        ));
    }
    let request: Request = serde_json::from_slice(input).map_err(malformed)?;
    let document = match request.action {
        Action::Create => {
            Document::new(request.name.unwrap_or_else(|| "Untitled design".to_owned()))
        }
        Action::Inspect | Action::HitTest => read_document(
            request.document.as_deref(),
            request.document_json.as_deref(),
        )?,
        Action::Apply => operations::apply(
            read_document(
                request.document.as_deref(),
                request.document_json.as_deref(),
            )?,
            request
                .expected_revision
                .ok_or_else(|| CoreError::missing("An expected revision is required."))?,
            request
                .operations
                .ok_or_else(|| CoreError::missing("A transaction requires an operations array."))?,
        )?,
        Action::Restore => operations::restore(
            &read_document(
                request.document.as_deref(),
                request.document_json.as_deref(),
            )?,
            request
                .expected_revision
                .ok_or_else(|| CoreError::missing("An expected revision is required."))?,
            {
                let mut snapshot = read_document(
                    request.snapshot.as_deref(),
                    request.snapshot_json.as_deref(),
                )?;
                if request.settle {
                    operations::settle(&mut snapshot)?;
                }
                snapshot
            },
        )?,
    };
    // This validation gates every successful transaction or restore response.
    // It also projects the canonical document into renderer-space geometry.
    let scene = scene::scene(&document)?;
    if matches!(request.action, Action::HitTest) {
        let page = request
            .page_id
            .ok_or_else(|| CoreError::missing("Hit testing requires a page ID."))?;
        let point = request
            .point
            .ok_or_else(|| CoreError::missing("Hit testing requires a point."))?;
        if !document.pages.iter().any(|candidate| candidate.id == page) {
            return Err(CoreError::invalid("The requested page does not exist."));
        }
        if !scene::valid_coordinate(point.x) || !scene::valid_coordinate(point.y) {
            return Err(CoreError::invalid(
                "The hit-test point is outside the supported coordinate range.",
            ));
        }
        // A clipped layer is only reachable inside every clipping ancestor's box.
        let by_id: std::collections::BTreeMap<_, _> =
            scene.nodes.iter().map(|node| (node.id, node)).collect();
        let inside_clips = |node: &model::SceneNode| {
            let mut clip = node.clip_id;
            while let Some(frame) = clip.and_then(|id| by_id.get(id)) {
                if !frame.box_contains(point.x, point.y) {
                    return false;
                }
                clip = frame.clip_id;
            }
            // A masked layer is only reachable inside each mask's shape.
            node.mask_ids.iter().all(|mask| {
                by_id
                    .get(mask)
                    .is_none_or(|mask| mask.shape_contains(point.x, point.y))
            })
        };
        let hit_id = scene
            .nodes
            .iter()
            .rev()
            .find(|node| {
                node.page_id == page
                    && !node.is_mask
                    && node.contains(point.x, point.y)
                    && inside_clips(node)
            })
            .map(|node| node.id);
        return encode(&Hit { ok: true, hit_id });
    }
    let document_json = serde_json::to_string(&document).map_err(serialization_failed)?;
    check_document_size(document_json.len())?;
    let canonical = RawValue::from_string(document_json).map_err(serialization_failed)?;
    encode(&Success {
        ok: true,
        document: &canonical,
        scene,
        document_json: request.include_document_json.then(|| canonical.get()),
    })
}

fn read_document(raw: Option<&RawValue>, json: Option<&str>) -> Result<Document> {
    let source = match (raw, json) {
        (None, Some(json)) => json,
        (Some(raw), None) => raw.get(),
        (None, None) => return Err(CoreError::missing("A visual document is required.")),
        (Some(_), Some(_)) => {
            return Err(CoreError::missing(
                "Use a single representation for each visual document.",
            ))
        }
    };
    check_document_size(source.len())?;
    #[derive(Deserialize)]
    struct Version {
        version: u32,
    }
    let version: Version = serde_json::from_str(source).map_err(malformed_document)?;
    if version.version != DOCUMENT_VERSION {
        return Err(CoreError::new(
            "documentVersionUnsupported",
            "Unsupported visual document version. The original document was preserved.",
        ));
    }
    serde_json::from_str(source).map_err(malformed_document)
}

fn check_document_size(bytes: usize) -> Result<()> {
    if bytes > MAX_DOCUMENT_BYTES {
        return Err(CoreError::new(
            "documentTooLarge",
            "The visual document exceeds 4 MiB.",
        ));
    }
    Ok(())
}

fn encode(value: &impl Serialize) -> Result<Vec<u8>> {
    serde_json::to_vec(value).map_err(serialization_failed)
}

fn serialization_failed(_: serde_json::Error) -> CoreError {
    CoreError::new(
        "serializationFailed",
        "The visual engine could not encode the result.",
    )
}

fn malformed(error: serde_json::Error) -> CoreError {
    CoreError::new(
        "invalidRequest",
        format!(
            "Invalid visual engine request at line {}, column {}.",
            error.line(),
            error.column()
        ),
    )
}

fn malformed_document(error: serde_json::Error) -> CoreError {
    CoreError::new(
        "invalidDocument",
        format!(
            "Invalid visual document at line {}, column {}.",
            error.line(),
            error.column()
        ),
    )
}
