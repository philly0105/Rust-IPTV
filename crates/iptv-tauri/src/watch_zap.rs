//! Channel up and down, and back to the last channel, while the page is closed.
//!
//! The same steps as a zap in the page (`stepZap` and `runTune` in
//! src/features/player/store.ts): a press on its own tunes at once; presses
//! that follow within [`SETTLE`] only move the name on the controls, and the
//! channel they stop on is tuned after the quiet, so none of those passed
//! opens a stream. A provider that allows one connection always waits for the
//! quiet.
//!
//! One task owns all of it and takes the presses in their order. What only the
//! page can do (ask for the PIN, get a link from a portal, play a protected
//! channel, report a failed lookup) opens the page, which repeats the presses.
#![cfg(windows)]

use chrono::{DateTime, SecondsFormat, Utc};
use iptv_core::live::matcher::{split_country_prefix, strip_country_prefix};
use iptv_core::model::{Channel, EpgProgram, FavoriteEntry, ItemRef, PlayerSource};
use iptv_core::model::{SourceKind, VideoPlayer};
use iptv_core::rpc::RpcRouter;
use iptv_core::{AppState, RpcErrorCode};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tauri::AppHandle;
use tokio::sync::{mpsc, oneshot};
use tokio::time::Instant;

use crate::watch;
use crate::watch_bar::{Bar, OnChannel};

/// `ZAP_SETTLE_MS`
const SETTLE: Duration = Duration::from_millis(250);
/// `HISTORY_LIMIT` in history.ts
const HISTORY_LIMIT: usize = 10;
/// `GUIDE_HOURS` in nativeBar.ts
const GUIDE_HOURS: i64 = 8;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Step {
    Up,
    Down,
}

/// `ZapContext` in store.ts: the list the channels are walked in.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
struct Context {
    source_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    category_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    list_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    favorites: Option<Favorites>,
    #[serde(skip_serializing_if = "Option::is_none")]
    view: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
struct Favorites {
    #[serde(skip_serializing_if = "Option::is_none")]
    source_id: Option<String>,
}

/// `HistoryEntry` in history.ts.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Visit {
    key: String,
    #[serde(rename = "ref")]
    item_ref: ItemRef,
    title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    poster_url: Option<String>,
    #[serde(default)]
    is_radio: bool,
}

/// What the page hands over for this: `NativeZap` in handover.ts.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Zap {
    /// The channel that plays.
    #[serde(rename = "ref")]
    item_ref: ItemRef,
    #[serde(default)]
    context: Option<Context>,
    #[serde(default)]
    history: Vec<Visit>,
    /// The source a channel is pinned to, by its key in `live.alternates`.
    #[serde(default)]
    pins: HashMap<String, String>,
}

/// The channel tuned without the page, for the one that opens.
pub struct Landed {
    source: PlayerSource,
    context: Option<Context>,
    history: Vec<Visit>,
}

/// What [`finish`] leaves.
#[derive(Default)]
pub struct Finished {
    pub landed: Option<Landed>,
    /// What the page has to do (`runAsk` in nativeBar.ts).
    pub ask: Value,
}

enum Msg {
    Step {
        step: Step,
        at: Instant,
        /// A held key's repeat: more follow.
        held: bool,
    },
    Last,
    Finish(oneshot::Sender<Finished>),
}

static PRESSES: Mutex<Option<mpsc::UnboundedSender<Msg>>> = Mutex::new(None);

/// Takes presses from now on, until [`finish`].
pub fn start(app: &AppHandle, zap: Zap, bar: Bar) {
    let Some((state, router)) = watch::core(app) else {
        return;
    };
    let (tx, rx) = mpsc::unbounded_channel();
    *PRESSES.lock() = Some(tx);
    let zapper = Zapper {
        app: app.clone(),
        state,
        router,
        current: zap.item_ref,
        current_bar: bar.clone(),
        bar,
        context: zap.context,
        history: zap.history,
        pins: zap.pins,
        pending: None,
        last_press: None,
        net: 0,
        asked: Value::Null,
        landed: None,
    };
    tauri::async_runtime::spawn(zapper.run(rx));
}

