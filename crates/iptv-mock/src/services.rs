//! A second Xtream catalogue whose groups are named after streaming services,
//! for the Streaming page in development and in end-to-end tests.
//!
//! Two accounts on the same `/xtream` panel serve it, both with the password
//! `secret`:
//!
//! - [`STREAMER`] (`streamer`): [`STREAMER_GROUPS`], 18 movie groups, 21
//!   series groups and 4 live groups. Every one of the twelve services has
//!   titles; Netflix and Disney+ also have live groups. Look-alikes that must
//!   not match a service are included (`PARAMOUNT PICTURES`, `UNIVERSAL`,
//!   `TURKISH ATV SERIES`, `PAKISTAN DRAMA`, `US| ROKU ...`).
//! - [`STREAMER2`] (`streamer2`): [`STREAMER2_GROUPS`], four multi-subtitle
//!   groups that repeat titles of `streamer` and add a few of their own, so
//!   two sources give cross-source duplicates.
//!
//! Every other username keeps the base catalogue in [`crate::catalog`].
//!
//! Titles are invented: two to four words built from fixed word lists, each
//! with at least one made-up place or person, so no real film or show can
//! come out. Service names appear only in group names. The whole catalogue is
//! a pure function of the tables below: no clock and no randomness.
//!
//! What a test can rely on:
//!
//! - Group ids, names and exact sizes: [`STREAMER_GROUPS`],
//!   [`STREAMER2_GROUPS`] (`count` is the number of rows the list returns).
//! - Distinct titles per service, kind, account set and language scope:
//!   [`SERVICE_TOTALS`] and [`totals`]. [`distinct_titles`] recomputes any of
//!   them from the generated rows.
//! - Duplicates are exact: a copy has the same name and year as its original
//!   (French copies add the `FR - ` prefix in front of the same name). A title
//!   that is not borrowed by another group appears exactly once.
//! - About one title in five has no year (no `(yyyy)` in its name, an empty
//!   `year`, no release date) and about one in six has no rating (empty
//!   `rating`, `rating_5based` 0).
//! - Years run 2019 to 2026, ratings 5.0 to 9.4, and `added` times fall in the
//!   two years before [`catalog::EPOCH`].
//! - Ids: `streamer` movies from 40001, series from 50001, live channels from
//!   60001; `streamer2` movies from 45001 and series from 55001. Episode ids
//!   are `series_id * 10 + (season - 1) * 3 + episode` (2 seasons of 3).

use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

use axum::http::StatusCode;
use base64::Engine as _;
use serde_json::{json, Map, Value};

use crate::catalog::{self, mix, Programme};
use crate::gen;
use crate::images::{backdrop_url, poster_url};

/// Username of the account serving [`STREAMER_GROUPS`].
pub const STREAMER: &str = "streamer";
/// Username of the account serving [`STREAMER2_GROUPS`].
pub const STREAMER2: &str = "streamer2";

/// The twelve service ids, in the app's order.
pub const SERVICE_IDS: [&str; 12] = [
    "netflix",
    "disney-plus",
    "apple-tv-plus",
    "prime-video",
    "hbo-max",
    "hulu",
    "paramount-plus",
    "peacock",
    "showtime",
    "discovery-plus",
    "crunchyroll",
    "viaplay",
];

/// A mock account that serves this catalogue.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Account {
    Streamer,
    Streamer2,
}

impl Account {
    /// Both accounts, `streamer` first.
    pub const ALL: [Account; 2] = [Account::Streamer, Account::Streamer2];

    /// The account behind `user`, or `None` for any other username.
    pub fn from_user(user: &str) -> Option<Self> {
        match user {
            STREAMER => Some(Self::Streamer),
            STREAMER2 => Some(Self::Streamer2),
            _ => None,
        }
    }

    pub fn username(self) -> &'static str {
        match self {
            Self::Streamer => STREAMER,
            Self::Streamer2 => STREAMER2,
        }
    }

    /// The account's groups, in the order the panel lists them.
    pub fn groups(self) -> &'static [Group] {
        match self {
            Self::Streamer => &STREAMER_GROUPS,
            Self::Streamer2 => &STREAMER2_GROUPS,
        }
    }

    fn first_id(self, kind: Kind) -> u32 {
        match (self, kind) {
            (Self::Streamer, Kind::Movie) => 40_001,
            (Self::Streamer, Kind::Series) => 50_001,
            (Self::Streamer, Kind::Live) => 60_001,
            (Self::Streamer2, Kind::Movie) => 45_001,
            (Self::Streamer2, Kind::Series) => 55_001,
            (Self::Streamer2, Kind::Live) => 65_001,
        }
    }
}

/// Content type of a group.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Kind {
    Movie,
    Series,
    Live,
}

/// What the group name says about language, as the app reads it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GroupLang {
    /// Tagged English (`[EN] HBO`, `US| ...`).
    En,
    /// The name names no language.
    Untagged,
    /// A multi-subtitle group: English-only keeps it.
    Multisub,
    /// Another language (`fr`, `de`, `tr`, `ur`): English-only hides it.
    Other(&'static str),
}

/// Which titles count, by the language of their group.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    /// Groups tagged English or naming no language.
    En,
    /// What the English-only filter keeps: [`Scope::En`] plus multi-subtitle
    /// groups.
    EnglishOnly,
    /// Every group.
    All,
}

impl Scope {
    fn keeps(self, lang: GroupLang) -> bool {
        match self {
            Self::En => matches!(lang, GroupLang::En | GroupLang::Untagged),
            Self::EnglishOnly => !matches!(lang, GroupLang::Other(_)),
            Self::All => true,
        }
    }
}

/// The word lists a group's fresh titles come from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Flavor {
    Drama,
    Kids,
    Docs,
    StandUp,
    Reality,
    Anime,
}

/// Titles a group repeats from an earlier group (of either account): the
/// rows at `offset`, `offset + stride`, ... of group `from`, `count` of them.
#[derive(Debug, Clone, Copy)]
pub struct Borrow {
    pub from: &'static str,
    pub count: usize,
    pub stride: usize,
    pub offset: usize,
}

/// One playlist group.
#[derive(Debug, Clone, Copy)]
pub struct Group {
    /// Xtream `category_id`, unique across both accounts.
    pub id: &'static str,
    pub name: &'static str,
    pub kind: Kind,
    /// The service the app should match the name to; `None` for look-alikes.
    pub service: Option<&'static str>,
    pub lang: GroupLang,
    pub flavor: Flavor,
    /// Exact number of rows (titles or channels) the group lists.
    pub count: usize,
    /// Repeated titles, listed first; the rest are fresh titles.
    pub borrow: Option<Borrow>,
    /// Text in front of every title of the group (`FR - `).
    pub prefix: &'static str,
}

impl Group {
    const fn new(
        id: &'static str,
        name: &'static str,
        kind: Kind,
        service: Option<&'static str>,
        lang: GroupLang,
        flavor: Flavor,
        count: usize,
    ) -> Self {
        Self {
            id,
            name,
            kind,
            service,
            lang,
            flavor,
            count,
            borrow: None,
            prefix: "",
        }
    }

    const fn borrows(
        mut self,
        from: &'static str,
        count: usize,
        stride: usize,
        offset: usize,
    ) -> Self {
        self.borrow = Some(Borrow {
            from,
            count,
            stride,
            offset,
        });
        self
    }

    const fn prefixed(mut self, prefix: &'static str) -> Self {
        self.prefix = prefix;
        self
    }

    /// Titles the group adds that no earlier group has.
    pub const fn fresh(&self) -> usize {
        match self.borrow {
            Some(b) => self.count - b.count,
            None => self.count,
        }
    }
}

use Flavor::{Anime, Docs, Drama, Kids, Reality, StandUp};
use GroupLang::{En, Multisub, Other, Untagged};
use Kind::{Live, Movie, Series};

const NETFLIX: Option<&str> = Some("netflix");
const DISNEY: Option<&str> = Some("disney-plus");
const APPLE: Option<&str> = Some("apple-tv-plus");
const PRIME: Option<&str> = Some("prime-video");
const HBO: Option<&str> = Some("hbo-max");
const HULU: Option<&str> = Some("hulu");
const PARAMOUNT: Option<&str> = Some("paramount-plus");
const PEACOCK: Option<&str> = Some("peacock");
const SHOWTIME: Option<&str> = Some("showtime");
const DISCOVERY: Option<&str> = Some("discovery-plus");
const CRUNCHYROLL: Option<&str> = Some("crunchyroll");
const VIAPLAY: Option<&str> = Some("viaplay");

