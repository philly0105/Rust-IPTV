// Title cleaning and the merge key's fold (streaming area). A port of the desktop's
// catalog/title.rs:14-178 (title_base), services/index.rs:125-216 (title_name, key_tag,
// shown_name), epg/search.rs:615-626 (fold) and tmdb/normalize.rs:187-345 (the fold table).
//
// M3u.titleBase is an older port of the same rules and stays as it is: M3U series ids hash its
// output, so changing it would rename every M3U series and orphan saved refs.
//
// The Rust patterns use Unicode \s, which neither the JVM's nor Android's \s equals, so every
// whitespace test here goes through WS and isWs, written out member by member. The key fold uses
// a copied table instead of java.text.Normalizer: Fire OS 6 ships Unicode 8 decomposition data,
// the desktop's table holds later letters, and it leaves out on purpose the characters whose
// decomposition keeps more than one character (Hangul, voiced kana).
//
// Nothing here asks the engine or the default locale how to compare letters: the `(?i)` words are
// spelled out in both cases ([anyCase]), lowercase() is Locale.ROOT, and numbers are read from
// ASCII digits only.
//
// The index build asks these rules of every title, and asking a pattern costs a matcher whether or
// not it matches (on Android a native object that only a collection frees). So each pattern is
// asked only of a title that holds the characters a match needs (the prechecks below `base`),
// through one matcher per thread ([Matchers]). A plain title then asks no pattern at all.
// TitleRulesTest holds the answers to those of the rules without either (TitleRulesBefore).
package com.philly.tsrustiptv.core

import java.util.regex.Matcher

/** `year` 0 = none (as M3u.TitleBase). */
data class TitleBase(val base: String, val year: Int)

/** A copy's name for a service page. key: the merge key without year; display: shown name; year 0 = none; tag: dropped origin tag. */
data class TitleName(val key: String, val display: String, val year: Int, val tag: String?)

object TitleRules {
    /** Goes up whenever a change to TitleRules, TitleMerge, ServiceRows.inRail or ServiceRows.hasFacet alters any output. */
    const val VERSION: Int = 2
    const val TAG_SEPARATOR: Char = '\u0001'

    /** index.rs:132-137, 52 codes. */
    val ORIGIN_COUNTRIES: Set<String> = setOf(
        "US", "UK", "GB", "CA", "AU", "NZ", "IE", "FR", "DE", "ES", "IT", "NL", "BE", "SE", "NO", "DK",
        "FI", "IS", "PL", "PT", "BR", "MX", "AR", "CL", "CO", "JP", "KR", "CN", "HK", "TW", "IN", "TR",
        "RU", "IL", "ZA", "NG", "EG", "TH", "PH", "ID", "MY", "SG", "AT", "CH", "CZ", "HU", "RO", "GR",
        "UA", "SA", "AE", "PK",
    )

    // ---- patterns (title.rs:16-68, index.rs:127) ------------------------------------------------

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

    // `\z` where Rust has `$`: Java's `$` also matches before a final line break, Rust's does not.
    //
    // Rust's regex engine runs in time linear in the title, whatever the pattern. The JVM's and
    // Android's engines backtrack, so the Rust patterns copied as they are would retry from every
    // position inside a long run (a 10,000-character title took seconds), and would recurse once per
    // repetition of a group (a stack overflow on a long enough title). The patterns below match
    // what the Rust ones match, written for a backtracking engine:
    // - a run the next token cannot start with is possessive (`*+`, `++`), and so is a repeated
    //   group, which the JVM then runs as a loop instead of a recursion;
    // - a run that can only start at its first character says so with a lookbehind;
    // - the patterns anchored at the end are searched from near the end ([qualitySearchFrom],
    //   [dashYear]), not from every position.
    // TitleRulesTest checks them against the Rust shapes on generated titles.

    /** `|EN|`, `[EN]`, `(EN)` prefix tags. */
    private val BRACKET_PREFIX =
        Regex("^$WS*(?:\\|[^|$WS_MEMBERS]{1,8}\\||\\[[^\\]$WS_MEMBERS]{1,8}\\]|\\([A-Za-z]{2,3}\\))$WS*[-:|]?$WS*").toPattern()

    /** `EN - Title`, `EN-US - Title`, `EN | Title`, `4K-EN - Title`, and service prefixes with a plus (`D+ - Title`). */
    private val DASH_PREFIX =
        Regex("^$WS*((?:[A-Z0-9]{1,3}[A-Z]\\+?|[A-Z]\\+)(?:[-_](?:[A-Z]{2,4}\\+?|[A-Z]\\+))?)$WS*(?:$WS-|\\|)$WS+").toPattern()

    /**
     * What may follow a dash prefix without leaving a title behind: years, dashes and tags, read
     * whole by [Regex.matches]. Its first character tells each alternative apart and a tag closes
     * at its first closer, so the possessive loop gives up nothing the Rust one could use.
     */
    private val YEAR_OR_TAGS = Regex("(?:$WS|[-–]|(?:19|20)[0-9]{2}|\\[[^\\]]*+\\]|\\([^)]*+\\))*+")
    private val YEAR_NUMBER = Regex("(?:19|20)[0-9]{2}")
    private val COLON_PREFIX = Regex("^$WS*([A-Z0-9]{2,4})$WS*:$WS+").toPattern()
    private val PAREN_YEAR = Regex("[(\\[]$WS*((?:19|20)[0-9]{2})$WS*[)\\]]").toPattern()

    /**
     * The head of title.rs's DASH_YEAR, `Title - 2019`. The Rust pattern goes on with
     * `((?:\s*(?:\[[^\]]*\]|\([^)]*\)))*)\s*$`: only tags and spaces may follow the year.
     * [tagsOnlyFrom] answers that for every position in one pass, so a title holding many dash
     * years is read once rather than once per year.
     */
    private val DASH_YEAR_HEAD_PATTERN = Regex("$WS[-–]$WS*((?:19|20)[0-9]{2})").toPattern()

    /** title.rs's BRACKET_TAG. [base] runs it only up to the last `]`: past that it cannot match. */
    private val BRACKET_TAG = Regex("\\[[^\\]]*+\\]").toPattern()

