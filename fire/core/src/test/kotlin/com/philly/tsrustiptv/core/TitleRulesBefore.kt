package com.philly.tsrustiptv.core

import java.util.Calendar
import java.util.TimeZone

/**
 * TitleRules.base and TitleRules.name as they were before their patterns got character prechecks
 * and one matcher per thread (rules version 2), copied line for line: every pattern is asked of
 * every title, each through a matcher of its own. TitleRulesTest holds the faster rules to these
 * answers on generated and fixture names. The fold, the space test and the country codes are the
 * rules' own, which that change left alone.
 */
internal object TitleRulesBefore {
    private val ORIGIN_COUNTRIES = TitleRules.ORIGIN_COUNTRIES

    private fun isWs(c: Char): Boolean = TitleRules.isWs(c)

    private fun fold(s: String): String = TitleRules.fold(s)

    // Rust's Unicode White_Space, the members of its `\s`. Java's `\s` is ASCII only and Kotlin's
    // isWhitespace adds U+001C..U+001F, so neither will do.
    private const val WS_MEMBERS = "\\t\\n\\u000B\\f\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000"
    private const val WS = "[$WS_MEMBERS]"

    /** Codes accepted before a colon (`EN: Title`); a colon after any capitals is too risky (`CSI: Miami`). */
    private val COLON_PREFIX_CODES = setOf(
        "AL", "AR", "AT", "AU", "BE", "BG", "BR", "CA", "CH", "CN", "CZ", "DE", "DK", "EN", "ES", "EX",
        "FI", "FR", "GR", "HR", "HU", "IE", "IL", "IN", "IR", "IT", "JP", "KR", "KU", "LAT", "MX",
        "NL", "NO", "PK", "PL", "PT", "RO", "RS", "RU", "SE", "SI", "SK", "SQ", "TR", "UA", "UK", "US",
        "VOD", "VOSE", "4K",
    )

    /** Dash-prefix parts that name a picture quality: never a title, so always a prefix. */
    private val QUALITY_PREFIX_PARTS = setOf("4K", "UHD", "FHD", "HD", "SD")


    /** `|EN|`, `[EN]`, `(EN)` prefix tags. */
    private val BRACKET_PREFIX =
        Regex("^$WS*(?:\\|[^|$WS_MEMBERS]{1,8}\\||\\[[^\\]$WS_MEMBERS]{1,8}\\]|\\([A-Za-z]{2,3}\\))$WS*[-:|]?$WS*")

    /** `EN - Title`, `EN-US - Title`, `EN | Title`, `4K-EN - Title`, and service prefixes with a plus (`D+ - Title`). */
    private val DASH_PREFIX =
        Regex("^$WS*((?:[A-Z0-9]{1,3}[A-Z]\\+?|[A-Z]\\+)(?:[-_](?:[A-Z]{2,4}\\+?|[A-Z]\\+))?)$WS*(?:$WS-|\\|)$WS+")

    /**
     * What may follow a dash prefix without leaving a title behind: years, dashes and tags, read
     * whole by [Regex.matches]. Its first character tells each alternative apart and a tag closes
     * at its first closer, so the possessive loop gives up nothing the Rust one could use.
     */
    private val YEAR_OR_TAGS = Regex("(?:$WS|[-–]|(?:19|20)[0-9]{2}|\\[[^\\]]*+\\]|\\([^)]*+\\))*+")
    private val YEAR_NUMBER = Regex("(?:19|20)[0-9]{2}")
    private val COLON_PREFIX = Regex("^$WS*([A-Z0-9]{2,4})$WS*:$WS+")
    private val PAREN_YEAR = Regex("[(\\[]$WS*((?:19|20)[0-9]{2})$WS*[)\\]]")

