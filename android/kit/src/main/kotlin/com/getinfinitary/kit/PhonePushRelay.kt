package com.getinfinitary.kit

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

/**
 * The phone's one ask of Infinitary's push relay (docs/phone-push.md): a JSON post beside the address computers post
 * cards to, with no cookies, no cache and no redirect followed, as the iPhone's `PhonePushRelay` asks.
 */
class PhonePushRelay(private val base: String = PhoneContract.pushRelay.substringBeforeLast('/') + "/") {
    private val client = OkHttpClient.Builder()
        .followRedirects(false).followSslRedirects(false)
        .callTimeout(20, TimeUnit.SECONDS)
        .build()

    /** Posts `body` to the relay's `path`, such as `register`; the answer's status, or null when none came. */
    suspend fun post(path: String, body: String): Int? = withContext(Dispatchers.IO) {
        val request = Request.Builder().url(base + path)
            .post(body.toRequestBody("application/json".toMediaType()))
            .build()
        runCatching { client.newCall(request).execute().use { it.code } }.getOrNull()
    }
}
