package com.learneverything.workbook

import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class LocalBook(
    val id: String,
    val title: String,
    val subject: String,
    val subtitle: String,
    val filename: String,
    val sha256: String,
    val size: Long,
    val cards: Int,
    val storageKey: String,
    val updatedAt: String,
    val syncedAtMillis: Long,
    val source: String, // "lan" or "local"
    val contentSha256: String = ""
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("title", title)
        put("subject", subject)
        put("subtitle", subtitle)
        put("filename", filename)
        put("sha256", sha256)
        put("contentSha256", contentSha256)
        put("size", size)
        put("cards", cards)
        put("storageKey", storageKey)
        put("updatedAt", updatedAt)
        put("syncedAtMillis", syncedAtMillis)
        put("source", source)
    }

    companion object {
        fun fromJson(obj: JSONObject): LocalBook = LocalBook(
            id = obj.optString("id", ""),
            title = obj.optString("title", "未命名刷题本"),
            subject = obj.optString("subject", "离线刷题本"),
            subtitle = obj.optString("subtitle", ""),
            filename = obj.optString("filename", ""),
            sha256 = obj.optString("sha256", ""),
            size = obj.optLong("size", 0L),
            cards = obj.optInt("cards", 0),
            storageKey = obj.optString("storageKey", ""),
            updatedAt = obj.optString("updatedAt", ""),
            syncedAtMillis = obj.optLong("syncedAtMillis", System.currentTimeMillis()),
            source = obj.optString("source", "lan"),
            contentSha256 = obj.optString("contentSha256", "")
        )
    }
}

data class SyncResult(
    val updatedCount: Int,
    val upToDateCount: Int,
    val totalCount: Int,
    val books: List<LocalBook>,
    val runtimeUpdatedCount: Int = 0,
    val runtimeWireBytes: Long = 0L
)

data class StateSyncResult(
    val exists: Boolean,
    val mode: String,
    val serverChanged: Boolean,
    val clientNeedsUpdate: Boolean,
    val doneCount: Int,
    val wrongCount: Int,
    val inkLayerCount: Int,
    val revision: Int,
    val stateJson: String?
)

object BookFormatters {
    fun formatSize(bytes: Long): String {
        return when {
            bytes >= 1024L * 1024L -> String.format(Locale.US, "%.2f MB", bytes / (1024.0 * 1024.0))
            bytes >= 1024L -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
            else -> "$bytes B"
        }
    }

    fun formatSyncTime(millis: Long): String {
        if (millis <= 0L) return ""
        val fmt = SimpleDateFormat("MM-dd HH:mm", Locale.getDefault())
        return fmt.format(Date(millis))
    }
}
