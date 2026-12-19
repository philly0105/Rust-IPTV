// Which streaming service a category name names, with its facets and language (streaming area).
// A port of the desktop's match_group and its tables (catalogue.rs:274-311, 437-734), pinned by
// the 418 exported cases in roku/tests/fixtures/services/detection-cases.json.
//
// No regular expression: the name is folded to upper case, split into tokens and read against
// fixed word tables, so the JVM tests and Fire OS 6 give the same answers. The fold uses the
// root locale's full upper-case mapping, never the device locale: under Turkish, "i" would
// become "İ" and "netflix" would stop matching.
package com.philly.tsrustiptv.core

/** What a category name says. `lang` is a BCP 47 tag or a group id (A 2.3); null = says nothing. */
data class ServiceMatch(
    val service: ServiceId,
    val facets: FacetSet,
    val lang: String?,
    /** Matched only through a Disney+ brand word ("MARVEL MOVIES"). */
    val brandOnly: Boolean,
    /** Named only as DISNEY CHANNEL / JUNIOR / XD (no plus). */
    val linearChannel: Boolean,
)

object ServiceDetect {
    /** Goes up whenever a change to ServiceDetect or ServiceLanguage alters any output. */
    const val VERSION: Int = 1

    /** Port of `match_group` (catalogue.rs:274-311) on any name. Kind-free; tests use this. */
    fun match(name: String): ServiceMatch? {
        val tokens = tokens(fold(name))
        val ctx = Context.of(tokens)
        var service: ServiceId? = null
        for (i in tokens.indices) {
            val s = serviceAt(tokens, i, ctx) ?: continue
            if (service == null || s.ordinal < service.ordinal) service = s
        }
        val facets = facetsOf(tokens)
        var brandOnly = false
        if (service == null && ServiceFacet.BRANDS.any { it in facets } && !ctx.hasDc) {
            service = ServiceId.DISNEY_PLUS
            brandOnly = true
        }
        if (service == null) return null
        // Every token that names Disney+ is a channel name ("DISNEY CHANNEL"), none the service
        // itself ("DISNEY+", "DISNEY PLUS", a bare "DISNEY").
        val linearChannel = service == ServiceId.DISNEY_PLUS && !brandOnly && run {
            var naming = 0
            var allChannels = true
            for (i in tokens.indices) {
                if (serviceAt(tokens, i, ctx) != ServiceId.DISNEY_PLUS) continue
                naming++
                val next = tokens.getOrNull(i + 1)?.word
                if (tokens[i].plus || (next != "CHANNEL" && next != "JUNIOR" && next != "XD")) allChannels = false
            }
            naming > 0 && allChannels
        }
        return ServiceMatch(service, facets, ServiceLanguage.groupLanguage(name), brandOnly, linearChannel)
    }

    /**
     * What one cached category feeds. Returns null for a live category that is brandOnly or
     * linearChannel (index.rs:718): those are TV channels, not the service.
     * `kind` is Kind.LIVE, Kind.MOVIE or Kind.SERIES.
     */
    fun category(raw: String?, name: String, is4k: Boolean?, kind: String): ServiceMatch? {
        var m = match(input(raw, name)) ?: return null
        if (kind == Kind.LIVE && (m.brandOnly || m.linearChannel)) return null
        // A cleaned name has lost its "⁴ᴷ"; the sync kept that trace as is4k. Live groups get
        // no such flag from the sync, so it is not trusted there.
        if (raw == null && is4k == true && kind != Kind.LIVE) m = m.copy(facets = m.facets + ServiceFacet.UHD)
        return m
    }

    /** The detection input: [raw] when present, else [name] (A section 3). */
    fun input(raw: String?, name: String): String = raw ?: name

    // -----------------------------------------------------------------------------------------
    // Folding and tokens, shared with ServiceLanguage's local word table.
    // -----------------------------------------------------------------------------------------

    /** One token: its letters and digits, and whether a `+` followed them (`DISNEY+`). */
    internal class Token(val word: String, val plus: Boolean)

