package com.learneverything.workbook

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream

class SyncRepository(private val context: Context) {

    val workbooksDir: File
        get() = File(context.filesDir, "workbooks").apply {
            if (!exists()) mkdirs()
        }

    val runtimeDir: File
        get() = File(context.filesDir, "runtime").apply {
            if (!exists()) mkdirs()
        }

    private val metaFile: File
        get() = File(workbooksDir, "books_meta.json")

    private val runtimeMetaFile: File
        get() = File(runtimeDir, "runtime_meta.json")

    fun getWorkbookFile(bookId: String): File = File(workbooksDir, "${sanitizeId(bookId)}.html")

    fun getRuntimeAssetFile(assetName: String): File {
        require(assetName in RUNTIME_ASSET_NAMES) { "Unsupported runtime asset: $assetName" }
        return File(runtimeDir, assetName)
    }

    fun loadRuntimeAssetHashes(): Map<String, String> {
        val file = runtimeMetaFile
        if (!file.isFile) return emptyMap()
        return try {
            val root = JSONObject(file.readText(Charsets.UTF_8))
            val assetsObj = root.optJSONObject("assets") ?: return emptyMap()
            val result = mutableMapOf<String, String>()
            for (name in RUNTIME_ASSET_NAMES) {
                val sha = assetsObj.optString(name, "").lowercase(Locale.US)
                val target = getRuntimeAssetFile(name)
                if (sha.isNotBlank() && target.isFile && target.length() > 0L) {
                    result[name] = sha
                }
            }
            result
        } catch (_: Exception) {
            emptyMap()
        }
    }

    private fun saveRuntimeAssetHashes(hashes: Map<String, String>, version: String) {
        val assetsObj = JSONObject()
        hashes.forEach { (name, sha) ->
            if (name in RUNTIME_ASSET_NAMES && sha.isNotBlank()) {
                assetsObj.put(name, sha.lowercase(Locale.US))
            }
        }
        val root = JSONObject().apply {
            put("version", version)
            put("updatedAtMillis", System.currentTimeMillis())
            put("assets", assetsObj)
        }
        val tmp = File(runtimeDir, "runtime_meta.json.tmp")
        tmp.writeText(root.toString(2), Charsets.UTF_8)
        replaceAtomically(tmp, runtimeMetaFile)
    }

    fun hasSyncedStudioRuntime(): Boolean {
        return STUDIO_RUNTIME_REQUIRED.all { name ->
            val file = getRuntimeAssetFile(name)
            file.isFile && file.length() > 0L
        }
    }

