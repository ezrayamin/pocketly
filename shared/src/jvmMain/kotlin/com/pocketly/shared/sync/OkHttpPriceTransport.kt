package com.pocketly.shared.sync

import com.pocketly.shared.domain.CoreException
import com.pocketly.shared.domain.ErrorCode
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

// F10 prices over OkHttp (ADR-0019 §6). This file is the same in androidMain and jvmMain
// (OkHttpPriceTransportTwinTest checks): Android compiles against React Native's OkHttp
// (compileOnly) and ships RN's copy; the JVM tests run this one against MockWebServer.

internal actual fun platformPriceTransport(): PriceTransport = OkHttpPriceTransport.shared

internal class OkHttpPriceTransport(private val client: OkHttpClient) : PriceTransport {
    override fun connect(url: String, listener: PriceSocketListener): PriceSocket {
        val socket = client.newWebSocket(
            Request.Builder().url(url).build(),
            object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) = listener.onOpen()

                override fun onMessage(webSocket: WebSocket, text: String) = listener.onMessage(text)

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    webSocket.close(1000, null)
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = listener.onClosed()

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = listener.onClosed()
            },
        )
        return PriceSocket { socket.cancel() }
    }

    override suspend fun get(url: String): String = suspendCancellableCoroutine { cont ->
        val call = client.newCall(Request.Builder().url(url).build())
        cont.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                val code = if (e is InterruptedIOException) ErrorCode.NETWORK_TIMEOUT else ErrorCode.NETWORK_UNAVAILABLE
                cont.resumeWithException(CoreException(code, e.message ?: "network error"))
            }

            override fun onResponse(call: Call, response: Response) {
                response.use {
                    if (!it.isSuccessful) {
                        cont.resumeWithException(CoreException(ErrorCode.SERVER_ERROR, "HTTP ${it.code}"))
                    } else {
                        cont.resume(it.body?.string() ?: "")
                    }
                }
            }
        })
    }

    companion object {
        /**
         * One client for the process. A GET gives up after READ_TIMEOUT_MS; a socket has no read
         * timeout (a quiet market is fine) but pings every 20 s, so a dead link fails and reconnects.
         * OkHttp answers Binance's own pings.
         */
        val shared: OkHttpPriceTransport by lazy {
            OkHttpPriceTransport(
                OkHttpClient.Builder()
                    .callTimeout(PriceFeedLimits.READ_TIMEOUT_MS, TimeUnit.MILLISECONDS)
                    .readTimeout(0, TimeUnit.MILLISECONDS)
                    .pingInterval(20, TimeUnit.SECONDS)
                    .build(),
            )
        }
    }
}
