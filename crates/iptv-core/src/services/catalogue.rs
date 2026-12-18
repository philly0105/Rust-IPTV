//! Which streaming service a playlist group names, and what else its name
//! says (kids, documentaries, 4K and so on).
//!
//! Providers name their groups after the services they copy ("NETFLIX
//! SERIES", "SRS - DISNEY+ [FR]", "GERMANY APPLE ⁴ᴷ ³⁸⁴⁰ᴾ"). The matcher
//! folds the decorative superscript and small-capital letters to ASCII,
//! upper-cases, splits the name into tokens of letters, digits and `+`,
//! and then reads the tokens against two small tables: one rule per
//! service, and one word list per facet. The rules are deliberately
//! narrow, because a false tab is worse than a missing group: "TURKISH ATV
//! SERIES" is a Turkish channel, "PARAMOUNT PICTURES" a studio, "SKY
//! SHOWTIME" another service.

use crate::catalog::language::{self, Group, Lang};
use serde::{Deserialize, Serialize};
use std::fmt;

/// One of the twelve services the Streaming page has tabs for. The order
/// of [`ServiceId::ALL`] is the tie-break order everywhere: when a group
/// name carries two services the first wins, and `services.list` orders
/// equal counts by it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ServiceId {
    Netflix,
    DisneyPlus,
    AppleTvPlus,
    PrimeVideo,
    HboMax,
    Hulu,
    ParamountPlus,
    Peacock,
    Showtime,
    DiscoveryPlus,
    Crunchyroll,
    Viaplay,
}

impl ServiceId {
    /// Every service, in the order of `SERVICE_IDS` in `src/api/types.ts`.
    pub const ALL: [ServiceId; 12] = [
        ServiceId::Netflix,
        ServiceId::DisneyPlus,
        ServiceId::AppleTvPlus,
        ServiceId::PrimeVideo,
        ServiceId::HboMax,
        ServiceId::Hulu,
        ServiceId::ParamountPlus,
        ServiceId::Peacock,
        ServiceId::Showtime,
        ServiceId::DiscoveryPlus,
        ServiceId::Crunchyroll,
        ServiceId::Viaplay,
    ];

    /// The wire id (`"disney-plus"`).
    pub const fn as_str(self) -> &'static str {
        match self {
            ServiceId::Netflix => "netflix",
            ServiceId::DisneyPlus => "disney-plus",
            ServiceId::AppleTvPlus => "apple-tv-plus",
            ServiceId::PrimeVideo => "prime-video",
            ServiceId::HboMax => "hbo-max",
            ServiceId::Hulu => "hulu",
            ServiceId::ParamountPlus => "paramount-plus",
            ServiceId::Peacock => "peacock",
            ServiceId::Showtime => "showtime",
            ServiceId::DiscoveryPlus => "discovery-plus",
            ServiceId::Crunchyroll => "crunchyroll",
            ServiceId::Viaplay => "viaplay",
        }
    }

    /// The brand name, never translated.
    pub const fn name(self) -> &'static str {
        match self {
            ServiceId::Netflix => "Netflix",
            ServiceId::DisneyPlus => "Disney+",
            ServiceId::AppleTvPlus => "Apple TV+",
            ServiceId::PrimeVideo => "Prime Video",
            ServiceId::HboMax => "HBO Max",
            ServiceId::Hulu => "Hulu",
            ServiceId::ParamountPlus => "Paramount+",
            ServiceId::Peacock => "Peacock",
            ServiceId::Showtime => "Showtime",
            ServiceId::DiscoveryPlus => "Discovery+",
            ServiceId::Crunchyroll => "Crunchyroll",
            ServiceId::Viaplay => "Viaplay",
        }
    }

    /// Position in [`ServiceId::ALL`]; the index stores services by it.
    pub const fn index(self) -> u8 {
        self as u8
    }

    /// The service at `index` in [`ServiceId::ALL`].
    pub fn from_index(index: i64) -> Option<ServiceId> {
        usize::try_from(index)
            .ok()
            .and_then(|i| Self::ALL.get(i).copied())
    }

    /// The service with wire id `id`.
    pub fn parse(id: &str) -> Option<ServiceId> {
        Self::ALL.into_iter().find(|s| s.as_str() == id)
    }
}

impl fmt::Display for ServiceId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Something a group name says about its titles besides the service.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ServiceFacet {
    Kids,
    Docs,
    Reality,
    Anime,
    StandUp,
    Asia,
    Music,
    Sports,
    Podcast,
    AdultAnimation,
    Uhd,
    DolbyVision,
    DolbyAudio,
    Hevc,
    Marvel,
    StarWars,
    Pixar,
    NatGeo,
}

impl ServiceFacet {
    /// Every facet, in the order of `SERVICE_FACETS` in `src/api/types.ts`.
    /// A facet's bit in [`FacetSet`] is its position here.
    pub const ALL: [ServiceFacet; 18] = [
        ServiceFacet::Kids,
        ServiceFacet::Docs,
        ServiceFacet::Reality,
        ServiceFacet::Anime,
        ServiceFacet::StandUp,
        ServiceFacet::Asia,
        ServiceFacet::Music,
        ServiceFacet::Sports,
        ServiceFacet::Podcast,
        ServiceFacet::AdultAnimation,
        ServiceFacet::Uhd,
        ServiceFacet::DolbyVision,
        ServiceFacet::DolbyAudio,
        ServiceFacet::Hevc,
        ServiceFacet::Marvel,
        ServiceFacet::StarWars,
        ServiceFacet::Pixar,
        ServiceFacet::NatGeo,
    ];

    /// The Disney+ brand tiles: a group naming one of these and no service
    /// belongs to Disney+.
    pub const BRANDS: [ServiceFacet; 4] = [
        ServiceFacet::Marvel,
        ServiceFacet::StarWars,
        ServiceFacet::Pixar,
        ServiceFacet::NatGeo,
    ];

    /// The wire id (`"stand-up"`).
    pub const fn as_str(self) -> &'static str {
        match self {
            ServiceFacet::Kids => "kids",
            ServiceFacet::Docs => "docs",
            ServiceFacet::Reality => "reality",
            ServiceFacet::Anime => "anime",
            ServiceFacet::StandUp => "stand-up",
            ServiceFacet::Asia => "asia",
            ServiceFacet::Music => "music",
            ServiceFacet::Sports => "sports",
            ServiceFacet::Podcast => "podcast",
            ServiceFacet::AdultAnimation => "adult-animation",
            ServiceFacet::Uhd => "uhd",
            ServiceFacet::DolbyVision => "dolby-vision",
            ServiceFacet::DolbyAudio => "dolby-audio",
            ServiceFacet::Hevc => "hevc",
            ServiceFacet::Marvel => "marvel",
            ServiceFacet::StarWars => "star-wars",
            ServiceFacet::Pixar => "pixar",
            ServiceFacet::NatGeo => "nat-geo",
        }
    }

    /// The facet's bit in a [`FacetSet`].
    pub const fn bit(self) -> u32 {
        1 << (self as u32)
    }

    /// True for the four Disney+ brand facets.
    pub fn is_brand(self) -> bool {
        Self::BRANDS.contains(&self)
    }
}

impl fmt::Display for ServiceFacet {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// A set of facets as a bit field (stored as an integer in the index).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub struct FacetSet(pub u32);

impl FacetSet {
    /// The set holding no facet.
    pub const EMPTY: FacetSet = FacetSet(0);

    /// True when `facet` is in the set.
    pub const fn contains(self, facet: ServiceFacet) -> bool {
        self.0 & facet.bit() != 0
    }

    /// Adds `facet`.
    pub fn insert(&mut self, facet: ServiceFacet) {
        self.0 |= facet.bit();
    }

    /// True when no facet is in the set.
    pub const fn is_empty(self) -> bool {
        self.0 == 0
    }

    /// The facets in the set, in [`ServiceFacet::ALL`] order.
    pub fn iter(self) -> impl Iterator<Item = ServiceFacet> {
        ServiceFacet::ALL
            .into_iter()
            .filter(move |f| self.contains(*f))
    }