fn send(msg: Msg) -> bool {
    PRESSES
        .lock()
        .as_ref()
        .is_some_and(|tx| tx.send(msg).is_ok())
}

/// Channel up or down was pressed. False when only the page can do it.
pub fn press(step: Step, held: bool) -> bool {
    let at = Instant::now();
    send(Msg::Step { step, at, held })
}

/// Back to the channel before this one. False when only the page can do it.
pub fn last_channel() -> bool {
    send(Msg::Last)
}

/// Tunes what was pressed last and takes no more presses.
pub async fn finish() -> Finished {
    let Some(presses) = PRESSES.lock().take() else {
        return Finished::default();
    };
    let (tx, rx) = oneshot::channel();
    if presses.send(Msg::Finish(tx)).is_err() {
        return Finished::default();
    }
    rx.await.unwrap_or_default()
}

struct Zapper {
    app: AppHandle,
    state: Arc<AppState>,
    router: Arc<RpcRouter>,
    /// The channel mpv plays or opens.
    current: ItemRef,
    /// The controls over it.
    current_bar: Bar,
    /// The controls as the page left them.
    bar: Bar,
    context: Option<Context>,
    /// Most recent first, the one playing at the front.
    history: Vec<Visit>,
    pins: HashMap<String, String>,
    /// The channel the presses so far stop on, until it is tuned.
    pending: Option<Channel>,
    last_press: Option<Instant>,
    /// Channels down (up is negative) from `current` to `pending`.
    net: i32,
    /// The page has been opened to do this; presses only count.
    asked: Value,
    landed: Option<PlayerSource>,
}

type Neighbours = (Option<Channel>, Option<Channel>);

#[derive(Deserialize)]
struct NeighboursAnswer {
    prev: Option<Channel>,
    next: Option<Channel>,
}

impl Zapper {
    async fn run(mut self, mut rx: mpsc::UnboundedReceiver<Msg>) {
        loop {
            let settles = self.last_press.map(|at| at + SETTLE);
            let msg = match settles.filter(|_| self.pending.is_some() && self.asked.is_null()) {
                Some(at) => match tokio::time::timeout_at(at, rx.recv()).await {
                    Ok(msg) => msg,
                    Err(_) => {
                        self.tune().await;
                        continue;
                    }
                },
                None => rx.recv().await,
            };
            match msg {
                Some(Msg::Step { step, at, held }) => {
                    self.step(step, at, held || !rx.is_empty()).await;
                }
                Some(Msg::Last) => self.last().await,
                Some(Msg::Finish(done)) => {
                    let _ = done.send(self.finish().await);
                    return;
                }
                None => return,
            }
        }
    }

    async fn finish(mut self) -> Finished {
        if self.asked.is_null() && self.pending.is_some() {
            self.tune().await;
        }
        let ask = if self.asked == ZAP_IN_PAGE && self.net != 0 {
            let step = if self.net > 0 { "down" } else { "up" };
            json!({"zap": step, "times": self.net.unsigned_abs()})
        } else if self.asked == ZAP_IN_PAGE {
            Value::Null
        } else {
            self.asked
        };
        let (context, history) = (self.context, self.history);
        Finished {
            landed: self.landed.map(|source| Landed {
                source,
                context,
                history,
            }),
            ask,
        }
    }

    /// Opens the page for `ask`.
    fn open_page(&mut self, ask: Value) {
        self.asked = ask;
        watch::wake();
    }