    /** The name with decorated letters folded to ASCII and everything else upper-cased. */
    internal fun fold(name: String): String {
        var ascii = true
        for (ch in name) if (ch.code >= 0x80) { ascii = false; break }
        if (ascii) return asciiUpper(name)
        val out = StringBuilder(name.length)
        var i = 0
        while (i < name.length) {
            val cp = name.codePointAt(i)
            i += Character.charCount(cp)
            val folded = foldDecorated(cp)
            when {
                folded != null -> out.append(folded)
                cp < 0x80 -> out.append(if (cp in 'a'.code..'z'.code) (cp - 32).toChar() else cp.toChar())
                // The full mapping (ß is SS, as Rust's char::to_uppercase gives); String.uppercase
                // is the root locale, so a Turkish device still turns "i" into "I".
                else -> out.append(String(Character.toChars(cp)).uppercase())
            }
        }
        return out.toString()
    }

    /** Tokens of a folded name: runs of letters, digits and `+`; anything else separates them. */
    internal fun tokens(folded: String): List<Token> {
        val out = ArrayList<Token>()
        var start = 0
        var i = 0
        while (i <= folded.length) {
            val cp = if (i < folded.length) folded.codePointAt(i) else -1
            if (cp >= 0 && (cp == '+'.code || isWordChar(cp))) {
                i += Character.charCount(cp)
                continue
            }
            if (i > start) {
                val piece = folded.substring(start, i)
                val word = piece.trim('+')
                if (word.isNotEmpty()) out.add(Token(word, piece.endsWith('+')))
            }
            i += if (cp >= 0) Character.charCount(cp) else 1
            start = i
        }
        return out
    }

    /** Rust's `char::is_alphanumeric`: Alphabetic (marks such as Indic vowel signs included) or Numeric. */
    internal fun isWordChar(cp: Int): Boolean {
        if (cp < 0x80) return cp in 'A'.code..'Z'.code || cp in 'a'.code..'z'.code || cp in '0'.code..'9'.code
        if (Character.isAlphabetic(cp)) return true
        val type = Character.getType(cp)
        return type == Character.DECIMAL_DIGIT_NUMBER.toInt() ||
            type == Character.LETTER_NUMBER.toInt() ||
            type == Character.OTHER_NUMBER.toInt()
    }

    internal fun asciiUpper(s: String): String {
        var i = 0
        while (i < s.length && s[i] !in 'a'..'z') i++
        if (i == s.length) return s
        val chars = s.toCharArray()
        for (j in i until chars.size) if (chars[j] in 'a'..'z') chars[j] = chars[j] - 32
        return String(chars)
    }

    /**
     * Upper-case ASCII for the superscript, modifier and small-capital letters and digits
     * providers decorate names with (`⁴ᴷ ³⁸⁴⁰ᴾ` is `4K 3840P`). catalogue.rs:437-477, code point
     * for code point (83 entries). Not NFKC, which would fold other characters too.
     */
    private fun foldDecorated(cp: Int): Char? = when (cp) {
        0x2070 -> '0'
        0x00B9 -> '1'
        0x00B2 -> '2'
        0x00B3 -> '3'
        0x2074 -> '4'
        0x2075 -> '5'
        0x2076 -> '6'
        0x2077 -> '7'
        0x2078 -> '8'
        0x2079 -> '9'
        0x207A -> '+'
        0x1D2C, 0x1D43, 0x1D00 -> 'A'
        0x1D2E, 0x1D47, 0x0299 -> 'B'
        0x1D9C, 0x1D04 -> 'C'
        0x1D30, 0x1D48, 0x1D05 -> 'D'
        0x1D31, 0x1D49, 0x1D07 -> 'E'
        0x1DA0, 0xA730 -> 'F'
        0x1D33, 0x1D4D, 0x0262 -> 'G'
        0x1D34, 0x02B0, 0x029C -> 'H'
        0x1D35, 0x2071, 0x1DA6, 0x026A -> 'I'
        0x1D36, 0x02B2, 0x1D0A -> 'J'
        0x1D37, 0x1D4F, 0x1D0B -> 'K'
        0x1D38, 0x02E1, 0x1DAB, 0x029F -> 'L'
        0x1D39, 0x1D50, 0x1D0D -> 'M'
        0x1D3A, 0x207F, 0x1DB0, 0x0274 -> 'N'
        0x1D3C, 0x1D52, 0x1D0F -> 'O'
        0x1D3E, 0x1D56, 0x1D18 -> 'P'
        0x1D3F, 0x02B3, 0x0280 -> 'R'
        0x02E2, 0xA731 -> 'S'
        0x1D40, 0x1D57, 0x1D1B -> 'T'
        0x1D41, 0x1D58, 0x1DB8, 0x1D1C -> 'U'
        0x2C7D, 0x1D5B, 0x1D20 -> 'V'
        0x1D42, 0x02B7, 0x1D21 -> 'W'
        0x02E3 -> 'X'
        0x02B8, 0x028F -> 'Y'
        0x1DBB, 0x1D22 -> 'Z'
        else -> null
    }