/// Group id of `NETFLIX MOVIES` (the 4K twin, the French group and
/// `streamer2` repeat its titles).
pub const NETFLIX_MOVIES: &str = "1001";
/// Group id of `NETFLIX MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ`.
pub const NETFLIX_MOVIES_4K: &str = "1002";
/// Group id of `NETFLIX SERIES`.
pub const NETFLIX_SERIES: &str = "2001";
/// Group id of `NETFLIX SERIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ`.
pub const NETFLIX_SERIES_4K: &str = "2002";

/// The `streamer` account's groups: movies, then series, then live.
pub const STREAMER_GROUPS: [Group; 43] = [
    // Movies: 276 rows.
    Group::new(
        NETFLIX_MOVIES,
        "NETFLIX MOVIES",
        Movie,
        NETFLIX,
        Untagged,
        Drama,
        48,
    ),
    Group::new(
        NETFLIX_MOVIES_4K,
        "NETFLIX MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ",
        Movie,
        NETFLIX,
        Untagged,
        Drama,
        12,
    )
    .borrows(NETFLIX_MOVIES, 12, 4, 0),
    Group::new("1003", "NETFLIX KIDS", Movie, NETFLIX, Untagged, Kids, 14),
    Group::new(
        "1004",
        "NETFLIX DOCU-MOVIES",
        Movie,
        NETFLIX,
        Untagged,
        Docs,
        10,
    ),
    Group::new(
        "1005",
        "NETFLIX STAND-UP COMEDY",
        Movie,
        NETFLIX,
        Untagged,
        StandUp,
        8,
    ),
    Group::new(
        "1006",
        "[FR] NETFLIX",
        Movie,
        NETFLIX,
        Other("fr"),
        Drama,
        10,
    )
    .borrows(NETFLIX_MOVIES, 6, 7, 2)
    .prefixed("FR - "),
    Group::new("1007", "DISNEY+ MOVIES", Movie, DISNEY, Untagged, Drama, 30),
    Group::new(
        "1008",
        "DISNEY+ KIDS MOVIES",
        Movie,
        DISNEY,
        Untagged,
        Kids,
        12,
    ),
    Group::new(
        "1009",
        "MARVEL MOVIES (MULTI)",
        Movie,
        DISNEY,
        Untagged,
        Drama,
        10,
    ),
    Group::new("1010", "APPLE+ MOVIES", Movie, APPLE, Untagged, Drama, 20),
    Group::new("1011", "AMAZON MOVIES", Movie, PRIME, Untagged, Drama, 30),
    Group::new("1012", "[EN] AMAZON PRIME+", Movie, PRIME, En, Drama, 10).borrows("1011", 4, 7, 5),
    Group::new("1013", "[EN] HBO", Movie, HBO, En, Drama, 16),
    Group::new(
        "1014",
        "VIAPLAY MOVIES",
        Movie,
        VIAPLAY,
        Untagged,
        Drama,
        14,
    ),
    Group::new(
        "1015",
        "DISCOVERY+ MOVIES",
        Movie,
        DISCOVERY,
        Untagged,
        Docs,
        6,
    ),
    Group::new(
        "1016",
        "SHOWTIME MOVIES",
        Movie,
        SHOWTIME,
        Untagged,
        Drama,
        8,
    ),
    Group::new(
        "1017",
        "PARAMOUNT PICTURES",
        Movie,
        None,
        Untagged,
        Drama,
        10,
    ),
    Group::new("1018", "UNIVERSAL", Movie, None, Untagged, Drama, 8),
    // Series: 300 rows.
    Group::new(
        NETFLIX_SERIES,
        "NETFLIX SERIES",
        Series,
        NETFLIX,
        Untagged,
        Drama,
        40,
    ),
    Group::new(
        NETFLIX_SERIES_4K,
        "NETFLIX SERIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ",
        Series,
        NETFLIX,
        Untagged,
        Drama,
        10,
    )
    .borrows(NETFLIX_SERIES, 10, 4, 0),
    Group::new(
        "2003",
        "NETFLIX ANIME",
        Series,
        NETFLIX,
        Untagged,
        Anime,
        10,
    ),
    Group::new(
        "2004",
        "NETFLIX REALITY",
        Series,
        NETFLIX,
        Untagged,
        Reality,
        8,
    ),
    Group::new(
        "2005",
        "NETFLIX DOCU-SERIES",
        Series,
        NETFLIX,
        Untagged,
        Docs,
        8,
    ),
    Group::new(
        "2006",
        "SRS - NETFLIX [FR]",
        Series,
        NETFLIX,
        Other("fr"),
        Drama,
        8,
    )
    .borrows(NETFLIX_SERIES, 5, 7, 3)
    .prefixed("FR - "),
    Group::new(
        "2007",
        "DISNEY+ SERIES",
        Series,
        DISNEY,
        Untagged,
        Drama,
        24,
    ),
    Group::new(
        "2008",
        "DISNEY+ KIDS SERIES",
        Series,
        DISNEY,
        Untagged,
        Kids,
        10,
    ),
    Group::new(
        "2009",
        "MARVEL SERIES (MULTI)",
        Series,
        DISNEY,
        Untagged,
        Drama,
        6,
    ),
    Group::new("2010", "APPLE+ SERIES", Series, APPLE, Untagged, Drama, 20),
    Group::new("2011", "AMAZON SERIES", Series, PRIME, Untagged, Drama, 24),
    Group::new("2012", "HBO MAX SERIES", Series, HBO, Untagged, Drama, 20),
    Group::new("2013", "SRS - HULU [EN]", Series, HULU, En, Drama, 18),
    Group::new("2014", "PARAMOUNT+", Series, PARAMOUNT, Untagged, Drama, 16),
    Group::new("2015", "PEACOCK", Series, PEACOCK, Untagged, Drama, 14),
    Group::new("2016", "SHOWTIME", Series, SHOWTIME, Untagged, Drama, 10),
    Group::new(
        "2017",
        "DISCOVERY+ SERIES",
        Series,
        DISCOVERY,
        Untagged,
        Docs,
        14,
    ),
    Group::new(
        "2018",
        "CRUNCHYROLL SERIES (MULTI-SUBS)",
        Series,
        CRUNCHYROLL,
        Multisub,
        Anime,
        16,
    ),
    Group::new(
        "2019",
        "VIAPLAY SERIES",
        Series,
        VIAPLAY,
        Untagged,
        Drama,
        12,
    ),
    Group::new(
        "2020",
        "TURKISH ATV SERIES",
        Series,
        None,
        Other("tr"),
        Drama,
        6,
    ),
    Group::new(
        "2021",
        "PAKISTAN DRAMA",
        Series,
        None,
        Other("ur"),
        Drama,
        6,
    ),
    // Live: 17 channels.
    Group::new(
        "3001",
        "US| NETFLIX ON AIR ᴿᴬᵂ ⁶⁰ᶠᵖˢ",
        Live,
        NETFLIX,
        En,
        Drama,
        6,
    ),
    Group::new("3002", "US| PEACOCK ᴿᴬᵂ ⁶⁰ᶠᵖˢ", Live, PEACOCK, En, Drama, 4),
    Group::new(
        "3003",
        "DE| 24/7 DISNEY+ ᴿᴬᵂ",
        Live,
        DISNEY,
        Other("de"),
        Drama,
        4,
    ),
    Group::new("3004", "US| ROKU ᴿᴬᵂ ⁶⁰ᶠᵖˢ", Live, None, En, Drama, 3),
];

/// The `streamer2` account's groups: 34 movie rows and 26 series rows.
pub const STREAMER2_GROUPS: [Group; 4] = [
    Group::new(
        "1501",
        "VOD - NETFLIX [MULTISUB]",
        Movie,
        NETFLIX,
        Multisub,
        Drama,
        24,
    )
    .borrows(NETFLIX_MOVIES, 20, 2, 1),
    Group::new(
        "1502",
        "VOD - DISNEY+ [MULTISUB]",
        Movie,
        DISNEY,
        Multisub,
        Drama,
        10,
    )
    .borrows("1007", 10, 3, 1),
    Group::new(
        "2501",
        "SRS - NETFLIX [MULTISUB]",
        Series,
        NETFLIX,
        Multisub,
        Drama,
        18,
    )
    .borrows(NETFLIX_SERIES, 15, 2, 0),
    Group::new(
        "2502",
        "SRS - APPLE+ [MULTISUB]",
        Series,
        APPLE,
        Multisub,
        Drama,
        8,
    )
    .borrows("2010", 8, 2, 1),
];

/// Rows per kind and account, for tests that count whole lists.
pub const STREAMER_MOVIE_ROWS: usize = 276;
pub const STREAMER_SERIES_ROWS: usize = 300;
pub const STREAMER_LIVE_CHANNELS: usize = 17;
pub const STREAMER2_MOVIE_ROWS: usize = 34;
pub const STREAMER2_SERIES_ROWS: usize = 26;