    /// One press: names the next channel, and tunes it or waits for quiet.
    /// `more`: other presses wait behind it, or will come.
    async fn step(&mut self, step: Step, at: Instant, more: bool) {
        let alone = self.pending.is_none()
            && !more
            && self.last_press.is_none_or(|last| at - last >= SETTLE);
        self.last_press = Some(at);
        let by = if step == Step::Down { 1 } else { -1 };
        if !self.asked.is_null() {
            self.net += by;
            return;
        }
        let from = self.pending.as_ref().map(|c| &c.item_ref);
        let from = from.unwrap_or(&self.current).clone();
        let Some((prev, next)) = self.neighbours(&from).await else {
            self.net += by;
            return self.open_page(ZAP_IN_PAGE);
        };
        let Some(target) = (if step == Step::Down { next } else { prev }) else {
            return;
        };
        self.net += by;
        if target.item_ref == self.current {
            // Back where it started: that picture is still up.
            self.pending = None;
            self.net = 0;
            return watch::show_channel(&self.app, self.current_bar.clone());
        }
        let locked = self.locked(&target).await;
        let on = OnChannel {
            passing: true,
            locked,
            ..self.describe(&target)
        };
        watch::show_channel(&self.app, self.bar.on_channel(&on));
        let now = alone && !self.one_connection(&target.item_ref.source_id).await;
        self.pending = Some(target);
        if now {
            self.tune().await;
        }
    }

    /// The last channel, as `playHistoryEntry` plays it.
    async fn last(&mut self) {
        if !self.asked.is_null() {
            return;
        }
        self.pending = None;
        self.net = 0;
        let to = self.history.iter().find(|v| v.item_ref != self.current);
        let Some(visit) = to.cloned() else {
            // The page says that there is none.
            return self.open_page(json!({"key": "b", "code": "KeyB"}));
        };
        let args = json!({"ref": visit.item_ref});
        let row: Option<Channel> = self.ask("catalog.item", args).await.ok();
        let Some(channel) = row else {
            return self.open_page(json!({"ctl": "last-channel"}));
        };
        self.last_press = Some(Instant::now());
        let list = self.context.clone();
        // It may not be in the list the zap walked.
        if list.is_some_and(|c| c.list_id.is_some() || c.favorites.is_some()) {
            self.context = Some(source_context(&channel.item_ref));
        }
        self.pending = Some(channel);
        self.tune().await;
        if self.asked == ZAP_IN_PAGE {
            self.asked = json!({"ctl": "last-channel"});
        }
    }

    /// Plays the pending channel, or opens the page for it.
    async fn tune(&mut self) {
        let Some(channel) = self.pending.take() else {
            return;
        };
        let Some(source) = self.playable(&channel).await else {
            return self.open_page(ZAP_IN_PAGE);
        };
        let from = std::mem::replace(&mut self.current, channel.item_ref.clone());
        self.net = 0;
        self.visit(&source);
        let mut on = self.describe(&channel);
        // The name at once, what is on when the guide has answered.
        let passing = OnChannel {
            passing: true,
            ..on.clone()
        };
        watch::show_channel(&self.app, self.bar.on_channel(&passing));
        if from.source_id != channel.item_ref.source_id {
            // Downloads holding the connection it needs let go first.
            crate::page_sleep::playing_from(&self.app, &channel.item_ref.source_id).await;
        }
        let loaded = watch::tune(&self.app, &source).await;
        self.landed = Some(source);
        if let Err(err) = loaded {
            tracing::warn!(%err, "could not tune without the page");
            return watch::wake();
        }

        (on.guide, on.favorite) = tokio::join!(
            guide_of(&self.state, &channel.item_ref),
            self.is_favorite(&channel.item_ref)
        );
        self.current_bar = self.bar.on_channel(&on);
        watch::show_channel(&self.app, self.current_bar.clone());
        let programme = on_air(&on.guide).map(|p| p.title.clone());
        if let Some(source) = self.landed.as_mut() {
            source.subtitle.clone_from(&programme);
        }
        self.record(&channel, programme);
        if self.pinned_elsewhere(&channel.item_ref).await {
            // The page moves it to the copy the user prefers.
            watch::wake();
        }
    }

    /// The channel's stream, or `None` where the page has to play it.
    async fn playable(&self, channel: &Channel) -> Option<PlayerSource> {
        let r = &channel.item_ref;
        let kind = iptv_core::sources::get(&self.state, &r.source_id)
            .await
            .ok()?
            .kind;
        // A portal's link is asked for by the page; keys and radio are the built-in player's.
        if kind == SourceKind::Stalker || channel.clear_key.is_some() || channel.is_radio {
            return None;
        }
        if self.locked(channel).await {
            return None;
        }
        let (mut source, _) = iptv_core::recording::resolve_source(&self.state, r)
            .await
            .ok()?;
        source.title = self.title(channel);
        source.subtitle = None;
        source.poster_url.clone_from(&channel.logo_url);
        source.is_live = true;
        source.is_radio = false;
        Some(source)
    }

