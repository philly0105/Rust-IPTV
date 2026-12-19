// The language a category or title names, and the English-only rule inside a streaming service
// (streaming area). A port of the desktop's catalog/language.rs (the reading half, :58-365) and
// of group_language, local_language and in_english_scope (catalogue.rs:315-427), pinned by the
// exported cases in roku/tests/fixtures/services/.
//
// The desktop's keyword regexes are spelled out as word tables. Their `(?i)` matching becomes a
// per-code-point simple upper case that keeps the regex's case orbits (ſ reads as S, the Kelvin
// sign as K, dotless ı as itself), and `\b` becomes the Unicode word test Rust's regex uses.
// Nothing reads the device locale.
//
// A language is a string here: a BCP 47 tag ("fr", "pt-BR") or a group id ("multisub", "exYu"),
// spelled as the desktop sends them.
package com.philly.tsrustiptv.core

object ServiceLanguage {
    const val TITLE_KEEP = 0
    const val TITLE_HIDE = 1
    const val TITLE_UNDECIDED = 2
    const val TITLE_UNDECIDED_FOREIGN = 3
    const val CATEGORY_KEEP = 0
    const val CATEGORY_HIDE = 1
    const val CATEGORY_UNDECIDED = 2

    /** Port of `group_language` (catalogue.rs:315-328): catalog reading first, then the local tables. */
    fun groupLanguage(name: String): String? = catalogLanguage(name) ?: localLanguage(name)

    /** Port of `in_english_scope` (catalogue.rs:422-427): true for null, "en", "en-*", "multisub", "african". */
    fun inEnglishScope(lang: String?): Boolean =
        lang == null || lang == "en" || lang.startsWith("en-") || lang == "multisub" || lang == "african"

    /** Port of `is_non_english` (language.rs:360-365): the per-copy English-only verdict. */
    fun isNonEnglish(title: String, category: String?): Boolean =
        combine(titleVerdict(title), if (category == null) CATEGORY_UNDECIDED else categoryVerdict(category))

    /** language.rs:328-335; returns a TITLE_* constant. */
    fun titleVerdict(title: String): Int {
        val lang = titleLanguage(title, null)
        return when {
            lang != null -> if (hides(lang)) TITLE_HIDE else TITLE_KEEP
            hasForeignScript(title) -> TITLE_UNDECIDED_FOREIGN
            else -> TITLE_UNDECIDED
        }
    }

    /** language.rs:338-345; returns a CATEGORY_* constant. */
    fun categoryVerdict(name: String): Int {
        val lang = catalogLanguage(name)
        return when {
            lang != null -> if (hides(lang)) CATEGORY_HIDE else CATEGORY_KEEP
            hasForeignScript(name) -> CATEGORY_HIDE
            else -> CATEGORY_UNDECIDED
        }
    }

    /**
     * language.rs:349-356. The title's tag wins; without one the category decides, and with
     * neither saying, foreign-script letters in either hide.
     */
    fun combine(title: Int, category: Int): Boolean = when (title) {
        TITLE_KEEP -> false
        TITLE_HIDE -> true
        TITLE_UNDECIDED -> category == CATEGORY_HIDE
        else -> category != CATEGORY_KEEP
    }

    /** `from_category` (language.rs:261-283) as a string; internal for tests. */
    internal fun catalogLanguage(name: String): String? {
        bracketCode(name)?.let { code -> resolve(code, name)?.let { return it } }
        val tag = leadingTag(withoutBidi(name))
        if (tag != null && !notLanguage(tag)) resolve(tag, name)?.let { return it }
        keywordCode(name)?.let { return resolve(it, name) }
        for (ch in name) if (ch.code in 0x0600..0x06FF) return resolve("AR", name)
        return null
    }

