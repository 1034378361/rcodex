package com.liuwei.remote_vibecoding_mobile.overlay

import com.liuwei.remote_vibecoding_mobile.widget.WidgetSummaryException
import com.liuwei.remote_vibecoding_mobile.widget.shouldTryNextSummaryEndpoint

internal enum class PackResult { READY, CANCELLED, PLUGIN, FAILED }

// 只有主线程替换请求和派发回执。后台按对象身份检查，A→B→A 的两个 A 必须独立。
internal class MascotRequests {
    class Job(val character: MascotCharacter, var callback: (PackResult) -> Unit)
    @Volatile var latest: Job? = null
        private set

    fun select(character: MascotCharacter, callback: (PackResult) -> Unit) {
        val old = latest
        val previous = old?.callback
        if (old != null && old.character == character) old.callback = callback
        else latest = Job(character, callback)
        previous?.invoke(PackResult.CANCELLED)
    }

    fun finish(job: Job, result: PackResult) {
        if (job !== latest) return
        latest = null
        job.callback(result)
    }

    fun cancel() = latest?.let { finish(it, PackResult.CANCELLED) } ?: Unit
}

internal fun checkPetResponse(code: Int) {
    if (code == 401) throw WidgetSummaryException("unauthorized")
    if (code == 403) throw PetPluginUnavailable()
    check(code == 200)
}

// 清单与六个资源必须来自同一个端点，切回主地址时重新核对版本。
internal fun fetchPetPack(endpoints: List<String>, current: () -> Boolean, fetch: (String) -> Unit) {
    for ((index, base) in endpoints.withIndex()) {
        check(current())
        try {
            fetch(base)
            return
        } catch (error: Exception) {
            if (error is PetPluginUnavailable || index == endpoints.lastIndex ||
                !shouldTryNextSummaryEndpoint(error)
            ) throw error
        }
    }
    error("missing_endpoint")
}
