package com.liuwei.remote_vibecoding_mobile.overlay

import android.content.Context
import android.content.SharedPreferences
import com.liuwei.remote_vibecoding_mobile.widget.WidgetOverlaySessionSummary
import com.liuwei.remote_vibecoding_mobile.widget.WidgetPrimaryFocus
import org.json.JSONObject

internal interface SessionOverlayPreferenceStore {
    fun getBoolean(key: String, defaultValue: Boolean): Boolean

    fun getString(key: String): String?

    fun putBoolean(key: String, value: Boolean)

    fun putString(key: String, value: String)

    fun remove(key: String)
}

internal class SharedPreferencesOverlayStore(
    context: Context,
) : SessionOverlayPreferenceStore {
    private val preferences: SharedPreferences = context.getSharedPreferences(
        FLUTTER_PREFERENCES_NAME,
        Context.MODE_PRIVATE,
    )

    override fun getBoolean(key: String, defaultValue: Boolean): Boolean {
        return preferences.getBoolean(key, defaultValue)
    }

    override fun getString(key: String): String? = preferences.getString(key, null)

    override fun putBoolean(key: String, value: Boolean) {
        preferences.edit().putBoolean(key, value).apply()
    }

    override fun putString(key: String, value: String) {
        preferences.edit().putString(key, value).apply()
    }

    override fun remove(key: String) {
        preferences.edit().remove(key).apply()
    }

    private companion object {
        const val FLUTTER_PREFERENCES_NAME = "FlutterSharedPreferences"
    }
}

internal data class OverlaySeenMarkersSnapshot(
    val resultMarkers: Map<String, String>,
    val urgentMarkers: Map<String, String>,
)