    /// The name the live views show (`channelTitle`).
    fn title(&self, channel: &Channel) -> String {
        let strip = self.state.settings.read().strip_country_prefix;
        let name = channel.name.as_str();
        let shown = if strip {
            strip_country_prefix(name)
        } else {
            name
        };
        if shown.is_empty() { name } else { shown }.to_string()
    }

    fn describe(&self, channel: &Channel) -> OnChannel {
        let strip = self.state.settings.read().strip_country_prefix;
        OnChannel {
            name: plain_name(&channel.name, strip),
            number: channel.number,
            catch_up: channel.archive.is_some() || channel.catchup.is_some(),
            last_channel: self.history.iter().any(|v| v.item_ref != channel.item_ref),
            ..OnChannel::default()
        }
    }

    /// `withVisit` in history.ts.
    fn visit(&mut self, source: &PlayerSource) {
        self.history.retain(|v| v.item_ref != self.current);
        let visit = Visit {
            key: item_key(&self.current),
            item_ref: self.current.clone(),
            title: source.title.clone(),
            poster_url: source.poster_url.clone(),
            is_radio: false,
        };
        self.history.insert(0, visit);
        self.history.truncate(HISTORY_LIMIT);
    }

    async fn ask<T: serde::de::DeserializeOwned>(
        &self,
        cmd: &str,
        args: Value,
    ) -> Result<T, RpcErrorCode> {
        let state = Arc::clone(&self.state);
        let answer = self.router.dispatch(state, cmd, args).await;
        let answer = answer.map_err(|err| err.code)?;
        serde_json::from_value(answer).map_err(|_| RpcErrorCode::Internal)
    }

    /// Sends a command nobody waits for: while an import writes, a save takes
    /// as long as that does.
    fn tell(&self, cmd: &'static str, args: Value) {
        let (state, router) = (Arc::clone(&self.state), Arc::clone(&self.router));
        tauri::async_runtime::spawn(async move {
            if let Err(err) = router.dispatch(state, cmd, args).await {
                tracing::warn!(cmd, code = ?err.code, "not saved for the channel tuned");
            }
        });
    }

    /// The channels either side of `r` in the list the zap walks
    /// (`neighboursOf`). `None`: the page has to find them.
    async fn neighbours(&mut self, r: &ItemRef) -> Option<Neighbours> {
        let context = self.context.clone().unwrap_or_default();
        if let Some(favorites) = &context.favorites {
            if let Some(found) = self.favorite_neighbours(r, favorites).await? {
                return Some(found);
            }
            // No longer a favorite: through its source instead.
            self.context = Some(source_context(r));
        } else if let Some(id) = &context.list_id {
            let args = json!({"id": id, "ref": r});
            match self.ask::<NeighboursAnswer>("lists.neighbors", args).await {
                Ok(a) => return Some((a.prev, a.next)),
                Err(RpcErrorCode::NotFound) => self.context = Some(source_context(r)),
                Err(_) => return None,
            }
        }
        let mut args = json!({"ref": r});
        let context = self.context.as_ref().filter(|c| c.source_id == r.source_id);
        if let Some(category) = context.and_then(|c| c.category_id.as_ref()) {
            args["categoryId"] = json!(category);
        }
        let a: NeighboursAnswer = self.ask("catalog.neighbors", args).await.ok()?;
        Some((a.prev, a.next))
    }