    /**
     * `local_language` (catalogue.rs:392-415): a region code that starts the name before a
     * separator (`QC - `, `GE| `) or sits in brackets anywhere (`[GE]`, `|SW|`, `(QC)`), else a
     * language word anywhere. Internal for tests.
     */
    internal fun localLanguage(name: String): String? {
        val upper = ServiceDetect.asciiUpper(rustTrim(name))
        for ((code, tag) in LOCAL_REGION_CODES) {
            val prefix = upper.startsWith(code) && upper.length > code.length && upper[code.length] in " -|:"
            val bracketed = upper.contains("[$code]") || upper.contains("|$code|") || upper.contains("($code)")
            if (prefix || bracketed) return tag
        }
        for (t in ServiceDetect.tokens(ServiceDetect.fold(name))) LOCAL_LANGUAGE_WORDS[t.word]?.let { return it }
        return null
    }

    /** True for a language English-only hides: everything but English, multi-subtitle and African. */
    private fun hides(lang: String): Boolean = !inEnglishScope(lang)

    // -----------------------------------------------------------------------------------------
    // Codes and tags.
    // -----------------------------------------------------------------------------------------

    /** Provider codes (language.rs:58-114). Not ISO 639-1: panels use country codes and three-letter forms. */
    private fun code(upper: String): String? = when (upper) {
        "EN", "ENG", "UK", "US", "USA", "AU", "NZ", "IE" -> "en"
        "FR", "FRA" -> "fr"
        "DE", "GER", "AT" -> "de"
        "ES", "SP", "ESP" -> "es"
        "LA", "LAT", "LATINO", "LATAM", "MX" -> "es-419"
        "IT", "ITA" -> "it"
        "NL", "NED" -> "nl"
        "PL", "POL" -> "pl"
        "RU", "RUS" -> "ru"
        "PT", "POR" -> "pt"
        "BR", "BRA" -> "pt-BR"
        "AR", "ARA", "ARAB" -> "ar"
        "HU" -> "hu"
        "RO" -> "ro"
        "TR", "TUR" -> "tr"
        "FI", "FIN" -> "fi"
        "NO", "NOR" -> "no"
        "SE", "SV", "SWE" -> "sv"
        "IS" -> "is"
        "GR", "EL", "GRE" -> "el"
        "DK", "DA", "DEN" -> "da"
        "AL", "ALB" -> "sq"
        "BG" -> "bg"
        "IR", "FA" -> "fa"
        "SOM", "SO" -> "so"
        "PK", "UR" -> "ur"
        "PB", "PA" -> "pa"
        "TG", "TE" -> "te"
        "TM", "TA" -> "ta"
        "KD", "KN" -> "kn"
        "MR" -> "mr"
        "ML" -> "ml"
        "HI" -> "hi"
        "EX", "EXYU", "YU" -> "exYu"
        "HR" -> "hr"
        "RS", "SR" -> "sr"
        "BA" -> "bs"
        "CZ", "CS" -> "cs"
        "SK" -> "sk"
        "UA" -> "uk"
        "KU" -> "ku"
        "KR", "KO" -> "ko"
        "JP", "JA" -> "ja"
        "CN", "ZH" -> "zh"
        "HE", "IL" -> "he"
        "VN" -> "vi"
        "TH" -> "th"
        "MULTISUB", "MULTI", "MU" -> "multisub"
        "SC", "SCAND" -> "scandinavian"
        "AF" -> "african"
        "IN", "IND" -> "indian"
        "STH" -> "southIndian"
        else -> null
    }

    /** language.rs:234-242. "MA" is Malayalam in Indian categories and Moroccan elsewhere. */
    private fun resolve(codeText: String, category: String?): String? {
        val upper = ServiceDetect.asciiUpper(codeText)
        if (upper == "MA") {
            val india = category != null && ServiceDetect.asciiUpper(category).contains("INDIA")
            return if (india) "ml" else "ar-MA"
        }
        return code(upper)
    }

    /** Prefixes that name a service, a quality or a list rather than a language (language.rs:117-120). */
    private val NOT_LANGUAGE = hashSetOf(
        "NF", "D+", "4K", "UHD", "FHD", "HD", "SD", "3D", "TOP", "SPT", "FBI", "EM", "VIP", "NEW",
        "KIDS", "VOD", "SRS",
    )

