package com.liuwei.remote_vibecoding_mobile.overlay

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.provider.Settings
import com.liuwei.remote_vibecoding_mobile.MainActivity
import com.liuwei.remote_vibecoding_mobile.background.BackgroundGuardService
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

internal class SessionOverlayActivityBridge(
    private val activity: MainActivity,
) {
    private var assetIssue = ""
    private var events: MethodChannel? = null
    private val preferences = SessionOverlayPreferences(activity.applicationContext)
    private var channel: MethodChannel? = null
    private var pendingOpenRequest: Map<String, String>? = null

    fun configure(flutterEngine: FlutterEngine) {
        events = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "rcodex/mascot_cache")
        channel = MethodChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            CHANNEL_NAME,
        ).also { methodChannel ->
            methodChannel.setMethodCallHandler { call, result ->
                when (call.method) {
                    "getStatus" -> result.success(status())
                    "requestEnable" -> result.success(requestEnable())
                    "enableIfPermitted" -> result.success(enableIfPermitted())
                    "disable" -> result.success(disable())
                    "setDisplayMode" -> {
                        val raw = call.argument<String>("displayMode")
                        result.success(setDisplayMode(raw))
                    }
                    "setHideDetails" -> {
                        val hide = call.argument<Boolean>("hideDetails") ?: false
                        result.success(setHideDetails(hide))
                    }
                    "setCharacter" -> {
                        val raw = call.argument<String>("character")
                        if (!preferences.isEnabled()) {
                            result.success(status())
                        } else {
                            download(MascotCharacter.fromStorage(raw), result)
                        }
                    }
                    "setOverlaySize" -> {
                        val raw = call.argument<String>("overlaySize")
                        result.success(setOverlaySize(raw))
                    }
                    "loadCharacterPreview" -> {
                        val character = MascotCharacter.fromStorage(call.argument<String>("character"))
                        val animated = call.argument<Boolean>("animated") ?: false
                        val mood = if (animated) MascotMood.IDLE else MascotMood.SLEEP
                        previewWorker.execute {
                            val bytes = MascotAssetLoader.readAssetBytes(activity.applicationContext, character, mood)
                            activity.runOnUiThread { result.success(bytes) }
                        }
                    }
                    "markTargetSeen" -> {
                        val namespaceId = call.argument<String>("namespaceId").orEmpty()
                        val targetKind = call.argument<String>("targetKind").orEmpty()
                        val targetId = call.argument<String>("targetId").orEmpty()
                        val resultMarker = call.argument<String>("resultMarker")
                        val urgentMarker = call.argument<String>("urgentMarker")
                        markTargetSeen(
                            namespaceId = namespaceId,
                            targetKind = targetKind,
                            targetId = targetId,
                            resultMarker = resultMarker,
                            urgentMarker = urgentMarker,
                        )
                        result.success(true)
                    }
                    "consumePendingOpenRequest" -> {
                        val pending = pendingOpenRequest
                        pendingOpenRequest = null
                        result.success(pending)
                    }
                    else -> result.notImplemented()
                }
            }
        }
    }

    fun reconcilePermissionOnResume() {
        val permissionGranted = SessionOverlayController.hasOverlayPermission(activity)
        if (preferences.isPermissionRequestPending()) {
            preferences.setPermissionRequestPending(false)
            preferences.setEnabled(permissionGranted)
        } else if (preferences.isEnabled() && !permissionGranted) {
            preferences.setEnabled(false)
        }
        BackgroundGuardService.refreshRuntime(activity.applicationContext)
        MascotDownloads.resume(activity.applicationContext) { outcome ->
            reportAssets(outcome)
        }
    }

    fun captureOpenRequest(source: Intent?, notifyFlutter: Boolean) {
        val namespaceId = source
            ?.getStringExtra(MainActivity.EXTRA_OPEN_NAMESPACE_ID)
            ?.trim()
            .orEmpty()
        val sessionId = source
            ?.getStringExtra(MainActivity.EXTRA_OPEN_SESSION_ID)
            ?.trim()
            .orEmpty()
        if (namespaceId.isEmpty() || sessionId.isEmpty()) {
            return
        }

        val targetKind = source
            ?.getStringExtra(MainActivity.EXTRA_OPEN_TARGET_KIND)
            ?.trim()
            ?.takeIf(String::isNotEmpty)
            ?: "session"
        val requestId = source?.getStringExtra(MainActivity.EXTRA_OPEN_REQUEST_ID)
            ?.trim()
            ?.takeIf(String::isNotEmpty)
            ?: SystemClock.elapsedRealtimeNanos().toString()
        val payload = linkedMapOf(
            "requestId" to requestId,
            "namespaceId" to namespaceId,
            "sessionId" to sessionId,
            "targetKind" to targetKind,
        )
        source?.getStringExtra(MainActivity.EXTRA_OPEN_RESULT_MARKER)
            ?.trim()
            ?.takeIf(String::isNotEmpty)
            ?.let { payload["resultMarker"] = it }
        pendingOpenRequest = payload
        source?.removeExtra(MainActivity.EXTRA_OPEN_NAMESPACE_ID)
        source?.removeExtra(MainActivity.EXTRA_OPEN_SESSION_ID)
        source?.removeExtra(MainActivity.EXTRA_OPEN_TARGET_KIND)
        source?.removeExtra(MainActivity.EXTRA_OPEN_RESULT_MARKER)
        source?.removeExtra(MainActivity.EXTRA_OPEN_REQUEST_ID)
        if (notifyFlutter) {
            dispatchPendingOpenRequest()
        }
    }

    private fun requestEnable(): Map<String, Any> {
        if (!SessionOverlayController.isSupported()) {
            preferences.setEnabled(false)
            return status()
        }
        if (SessionOverlayController.hasOverlayPermission(activity)) {
            preferences.setPermissionRequestPending(false)
            preferences.setEnabled(true)
            download(preferences.getCharacter())
            BackgroundGuardService.refreshRuntime(activity.applicationContext)
            return status()
        }

        preferences.setEnabled(false)
        preferences.setPermissionRequestPending(true)
        if (!openPermissionSettings()) {
            preferences.setPermissionRequestPending(false)
        }
        return status()
    }

    private fun enableIfPermitted(): Map<String, Any> {
        val granted = SessionOverlayController.hasOverlayPermission(activity)
        preferences.setPermissionRequestPending(false)
        preferences.setEnabled(granted)
        if (granted) download(preferences.getCharacter()) else MascotDownloads.cancel()
        BackgroundGuardService.refreshRuntime(activity.applicationContext)
        return status()
    }

    private fun disable(): Map<String, Any> {
        MascotDownloads.cancel()
        preferences.setEnabled(false)
        BackgroundGuardService.refreshRuntime(activity.applicationContext)
        return status()
    }

    private fun setDisplayMode(raw: String?): Map<String, Any> {
        preferences.setDisplayMode(MascotDisplayMode.fromStorage(raw))
        BackgroundGuardService.notifyOverlayPreferencesChanged(activity.applicationContext)
        return status()
    }

    private fun setHideDetails(hide: Boolean): Map<String, Any> {
        preferences.setHideDetails(hide)
        BackgroundGuardService.notifyOverlayPreferencesChanged(activity.applicationContext)
        return status()
    }

    private fun download(character: MascotCharacter, result: MethodChannel.Result? = null) {
        MascotDownloads.request(activity.applicationContext, character) { outcome ->
            if (outcome == PackResult.READY) preferences.setCharacter(character)
            reportAssets(outcome)
            result?.success(status() + ("assetResult" to outcome.name))
        }
    }

    private fun reportAssets(outcome: PackResult) {
        if (outcome != PackResult.CANCELLED) {
            assetIssue = if (outcome == PackResult.READY) "" else outcome.name
        }
        when (outcome) {
            PackResult.READY -> refreshAssets()
            PackResult.CANCELLED -> Unit
            else -> events?.invokeMethod("unavailable", outcome.name)
        }
    }

    private fun refreshAssets() {
        BackgroundGuardService.notifyOverlayPreferencesChanged(activity.applicationContext)
        events?.invokeMethod("updated", null)
    }

    private fun setOverlaySize(raw: String?): Map<String, Any> {
        preferences.setOverlaySize(MascotOverlaySize.fromStorage(raw))
        BackgroundGuardService.notifyOverlayPreferencesChanged(activity.applicationContext)
        return status()
    }

    private fun markTargetSeen(
        namespaceId: String,
        targetKind: String,
        targetId: String,
        resultMarker: String?,
        urgentMarker: String?,
    ) {
        val normalizedId = targetId.trim()
        if (normalizedId.isEmpty()) return
        val normalizedKind = targetKind.trim().ifEmpty { "session" }
        val normalizedNamespace = namespaceId.trim().ifEmpty { "default" }
        resultMarker?.takeIf(String::isNotBlank)?.let { marker ->
            preferences.markSeen(normalizedNamespace, normalizedId, marker, kind = normalizedKind)
        }
        urgentMarker?.takeIf(String::isNotBlank)?.let { marker ->
            preferences.markUrgentSeen(normalizedNamespace, normalizedId, marker, kind = normalizedKind)
        }
        BackgroundGuardService.markOverlayTargetSeen(
            context = activity.applicationContext,
            namespaceId = normalizedNamespace,
            targetKind = normalizedKind,
            targetId = normalizedId,
            resultMarker = resultMarker,
            urgentMarker = urgentMarker,
        )
    }

    private fun status(): Map<String, Any> {
        val supported = SessionOverlayController.isSupported()
        val permissionGranted = supported &&
            SessionOverlayController.hasOverlayPermission(activity)
        val permissionPending = preferences.isPermissionRequestPending()
        if (!permissionPending && preferences.isEnabled() && !permissionGranted) {
            preferences.setEnabled(false)
        }
        val enabled = supported && permissionGranted && preferences.isEnabled()
        val running = enabled && BackgroundGuardService.isServiceRunning()
        val message = when {
            !supported -> "当前系统版本不支持悬浮提醒。"
            permissionPending -> "请在系统设置中允许 rCodex 显示在其他应用上层。"
            !permissionGranted -> "未授权"
            enabled && running -> "已开启"
            enabled -> "已开启"
            else -> "未开启"
        }
        return mapOf(
            "supported" to supported,
            "permissionGranted" to permissionGranted,
            "enabled" to enabled,
            "running" to running,
            "message" to message,
            "displayMode" to preferences.getDisplayMode().storageValue,
            "hideDetails" to preferences.isHideDetails(),
            "character" to preferences.getCharacter().storageValue,
            "overlaySize" to preferences.getOverlaySize().storageValue,
            "assetIssue" to assetIssue,
        )
    }

    private fun openPermissionSettings(): Boolean {
        val packageUri = Uri.parse("package:${activity.packageName}")
        return try {
            activity.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, packageUri))
            true
        } catch (_: ActivityNotFoundException) {
            try {
                activity.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION))
                true
            } catch (_: ActivityNotFoundException) {
                false
            }
        }
    }

    private fun dispatchPendingOpenRequest() {
        val payload = pendingOpenRequest ?: return
        val requestId = payload["requestId"] ?: return
        val methodChannel = channel ?: return
        methodChannel.invokeMethod("openSession", payload, object : MethodChannel.Result {
            override fun success(result: Any?) {
                if (result == true && pendingOpenRequest?.get("requestId") == requestId) {
                    pendingOpenRequest = null
                }
            }

            override fun error(errorCode: String, errorMessage: String?, errorDetails: Any?) = Unit

            override fun notImplemented() = Unit
        })
    }

    private companion object {
        private val previewWorker = java.util.concurrent.Executors.newSingleThreadExecutor()
        const val CHANNEL_NAME = "rcodex/session_overlay"
    }
}
