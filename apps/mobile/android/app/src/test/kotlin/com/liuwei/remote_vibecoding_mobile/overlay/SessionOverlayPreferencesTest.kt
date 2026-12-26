package com.liuwei.remote_vibecoding_mobile.overlay

import com.liuwei.remote_vibecoding_mobile.widget.WidgetOverlaySessionSummary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionOverlayPreferencesTest {
    @Test
    fun `first summary becomes baseline and later result is unread`() {
        val preferences = SessionOverlayPreferences(InMemoryOverlayPreferenceStore())
        val baseline = listOf(session("s1", "completed:2026-07-28T10:00:00.000Z"))

        assertTrue(preferences.unreadSessionIds("space-a", baseline).isEmpty())

        val updated = listOf(session("s1", "completed:2026-07-28T11:00:00.000Z"))
        assertEquals(setOf("s1"), preferences.unreadSessionIds("space-a", updated))

        preferences.markSeen("space-a", "s1", updated.single().resultMarker.orEmpty())
        assertTrue(preferences.unreadSessionIds("space-a", updated).isEmpty())
    }

    @Test
    fun `seen results are isolated by namespace and capped`() {
        val store = InMemoryOverlayPreferenceStore()
        val preferences = SessionOverlayPreferences(store)

        preferences.unreadSessionIds("space-a", emptyList())
        preferences.unreadSessionIds("space-b", emptyList())
        repeat(30) { index ->
            preferences.markSeen(
                namespaceId = "space-a",
                sessionId = "session-$index",
                resultMarker = "completed:2026-07-28T${index.toString().padStart(2, '0')}:00:00.000Z",
            )
        }

        assertEquals(24, preferences.seenResultCount("space-a"))
        assertEquals(0, preferences.seenResultCount("space-b"))
    }

    @Test
    fun `overlay toggle and placement persist independently`() {
        val store = InMemoryOverlayPreferenceStore()
        val preferences = SessionOverlayPreferences(store)

        assertFalse(preferences.isEnabled())
        preferences.setEnabled(true)
        preferences.savePlacement(
            SessionOverlayPlacement(
                side = SessionOverlaySide.LEFT,
                verticalFraction = 0.72f,
            ),
        )

        val restored = SessionOverlayPreferences(store)
        assertTrue(restored.isEnabled())
        assertEquals(SessionOverlaySide.LEFT, restored.loadPlacement().side)
        assertEquals(0.72f, restored.loadPlacement().verticalFraction)
    }

    @Test
    fun `seen keys isolate by target kind while preserving legacy session key`() {
        val store = InMemoryOverlayPreferenceStore()
        val preferences = SessionOverlayPreferences(store)
        val groupItem = WidgetOverlaySessionSummary(
            id = "shared-1",
            title = "协作群",
            status = "completed",
            lastActivityAt = "2026-12-09T08:00:00Z",
            resultMarker = "botgroup:2026-12-09T08:00:00Z",
            kind = "botgroup",
            summary = "最新群发言",
        )
        val sessionItem = WidgetOverlaySessionSummary(
            id = "shared-1",
            title = "普通会话",
            status = "completed",
            lastActivityAt = "2026-12-09T08:01:00Z",
            resultMarker = "completed:2026-12-09T08:01:00Z",
            kind = "session",
        )

        assertTrue(preferences.unreadSessionIds("space-a", listOf(groupItem, sessionItem)).isEmpty())

        val nextGroup = groupItem.copy(resultMarker = "botgroup:2026-12-09T09:00:00Z")
        val nextSession = sessionItem.copy(resultMarker = "completed:2026-12-09T09:01:00Z")
        assertEquals(
            setOf("botgroup:shared-1", "shared-1"),
            preferences.unreadSessionIds("space-a", listOf(nextGroup, nextSession)),
        )

        preferences.markSeen("space-a", "shared-1", nextGroup.resultMarker.orEmpty(), kind = "botgroup")
        assertEquals(
            setOf("shared-1"),
            preferences.unreadSessionIds("space-a", listOf(nextGroup, nextSession)),
        )
    }

    @Test
    fun `displayMode, hideDetails, and urgentSeen persist independently without polluting resultMarker`() {
        val store = InMemoryOverlayPreferenceStore()
        val preferences = SessionOverlayPreferences(store)

        assertEquals(MascotDisplayMode.POPUP, preferences.getDisplayMode())
        assertFalse(preferences.isHideDetails())

        preferences.setDisplayMode(MascotDisplayMode.DOCKED)
        preferences.setHideDetails(true)

        val restored = SessionOverlayPreferences(store)
        assertEquals(MascotDisplayMode.DOCKED, restored.getDisplayMode())
        assertTrue(restored.isHideDetails())

        val baseline = listOf(
            WidgetOverlaySessionSummary(
                id = "g1",
                title = "产品群",
                status = "completed",
                lastActivityAt = "2026-12-25T10:00:00Z",
                resultMarker = "botgroup:2026-12-25T10:00:00Z",
                kind = "botgroup",
            ),
        )
        restored.ensureBaselineAndReadSeen("space-a", baseline)
        restored.markUrgentSeen("space-a", "g1", "urgent:请拍板", kind = "botgroup")

        val afterUrgent = restored.ensureBaselineAndReadSeen("space-a", baseline)
        assertEquals("botgroup:2026-12-25T10:00:00Z", afterUrgent.resultMarkers["botgroup:g1"])
        assertEquals("urgent:请拍板", afterUrgent.urgentMarkers["botgroup:g1"])
    }

    @Test
    fun `flutter session seen overwrite cannot erase native botgroup or taskbot seen keys`() {
        val store = InMemoryOverlayPreferenceStore()
        val preferences = SessionOverlayPreferences(store)
        val group = WidgetOverlaySessionSummary(
            id = "g1",
            title = "产品群",
            status = "completed",
            lastActivityAt = "2026-12-25T10:00:00Z",
            resultMarker = "botgroup:2026-12-25T10:00:00Z",
            kind = "botgroup",
        )
        val sessionItem = session("s1", "completed:2026-12-25T10:00:00Z")

        preferences.ensureBaselineAndReadSeen("space-a", listOf(group, sessionItem))
        val updatedGroup = group.copy(resultMarker = "botgroup:2026-12-25T11:00:00Z")
        preferences.markSeen("space-a", "g1", updatedGroup.resultMarker!!, kind = "botgroup")

        // 模拟旧版 Flutter SessionResultSeenStore 整包覆盖普通会话已读键
        store.putString(
            "flutter.session_result_seen_v1:space-a",
            """{"s1":"completed:2026-12-25T11:30:00Z"}""",
        )

        val unread = preferences.unreadSessionIds("space-a", listOf(updatedGroup, sessionItem))
        assertTrue("botgroup:g1 已读状态不应被普通会话覆盖抹除", unread.isEmpty())
    }

    @Test
    fun `character preference persists and unknown storage falls back to classic`() {
        val store = InMemoryOverlayPreferenceStore()
        val preferences = SessionOverlayPreferences(store)

        assertEquals(MascotCharacter.CLASSIC, preferences.getCharacter())
        preferences.setCharacter(MascotCharacter.FOX)
        assertEquals(MascotCharacter.FOX, SessionOverlayPreferences(store).getCharacter())

        store.putString(SessionOverlayPreferences.CHARACTER_KEY, "corrupted-id")
        assertEquals(MascotCharacter.CLASSIC, SessionOverlayPreferences(store).getCharacter())
    }

    @Test
    fun `overlay size preference persists and unknown storage falls back to standard`() {
        val store = InMemoryOverlayPreferenceStore()
        val preferences = SessionOverlayPreferences(store)

        assertEquals(MascotOverlaySize.STANDARD, preferences.getOverlaySize())
        preferences.setOverlaySize(MascotOverlaySize.LARGE)
        assertEquals(MascotOverlaySize.LARGE, SessionOverlayPreferences(store).getOverlaySize())
        preferences.setOverlaySize(MascotOverlaySize.SMALL)
        assertEquals(MascotOverlaySize.SMALL, SessionOverlayPreferences(store).getOverlaySize())

        store.putString(SessionOverlayPreferences.OVERLAY_SIZE_KEY, "corrupted-size")
        assertEquals(MascotOverlaySize.STANDARD, SessionOverlayPreferences(store).getOverlaySize())
    }

    @Test
    fun `placement persists free horizontal fraction and migrates legacy side smoothly`() {
        val store = InMemoryOverlayPreferenceStore()
        val preferences = SessionOverlayPreferences(store)

        // 默认右侧停靠
        assertEquals(1.0f, preferences.loadPlacement().horizontalFraction, 0.001f)

        // 保存屏幕中段自由位置（不吸附左右边）
        preferences.savePlacement(
            SessionOverlayPlacement(
                side = SessionOverlaySide.LEFT,
                verticalFraction = 0.45f,
                horizontalFraction = 0.38f,
            ),
        )
        val loaded = SessionOverlayPreferences(store).loadPlacement()
        assertEquals(SessionOverlaySide.LEFT, loaded.side)
        assertEquals(0.45f, loaded.verticalFraction, 0.001f)
        assertEquals(0.38f, loaded.horizontalFraction, 0.001f)
    }

    private fun session(id: String, marker: String) = WidgetOverlaySessionSummary(
        id = id,
        title = "任务 $id",
        status = "completed",
        lastActivityAt = marker.substringAfter(':'),
        resultMarker = marker,
    )
}

private class InMemoryOverlayPreferenceStore : SessionOverlayPreferenceStore {
    private val values = linkedMapOf<String, Any>()

    override fun getBoolean(key: String, defaultValue: Boolean): Boolean {
        return values[key] as? Boolean ?: defaultValue
    }

    override fun getString(key: String): String? = values[key] as? String

    override fun putBoolean(key: String, value: Boolean) {
        values[key] = value
    }

    override fun putString(key: String, value: String) {
        values[key] = value
    }

    override fun remove(key: String) {
        values.remove(key)
    }
}