    private fun notLanguage(token: String): Boolean = ServiceDetect.asciiUpper(token) in NOT_LANGUAGE

    /** The language a title's own leading tag names, counted only in capitals ("IT - Film", not "It: Two"). */
    private fun titleLanguage(title: String, category: String?): String? {
        val tag = leadingTag(withoutBidi(title)) ?: return null
        if (notLanguage(tag) || tag.any { it in 'a'..'z' }) return null
        return resolve(tag, category)
    }

    /**
     * The code of a leading tag (language.rs:208-232): "EN - ", "|FR| ", "[DE] ", "ES: ", "(IT) ".
     * A bare word needs a separator after it; a bracketed one does not.
     */
    private fun leadingTag(text: String): String? {
        var s = rustTrimStart(text)
        if (s.isNotEmpty() && (s[0] == '[' || s[0] == '|' || s[0] == '(')) s = rustTrimStart(s.substring(1))
        val len = if (s.startsWith("D+")) {
            2
        } else {
            var n = 0
            while (n < s.length && isAsciiAlnum(s[n])) n++
            n
        }
        val token = s.substring(0, len)
        val valid = token == "D+" || token.equals("4K", ignoreCase = true) || token.equals("3D", ignoreCase = true) ||
            (len in 2..8 && token.all { it in 'A'..'Z' || it in 'a'..'z' })
        if (!valid) return null
        var rest = rustTrimStart(s.substring(len))
        val closed = rest.isNotEmpty() && rest[0] in "]|)"
        if (closed) rest = rustTrimStart(rest.substring(1))
        val separated = rest.isNotEmpty() && rest[0] in "-:|–—"
        return if (closed || separated) token else null
    }

    /** The code inside the leftmost `[` + 2 to 8 ASCII letters + `]` (language.rs:175-176). */
    private fun bracketCode(name: String): String? {
        var i = name.indexOf('[')
        while (i >= 0) {
            var j = i + 1
            while (j < name.length && j - i - 1 < 9 && (name[j] in 'A'..'Z' || name[j] in 'a'..'z')) j++
            val letters = j - i - 1
            if (letters in 2..8 && j < name.length && name[j] == ']') return name.substring(i + 1, j)
            i = name.indexOf('[', i + 1)
        }
        return null
    }

    private fun isAsciiAlnum(c: Char): Boolean = c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9'

    private fun isBidiMark(c: Char): Boolean =
        c == '\u200E' || c == '\u200F' || c in '\u202A'..'\u202E' || c in '\u2066'..'\u2069'

    private fun withoutBidi(text: String): String {
        if (text.none(::isBidiMark)) return text
        return text.filterNot(::isBidiMark)
    }

    /** Letters of scripts English never uses (language.rs:188-204). All the ranges are in the BMP. */
    private fun hasForeignScript(text: String): Boolean {
        for (ch in text) {
            val c = ch.code
            if (c < 0x370) continue
            if (c in 0x0370..0x03FF || c in 0x0400..0x052F || c in 0x0590..0x05FF || c in 0x0600..0x06FF ||
                c in 0x0750..0x077F || c in 0x0900..0x0DFF || c in 0x0E00..0x0E7F || c in 0x10A0..0x10FF ||
                c in 0x1100..0x11FF || c in 0x3040..0x30FF || c in 0x3400..0x4DBF || c in 0x4E00..0x9FFF ||
                c in 0xAC00..0xD7AF
            ) return true
        }
        return false
    }

    /**
     * Unicode White_Space, which Rust's `str::trim` uses. Kotlin's isWhitespace differs: it takes
     * U+001C to U+001F and leaves out U+0085.
     */
    private fun isRustSpace(c: Char): Boolean = when (c) {
        '\t', '\n', '\u000B', '\u000C', '\r', ' ', '\u0085', '\u00A0', '\u1680', '\u2028', '\u2029',
        '\u202F', '\u205F', '\u3000' -> true
        else -> c in '\u2000'..'\u200A'
    }

    private fun rustTrimStart(s: String): String {
        var i = 0
        while (i < s.length && isRustSpace(s[i])) i++
        return if (i == 0) s else s.substring(i)
    }