    // -----------------------------------------------------------------------------------------
    // The service and facet tables.
    // -----------------------------------------------------------------------------------------

    /** Name-wide facts some service rules depend on (catalogue.rs:516-542). */
    private class Context(
        /** `DAZN` appears: its `PRIME` is DAZN's tier, not Prime Video. */
        val hasDazn: Boolean,
        /** `SKY` appears: `SKY SHOWTIME` is SkyShowtime, another service. */
        val hasSky: Boolean,
        /** `DC` appears: "MARVEL VS DC" is a mixed studio group, not a brand tile. */
        val hasDc: Boolean,
        /** Every token is a prefix, code, kind or quality word, so a lone `MAX` can only be the service. */
        val genericButMax: Boolean,
    ) {
        companion object {
            fun of(tokens: List<Token>): Context {
                fun has(w: String) = tokens.any { it.word == w }
                return Context(
                    hasDazn = has("DAZN"),
                    hasSky = has("SKY"),
                    hasDc = has("DC"),
                    genericButMax = has("MAX") && tokens.all { it.word == "MAX" || isGenericWord(it.word) },
                )
            }
        }
    }

    /** Country and region names live lists put before a service ("EU | DENMARK MAX PPV"). */
    private val REGION_NAMES = hashSetOf(
        "USA", "AMERICA", "CANADA", "MEXICO", "LATAM", "LATINO", "EUROPE", "NORDIC", "DENMARK",
        "NORWAY", "SWEDEN", "FINLAND", "ICELAND", "FRANCE", "GERMANY", "NETHERLANDS", "BELGIUM",
        "SPAIN", "ESPAÑA", "PORTUGAL", "ITALY", "POLAND", "GREECE", "TURKEY", "BRAZIL", "ROMANIA",
        "HUNGARY", "CZECH", "BULGARIA", "CROATIA", "SERBIA",
    )

    /** Words that say nothing about the service (catalogue.rs:584-622; `24/7` splits into `24` and `7`). */
    private val GENERIC = hashSetOf(
        "24", "7", "SPORT", "SPORTS", "SRS", "VOD", "VIP", "PPV", "RAW", "HD", "FHD", "UHD", "SD",
        "4K", "HDR", "HEVC", "SERIES", "SERIE", "SERIEN", "SERIA", "MOVIES", "MOVIE", "FILMS",
        "FILM", "FILME", "KIDS", "ORIGINALS", "ORIGINAL", "MULTISUB", "MULTI", "SUBS", "LANG",
        "EXYU", "3840P", "2160P", "1080P", "60FPS",
    )

    private fun isGenericWord(word: String): Boolean =
        word in GENERIC || word in REGION_NAMES ||
            (word.length == 2 && word[0] in 'A'..'Z' && word[1] in 'A'..'Z')

    /** The service the token at [i] names in its context (catalogue.rs:629-664). */
    private fun serviceAt(tokens: List<Token>, i: Int, ctx: Context): ServiceId? {
        val t = tokens[i]
        val next = tokens.getOrNull(i + 1)?.word
        val prev = tokens.getOrNull(i - 1)?.word
        return when (t.word) {
            "NETFLIX" -> ServiceId.NETFLIX
            "DISNEY", "DISNEYPLUS" -> ServiceId.DISNEY_PLUS
            // "BIG APPLE" is New York.
            "APPLE" -> if (prev != "BIG") ServiceId.APPLE_TV_PLUS else null
            "APPLETV" -> ServiceId.APPLE_TV_PLUS
            "AMAZON", "AMAZONE", "AMZ", "AMAZONPRIME", "PRIMEVIDEO" -> ServiceId.PRIME_VIDEO
            // "PRIME TIME" is a time slot, as "PRIMETIME" is.
            "PRIME" -> if (!ctx.hasDazn && next != "TIME") ServiceId.PRIME_VIDEO else null
            "HBO", "HBOMAX" -> ServiceId.HBO_MAX
            "MAX" -> if (ctx.genericButMax) ServiceId.HBO_MAX else null
            "HULU" -> ServiceId.HULU
            "PARAMOUNTPLUS" -> ServiceId.PARAMOUNT_PLUS
            "PARAMOUNT" -> {
                val studio = next == "PICTURES" || next == "PICTURE" || next == "NETWORK" ||
                    next == "CHANNEL" || next == "COMEDY"
                if (t.plus || next == "PLUS" || !studio) ServiceId.PARAMOUNT_PLUS else null
            }
            "PEACOCK" -> ServiceId.PEACOCK
            "SHOWTIME" -> if (!ctx.hasSky) ServiceId.SHOWTIME else null
            "DISCOVERYPLUS" -> ServiceId.DISCOVERY_PLUS
            "DISCOVERY" -> if (t.plus || next == "PLUS") ServiceId.DISCOVERY_PLUS else null
            "CRUNCHYROLL" -> ServiceId.CRUNCHYROLL
            "VIAPLAY" -> ServiceId.VIAPLAY
            else -> null
        }
    }