/// Distinct titles under each language [`Scope`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Scoped {
    pub en: usize,
    pub english_only: usize,
    pub all: usize,
}

impl Scoped {
    pub fn get(&self, scope: Scope) -> usize {
        match scope {
            Scope::En => self.en,
            Scope::EnglishOnly => self.english_only,
            Scope::All => self.all,
        }
    }
}

/// Distinct titles of one kind: `streamer` alone and both accounts together.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Distinct {
    pub streamer: Scoped,
    pub both: Scoped,
}

/// What one service holds across the mock accounts.
///
/// Distinct means one title per name and year, after removing the `FR - `
/// prefix: a group's 4K twin, a French copy and a `streamer2` copy are the
/// same title as the original. Look-alike groups count for no service.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ServiceTotals {
    pub service: &'static str,
    pub movies: Distinct,
    pub series: Distinct,
    /// Channels in the service's live groups (all on `streamer`).
    pub live_channels: usize,
    /// Groups of any kind matched to the service on `streamer`.
    pub groups_streamer: usize,
    /// The same with `streamer2`'s groups added.
    pub groups_both: usize,
}

const fn same(n: usize) -> Scoped {
    Scoped {
        en: n,
        english_only: n,
        all: n,
    }
}

const fn sc(en: usize, english_only: usize, all: usize) -> Scoped {
    Scoped {
        en,
        english_only,
        all,
    }
}

const fn both(n: usize) -> Distinct {
    Distinct {
        streamer: same(n),
        both: same(n),
    }
}

const NONE: Distinct = both(0);

/// Per-service totals, in [`SERVICE_IDS`] order.
///
/// Netflix movies, for example: `NETFLIX MOVIES` 48 + `KIDS` 14 + `DOCU-MOVIES`
/// 10 + `STAND-UP COMEDY` 8 = 80 in English; the French group adds 4 of its
/// own (84 in all languages); `streamer2` adds 4 multi-subtitle ones.
pub const SERVICE_TOTALS: [ServiceTotals; 12] = [
    ServiceTotals {
        service: "netflix",
        movies: Distinct {
            streamer: sc(80, 80, 84),
            both: sc(80, 84, 88),
        },
        series: Distinct {
            streamer: sc(66, 66, 69),
            both: sc(66, 69, 72),
        },
        live_channels: 6,
        groups_streamer: 13,
        groups_both: 15,
    },
    ServiceTotals {
        service: "disney-plus",
        movies: both(52),
        series: both(40),
        live_channels: 4,
        groups_streamer: 7,
        groups_both: 8,
    },
    ServiceTotals {
        service: "apple-tv-plus",
        movies: both(20),
        series: both(20),
        live_channels: 0,
        groups_streamer: 2,
        groups_both: 3,
    },
    ServiceTotals {
        service: "prime-video",
        movies: both(36),
        series: both(24),
        live_channels: 0,
        groups_streamer: 3,
        groups_both: 3,
    },
    ServiceTotals {
        service: "hbo-max",
        movies: both(16),
        series: both(20),
        live_channels: 0,
        groups_streamer: 2,
        groups_both: 2,
    },
    ServiceTotals {
        service: "hulu",
        movies: NONE,
        series: both(18),
        live_channels: 0,
        groups_streamer: 1,
        groups_both: 1,
    },
    ServiceTotals {
        service: "paramount-plus",
        movies: NONE,
        series: both(16),
        live_channels: 0,
        groups_streamer: 1,
        groups_both: 1,
    },
    ServiceTotals {
        service: "peacock",
        movies: NONE,
        series: both(14),
        live_channels: 4,
        groups_streamer: 2,
        groups_both: 2,
    },
    ServiceTotals {
        service: "showtime",
        movies: both(8),
        series: both(10),
        live_channels: 0,
        groups_streamer: 2,
        groups_both: 2,
    },
    ServiceTotals {
        service: "discovery-plus",
        movies: both(6),
        series: both(14),
        live_channels: 0,
        groups_streamer: 2,
        groups_both: 2,
    },
    ServiceTotals {
        service: "crunchyroll",
        movies: NONE,
        series: Distinct {
            streamer: sc(0, 16, 16),
            both: sc(0, 16, 16),
        },
        live_channels: 0,
        groups_streamer: 1,
        groups_both: 1,
    },
    ServiceTotals {
        service: "viaplay",
        movies: both(14),
        series: both(12),
        live_channels: 0,
        groups_streamer: 2,
        groups_both: 2,
    },
];

/// The totals of `service` (an id from [`SERVICE_IDS`]).
pub fn totals(service: &str) -> Option<&'static ServiceTotals> {
    SERVICE_TOTALS.iter().find(|t| t.service == service)
}

/// Seasons per series and episodes per season, as in the base catalogue.
pub const SEASONS: u32 = 2;
pub const EPISODES_PER_SEASON: u32 = 3;

/// Episode id for a series id, 1-based season and episode.
pub fn episode_id(series_id: u32, season: u32, episode: u32) -> u32 {
    series_id * 10 + (season - 1) * EPISODES_PER_SEASON + episode
}

// ---------------------------------------------------------------------------
// Word lists
// ---------------------------------------------------------------------------

const PLACES: [&str; 48] = [
    "Valdera",
    "Thistlemere",
    "Orvane",
    "Kestwick",
    "Marrowby",
    "Brennoch",
    "Corvale",
    "Dunmara",
    "Halvorne",
    "Wrenfield",
    "Ashgrove",
    "Penhallow",
    "Merriton",
    "Graymoor",
    "Oakhaven",
    "Fallowmere",
    "Ravensholt",
    "Ellwood",
    "Brightwater",
    "Westerly",
    "Larkspur",
    "Millbrook",
    "Northcote",
    "Quillon",
    "Rosmere",
    "Tidewell",
    "Umberlee",
    "Varnholm",
    "Whitlock",
    "Yarrowby",
    "Aldermoor",
    "Bellhaven",
    "Dovecliff",
    "Emberlyn",
    "Foxbridge",
    "Glenmorrow",
    "Hollinsby",
    "Isenmoor",
    "Juniper Ridge",
    "Kilbarra",
    "Lowenna",
    "Mossford",
    "Nethercombe",
    "Orrisdale",
    "Pellworth",
    "Redcastle",
    "Saltreach",
    "Tamberlyn",
];

const NOUNS: [&str; 36] = [
    "Accord",
    "Station",
    "Inheritance",
    "Crossing",
    "Ledger",
    "Orchard",
    "Signal",
    "Archive",
    "Circle",
    "Letters",
    "Harvest",
    "Protocol",
    "Notebook",
    "Frontier",
    "Lanterns",
    "Diaries",
    "Bridge",
    "Gambit",
    "Wedding",
    "Pact",
    "Society",
    "Files",
    "Heights",
    "Gate",
    "Affair",
    "Shift",
    "Weekend",
    "Lighthouse",
    "Assembly",
    "Hotel",
    "Expedition",
    "Rivals",
    "Verdict",
    "Reunion",
    "Tapes",
    "Covenant",
];

const PHRASES: [&str; 20] = [
    "Last Train to",
    "Snowfall in",
    "Letters from",
    "The Road to",
    "Return to",
    "The Ghosts of",
    "Lights over",
    "Murder at",
    "The Keepers of",
    "A Week in",
    "Thunder over",
    "The Saints of",
    "Strangers in",
    "Midsummer in",
    "Smoke over",
    "Running from",
    "The Long Way to",
    "Somewhere near",
    "The Widows of",
    "Heirs of",
];

const HEROES: [&str; 12] = [
    "Pip", "Bramble", "Nutmeg", "Tumble", "Moss", "Biscuit", "Juniper", "Pebble", "Wobble",
    "Sprocket", "Clover", "Puddle",
];

const THINGS: [&str; 10] = [
    "Moon Kite",
    "Lost Lantern",
    "Paper Dragon",
    "Cloud Map",
    "Singing Shell",
    "Clockwork Garden",
    "Snow Engine",
    "Pocket Comet",
    "Button Planet",
    "Treetop Train",
];

const DOC_SUBTITLES: [&str; 10] = [
    "A River Year",
    "The Last Shepherds",
    "Voices of the Valley",
    "After the Flood",
    "Fire Season",
    "The Lighthouse Keepers",
    "Ten Thousand Birds",
    "The Quiet Coast",
    "Under the Ice",
    "The Salt Road",
];

const SPECIALS: [&str; 12] = [
    "Too Early for This",
    "Live from the Basement",
    "No Notes",
    "Kitchen Table Politics",
    "Overqualified",
    "Small Talk",
    "Say It Twice",
    "The Dentist Years",
    "Ask Me Later",
    "Group Chat",
    "Reply All",
    "Middle Seat",
];