    private fun rustTrim(s: String): String {
        var end = s.length
        while (end > 0 && isRustSpace(s[end - 1])) end--
        var start = 0
        while (start < end && isRustSpace(s[start])) start++
        return s.substring(start, end)
    }

    // -----------------------------------------------------------------------------------------
    // Category keywords (language.rs:123-172), the desktop's regexes as word tables.
    // -----------------------------------------------------------------------------------------

    /** One alternative of a keyword pattern: `\bWORD\b` is whole, `\bWORD` only needs a word start. */
    private class Keyword(val word: IntArray, val whole: Boolean)

    private class KeywordRow(val code: String, val words: List<Keyword>)

    private fun row(code: String, vararg words: String): KeywordRow = KeywordRow(
        code,
        words.map { w ->
            val whole = !w.endsWith('*')
            Keyword(w.removeSuffix("*").codePoints().toArray(), whole)
        },
    )

    /**
     * First row that hits wins. A trailing `*` marks a pattern with no closing `\b` (`\bTURK`
     * also hits TURKISH). Character classes and optionals are written out: FRAN[CÇ]AIS,
     * ESPA[NÑ]OL, ESPA[NÑ]A, MULTI-?SUBS?, EX-?YU.
     */
    private val CATEGORY_WORDS = listOf(
        row("EN", "ENGLISH"),
        row("FR", "FRENCH", "FRANCAIS", "FRANÇAIS", "FRANCE", "QUEBEC"),
        row("DE", "GERMAN", "DEUTSCH*", "GERMANY"),
        row("ES", "SPANISH", "ESPANOL", "ESPAÑOL", "SPAIN", "ESPANA", "ESPAÑA"),
        row("LAT", "LATINO", "LATAM", "LATIN", "MEXICO"),
        row("IT", "ITALIAN", "ITALIANO", "ITALY", "ITALIA"),
        row("PT", "PORTUGU*", "PORTUGAL"),
        row("BR", "BRAZIL", "BRASIL"),
        row("TR", "TURK*"),
        row("PK", "PAKISTAN*"),
        row("PB", "PUNJABI"),
        row("SOM", "SOMALI*"),
        row("IN", "INDIA", "HINDI", "BOLLYWOOD"),
        row("MULTISUB", "MULTISUB", "MULTISUBS", "MULTI-SUB", "MULTI-SUBS"),
        row("SC", "NORDIC", "SCANDINAVIA*"),
        row("PL", "POLAND", "POLSKA", "POLISH"),
        row("NL", "NETHERLANDS", "HOLLAND", "NEDERLAND", "DUTCH"),
        row("SE", "SWEDEN", "SVERIGE", "SWEDISH"),
        row("NO", "NORWAY", "NORGE", "NORWEGIAN"),
        row("DK", "DENMARK", "DANMARK", "DANISH"),
        row("FI", "FINLAND", "SUOMI", "FINNISH"),
        row("GR", "GREECE", "GREEK"),
        row("RO", "ROMANIA*"),
        row("BG", "BULGARIA*"),
        row("HU", "HUNGARY", "HUNGARIAN", "MAGYAR"),
        row("CZ", "CZECH"),
        row("SK", "SLOVAK*"),
        row("RU", "RUSSIA*"),
        row("UA", "UKRAIN*"),
        row("AL", "ALBANIA*"),
        row("HE", "ISRAEL", "HEBREW"),
        row("IR", "IRAN", "PERSIAN", "FARSI"),
        row("KU", "KURD*"),
        row("KR", "KOREA*"),
        row("JP", "JAPAN*"),
        row("CN", "CHINA", "CHINESE"),
        row("AR", "ARABIC"),
        row("EXYU", "EXYU", "EX-YU", "BALKAN*"),
        row("VN", "VIETNAM*"),
        row("TH", "THAI", "THAILAND"),
    )

