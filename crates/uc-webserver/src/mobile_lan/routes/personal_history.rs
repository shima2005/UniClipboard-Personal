//! Personal fork: authenticated, opt-in, read-only history projection.
use axum::{
    extract::State,
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use super::MobileLanState;

#[derive(Deserialize)]
pub(super) struct HistoryRequest {
    #[serde(default)]
    offset: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Item {
    entry_id: String,
    content_id: Option<String>,
    preview: String,
    content_type: String,
    active_time_ms: i64,
    is_favorited: bool,
    size_bytes: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Page {
    items: Vec<Item>,
    next_offset: Option<u64>,
}

pub(super) async fn list(
    State(state): State<MobileLanState>,
    Json(input): Json<HistoryRequest>,
) -> Response {
    // Keep the expanded history access explicitly disabled until configured.
    if std::env::var("UC_PERSONAL_HISTORY_ENABLED").as_deref() != Ok("1") {
        return StatusCode::NOT_FOUND.into_response();
    }
    const LIMIT: u32 = 50;
    if input.offset > 10_000 {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let entries = match state.core.personal_history(LIMIT, input.offset).await {
        Ok(entries) => entries,
        Err(_) => return StatusCode::SERVICE_UNAVAILABLE.into_response(),
    };
    let next_offset = (entries.len() == LIMIT as usize && input.offset < 10_000)
        .then_some(input.offset + u64::from(LIMIT));
    let items = entries.into_iter().map(|entry| Item {
        entry_id: entry.entry_id,
        content_id: entry.content_id,
        preview: entry.preview.chars().take(160).collect(),
        content_type: entry.content_type,
        active_time_ms: entry.active_time_ms,
        is_favorited: entry.is_favorited,
        size_bytes: entry.size_bytes,
    }).collect();
    ([(header::CACHE_CONTROL, "no-store")], Json(Page { items, next_offset })).into_response()
}