    /// `favoriteNeighbours`. `Some(None)`: `r` is not a favorite.
    async fn favorite_neighbours(
        &self,
        r: &ItemRef,
        favorites: &Favorites,
    ) -> Option<Option<Neighbours>> {
        let args = favorites
            .source_id
            .as_ref()
            .map_or_else(|| json!({}), |id| json!({"sourceId": id}));
        let mut list: Vec<FavoriteEntry> = self.ask("favorites.list", args).await.ok()?;
        list.retain(|e| e.item_ref.content_type == r.content_type);
        list.sort_by(|a, b| (a.position, &a.added_at).cmp(&(b.position, &b.added_at)));
        let Some(at) = list.iter().position(|e| e.item_ref == *r) else {
            // A filter may hide it; the page knows its place then.
            return if self.is_favorite(r).await {
                None
            } else {
                Some(None)
            };
        };
        let (before, rest) = list.split_at(at);
        let after = &rest[1..];
        let prev = self
            .first_known(before.iter().rev().chain(after.iter().rev()))
            .await;
        let next = self.first_known(after.iter().chain(before)).await;
        Some(Some((prev, next)))
    }

    /// The first favorite the catalog still has.
    async fn first_known(
        &self,
        entries: impl Iterator<Item = &FavoriteEntry> + Send,
    ) -> Option<Channel> {
        for e in entries {
            let args = json!({"ref": e.item_ref});
            if let Ok(channel) = self.ask("catalog.item", args).await {
                return Some(channel);
            }
        }
        None
    }

    async fn is_favorite(&self, r: &ItemRef) -> bool {
        let args = json!({"refs": [r]});
        let found: Result<Vec<ItemRef>, _> = self.ask("favorites.contains", args).await;
        found.is_ok_and(|f| !f.is_empty())
    }

    /// `lockedNow`: a failed check counts as locked.
    async fn locked(&self, channel: &Channel) -> bool {
        match iptv_core::parental::status(&self.state).await {
            Ok(s) if !s.enabled || s.unlocked => return false,
            Ok(_) => {}
            Err(_) => return true,
        }
        let category = Some(channel.category_id.clone()).filter(|c| !c.is_empty());
        let items = vec![(channel.item_ref.clone(), category)];
        let locked = iptv_core::parental::check(&self.state, items).await;
        locked.map_or(true, |l| !l.is_empty())
    }

    /// `holdsZapTune`: the provider would still count the channel before.
    async fn one_connection(&self, source_id: &str) -> bool {
        let Ok(source) = iptv_core::sources::get(&self.state, source_id).await else {
            return false;
        };
        if source.kind != SourceKind::Xtream {
            return false;
        }
        // The core's stored answer; it asks the panel itself when that is old.
        let status = iptv_core::account::status(&self.state, source_id, false).await;
        match status {
            Ok(Some(s)) => s.max_connections == Some(1),
            _ => true,
        }
    }

    /// Recently watched and the phone remote's display.
    fn record(&self, channel: &Channel, programme: Option<String>) {
        let title = self.title(channel);
        let mut snapshot = json!({"title": title, "contentType": channel.item_ref.content_type});
        if let Some(programme) = &programme {
            snapshot["subtitle"] = json!(programme);
        }
        if let Some(logo) = &channel.logo_url {
            snapshot["posterUrl"] = json!(logo);
        }
        let recent = json!({"ref": channel.item_ref, "snapshot": snapshot});
        self.tell("recent.add", recent);
        if self.state.settings.read().remote_control.enabled {
            let st = iptv_core::player::embedded::state(&self.state);
            let status = json!({
                "isLive": true, "channelName": title, "channelNumber": channel.number,
                "epgNow": programme, "volume": st.volume.round(), "muted": st.muted, "canVolume": true,
            });
            self.tell("remote.reportStatus", json!({"status": status}));
        }
    }

    /// `maybeRedirectToPin` in failover.ts would move this channel.
    async fn pinned_elsewhere(&self, r: &ItemRef) -> bool {
        if self.pins.is_empty() {
            return false;
        }
        let answer: Result<Value, _> = self.ask("live.alternates", json!({"ref": r})).await;
        let key = answer
            .ok()
            .and_then(|a| Some(a.get("key")?.as_str()?.to_string()));
        key.and_then(|k| self.pins.get(&k))
            .is_some_and(|source| *source != r.source_id)
    }
}