internal class SessionOverlayPreferences(
    private val store: SessionOverlayPreferenceStore,
) {
    constructor(context: Context) : this(SharedPreferencesOverlayStore(context))

    @Synchronized
    fun isEnabled(): Boolean = store.getBoolean(ENABLED_KEY, false)

    @Synchronized
    fun setEnabled(enabled: Boolean) {
        store.putBoolean(ENABLED_KEY, enabled)
        if (!enabled) {
            store.putBoolean(PERMISSION_REQUEST_PENDING_KEY, false)
        }
    }

    @Synchronized
    fun getDisplayMode(): MascotDisplayMode {
        return MascotDisplayMode.fromStorage(store.getString(DISPLAY_MODE_KEY))
    }

    @Synchronized
    fun setDisplayMode(mode: MascotDisplayMode) {
        store.putString(DISPLAY_MODE_KEY, mode.storageValue)
    }

    @Synchronized
    fun isHideDetails(): Boolean = store.getBoolean(HIDE_DETAILS_KEY, false)

    @Synchronized
    fun setHideDetails(hide: Boolean) {
        store.putBoolean(HIDE_DETAILS_KEY, hide)
    }

    @Synchronized
    fun getCharacter(): MascotCharacter {
        return MascotCharacter.fromStorage(store.getString(CHARACTER_KEY))
    }

    @Synchronized
    fun setCharacter(character: MascotCharacter) {
        store.putString(CHARACTER_KEY, character.storageValue)
    }

    @Synchronized
    fun getOverlaySize(): MascotOverlaySize {
        return MascotOverlaySize.fromStorage(store.getString(OVERLAY_SIZE_KEY))
    }

    @Synchronized
    fun setOverlaySize(size: MascotOverlaySize) {
        store.putString(OVERLAY_SIZE_KEY, size.storageValue)
    }

    @Synchronized
    fun isPermissionRequestPending(): Boolean {
        return store.getBoolean(PERMISSION_REQUEST_PENDING_KEY, false)
    }

    @Synchronized
    fun setPermissionRequestPending(pending: Boolean) {
        store.putBoolean(PERMISSION_REQUEST_PENDING_KEY, pending)
    }

    @Synchronized
    fun loadPlacement(): SessionOverlayPlacement {
        val side = when (store.getString(SIDE_KEY)) {
            SessionOverlaySide.LEFT.name -> SessionOverlaySide.LEFT
            else -> SessionOverlaySide.RIGHT
        }
        val fraction = store.getString(VERTICAL_FRACTION_KEY)
            ?.toFloatOrNull()
            ?.let(SessionOverlayPolicy::normalizeVerticalFraction)
            ?: SessionOverlayPlacement().verticalFraction
        val defaultHorizontal = if (side == SessionOverlaySide.LEFT) 0f else 1f
        val horizontalFraction = store.getString(HORIZONTAL_FRACTION_KEY)
            ?.toFloatOrNull()
            ?.let(SessionOverlayPolicy::normalizeHorizontalFraction)
            ?: defaultHorizontal
        return SessionOverlayPlacement(
            side = side,
            verticalFraction = fraction,
            horizontalFraction = horizontalFraction,
        )
    }

    @Synchronized
    fun savePlacement(placement: SessionOverlayPlacement) {
        store.putString(SIDE_KEY, placement.side.name)
        store.putString(
            VERTICAL_FRACTION_KEY,
            SessionOverlayPolicy.normalizeVerticalFraction(
                placement.verticalFraction,
            ).toString(),
        )
        store.putString(
            HORIZONTAL_FRACTION_KEY,
            SessionOverlayPolicy.normalizeHorizontalFraction(
                placement.horizontalFraction,
            ).toString(),
        )
    }

    /**
     * 首次进入或切换空间时建立静默基线（分键保存普通 resultMarker 与紧急 urgentMarker），
     * 返回当前已读双表快照，确保历史旧消息不会一次性弹出，且紧急态解除不污染普通键。
     */
    @Synchronized
    fun ensureBaselineAndReadSeen(
        namespaceId: String,
        sessions: List<WidgetOverlaySessionSummary>,
        primaryFocus: WidgetPrimaryFocus? = null,
    ): OverlaySeenMarkersSnapshot {
        val namespace = normalizeNamespace(namespaceId)
        val bounded = SessionOverlayPolicy.limitCandidates(sessions)

        var seenResults = decodeSeen(store.getString(seenKey(namespace)))
        if (!store.getBoolean(initializedKey(namespace), false) || seenResults == null) {
            val baseline = linkedMapOf<String, String>()
            for (session in bounded) {
                if (!isSessionKind(session.kind)) continue
                val marker = session.resultMarker?.trim().orEmpty()
                if (marker.isNotEmpty()) {
                    baseline[overlaySeenKey(session.kind, session.id)] = marker
                }
            }
            persistSeen(namespace, baseline)
            seenResults = baseline
        }

        var seenOverlayTargets = decodeSeen(store.getString(overlayTargetSeenKey(namespace)))
        if (!store.getBoolean(overlayTargetInitializedKey(namespace), false) || seenOverlayTargets == null) {
            val targetBaseline = linkedMapOf<String, String>()
            // 兼容旧版写入在 session_result_seen_v1 中的 botgroup:*/taskbot:* 历史已读键。
            seenResults.forEach { (key, value) ->
                if (key.contains(':')) {
                    targetBaseline[key] = value
                }
            }
            for (session in bounded) {
                if (isSessionKind(session.kind)) continue
                val marker = session.resultMarker?.trim().orEmpty()
                if (marker.isNotEmpty()) {
                    targetBaseline[overlaySeenKey(session.kind, session.id)] = marker
                }
            }
            persistOverlayTargetSeen(namespace, targetBaseline)
            seenOverlayTargets = targetBaseline
        }

        val mergedResults = linkedMapOf<String, String>().apply {
            putAll(seenResults)
            putAll(seenOverlayTargets)
        }

        var seenUrgent = decodeSeen(store.getString(urgentSeenKey(namespace)))
        if (!store.getBoolean(urgentInitializedKey(namespace), false) || seenUrgent == null) {
            val urgentBaseline = linkedMapOf<String, String>()
            val focusKey = primaryFocus?.let { overlaySeenKey(it.kind, it.id) }
            val focusIsUrgent = MascotReminderPolicy.isUrgentApprovalStatus(primaryFocus?.status)
            for (session in bounded) {
                val key = overlaySeenKey(session.kind, session.id)
                val promoted = focusIsUrgent &&
                    focusKey == key &&
                    MascotReminderPolicy.isRunningStatus(session.status)
                if (MascotReminderPolicy.isUrgentApprovalStatus(session.status) || promoted) {
                    urgentBaseline[key] = MascotReminderPolicy.urgentMarkerFor(session, primaryFocus)
                }
            }
            persistUrgentSeen(namespace, urgentBaseline)
            seenUrgent = urgentBaseline
        }

        return OverlaySeenMarkersSnapshot(
            resultMarkers = mergedResults.toMap(),
            urgentMarkers = seenUrgent.toMap(),
        )
    }

    @Synchronized
    fun unreadSessionIds(
        namespaceId: String,
        sessions: List<WidgetOverlaySessionSummary>,
    ): Set<String> {
        val bounded = SessionOverlayPolicy.limitCandidates(sessions)
        val snapshot = ensureBaselineAndReadSeen(namespaceId, bounded, primaryFocus = null)
        return bounded
            .asSequence()
            .filter { session ->
                SessionOverlayPolicy.isNewResultMarker(
                    candidate = session.resultMarker,
                    seen = snapshot.resultMarkers[overlaySeenKey(session.kind, session.id)],
                )
            }
            .map { overlaySeenKey(it.kind, it.id) }
            .toSet()
    }

    @Synchronized
    fun markSeen(
        namespaceId: String,
        sessionId: String,
        resultMarker: String,
        kind: String = "session",
    ) {
        val namespace = normalizeNamespace(namespaceId)
        val normalizedSessionId = sessionId.trim()
        val normalizedMarker = resultMarker.trim()
        if (normalizedSessionId.isEmpty() || normalizedMarker.isEmpty()) {
            return
        }

        val storageItemKey = overlaySeenKey(kind, normalizedSessionId)
        if (isSessionKind(kind)) {
            val seen = decodeSeen(store.getString(seenKey(namespace))) ?: linkedMapOf()
            val current = seen[storageItemKey]
            if (current == normalizedMarker ||
                !SessionOverlayPolicy.isNewResultMarker(normalizedMarker, current)
            ) {
                return
            }
            seen.remove(storageItemKey)
            seen[storageItemKey] = normalizedMarker
            trimSeen(seen)
            persistSeen(namespace, seen)
        } else {
            // botgroup / taskbot 写入独立键空间，避免被 Flutter SessionResultSeenStore 整包覆盖抹除。
            val seen = decodeSeen(store.getString(overlayTargetSeenKey(namespace))) ?: linkedMapOf()
            val current = seen[storageItemKey]
            if (current == normalizedMarker ||
                !SessionOverlayPolicy.isNewResultMarker(normalizedMarker, current)
            ) {
                return
            }
            seen.remove(storageItemKey)
            seen[storageItemKey] = normalizedMarker
            trimSeen(seen)
            persistOverlayTargetSeen(namespace, seen)
        }
    }

    /**
     * 独立键空间记录紧急待确认（APPROVAL）事件已读，绝不覆盖普通 resultMarker 键。
     */
    @Synchronized
    fun markUrgentSeen(
        namespaceId: String,
        sessionId: String,
        urgentMarker: String,
        kind: String = "session",
    ) {
        val namespace = normalizeNamespace(namespaceId)
        val normalizedSessionId = sessionId.trim()
        val normalizedMarker = urgentMarker.trim()
        if (normalizedSessionId.isEmpty() || normalizedMarker.isEmpty()) {
            return
        }

        val storageItemKey = overlaySeenKey(kind, normalizedSessionId)
        val seen = decodeSeen(store.getString(urgentSeenKey(namespace))) ?: linkedMapOf()
        if (seen[storageItemKey] == normalizedMarker) {
            return
        }
        seen.remove(storageItemKey)
        seen[storageItemKey] = normalizedMarker
        trimSeen(seen)
        persistUrgentSeen(namespace, seen)
    }

    @Synchronized
    fun markReminderItemSeen(namespaceId: String, item: MascotReminderItem) {
        item.urgentMarker?.takeIf(String::isNotBlank)?.let { marker ->
            markUrgentSeen(namespaceId, item.id, marker, kind = item.kind)
        }
        item.resultMarker?.takeIf(String::isNotBlank)?.let { marker ->
            markSeen(namespaceId, item.id, marker, kind = item.kind)
        }
    }

    @Synchronized
    fun seenResultCount(namespaceId: String): Int {
        return decodeSeen(store.getString(seenKey(normalizeNamespace(namespaceId))))
            ?.size
            ?: 0
    }

    private fun persistSeen(namespace: String, seen: LinkedHashMap<String, String>) {
        trimSeen(seen)
        val json = JSONObject()
        seen.forEach(json::put)
        store.putString(seenKey(namespace), json.toString())
        store.putBoolean(initializedKey(namespace), true)
    }

    private fun persistOverlayTargetSeen(namespace: String, seen: LinkedHashMap<String, String>) {
        trimSeen(seen)
        val json = JSONObject()
        seen.forEach(json::put)
        store.putString(overlayTargetSeenKey(namespace), json.toString())
        store.putBoolean(overlayTargetInitializedKey(namespace), true)
    }

    private fun persistUrgentSeen(namespace: String, seen: LinkedHashMap<String, String>) {
        trimSeen(seen)
        val json = JSONObject()
        seen.forEach(json::put)
        store.putString(urgentSeenKey(namespace), json.toString())
        store.putBoolean(urgentInitializedKey(namespace), true)
    }

    private fun decodeSeen(encoded: String?): LinkedHashMap<String, String>? {
        if (encoded.isNullOrBlank()) {
            return null
        }
        return runCatching {
            val json = JSONObject(encoded)
            val result = linkedMapOf<String, String>()
            val keys = json.keys()
            while (keys.hasNext()) {
                val key = keys.next().trim()
                val value = json.optString(key).trim()
                if (key.isNotEmpty() && value.isNotEmpty()) {
                    result[key] = value
                }
            }
            trimSeen(result)
            result
        }.getOrNull()
    }

    private fun trimSeen(seen: LinkedHashMap<String, String>) {
        while (seen.size > MAX_SEEN_RESULTS) {
            val firstKey = seen.keys.firstOrNull() ?: return
            seen.remove(firstKey)
        }
    }

    private fun normalizeNamespace(namespaceId: String): String {
        return namespaceId.trim().ifEmpty { DEFAULT_NAMESPACE }
    }

    private fun seenKey(namespace: String) = "$SEEN_KEY_PREFIX$namespace"

    private fun initializedKey(namespace: String) = "$INITIALIZED_KEY_PREFIX$namespace"

    private fun overlayTargetSeenKey(namespace: String) = "$OVERLAY_TARGET_SEEN_KEY_PREFIX$namespace"

    private fun overlayTargetInitializedKey(namespace: String) =
        "$OVERLAY_TARGET_INITIALIZED_KEY_PREFIX$namespace"

    private fun urgentSeenKey(namespace: String) = "$URGENT_SEEN_KEY_PREFIX$namespace"

    private fun urgentInitializedKey(namespace: String) = "$URGENT_INITIALIZED_KEY_PREFIX$namespace"

    private fun isSessionKind(kind: String): Boolean {
        val normalized = kind.trim().lowercase()
        return normalized.isEmpty() || normalized == "session"
    }

    companion object {
        const val MAX_SEEN_RESULTS = 24
        const val ENABLED_KEY = "flutter.system_session_overlay_enabled_v1"
        const val DISPLAY_MODE_KEY = "flutter.system_session_overlay_display_mode_v1"
        const val HIDE_DETAILS_KEY = "flutter.system_session_overlay_hide_details_v1"
        const val CHARACTER_KEY = "flutter.system_session_overlay_character_v1"
        const val OVERLAY_SIZE_KEY = "flutter.system_session_overlay_size_v1"
        const val ACTIVE_NAMESPACE_KEY = "flutter.active_gateway_namespace_id_v1"
        private const val PERMISSION_REQUEST_PENDING_KEY =
            "rcodex_system_overlay_permission_pending_v1"
        private const val SIDE_KEY = "rcodex_system_overlay_side_v1"
        private const val VERTICAL_FRACTION_KEY =
            "rcodex_system_overlay_vertical_fraction_v1"
        private const val HORIZONTAL_FRACTION_KEY =
            "rcodex_system_overlay_horizontal_fraction_v1"
        private const val SEEN_KEY_PREFIX = "flutter.session_result_seen_v1:"
        private const val INITIALIZED_KEY_PREFIX =
            "flutter.session_result_seen_initialized_v1:"
        private const val OVERLAY_TARGET_SEEN_KEY_PREFIX = "flutter.overlay_target_seen_v1:"
        private const val OVERLAY_TARGET_INITIALIZED_KEY_PREFIX =
            "flutter.overlay_target_seen_initialized_v1:"
        private const val URGENT_SEEN_KEY_PREFIX = "flutter.session_urgent_seen_v1:"
        private const val URGENT_INITIALIZED_KEY_PREFIX =
            "flutter.session_urgent_seen_initialized_v1:"
        private const val DEFAULT_NAMESPACE = "default"

        fun overlaySeenKey(kind: String, targetId: String): String {
            val normalizedKind = kind.trim().lowercase()
            return if (normalizedKind.isEmpty() || normalizedKind == "session") {
                targetId.trim()
            } else {
                "$normalizedKind:${targetId.trim()}"
            }
        }
    }
}