    /// The facets as a list, in [`ServiceFacet::ALL`] order.
    pub fn to_vec(self) -> Vec<ServiceFacet> {
        self.iter().collect()
    }
}

/// What a group name says: its service, its facets and its language.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ServiceMatch {
    /// The service the name names (the first in [`ServiceId::ALL`] order
    /// when it names several).
    pub service: ServiceId,
    /// Everything else the name says (kids, 4K, a Disney+ brand).
    pub facets: FacetSet,
    /// A BCP 47 tag (`"fr"`, `"pt-BR"`) or a language group id
    /// (`"multisub"`, `"exYu"`); `None` when the name says nothing.
    pub lang: Option<&'static str>,
    /// Matched only through a Disney+ brand word ("MARVEL MOVIES"), not
    /// because the name names a service. Live groups need the service
    /// named: a "NAT GEO" channel group is a TV channel, not Disney+.
    pub brand_only: bool,
    /// The name is one of the service owner's linear TV channels ("DISNEY
    /// CHANNEL", "DISNEY JUNIOR", "DISNEY XD"). A live group so named holds
    /// that channel, not the streaming service; a movie or series group of
    /// the same name holds shows Disney+ carries, so it still feeds the tab.
    pub linear_channel: bool,
}

/// The service a group name names, with its facets and language, or
/// `None` when it names none of the twelve.
pub fn match_group(name: &str) -> Option<ServiceMatch> {
    let folded = fold(name);
    let tokens: Vec<Token<'_>> = tokenize(&folded).collect();
    let ctx = Context::of(&tokens);
    let mut service = (0..tokens.len())
        .filter_map(|i| service_at(&tokens, i, &ctx))
        .min();
    let facets = facets_of(&tokens);
    let mut brand_only = false;
    if service.is_none() && ServiceFacet::BRANDS.iter().any(|b| facets.contains(*b)) && !ctx.has_dc
    {
        service = Some(ServiceId::DisneyPlus);
        brand_only = true;
    }
    let service = service?;
    // Every token that names Disney+ is a channel name ("DISNEY CHANNEL"),
    // none the service itself ("DISNEY+", "DISNEY PLUS", a bare "DISNEY").
    let linear_channel = service == ServiceId::DisneyPlus && !brand_only && {
        let mut naming = (0..tokens.len())
            .filter(|i| service_at(&tokens, *i, &ctx) == Some(ServiceId::DisneyPlus))
            .peekable();
        naming.peek().is_some()
            && naming.all(|i| {
                !tokens[i].plus
                    && matches!(
                        tokens.get(i + 1).map(|t| t.word),
                        Some("CHANNEL" | "JUNIOR" | "XD")
                    )
            })
    };
    Some(ServiceMatch {
        service,
        facets,
        lang: group_language(name),
        brand_only,
        linear_channel,
    })
}

/// The language a group name says, in the spelling the UI translates:
/// the catalog's reading first, then [`LOCAL_REGION_CODES`].
pub fn group_language(name: &str) -> Option<&'static str> {
    let Some(lang) = language::item_language("", Some(name)) else {
        return local_language(name);
    };
    Some(match lang {
        Lang::Tag(tag) => tag,
        Lang::Group(Group::Multisub) => "multisub",
        Lang::Group(Group::Scandinavian) => "scandinavian",
        Lang::Group(Group::African) => "african",
        Lang::Group(Group::Indian) => "indian",
        Lang::Group(Group::SouthIndian) => "southIndian",
        Lang::Group(Group::ExYu) => "exYu",
    })
}

/// Region codes some panels put on their service groups that the
/// catalog's language tables do not read: `[GE] NETFLIX` holds German
/// titles, `[SW] NETFLIX` Swedish ones, `QC - NETFLIX` Quebec French,
/// `PT/BR NETFLIX` Brazilian Portuguese. Kept here rather than in the
/// catalog's tables because outside a service group `GE` and `SW` are too
/// ambiguous to trust (`GE` is also Georgia's code, `SW` can be Star
/// Wars). Read only in bracket or prefix position.
pub const LOCAL_REGION_CODES: [(&str, &str); 5] = [
    ("PT/BR", "pt-BR"),
    ("BR", "pt-BR"),
    ("GE", "de"),
    ("SW", "sv"),
    ("QC", "fr-CA"),
];

/// Country and language words in a group's own language, or languages
/// the catalog's tables have no word for, read as whole words anywhere in
/// the name ("VIAPLAY ÍSLANDS KVIKMYNDIR", "DANSK NETFLIX", "TAMIL
/// NETFLIX"). Kept local for the same reason as [`LOCAL_REGION_CODES`]:
/// the catalog's tables decide English-only for every list in the app.
/// English words that are also titles or genres ("ISLAND") are left out.
pub const LOCAL_LANGUAGE_WORDS: [(&str, &str); 34] = [
    ("ÍSLANDS", "is"),
    ("ÍSLAND", "is"),
    ("ÍSLENSKT", "is"),
    ("ÍSLENSK", "is"),
    ("ÍSLENSKA", "is"),
    ("ICELAND", "is"),
    ("ICELANDIC", "is"),
    ("DANSK", "da"),
    ("DANSKE", "da"),
    ("NORSK", "no"),
    ("NORSKE", "no"),
    ("SVENSK", "sv"),
    ("SVENSKA", "sv"),
    ("SVENSKE", "sv"),
    ("NEDERLANDS", "nl"),
    ("VLAAMS", "nl"),
    ("POLSKI", "pl"),
    ("POLSKIE", "pl"),
    ("EESTI", "et"),
    ("ESTONIA", "et"),
    ("LATVIJA", "lv"),
    ("LATVIA", "lv"),
    ("LIETUVA", "lt"),
    ("LITHUANIA", "lt"),
    ("TAMIL", "ta"),
    ("TELUGU", "te"),
    ("MALAYALAM", "ml"),
    ("KANNADA", "kn"),
    ("MARATHI", "mr"),
    ("BENGALI", "bn"),
    ("BANGLA", "bn"),
    ("GUJARATI", "gu"),
    ("FILIPINO", "fil"),
    ("TAGALOG", "fil"),
];

/// The language the local tables give a group name: a
/// [`LOCAL_REGION_CODES`] code that starts the name before a separator
/// (`QC - `, `GE| `, `PT/BR `) or sits in brackets anywhere (`[GE]`,
/// `|SW|`, `(QC)`), else a [`LOCAL_LANGUAGE_WORDS`] word anywhere.
fn local_language(name: &str) -> Option<&'static str> {
    let upper = name.trim().to_ascii_uppercase();
    LOCAL_REGION_CODES
        .iter()
        .find_map(|(code, tag)| {
            let prefix = upper
                .strip_prefix(code)
                .is_some_and(|rest| rest.starts_with([' ', '-', '|', ':']));
            let bracketed = [('[', ']'), ('|', '|'), ('(', ')')]
                .iter()
                .any(|(open, close)| upper.contains(&format!("{open}{code}{close}")));
            (prefix || bracketed).then_some(*tag)
        })
        .or_else(|| {
            let folded = fold(name);
            let found = tokenize(&folded).find_map(|t| {
                LOCAL_LANGUAGE_WORDS
                    .iter()
                    .find(|(word, _)| *word == t.word)
                    .map(|(_, tag)| *tag)
            });
            found
        })
}

/// True when a group's language keeps it in the English scope: English,
/// untagged, multi-subtitle, or African (often English-language), the
/// groups the catalog's English-only rule keeps. A group in any other
/// specific language is out as a whole, whatever its titles' own tags say:
/// `[GE] NETFLIX` copies German dubs of English titles with untagged names.
pub fn in_english_scope(lang: Option<&str>) -> bool {
    match lang {
        None => true,
        Some(l) => l == "en" || l.starts_with("en-") || matches!(l, "multisub" | "african"),
    }
}

// ---------------------------------------------------------------------------
// Normalizing and tokens
// ---------------------------------------------------------------------------