/// [`Zapper::asked`] while the page is to repeat the presses.
const ZAP_IN_PAGE: Value = Value::Bool(true);

fn source_context(r: &ItemRef) -> Context {
    Context {
        source_id: r.source_id.clone(),
        ..Context::default()
    }
}

/// `itemKey` in api/types.ts.
fn item_key(r: &ItemRef) -> String {
    format!("{}|{}|{}", r.source_id, r.content_type.as_str(), r.item_id)
}

/// The programmes of the next hours, from the app's own guide.
async fn guide_of(state: &Arc<AppState>, r: &ItemRef) -> Vec<EpgProgram> {
    let now = Utc::now();
    let text = |at: DateTime<Utc>| at.to_rfc3339_opts(SecondsFormat::Secs, true);
    let to = now + chrono::Duration::hours(GUIDE_HOURS);
    iptv_core::epg::programs(state, r.clone(), &text(now), &text(to))
        .await
        .unwrap_or_default()
}

fn on_air(guide: &[EpgProgram]) -> Option<&EpgProgram> {
    let now = Utc::now();
    let at = |t: &str| DateTime::parse_from_rfc3339(t).ok();
    guide
        .iter()
        .find(|p| at(&p.start).is_some_and(|s| s <= now) && at(&p.end).is_some_and(|e| now < e))
}

/// Live TV plays in embedded mpv, so a channel can be tuned here.
pub fn can_tune(state: &AppState) -> bool {
    let settings = state.settings.read();
    settings.live_player.unwrap_or(settings.player) == VideoPlayer::EmbeddedMpv
}

impl Landed {
    /// `stats.record` arguments for what plays.
    pub fn stats(source: &PlayerSource) -> Value {
        let mut stats = json!({"ref": source.item_ref, "title": source.title});
        if let Some(poster) = &source.poster_url {
            stats["posterUrl"] = json!(poster);
        }
        stats
    }

    /// Puts the channel into the records the page starts from: `ResumeRecord`
    /// in store.ts and `Adoption` in handover.ts. `loading`: mpv still opens it.
    pub fn put(self, place: &mut Value, loading: bool) {
        use crate::page_sleep::edit;
        let key = format!("{}|", self.source.url);
        edit(place, "player.resume", "source", json!(self.source));
        for (field, value) in [
            ("key", json!(key)),
            ("loading", json!(loading)),
            ("queue", json!([])),
            ("zapContext", json!(self.context)),
            ("history", json!(self.history)),
            ("durationSeconds", Value::Null),
        ] {
            edit(place, "player.adopt", field, value);
        }
    }
}

/// `plainChannelName` in lib/channelName.ts: a place's tag goes after the name.
fn plain_name(name: &str, strip: bool) -> String {
    if strip {
        return strip_country_prefix(name).to_string();
    }
    let trimmed = name.trim();
    let split = place_before_colon(trimmed)
        .or_else(|| match split_country_prefix(trimmed) {
            (rest, Some(tag)) => Some((tag, rest)),
            _ => None,
        })
        .filter(|(tag, _)| is_place(tag));
    split.map_or_else(|| name.to_string(), |(tag, rest)| format!("{rest} ({tag})"))
}

/// `PLACE_COLON`: "CA EN: SKY SPORTS F1", "CARIB: GLOBO".
fn place_before_colon(name: &str) -> Option<(&str, &str)> {
    let (tag, rest) = name.split_once(':')?;
    let upper = |s: &str| !s.is_empty() && s.chars().all(char::is_uppercase);
    let fits = match tag.split_once(' ') {
        Some((a, b)) => [a, b].iter().all(|s| upper(s) && s.chars().count() == 2),
        None => upper(tag) && (4..=8).contains(&tag.chars().count()),
    };
    (fits && rest.starts_with(char::is_whitespace) && !rest.trim().is_empty())
        .then(|| (tag, rest.trim()))
}