    /** The code of the first keyword row any of whose words [name] holds, or null. */
    private fun keywordCode(name: String): String? {
        val cps = name.codePoints().toArray()
        val up = IntArray(cps.size) { caseKey(cps[it]) }
        val word = BooleanArray(cps.size) { isRegexWord(cps[it]) }
        for (r in CATEGORY_WORDS) {
            for (k in r.words) if (hits(up, word, k)) return r.code
        }
        return null
    }

    private fun hits(up: IntArray, word: BooleanArray, k: Keyword): Boolean {
        val w = k.word
        val last = up.size - w.size
        var i = 0
        outer@ while (i <= last) {
            // Every keyword starts and ends with a letter, so `\b` there means the side outside
            // the keyword is not a word character.
            if (i > 0 && word[i - 1]) { i++; continue }
            for (j in w.indices) if (up[i + j] != w[j]) { i++; continue@outer }
            if (!k.whole || i + w.size == up.size || !word[i + w.size]) return true
            i++
        }
        return false
    }

    /**
     * The code point a `(?i)` regex compares: its simple upper case, except where that would
     * leave the regex's case orbit. Dotless ı does not match I in Rust, and the Kelvin sign does
     * match K though it has no upper-case mapping of its own.
     */
    private fun caseKey(cp: Int): Int = when (cp) {
        0x0131 -> cp
        0x212A -> 'K'.code
        else -> if (cp < 0x80) (if (cp in 'a'.code..'z'.code) cp - 32 else cp) else Character.toUpperCase(cp)
    }

    /** Rust regex's Unicode `\w`: Alphabetic, marks, decimal digits, connector punctuation, ZWNJ and ZWJ. */
    private fun isRegexWord(cp: Int): Boolean {
        if (cp < 0x80) {
            return cp in 'A'.code..'Z'.code || cp in 'a'.code..'z'.code || cp in '0'.code..'9'.code || cp == '_'.code
        }
        if (cp == 0x200C || cp == 0x200D || Character.isAlphabetic(cp)) return true
        return when (Character.getType(cp).toByte()) {
            Character.NON_SPACING_MARK, Character.ENCLOSING_MARK, Character.COMBINING_SPACING_MARK,
            Character.DECIMAL_DIGIT_NUMBER, Character.CONNECTOR_PUNCTUATION -> true
            else -> false
        }
    }

    // -----------------------------------------------------------------------------------------
    // The local tables (catalogue.rs:337-386).
    // -----------------------------------------------------------------------------------------

    /** Region codes read only in prefix or bracket position, tried in this order. */
    private val LOCAL_REGION_CODES = listOf(
        "PT/BR" to "pt-BR",
        "BR" to "pt-BR",
        "GE" to "de",
        "SW" to "sv",
        "QC" to "fr-CA",
    )

    /** Country and language words in a group's own language, as whole tokens after the fold. */
    private val LOCAL_LANGUAGE_WORDS: Map<String, String> = hashMapOf(
        "ÍSLANDS" to "is",
        "ÍSLAND" to "is",
        "ÍSLENSKT" to "is",
        "ÍSLENSK" to "is",
        "ÍSLENSKA" to "is",
        "ICELAND" to "is",
        "ICELANDIC" to "is",
        "DANSK" to "da",
        "DANSKE" to "da",
        "NORSK" to "no",
        "NORSKE" to "no",
        "SVENSK" to "sv",
        "SVENSKA" to "sv",
        "SVENSKE" to "sv",
        "NEDERLANDS" to "nl",
        "VLAAMS" to "nl",
        "POLSKI" to "pl",
        "POLSKIE" to "pl",
        "EESTI" to "et",
        "ESTONIA" to "et",
        "LATVIJA" to "lv",
        "LATVIA" to "lv",
        "LIETUVA" to "lt",
        "LITHUANIA" to "lt",
        "TAMIL" to "ta",
        "TELUGU" to "te",
        "MALAYALAM" to "ml",
        "KANNADA" to "kn",
        "MARATHI" to "mr",
        "BENGALI" to "bn",
        "BANGLA" to "bn",
        "GUJARATI" to "gu",
        "FILIPINO" to "fil",
        "TAGALOG" to "fil",
    )
}
