package com.liuwei.remote_vibecoding_mobile.overlay

import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.liuwei.remote_vibecoding_mobile.widget.RelayE2eeCryptoNative
import com.liuwei.remote_vibecoding_mobile.widget.WidgetSummaryClient
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

internal object MascotDownloads {
    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val requests = MascotRequests()
    private var busy = false
    private var lastCheck = 0L

    fun cancel() {
        requests.cancel()
        lastCheck = 0L
    }

    fun request(context: Context, character: MascotCharacter, done: (PackResult) -> Unit) {
        requests.select(character, done)
        if (!busy) start(context)
    }

    fun resume(context: Context, done: (PackResult) -> Unit) {
        val prefs = SessionOverlayPreferences(context)
        if (!prefs.isEnabled()) return cancel()
        if (requests.latest != null || (lastCheck != 0L && SystemClock.elapsedRealtime() - lastCheck < 60000)) return
        request(context, prefs.getCharacter(), done)
    }

    private fun start(context: Context) {
        val job = requests.latest ?: return
        val character = job.character
        busy = true
        lastCheck = SystemClock.elapsedRealtime()
        worker.execute {
            val pack = MascotPack(context.noBackupFilesDir, character)
            val prefs = SessionOverlayPreferences(context)
            fun current() = requests.latest === job && prefs.isEnabled()
            val usable = runCatching {
                check(current())
                val client = WidgetSummaryClient(context)
                val config = checkNotNull(client.loadAuthConfig())
                fetchPetPack(client.endpoints(config), ::current) { base ->
                    check(client.loadAuthConfig() == config)
                    val json = get(context, base, config.token, "/user-plugins").decodeToString()
                    val version = mascotVersion(json, character)
                    pack.refresh(version, ::valid) { mood ->
                        check(current() && client.loadAuthConfig() == config)
                        get(context, base, config.token, PET_PREFIX + character.assetPath(mood))
                    }
                }
                PackResult.READY
            }.getOrElse { error ->
                when {
                    !current() -> PackResult.CANCELLED
                    pack.complete(::valid) -> PackResult.READY
                    // classic 随 APK 内置完整 6 态兜底，离线或远程插件未就绪时仍视为开箱可用，允许无感切回。
                    character == MascotCharacter.CLASSIC -> PackResult.READY
                    error is PetPluginUnavailable -> PackResult.PLUGIN
                    else -> PackResult.FAILED
                }
            }
            main.post {
                busy = false
                requests.finish(job, if (prefs.isEnabled()) usable else PackResult.CANCELLED)
                if (!busy && requests.latest != null) start(context)
            }
        }
    }

    private fun valid(file: File): Boolean = runCatching {
        require(file.length() in 1L..MAX_ASSET.toLong())
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        require(bounds.outWidth in 1..1024 && bounds.outHeight in 1..1024)
        require(bounds.outMimeType == if (file.parentFile?.parentFile?.name == "classic") "image/webp" else "image/gif")
        if (Build.VERSION.SDK_INT >= 28) {
            require(ImageDecoder.decodeDrawable(ImageDecoder.createSource(file)) is android.graphics.drawable.AnimatedImageDrawable)
        } else {
            checkNotNull(BitmapFactory.decodeFile(file.path)).recycle()
        }
        true
    }.getOrDefault(false)

    private fun get(context: Context, base: String, token: String, path: String): ByteArray {
        if (RelayE2eeCryptoNative.parseRelayTarget(base, path) != null) {
            val response = WidgetSummaryClient.sharedE2eeClient(context).fetchGet(base, path, token)
            checkPetResponse(response.statusCode)
            return checkNotNull(response.bytes).also { require(it.size <= MAX_ASSET) }
        }
        val connection = URL(base + path).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 5000
            connection.readTimeout = 8000
            connection.setRequestProperty("Authorization", "Bearer $token")
            checkPetResponse(connection.responseCode)
            check(connection.contentLengthLong <= MAX_ASSET)
            return connection.inputStream.use { input ->
                val out = ByteArrayOutputStream()
                val buffer = ByteArray(16384)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    require(out.size() + count <= MAX_ASSET)
                    out.write(buffer, 0, count)
                }
                out.toByteArray()
            }
        } finally {
            connection.disconnect()
        }
    }
}
