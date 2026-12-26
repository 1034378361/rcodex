package com.liuwei.remote_vibecoding_mobile.overlay

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.BitmapDrawable
import android.os.Build
import android.provider.Settings
import android.util.LruCache
import android.widget.ImageView

/**
 * 桌宠多角色资产加载器（远程缓存优先，内置 classic 兜底）：
 * - 优先从应用私有目录读取已发布的远程角色包（支持热更新覆盖）；
 * - 刚安装/未联网/新角色未就绪时，回退至 APK 内置的 1 套 classic 经典小牛娘（6 枚 WebP，~0.3 MB），零占位图标。
 */
internal object MascotAssetLoader {
    private const val FADE_DURATION_MS = 150L
    private const val MAX_STATIC_CACHE_ENTRIES = 12

    private val staticFrameCache = LruCache<String, Bitmap>(MAX_STATIC_CACHE_ENTRIES)

    fun isReducedMotion(context: Context): Boolean {
        val scale = runCatching {
            Settings.Global.getFloat(
                context.contentResolver,
                Settings.Global.ANIMATOR_DURATION_SCALE,
                1f,
            )
        }.getOrDefault(1f)
        return scale <= 0f
    }

    /**
     * 生成按「目标角色目标态 -> 目标角色 idle -> classic 目标态 -> classic idle」排序的候选路径链。
     */
    fun fallbackCandidates(
        character: MascotCharacter,
        mood: MascotMood,
    ): List<Pair<MascotCharacter, MascotMood>> {
        val list = linkedSetOf<Pair<MascotCharacter, MascotMood>>()
        list.add(character to mood)
        if (mood != MascotMood.IDLE) {
            list.add(character to MascotMood.IDLE)
        }
        if (character != MascotCharacter.CLASSIC) {
            list.add(MascotCharacter.CLASSIC to mood)
            if (mood != MascotMood.IDLE) {
                list.add(MascotCharacter.CLASSIC to MascotMood.IDLE)
            }
        }
        return list.toList()
    }

    fun bind(
        context: Context,
        imageView: ImageView,
        character: MascotCharacter,
        mood: MascotMood,
        fadeIn: Boolean = false,
    ) {
        stop(imageView)
        val reducedMotion = isReducedMotion(context)
        val candidates = fallbackCandidates(character, mood)

        val loadedAnimated = if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
            !reducedMotion &&
            !mood.isStaticOnly
        ) {
            candidates.any { (candChar, candMood) ->
                if (candMood.isStaticOnly) return@any false
                val file = MascotPack(context.noBackupFilesDir, candChar).file(candMood)
                val loadedFromPack = file != null && runCatching {
                    val source = ImageDecoder.createSource(file)
                    val drawable = ImageDecoder.decodeDrawable(source)
                    imageView.setImageDrawable(drawable)
                    if (drawable is AnimatedImageDrawable) {
                        drawable.repeatCount = AnimatedImageDrawable.REPEAT_INFINITE
                        drawable.start()
                    }
                    true
                }.getOrDefault(false)
                if (loadedFromPack) return@any true

                val bundledPath = candChar.bundledAssetPath(candMood) ?: return@any false
                runCatching {
                    val source = ImageDecoder.createSource(context.assets, bundledPath)
                    val drawable = ImageDecoder.decodeDrawable(source)
                    imageView.setImageDrawable(drawable)
                    if (drawable is AnimatedImageDrawable) {
                        drawable.repeatCount = AnimatedImageDrawable.REPEAT_INFINITE
                        drawable.start()
                    }
                    true
                }.getOrDefault(false)
            }
        } else {
            false
        }

        if (!loadedAnimated) {
            val bitmap = decodeStaticFrame(context, candidates)
            if (bitmap != null) {
                imageView.setImageDrawable(BitmapDrawable(context.resources, bitmap))
            } else {
                imageView.setImageResource(android.R.drawable.ic_dialog_info)
            }
            if (fadeIn && !reducedMotion) {
                imageView.animate().cancel()
                imageView.alpha = 0f
                imageView.animate()
                    .alpha(1f)
                    .setDuration(FADE_DURATION_MS)
                    .start()
            }
        }
    }

    fun readAssetBytes(context: Context, character: MascotCharacter, mood: MascotMood): ByteArray? {
        // 远程已下载包优先；classic 未下载时回退内置资产，其余未下载角色保持占位不冒用 classic。
        val packBytes = runCatching {
            val file = MascotPack(context.noBackupFilesDir, character).file(mood) ?: return@runCatching null
            if (!mood.isStaticOnly) return@runCatching file.readBytes()
            val bitmap = BitmapFactory.decodeFile(file.path) ?: return@runCatching null
            val out = java.io.ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
            bitmap.recycle()
            out.toByteArray()
        }.getOrNull()
        if (packBytes != null && packBytes.isNotEmpty()) return packBytes

        val bundledPath = character.bundledAssetPath(mood) ?: return null
        return runCatching {
            context.assets.open(bundledPath).use { it.readBytes() }
        }.getOrNull()
    }

    private fun decodeStaticFrame(
        context: Context,
        candidates: List<Pair<MascotCharacter, MascotMood>>,
    ): Bitmap? {
        for ((candChar, candMood) in candidates) {
            val file = MascotPack(context.noBackupFilesDir, candChar).file(candMood)
            if (file != null) {
                val key = file.path + file.lastModified()
                synchronized(staticFrameCache) {
                    staticFrameCache.get(key)?.let { cached ->
                        if (!cached.isRecycled) return cached
                        staticFrameCache.remove(key)
                    }
                }
                val decoded = runCatching {
                    file.inputStream().use { stream ->
                        BitmapFactory.decodeStream(stream)
                    }
                }.getOrNull()
                if (decoded != null) {
                    synchronized(staticFrameCache) {
                        staticFrameCache.put(key, decoded)
                    }
                    return decoded
                }
            }

            val bundledPath = candChar.bundledAssetPath(candMood) ?: continue
            val bundledKey = "bundled:$bundledPath"
            synchronized(staticFrameCache) {
                staticFrameCache.get(bundledKey)?.let { cached ->
                    if (!cached.isRecycled) return cached
                    staticFrameCache.remove(bundledKey)
                }
            }
            val decoded = runCatching {
                context.assets.open(bundledPath).use { stream ->
                    BitmapFactory.decodeStream(stream)
                }
            }.getOrNull()
            if (decoded != null) {
                synchronized(staticFrameCache) {
                    staticFrameCache.put(bundledKey, decoded)
                }
                return decoded
            }
        }
        return null
    }

    fun stop(imageView: ImageView?) {
        if (imageView == null) return
        imageView.animate().cancel()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            (imageView.drawable as? AnimatedImageDrawable)?.stop()
        }
    }

    fun release(imageView: ImageView?) {
        if (imageView == null) return
        stop(imageView)
        imageView.setImageDrawable(null)
    }
}
