package com.liuwei.remote_vibecoding_mobile.overlay

import java.io.File
import org.json.JSONObject

internal const val PET_ID = "rcodex.cowgirl-pet"
internal const val PET_PREFIX = "/user-plugins/$PET_ID/assets/"
internal const val MAX_ASSET = 2 * 1024 * 1024

internal class PetPluginUnavailable : Exception()

internal fun mascotVersion(json: String, character: MascotCharacter): String {
    val plugins = JSONObject(json).getJSONArray("plugins")
    return try {
        readVersion(plugins, character)
    } catch (_: Exception) {
        // 未安装、禁用或旧清单仍指向 WebP，均需在 Gateway 侧处理。
        throw PetPluginUnavailable()
    }
}

private fun readVersion(plugins: org.json.JSONArray, character: MascotCharacter): String {
    val plugin = (0 until plugins.length()).map { plugins.getJSONObject(it) }
        .first { it.optString("id") == PET_ID }
    require(plugin.getBoolean("enabled"))
    val widgets = plugin.getJSONObject("contributes").getJSONArray("widgets")
    val states = (0 until widgets.length()).map { widgets.getJSONObject(it) }
        .first { it.optString("id") == "cowgirl" }.getJSONObject("characters")
        .getJSONObject(character.storageValue).getJSONObject("states")
    // 只允许清单中已知的相对路径，鉴权信息不随外部地址或重定向发送。
    for (mood in MascotMood.entries) {
        require(states.getJSONObject(mood.fileName).getString("assetUrl") == PET_PREFIX + character.assetPath(mood))
    }
    return plugin.getString("version").also { require(it.length in 1..128) }
}

// 两个槽位交替写入。只有六态全部可解码才在同一目录原子替换指针。
internal class MascotPack(root: File, private val character: MascotCharacter) {
    private val dir = File(root, "mascots/${character.storageValue}")
    private val pointer = File(dir, "current")
    private fun active() = runCatching { pointer.takeIf { it.isFile }?.readText() }.getOrNull()?.takeIf { it == "a" || it == "b" }
    fun file(mood: MascotMood): File? = active()?.let { File(dir, "$it/${mood.fileName}") }

    fun complete(valid: (File) -> Boolean): Boolean {
        val slot = active() ?: return false
        return MascotMood.entries.all { valid(File(dir, "$slot/${it.fileName}")) }
    }

    fun refresh(version: String, valid: (File) -> Boolean, download: (MascotMood) -> ByteArray) {
        val old = active()
        if (old != null && File(dir, "$old/version").takeIf { it.isFile }?.readText() == version &&
            complete(valid)
        ) return
        val slot = if (old == "a") "b" else "a"
        val stage = File(dir, slot)
        stage.mkdirs()
        try {
            for (mood in MascotMood.entries) {
                val target = File(stage, mood.fileName)
                val bytes = download(mood)
                require(bytes.size in 1..MAX_ASSET)
                target.writeBytes(bytes)
                require(valid(target))
            }
            File(stage, "version").writeText(version)
            val next = File(dir, "next")
            next.writeText(slot)
            check(next.renameTo(pointer))
        } finally {
            if (active() != slot) stage.deleteRecursively()
        }
        if (old != null) File(dir, old).deleteRecursively()
    }
}