/// Upper-case ASCII for the superscript, modifier and small-capital
/// letters and digits providers decorate names with (`⁴ᴷ ³⁸⁴⁰ᴾ` is `4K
/// 3840P`, `ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ` is `DOLBY VISION`); `None` for any other
/// character.
fn fold_decorated(c: char) -> Option<char> {
    Some(match c {
        '⁰' => '0',
        '¹' => '1',
        '²' => '2',
        '³' => '3',
        '⁴' => '4',
        '⁵' => '5',
        '⁶' => '6',
        '⁷' => '7',
        '⁸' => '8',
        '⁹' => '9',
        '⁺' => '+',
        'ᴬ' | 'ᵃ' | 'ᴀ' => 'A',
        'ᴮ' | 'ᵇ' | 'ʙ' => 'B',
        'ᶜ' | 'ᴄ' => 'C',
        'ᴰ' | 'ᵈ' | 'ᴅ' => 'D',
        'ᴱ' | 'ᵉ' | 'ᴇ' => 'E',
        'ᶠ' | 'ꜰ' => 'F',
        'ᴳ' | 'ᵍ' | 'ɢ' => 'G',
        'ᴴ' | 'ʰ' | 'ʜ' => 'H',
        'ᴵ' | 'ⁱ' | 'ᶦ' | 'ɪ' => 'I',
        'ᴶ' | 'ʲ' | 'ᴊ' => 'J',
        'ᴷ' | 'ᵏ' | 'ᴋ' => 'K',
        'ᴸ' | 'ˡ' | 'ᶫ' | 'ʟ' => 'L',
        'ᴹ' | 'ᵐ' | 'ᴍ' => 'M',
        'ᴺ' | 'ⁿ' | 'ᶰ' | 'ɴ' => 'N',
        'ᴼ' | 'ᵒ' | 'ᴏ' => 'O',
        'ᴾ' | 'ᵖ' | 'ᴘ' => 'P',
        'ᴿ' | 'ʳ' | 'ʀ' => 'R',
        'ˢ' | 'ꜱ' => 'S',
        'ᵀ' | 'ᵗ' | 'ᴛ' => 'T',
        'ᵁ' | 'ᵘ' | 'ᶸ' | 'ᴜ' => 'U',
        'ⱽ' | 'ᵛ' | 'ᴠ' => 'V',
        'ᵂ' | 'ʷ' | 'ᴡ' => 'W',
        'ˣ' => 'X',
        'ʸ' | 'ʏ' => 'Y',
        'ᶻ' | 'ᴢ' => 'Z',
        _ => return None,
    })
}

/// The name with decorated letters folded and everything upper-cased.
fn fold(name: &str) -> String {
    if name.is_ascii() {
        return name.to_ascii_uppercase();
    }
    let mut out = String::with_capacity(name.len());
    for c in name.chars() {
        match fold_decorated(c) {
            Some(a) => out.push(a),
            None => out.extend(c.to_uppercase()),
        }
    }
    out
}

/// One token: its letters and digits, and whether a `+` followed them
/// (`DISNEY+` is `DISNEY` with a plus).
#[derive(Debug, Clone, Copy)]
struct Token<'a> {
    word: &'a str,
    plus: bool,
}

/// Tokens of a folded name: runs of letters, digits and `+`; anything else
/// separates them.
fn tokenize(folded: &str) -> impl Iterator<Item = Token<'_>> {
    folded
        .split(|c: char| !(c.is_alphanumeric() || c == '+'))
        .filter_map(|raw| {
            let word = raw.trim_matches('+');
            (!word.is_empty()).then(|| Token {
                word,
                plus: raw.ends_with('+'),
            })
        })
}

/// Name-wide facts some service rules depend on.
struct Context {
    /// `DAZN` appears: its `PRIME` is DAZN's tier, not Prime Video.
    has_dazn: bool,
    /// `SKY` appears: `SKY SHOWTIME` is SkyShowtime, another service.
    has_sky: bool,
    /// `DC` appears: "MARVEL VS DC" is a mixed studio group, not a brand tile.
    has_dc: bool,
    /// Every token is a prefix, language code, kind or quality word, so a
    /// lone `MAX` ("SRS - MAX [FR]") can only be the service.
    generic_but_max: bool,
}