    fun loadLocalBooks(): List<LocalBook> {
        val file = metaFile
        if (!file.isFile) return emptyList()
        return try {
            val arr = JSONArray(file.readText(Charsets.UTF_8))
            val list = mutableListOf<LocalBook>()
            for (i in 0 until arr.length()) {
                val item = LocalBook.fromJson(arr.getJSONObject(i))
                if (item.id.isNotBlank() && getWorkbookFile(item.id).isFile) {
                    list.add(item)
                }
            }
            list
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun saveLocalBooks(books: List<LocalBook>) {
        val arr = JSONArray()
        books.forEach { arr.put(it.toJson()) }
        val tmp = File(workbooksDir, "books_meta.json.tmp")
        tmp.writeText(arr.toString(2), Charsets.UTF_8)
        replaceAtomically(tmp, metaFile)
    }

    private data class RemoteEntry(
        val index: Int,
        val safeId: String,
        val title: String,
        val subject: String,
        val subtitle: String,
        val filename: String,
        val remoteSha: String,
        val remoteContentSha: String,
        val localContentSha: String,
        val remoteSize: Long,
        val gzipSize: Long,
        val cards: Int,
        val storageKey: String,
        val updatedAt: String,
        val downloadUrl: String,
        val targetFile: File,
        val prev: LocalBook?,
        val isUnchanged: Boolean
    )

    private data class PendingRuntimeAsset(
        val name: String,
        val remoteSha: String,
        val downloadUrl: String,
        val targetFile: File
    )

    private suspend fun syncRuntimePatch(
        baseUrl: String,
        runtimePatchObj: JSONObject,
        onProgress: suspend (String) -> Unit
    ): Pair<Int, Long> {
        val assetsObj = runtimePatchObj.optJSONObject("assets") ?: return 0 to 0L
        val existingHashes = loadRuntimeAssetHashes().toMutableMap()
        val pending = mutableListOf<PendingRuntimeAsset>()

        for (name in RUNTIME_ASSET_NAMES) {
            val item = assetsObj.optJSONObject(name) ?: continue
            val remoteSha = item.optString("sha256", "").lowercase(Locale.US)
            val remoteSize = item.optLong("size", 0L)
            val rawPath = item.optString("url", "/runtime/$name")
            val fullUrl = resolveUrl(baseUrl, rawPath)
            val targetFile = getRuntimeAssetFile(name)
            val isUnchanged = targetFile.isFile &&
                targetFile.length() > 0L &&
                remoteSha.isNotBlank() &&
                existingHashes[name].equals(remoteSha, ignoreCase = true) &&
                (remoteSize <= 0L || targetFile.length() == remoteSize)
            if (!isUnchanged) {
                pending.add(
                    PendingRuntimeAsset(
                        name = name,
                        remoteSha = remoteSha,
                        downloadUrl = fullUrl,
                        targetFile = targetFile
                    )
                )
            }
        }

        if (pending.isEmpty()) return 0 to 0L

        onProgress("正在热更工具栏与主题 (${pending.size} 项)...")
        var wireBytes = 0L
        for (asset in pending) {
            val (finalSha, _) = downloadFileWithSha256(
                urlString = asset.downloadUrl,
                targetFile = asset.targetFile,
                expectedSha256 = asset.remoteSha,
                onWireChunk = { delta -> wireBytes += delta.toLong() }
            )
            existingHashes[asset.name] = finalSha
        }
        saveRuntimeAssetHashes(existingHashes, runtimePatchObj.optString("version", ""))
        return pending.size to wireBytes
    }

    private fun resolveUrl(baseUrl: String, rawPath: String): String {
        return if (rawPath.startsWith("http://") || rawPath.startsWith("https://")) {
            rawPath
        } else {
            val slash = if (rawPath.startsWith("/")) "" else "/"
            "$baseUrl$slash$rawPath"
        }
    }

    suspend fun syncFromServer(
        rawServerUrl: String,
        onProgress: suspend (String) -> Unit
    ): SyncResult = withContext(Dispatchers.IO) {
        val baseUrl = normalizeServerUrl(rawServerUrl)
        if (baseUrl.isBlank()) {
            throw IllegalArgumentException("请先输入电脑局域网同步地址（如 http://192.168.1.100:8765）")
        }

        onProgress("正在连接 $baseUrl 获取清单...")
        val manifestText = httpGetText("$baseUrl/api/manifest.json")
        val manifest = JSONObject(manifestText)
        val remoteArray = manifest.optJSONArray("books")
            ?: throw IOException("服务端清单缺少 books 字段")

        val runtimePatchObj = manifest.optJSONObject("runtimePatch")
        val (runtimeUpdatedCount, runtimeWireBytes) = if (runtimePatchObj != null) {
            syncRuntimePatch(baseUrl, runtimePatchObj, onProgress)
        } else {
            0 to 0L
        }
        val studioRuntimeReady = hasSyncedStudioRuntime()

        val existingMap = loadLocalBooks().associateBy { it.id }.toMutableMap()
        val now = System.currentTimeMillis()

        val entries = mutableListOf<RemoteEntry>()
        val seenIds = mutableSetOf<String>()
        for (i in 0 until remoteArray.length()) {
            val obj = remoteArray.getJSONObject(i)
            val safeId = sanitizeId(obj.optString("id", "book-$i"))
            if (!seenIds.add(safeId)) continue
            val title = obj.optString("title", safeId)
            val subject = obj.optString("subject", "离线刷题本")
            val subtitle = obj.optString("subtitle", "")
            val filename = obj.optString("filename", "$safeId.html")
            val remoteSha = obj.optString("sha256", "").lowercase(Locale.US)
            val remoteContentSha = obj.optString("contentSha256", "").lowercase(Locale.US)
            val remoteSize = obj.optLong("size", 0L)
            val gzipSize = obj.optLong("gzipSize", 0L)
            val cards = obj.optInt("cards", 0)
            val storageKey = obj.optString("storageKey", "")
            val updatedAt = obj.optString("updatedAt", "")
            val downloadPath = obj.optString("downloadUrl", "/files/$safeId.html")
            val downloadUrl = resolveUrl(baseUrl, downloadPath)

            val targetFile = getWorkbookFile(safeId)
            val prev = existingMap[safeId]
            val localContentSha = when {
                prev == null || !targetFile.isFile || targetFile.length() <= 0L -> ""
                prev.contentSha256.isNotBlank() -> prev.contentSha256.lowercase(Locale.US)
                remoteContentSha.isNotBlank() && studioRuntimeReady -> computeContentSha256(targetFile)
                else -> ""
            }
            val isUnchanged = if (remoteContentSha.isNotBlank() && studioRuntimeReady) {
                targetFile.isFile &&
                    targetFile.length() > 0L &&
                    prev != null &&
                    localContentSha.equals(remoteContentSha, ignoreCase = true)
            } else {
                targetFile.isFile &&
                    prev != null &&
                    remoteSha.isNotBlank() &&
                    prev.sha256.equals(remoteSha, ignoreCase = true) &&
                    (remoteSize <= 0L || targetFile.length() == remoteSize)
            }

            entries.add(
                RemoteEntry(
                    index = i,
                    safeId = safeId,
                    title = title,
                    subject = subject,
                    subtitle = subtitle,
                    filename = filename,
                    remoteSha = remoteSha,
                    remoteContentSha = remoteContentSha,
                    localContentSha = localContentSha,
                    remoteSize = remoteSize,
                    gzipSize = gzipSize,
                    cards = cards,
                    storageKey = storageKey,
                    updatedAt = updatedAt,
                    downloadUrl = downloadUrl,
                    targetFile = targetFile,
                    prev = prev,
                    isUnchanged = isUnchanged
                )
            )
        }

        val toDownload = entries.filterNot { it.isUnchanged }
        val upToDateCount = entries.size - toDownload.size
        val updatedCount = toDownload.size

        val totalWireBytes = toDownload.sumOf {
            when {
                it.gzipSize > 0L -> it.gzipSize
                it.remoteSize > 0L -> it.remoteSize
                else -> 0L
            }
        }
        val wireBytesDone = AtomicLong(0L)
        val completedDownloads = AtomicInteger(0)
        val lastProgressAt = AtomicLong(0L)
        val singleSubject = toDownload.singleOrNull()?.subject

        if (toDownload.isNotEmpty()) {
            emitDownloadProgress(
                force = true,
                lastProgressAt = lastProgressAt,
                wireBytesDone = wireBytesDone,
                completedDownloads = completedDownloads,
                totalBooks = toDownload.size,
                totalWireBytes = totalWireBytes,
                singleSubject = singleSubject,
                onProgress = onProgress
            )
        }

        val semaphore = Semaphore(permits = 4)
        val downloadedResults: Map<Int, LocalBook> = coroutineScope {
            toDownload.map { item ->
                async(Dispatchers.IO) {
                    semaphore.withPermit {
                        val (finalSha, finalSize) = downloadFileWithSha256(
                            urlString = item.downloadUrl,
                            targetFile = item.targetFile,
                            expectedSha256 = item.remoteSha,
                            onWireChunk = { delta ->
                                wireBytesDone.addAndGet(delta.toLong())
                            },
                            onProgressTick = {
                                emitDownloadProgress(
                                    force = false,
                                    lastProgressAt = lastProgressAt,
                                    wireBytesDone = wireBytesDone,
                                    completedDownloads = completedDownloads,
                                    totalBooks = toDownload.size,
                                    totalWireBytes = totalWireBytes,
                                    singleSubject = singleSubject,
                                    onProgress = onProgress
                                )
                            }
                        )
                        completedDownloads.incrementAndGet()
                        emitDownloadProgress(
                            force = true,
                            lastProgressAt = lastProgressAt,
                            wireBytesDone = wireBytesDone,
                            completedDownloads = completedDownloads,
                            totalBooks = toDownload.size,
                            totalWireBytes = totalWireBytes,
                            singleSubject = singleSubject,
                            onProgress = onProgress
                        )
                        val resolvedContentSha = item.remoteContentSha.ifBlank {
                            computeContentSha256(item.targetFile)
                        }
                        item.index to LocalBook(
                            id = item.safeId,
                            title = item.title,
                            subject = item.subject,
                            subtitle = item.subtitle,
                            filename = item.filename,
                            sha256 = finalSha,
                            size = finalSize,
                            cards = item.cards,
                            storageKey = item.storageKey,
                            updatedAt = item.updatedAt,
                            syncedAtMillis = now,
                            source = "lan",
                            contentSha256 = resolvedContentSha
                        )
                    }
                }
            }.awaitAll().toMap()
        }

        val syncedLanBooks = entries.map { item ->
            existingMap.remove(item.safeId)
            if (item.isUnchanged) {
                LocalBook(
                    id = item.safeId,
                    title = item.title,
                    subject = item.subject,
                    subtitle = item.subtitle,
                    filename = item.filename,
                    sha256 = item.prev!!.sha256,
                    size = item.targetFile.length(),
                    cards = item.cards,
                    storageKey = item.storageKey,
                    updatedAt = item.updatedAt,
                    syncedAtMillis = item.prev.syncedAtMillis,
                    source = "lan",
                    contentSha256 = item.localContentSha.ifBlank { item.remoteContentSha }
                )
            } else {
                downloadedResults.getValue(item.index)
            }
        }

        // Preserve any locally imported HTML books alongside newly synced LAN books
        val preservedLocalBooks = existingMap.values.filter { it.source == "local" }
        val mergedBooks = syncedLanBooks + preservedLocalBooks
        saveLocalBooks(mergedBooks)

        SyncResult(
            updatedCount = updatedCount,
            upToDateCount = upToDateCount,
            totalCount = entries.size,
            books = mergedBooks,
            runtimeUpdatedCount = runtimeUpdatedCount,
            runtimeWireBytes = runtimeWireBytes
        )
    }

    suspend fun importLocalHtml(uri: Uri): LocalBook = withContext(Dispatchers.IO) {
        val displayName = queryDisplayName(uri) ?: "imported_workbook.html"
        val tmpFile = File(workbooksDir, "import_${System.currentTimeMillis()}.tmp")

        val digest = MessageDigest.getInstance("SHA-256")
        var totalBytes = 0L

        try {
            val input = context.contentResolver.openInputStream(uri)
                ?: throw IOException("无法读取所选文件")
            input.use { rawIn ->
                BufferedInputStream(rawIn).use { bis ->
                    BufferedOutputStream(FileOutputStream(tmpFile)).use { bos ->
                        val buffer = ByteArray(16 * 1024)
                        while (true) {
                            val read = bis.read(buffer)
                            if (read <= 0) break
                            digest.update(buffer, 0, read)
                            bos.write(buffer, 0, read)
                            totalBytes += read
                        }
                    }
                }
            }

            val sha256 = digest.digest().joinToString("") { "%02x".format(it) }
            val htmlText = tmpFile.readText(Charsets.UTF_8)

            val existing = loadLocalBooks().toMutableList()
            val matchedByFilename = existing.firstOrNull {
                it.source == "local" && it.filename == displayName
            }
            val bookId = matchedByFilename?.id ?: "local-${sha256.take(8)}"
            val targetFile = getWorkbookFile(bookId)
            replaceAtomically(tmpFile, targetFile)

            val title = extractTagText(REGEX_H1, htmlText)
                ?: extractTagText(REGEX_TITLE, htmlText)
                ?: displayName.removeSuffix(".html").removeSuffix(".htm")
            val subtitle = extractTagText(REGEX_META_DIV, htmlText)
                ?.let { if (it.length > 130) it.take(127) + "..." else it }
                ?: "从平板本地文件导入的离线刷题本"
            val storageKey = REGEX_STORAGE_KEY.find(htmlText)?.groupValues?.getOrNull(1) ?: ""
            val cards = REGEX_DATA_QID.findAll(htmlText).map { it.groupValues[1] }.toSet().size

            val imported = LocalBook(
                id = bookId,
                title = title,
                subject = inferSubject(displayName, title),
                subtitle = subtitle,
                filename = displayName,
                sha256 = sha256,
                size = totalBytes,
                cards = cards,
                storageKey = storageKey,
                updatedAt = "",
                syncedAtMillis = System.currentTimeMillis(),
                source = "local",
                contentSha256 = computeContentSha256(htmlText)
            )

            existing.removeAll { it.id == bookId }
            existing.add(0, imported)
            saveLocalBooks(existing)
            imported
        } catch (e: Exception) {
            if (tmpFile.exists()) tmpFile.delete()
            throw e
        }
    }

    suspend fun deleteBook(bookId: String): List<LocalBook> = withContext(Dispatchers.IO) {
        val safeId = sanitizeId(bookId)
        val file = getWorkbookFile(safeId)
        if (file.exists()) file.delete()
        val remaining = loadLocalBooks().filterNot { it.id == safeId }
        saveLocalBooks(remaining)
        remaining
    }

    suspend fun syncBookState(
        rawServerUrl: String,
        bookId: String,
        mode: String = "merge",
        clientPayloadJson: String? = null,
        connectTimeoutMs: Int = 5000
    ): StateSyncResult = withContext(Dispatchers.IO) {
        val baseUrl = normalizeServerUrl(rawServerUrl)
        if (baseUrl.isBlank()) {
            throw IllegalArgumentException("请先在书架页填入电脑局域网同步地址")
        }
        val safeId = sanitizeId(bookId)
        val bodyObj = JSONObject().apply {
            put("mode", mode)
            put("client", "android-pad")
            if (!clientPayloadJson.isNullOrBlank()) {
                put("payload", JSONObject(clientPayloadJson))
            }
        }
        val responseText = httpPostJson(
            urlString = "$baseUrl/api/state/$safeId/sync",
            jsonBody = bodyObj.toString(),
            connectTimeoutMs = connectTimeoutMs,
            readTimeoutMs = 30000
        )
        val res = JSONObject(responseText)
        if (!res.optBoolean("ok", false)) {
            throw IOException(res.optString("error", "同步服务返回异常"))
        }
        val stats = res.optJSONObject("stats") ?: JSONObject()
        val stateObj = if (res.isNull("state")) null else res.optJSONObject("state")
        StateSyncResult(
            exists = res.optBoolean("exists", stateObj != null),
            mode = res.optString("mode", mode),
            serverChanged = res.optBoolean("serverChanged", false),
            clientNeedsUpdate = res.optBoolean("clientNeedsUpdate", false),
            doneCount = stats.optInt("doneCount", 0),
            wrongCount = stats.optInt("wrongCount", 0),
            inkLayerCount = stats.optInt("inkLayerCount", 0),
            revision = stats.optInt("revision", 0),
            stateJson = stateObj?.toString()
        )
    }

    private suspend fun emitDownloadProgress(
        force: Boolean,
        lastProgressAt: AtomicLong,
        wireBytesDone: AtomicLong,
        completedDownloads: AtomicInteger,
        totalBooks: Int,
        totalWireBytes: Long,
        singleSubject: String?,
        onProgress: suspend (String) -> Unit
    ) {
        val nowMs = System.currentTimeMillis()
        if (!force) {
            val prevMs = lastProgressAt.get()
            if (nowMs - prevMs < 180L || !lastProgressAt.compareAndSet(prevMs, nowMs)) {
                return
            }
        } else {
            lastProgressAt.set(nowMs)
        }
        val doneBytes = wireBytesDone.get()
        val doneBooks = completedDownloads.get()
        val msg = if (totalBooks == 1 && !singleSubject.isNullOrBlank()) {
            if (totalWireBytes > 0L) {
                "正在同步 $singleSubject · ${formatMb(doneBytes)}/${formatMb(totalWireBytes)} MB"
            } else {
                "正在同步 $singleSubject..."
            }
        } else {
            if (totalWireBytes > 0L) {
                "并发同步 ($doneBooks/$totalBooks) · ${formatMb(doneBytes)}/${formatMb(totalWireBytes)} MB"
            } else {
                "并发同步 ($doneBooks/$totalBooks)..."
            }
        }
        onProgress(msg)
    }

    private class CountingInputStream(
        input: InputStream,
        private val onBytesRead: (Int) -> Unit
    ) : FilterInputStream(input) {
        override fun read(): Int {
            val b = super.read()
            if (b != -1) onBytesRead(1)
            return b
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            val count = super.read(b, off, len)
            if (count > 0) onBytesRead(count)
            return count
        }
    }

    private fun openDecodedStream(conn: HttpURLConnection, rawStream: InputStream): InputStream {
        val buffered = BufferedInputStream(rawStream, IO_BUFFER_SIZE)
        return if (conn.contentEncoding.equals("gzip", ignoreCase = true)) {
            GZIPInputStream(buffered, IO_BUFFER_SIZE)
        } else {
            buffered
        }
    }

    private fun gzipCompress(raw: ByteArray): ByteArray {
        val baos = ByteArrayOutputStream(raw.size / 2 + 64)
        GZIPOutputStream(baos).use { gz ->
            gz.write(raw)
        }
        return baos.toByteArray()
    }

    private fun formatMb(bytes: Long): String {
        val mb = bytes.coerceAtLeast(0L) / (1024.0 * 1024.0)
        return String.format(Locale.US, "%.1f", mb)
    }

    private fun httpPostJson(
        urlString: String,
        jsonBody: String,
        connectTimeoutMs: Int,
        readTimeoutMs: Int
    ): String {
        val rawBytes = jsonBody.toByteArray(Charsets.UTF_8)
        var sendBytes = rawBytes
        var useGzipBody = false
        if (rawBytes.size >= 1024) {
            val compressed = gzipCompress(rawBytes)
            if (compressed.size < rawBytes.size) {
                sendBytes = compressed
                useGzipBody = true
            }
        }
        val conn = (URL(urlString).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = connectTimeoutMs
            readTimeout = readTimeoutMs
            useCaches = false
            setFixedLengthStreamingMode(sendBytes.size)
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Accept-Encoding", "gzip")
            setRequestProperty("Connection", "keep-alive")
            if (useGzipBody) {
                setRequestProperty("Content-Encoding", "gzip")
            }
        }
        return try {
            conn.outputStream.use { out ->
                out.write(sendBytes)
                out.flush()
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.let { raw ->
                openDecodedStream(conn, raw).bufferedReader(Charsets.UTF_8).use { it.readText() }
            }.orEmpty()
            if (code !in 200..299) {
                val errMsg = try {
                    JSONObject(text).optString("error", "HTTP $code")
                } catch (_: Exception) {
                    "HTTP $code"
                }
                throw IOException(errMsg)
            }
            text
        } catch (e: Exception) {
            conn.disconnect()
            throw e
        }
    }

    private fun httpGetText(urlString: String): String {
        val conn = (URL(urlString).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 8000
            readTimeout = 20000
            useCaches = false
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Accept-Encoding", "gzip")
            setRequestProperty("Connection", "keep-alive")
        }
        return try {
            val code = conn.responseCode
            if (code !in 200..299) {
                conn.errorStream?.close()
                throw IOException("服务器返回错误状态码 HTTP $code")
            }
            openDecodedStream(conn, conn.inputStream).bufferedReader(Charsets.UTF_8).use { it.readText() }
        } catch (e: Exception) {
            conn.disconnect()
            throw e
        }
    }

    private suspend fun downloadFileWithSha256(
        urlString: String,
        targetFile: File,
        expectedSha256: String,
        onWireChunk: (Int) -> Unit = {},
        onProgressTick: suspend () -> Unit = {}
    ): Pair<String, Long> {
        val tmpFile = File(targetFile.parentFile, "${targetFile.name}.tmp")
        val conn = (URL(urlString).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 10000
            readTimeout = 90000
            useCaches = false
            setRequestProperty("Accept-Encoding", "gzip")
            setRequestProperty("Connection", "keep-alive")
        }
        return try {
            val code = conn.responseCode
            if (code !in 200..299) {
                conn.errorStream?.close()
                throw IOException("下载失败 HTTP $code ($urlString)")
            }
            val digest = MessageDigest.getInstance("SHA-256")
            var totalBytes = 0L
            val countingRaw = CountingInputStream(conn.inputStream, onWireChunk)
            openDecodedStream(conn, countingRaw).use { decodedIn ->
                BufferedOutputStream(FileOutputStream(tmpFile), IO_BUFFER_SIZE).use { bos ->
                    val buffer = ByteArray(IO_BUFFER_SIZE)
                    while (true) {
                        val read = decodedIn.read(buffer)
                        if (read <= 0) break
                        digest.update(buffer, 0, read)
                        bos.write(buffer, 0, read)
                        totalBytes += read
                        onProgressTick()
                    }
                }
            }
            val actualSha = digest.digest().joinToString("") { "%02x".format(it) }
            if (expectedSha256.isNotBlank() && !actualSha.equals(expectedSha256, ignoreCase = true)) {
                tmpFile.delete()
                throw IOException("文件校验失败 (SHA-256 不匹配)")
            }
            replaceAtomically(tmpFile, targetFile)
            actualSha to totalBytes
        } catch (e: Exception) {
            conn.disconnect()
            if (tmpFile.exists()) tmpFile.delete()
            throw e
        }
    }

    private fun replaceAtomically(tmpFile: File, targetFile: File) {
        if (tmpFile.renameTo(targetFile)) return
        if (targetFile.exists() && !targetFile.delete()) {
            throw IOException("无法覆盖旧文件: ${targetFile.name}")
        }
        if (!tmpFile.renameTo(targetFile)) {
            throw IOException("无法写入目标文件: ${targetFile.name}")
        }
    }

    private fun queryDisplayName(uri: Uri): String? {
        return try {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) cursor.getString(0) else null
                }
        } catch (_: Exception) {
            null
        }
    }

    private fun extractTagText(regex: Regex, htmlText: String): String? {
        val raw = regex.find(htmlText)?.groupValues?.getOrNull(1) ?: return null
        val cleaned = raw
            .replace("<br/>", " · ", ignoreCase = true)
            .replace("<br>", " · ", ignoreCase = true)
            .replace(REGEX_HTML_TAG, "")
            .replace("&nbsp;", " ")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace(REGEX_WHITESPACE, " ")
            .trim()
        return cleaned.ifBlank { null }
    }

    private fun inferSubject(filename: String, title: String): String {
        val combined = "$filename $title"
        val isCrash = combined.contains("速通") || combined.contains("Crash", ignoreCase = true)
        val base = when {
            combined.contains("电工电子") || combined.contains("电工实验") -> "电工电子基础实验 A"
            combined.contains("物理实验") -> "大学物理实验（下）"
            combined.contains("模电") || combined.contains("模拟电子") -> "模拟电子线路 A"
            combined.contains("信号") -> "信号与系统 A"
            combined.contains("物理") -> "大学物理（下）"
            else -> {
                val stem = filename.substringBeforeLast('.')
                    .replace(Regex("[-_·\\s]*(专家刷题本|速通刷题本|刷题本|mastery|expert|crash)$", RegexOption.IGNORE_CASE), "")
                    .trim()
                stem.ifBlank { "离线刷题本" }
            }
        }
        return when {
            isCrash && base != "离线刷题本" -> "$base · 速通"
            isCrash -> "考前速通本"
            else -> base
        }
    }

    companion object {
        private const val IO_BUFFER_SIZE = 64 * 1024
        const val STUDIO_CSS_START = "/* === LEARN-EVERYTHING STUDIO UI START === */"
        const val STUDIO_CSS_END = "/* === LEARN-EVERYTHING STUDIO UI END === */"
        const val STUDIO_JS_START = "<!-- === LEARN-EVERYTHING STUDIO ENGINE START === -->"
        const val STUDIO_JS_END = "<!-- === LEARN-EVERYTHING STUDIO ENGINE END === -->"
        val RUNTIME_ASSET_NAMES = setOf(
            "studio.js",
            "studio.css",
            "glass_workbook_theme.css"
        )
        private val STUDIO_RUNTIME_REQUIRED = listOf("studio.js", "studio.css")

        private val REGEX_UNSAFE_ID = Regex("[^a-zA-Z0-9_-]")
        private val REGEX_H1 = Regex("<h1[^>]*>(.*?)</h1>", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
        private val REGEX_TITLE = Regex("<title>(.*?)</title>", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
        private val REGEX_META_DIV = Regex(
            """<div[^>]*class=["'][^"']*\bmeta\b[^"']*["'][^>]*>(.*?)</div>""",
            setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)
        )
        private val REGEX_STORAGE_KEY = Regex("""(?:const|let|var)\s+KEY\s*=\s*['"]([^'"]+)['"]""")
        private val REGEX_DATA_QID = Regex("""data-qid\s*=\s*['"]([^'"]+)['"]""")
        private val REGEX_HTML_TAG = Regex("<[^>]+>")
        private val REGEX_WHITESPACE = Regex("\\s+")

        private fun isAsciiWhitespace(ch: Char): Boolean {
            return ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n'
        }

        fun stripMarkedBlock(text: String, startMarker: String, endMarker: String): String {
            var cur = text
            while (true) {
                var startIdx = cur.indexOf(startMarker)
                if (startIdx < 0) break
                val endIdx = cur.indexOf(endMarker, startIdx + startMarker.length)
                if (endIdx < 0) break
                var afterEnd = endIdx + endMarker.length
                while (startIdx > 0 && isAsciiWhitespace(cur[startIdx - 1])) {
                    startIdx--
                }
                while (afterEnd < cur.length && isAsciiWhitespace(cur[afterEnd])) {
                    afterEnd++
                }
                cur = buildString(cur.length - (afterEnd - startIdx)) {
                    append(cur, 0, startIdx)
                    append(cur, afterEnd, cur.length)
                }
            }
            return cur
        }

        fun computeContentSha256(htmlText: String): String {
            val withoutCss = stripMarkedBlock(htmlText, STUDIO_CSS_START, STUDIO_CSS_END)
            val withoutBoth = stripMarkedBlock(withoutCss, STUDIO_JS_START, STUDIO_JS_END)
            val normalized = withoutBoth.replace("\r\n", "\n")
            val digest = MessageDigest.getInstance("SHA-256")
            return digest.digest(normalized.toByteArray(Charsets.UTF_8))
                .joinToString("") { "%02x".format(it) }
        }

        fun computeContentSha256(file: File): String {
            return try {
                computeContentSha256(file.readText(Charsets.UTF_8))
            } catch (_: Exception) {
                ""
            }
        }

        fun normalizeServerUrl(raw: String): String {
            val trimmed = raw.trim().trimEnd('/')
            if (trimmed.isBlank()) return ""
            return if (trimmed.startsWith("http://", ignoreCase = true) ||
                trimmed.startsWith("https://", ignoreCase = true)
            ) {
                trimmed
            } else {
                "http://$trimmed"
            }
        }

        fun sanitizeId(raw: String): String {
            val cleaned = REGEX_UNSAFE_ID.replace(raw.trim(), "_")
            return cleaned.ifBlank { "workbook" }
        }
    }
}