    /**
     * A piece of a pattern whose letters match in any case as Rust's `(?i)` matches them, spelled
     * out letter by letter: `hd` becomes `[hH][dD]`. RegexOption.IGNORE_CASE would leave that to
     * the engine: on the JVM it also matches the dotted and the dotless i (U+0130, U+0131) to `i`,
     * which neither the desktop's simple case folding nor Android's engine does, so the JVM, where
     * the tests run, disagreed with both. Simple case folding does pair the Kelvin sign with `k`
     * and the long s with `s`, so they join those letters. [words] is lower case and holds no
     * letter inside a `[...]` class and no escaped letter.
     */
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
    ).toPattern()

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
    ).toPattern()

    /**
     * The last run without a separator of every title TRAILING_QUALITY matches, in lower case: the
     * word itself, or what follows the dot, dash or space a word may hold (`h.264`, `multi-sub`).
     * [mayEndInQuality] asks the pattern only of a title ending in one of these.
     */
    private val QUALITY_LAST_RUNS = hashSetOf(
        "4k", "uhd", "fhd", "hd", "sd", "hdr", "hdr10", "1080p", "720p", "2160p", "480p", "hevc", "x264", "x265",
        "h264", "h265", "264", "265", "multi", "multisub", "sub", "vostfr", "vost", "dual", "imax", "3d",
    )

    /** The longest of QUALITY_LAST_RUNS (`multisub`), in UTF-16 units. */
    private const val QUALITY_RUN_MAX = 8

    /** The longest word TRAILING_QUALITY knows (`multi-sub`), in UTF-16 units. */
    private const val QUALITY_WORD_MAX = 9

    /** One trailing two-letter tag in parentheses: `Harbor Lights (US)`. The spaces before it start at their first. */
    private val ORIGIN_TAG = Regex("(?<!$WS)$WS*\\(([A-Z]{2})\\)$WS*\\z").toPattern()

    /**
     * One matcher per pattern for the calling thread, pointed at a title with reset(). The rules
     * are asked of every title of a library, and a matcher made per question is garbage each
     * time. Each is made when its pattern is first asked on the thread, so a thread that reads a
     * few saved titles holds a few. A matcher is used and let go within one call of [base] or
     * [name], and neither calls the other while it reads one.
     */
    private class Matchers {
        val bracketPrefix: Matcher by lazy(LazyThreadSafetyMode.NONE) { BRACKET_PREFIX.matcher("") }
        val dashPrefix: Matcher by lazy(LazyThreadSafetyMode.NONE) { DASH_PREFIX.matcher("") }
        val colonPrefix: Matcher by lazy(LazyThreadSafetyMode.NONE) { COLON_PREFIX.matcher("") }
        val parenYear: Matcher by lazy(LazyThreadSafetyMode.NONE) { PAREN_YEAR.matcher("") }
        val dashYearHead: Matcher by lazy(LazyThreadSafetyMode.NONE) { DASH_YEAR_HEAD_PATTERN.matcher("") }
        val bracketTag: Matcher by lazy(LazyThreadSafetyMode.NONE) { BRACKET_TAG.matcher("") }
        val parenTag: Matcher by lazy(LazyThreadSafetyMode.NONE) { PAREN_TAG.matcher("") }
        val trailingQuality: Matcher by lazy(LazyThreadSafetyMode.NONE) { TRAILING_QUALITY.matcher("") }
        val originTag: Matcher by lazy(LazyThreadSafetyMode.NONE) { ORIGIN_TAG.matcher("") }
    }

    // An anonymous subclass: ThreadLocal.withInitial needs API 26.
    private val matchers = object : ThreadLocal<Matchers>() {
        override fun initialValue(): Matchers = Matchers()
    }

    /** [s] with every match of [m], already reset to it, replaced by one space; [s] itself when there is none. */
    private fun spaceOut(m: Matcher, s: String): String {
        if (!m.find()) return s
        val out = StringBuilder(s.length)
        var last = 0
        do {
            out.append(s, last, m.start()).append(' ')
            last = m.end()
        } while (m.find())
        return out.append(s, last, s.length).toString()
    }

    /** The members of WS, for trims. */
    internal fun isWs(c: Char): Boolean = when (c) {
        in '\t'..'\r', ' ', '\u0085', '\u00A0', '\u1680', in '\u2000'..'\u200A',
        '\u2028', '\u2029', '\u202F', '\u205F', '\u3000' -> true
        else -> false
    }

    private fun isSep(c: Char): Boolean = isWs(c) || c == '.' || c == '_' || c == '|' || c == '-'

    private fun String.trimWs(): String = trim(::isWs)

    private fun isEdge(c: Char): Boolean =
        isWs(c) || c == '-' || c == '–' || c == ':' || c == '|' || c == '_' || c == '.' || c == ','

    // ---- title_base (title.rs:75-178) ---------------------------------------------------------

    /**
     * The UTC year of an instant, as M3u.plausibleYear's Calendar gives it (java.time is missing on
     * Fire OS 6), by arithmetic: every title with a year asks, and a Calendar made each time was a
     * visible share of the build. Days since 1970 to a year of the Gregorian calendar, counted in
     * 400-year eras from 1 March 0000 so the leap day falls at an era's end.
     */
    internal fun utcYear(epochMs: Long): Int {
        val days = Math.floorDiv(epochMs, 86_400_000L) + 719_468
        val era = Math.floorDiv(days, 146_097L)
        val dayOfEra = days - era * 146_097
        val yearOfEra = (dayOfEra - dayOfEra / 1_460 + dayOfEra / 36_524 - dayOfEra / 146_096) / 365
        val dayOfYear = dayOfEra - (365 * yearOfEra + yearOfEra / 4 - yearOfEra / 100)
        // dayOfYear counts from 1 March: January and February belong to the next year.
        return (yearOfEra + era * 400 + if (dayOfYear >= 306) 1 else 0).toInt()
    }

    private fun plausibleYear(text: String): Int {
        val y = text.toIntOrNull() ?: return 0
        return if (y in 1900..utcYear(System.currentTimeMillis()) + 2) y else 0
    }

    /** A dash-prefix token naming a picture quality (`4K`, `4K-EN`, `4K-D+`). */
    private fun isQualityToken(token: String): Boolean = token.split('-', '_').any { it in QUALITY_PREFIX_PARTS }

    /**
     * True when what follows a dash prefix holds no title of its own: `ZORB - 2021` is the film
     * "ZORB", and with two years the first is the title (`EN - 1917 (2019)` is "1917").
     */
    private fun onlyAYearFollows(rest: String): Boolean {
        // YEAR_OR_TAGS reads the rest whole, so its first character must start one of its
        // alternatives: a title's first letter answers without asking the pattern.
        if (rest.isNotEmpty()) {
            val c = rest[0]
            if (!(isWs(c) || c == '-' || c == '–' || c == '1' || c == '2' || c == '[' || c == '(')) return false
        }
        return YEAR_OR_TAGS.matches(rest) && YEAR_NUMBER.findAll(rest).take(2).count() <= 1
    }

    /** title.rs's DASH_YEAR match: where it starts, the year's digits and the tags after them. */
    private class DashYear(val start: Int, val year: String, val tags: String)

    /**
     * The leftmost match of title.rs's DASH_YEAR in [s], or null.
     *
     * One matcher walks the title with find() and is reset once, to the title. On Android every reset of a
     * matcher (a new matcher, find(offset), region(), reset()) hands the whole title to ICU again
     * and costs time in proportion to its length, so a reset per candidate made a title with many
     * dash years quadratic there: 9 seconds for 100,000 characters on the TV emulator, while the
     * JVM, where a reset is cheap, took a few milliseconds. No JVM test sees the difference;
     * RUN/tools/art-tests.sh and TitleRulesTest.hostileTitlesStayFast on the device do.
     */
    private fun dashYear(m: Matcher, s: String): DashYear? {
        m.reset(s)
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
        val ms = matchers.get()!!

        // Prefixes may stack: "|EN| 4K - Title".
        for (attempt in 0 until 3) {
            val before = s.length
            if (mayBracketPrefix(s)) {
                val m = ms.bracketPrefix.reset(s)
                if (m.find()) {
                    val end = m.end()
                    if (end < s.length) s = s.substring(end)
                }
            }
            if (mayDashPrefix(s)) {
                val m = ms.dashPrefix.reset(s)
                if (m.find()) {
                    val end = m.end()
                    if (end < s.length && (isQualityToken(m.group(1)) || !onlyAYearFollows(s.substring(end)))) s = s.substring(end)
                }
            }
            if (mayColonPrefix(s)) {
                val m = ms.colonPrefix.reset(s)
                if (m.find()) {
                    val end = m.end()
                    if (m.group(1) in COLON_PREFIX_CODES && end < s.length) s = s.substring(end)
                }
            }
            if (s.length == before) break
        }

        if (s.indexOf('(') >= 0 || s.indexOf('[') >= 0) {
            val m = ms.parenYear.reset(s)
            if (m.find()) {
                val y = plausibleYear(m.group(1))
                if (y > 0) {
                    year = y
                    s = s.substring(0, m.start()) + " " + s.substring(m.end())
                }
            }
        }
        if (year == 0 && (s.indexOf('-') >= 0 || s.indexOf('–') >= 0)) {
            dashYear(ms.dashYearHead, s)?.let { m ->
                val y = plausibleYear(m.year)
                if (y > 0) {
                    year = y
                    // Tags after a dash year stay for the tag rules below, as after "(2019)".
                    s = s.substring(0, m.start) + " " + m.tags
                }
            }
        }

        val lastClose = s.lastIndexOf(']')
        if (lastClose >= 0 && s.indexOf('[') in 0 until lastClose) {
            val head = s.substring(0, lastClose + 1)
            s = spaceOut(ms.bracketTag.reset(head), head) + s.substring(lastClose + 1)
        }
        if (s.indexOf('(') >= 0) s = spaceOut(ms.parenTag.reset(s), s)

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
            if (!mayEndInQuality(s, end)) break
            val from = qualitySearchFrom(s, end)
            // One character before the window feeds the lookbehind, as the whole title would.
            val context = maxOf(0, from - 1)
            val trailing = ms.trailingQuality.reset(s.substring(context, end))
            if (!trailing.find(from - context)) break
            val cut = context + trailing.start()
            if (cut <= firstText) break
            end = cut
        }
        s = s.substring(0, end)

        s = collapseSpaces(s).trim(::isEdge)
        // When stripping leaves nothing ("HD"), the title was the noise: keep it whole.
        return TitleBase(s.ifEmpty { original }, year)
    }

    // ---- prechecks ------------------------------------------------------------------------------
    //
    // Each is a condition every match of its pattern meets, read from the pattern, so a title that
    // fails it is one the pattern would not have matched and skipping the pattern changes no
    // answer. None decides a match: a title that passes still goes to its pattern.

    private fun firstText(s: String): Int {
        var i = 0
        while (i < s.length && isWs(s[i])) i++
        return i
    }

    private fun isCapitalOrDigit(c: Char): Boolean = c in 'A'..'Z' || c in '0'..'9'

    /** BRACKET_PREFIX opens, after spaces, with `|`, `[` or `(`. */
    private fun mayBracketPrefix(s: String): Boolean {
        val i = firstText(s)
        if (i >= s.length) return false
        val c = s[i]
        return c == '|' || c == '[' || c == '('
    }

    /**
     * DASH_PREFIX's token starts with a capital or digit followed by a capital, a digit or a plus,
     * and a dash or a bar closes it.
     */
    private fun mayDashPrefix(s: String): Boolean {
        val i = firstText(s)
        if (i + 1 >= s.length || !isCapitalOrDigit(s[i])) return false
        val second = s[i + 1]
        if (!(isCapitalOrDigit(second) || second == '+')) return false
        return s.indexOf('-', i) >= 0 || s.indexOf('|', i) >= 0
    }

    /** COLON_PREFIX's code is two capitals or digits at least, before a colon. */
    private fun mayColonPrefix(s: String): Boolean {
        val i = firstText(s)
        if (i + 1 >= s.length || !isCapitalOrDigit(s[i]) || !isCapitalOrDigit(s[i + 1])) return false
        return s.indexOf(':', i) >= 0
    }

    /**
     * Whether s up to [end] may end in a quality word: after the trailing spaces, its last run
     * without a separator is one of QUALITY_LAST_RUNS, folded as [anyCase] folds, and a separator
     * stands before it (the run before a word, or the separator inside one).
     */
    private fun mayEndInQuality(s: String, end: Int): Boolean {
        var runEnd = end
        while (runEnd > 0 && isWs(s[runEnd - 1])) runEnd--
        var runStart = runEnd
        while (runStart > 0 && !isSep(s[runStart - 1])) {
            runStart--
            if (runEnd - runStart > QUALITY_RUN_MAX) return false
        }
        if (runStart == 0 || runStart == runEnd) return false
        val run = StringBuilder(runEnd - runStart)
        for (i in runStart until runEnd) {
            val c = s[i]
            run.append(
                when {
                    c in 'A'..'Z' -> c + 32
                    c == 'K' -> 'k'
                    c == 'ſ' -> 's'
                    else -> c
                },
            )
        }
        return run.toString() in QUALITY_LAST_RUNS
    }

    /**
     * title.rs's SPACES (`\s+` to one space) without a pattern: every run of spaces becomes one
     * plain space. Most titles hold only single plain spaces and come back as they are.
     */
    private fun collapseSpaces(s: String): String {
        var afterSpace = false
        var i = 0
        while (i < s.length) {
            val c = s[i]
            val ws = isWs(c)
            if (ws && (c != ' ' || afterSpace)) break
            afterSpace = ws
            i++
        }
        if (i == s.length) return s
        // i is the first space that is not one plain space on its own.
        val out = StringBuilder(s.length).append(s, 0, i)
        while (i < s.length) {
            val c = s[i]
            val ws = isWs(c)
            if (!ws) out.append(c) else if (!afterSpace) out.append(' ')
            afterSpace = ws
            i++
        }
        return out.toString()
    }

    /** ORIGIN_TAG ends, before trailing spaces, in a parenthesis around two characters. */
    private fun mayHaveOriginTag(s: String): Boolean {
        var end = s.length
        while (end > 0 && isWs(s[end - 1])) end--
        return end >= 4 && s[end - 1] == ')' && s[end - 4] == '('
    }

    // ---- title_name, key_tag, shown_name (index.rs:169-216) -----------------------------------

    /**
     * Port of title_name (index.rs:169-199). Providers tag nearly every title of a service group
     * with its origin (`NF - Harbor Lights (2019) (US)`) while another source's copy has none, so
     * the key and the shown name drop one such tag.
     */
    fun name(raw: String): TitleName {
        val b = base(raw)
        var display = b.base
        var year = b.year
        var tag: String? = null
        // The matcher is read out before base runs again below.
        val m = if (mayHaveOriginTag(display)) matchers.get()!!.originTag.reset(display) else null
        if (m != null && m.find()) {
            val code = m.group(1)
            val kept = display.substring(0, m.start()).trimEnd(::isWs)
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

    /** index.rs:202-206: the tag a resolved key keeps copies apart by; null for a plain key or one starting with TAG_SEPARATOR. */
    fun keyTag(fkey: String): String? {
        val i = fkey.indexOf(TAG_SEPARATOR)
        return if (i > 0) fkey.substring(i + 1) else null
    }

    /** index.rs:210-216, taking the display rather than the raw title: "Display (TAG)" when the key holds a tag. */
    fun shownName(display: String, fkey: String): String = keyTag(fkey)?.let { "$display ($it)" } ?: display

    // ---- provider fields ------------------------------------------------------------------------

    /** A provider year field ("2019", "") as 1900..2100, else 0. */
    fun providerYear(text: String?): Int {
        val t = text?.trimWs() ?: return 0
        // toIntOrNull also reads other scripts' digits (Arabic-Indic, for one) through the
        // runtime's own Unicode tables, which differ between the JVM and Fire OS. The desktop
        // reads ASCII digits only.
        if (t.any { it >= '\u0080' }) return 0
        val y = t.toIntOrNull() ?: return 0
        return if (y in 1900..2100) y else 0
    }

    /** A provider rating text as a number > 0, capped at 10 and rounded to one decimal, else null (xtream/service.rs:144-147). */
    fun rating(text: String?): Double? {
        val v = text?.trimWs()?.toDoubleOrNull() ?: return null
        // Written as !(v > 0) so NaN is turned away too.
        if (!(v > 0.0)) return null
        return Math.round(minOf(v, 10.0) * 10) / 10.0
    }

    // ---- the key fold (search.rs:615-626, normalize.rs:187-345) --------------------------------

    /** Port of epg::search::fold (search.rs:615-626): the key fold. */
    fun fold(s: String): String {
        // Most titles are ASCII: one pass and one allocation, as on the desktop.
        if (s.all { it < '\u0080' }) return s.lowercase()
        val lower = s.lowercase()
        val out = StringBuilder(lower.length)
        var i = 0
        while (i < lower.length) {
            val cp = lower.codePointAt(i)
            i += Character.charCount(cp)
            val to = foldChar(cp)
            if (to >= 0) out.appendCodePoint(to)
        }
        // The final sigma folds to sigma, so a word's last letter keys as it does inside a word.
        for (j in out.indices) if (out[j] == 'ς') out.setCharAt(j, 'σ')
        return out.toString()
    }

    /** Port of fold_char (tmdb/normalize.rs:333-345) on a lower-cased code point: the mapped code point, or -1 when dropped. Internal for tests. */
    internal fun foldChar(cp: Int): Int {
        if (cp < 0x80) return cp
        // Combining diacritical marks, what a decomposition leaves behind, are dropped.
        if (cp in 0x0300..0x036F) return -1
        var lo = 0
        var hi = FOLD.size / 2 - 1
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            val from = FOLD[mid * 2]
            when {
                from < cp -> lo = mid + 1
                from > cp -> hi = mid - 1
                else -> return FOLD[mid * 2 + 1]
            }
        }
        return cp
    }

    /** The number of (from, to) pairs in the copied table, so a test can pin the copy's size. */
    internal val foldPairs: Int get() = FOLD.size / 2

    // normalize.rs:187-331 copied code point for code point, as (from, to) pairs sorted by from.
    // The desktop generated it from Unicode 16 decomposition data. Copy it again from there rather
    // than edit an entry: title-rules-cases.json holds the same table and TitleRulesTest compares.
    private val FOLD: IntArray = intArrayOf(
        0x00C0, 0x0041, 0x00C1, 0x0041, 0x00C2, 0x0041, 0x00C3, 0x0041, 0x00C4, 0x0041, 0x00C5, 0x0041,
        0x00C7, 0x0043, 0x00C8, 0x0045, 0x00C9, 0x0045, 0x00CA, 0x0045, 0x00CB, 0x0045, 0x00CC, 0x0049,
        0x00CD, 0x0049, 0x00CE, 0x0049, 0x00CF, 0x0049, 0x00D1, 0x004E, 0x00D2, 0x004F, 0x00D3, 0x004F,
        0x00D4, 0x004F, 0x00D5, 0x004F, 0x00D6, 0x004F, 0x00D9, 0x0055, 0x00DA, 0x0055, 0x00DB, 0x0055,
        0x00DC, 0x0055, 0x00DD, 0x0059, 0x00E0, 0x0061, 0x00E1, 0x0061, 0x00E2, 0x0061, 0x00E3, 0x0061,
        0x00E4, 0x0061, 0x00E5, 0x0061, 0x00E7, 0x0063, 0x00E8, 0x0065, 0x00E9, 0x0065, 0x00EA, 0x0065,
        0x00EB, 0x0065, 0x00EC, 0x0069, 0x00ED, 0x0069, 0x00EE, 0x0069, 0x00EF, 0x0069, 0x00F1, 0x006E,
        0x00F2, 0x006F, 0x00F3, 0x006F, 0x00F4, 0x006F, 0x00F5, 0x006F, 0x00F6, 0x006F, 0x00F9, 0x0075,
        0x00FA, 0x0075, 0x00FB, 0x0075, 0x00FC, 0x0075, 0x00FD, 0x0079, 0x00FF, 0x0079, 0x0100, 0x0041,
        0x0101, 0x0061, 0x0102, 0x0041, 0x0103, 0x0061, 0x0104, 0x0041, 0x0105, 0x0061, 0x0106, 0x0043,
        0x0107, 0x0063, 0x0108, 0x0043, 0x0109, 0x0063, 0x010A, 0x0043, 0x010B, 0x0063, 0x010C, 0x0043,
        0x010D, 0x0063, 0x010E, 0x0044, 0x010F, 0x0064, 0x0112, 0x0045, 0x0113, 0x0065, 0x0114, 0x0045,
        0x0115, 0x0065, 0x0116, 0x0045, 0x0117, 0x0065, 0x0118, 0x0045, 0x0119, 0x0065, 0x011A, 0x0045,
        0x011B, 0x0065, 0x011C, 0x0047, 0x011D, 0x0067, 0x011E, 0x0047, 0x011F, 0x0067, 0x0120, 0x0047,
        0x0121, 0x0067, 0x0122, 0x0047, 0x0123, 0x0067, 0x0124, 0x0048, 0x0125, 0x0068, 0x0128, 0x0049,
        0x0129, 0x0069, 0x012A, 0x0049, 0x012B, 0x0069, 0x012C, 0x0049, 0x012D, 0x0069, 0x012E, 0x0049,
        0x012F, 0x0069, 0x0130, 0x0049, 0x0134, 0x004A, 0x0135, 0x006A, 0x0136, 0x004B, 0x0137, 0x006B,
        0x0139, 0x004C, 0x013A, 0x006C, 0x013B, 0x004C, 0x013C, 0x006C, 0x013D, 0x004C, 0x013E, 0x006C,
        0x0143, 0x004E, 0x0144, 0x006E, 0x0145, 0x004E, 0x0146, 0x006E, 0x0147, 0x004E, 0x0148, 0x006E,
        0x014C, 0x004F, 0x014D, 0x006F, 0x014E, 0x004F, 0x014F, 0x006F, 0x0150, 0x004F, 0x0151, 0x006F,
        0x0154, 0x0052, 0x0155, 0x0072, 0x0156, 0x0052, 0x0157, 0x0072, 0x0158, 0x0052, 0x0159, 0x0072,
        0x015A, 0x0053, 0x015B, 0x0073, 0x015C, 0x0053, 0x015D, 0x0073, 0x015E, 0x0053, 0x015F, 0x0073,
        0x0160, 0x0053, 0x0161, 0x0073, 0x0162, 0x0054, 0x0163, 0x0074, 0x0164, 0x0054, 0x0165, 0x0074,
        0x0168, 0x0055, 0x0169, 0x0075, 0x016A, 0x0055, 0x016B, 0x0075, 0x016C, 0x0055, 0x016D, 0x0075,
        0x016E, 0x0055, 0x016F, 0x0075, 0x0170, 0x0055, 0x0171, 0x0075, 0x0172, 0x0055, 0x0173, 0x0075,
        0x0174, 0x0057, 0x0175, 0x0077, 0x0176, 0x0059, 0x0177, 0x0079, 0x0178, 0x0059, 0x0179, 0x005A,
        0x017A, 0x007A, 0x017B, 0x005A, 0x017C, 0x007A, 0x017D, 0x005A, 0x017E, 0x007A, 0x01A0, 0x004F,
        0x01A1, 0x006F, 0x01AF, 0x0055, 0x01B0, 0x0075, 0x01CD, 0x0041, 0x01CE, 0x0061, 0x01CF, 0x0049,
        0x01D0, 0x0069, 0x01D1, 0x004F, 0x01D2, 0x006F, 0x01D3, 0x0055, 0x01D4, 0x0075, 0x01D5, 0x0055,
        0x01D6, 0x0075, 0x01D7, 0x0055, 0x01D8, 0x0075, 0x01D9, 0x0055, 0x01DA, 0x0075, 0x01DB, 0x0055,
        0x01DC, 0x0075, 0x01DE, 0x0041, 0x01DF, 0x0061, 0x01E0, 0x0041, 0x01E1, 0x0061, 0x01E2, 0x00C6,
        0x01E3, 0x00E6, 0x01E6, 0x0047, 0x01E7, 0x0067, 0x01E8, 0x004B, 0x01E9, 0x006B, 0x01EA, 0x004F,
        0x01EB, 0x006F, 0x01EC, 0x004F, 0x01ED, 0x006F, 0x01EE, 0x01B7, 0x01EF, 0x0292, 0x01F0, 0x006A,
        0x01F4, 0x0047, 0x01F5, 0x0067, 0x01F8, 0x004E, 0x01F9, 0x006E, 0x01FA, 0x0041, 0x01FB, 0x0061,
        0x01FC, 0x00C6, 0x01FD, 0x00E6, 0x01FE, 0x00D8, 0x01FF, 0x00F8, 0x0200, 0x0041, 0x0201, 0x0061,
        0x0202, 0x0041, 0x0203, 0x0061, 0x0204, 0x0045, 0x0205, 0x0065, 0x0206, 0x0045, 0x0207, 0x0065,
        0x0208, 0x0049, 0x0209, 0x0069, 0x020A, 0x0049, 0x020B, 0x0069, 0x020C, 0x004F, 0x020D, 0x006F,
        0x020E, 0x004F, 0x020F, 0x006F, 0x0210, 0x0052, 0x0211, 0x0072, 0x0212, 0x0052, 0x0213, 0x0072,
        0x0214, 0x0055, 0x0215, 0x0075, 0x0216, 0x0055, 0x0217, 0x0075, 0x0218, 0x0053, 0x0219, 0x0073,
        0x021A, 0x0054, 0x021B, 0x0074, 0x021E, 0x0048, 0x021F, 0x0068, 0x0226, 0x0041, 0x0227, 0x0061,
        0x0228, 0x0045, 0x0229, 0x0065, 0x022A, 0x004F, 0x022B, 0x006F, 0x022C, 0x004F, 0x022D, 0x006F,
        0x022E, 0x004F, 0x022F, 0x006F, 0x0230, 0x004F, 0x0231, 0x006F, 0x0232, 0x0059, 0x0233, 0x0079,
        0x0374, 0x02B9, 0x037E, 0x003B, 0x0385, 0x00A8, 0x0386, 0x0391, 0x0387, 0x00B7, 0x0388, 0x0395,
        0x0389, 0x0397, 0x038A, 0x0399, 0x038C, 0x039F, 0x038E, 0x03A5, 0x038F, 0x03A9, 0x0390, 0x03B9,
        0x03AA, 0x0399, 0x03AB, 0x03A5, 0x03AC, 0x03B1, 0x03AD, 0x03B5, 0x03AE, 0x03B7, 0x03AF, 0x03B9,
        0x03B0, 0x03C5, 0x03CA, 0x03B9, 0x03CB, 0x03C5, 0x03CC, 0x03BF, 0x03CD, 0x03C5, 0x03CE, 0x03C9,
        0x03D3, 0x03D2, 0x03D4, 0x03D2, 0x0400, 0x0415, 0x0401, 0x0415, 0x0403, 0x0413, 0x0407, 0x0406,
        0x040C, 0x041A, 0x040D, 0x0418, 0x040E, 0x0423, 0x0419, 0x0418, 0x0439, 0x0438, 0x0450, 0x0435,
        0x0451, 0x0435, 0x0453, 0x0433, 0x0457, 0x0456, 0x045C, 0x043A, 0x045D, 0x0438, 0x045E, 0x0443,
        0x0476, 0x0474, 0x0477, 0x0475, 0x04C1, 0x0416, 0x04C2, 0x0436, 0x04D0, 0x0410, 0x04D1, 0x0430,
        0x04D2, 0x0410, 0x04D3, 0x0430, 0x04D6, 0x0415, 0x04D7, 0x0435, 0x04DA, 0x04D8, 0x04DB, 0x04D9,
        0x04DC, 0x0416, 0x04DD, 0x0436, 0x04DE, 0x0417, 0x04DF, 0x0437, 0x04E2, 0x0418, 0x04E3, 0x0438,
        0x04E4, 0x0418, 0x04E5, 0x0438, 0x04E6, 0x041E, 0x04E7, 0x043E, 0x04EA, 0x04E8, 0x04EB, 0x04E9,
        0x04EC, 0x042D, 0x04ED, 0x044D, 0x04EE, 0x0423, 0x04EF, 0x0443, 0x04F0, 0x0423, 0x04F1, 0x0443,
        0x04F2, 0x0423, 0x04F3, 0x0443, 0x04F4, 0x0427, 0x04F5, 0x0447, 0x04F8, 0x042B, 0x04F9, 0x044B,
        0x1E00, 0x0041, 0x1E01, 0x0061, 0x1E02, 0x0042, 0x1E03, 0x0062, 0x1E04, 0x0042, 0x1E05, 0x0062,
        0x1E06, 0x0042, 0x1E07, 0x0062, 0x1E08, 0x0043, 0x1E09, 0x0063, 0x1E0A, 0x0044, 0x1E0B, 0x0064,
        0x1E0C, 0x0044, 0x1E0D, 0x0064, 0x1E0E, 0x0044, 0x1E0F, 0x0064, 0x1E10, 0x0044, 0x1E11, 0x0064,
        0x1E12, 0x0044, 0x1E13, 0x0064, 0x1E14, 0x0045, 0x1E15, 0x0065, 0x1E16, 0x0045, 0x1E17, 0x0065,
        0x1E18, 0x0045, 0x1E19, 0x0065, 0x1E1A, 0x0045, 0x1E1B, 0x0065, 0x1E1C, 0x0045, 0x1E1D, 0x0065,
        0x1E1E, 0x0046, 0x1E1F, 0x0066, 0x1E20, 0x0047, 0x1E21, 0x0067, 0x1E22, 0x0048, 0x1E23, 0x0068,
        0x1E24, 0x0048, 0x1E25, 0x0068, 0x1E26, 0x0048, 0x1E27, 0x0068, 0x1E28, 0x0048, 0x1E29, 0x0068,
        0x1E2A, 0x0048, 0x1E2B, 0x0068, 0x1E2C, 0x0049, 0x1E2D, 0x0069, 0x1E2E, 0x0049, 0x1E2F, 0x0069,
        0x1E30, 0x004B, 0x1E31, 0x006B, 0x1E32, 0x004B, 0x1E33, 0x006B, 0x1E34, 0x004B, 0x1E35, 0x006B,
        0x1E36, 0x004C, 0x1E37, 0x006C, 0x1E38, 0x004C, 0x1E39, 0x006C, 0x1E3A, 0x004C, 0x1E3B, 0x006C,
        0x1E3C, 0x004C, 0x1E3D, 0x006C, 0x1E3E, 0x004D, 0x1E3F, 0x006D, 0x1E40, 0x004D, 0x1E41, 0x006D,
        0x1E42, 0x004D, 0x1E43, 0x006D, 0x1E44, 0x004E, 0x1E45, 0x006E, 0x1E46, 0x004E, 0x1E47, 0x006E,
        0x1E48, 0x004E, 0x1E49, 0x006E, 0x1E4A, 0x004E, 0x1E4B, 0x006E, 0x1E4C, 0x004F, 0x1E4D, 0x006F,
        0x1E4E, 0x004F, 0x1E4F, 0x006F, 0x1E50, 0x004F, 0x1E51, 0x006F, 0x1E52, 0x004F, 0x1E53, 0x006F,
        0x1E54, 0x0050, 0x1E55, 0x0070, 0x1E56, 0x0050, 0x1E57, 0x0070, 0x1E58, 0x0052, 0x1E59, 0x0072,
        0x1E5A, 0x0052, 0x1E5B, 0x0072, 0x1E5C, 0x0052, 0x1E5D, 0x0072, 0x1E5E, 0x0052, 0x1E5F, 0x0072,
        0x1E60, 0x0053, 0x1E61, 0x0073, 0x1E62, 0x0053, 0x1E63, 0x0073, 0x1E64, 0x0053, 0x1E65, 0x0073,
        0x1E66, 0x0053, 0x1E67, 0x0073, 0x1E68, 0x0053, 0x1E69, 0x0073, 0x1E6A, 0x0054, 0x1E6B, 0x0074,
        0x1E6C, 0x0054, 0x1E6D, 0x0074, 0x1E6E, 0x0054, 0x1E6F, 0x0074, 0x1E70, 0x0054, 0x1E71, 0x0074,
        0x1E72, 0x0055, 0x1E73, 0x0075, 0x1E74, 0x0055, 0x1E75, 0x0075, 0x1E76, 0x0055, 0x1E77, 0x0075,
        0x1E78, 0x0055, 0x1E79, 0x0075, 0x1E7A, 0x0055, 0x1E7B, 0x0075, 0x1E7C, 0x0056, 0x1E7D, 0x0076,
        0x1E7E, 0x0056, 0x1E7F, 0x0076, 0x1E80, 0x0057, 0x1E81, 0x0077, 0x1E82, 0x0057, 0x1E83, 0x0077,
        0x1E84, 0x0057, 0x1E85, 0x0077, 0x1E86, 0x0057, 0x1E87, 0x0077, 0x1E88, 0x0057, 0x1E89, 0x0077,
        0x1E8A, 0x0058, 0x1E8B, 0x0078, 0x1E8C, 0x0058, 0x1E8D, 0x0078, 0x1E8E, 0x0059, 0x1E8F, 0x0079,
        0x1E90, 0x005A, 0x1E91, 0x007A, 0x1E92, 0x005A, 0x1E93, 0x007A, 0x1E94, 0x005A, 0x1E95, 0x007A,
        0x1E96, 0x0068, 0x1E97, 0x0074, 0x1E98, 0x0077, 0x1E99, 0x0079, 0x1E9B, 0x017F, 0x1EA0, 0x0041,
        0x1EA1, 0x0061, 0x1EA2, 0x0041, 0x1EA3, 0x0061, 0x1EA4, 0x0041, 0x1EA5, 0x0061, 0x1EA6, 0x0041,
        0x1EA7, 0x0061, 0x1EA8, 0x0041, 0x1EA9, 0x0061, 0x1EAA, 0x0041, 0x1EAB, 0x0061, 0x1EAC, 0x0041,
        0x1EAD, 0x0061, 0x1EAE, 0x0041, 0x1EAF, 0x0061, 0x1EB0, 0x0041, 0x1EB1, 0x0061, 0x1EB2, 0x0041,
        0x1EB3, 0x0061, 0x1EB4, 0x0041, 0x1EB5, 0x0061, 0x1EB6, 0x0041, 0x1EB7, 0x0061, 0x1EB8, 0x0045,
        0x1EB9, 0x0065, 0x1EBA, 0x0045, 0x1EBB, 0x0065, 0x1EBC, 0x0045, 0x1EBD, 0x0065, 0x1EBE, 0x0045,
        0x1EBF, 0x0065, 0x1EC0, 0x0045, 0x1EC1, 0x0065, 0x1EC2, 0x0045, 0x1EC3, 0x0065, 0x1EC4, 0x0045,
        0x1EC5, 0x0065, 0x1EC6, 0x0045, 0x1EC7, 0x0065, 0x1EC8, 0x0049, 0x1EC9, 0x0069, 0x1ECA, 0x0049,
        0x1ECB, 0x0069, 0x1ECC, 0x004F, 0x1ECD, 0x006F, 0x1ECE, 0x004F, 0x1ECF, 0x006F, 0x1ED0, 0x004F,
        0x1ED1, 0x006F, 0x1ED2, 0x004F, 0x1ED3, 0x006F, 0x1ED4, 0x004F, 0x1ED5, 0x006F, 0x1ED6, 0x004F,
        0x1ED7, 0x006F, 0x1ED8, 0x004F, 0x1ED9, 0x006F, 0x1EDA, 0x004F, 0x1EDB, 0x006F, 0x1EDC, 0x004F,
        0x1EDD, 0x006F, 0x1EDE, 0x004F, 0x1EDF, 0x006F, 0x1EE0, 0x004F, 0x1EE1, 0x006F, 0x1EE2, 0x004F,
        0x1EE3, 0x006F, 0x1EE4, 0x0055, 0x1EE5, 0x0075, 0x1EE6, 0x0055, 0x1EE7, 0x0075, 0x1EE8, 0x0055,
        0x1EE9, 0x0075, 0x1EEA, 0x0055, 0x1EEB, 0x0075, 0x1EEC, 0x0055, 0x1EED, 0x0075, 0x1EEE, 0x0055,
        0x1EEF, 0x0075, 0x1EF0, 0x0055, 0x1EF1, 0x0075, 0x1EF2, 0x0059, 0x1EF3, 0x0079, 0x1EF4, 0x0059,
        0x1EF5, 0x0079, 0x1EF6, 0x0059, 0x1EF7, 0x0079, 0x1EF8, 0x0059, 0x1EF9, 0x0079, 0x1F00, 0x03B1,
        0x1F01, 0x03B1, 0x1F02, 0x03B1, 0x1F03, 0x03B1, 0x1F04, 0x03B1, 0x1F05, 0x03B1, 0x1F06, 0x03B1,
        0x1F07, 0x03B1, 0x1F08, 0x0391, 0x1F09, 0x0391, 0x1F0A, 0x0391, 0x1F0B, 0x0391, 0x1F0C, 0x0391,
        0x1F0D, 0x0391, 0x1F0E, 0x0391, 0x1F0F, 0x0391, 0x1F10, 0x03B5, 0x1F11, 0x03B5, 0x1F12, 0x03B5,
        0x1F13, 0x03B5, 0x1F14, 0x03B5, 0x1F15, 0x03B5, 0x1F18, 0x0395, 0x1F19, 0x0395, 0x1F1A, 0x0395,
        0x1F1B, 0x0395, 0x1F1C, 0x0395, 0x1F1D, 0x0395, 0x1F20, 0x03B7, 0x1F21, 0x03B7, 0x1F22, 0x03B7,
        0x1F23, 0x03B7, 0x1F24, 0x03B7, 0x1F25, 0x03B7, 0x1F26, 0x03B7, 0x1F27, 0x03B7, 0x1F28, 0x0397,
        0x1F29, 0x0397, 0x1F2A, 0x0397, 0x1F2B, 0x0397, 0x1F2C, 0x0397, 0x1F2D, 0x0397, 0x1F2E, 0x0397,
        0x1F2F, 0x0397, 0x1F30, 0x03B9, 0x1F31, 0x03B9, 0x1F32, 0x03B9, 0x1F33, 0x03B9, 0x1F34, 0x03B9,
        0x1F35, 0x03B9, 0x1F36, 0x03B9, 0x1F37, 0x03B9, 0x1F38, 0x0399, 0x1F39, 0x0399, 0x1F3A, 0x0399,
        0x1F3B, 0x0399, 0x1F3C, 0x0399, 0x1F3D, 0x0399, 0x1F3E, 0x0399, 0x1F3F, 0x0399, 0x1F40, 0x03BF,
        0x1F41, 0x03BF, 0x1F42, 0x03BF, 0x1F43, 0x03BF, 0x1F44, 0x03BF, 0x1F45, 0x03BF, 0x1F48, 0x039F,
        0x1F49, 0x039F, 0x1F4A, 0x039F, 0x1F4B, 0x039F, 0x1F4C, 0x039F, 0x1F4D, 0x039F, 0x1F50, 0x03C5,
        0x1F51, 0x03C5, 0x1F52, 0x03C5, 0x1F53, 0x03C5, 0x1F54, 0x03C5, 0x1F55, 0x03C5, 0x1F56, 0x03C5,
        0x1F57, 0x03C5, 0x1F59, 0x03A5, 0x1F5B, 0x03A5, 0x1F5D, 0x03A5, 0x1F5F, 0x03A5, 0x1F60, 0x03C9,
        0x1F61, 0x03C9, 0x1F62, 0x03C9, 0x1F63, 0x03C9, 0x1F64, 0x03C9, 0x1F65, 0x03C9, 0x1F66, 0x03C9,
        0x1F67, 0x03C9, 0x1F68, 0x03A9, 0x1F69, 0x03A9, 0x1F6A, 0x03A9, 0x1F6B, 0x03A9, 0x1F6C, 0x03A9,
        0x1F6D, 0x03A9, 0x1F6E, 0x03A9, 0x1F6F, 0x03A9, 0x1F70, 0x03B1, 0x1F71, 0x03B1, 0x1F72, 0x03B5,
        0x1F73, 0x03B5, 0x1F74, 0x03B7, 0x1F75, 0x03B7, 0x1F76, 0x03B9, 0x1F77, 0x03B9, 0x1F78, 0x03BF,
        0x1F79, 0x03BF, 0x1F7A, 0x03C5, 0x1F7B, 0x03C5, 0x1F7C, 0x03C9, 0x1F7D, 0x03C9, 0x1F80, 0x03B1,
        0x1F81, 0x03B1, 0x1F82, 0x03B1, 0x1F83, 0x03B1, 0x1F84, 0x03B1, 0x1F85, 0x03B1, 0x1F86, 0x03B1,
        0x1F87, 0x03B1, 0x1F88, 0x0391, 0x1F89, 0x0391, 0x1F8A, 0x0391, 0x1F8B, 0x0391, 0x1F8C, 0x0391,
        0x1F8D, 0x0391, 0x1F8E, 0x0391, 0x1F8F, 0x0391, 0x1F90, 0x03B7, 0x1F91, 0x03B7, 0x1F92, 0x03B7,
        0x1F93, 0x03B7, 0x1F94, 0x03B7, 0x1F95, 0x03B7, 0x1F96, 0x03B7, 0x1F97, 0x03B7, 0x1F98, 0x0397,
        0x1F99, 0x0397, 0x1F9A, 0x0397, 0x1F9B, 0x0397, 0x1F9C, 0x0397, 0x1F9D, 0x0397, 0x1F9E, 0x0397,
        0x1F9F, 0x0397, 0x1FA0, 0x03C9, 0x1FA1, 0x03C9, 0x1FA2, 0x03C9, 0x1FA3, 0x03C9, 0x1FA4, 0x03C9,
        0x1FA5, 0x03C9, 0x1FA6, 0x03C9, 0x1FA7, 0x03C9, 0x1FA8, 0x03A9, 0x1FA9, 0x03A9, 0x1FAA, 0x03A9,
        0x1FAB, 0x03A9, 0x1FAC, 0x03A9, 0x1FAD, 0x03A9, 0x1FAE, 0x03A9, 0x1FAF, 0x03A9, 0x1FB0, 0x03B1,
        0x1FB1, 0x03B1, 0x1FB2, 0x03B1, 0x1FB3, 0x03B1, 0x1FB4, 0x03B1, 0x1FB6, 0x03B1, 0x1FB7, 0x03B1,
        0x1FB8, 0x0391, 0x1FB9, 0x0391, 0x1FBA, 0x0391, 0x1FBB, 0x0391, 0x1FBC, 0x0391, 0x1FBE, 0x03B9,
        0x1FC1, 0x00A8, 0x1FC2, 0x03B7, 0x1FC3, 0x03B7, 0x1FC4, 0x03B7, 0x1FC6, 0x03B7, 0x1FC7, 0x03B7,
        0x1FC8, 0x0395, 0x1FC9, 0x0395, 0x1FCA, 0x0397, 0x1FCB, 0x0397, 0x1FCC, 0x0397, 0x1FCD, 0x1FBF,
        0x1FCE, 0x1FBF, 0x1FCF, 0x1FBF, 0x1FD0, 0x03B9, 0x1FD1, 0x03B9, 0x1FD2, 0x03B9, 0x1FD3, 0x03B9,
        0x1FD6, 0x03B9, 0x1FD7, 0x03B9, 0x1FD8, 0x0399, 0x1FD9, 0x0399, 0x1FDA, 0x0399, 0x1FDB, 0x0399,
        0x1FDD, 0x1FFE, 0x1FDE, 0x1FFE, 0x1FDF, 0x1FFE, 0x1FE0, 0x03C5, 0x1FE1, 0x03C5, 0x1FE2, 0x03C5,
        0x1FE3, 0x03C5, 0x1FE4, 0x03C1, 0x1FE5, 0x03C1, 0x1FE6, 0x03C5, 0x1FE7, 0x03C5, 0x1FE8, 0x03A5,
        0x1FE9, 0x03A5, 0x1FEA, 0x03A5, 0x1FEB, 0x03A5, 0x1FEC, 0x03A1, 0x1FED, 0x00A8, 0x1FEE, 0x00A8,
        0x1FEF, 0x0060, 0x1FF2, 0x03C9, 0x1FF3, 0x03C9, 0x1FF4, 0x03C9, 0x1FF6, 0x03C9, 0x1FF7, 0x03C9,
        0x1FF8, 0x039F, 0x1FF9, 0x039F, 0x1FFA, 0x03A9, 0x1FFB, 0x03A9, 0x1FFC, 0x03A9, 0x1FFD, 0x00B4,
        0x2000, 0x2002, 0x2001, 0x2003, 0x2126, 0x03A9, 0x212A, 0x004B, 0x212B, 0x0041, 0x219A, 0x2190,
        0x219B, 0x2192, 0x21AE, 0x2194, 0x21CD, 0x21D0, 0x21CE, 0x21D4, 0x21CF, 0x21D2, 0x2204, 0x2203,
        0x2209, 0x2208, 0x220C, 0x220B, 0x2224, 0x2223, 0x2226, 0x2225, 0x2241, 0x223C, 0x2244, 0x2243,
        0x2247, 0x2245, 0x2249, 0x2248, 0x2260, 0x003D, 0x2262, 0x2261, 0x226D, 0x224D, 0x226E, 0x003C,
        0x226F, 0x003E, 0x2270, 0x2264, 0x2271, 0x2265, 0x2274, 0x2272, 0x2275, 0x2273, 0x2278, 0x2276,
        0x2279, 0x2277, 0x2280, 0x227A, 0x2281, 0x227B, 0x2284, 0x2282, 0x2285, 0x2283, 0x2288, 0x2286,
        0x2289, 0x2287, 0x22AC, 0x22A2, 0x22AD, 0x22A8, 0x22AE, 0x22A9, 0x22AF, 0x22AB, 0x22E0, 0x227C,
        0x22E1, 0x227D, 0x22E2, 0x2291, 0x22E3, 0x2292, 0x22EA, 0x22B2, 0x22EB, 0x22B3, 0x22EC, 0x22B4,
        0x22ED, 0x22B5, 0x2329, 0x3008, 0x232A, 0x3009, 0x2ADC, 0x2ADD, 0x105C9, 0x105D2, 0x105E4, 0x105DA,
    )
}