    /**
     * The head of title.rs's DASH_YEAR, `Title - 2019`. The Rust pattern goes on with
     * `((?:\s*(?:\[[^\]]*\]|\([^)]*\)))*)\s*$`: only tags and spaces may follow the year.
     * [tagsOnlyFrom] answers that for every position in one pass, so a title holding many dash
     * years is read once rather than once per year.
     */
    private val DASH_YEAR_HEAD_PATTERN = Regex("$WS[-–]$WS*((?:19|20)[0-9]{2})").toPattern()

    /** title.rs's BRACKET_TAG. [base] runs it only up to the last `]`: past that it cannot match. */
    private val BRACKET_TAG = Regex("\\[[^\\]]*+\\]")
    private fun anyCase(words: String): String = buildString {
        var escaped = false
        for (c in words) {
            when {
                escaped -> { append(c); escaped = false }
                c == '\\' -> { append(c); escaped = true }
                c == 'k' -> append("[kK\\u212A]")
                c == 's' -> append("[sS\\u017F]")
                c in 'a'..'z' -> append('[').append(c).append(c.uppercaseChar()).append(']')
                else -> {
                    require(c !in 'A'..'Z') { "anyCase takes lower-case words" }
                    append(c)
                }
            }
        }
    }

    private val PAREN_TAG = Regex(
        "\\($WS*(?:" +
            anyCase(
                "4k|uhd|fhd|hd|sd|hdr|hdr10|dv|1080p|720p|2160p|480p|hevc|x26[45]|h\\.?26[45]|multi(?:[- ]?sub)?|vostfr|vost|vf|vo|" +
                    "dual(?: audio)?|sub(?:bed|s)?|dubbed|extended|remastered|imax|3d",
            ) +
            ")$WS*\\)",
    )

    // The members of title.rs's `[\s._|-]`, the run before a trailing quality word.
    private const val SEP_MEMBERS = "$WS_MEMBERS._|\\-"

    /**
     * Trailing quality words, removed one at a time: `Title FHD`, `Title 1080p HEVC`. The run of
     * separators starts at its first character (the lookbehind) and is taken whole (`++`): no word
     * starts with a separator, and Rust's leftmost match starts at the run's first character too.
     */
    private val TRAILING_QUALITY = Regex(
        "(?<![$SEP_MEMBERS])[$SEP_MEMBERS]++(?:" +
            anyCase(
                "4k|uhd|fhd|hd|sd|hdr|hdr10|1080p|720p|2160p|480p|hevc|x26[45]|h\\.?26[45]|" +
                    "multi(?:[- ]?sub)?|vostfr|vost|dual|imax|3d",
            ) +
            ")$WS*\\z",
    )
    private val TRAILING_QUALITY_PATTERN = TRAILING_QUALITY.toPattern()

    /** The longest word TRAILING_QUALITY knows (`multi-sub`), in UTF-16 units. */
    private const val QUALITY_WORD_MAX = 9

    private val SPACES = Regex("$WS+")

    /** One trailing two-letter tag in parentheses: `Harbor Lights (US)`. The spaces before it start at their first. */
    private val ORIGIN_TAG = Regex("(?<!$WS)$WS*\\(([A-Z]{2})\\)$WS*\\z")


    private fun isSep(c: Char): Boolean = isWs(c) || c == '.' || c == '_' || c == '|' || c == '-'

    private fun String.trimWs(): String = trim(::isWs)

    private fun isEdge(c: Char): Boolean =
        isWs(c) || c == '-' || c == '–' || c == ':' || c == '|' || c == '_' || c == '.' || c == ','

    // ---- title_base (title.rs:75-178) ---------------------------------------------------------

    // M3u.plausibleYear's clock: java.time is missing on Fire OS 6.
    private val thisYear: Int get() = Calendar.getInstance(TimeZone.getTimeZone("UTC")).get(Calendar.YEAR)

    private fun plausibleYear(text: String): Int {
        val y = text.toIntOrNull() ?: return 0
        return if (y in 1900..thisYear + 2) y else 0
    }