const REALITY_SHOWS: [&str; 6] = [
    "Bake Battle",
    "House Swap",
    "Island Escape",
    "Wedding Rush",
    "Supper Club",
    "Dating Lodge",
];

const ANIME_WORDS: [&str; 12] = [
    "Hoshikaze",
    "Tsukimaru",
    "Raikoden",
    "Aomizuki",
    "Kazenari",
    "Shirogumo",
    "Yumehara",
    "Hibikiri",
    "Sorakane",
    "Mikazuchi",
    "Kurenai-dori",
    "Hanabiro",
];

const ANIME_NOUNS: [&str; 8] = [
    "Blade Chronicle",
    "Academy",
    "Drift",
    "Requiem",
    "Frontier",
    "Saga",
    "Rhapsody",
    "Brigade",
];

const FIRST_NAMES: [&str; 24] = [
    "Ada", "Bram", "Cleo", "Dario", "Edda", "Felix", "Greta", "Hugo", "Isla", "Jonah", "Kaia",
    "Leon", "Maren", "Nico", "Odile", "Pavel", "Quinn", "Rosa", "Silas", "Tilde", "Ulric", "Vera",
    "Wes", "Yara",
];

const LAST_NAMES: [&str; 24] = [
    "Ashdown",
    "Brevik",
    "Castellan",
    "Dorne",
    "Elstrom",
    "Fairweather",
    "Galloway",
    "Hartigan",
    "Ivers",
    "Jessop",
    "Kovac",
    "Lindqvist",
    "Marchetti",
    "Norberg",
    "Okafor",
    "Pellham",
    "Quayle",
    "Rourke",
    "Stavros",
    "Thorne",
    "Underhill",
    "Varga",
    "Whitcombe",
    "Zeller",
];

const DRAMA_GENRES: [&str; 12] = [
    "Thriller",
    "Drama",
    "Mystery",
    "Crime Drama",
    "Science Fiction",
    "Romantic Comedy",
    "Action Thriller",
    "Period Drama",
    "Psychological Thriller",
    "Heist Comedy",
    "Western",
    "Horror",
];
const KIDS_GENRES: [&str; 4] = [
    "Animated Family Adventure",
    "Family Comedy",
    "Animated Fantasy",
    "Musical Family",
];
const DOC_GENRES: [&str; 5] = [
    "Nature Documentary",
    "History Documentary",
    "True Crime Documentary",
    "Science Documentary",
    "Travel Documentary",
];
const REALITY_GENRES: [&str; 4] = [
    "Reality Competition",
    "Dating Reality",
    "Home Makeover",
    "Cooking Competition",
];
const ANIME_GENRES: [&str; 4] = [
    "Action Anime",
    "Fantasy Anime",
    "Slice of Life Anime",
    "Science Fiction Anime",
];

const SUBJECTS: [&str; 12] = [
    "A retired cartographer",
    "A reluctant heiress",
    "A night-shift paramedic",
    "A disgraced magistrate",
    "The youngest deckhand of a ferry crew",
    "A small-town archivist",
    "An exhausted wedding planner",
    "A former chess prodigy",
    "A lighthouse engineer",
    "A retired schoolteacher",
    "A widowed beekeeper",
    "An ambitious junior detective",
];

const HOOKS: [&str; 12] = [
    "uncovers a forged will that ties every family",
    "has one week to find a missing courier",
    "inherits a failing hotel and the debts hidden inside it",
    "is drawn into a smuggling ring run out of the harbour",
    "starts receiving letters dated ten years ahead",
    "agrees to one last job that goes wrong by the first bend",
    "must win back a town that stopped trusting them",
    "follows a stolen painting through a winter festival",
    "finds a stranger living in the family's boarded-up shop",
    "keeps a promise that costs more every night",
    "chases a rumour about a ship that never docked",
    "runs for mayor to settle a forty-year-old feud",
];

const KID_QUESTS: [&str; 6] = [
    "sets out to bring the {thing} home before the first snow",
    "and a very nervous owl follow the {thing} across the rooftops",
    "builds a {thing} from spare buttons and cannot make it stop",
    "must return the {thing} before the town wakes up",
    "races the twins next door to find the {thing}",
    "learns that the {thing} only works when friends share it",
];

const DOC_LINES: [&str; 5] = [
    "A year with the people and wildlife of {place}, filmed across four seasons.",
    "Divers, farmers and historians piece together what happened to {place} after the storm.",
    "Rare footage follows the last working families of {place} through one hard winter.",
    "Scientists return to {place} to measure how fast the coast is changing.",
    "An unsolved case from {place} is reopened with every surviving witness.",
];

const SET_TOPICS: [&str; 6] = [
    "family group chats, airport security and their landlord",
    "turning forty, gym memberships and their mother's opinions",
    "dating apps, flat-pack furniture and small talk",
    "office parties, noisy neighbours and the price of coffee",
    "growing up by the sea and never learning to swim",
    "parenting, parking and parish council meetings",
];

const REALITY_LINES: [&str; 4] = [
    "Twelve strangers move into a farmhouse outside {place} and compete for a life-changing prize.",
    "Couples trade homes across {place} and live with each other's choices for a week.",
    "Home cooks from around {place} face a new challenge every night.",
    "Singles spend a summer in {place} with one rule: no phones.",
];

const ANIME_LINES: [&str; 4] = [
    "In a city of floating rail lines, a young courier carries a message that could end a hundred-year war.",
    "A girl who hears the weather joins an academy for storm pilots.",
    "Two rival swordsmiths race to forge the blade that will choose the next guardian.",
    "A crew of misfits salvages wrecks in the drifting islands above the sea of clouds.",
];

const LIVE_CHANNELS: [(&str, &[&str]); 4] = [
    (
        "3001",
        &[
            "Netflix On Air: Thrillers",
            "Netflix On Air: Comedy",
            "Netflix On Air: Kids",
            "Netflix On Air: True Stories",
            "Netflix On Air: Anime",
            "Netflix On Air: Reality",
        ],
    ),
    (
        "3002",
        &[
            "Peacock Live: Sitcoms",
            "Peacock Live: Crime Files",
            "Peacock Live: Late Night",
            "Peacock Live: Classics",
        ],
    ),
    (
        "3003",
        &[
            "24/7 Disney+ Animation",
            "24/7 Disney+ Abenteuer",
            "24/7 Disney+ Familie",
            "24/7 Disney+ Marvel",
        ],
    ),
    (
        "3004",
        &[
            "Roku Channel: Westerns",
            "Roku Channel: Kitchen",
            "Roku Channel: Game Night",
        ],
    ),
];

// ---------------------------------------------------------------------------
// The generated catalogue
// ---------------------------------------------------------------------------

/// One invented title, shared by all of its copies.
#[derive(Debug, Clone)]
pub struct Title {
    /// The name without prefix or year.
    pub name: String,
    pub slug: String,
    pub year: Option<u32>,
    pub rating: Option<f64>,
    pub genre: &'static str,
    pub plot: String,
    pub director: String,
    pub cast: String,
    /// When the first copy was added (Unix seconds).
    pub added: i64,
    pub kind: Kind,
}

/// One row of a movie or series group.
#[derive(Debug, Clone)]
pub struct Row {
    pub id: u32,
    /// Index into [`Catalogue::titles`].
    pub title: usize,
    /// Prefix, name and year as the panel lists it: `FR - Name (2024)`.
    pub name: String,
    /// Prefix and name, without the year.
    pub display: String,
    pub added: i64,
}

/// One live channel.
#[derive(Debug, Clone)]
pub struct Channel {
    pub id: u32,
    pub name: &'static str,
    pub epg_id: String,
}

/// A group with its generated rows.
#[derive(Debug)]
pub struct BuiltGroup {
    pub account: Account,
    pub group: &'static Group,
    /// Movie or series rows (empty for live groups).
    pub rows: Vec<Row>,
    /// Channels (empty for movie and series groups).
    pub channels: Vec<Channel>,
}

/// Every group of both accounts with its rows.
#[derive(Debug)]
pub struct Catalogue {
    pub titles: Vec<Title>,
    pub groups: Vec<BuiltGroup>,
    rows_by_id: HashMap<u32, (usize, usize)>,
    channels_by_id: HashMap<u32, (usize, usize)>,
    slugs: HashMap<String, usize>,
}

impl Catalogue {
    /// The groups of `account` of content type `kind`, in panel order.
    pub fn groups_of(&self, account: Account, kind: Kind) -> impl Iterator<Item = &BuiltGroup> {
        self.groups
            .iter()
            .filter(move |g| g.account == account && g.group.kind == kind)
    }

    /// A movie or series row by id, with its group. Ids are unique across
    /// both accounts and both kinds.
    pub fn row(&self, id: u32) -> Option<(&BuiltGroup, &Row)> {
        let &(g, r) = self.rows_by_id.get(&id)?;
        let group = &self.groups[g];
        Some((group, &group.rows[r]))
    }

