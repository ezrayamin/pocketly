@file:OptIn(ExperimentalForeignApi::class, BetaInteropApi::class)

package com.pocketly.shared.sync

import com.pocketly.shared.domain.CoreException
import com.pocketly.shared.domain.ErrorCode
import kotlinx.cinterop.BetaInteropApi
import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import platform.Foundation.NSHTTPURLResponse
import platform.Foundation.NSString
import platform.Foundation.NSURL
import platform.Foundation.NSURLSession
import platform.Foundation.NSURLSessionConfiguration
import platform.Foundation.NSURLSessionWebSocketCloseCodeNormalClosure
import platform.Foundation.NSUTF8StringEncoding
import platform.Foundation.create
import platform.Foundation.dataTaskWithURL
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

// F10 prices over NSURLSession (ADR-0019 §6): NSURLSessionWebSocketTask answers Binance's pings itself.

internal actual fun platformPriceTransport(): PriceTransport = UrlSessionPriceTransport

internal object UrlSessionPriceTransport : PriceTransport {
    private val session: NSURLSession by lazy {
        NSURLSession.sessionWithConfiguration(NSURLSessionConfiguration.defaultSessionConfiguration)
    }

    override fun connect(url: String, listener: PriceSocketListener): PriceSocket {
        val nsUrl = NSURL.URLWithString(url)
        if (nsUrl == null) {
            listener.onClosed()
            return PriceSocket {}
        }
        val task = session.webSocketTaskWithURL(nsUrl)
        fun receive() {
            task.receiveMessageWithCompletionHandler { message, error ->
                if (error != null) {
                    listener.onClosed()
                } else {
                    message?.string?.let(listener::onMessage)
                    receive()
                }
            }
        }
        task.resume()
        // The task opens lazily; a snapshot fetched before the handshake ends is harmless.
        listener.onOpen()
        receive()
        return PriceSocket { task.cancelWithCloseCode(NSURLSessionWebSocketCloseCodeNormalClosure, null) }
    }

    override suspend fun get(url: String): String {
        val nsUrl = NSURL.URLWithString(url) ?: throw CoreException(ErrorCode.NETWORK_UNAVAILABLE, "bad URL")
        return withTimeoutOrNull(PriceFeedLimits.READ_TIMEOUT_MS) {
            suspendCancellableCoroutine { cont ->
                val task = session.dataTaskWithURL(nsUrl) { data, response, error ->
                    val status = (response as? NSHTTPURLResponse)?.statusCode
                    when {
                        error != null -> cont.resumeWithException(CoreException(ErrorCode.NETWORK_UNAVAILABLE, error.localizedDescription))
                        status != null && status !in 200L..299L -> cont.resumeWithException(CoreException(ErrorCode.SERVER_ERROR, "HTTP $status"))
                        else -> cont.resume(data?.let { NSString.create(data = it, encoding = NSUTF8StringEncoding) as String? } ?: "")
                    }
                }
                cont.invokeOnCancellation { task.cancel() }
                task.resume()
            }
        } ?: throw CoreException(ErrorCode.NETWORK_TIMEOUT, "price request timed out")
    }
}
