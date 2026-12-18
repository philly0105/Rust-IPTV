//! `services` module: the Streaming page's tabs. Playlist groups whose
//! names copy a streaming service ("NETFLIX SERIES", "SRS - DISNEY+ [FR]")
//! are matched to one of twelve services ([`catalogue`]), indexed into
//! compact per-service rows ([`index`], migration 0032), and read as
//! paged, de-duplicated titles and tab rows ([`query`]) by the
//! `services.*` commands ([`rpc`]).

pub mod catalogue;
pub mod index;
pub mod query;
pub mod rpc;

pub use catalogue::{match_group, FacetSet, ServiceFacet, ServiceId, ServiceMatch};
pub use index::spawn_reindex;

use crate::error::CoreResult;
use crate::state::AppState;
use std::sync::Arc;

/// Starts the first index refresh in the background, so startup never
/// waits on it; the first `services.*` command waits only if it is still
/// running then.
pub async fn init(state: Arc<AppState>) -> CoreResult<()> {
    spawn_reindex(&state);
    Ok(())
}
