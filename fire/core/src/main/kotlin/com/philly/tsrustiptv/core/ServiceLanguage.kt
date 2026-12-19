// Stub: slice A2 fills this file (language detection and the English-only rule, contract A 2.3 and 2.4) and removes this line.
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
    fun groupLanguage(name: String): String? = TODO("A2")

    /** Port of `in_english_scope` (catalogue.rs:422-427): true for null, "en", "en-*", "multisub", "african". */
    fun inEnglishScope(lang: String?): Boolean = TODO("A2")

    /** Port of `is_non_english` (language.rs:360-365): the per-copy English-only verdict. */
    fun isNonEnglish(title: String, category: String?): Boolean = TODO("A2")

    /** language.rs:328-335; returns a TITLE_* constant. */
    fun titleVerdict(title: String): Int = TODO("A2")

    /** language.rs:338-345; returns a CATEGORY_* constant. */
    fun categoryVerdict(name: String): Int = TODO("A2")

    /** language.rs:349-356. */
    fun combine(title: Int, category: Int): Boolean = TODO("A2")

    /** `from_category` (language.rs:261-283) as a string; internal for tests. */
    internal fun catalogLanguage(name: String): String? = TODO("A2")

    /** `local_language` (catalogue.rs:392-415); internal for tests. */
    internal fun localLanguage(name: String): String? = TODO("A2")
}