    /// A live channel by id, with its group.
    pub fn channel(&self, id: u32) -> Option<(&BuiltGroup, &Channel)> {
        let &(g, c) = self.channels_by_id.get(&id)?;
        let group = &self.groups[g];
        Some((group, &group.channels[c]))
    }

    pub fn title(&self, row: &Row) -> &Title {
        &self.titles[row.title]
    }
}

/// The catalogue, built on first use.
pub fn catalogue() -> &'static Catalogue {
    static CATALOGUE: OnceLock<Catalogue> = OnceLock::new();
    CATALOGUE.get_or_init(build)
}

/// The proper-case title for a poster or backdrop slug, so generated
/// artwork shows the real name.
pub fn title_for_slug(slug: &str) -> Option<&'static str> {
    let c = catalogue();
    c.slugs.get(slug).map(|&i| c.titles[i].name.as_str())
}

/// Lower-case letters and digits only: two names with the same fold would
/// look like one title to the app, so fresh names must differ in it.
fn fold(name: &str) -> String {
    name.chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn slug(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for c in name.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    out.trim_end_matches('-').to_string()
}

fn pick<'a>(list: &[&'a str], h: u64) -> &'a str {
    list[(h % list.len() as u64) as usize]
}

fn person(h: u64) -> String {
    format!("{} {}", pick(&FIRST_NAMES, h), pick(&LAST_NAMES, h >> 7))
}

struct Names {
    used: HashSet<String>,
    cursor: HashMap<Flavor, u64>,
}

impl Names {
    /// The next unused name of `flavor`, and the place it mentions (or one
    /// to set the plot in).
    fn next(&mut self, flavor: Flavor) -> (String, &'static str) {
        loop {
            let j = self.cursor.entry(flavor).or_insert(0);
            let h = mix((flavor as u64 + 1).wrapping_mul(0x5851_F42D) ^ *j);
            *j += 1;
            let place = pick(&PLACES, h >> 8);
            let name = match flavor {
                Drama => match h % 3 {
                    0 => format!("{place} {}", pick(&NOUNS, h >> 16)),
                    1 => format!("The {place} {}", pick(&NOUNS, h >> 16)),
                    _ => format!("{} {place}", pick(&PHRASES, h >> 24)),
                },
                Kids => match h % 3 {
                    0 => format!(
                        "{} and the {}",
                        pick(&HEROES, h >> 16),
                        pick(&THINGS, h >> 24)
                    ),
                    1 => format!("{}'s {}", pick(&HEROES, h >> 16), pick(&THINGS, h >> 24)),
                    _ => format!("The {} of {place}", pick(&THINGS, h >> 24)),
                },
                Docs => match h % 3 {
                    0 | 1 => format!("{place}: {}", pick(&DOC_SUBTITLES, h >> 16)),
                    _ => format!("Wild {place}"),
                },
                StandUp => format!(
                    "{} {}: {}",
                    pick(&FIRST_NAMES, h >> 16),
                    pick(&LAST_NAMES, h >> 24),
                    pick(&SPECIALS, h >> 32)
                ),
                Reality => match h % 4 {
                    0 => format!("Love in {place}"),
                    _ => format!("{place} {}", pick(&REALITY_SHOWS, h >> 16)),
                },
                Anime => format!(
                    "{} {}",
                    pick(&ANIME_WORDS, h >> 16),
                    pick(&ANIME_NOUNS, h >> 24)
                ),
            };
            if self.used.insert(fold(&name)) {
                return (name, place);
            }
        }
    }
}

fn plot(flavor: Flavor, name: &str, place: &str, h: u64) -> String {
    match flavor {
        Drama => format!(
            "{} {} in {place}.",
            pick(&SUBJECTS, h),
            pick(&HOOKS, h >> 9)
        ),
        Kids => {
            let hero = name.split([' ', '\'']).next().unwrap_or(name);
            let hero = if HEROES.contains(&hero) {
                hero
            } else {
                pick(&HEROES, h)
            };
            let thing = THINGS
                .iter()
                .find(|t| name.contains(*t))
                .copied()
                .unwrap_or_else(|| pick(&THINGS, h >> 5));
            format!(
                "{hero} {}.",
                pick(&KID_QUESTS, h >> 11).replace("{thing}", &thing.to_lowercase())
            )
        }
        Docs => pick(&DOC_LINES, h >> 3).replace("{place}", place),
        StandUp => {
            let who = name.split(':').next().unwrap_or(name);
            format!(
                "{who} takes the stage for an hour on {}.",
                pick(&SET_TOPICS, h >> 4)
            )
        }
        Reality => pick(&REALITY_LINES, h >> 6).replace("{place}", place),
        Anime => pick(&ANIME_LINES, h >> 6).to_string(),
    }
}

fn genre(flavor: Flavor, h: u64) -> &'static str {
    match flavor {
        Drama => pick(&DRAMA_GENRES, h),
        Kids => pick(&KIDS_GENRES, h),
        Docs => pick(&DOC_GENRES, h),
        StandUp => "Stand-Up Comedy",
        Reality => pick(&REALITY_GENRES, h),
        Anime => pick(&ANIME_GENRES, h),
    }
}

const DAY: i64 = 86_400;

fn fresh_title(names: &mut Names, flavor: Flavor, kind: Kind, n: usize) -> Title {
    let (name, place) = names.next(flavor);
    let h = mix(0xC0FF_EE00 ^ n as u64);
    // Exact shares: one title in five without a year, one in six unrated.
    let year = (n % 5 != 3).then(|| 2019 + (h % 8) as u32);
    let rating = (n % 6 != 1).then(|| (50 + (h >> 12) % 45) as f64 / 10.0);
    Title {
        slug: slug(&name),
        plot: plot(flavor, &name, place, h >> 20),
        genre: genre(flavor, h >> 28),
        director: person(h >> 33),
        cast: (0..4)
            .map(|i| person(mix(h ^ (i + 1))))
            .collect::<Vec<_>>()
            .join(", "),
        added: catalog::EPOCH - DAY - (mix(h ^ 0xADDE) % (690 * DAY) as u64) as i64,
        year,
        rating,
        kind,
        name,
    }
}

fn build() -> Catalogue {
    let mut names = Names {
        used: HashSet::new(),
        cursor: HashMap::new(),
    };
    let mut titles: Vec<Title> = Vec::new();
    let mut groups: Vec<BuiltGroup> = Vec::new();
    let mut by_group: HashMap<&'static str, usize> = HashMap::new();
    for account in Account::ALL {
        let mut next_id: HashMap<Kind, u32> = HashMap::new();
        for group in account.groups() {
            let id_of = |next: &mut HashMap<Kind, u32>| {
                let id = next
                    .entry(group.kind)
                    .or_insert(account.first_id(group.kind));
                let out = *id;
                *id += 1;
                out
            };
            let mut built = BuiltGroup {
                account,
                group,
                rows: Vec::new(),
                channels: Vec::new(),
            };
            if group.kind == Kind::Live {
                let list = LIVE_CHANNELS
                    .iter()
                    .find(|(id, _)| *id == group.id)
                    .map(|(_, l)| *l)
                    .unwrap_or_default();
                for name in list {
                    built.channels.push(Channel {
                        id: id_of(&mut next_id),
                        name,
                        epg_id: format!("{}.svc", slug(name)),
                    });
                }
            } else {
                let mut picks: Vec<usize> = Vec::new();
                if let Some(b) = group.borrow {
                    let from = &groups[by_group[b.from]];
                    picks.extend((0..b.count).map(|i| from.rows[b.offset + i * b.stride].title));
                }
                for _ in 0..group.fresh() {
                    let n = titles.len();
                    titles.push(fresh_title(&mut names, group.flavor, group.kind, n));
                    picks.push(n);
                }
                for t in picks {
                    let id = id_of(&mut next_id);
                    let title = &titles[t];
                    let display = format!("{}{}", group.prefix, title.name);
                    let name = match title.year {
                        Some(y) if group.kind == Kind::Movie => format!("{display} ({y})"),
                        _ => display.clone(),
                    };
                    // A copy arrives up to a month after the original.
                    let added = if built.rows.iter().any(|r| r.title == t)
                        || groups.iter().any(|g| g.rows.iter().any(|r| r.title == t))
                    {
                        (title.added + (mix(u64::from(id)) % 30) as i64 * DAY).min(catalog::EPOCH)
                    } else {
                        title.added
                    };
                    built.rows.push(Row {
                        id,
                        title: t,
                        name,
                        display,
                        added,
                    });
                }
            }
            by_group.insert(group.id, groups.len());
            groups.push(built);
        }
    }
    let mut rows_by_id = HashMap::new();
    let mut channels_by_id = HashMap::new();
    for (g, group) in groups.iter().enumerate() {
        for (r, row) in group.rows.iter().enumerate() {
            rows_by_id.insert(row.id, (g, r));
        }
        for (c, ch) in group.channels.iter().enumerate() {
            channels_by_id.insert(ch.id, (g, c));
        }
    }
    let slugs = titles
        .iter()
        .enumerate()
        .map(|(i, t)| (t.slug.clone(), i))
        .collect();
    Catalogue {
        titles,
        groups,
        rows_by_id,
        channels_by_id,
        slugs,
    }
}