    /** A dash-prefix token naming a picture quality (`4K`, `4K-EN`, `4K-D+`). */
    private fun isQualityToken(token: String): Boolean = token.split('-', '_').any { it in QUALITY_PREFIX_PARTS }

    /**
     * True when what follows a dash prefix holds no title of its own: `ZORB - 2021` is the film
     * "ZORB", and with two years the first is the title (`EN - 1917 (2019)` is "1917").
     */
    private fun onlyAYearFollows(rest: String): Boolean =
        YEAR_OR_TAGS.matches(rest) && YEAR_NUMBER.findAll(rest).take(2).count() <= 1

    /** title.rs's DASH_YEAR match: where it starts, the year's digits and the tags after them. */
    private class DashYear(val start: Int, val year: String, val tags: String)

    /**
     * The leftmost match of title.rs's DASH_YEAR in [s], or null.
     *
     * One matcher walks the title with find() and is never reset. On Android every reset of a
     * matcher (a new matcher, find(offset), region(), reset()) hands the whole title to ICU again
     * and costs time in proportion to its length, so a reset per candidate made a title with many
     * dash years quadratic there: 9 seconds for 100,000 characters on the TV emulator, while the
     * JVM, where a reset is cheap, took a few milliseconds. No JVM test sees the difference;
     * RUN/tools/art-tests.sh and TitleRulesTest.hostileTitlesStayFast on the device do.
     */
    private fun dashYear(s: String): DashYear? {
        val m = DASH_YEAR_HEAD_PATTERN.matcher(s)
        if (!m.find()) return null
        val tagsOnly = tagsOnlyFrom(s)
        while (true) {
            val yearEnd = m.end()
            if (tagsOnly[yearEnd]) {
                // Rust's group 2 ends with the last tag; the spaces after it are not in it.
                var tagsEnd = s.length
                while (tagsEnd > yearEnd && isWs(s[tagsEnd - 1])) tagsEnd--
                return DashYear(m.start(), m.group(1), s.substring(yearEnd, tagsEnd))
            }
            // find() goes on from this match's end. No match can start inside this one, so none is
            // skipped: after its first space comes a dash, then only spaces and digits, and a match
            // needs a space followed by a dash.
            if (!m.find()) return null
        }
    }

    /**
     * For each position p of [s] (and s.length), whether s from p holds only spaces and closed
     * `[...]` or `(...)` tags. A tag closes at its first closer, so this is the language of the
     * tail of title.rs's DASH_YEAR, read right to left in one pass.
     */
    private fun tagsOnlyFrom(s: String): BooleanArray {
        val ok = BooleanArray(s.length + 1)
        ok[s.length] = true
        var square = -1 // the nearest ']' after p
        var round = -1 // the nearest ')' after p
        for (p in s.length - 1 downTo 0) {
            val c = s[p]
            ok[p] = when {
                isWs(c) -> ok[p + 1]
                c == '[' -> square >= 0 && ok[square + 1]
                c == '(' -> round >= 0 && ok[round + 1]
                else -> false
            }
            if (c == ']') square = p else if (c == ')') round = p
        }
        return ok
    }

    /**
     * Where a TRAILING_QUALITY match that ends at [end] can start at the earliest. Its word ends
     * where the trailing spaces begin and is at most QUALITY_WORD_MAX long; the match starts at the
     * first character of the separator run before the word, so step back to the start of the run
     * the window opens in.
     */
    private fun qualitySearchFrom(s: String, end: Int): Int {
        var wordEnd = end
        while (wordEnd > 0 && isWs(s[wordEnd - 1])) wordEnd--
        var from = maxOf(0, wordEnd - QUALITY_WORD_MAX - 1)
        while (from > 0 && isSep(s[from - 1])) from--
        return from
    }

