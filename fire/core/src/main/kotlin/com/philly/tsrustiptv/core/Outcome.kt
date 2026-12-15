// What every catalog, provider and relay call answers: the data, or an error code with a short
// message for the log. Messages never hold addresses, credentials, tokens or MAC addresses.
package com.philly.tsrustiptv.core

/**
 * Error codes (docs/design.md, Catalog worker). `ui/Text.kt` turns each into a what-to-do
 * sentence; `id` is the Roku channel's name for it.
 */
enum class ErrorCode(val id: String) {
    NETWORK("network"),
    AUTH("auth"),
    EXPIRED("expired"),
    NOT_FOUND("notFound"),
    FORMAT("format"),
    UNSUPPORTED("unsupported"),
    PARSE("parse"),
    STORAGE("storage"),
    LIMIT("limit"),

    /** The caller's coroutine was cancelled while the request ran. Not shown to the user. */
    CANCELLED("cancelled"),
    UNKNOWN("unknown"),
}

/** The result of a call: [Ok] with the data or [Err] with a code. */
sealed class Outcome<out T> {
    data class Ok<T>(val data: T) : Outcome<T>()
    data class Err(val code: ErrorCode, val message: String = "") : Outcome<Nothing>()

    val isOk: Boolean get() = this is Ok

    /** The data, or null for an error. */
    fun getOrNull(): T? = (this as? Ok)?.data

    /** The error, or null for an answer. */
    fun errOrNull(): Err? = this as? Err

    /** The same outcome with its data changed; an error passes through. */
    inline fun <R> map(f: (T) -> R): Outcome<R> = when (this) {
        is Ok -> Ok(f(data))
        is Err -> this
    }

    /** Chains a call that can fail itself; an error passes through. */
    inline fun <R> then(f: (T) -> Outcome<R>): Outcome<R> = when (this) {
        is Ok -> f(data)
        is Err -> this
    }
}

/** Shorthand for an error outcome. */
fun err(code: ErrorCode, message: String = ""): Outcome.Err = Outcome.Err(code, message)