/// `CATEGORY_TAGS`
const CATEGORY_TAGS: [&str; 46] = [
    "MOVIES", "MOVIE", "FILMS", "FILM", "VOD", "SERIES", "SHOWS", "TV", "SPORT", "SPORTS", "NEWS",
    "KIDS", "MUSIC", "DOCU", "DOCS", "ADULT", "XXX", "PPV", "EVENT", "EVENTS", "RADIO", "LIVE",
    "LOCAL", "NFL", "NBA", "MLB", "NHL", "NCAA", "NCAAF", "UFC", "WWE", "24/7", "HD", "FHD", "UHD",
    "SD", "VIP", "RAW", "NEXT", "ENDED", "REPLAY", "PRIME", "SLING", "TUBI", "PLUTO", "PEACOCK",
];
/// `REGION_WORDS`
const REGION_WORDS: [&str; 13] = [
    "LATAM", "LATINO", "EXYU", "CARIB", "ARAB", "ARABIC", "MENA", "NORDIC", "AFRICA", "ASIA",
    "EUROPE", "INTL", "CANADA",
];

/// `isPlaceTag`
fn is_place(tag: &str) -> bool {
    let content = |t: &str| CATEGORY_TAGS.contains(&t);
    if content(tag) {
        return false;
    }
    if REGION_WORDS.contains(&tag) {
        return true;
    }
    if let Some((a, b)) = tag.split_once(' ') {
        let country = |s: &str| s.chars().count() == 2 && s.chars().all(char::is_uppercase);
        return country(a) && country(b) && !content(a) && !content(b);
    }
    let code = |s: &str| {
        (2..=3).contains(&s.chars().count())
            && s.chars()
                .all(|c| c.is_uppercase() || c.is_ascii_digit() || c == '+')
    };
    tag.chars().count() <= 8
        && tag.chars().any(char::is_uppercase)
        && tag.split('-').count() <= 3
        && tag.split('-').all(code)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_places_tag_goes_after_the_name() {
        for (name, want) in [
            ("US| ESPN HD", "ESPN HD (US)"),
            ("EX-YU | RTS 1", "RTS 1 (EX-YU)"),
            ("CA EN: SKY SPORTS F1", "SKY SPORTS F1 (CA EN)"),
            ("LATAM| FOX SPORTS", "FOX SPORTS (LATAM)"),
            ("NBA: Lakers vs Celtics", "NBA: Lakers vs Celtics"),
            ("NEXT | HAWKS VS ARSENAL", "NEXT | HAWKS VS ARSENAL"),
            ("Sky Sports | Main Event", "Sky Sports | Main Event"),
            ("BBC One", "BBC One"),
        ] {
            assert_eq!(plain_name(name, false), want);
        }
        assert_eq!(plain_name("US| ESPN HD", true), "ESPN HD");
    }

    #[test]
    fn the_page_finds_the_channel_tuned_without_it() {
        let r: ItemRef =
            serde_json::from_value(json!({"sourceId": "s", "contentType": "live", "itemId": "2"}))
                .unwrap();
        let source: PlayerSource = serde_json::from_value(
            json!({"url": "http://h/2.ts", "kind": "direct", "title": "Two", "isLive": true, "ref": r}),
        )
        .unwrap();
        let landed = Landed {
            source,
            context: Some(source_context(&r)),
            history: Vec::new(),
        };
        let mut place = json!({"session": {
            "player.resume": r#"{"source":{"url":"http://h/1.ts"},"mode":"embedded-mpv","positionSeconds":9}"#,
            "player.adopt": r#"{"key":"http://h/1.ts|","filled":true,"fullscreen":false,"queue":[{}]}"#,
        }});
        landed.put(&mut place, true);
        let read = |key: &str| -> Value {
            serde_json::from_str(place["session"][key].as_str().unwrap()).unwrap()
        };
        let (resume, adopt) = (read("player.resume"), read("player.adopt"));
        assert_eq!(resume["source"]["title"], "Two");
        assert_eq!(resume["mode"], "embedded-mpv");
        assert_eq!(adopt["key"], "http://h/2.ts|");
        assert_eq!(adopt["zapContext"], json!({"sourceId": "s"}));
        assert_eq!(
            (&adopt["loading"], &adopt["filled"]),
            (&json!(true), &json!(true))
        );
    }
}