    /** Facets named by single words (catalogue.rs:667-705). */
    private val FACET_WORDS: Map<String, ServiceFacet> = hashMapOf(
        "KIDS" to ServiceFacet.KIDS,
        "KID" to ServiceFacet.KIDS,
        "KINDER" to ServiceFacet.KIDS,
        "KRAKKAR" to ServiceFacet.KIDS,
        "DOCU" to ServiceFacet.DOCS,
        "DOKU" to ServiceFacet.DOCS,
        "DOCS" to ServiceFacet.DOCS,
        "DOCUMENTARY" to ServiceFacet.DOCS,
        "DOCUMENTARIES" to ServiceFacet.DOCS,
        "REALITY" to ServiceFacet.REALITY,
        "ANIME" to ServiceFacet.ANIME,
        "ANIMI" to ServiceFacet.ANIME,
        "STANDUP" to ServiceFacet.STAND_UP,
        "ASIA" to ServiceFacet.ASIA,
        "ASIAN" to ServiceFacet.ASIA,
        "MUSIC" to ServiceFacet.MUSIC,
        "WWE" to ServiceFacet.SPORTS,
        "SPORT" to ServiceFacet.SPORTS,
        "SPORTS" to ServiceFacet.SPORTS,
        "F1" to ServiceFacet.SPORTS,
        "NHL" to ServiceFacet.SPORTS,
        "PPV" to ServiceFacet.SPORTS,
        "EVENT" to ServiceFacet.SPORTS,
        "EVENTOS" to ServiceFacet.SPORTS,
        "PODCAST" to ServiceFacet.PODCAST,
        "PODCASTS" to ServiceFacet.PODCAST,
        "ADULTSWIM" to ServiceFacet.ADULT_ANIMATION,
        "4K" to ServiceFacet.UHD,
        "3840P" to ServiceFacet.UHD,
        "2160P" to ServiceFacet.UHD,
        "UHD" to ServiceFacet.UHD,
        "DV" to ServiceFacet.DOLBY_VISION,
        "HEVC" to ServiceFacet.HEVC,
        "MARVEL" to ServiceFacet.MARVEL,
        "STARWARS" to ServiceFacet.STAR_WARS,
        "PIXAR" to ServiceFacet.PIXAR,
        "NATGEO" to ServiceFacet.NAT_GEO,
    )

    private class Pair2(val first: String, val second: String, val facet: ServiceFacet)

    /** Facets named by two adjacent words (`STAND-UP` splits into `STAND`, `UP`). */
    private val FACET_PAIRS = listOf(
        Pair2("STAND", "UP", ServiceFacet.STAND_UP),
        Pair2("ADULT", "SWIM", ServiceFacet.ADULT_ANIMATION),
        Pair2("DOLBY", "VISION", ServiceFacet.DOLBY_VISION),
        Pair2("DOLBY", "AUDIO", ServiceFacet.DOLBY_AUDIO),
        Pair2("STAR", "WARS", ServiceFacet.STAR_WARS),
        Pair2("NATIONAL", "GEOGRAPHIC", ServiceFacet.NAT_GEO),
        Pair2("NAT", "GEO", ServiceFacet.NAT_GEO),
    )

    private fun facetsOf(tokens: List<Token>): FacetSet {
        var set = FacetSet.EMPTY
        for (i in tokens.indices) {
            val word = tokens[i].word
            FACET_WORDS[word]?.let { set += it }
            val next = tokens.getOrNull(i + 1)?.word ?: continue
            for (p in FACET_PAIRS) if (word == p.first && next == p.second) set += p.facet
        }
        return set
    }
}
