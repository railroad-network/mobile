package org.railroadnetwork.mobile

import com.facebook.react.modules.network.NetworkingModule
import java.io.IOException
import okhttp3.CookieJar
import okhttp3.Headers
import okhttp3.Interceptor
import okhttp3.Response
import okhttp3.ResponseBody
import okio.Buffer
import okio.BufferedSource
import okio.ForwardingSource
import okio.buffer

private const val MAX_UNZIPPED_BYTES = 16L * 1024 * 1024
private const val SEALED_REPLY = "x-rrn-sealed-reply"
private val SEALED_HEX = Regex("[0-9a-f]{1,8192}")

/**
 * Configures the requests behind React Native's `fetch`, which the app uses only
 * for the station. The transport is plain HTTP, so whoever answers at the saved
 * address chooses the reply, and these are the things `stationHttp.ts` cannot do
 * from JavaScript. Call before React Native loads.
 */
internal fun installStationHttpRules() {
  // Not OkHttpClientProvider: React Native also builds its Metro, WebSocket and
  // image clients from it.
  NetworkingModule.setCustomClientBuilder { builder ->
    builder
      .followRedirects(false)
      .followSslRedirects(false)
      // The station sets none, and OkHttp crashes sending back some that a
      // hostile reply can plant, on every later request.
      .cookieJar(CookieJar.NO_COOKIES)
      // An application interceptor, so it sees the body after it is unzipped.
      .addInterceptor(StationReplyGuard)
  }
}

/**
 * OkHttp throws unchecked exceptions on some malformed replies. The networking
 * module catches only `IOException`, so anything else ends the app.
 */
private inline fun <T> asIOException(block: () -> T): T =
  try {
    block()
  } catch (e: RuntimeException) {
    throw IOException("unreadable reply", e)
  }

private object StationReplyGuard : Interceptor {
  override fun intercept(chain: Interceptor.Chain): Response = asIOException { guard(chain) }

  private fun guard(chain: Interceptor.Chain): Response {
    val response = chain.proceed(chain.request())
    // React Native's fetch throws outside its promise on a status out of this
    // range, which ends a release build.
    if (response.code !in 200..599) {
      response.close()
      throw IOException("unusable HTTP status")
    }
    val body = response.body ?: return response
    // React Native logs a malformed name, so only the header the app reads goes
    // on, and only as it should look: a sealed reply, in hex.
    val kept = Headers.Builder()
    response.header(SEALED_REPLY)?.takeIf(SEALED_HEX::matches)?.let { kept.add(SEALED_REPLY, it) }
    return response
      .newBuilder()
      .headers(kept.build())
      .body(CappedBody(body))
      .build()
  }
}

private class CappedBody(private val body: ResponseBody) : ResponseBody() {
  private val capped =
    object : ForwardingSource(body.source()) {
        private var total = 0L

        override fun read(sink: Buffer, byteCount: Long): Long {
          val read = asIOException { super.read(sink, byteCount) }
          if (read > 0) {
            total += read
            if (total > MAX_UNZIPPED_BYTES) {
              throw IOException("reply too large")
            }
          }
          return read
        }
      }
      .buffer()

  override fun contentType() = body.contentType()

  override fun contentLength() = body.contentLength()

  override fun source(): BufferedSource = capped
}