/// Distinct titles of `service` and `kind` in the groups of `accounts` whose
/// language `scope` keeps, recomputed from the generated rows: one per name
/// and year, prefixes ignored.
pub fn distinct_titles(service: &str, kind: Kind, accounts: &[Account], scope: Scope) -> usize {
    let c = catalogue();
    let mut keys: HashSet<(String, Option<u32>)> = HashSet::new();
    for g in &c.groups {
        if !accounts.contains(&g.account)
            || g.group.kind != kind
            || g.group.service != Some(service)
            || !scope.keeps(g.group.lang)
        {
            continue;
        }
        for row in &g.rows {
            let t = c.title(row);
            keys.insert((fold(&t.name), t.year));
        }
    }
    keys.len()
}

// ---------------------------------------------------------------------------
// player_api payloads
// ---------------------------------------------------------------------------

fn rating5(r: f64) -> f64 {
    (r * 5.0).round() / 10.0
}

fn rating_fields(rating: Option<f64>) -> (String, f64) {
    match rating {
        Some(r) => (format!("{r:.1}"), rating5(r)),
        None => (String::new(), 0.0),
    }
}

fn year_text(year: Option<u32>) -> String {
    year.map(|y| y.to_string()).unwrap_or_default()
}

fn categories(account: Account, kind: Kind) -> Value {
    Value::Array(
        account
            .groups()
            .iter()
            .filter(|g| g.kind == kind)
            .map(|g| json!({ "category_id": g.id, "category_name": g.name, "parent_id": 0 }))
            .collect(),
    )
}

fn category_ids(id: &str) -> Value {
    json!([id.parse::<u32>().unwrap_or(0)])
}

fn rows_of<'a>(
    account: Account,
    kind: Kind,
    category: Option<&'a str>,
) -> impl Iterator<Item = (usize, &'static BuiltGroup, &'static Row)> + 'a {
    catalogue()
        .groups_of(account, kind)
        .flat_map(|g| g.rows.iter().map(move |r| (g, r)))
        .enumerate()
        .filter(move |(_, (g, _))| category.is_none_or(|c| g.group.id == c))
        .map(|(i, (g, r))| (i, g, r))
}

/// `get_vod_streams` for a service account.
pub fn vod_streams(account: Account, base: &str, category: Option<&str>) -> Value {
    let c = catalogue();
    Value::Array(
        rows_of(account, Kind::Movie, category)
            .map(|(i, g, row)| {
                let t = c.title(row);
                let (rating, rating5) = rating_fields(t.rating);
                json!({
                    "num": i + 1,
                    "name": row.name,
                    "title": row.display,
                    "year": year_text(t.year),
                    "stream_type": "movie",
                    "stream_id": row.id,
                    "stream_icon": poster_url(base, &t.slug),
                    "rating": rating,
                    "rating_5based": rating5,
                    "added": row.added.to_string(),
                    "is_adult": 0,
                    "category_id": g.group.id,
                    "category_ids": category_ids(g.group.id),
                    "container_extension": "mp4",
                    "custom_sid": "",
                    "direct_source": ""
                })
            })
            .collect(),
    )
}

fn runtime_secs(id: u32) -> u32 {
    5_100 + (mix(u64::from(id) * 13 + 5) % 3_000) as u32
}

fn release_date(t: &Title, h: u64) -> String {
    match t.year {
        Some(y) => format!("{y}-{:02}-{:02}", h % 12 + 1, (h >> 4) % 28 + 1),
        None => String::new(),
    }
}

fn tmdb_id(row: &Row) -> u32 {
    700_000 + row.title as u32
}

/// `get_vod_info` for a service account. Ids of the other account, series
/// ids and unknown ids answer `{"info":[],"movie_data":[]}`.
pub fn vod_info(account: Account, base: &str, id: u32) -> Value {
    let c = catalogue();
    let Some((g, row)) = c
        .row(id)
        .filter(|(g, _)| g.account == account && g.group.kind == Kind::Movie)
    else {
        return json!({ "info": [], "movie_data": [] });
    };
    let t = c.title(row);
    let secs = runtime_secs(id);
    let (rating, _) = rating_fields(t.rating);
    let release = release_date(t, mix(row.title as u64));
    json!({
        "info": {
            "kinopoisk_url": "",
            "tmdb_id": tmdb_id(row).to_string(),
            "name": row.display,
            "o_name": t.name,
            "cover_big": poster_url(base, &t.slug),
            "movie_image": poster_url(base, &t.slug),
            "releasedate": release,
            "release_date": release,
            "episode_run_time": (secs / 60).to_string(),
            "youtube_trailer": "",
            "director": t.director,
            "actors": t.cast,
            "cast": t.cast,
            "description": t.plot,
            "plot": t.plot,
            "age": "12",
            "rating_count_kinopoisk": 0,
            "country": "United States",
            "genre": t.genre,
            "backdrop_path": [backdrop_url(base, &t.slug)],
            "duration_secs": secs,
            "duration": catalog::hms(secs),
            "video": { "codec_name": "h264", "width": 320, "height": 180 },
            "audio": { "codec_name": "aac", "channels": 1 },
            "bitrate": 64,
            "rating": rating,
            "rating_imdb": rating,
            "status": "Released",
            "runtime": (secs / 60).to_string()
        },
        "movie_data": {
            "stream_id": id,
            "name": row.name,
            "title": row.display,
            "year": year_text(t.year),
            "added": row.added.to_string(),
            "category_id": g.group.id,
            "category_ids": category_ids(g.group.id),
            "container_extension": "mp4",
            "custom_sid": "",
            "direct_source": ""
        }
    })
}

fn series_fields(base: &str, g: &BuiltGroup, row: &Row, t: &Title) -> Map<String, Value> {
    let (rating, rating5) = rating_fields(t.rating);
    let release = release_date(t, mix(row.title as u64));
    let v = json!({
        "name": row.display,
        "title": row.display,
        "year": year_text(t.year),
        "cover": poster_url(base, &t.slug),
        "plot": t.plot,
        "cast": t.cast,
        "director": t.director,
        "genre": t.genre,
        "releaseDate": release,
        "release_date": release,
        "last_modified": row.added.to_string(),
        "rating": rating,
        "rating_5based": rating5,
        "backdrop_path": [backdrop_url(base, &t.slug)],
        "youtube_trailer": "",
        "episode_run_time": "45",
        "category_id": g.group.id,
        "category_ids": category_ids(g.group.id)
    });
    match v {
        Value::Object(m) => m,
        _ => Map::new(),
    }
}

/// `get_series` for a service account.
pub fn series_list(account: Account, base: &str, category: Option<&str>) -> Value {
    let c = catalogue();
    Value::Array(
        rows_of(account, Kind::Series, category)
            .map(|(i, g, row)| {
                let mut m = Map::new();
                m.insert("num".into(), json!(i + 1));
                m.insert("stream_type".into(), json!("series"));
                m.insert("series_id".into(), json!(row.id));
                m.extend(series_fields(base, g, row, c.title(row)));
                Value::Object(m)
            })
            .collect(),
    )
}

fn episode_title(series_id: u32, season: u32, episode: u32) -> &'static str {
    let h = mix(u64::from(episode_id(series_id, season, episode)));
    catalog::EPISODE_TITLES[(h % catalog::EPISODE_TITLES.len() as u64) as usize]
}