impl Context {
    fn of(tokens: &[Token<'_>]) -> Self {
        let has = |w: &str| tokens.iter().any(|t| t.word == w);
        Context {
            has_dazn: has("DAZN"),
            has_sky: has("SKY"),
            has_dc: has("DC"),
            generic_but_max: tokens.iter().any(|t| t.word == "MAX")
                && tokens
                    .iter()
                    .all(|t| t.word == "MAX" || is_generic_word(t.word)),
        }
    }
}

/// Country and region names live lists put before a service ("EU |
/// DENMARK MAX PPV", "AM | USA MAX PPV"): as generic as a region code.
const REGION_NAMES: [&str; 31] = [
    "USA",
    "AMERICA",
    "CANADA",
    "MEXICO",
    "LATAM",
    "LATINO",
    "EUROPE",
    "NORDIC",
    "DENMARK",
    "NORWAY",
    "SWEDEN",
    "FINLAND",
    "ICELAND",
    "FRANCE",
    "GERMANY",
    "NETHERLANDS",
    "BELGIUM",
    "SPAIN",
    "ESPAÑA",
    "PORTUGAL",
    "ITALY",
    "POLAND",
    "GREECE",
    "TURKEY",
    "BRAZIL",
    "ROMANIA",
    "HUNGARY",
    "CZECH",
    "BULGARIA",
    "CROATIA",
    "SERBIA",
];

/// Words that say nothing about the service: list prefixes, kinds,
/// qualities, sports and round-the-clock markers (`24/7` splits into `24`
/// and `7`), country names and two-letter country or language codes.
fn is_generic_word(word: &str) -> bool {
    const GENERIC: [&str; 37] = [
        "24",
        "7",
        "SPORT",
        "SPORTS",
        "SRS",
        "VOD",
        "VIP",
        "PPV",
        "RAW",
        "HD",
        "FHD",
        "UHD",
        "SD",
        "4K",
        "HDR",
        "HEVC",
        "SERIES",
        "SERIE",
        "SERIEN",
        "SERIA",
        "MOVIES",
        "MOVIE",
        "FILMS",
        "FILM",
        "FILME",
        "KIDS",
        "ORIGINALS",
        "ORIGINAL",
        "MULTISUB",
        "MULTI",
        "SUBS",
        "LANG",
        "EXYU",
        "3840P",
        "2160P",
        "1080P",
        "60FPS",
    ];
    GENERIC.contains(&word)
        || REGION_NAMES.contains(&word)
        || (word.len() == 2 && word.bytes().all(|b| b.is_ascii_uppercase()))
}

/// The service the token at `i` names in its context, if any.
fn service_at(tokens: &[Token<'_>], i: usize, ctx: &Context) -> Option<ServiceId> {
    let t = tokens[i];
    let next = tokens.get(i + 1).map(|n| n.word);
    let prev = i.checked_sub(1).map(|p| tokens[p].word);
    Some(match t.word {
        "NETFLIX" => ServiceId::Netflix,
        "DISNEY" | "DISNEYPLUS" => ServiceId::DisneyPlus,
        // "BIG APPLE" is New York.
        "APPLE" if prev != Some("BIG") => ServiceId::AppleTvPlus,
        "APPLETV" => ServiceId::AppleTvPlus,
        "AMAZON" | "AMAZONE" | "AMZ" | "AMAZONPRIME" | "PRIMEVIDEO" => ServiceId::PrimeVideo,
        // "PRIME TIME" is a time slot, as "PRIMETIME" is.
        "PRIME" if !ctx.has_dazn && next != Some("TIME") => ServiceId::PrimeVideo,
        "HBO" | "HBOMAX" => ServiceId::HboMax,
        "MAX" if ctx.generic_but_max => ServiceId::HboMax,
        "HULU" => ServiceId::Hulu,
        "PARAMOUNTPLUS" => ServiceId::ParamountPlus,
        "PARAMOUNT"
            if t.plus
                || next == Some("PLUS")
                || !matches!(
                    next,
                    Some("PICTURES" | "PICTURE" | "NETWORK" | "CHANNEL" | "COMEDY")
                ) =>
        {
            ServiceId::ParamountPlus
        }
        "PEACOCK" => ServiceId::Peacock,
        "SHOWTIME" if !ctx.has_sky => ServiceId::Showtime,
        "DISCOVERYPLUS" => ServiceId::DiscoveryPlus,
        "DISCOVERY" if t.plus || next == Some("PLUS") => ServiceId::DiscoveryPlus,
        "CRUNCHYROLL" => ServiceId::Crunchyroll,
        "VIAPLAY" => ServiceId::Viaplay,
        _ => return None,
    })
}

/// Facets named by single words.
const FACET_WORDS: [(&str, ServiceFacet); 37] = [
    ("KIDS", ServiceFacet::Kids),
    ("KID", ServiceFacet::Kids),
    ("KINDER", ServiceFacet::Kids),
    ("KRAKKAR", ServiceFacet::Kids),
    ("DOCU", ServiceFacet::Docs),
    ("DOKU", ServiceFacet::Docs),
    ("DOCS", ServiceFacet::Docs),
    ("DOCUMENTARY", ServiceFacet::Docs),
    ("DOCUMENTARIES", ServiceFacet::Docs),
    ("REALITY", ServiceFacet::Reality),
    ("ANIME", ServiceFacet::Anime),
    ("ANIMI", ServiceFacet::Anime),
    ("STANDUP", ServiceFacet::StandUp),
    ("ASIA", ServiceFacet::Asia),
    ("ASIAN", ServiceFacet::Asia),
    ("MUSIC", ServiceFacet::Music),
    ("WWE", ServiceFacet::Sports),
    ("SPORT", ServiceFacet::Sports),
    ("SPORTS", ServiceFacet::Sports),
    ("F1", ServiceFacet::Sports),
    ("NHL", ServiceFacet::Sports),
    ("PPV", ServiceFacet::Sports),
    ("EVENT", ServiceFacet::Sports),
    ("EVENTOS", ServiceFacet::Sports),
    ("PODCAST", ServiceFacet::Podcast),
    ("PODCASTS", ServiceFacet::Podcast),
    ("ADULTSWIM", ServiceFacet::AdultAnimation),
    ("4K", ServiceFacet::Uhd),
    ("3840P", ServiceFacet::Uhd),
    ("2160P", ServiceFacet::Uhd),
    ("UHD", ServiceFacet::Uhd),
    ("DV", ServiceFacet::DolbyVision),
    ("HEVC", ServiceFacet::Hevc),
    ("MARVEL", ServiceFacet::Marvel),
    ("STARWARS", ServiceFacet::StarWars),
    ("PIXAR", ServiceFacet::Pixar),
    ("NATGEO", ServiceFacet::NatGeo),
];

/// Facets named by two adjacent words (`STAND-UP` splits into `STAND`,
/// `UP`).
const FACET_PAIRS: [(&str, &str, ServiceFacet); 7] = [
    ("STAND", "UP", ServiceFacet::StandUp),
    ("ADULT", "SWIM", ServiceFacet::AdultAnimation),
    ("DOLBY", "VISION", ServiceFacet::DolbyVision),
    ("DOLBY", "AUDIO", ServiceFacet::DolbyAudio),
    ("STAR", "WARS", ServiceFacet::StarWars),
    ("NATIONAL", "GEOGRAPHIC", ServiceFacet::NatGeo),
    ("NAT", "GEO", ServiceFacet::NatGeo),
];

fn facets_of(tokens: &[Token<'_>]) -> FacetSet {
    let mut set = FacetSet::EMPTY;
    for (i, t) in tokens.iter().enumerate() {
        if let Some((_, f)) = FACET_WORDS.iter().find(|(w, _)| *w == t.word) {
            set.insert(*f);
        }
        if let Some(next) = tokens.get(i + 1) {
            for (a, b, f) in FACET_PAIRS {
                if t.word == a && next.word == b {
                    set.insert(f);
                }
            }
        }
    }
    set
}

#[cfg(test)]
mod tests {
    use super::ServiceFacet::*;
    use super::ServiceId::*;
    use super::*;

    #[track_caller]
    fn expect(name: &str, service: ServiceId, facets: &[ServiceFacet]) {
        let m = match_group(name).unwrap_or_else(|| panic!("{name:?} matched no service"));
        assert_eq!(m.service, service, "service of {name:?}");
        assert_eq!(m.facets.to_vec(), facets.to_vec(), "facets of {name:?}");
    }

    #[track_caller]
    fn none(name: &str) {
        assert_eq!(match_group(name), None, "{name:?} must match no service");
    }

    #[test]
    fn real_movie_and_series_group_shapes() {
        let cases: &[(&str, ServiceId, &[ServiceFacet])] = &[
            ("[MULTI-LANG] NETFLIX", Netflix, &[]),
            ("[EN] NETFLIX", Netflix, &[]),
            ("[FR] NETFLIX", Netflix, &[]),
            ("[EN] AMAZON PRIME", PrimeVideo, &[]),
            ("[EN] AMAZON PRIME+", PrimeVideo, &[]),
            ("[EN] HULU", Hulu, &[]),
            ("[IT] DISNEY+", DisneyPlus, &[]),
            ("[IT] APPLETV", AppleTvPlus, &[]),
            ("[IT] HBO", HboMax, &[]),
            ("[EN] DISNEY", DisneyPlus, &[]),
            ("[EN] DISNEY SHORTS", DisneyPlus, &[]),
            ("[EXYU] HBO", HboMax, &[]),
            (
                "NETFLIX SERIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ",
                Netflix,
                &[Uhd, DolbyVision],
            ),
            (
                "NETFLIX KIDS ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ",
                Netflix,
                &[Kids, Uhd, DolbyVision],
            ),
            ("NETFLIX SERIES ᴰᴼᴸᴮʸ ᴬᵁᴰᴵᴼ", Netflix, &[DolbyAudio]),
            ("NETFLIX  SERIES", Netflix, &[]),
            ("NETFLIX REALITY", Netflix, &[Reality]),
            ("NETFLIX STAND-UP COMEDY", Netflix, &[StandUp]),
            ("NETFLIX ADULT-SWIM", Netflix, &[AdultAnimation]),
            ("NETFLIX PODCAST", Netflix, &[Podcast]),
            ("NETFLIX DOCU-SERIES", Netflix, &[Docs]),
            ("NETFLIX ASIA", Netflix, &[Asia]),
            ("NETFLIX WWE", Netflix, &[Sports]),
            ("NETFLIX ANIME", Netflix, &[Anime]),
            ("NETFLIX KIDS", Netflix, &[Kids]),
            ("NETFLIX MOVIES", Netflix, &[]),
            ("NETFLIX MOVIES DOLBY AUDIO", Netflix, &[DolbyAudio]),
            ("NETFLIX DOCU-MOVIES", Netflix, &[Docs]),
            ("NETFLIX ANIMI", Netflix, &[Anime]),
            ("NETFLIX MUSIC", Netflix, &[Music]),
            ("NETFLIX HEVC", Netflix, &[Hevc]),
            ("DISNEY+ SERIES", DisneyPlus, &[]),
            ("DISNEY+ ASIA SERIES", DisneyPlus, &[Asia]),
            ("DISNEY+ ADULT SWIM", DisneyPlus, &[AdultAnimation]),
            ("DISNEY+ DOCU-SERIES", DisneyPlus, &[Docs]),
            ("DISNEY+ REALITY", DisneyPlus, &[Reality]),
            ("DISNEY+ PODCAST", DisneyPlus, &[Podcast]),
            ("DISNEY+ KIDS SERIES", DisneyPlus, &[Kids]),
            ("DISNEY+ MOVIES", DisneyPlus, &[]),
            ("DISNEY+ KIDS MOVIES", DisneyPlus, &[Kids]),
            ("DISNEY+ DOCU-MOVIES", DisneyPlus, &[Docs]),
            ("DISNEY+ STAND-UP COMEDY", DisneyPlus, &[StandUp]),
            ("APPLE+ SERIES", AppleTvPlus, &[]),
            ("APPLE+ KIDS", AppleTvPlus, &[Kids]),
            ("APPLE+ DOCU-SERIES", AppleTvPlus, &[Docs]),
            ("APPLE+ MOVIES", AppleTvPlus, &[]),
            (
                "APPLE+ MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ",
                AppleTvPlus,
                &[Uhd, DolbyVision],
            ),
            ("AMAZON SERIES ⁴ᴷ ³⁸⁴⁰ᴾ", PrimeVideo, &[Uhd]),
            (
                "AMAZON REALITY ᴰᴼᴸᴮʸ ᴬᵁᴰᴵᴼ ⁴ᴷ ³⁸⁴⁰ᴾ",
                PrimeVideo,
                &[Reality, Uhd, DolbyAudio],
            ),
            ("AMAZON KIDS", PrimeVideo, &[Kids]),
            ("AMAZON DOCU-SERIES", PrimeVideo, &[Docs]),
            ("AMAZON MOVIES", PrimeVideo, &[]),
            ("AMAZON DOCU-MOVIES", PrimeVideo, &[Docs]),
            ("HBO MAX SERIES ⁴ᴷ ³⁸⁴⁰ᴾ", HboMax, &[Uhd]),
            ("HBO MAX SERIES", HboMax, &[]),
            ("HBO MAX PODCAST", HboMax, &[Podcast]),
            ("HBO MAX (ADULT SWIM)", HboMax, &[AdultAnimation]),
            ("HBO MAX DOCU-SERIES", HboMax, &[Docs]),
            ("DISCOVERY+ SERIES", DiscoveryPlus, &[]),
            ("DISCOVERY+ SERIES MENA", DiscoveryPlus, &[]),
            ("DISCOVERY+ MOVIES", DiscoveryPlus, &[]),
            ("VIAPLAY SERIES", Viaplay, &[]),
            ("VIAPLAY KIDS", Viaplay, &[Kids]),
            ("VIAPLAY MOVIES", Viaplay, &[]),
            ("SHOWTIME", Showtime, &[]),
            ("PARAMOUNT+", ParamountPlus, &[]),
            ("PEACOCK", Peacock, &[]),
            ("CRUNCHYROLL SERIES (MULTI-SUBS)", Crunchyroll, &[]),
            ("TURKISH NETFLIX", Netflix, &[]),
            ("FRANCE NETFLIX 2025", Netflix, &[]),
            ("FRANCE NETFLIX", Netflix, &[]),
            ("ITALY DISNEY+", DisneyPlus, &[]),
            ("NETHERLANDS AMAZON PRIME", PrimeVideo, &[]),
            ("NETHERLANDS VIAPLAY", Viaplay, &[]),
            ("GERMANY NETFLIX DV ⁴ᴷ ᴴᴰᴿ", Netflix, &[Uhd, DolbyVision]),
            ("GERMANY PRIME ⁴ᴷ ³⁸⁴⁰ᴾ", PrimeVideo, &[Uhd]),
            ("GERMANY APPLE ⁴ᴷ ³⁸⁴⁰ᴾ", AppleTvPlus, &[Uhd]),
            (
                "GERMANY PARAMOUNT+ ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ",
                ParamountPlus,
                &[Uhd, DolbyVision],
            ),
            (
                "GERMANY PARAMOUNT+ & MTV STUDIOS ⁴ᴷ ³⁸⁴⁰ᴾ",
                ParamountPlus,
                &[Uhd],
            ),
            (
                "GERMANY SHOWTIME ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ",
                Showtime,
                &[Uhd, DolbyVision],
            ),
            ("GERMANY NETFLIX", Netflix, &[]),
            ("GERMANY KIDS NETFLIX", Netflix, &[Kids]),
            ("GERMANY ANIME NETFLIX", Netflix, &[Anime]),
            ("GERMANY APPLE+", AppleTvPlus, &[]),
            ("GERMANY PRIME", PrimeVideo, &[]),
            ("GERMANY HBO MAX", HboMax, &[]),
            ("GERMANY PARAMOUNT+", ParamountPlus, &[]),
            ("GERMANY SHOWTIME", Showtime, &[]),
            ("VIAPLAY POLSKA SERIA", Viaplay, &[]),
            ("ESPAÑA NETFLIX", Netflix, &[]),
            ("ESPAÑA AMAZON PRIME", PrimeVideo, &[]),
            ("ESPAÑA DISNEY+", DisneyPlus, &[]),
            ("ESPAÑA APPLE TV+", AppleTvPlus, &[]),
            ("ESPAÑA PARAMOUNT+", ParamountPlus, &[]),
            ("ESPAÑA HULU", Hulu, &[]),
            ("ESPAÑA HBO MAX", HboMax, &[]),
            ("PT/BR NETFLIX", Netflix, &[]),
            ("PT/BR DISNEY+", DisneyPlus, &[]),
            ("PT/BR APPLE TV+", AppleTvPlus, &[]),
            ("PT/BR AMAZON PRIME", PrimeVideo, &[]),
            ("PT/BR PARAMOUNT+", ParamountPlus, &[]),
            ("PT/BR - SHOWTIME", Showtime, &[]),
            ("PT/BR HBO MAX", HboMax, &[]),
            ("NORDIC PRIME VIDEO", PrimeVideo, &[]),
            ("NORDIC APPLE TV+", AppleTvPlus, &[]),
            ("NORDIC DISNEY+", DisneyPlus, &[]),
            ("NORDIC HBO MAX", HboMax, &[]),
            ("NORDIC NETFLIX", Netflix, &[]),
            ("NORDIC VIAPLAY", Viaplay, &[]),
            ("ÍSLANDS VIAPLAY RÖÐ", Viaplay, &[]),
            ("VIAPLAY ÍSLANDS KVIKMYNDIR", Viaplay, &[]),
            ("VIAPLAY ÍSLANDS KRAKKAR", Viaplay, &[Kids]),
            ("SRS - NETFLIX [ES]", Netflix, &[]),
            ("SRS - PRIME+ [ES]", PrimeVideo, &[]),
            ("SRS - DISNEY+ [ES]", DisneyPlus, &[]),
            ("SRS - HBO [ES]", HboMax, &[]),
            ("SRS - APPLE [ES]", AppleTvPlus, &[]),
            ("SRS - NETFLIX [MULTISUB]", Netflix, &[]),
            ("SRS - NETFLIX KIDS", Netflix, &[Kids]),
            ("SRS - NETFLIX [FR]", Netflix, &[]),
            ("SRS - NETFLIX KIDS [FR]", Netflix, &[Kids]),
            ("SRS - PRIME+ [FR]", PrimeVideo, &[]),
            ("SRS - DISNEY+ SERIES [FR]", DisneyPlus, &[]),
            ("SRS - DISNEY+ KIDS [FR]", DisneyPlus, &[Kids]),
            ("SRS - HULU [FR]", Hulu, &[]),
            ("SRS - MAX [FR]", HboMax, &[]),
            ("SRS - APPLE TV [FR]", AppleTvPlus, &[]),
            ("SRS - PARAMOUNT+ [FR]", ParamountPlus, &[]),
            ("SRS - APPLE+ [MULTISUB]", AppleTvPlus, &[]),
            ("SRS - APPLE+ KIDS", AppleTvPlus, &[Kids]),
            ("SRS - DISNEY+ [MULTISUB]", DisneyPlus, &[]),
            ("SRS - DISNEY+ KIDS", DisneyPlus, &[Kids]),
            ("SRS - HULU [EN]", Hulu, &[]),
            ("VOD - PRIME+ [FR]", PrimeVideo, &[]),
            ("VOD - DISNEY+ [FR]", DisneyPlus, &[]),
            ("VOD - NETFLIX [FR]", Netflix, &[]),
            ("VOD - APPLE TV [FR]", AppleTvPlus, &[]),
            ("VOD - NETFLIX PRODUKTION [DE]", Netflix, &[]),
            ("VOD - APPLE TV [DE]", AppleTvPlus, &[]),
            ("VOD - GERMANY NETFLIX", Netflix, &[]),
            ("VOD - NETFLIX [MULTISUB]", Netflix, &[]),
            ("VOD - NETFLIX KIDS [MULTISUB]", Netflix, &[Kids]),
            ("VOD - NETFLIX ASIA [MULTISUB]", Netflix, &[Asia]),
            ("VOD - NETFLIX HEVC [MULTISUB]", Netflix, &[Hevc]),
            ("VOD - APPLE+ [MULTISUB]", AppleTvPlus, &[]),
            ("VOD - APPLE+ KIDS", AppleTvPlus, &[Kids]),
            ("VOD - DISNEY+ [MULTISUB]", DisneyPlus, &[]),
            ("VOD - DISNEY+ KIDS", DisneyPlus, &[Kids]),
            ("VOD - NETFLIX [ES]", Netflix, &[]),
            ("VOD - PRIME+ [ES]", PrimeVideo, &[]),
            ("VOD - NETFLIX [NL]", Netflix, &[]),
            ("VOD - DISNEY+ [NL]", DisneyPlus, &[]),
            ("VOD - AMAZON PRIME [NL]", PrimeVideo, &[]),
            ("VOD - APPLE TV+ [NL]", AppleTvPlus, &[]),
            ("VOD - HBO MAX [NL]", HboMax, &[]),
            ("DE - NETFLIX PRODUKTION", Netflix, &[]),
            ("DE - AMAZON PRIME PRODUKTION", PrimeVideo, &[]),
            ("DE - APPLE+ FILME PRODUKTION", AppleTvPlus, &[]),
            ("DE - DISNEY+ PRODUKTION", DisneyPlus, &[]),
            ("NL - AMAZON PRIME", PrimeVideo, &[]),
            ("PT/BR - NETFLIX", Netflix, &[]),
            ("PT/BR - AMAZON PRIME", PrimeVideo, &[]),
            ("PT/BR - APPLE TV+", AppleTvPlus, &[]),
            ("ES - NETFLIX", Netflix, &[]),
            ("ES - PRIME+", PrimeVideo, &[]),
            ("FR - NETFLIX 2025", Netflix, &[]),
            ("FR - NETFLIX FILMS", Netflix, &[]),
            ("FR - PARAMOUNT+", ParamountPlus, &[]),
            ("FR - DISNEY", DisneyPlus, &[]),
            ("FR - AMAZONE", PrimeVideo, &[]),
            ("QC - NETFLIX", Netflix, &[]),
            ("GR - NETFLIX", Netflix, &[]),
            ("GR - PRIME AMAZON", PrimeVideo, &[]),
            ("GR - DISNEY+", DisneyPlus, &[]),
            ("GR - APPLE+", AppleTvPlus, &[]),
            ("GR - HBO MAX", HboMax, &[]),
            ("TR - NETFLIX", Netflix, &[]),
            ("TR - HBO MAX & BLUTV FILMLERI", HboMax, &[]),
            ("JP - NETFLIX", Netflix, &[]),
            ("[EXYU] NETFLIX", Netflix, &[]),
            ("[EXYU] AMAZON PRIME", PrimeVideo, &[]),
            ("[PT] DISNEY+", DisneyPlus, &[]),
            ("[MULTI-LANG] NETFLIX ASIA", Netflix, &[Asia]),
            ("SRS - MAX [FR]", HboMax, &[]),
            ("ES - PRIME+", PrimeVideo, &[]),
            ("[EN] AMAZON PRIME+", PrimeVideo, &[]),
            ("AMAZON SERIES", PrimeVideo, &[]),
        ];
        for (name, service, facets) in cases {
            expect(name, *service, facets);
            assert!(
                !match_group(name).unwrap().brand_only,
                "{name:?} names its service"
            );
        }
    }

    #[test]
    fn real_live_group_shapes() {
        let cases: &[(&str, ServiceId, &[ServiceFacet])] = &[
            ("UK| PRIME ᴿᴬᵂ ⁶⁰ᶠᵖˢ", PrimeVideo, &[]),
            ("UK| APPLE TV+ SERIES ᴿᴬᵂ", AppleTvPlus, &[]),
            ("UK| PRIME VIDEO SERIES ᴿᴬᵂ", PrimeVideo, &[]),
            ("UK| NETFLIX ORIGINAL ᴿᴬᵂ", Netflix, &[]),
            ("UK| DISCOVERY+ ᴴᴰ/ᴿᴬᵂ", DiscoveryPlus, &[]),
            ("UK| HBO MAX PPV", HboMax, &[Sports]),
            ("UK| APPLE TV F1 PPV", AppleTvPlus, &[Sports]),
            ("UK| AMAZON PRIME PPV", PrimeVideo, &[Sports]),
            ("UK| NETFLIX PPV", Netflix, &[Sports]),
            ("DE| 24/7 PRIME VIDEO ᴿᴬᵂ", PrimeVideo, &[]),
            ("DE| 24/7 DISNEY+ ᴿᴬᵂ", DisneyPlus, &[]),
            ("DE| 24/7 HULU ᴿᴬᵂ", Hulu, &[]),
            ("DE| 24/7 PARAMOUNT INF & ³⁸⁴⁰ᴾ", ParamountPlus, &[Uhd]),
            ("DE| 24/7 APPLE+ INF & ³⁸⁴⁰ᴾ", AppleTvPlus, &[Uhd]),
            ("DE| DISNEY+ PPV", DisneyPlus, &[Sports]),
            ("DE| DISCOVERY+ PPV", DiscoveryPlus, &[Sports]),
            ("NL| NETFLIX 24/7 ᴿᴬᵂ", Netflix, &[]),
            ("NL| DISNEY+ 24/7 ᴿᴬᵂ", DisneyPlus, &[]),
            ("NL| VIAPLAY PPV", Viaplay, &[Sports]),
            ("FR| NETFLIX 4K", Netflix, &[Uhd]),
            ("FR| DISNEY+ PPV ⱽᴵᴾ", DisneyPlus, &[Sports]),
            ("ES| PRIME VIDEO ᴿᴬᵂ", PrimeVideo, &[]),
            ("ES| NETFLIX ORIGINALS ᴿᴬᵂ", Netflix, &[]),
            ("SE| VIAPLAY ᴿᴬᵂ", Viaplay, &[]),
            ("US| PRIME ᴿᴬᵂ ⁶⁰ᶠᵖˢ", PrimeVideo, &[]),
            ("US| NETFLIX ON AIR ᴿᴬᵂ ⁶⁰ᶠᵖˢ", Netflix, &[]),
            ("US| PEACOCK ᴿᴬᵂ ⁶⁰ᶠᵖˢ", Peacock, &[]),
            ("US| PARAMOUNT+ ORIGINAL ᴿᴬᵂ ⁶⁰ᶠᵖˢ", ParamountPlus, &[]),
            ("US| \u{fe0f}HULU NETWORK ᴿᴬᵂ ⁶⁰ᶠᵖˢ", Hulu, &[]),
            ("US| DISNEY+ NETWORK ᴿᴬᵂ ⁶⁰ᶠᵖˢ", DisneyPlus, &[]),
            ("US| PEACOCK NETWORK ᴿᴬᵂ ⁶⁰ᶠᵖˢ", Peacock, &[]),
            ("US| HBO MAX NETWORK ᴿᴬᵂ ⁶⁰ᶠᵖˢ", HboMax, &[]),
            ("US| 24/7 PRIME VIDEO ᴿᴬᵂ ⁶⁰ᶠᵖˢ", PrimeVideo, &[]),
            ("US| 24/7 DISNEY+ ᴿᴬᵂ ⁶⁰ᶠᵖˢ", DisneyPlus, &[]),
            ("US| NETFLIX PPV", Netflix, &[Sports]),
            ("US| APPLE TV F1 PPV", AppleTvPlus, &[Sports]),
            ("US| VIAPLAY NHL PPV", Viaplay, &[Sports]),
            ("US| PEACOCK PPV ⱽᴵᴾ", Peacock, &[Sports]),
            ("US| PARAMOUNT+ PPV", ParamountPlus, &[Sports]),
            ("US| DISNEY+ PPV VIP", DisneyPlus, &[Sports]),
            ("MX| PRIME PPV", PrimeVideo, &[Sports]),
            ("AR| NETFLIX MOVIES 4K ▶ أفلام نتفليكس", Netflix, &[Uhd]),
            ("AR| \u{fe0f}HBO 4K ▶ اتش بي او", HboMax, &[Uhd]),
            ("AR| PRIME VIDEO ▶ برايم فيديو", PrimeVideo, &[]),
            ("AR| \u{fe0f}HULU 4K ▶ \u{fe0f}هولو", Hulu, &[Uhd]),
            ("AR| DISCOVERY+ ᴬʳᵃᵇᶦᶜ ᴿᴬᵂ ديسكفري", DiscoveryPlus, &[]),
            ("|EU| DISNEY+ PPV", DisneyPlus, &[Sports]),
            ("|EU| FRANCE NETFLIX 24/7", Netflix, &[]),
            ("|AR| NETFLIX", Netflix, &[]),
            ("|AR| AMAZON PRIME", PrimeVideo, &[]),
            ("|AR| HBO", HboMax, &[]),
            ("|AR| HULU", Hulu, &[]),
            ("|UK| AMAZON PRIME", PrimeVideo, &[]),
            ("|UK| DISCOVERY+ PPV", DiscoveryPlus, &[Sports]),
            ("|UK| NETFLIX PPV", Netflix, &[Sports]),
            ("|UK| VIAPLAY PPV", Viaplay, &[Sports]),
            ("|UK| DISCOVERY+", DiscoveryPlus, &[]),
            ("|NA| USA HULU NETWORK", Hulu, &[]),
            ("|NA| USA HBO MAX NETWORK", HboMax, &[]),
            ("|NA| USA PEACOCK NETWORK", Peacock, &[]),
            ("|NA| USA PARAMOUNT+", ParamountPlus, &[]),
            ("AM | USA APPLE TV+", AppleTvPlus, &[]),
            ("AM | USA HBO MAX", HboMax, &[]),
            ("AM | USA HULU", Hulu, &[]),
            ("AM | USA PEACOCK", Peacock, &[]),
            ("AM | USA PARAMOUNT", ParamountPlus, &[]),
            ("EU | SWEDEN DISNEY+", DisneyPlus, &[]),
            ("EU | SWEDEN PRIME", PrimeVideo, &[]),
            ("EU | DENMARK DISNEY+", DisneyPlus, &[]),
            ("EU | FRANCE DISNEY PLUS SPORTS", DisneyPlus, &[Sports]),
            ("EU | FRANCE PRIME SPORTS", PrimeVideo, &[Sports]),
            ("EU | GERMANY PRIME SPORT", PrimeVideo, &[Sports]),
            ("EU | NETHERLANDS HBO MAX PPV", HboMax, &[Sports]),
            ("DE AMZ PRIME EVENT", PrimeVideo, &[Sports]),
            ("DE DISNEY+ PPV", DisneyPlus, &[Sports]),
            ("DE HBO MAX EVENT", HboMax, &[Sports]),
            ("ES HBO MAX - EVENTOS", HboMax, &[Sports]),
            ("|DE| AMAZON PRIME WIMBLEDON PPV", PrimeVideo, &[Sports]),
            ("EU | NETHERLANDS PRIME", PrimeVideo, &[]),
            ("DE DISCOVERY+ - EUROSPORT EXTRA", DiscoveryPlus, &[]),
            ("NL - SHOWTIME", Showtime, &[]),
        ];
        for (name, service, facets) in cases {
            expect(name, *service, facets);
        }
    }

    #[test]
    fn look_alikes_match_no_service() {
        for name in [
            "TURKISH ATV SERIES",
            "TURKISH NOW TV SERIES",
            "PARAMOUNT PICTURES",
            "PARAMOUNT NETWORK",
            "US| PARAMOUNT NETWORK ᴿᴬᵂ",
            "UNIVERSAL",
            "DE - MARVEL VS DC",
            "VOD - DC/MARVEL [DE]",
            "SKY",
            "NETHERLANDS SKY SHOWTIME",
            "ESPAÑA SKYSHOWTIME",
            "NORDIC SKY SHOWTIME",
            "ESPAÑA ATRESPLAYER - STARZ - RTVE",
            "ESPAÑA MOVISTAR",
            "SRS - MOVISTAR+ [ES]",
            "ES| MOVISTAR PLUS+ VIP",
            "SRS - CANAL+/TF1 [FR]",
            "VIDEOLAND SERIES (NL)",
            "NL - VIDEOLAND",
            "JOYN SERIES",
            "GERMANY RTL+",
            "NETHERLANDS NPO+",
            "OSN+ SERIES ⁴ᴷ ³⁸⁴⁰ᴾ",
            "[AR] SHAHID-VIP شاهد",
            "[PT] GLOBOPLAY",
            "ESPAÑA VIX PREMIUM",
            "DAZN",
            "DE| DAZN 1 ᴴᴰ",
            "|DE| DAZN PRIME",
            "ESPN+",
            "US| ESPN+ PPV",
            "TUBI",
            "US| TUBI ᴿᴬᵂ",
            "US| ROKU ᴿᴬᵂ ⁶⁰ᶠᵖˢ",
            "PLUTO TV",
            "PAKISTAN DRAMA",
            "[PK] PAKISTAN SERIES",
            "CINEMAX",
            "US| CINEMAX ᴿᴬᵂ",
            "MAXIMUM ACTION",
            "SKY MAX",
            "PINEAPPLE EXPRESS",
            "US| PRIMETIME",
            "PRIMETIME DRAMA",
            "US| PRIME TIME",
            "PRIME TIME CINEMA",
            "PARAMOUNT COMEDY",
            "ES| PARAMOUNT COMEDY ᴴᴰ",
            "BIG APPLE",
            "US| BIG APPLE NEWS",
            "DISCOVERY",
            "US| DISCOVERY CHANNEL",
            "STAR",
            "",
            "   ",
        ] {
            none(name);
        }
    }

    #[test]
    fn brand_groups_go_to_disney_plus_with_their_brand() {
        let cases: &[(&str, &[ServiceFacet])] = &[
            ("MARVEL SERIES (MULTI)", &[Marvel]),
            ("MARVEL MOVIES 3840P (MULTI)", &[Uhd, Marvel]),
            ("GERMANY MARVEL STUDIOS", &[Marvel]),
            ("GR - MARVEL MOVIES", &[Marvel]),
            ("PT/BR MARVEL STUDIOS", &[Marvel]),
            ("PT/BR STAR WARS", &[StarWars]),
            ("PIXAR", &[Pixar]),
            ("NATIONAL GEOGRAPHIC", &[NatGeo]),
            ("NAT GEO DOCS", &[Docs, NatGeo]),
        ];
        for (name, facets) in cases {
            expect(name, DisneyPlus, facets);
            assert!(match_group(name).unwrap().brand_only, "{name:?}");
        }
        // A service group that names a brand keeps its service and gains the facet.
        expect("DISNEY+ MARVEL", DisneyPlus, &[Marvel]);
        assert!(!match_group("DISNEY+ MARVEL").unwrap().brand_only);
        expect("NETFLIX STAR WARS", Netflix, &[StarWars]);
    }

    #[test]
    fn disney_linear_channels_are_marked() {
        for name in [
            "DISNEY CHANNEL",
            "DISNEY JUNIOR",
            "DISNEY XD",
            "US| DISNEY CHANNEL ᴿᴬᵂ",
            "UK| DISNEY JUNIOR ᴴᴰ",
        ] {
            let m = match_group(name).unwrap_or_else(|| panic!("{name:?} matched nothing"));
            assert_eq!(m.service, DisneyPlus, "{name:?}");
            assert!(m.linear_channel, "{name:?} is a linear channel");
        }
        // The service itself, or a service group that also names a channel.
        for name in [
            "DISNEY+",
            "DE| 24/7 DISNEY+ ᴿᴬᵂ",
            "[EN] DISNEY",
            "DISNEY PLUS",
            "DISNEY+ JUNIOR",
            "DISNEY+ & DISNEY CHANNEL",
            "MARVEL MOVIES",
            "NETFLIX",
        ] {
            let m = match_group(name).unwrap_or_else(|| panic!("{name:?} matched nothing"));
            assert!(!m.linear_channel, "{name:?} is the service");
        }
    }

    #[test]
    fn two_services_in_one_name_take_the_first_in_id_order() {
        expect("NETFLIX & DISNEY+", Netflix, &[]);
        expect("HULU / APPLE TV+", AppleTvPlus, &[]);
        expect("VIAPLAY PEACOCK", Peacock, &[]);
    }

    #[test]
    fn lowercase_and_decorated_names_match() {
        expect("netflix series", Netflix, &[]);
        expect("Disney Plus Kids", DisneyPlus, &[Kids]);
        expect("ɴᴇᴛꜰʟɪx ᴋɪᴅꜱ", Netflix, &[Kids]);
        expect("NETFLIX⁺ ᵁᴴᴰ", Netflix, &[Uhd]);
        expect("Apple TV+ Dolby Vision", AppleTvPlus, &[DolbyVision]);
        expect("PARAMOUNT PLUS", ParamountPlus, &[]);
        expect("DISCOVERY PLUS", DiscoveryPlus, &[]);
        expect("DISNEYPLUS", DisneyPlus, &[]);
        expect("HBOMAX", HboMax, &[]);
    }

    #[test]
    fn facet_word_table() {
        let cases: &[(&str, ServiceFacet)] = &[
            ("KIDS", Kids),
            ("KID", Kids),
            ("KINDER", Kids),
            ("KRAKKAR", Kids),
            ("DOCU-SERIES", Docs),
            ("DOCU-MOVIES", Docs),
            ("DOKU-SERIES", Docs),
            ("DOCUMENTARY", Docs),
            ("DOCUMENTARIES", Docs),
            ("DOCU", Docs),
            ("REALITY", Reality),
            ("ANIME", Anime),
            ("ANIMI", Anime),
            ("STAND-UP", StandUp),
            ("STAND UP", StandUp),
            ("STANDUP", StandUp),
            ("ASIA", Asia),
            ("ASIAN", Asia),
            ("MUSIC", Music),
            ("WWE", Sports),
            ("SPORT", Sports),
            ("SPORTS", Sports),
            ("F1", Sports),
            ("NHL", Sports),
            ("PPV", Sports),
            ("EVENT", Sports),
            ("EVENTOS", Sports),
            ("PODCAST", Podcast),
            ("ADULT SWIM", AdultAnimation),
            ("ADULT-SWIM", AdultAnimation),
            ("4K", Uhd),
            ("3840P", Uhd),
            ("UHD", Uhd),
            ("DOLBY VISION", DolbyVision),
            ("DV", DolbyVision),
            ("DOLBY AUDIO", DolbyAudio),
            ("HEVC", Hevc),
            ("MARVEL", Marvel),
            ("STAR WARS", StarWars),
            ("PIXAR", Pixar),
            ("NAT GEO", NatGeo),
            ("NATIONAL GEOGRAPHIC", NatGeo),
        ];
        for (word, facet) in cases {
            let name = format!("NETFLIX {word}");
            expect(&name, Netflix, &[*facet]);
        }
        // Whole tokens only.
        expect("NETFLIX DVD", Netflix, &[]);
        expect("NETFLIX KIDDO", Netflix, &[]);
        expect("NETFLIX SPORTY", Netflix, &[]);
        expect("NETFLIX DOLBY", Netflix, &[]);
        expect("NETFLIX STAND", Netflix, &[]);
    }

    #[test]
    fn group_language_table() {
        let cases: &[(&str, Option<&str>)] = &[
            ("[FR] NETFLIX", Some("fr")),
            ("[EN] NETFLIX", Some("en")),
            ("SRS - NETFLIX [MULTISUB]", Some("multisub")),
            ("CRUNCHYROLL SERIES (MULTI-SUBS)", Some("multisub")),
            ("[EXYU] HBO", Some("exYu")),
            ("NORDIC NETFLIX", Some("scandinavian")),
            ("[PT] DISNEY+", Some("pt")),
            ("GERMANY NETFLIX", Some("de")),
            ("ESPAÑA HULU", Some("es")),
            ("SRS - NETFLIX [ES]", Some("es")),
            ("NETFLIX MOVIES", None),
            ("DISNEY+ KIDS SERIES", None),
            // Region codes the catalog's tables do not read, from the local
            // table: German, Swedish, Quebec and Brazilian service groups.
            ("[GE] NETFLIX", Some("de")),
            ("GE| NETFLIX", Some("de")),
            ("[SW] NETFLIX", Some("sv")),
            ("SW - DISNEY+", Some("sv")),
            ("QC - NETFLIX", Some("fr-CA")),
            ("NETFLIX (QC)", Some("fr-CA")),
            ("PT/BR NETFLIX", Some("pt-BR")),
            ("PT/BR HBO MAX", Some("pt-BR")),
            ("PT/BR - SHOWTIME", Some("pt-BR")),
            ("BR - NETFLIX", Some("pt-BR")),
            ("|BR| NETFLIX", Some("pt-BR")),
            // Words the catalog's tables have no entry for, anywhere in the
            // name: the measured Icelandic Viaplay shapes first.
            ("VIAPLAY ÍSLANDS KVIKMYNDIR", Some("is")),
            ("ÍSLANDS VIAPLAY RÖÐ", Some("is")),
            ("VIAPLAY ÍSLANDS KRAKKAR", Some("is")),
            ("íslands viaplay", Some("is")),
            ("VIAPLAY ÍSLENSKT", Some("is")),
            ("ICELAND VIAPLAY", Some("is")),
            ("DANSK NETFLIX", Some("da")),
            ("NORSK NETFLIX", Some("no")),
            ("NETFLIX SVENSKA FILMER", Some("sv")),
            ("NETFLIX NEDERLANDS", Some("nl")),
            ("VIAPLAY POLSKI", Some("pl")),
            ("NETFLIX EESTI", Some("et")),
            ("TAMIL NETFLIX", Some("ta")),
            ("NETFLIX TELUGU", Some("te")),
            ("PRIME MALAYALAM", Some("ml")),
            ("PRIME KANNADA", Some("kn")),
            ("NETFLIX BENGALI", Some("bn")),
            ("NETFLIX FILIPINO", Some("fil")),
        ];
        for (name, lang) in cases {
            assert_eq!(group_language(name), *lang, "language of {name:?}");
            assert_eq!(
                match_group(name).unwrap().lang,
                *lang,
                "match language of {name:?}"
            );
        }
        // Only in bracket or prefix position: a code inside a word or
        // after other words says nothing.
        for name in [
            "NETFLIX GEMS",
            "NETFLIX SWEDEN SW",
            "NETFLIX BRAVO",
            "NETFLIX QCX",
            // Whole words only, and English look-alikes say nothing.
            "NETFLIX DANSKER",
            "NETFLIX TAMILS",
            "NETFLIX ISLAND",
            "NETFLIX ISLANDS",
        ] {
            assert_eq!(local_language(name), None, "{name:?}");
        }
        // The catalog's reading wins over the local tables.
        assert_eq!(group_language("[FR] GE NETFLIX"), Some("fr"));
        assert_eq!(group_language("[FR] DANSK NETFLIX"), Some("fr"));
        // Each language word reads as a language the English scope leaves out.
        for (word, tag) in LOCAL_LANGUAGE_WORDS {
            assert_eq!(
                group_language(&format!("NETFLIX {word}")),
                Some(tag),
                "{word}"
            );
            assert!(!in_english_scope(Some(tag)), "{word}");
        }
    }

    #[test]
    fn english_scope_keeps_english_untagged_and_multi_subtitle_groups() {
        for lang in [
            None,
            Some("en"),
            Some("en-GB"),
            Some("multisub"),
            Some("african"),
        ] {
            assert!(in_english_scope(lang), "{lang:?}");
        }
        for lang in [
            "de",
            "sv",
            "fr-CA",
            "pt-BR",
            "fr",
            "scandinavian",
            "exYu",
            "indian",
            "southIndian",
        ] {
            assert!(!in_english_scope(Some(lang)), "{lang}");
        }
    }

    #[test]
    fn max_beside_a_country_or_region_name_is_hbo_max() {
        for name in [
            "AM | USA MAX PPV",
            "EU | DENMARK MAX PPV",
            "EU | NORWAY MAX",
            "EU | SWEDEN MAX",
            "EU | FRANCE MAX SPORTS",
            "NL| MAX 24/7 ᴿᴬᵂ",
            "UK| MAX PPV",
        ] {
            let m = match_group(name).unwrap_or_else(|| panic!("{name:?} matched nothing"));
            assert_eq!(m.service, HboMax, "{name:?}");
        }
        // Another word beside MAX names another channel or service.
        for name in [
            "DE| 24/7 SKY MAX PPV 4K",
            "UK| MONO MAX PPV",
            "US| B/R MAX SPORTS PPV",
            "SKY MAX",
            "MAXIMUM ACTION",
        ] {
            none(name);
        }
    }

    #[test]
    fn ids_and_facets_round_trip_through_serde() {
        for s in ServiceId::ALL {
            let json = serde_json::to_value(s).unwrap();
            assert_eq!(json, serde_json::json!(s.as_str()));
            assert_eq!(ServiceId::parse(s.as_str()), Some(s));
            assert_eq!(ServiceId::from_index(i64::from(s.index())), Some(s));
            assert_eq!(serde_json::from_value::<ServiceId>(json).unwrap(), s);
        }
        for f in ServiceFacet::ALL {
            let json = serde_json::to_value(f).unwrap();
            assert_eq!(json, serde_json::json!(f.as_str()));
            assert_eq!(serde_json::from_value::<ServiceFacet>(json).unwrap(), f);
        }
        assert_eq!(ServiceId::parse("max"), None);
        assert_eq!(ServiceId::from_index(12), None);
        assert_eq!(ServiceId::from_index(-1), None);
        let brands: Vec<_> = ServiceFacet::ALL
            .into_iter()
            .filter(|f| f.is_brand())
            .collect();
        assert_eq!(brands, ServiceFacet::BRANDS.to_vec());
    }

    /// One quoted entry per line between `export const <name> = [` and `]`.
    fn ts_array(text: &str, name: &str) -> Vec<String> {
        let start = text
            .find(&format!("export const {name} = ["))
            .unwrap_or_else(|| panic!("{name} not found in src/api/types.ts"));
        let body = &text[start..];
        let body = &body[body.find('[').unwrap() + 1..body.find(']').expect("array end")];
        body.lines()
            .map(|l| {
                l.trim()
                    .trim_end_matches(',')
                    .trim_matches('\'')
                    .to_string()
            })
            .filter(|l| !l.is_empty())
            .collect()
    }

    #[test]
    fn rust_lists_equal_the_typescript_arrays() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src/api/types.ts");
        let text = std::fs::read_to_string(&path)
            .unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
        let ids: Vec<String> = ServiceId::ALL
            .iter()
            .map(|s| s.as_str().to_string())
            .collect();
        assert_eq!(ts_array(&text, "SERVICE_IDS"), ids, "SERVICE_IDS");
        let facets: Vec<String> = ServiceFacet::ALL
            .iter()
            .map(|f| f.as_str().to_string())
            .collect();
        assert_eq!(ts_array(&text, "SERVICE_FACETS"), facets, "SERVICE_FACETS");
    }
}
