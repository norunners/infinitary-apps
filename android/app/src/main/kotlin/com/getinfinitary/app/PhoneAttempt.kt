package com.getinfinitary.app

import kotlinx.coroutines.CancellationException

/**
 * `runCatching` that lets a cancellation through: a screen that left, or a pane whose scope ended as Home turned to a
 * card, stops there instead of reading its own cancellation as a failure and acting on it.
 */
internal inline fun <T> attempt(block: () -> T): Result<T> =
    try { Result.success(block()) } catch (error: CancellationException) { throw error } catch (error: Exception) { Result.failure(error) }