/// `get_series_info` for a service account: 2 seasons of 3 episodes. Ids of
/// the other account, movie ids and unknown ids answer empty collections.
pub fn series_info(account: Account, base: &str, id: u32) -> Value {
    let c = catalogue();
    let Some((g, row)) = c
        .row(id)
        .filter(|(g, _)| g.account == account && g.group.kind == Kind::Series)
    else {
        return json!({ "seasons": [], "info": [], "episodes": [] });
    };
    let t = c.title(row);
    let first_year = t.year.unwrap_or(2024);
    let mut seasons = Vec::new();
    let mut episodes = Map::new();
    for season in 1..=SEASONS {
        seasons.push(json!({
            "air_date": t.year.map(|_| format!("{}-0{}-01", first_year + season - 1, season + 2)).unwrap_or_default(),
            "episode_count": EPISODES_PER_SEASON,
            "id": id * 100 + season,
            "name": format!("Season {season}"),
            "overview": format!("Season {season} of {}.", t.name),
            "season_number": season,
            "vote_average": t.rating.unwrap_or(0.0),
            "cover": poster_url(base, &t.slug),
            "cover_big": poster_url(base, &t.slug)
        }));
        let list: Vec<Value> = (1..=EPISODES_PER_SEASON)
            .map(|ep| {
                let eid = episode_id(id, season, ep);
                let secs = 2_400 + (mix(u64::from(eid)) % 1_200) as u32;
                let name = episode_title(id, season, ep);
                json!({
                    "id": eid.to_string(),
                    "episode_num": ep,
                    "title": format!("{} - S{season:02}E{ep:02} - {name}", row.display),
                    "container_extension": "mp4",
                    "info": {
                        "tmdb_id": tmdb_id(row) * 10 + (season - 1) * EPISODES_PER_SEASON + ep,
                        "releasedate": t.year.map(|_| format!("{}-0{}-{:02}", first_year + season - 1, season + 2, ep * 7)).unwrap_or_default(),
                        "plot": format!("{} Episode {ep} of season {season}.", t.plot),
                        "duration_secs": secs,
                        "duration": catalog::hms(secs),
                        "movie_image": backdrop_url(base, &t.slug),
                        "bitrate": 64,
                        "rating": t.rating.unwrap_or(0.0),
                        "season": season.to_string(),
                        "name": name
                    },
                    "custom_sid": "",
                    "added": (row.added - i64::from(SEASONS * EPISODES_PER_SEASON - (season - 1) * EPISODES_PER_SEASON - ep) * 7 * DAY).to_string(),
                    "season": season,
                    "direct_source": ""
                })
            })
            .collect();
        episodes.insert(season.to_string(), Value::Array(list));
    }
    let mut info = series_fields(base, g, row, t);
    info.insert("last_modified".into(), json!(row.added.to_string()));
    json!({
        "seasons": seasons,
        "info": Value::Object(info),
        "episodes": episodes
    })
}

/// `get_live_streams` for a service account.
pub fn live_streams(account: Account, base: &str, category: Option<&str>) -> Value {
    Value::Array(
        catalogue()
            .groups_of(account, Kind::Live)
            .flat_map(|g| g.channels.iter().map(move |ch| (g, ch)))
            .enumerate()
            .filter(|(_, (g, _))| category.is_none_or(|c| g.group.id == c))
            .map(|(i, (g, ch))| {
                json!({
                    "num": i + 1,
                    "name": ch.name,
                    "stream_type": "live",
                    "stream_id": ch.id,
                    "stream_icon": gen::logo_url(base, &ch.epg_id),
                    "epg_channel_id": ch.epg_id,
                    "added": (catalog::EPOCH - i64::from(ch.id % 1_000) * 3_600).to_string(),
                    "is_adult": 0,
                    "category_id": g.group.id,
                    "category_ids": category_ids(g.group.id),
                    "custom_sid": "",
                    "tv_archive": 0,
                    "direct_source": "",
                    "tv_archive_duration": 0,
                    "thumbnail": ""
                })
            })
            .collect(),
    )
}

/// Titles a service channel airs: its service's titles on `streamer`, or
/// every look-alike movie for a channel of no service.
fn airable(group: &Group) -> Vec<&'static Row> {
    let c = catalogue();
    c.groups
        .iter()
        .filter(|g| g.account == Account::Streamer && g.group.kind != Kind::Live)
        .filter(|g| g.group.lang != GroupLang::Other("fr"))
        .filter(|g| match group.service {
            Some(_) => g.group.service == group.service,
            None => g.group.service.is_none() && g.group.kind == Kind::Movie,
        })
        .flat_map(|g| g.rows.iter())
        .collect()
}

/// The schedule of a service channel between `from` and `to`: whole days
/// planned from midnight with slots drawn from a hash of the channel and the
/// start time, so any window over the same days gives the same programmes.
pub fn channel_schedule(id: u32, from: i64, to: i64) -> Vec<Programme> {
    let c = catalogue();
    let Some((g, _)) = c.channel(id) else {
        return Vec::new();
    };
    let pool = airable(g.group);
    if pool.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut day = catalog::day_start(from);
    while day < to {
        let next_day = day + DAY;
        let mut t = day;
        while t < next_day {
            let h = mix(u64::from(id).wrapping_mul(1_000_003) ^ t as u64);
            let row = pool[(h % pool.len() as u64) as usize];
            let title = c.title(row);
            let series = title.kind == Kind::Series;
            let len = if series {
                [45, 60, 45][(h >> 8) as usize % 3]
            } else {
                [90, 120, 105][(h >> 8) as usize % 3]
            } * 60;
            let stop = (t + len).min(next_day);
            if stop > from && t < to {
                let (sub_title, episode_ns) = if series {
                    let season = (h >> 20) % u64::from(SEASONS);
                    let ep = (h >> 24) % u64::from(EPISODES_PER_SEASON);
                    (
                        Some(episode_title(row.id, season as u32 + 1, ep as u32 + 1).to_string()),
                        Some(format!("{season}.{ep}.0/1")),
                    )
                } else {
                    (None, None)
                };
                out.push(Programme {
                    start: t,
                    stop,
                    title: title.name.clone(),
                    sub_title,
                    desc: title.plot.clone(),
                    category: if series { "Series" } else { "Movie" },
                    episode_ns,
                });
            }
            t = stop;
        }
        day = next_day;
    }
    out
}

fn b64(s: &str) -> String {
    base64::engine::general_purpose::STANDARD.encode(s.as_bytes())
}

fn epg_listing(ch: &Channel, p: &Programme, now: i64, with_flags: bool) -> Value {
    let mut v = json!({
        "id": p.id(ch.id as usize).to_string(),
        "epg_id": ch.epg_id,
        "title": b64(&p.title),
        "lang": "en",
        "start": catalog::sql_time(p.start),
        "end": catalog::sql_time(p.stop),
        "description": b64(&p.desc),
        "channel_id": ch.epg_id,
        "start_timestamp": p.start.to_string(),
        "stop_timestamp": p.stop.to_string(),
        "stream_id": ch.id.to_string()
    });
    if with_flags {
        v["now_playing"] = json!(u8::from(p.start <= now && now < p.stop));
        v["has_archive"] = json!(0);
    }
    v
}

fn own_channel(account: Account, id: u32) -> Option<&'static Channel> {
    catalogue()
        .channel(id)
        .filter(|(g, _)| g.account == account)
        .map(|(_, ch)| ch)
}

/// `get_short_epg` for a service channel: the programme airing now and the
/// following ones, titles and descriptions in base64.
pub fn short_epg(account: Account, id: u32, now: i64, limit: usize) -> Value {
    let Some(ch) = own_channel(account, id) else {
        return json!({ "epg_listings": [] });
    };
    let mut list = channel_schedule(id, now, now + 2 * DAY);
    list.retain(|p| p.stop > now);
    list.truncate(limit);
    let list: Vec<Value> = list
        .iter()
        .map(|p| epg_listing(ch, p, now, false))
        .collect();
    json!({ "epg_listings": list })
}

/// `get_simple_data_table` for a service channel: yesterday to tomorrow.
pub fn simple_data_table(account: Account, id: u32, now: i64) -> Value {
    let Some(ch) = own_channel(account, id) else {
        return json!({ "epg_listings": [] });
    };
    let from = catalog::day_start(now) - DAY;
    let list: Vec<Value> = channel_schedule(id, from, from + 3 * DAY)
        .iter()
        .map(|p| epg_listing(ch, p, now, true))
        .collect();
    json!({ "epg_listings": list })
}

/// `xmltv.php` for a service account: its channels, yesterday to tomorrow.
pub fn xmltv(account: Account, base: &str, now: i64) -> String {
    let from = catalog::day_start(now) - DAY;
    let to = from + 3 * DAY;
    let mut out = String::from(gen::XMLTV_HEAD);
    let channels: Vec<&Channel> = catalogue()
        .groups_of(account, Kind::Live)
        .flat_map(|g| g.channels.iter())
        .collect();
    for ch in &channels {
        gen::push_channel(
            &mut out,
            &ch.epg_id,
            ch.name,
            &gen::logo_url(base, &ch.epg_id),
        );
    }
    for ch in &channels {
        for p in channel_schedule(ch.id, from, to) {
            gen::push_programme(&mut out, &ch.epg_id, &p, false, false);
        }
    }
    out.push_str("</tv>\n");
    out
}