    /** Port of catalog::title_base (title.rs:107-178). */
    fun base(title: String): TitleBase {
        val original = title.trimWs()
        var s = original
        var year = 0

        // Prefixes may stack: "|EN| 4K - Title".
        for (attempt in 0 until 3) {
            val before = s.length
            BRACKET_PREFIX.find(s)?.let { m ->
                val end = m.range.last + 1
                if (end < s.length) s = s.substring(end)
            }
            DASH_PREFIX.find(s)?.let { m ->
                val end = m.range.last + 1
                if (end < s.length && (isQualityToken(m.groupValues[1]) || !onlyAYearFollows(s.substring(end)))) s = s.substring(end)
            }
            COLON_PREFIX.find(s)?.let { m ->
                val end = m.range.last + 1
                if (m.groupValues[1] in COLON_PREFIX_CODES && end < s.length) s = s.substring(end)
            }
            if (s.length == before) break
        }

        PAREN_YEAR.find(s)?.let { m ->
            val y = plausibleYear(m.groupValues[1])
            if (y > 0) {
                year = y
                s = s.replaceRange(m.range, " ")
            }
        }
        if (year == 0) {
            dashYear(s)?.let { m ->
                val y = plausibleYear(m.year)
                if (y > 0) {
                    year = y
                    // Tags after a dash year stay for the tag rules below, as after "(2019)".
                    s = s.substring(0, m.start) + " " + m.tags
                }
            }
        }

        val lastClose = s.lastIndexOf(']')
        if (lastClose >= 0) s = BRACKET_TAG.replace(s.substring(0, lastClose + 1), " ") + s.substring(lastClose + 1)
        s = PAREN_TAG.replace(s, " ")

        // Rust removes one trailing word per pass over the whole title and stops before the title
        // would be blank. Here each pass searches only the tail of what is left, and the cut is an
        // end index, so a title made of many quality words is still read once.
        //
        // Each pass matches a short string of its own, the tail window, never the whole title. On
        // Android a matcher costs time in proportion to its input at every reset (a new matcher,
        // region(), find(offset)), so one matcher over the title reset once per removed word was
        // quadratic there: 6.6 seconds for 100,000 characters of " hd" on the TV emulator, against
        // a few milliseconds on the JVM, where a reset is cheap. No JVM test sees the difference;
        // RUN/tools/art-tests.sh and TitleRulesTest.hostileTitlesStayFast on the device do. The
        // windows of successive passes barely overlap, so all of them together stay linear.
        val firstText = s.indexOfFirst { !isWs(it) }.let { if (it < 0) s.length else it }
        var end = s.length
        while (true) {
            val from = qualitySearchFrom(s, end)
            // One character before the window feeds the lookbehind, as the whole title would.
            val context = maxOf(0, from - 1)
            val trailing = TRAILING_QUALITY_PATTERN.matcher(s.substring(context, end))
            if (!trailing.find(from - context)) break
            val cut = context + trailing.start()
            if (cut <= firstText) break
            end = cut
        }
        s = s.substring(0, end)

        s = SPACES.replace(s, " ").trim(::isEdge)
        // When stripping leaves nothing ("HD"), the title was the noise: keep it whole.
        return TitleBase(s.ifEmpty { original }, year)
    }

    fun name(raw: String): TitleName {
        val b = base(raw)
        var display = b.base
        var year = b.year
        var tag: String? = null
        ORIGIN_TAG.find(display)?.let { m ->
            val code = m.groupValues[1]
            val kept = display.substring(0, m.range.first).trimEnd(::isWs)
            if (kept.isNotEmpty() && code in ORIGIN_COUNTRIES) {
                tag = code
                display = kept
                // The tag can hide a year from the first pass ("Title - 2019 (US) FHD").
                if (year == 0) {
                    val again = base(kept)
                    if (again.year != 0) {
                        display = again.base
                        year = again.year
                    }
                }
            }
        }
        val key = fold(display.trimWs()).ifEmpty { fold(raw.trimWs()) }
        return TitleName(key, display, year, tag)
    }
}