/// `get.php` for a service account: an M3U of its live channels.
pub fn m3u(account: Account, base: &str, pass: &str, ext: &str) -> String {
    let user = account.username();
    let mut out =
        format!("#EXTM3U url-tvg=\"{base}/xtream/xmltv.php?username={user}&password={pass}\"\n");
    for g in catalogue().groups_of(account, Kind::Live) {
        for ch in &g.channels {
            out.push_str(&format!(
                "#EXTINF:-1 tvg-id=\"{}\" tvg-name=\"{}\" tvg-logo=\"{}\" group-title=\"{}\",{}\n{base}/xtream/live/{user}/{pass}/{}.{ext}\n",
                ch.epg_id,
                ch.name,
                gen::logo_url(base, &ch.epg_id),
                g.group.name,
                ch.name,
                ch.id
            ));
        }
    }
    out
}

/// `player_api.php` actions other than account info, for a service
/// account whose credentials were already checked.
pub fn api(
    account: Account,
    params: &HashMap<String, String>,
    base: &str,
    now: i64,
) -> (StatusCode, Value) {
    let p = |key: &str| params.get(key).map(String::as_str).unwrap_or("");
    let category = params
        .get("category_id")
        .map(String::as_str)
        .filter(|c| !c.is_empty() && *c != "*");
    let id = |key: &str| p(key).parse::<u32>().unwrap_or(0);
    let body = match p("action") {
        "get_live_categories" => categories(account, Kind::Live),
        "get_vod_categories" => categories(account, Kind::Movie),
        "get_series_categories" => categories(account, Kind::Series),
        "get_live_streams" => live_streams(account, base, category),
        "get_vod_streams" => vod_streams(account, base, category),
        "get_series" => series_list(account, base, category),
        "get_vod_info" => vod_info(account, base, id("vod_id")),
        "get_series_info" => series_info(account, base, id("series_id")),
        "get_short_epg" => {
            let limit = p("limit").parse::<usize>().unwrap_or(4).clamp(1, 50);
            short_epg(account, id("stream_id"), now, limit)
        }
        "get_simple_data_table" | "get_simple_date_table" => {
            simple_data_table(account, id("stream_id"), now)
        }
        other => {
            return (
                StatusCode::BAD_REQUEST,
                json!({ "error": format!("Unknown action: {other}") }),
            )
        }
    };
    (StatusCode::OK, body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn group_ids_are_unique_and_counts_add_up() {
        let all: Vec<&Group> = STREAMER_GROUPS.iter().chain(&STREAMER2_GROUPS).collect();
        let ids: HashSet<&str> = all.iter().map(|g| g.id).collect();
        assert_eq!(ids.len(), all.len());
        let rows = |groups: &[Group], kind: Kind| -> usize {
            groups
                .iter()
                .filter(|g| g.kind == kind)
                .map(|g| g.count)
                .sum()
        };
        assert_eq!(rows(&STREAMER_GROUPS, Kind::Movie), STREAMER_MOVIE_ROWS);
        assert_eq!(rows(&STREAMER_GROUPS, Kind::Series), STREAMER_SERIES_ROWS);
        assert_eq!(rows(&STREAMER_GROUPS, Kind::Live), STREAMER_LIVE_CHANNELS);
        assert_eq!(rows(&STREAMER2_GROUPS, Kind::Movie), STREAMER2_MOVIE_ROWS);
        assert_eq!(rows(&STREAMER2_GROUPS, Kind::Series), STREAMER2_SERIES_ROWS);
    }

    #[test]
    fn built_groups_have_their_declared_sizes() {
        let c = catalogue();
        for g in &c.groups {
            let n = g.rows.len() + g.channels.len();
            assert_eq!(n, g.group.count, "{}", g.group.name);
        }
    }

    #[test]
    fn totals_match_the_generated_rows() {
        for t in &SERVICE_TOTALS {
            for (kind, d) in [(Kind::Movie, t.movies), (Kind::Series, t.series)] {
                for scope in [Scope::En, Scope::EnglishOnly, Scope::All] {
                    let s = distinct_titles(t.service, kind, &[Account::Streamer], scope);
                    assert_eq!(
                        s,
                        d.streamer.get(scope),
                        "{} {kind:?} {scope:?} streamer",
                        t.service
                    );
                    let b = distinct_titles(t.service, kind, &Account::ALL, scope);
                    assert_eq!(
                        b,
                        d.both.get(scope),
                        "{} {kind:?} {scope:?} both",
                        t.service
                    );
                }
            }
            let live: usize = STREAMER_GROUPS
                .iter()
                .filter(|g| g.kind == Kind::Live && g.service == Some(t.service))
                .map(|g| g.count)
                .sum();
            assert_eq!(live, t.live_channels, "{}", t.service);
            let groups =
                |list: &[Group]| list.iter().filter(|g| g.service == Some(t.service)).count();
            assert_eq!(groups(&STREAMER_GROUPS), t.groups_streamer, "{}", t.service);
            assert_eq!(
                groups(&STREAMER_GROUPS) + groups(&STREAMER2_GROUPS),
                t.groups_both,
                "{}",
                t.service
            );
        }
        let ids: Vec<&str> = SERVICE_TOTALS.iter().map(|t| t.service).collect();
        assert_eq!(ids, SERVICE_IDS);
    }

    #[test]
    fn every_service_has_titles() {
        for t in &SERVICE_TOTALS {
            assert!(t.movies.both.all + t.series.both.all > 0, "{}", t.service);
        }
    }

    #[test]
    fn slugs_and_folded_names_are_unique() {
        let c = catalogue();
        assert_eq!(c.slugs.len(), c.titles.len());
        let folds: HashSet<String> = c.titles.iter().map(|t| fold(&t.name)).collect();
        assert_eq!(folds.len(), c.titles.len());
        for t in &c.titles {
            assert!(!t.slug.is_empty() && !t.slug.starts_with('-'), "{}", t.name);
        }
    }

    #[test]
    fn years_ratings_and_dates_stay_in_range() {
        let c = catalogue();
        let n = c.titles.len();
        let no_year = c.titles.iter().filter(|t| t.year.is_none()).count();
        let unrated = c.titles.iter().filter(|t| t.rating.is_none()).count();
        assert!(
            (n / 6..=n / 4).contains(&no_year),
            "{no_year} of {n} without a year"
        );
        assert!(
            (n / 8..=n / 5).contains(&unrated),
            "{unrated} of {n} unrated"
        );
        let years: HashSet<u32> = c.titles.iter().filter_map(|t| t.year).collect();
        assert_eq!(years, (2019..=2026).collect());
        for t in &c.titles {
            if let Some(r) = t.rating {
                assert!((5.0..=9.4).contains(&r), "{r}");
            }
        }
        for g in &c.groups {
            for r in &g.rows {
                assert!(r.added <= catalog::EPOCH && r.added > catalog::EPOCH - 730 * DAY);
            }
        }
    }

    #[test]
    fn names_read_like_titles() {
        let c = catalogue();
        for t in &c.titles {
            assert!(!t.name.chars().any(|ch| ch.is_ascii_digit()), "{}", t.name);
            let words = t.name.split_whitespace().count();
            assert!((2..=6).contains(&words), "{}", t.name);
            for service in [
                "Netflix",
                "Disney",
                "Apple",
                "Amazon",
                "Prime",
                "HBO",
                "Hulu",
                "Paramount",
                "Peacock",
                "Showtime",
                "Discovery",
                "Crunchyroll",
                "Viaplay",
                "Marvel",
            ] {
                assert!(!t.name.contains(service), "{}", t.name);
            }
        }
    }

    #[test]
    fn same_input_same_catalogue() {
        let a = build();
        let b = build();
        let names = |c: &Catalogue| c.titles.iter().map(|t| t.name.clone()).collect::<Vec<_>>();
        assert_eq!(names(&a), names(&b));
    }

    #[test]
    fn episode_ids_do_not_collide() {
        let c = catalogue();
        let mut seen = HashSet::new();
        for g in &c.groups {
            for r in &g.rows {
                if g.group.kind == Kind::Series {
                    for s in 1..=SEASONS {
                        for e in 1..=EPISODES_PER_SEASON {
                            assert!(seen.insert(episode_id(r.id, s, e)));
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn channels_air_their_service() {
        let now = catalog::EPOCH + 50_000;
        let v = short_epg(Account::Streamer, 60_001, now, 4);
        let list = v["epg_listings"].as_array().unwrap();
        assert_eq!(list.len(), 4);
        let start: i64 = list[0]["start_timestamp"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap();
        let stop: i64 = list[0]["stop_timestamp"].as_str().unwrap().parse().unwrap();
        assert!(start <= now && now < stop);
        assert_eq!(
            short_epg(Account::Streamer2, 60_001, now, 4)["epg_listings"],
            json!([])
        );
        assert_eq!(
            short_epg(Account::Streamer, 101, now, 4)["epg_listings"],
            json!([])
        );
    }
}
