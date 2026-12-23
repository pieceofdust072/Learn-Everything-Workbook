package com.learneverything.workbook

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

class WorkbookActivity : AppCompatActivity() {

    private val uiScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var repository: SyncRepository

    private lateinit var workbookRoot: View
    private lateinit var topBar: LinearLayout
    private lateinit var topBarDivider: View
    private lateinit var btnBackShelf: TextView
    private lateinit var tvWorkbookTitle: TextView
    private lateinit var btnReload: TextView
    private lateinit var btnToggleImmersive: TextView
    private lateinit var btnShowTopBar: TextView
    private lateinit var btnSyncState: TextView
    private lateinit var webProgressBar: ProgressBar
    private lateinit var webView: WebView

    private var currentBookId: String = ""
    private var initialDarkMode: Boolean = false
    private var fileChooserCallback: android.webkit.ValueCallback<Array<Uri>>? = null
    private var pendingExportJson: String? = null
    private var isTopBarHidden = false
    private var isPageLoaded = false
    private var isStateSyncing = false
    private var isExiting = false

    private val pendingExports = ConcurrentHashMap<String, CompletableDeferred<String?>>()
    private val pendingApplies = ConcurrentHashMap<String, CompletableDeferred<Boolean>>()
    private val pendingPayloads = ConcurrentHashMap<String, String>()

    private val openBackupFileLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        val cb = fileChooserCallback
        fileChooserCallback = null
        if (cb != null) {
            cb.onReceiveValue(if (uri != null) arrayOf(uri) else null)
        }
    }

    private val createBackupFileLauncher = registerForActivityResult(
        ActivityResultContracts.CreateDocument("application/json")
    ) { uri ->
        val payload = pendingExportJson
        pendingExportJson = null
        if (uri == null || payload == null) return@registerForActivityResult

        uiScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    contentResolver.openOutputStream(uri)?.use { out ->
                        out.write(payload.toByteArray(Charsets.UTF_8))
                        out.flush()
                    } ?: throw IllegalStateException("无法打开保存路径")
                }
                Toast.makeText(this@WorkbookActivity, "✅ 完整备份已保存到本地", Toast.LENGTH_SHORT).show()
            } catch (e: Exception) {
                Toast.makeText(
                    this@WorkbookActivity,
                    "❌ 备份保存失败：${e.message ?: "未知错误"}",
                    Toast.LENGTH_LONG
                ).show()
            }
        }
    }

    inner class AndroidBackupBridge {
        @JavascriptInterface
        fun saveBackupFile(fileName: String?, content: String?) {
            if (content.isNullOrEmpty()) return
            val safeName = if (fileName.isNullOrBlank()) {
                "learn_everything_backup.json"
            } else {
                fileName.trim()
            }
            runOnUiThread {
                pendingExportJson = content
                createBackupFileLauncher.launch(safeName)
            }
        }
    }

    inner class AndroidSyncBridge {
        @JavascriptInterface
        fun onStateExported(requestId: String?, payloadJson: String?) {
            val id = requestId ?: return
            pendingExports.remove(id)?.complete(payloadJson?.takeIf { it.isNotBlank() })
        }

        @JavascriptInterface
        fun onStateApplied(requestId: String?, ok: Boolean) {
            val id = requestId ?: return
            pendingApplies.remove(id)?.complete(ok)
        }

        @JavascriptInterface
        fun consumePayload(token: String?): String {
            if (token.isNullOrBlank()) return ""
            return pendingPayloads.remove(token).orEmpty()
        }
    }

    inner class AndroidThemeBridge {
        @JavascriptInterface
        fun onThemeChanged(isDark: Boolean) {
            runOnUiThread {
                applyChromeTheme(isDark)
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        setContentView(R.layout.activity_workbook)

        configureSystemBars()

        val bookId = SyncRepository.sanitizeId(intent.getStringExtra(EXTRA_BOOK_ID).orEmpty())
        val bookTitle = BookAdapter.compactTitle(
            intent.getStringExtra(EXTRA_BOOK_TITLE).orEmpty().ifBlank { bookId }
        )
        currentBookId = bookId
        repository = SyncRepository(this)

        val workbooksDir = File(filesDir, "workbooks").apply {
            if (!exists()) mkdirs()
        }
        val targetFile = File(workbooksDir, "$bookId.html")
        if (!targetFile.isFile) {
            Toast.makeText(this, "未找到刷题本文件，请返回书架重新同步", Toast.LENGTH_LONG).show()
            finish()
            return
        }

        workbookRoot = findViewById(R.id.workbookRoot)
        topBar = findViewById(R.id.topBar)
        topBarDivider = findViewById(R.id.topBarDivider)
        btnShowTopBar = findViewById(R.id.btnShowTopBar)
        btnSyncState = findViewById(R.id.btnSyncState)
        webProgressBar = findViewById(R.id.webProgressBar)
        webView = findViewById(R.id.webView)

        btnBackShelf = findViewById(R.id.btnBackShelf)
        tvWorkbookTitle = findViewById(R.id.tvWorkbookTitle)
        btnReload = findViewById(R.id.btnReload)
        btnToggleImmersive = findViewById(R.id.btnToggleImmersive)

        tvWorkbookTitle.text = bookTitle
        initialDarkMode = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES

        ViewCompat.setOnApplyWindowInsetsListener(workbookRoot) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        btnBackShelf.setOnClickListener { exitWorkbookGracefully() }
        btnSyncState.setOnClickListener { runStateSync("merge") }
        btnSyncState.setOnLongClickListener {
            showSyncOptionsDialog()
            true
        }
        btnReload.setOnClickListener { webView.reload() }
        btnToggleImmersive.setOnClickListener { setTopBarHidden(true) }
        btnShowTopBar.setOnClickListener { setTopBarHidden(false) }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler(
                "/workbooks/",
                WebViewAssetLoader.InternalStoragePathHandler(this, workbooksDir)
            )
            .addPathHandler(
                "/assets/",
                WebViewAssetLoader.AssetsPathHandler(this)
            )
            .build()

        // Match native canvas color BEFORE first paint to eliminate white flash in dark mode
        webView.setBackgroundColor(ContextCompat.getColor(this, R.color.paper_bg))
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        webView.isHorizontalScrollBarEnabled = false
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            useWideViewPort = true
            loadWithOverviewMode = true
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
        }

        webView.addJavascriptInterface(AndroidBackupBridge(), "AndroidBackup")
        webView.addJavascriptInterface(AndroidSyncBridge(), "AndroidSync")
        webView.addJavascriptInterface(AndroidThemeBridge(), "AndroidTheme")

        val expectedWorkbookPath = "/workbooks/$bookId.html"
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                val reqUrl = request.url
                if (reqUrl.host == "appassets.androidplatform.net") {
                    val reqPath = reqUrl.path.orEmpty()
                    if (reqPath == expectedWorkbookPath) {
                        return buildThemedWorkbookResponse(targetFile, initialDarkMode)
                    }
                    if (reqPath.startsWith("/runtime/")) {
                        return buildRuntimeAssetResponse(reqPath)
                    }
                }
                return assetLoader.shouldInterceptRequest(reqUrl)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val uri = request.url ?: return false
                if (isInternalWorkbookUri(uri)) {
                    return false
                }
                openExternalUri(uri)
                return true
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                isPageLoaded = true
                webProgressBar.visibility = View.GONE
                injectAndroidBackupHook(view)
                injectAndroidStateSyncBridge(view)
                injectAndroidThemeObserver(view)
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (newProgress in 1..99) {
                    webProgressBar.visibility = View.VISIBLE
                    webProgressBar.progress = newProgress
                } else {
                    webProgressBar.visibility = View.GONE
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: android.webkit.ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileChooserCallback?.onReceiveValue(null)
                fileChooserCallback = filePathCallback
                return try {
                    openBackupFileLauncher.launch(arrayOf("application/json", "text/plain", "*/*"))
                    true
                } catch (_: Exception) {
                    fileChooserCallback = null
                    false
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(BACK_CLOSE_MODAL_JS) { rawResult ->
                    val handled = rawResult != null && rawResult.contains("closed")
                    if (!handled) {
                        if (webView.canGoBack()) {
                            webView.goBack()
                        } else {
                            exitWorkbookGracefully()
                        }
                    }
                }
            }
        })

        // Permanent fixed HTTPS origin guarantees localStorage & IndexedDB persist across updates
        val permanentUrl = "https://appassets.androidplatform.net/workbooks/$bookId.html"
        webView.loadUrl(permanentUrl)
    }

    override fun onPause() {
        super.onPause()
        webView.onPause()
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
    }

    override fun onDestroy() {
        fileChooserCallback?.onReceiveValue(null)
        fileChooserCallback = null
        pendingExports.values.forEach { it.cancel() }
        pendingExports.clear()
        pendingApplies.values.forEach { it.cancel() }
        pendingApplies.clear()
        pendingPayloads.clear()
        uiScope.cancel()
        webView.removeJavascriptInterface("AndroidBackup")
        webView.removeJavascriptInterface("AndroidSync")
        webView.removeJavascriptInterface("AndroidTheme")
        webView.destroy()
        super.onDestroy()
    }

    private fun getSavedServerUrl(): String {
        val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        return SyncRepository.normalizeServerUrl(
            prefs.getString(KEY_SERVER_URL, "").orEmpty()
        )
    }

    private fun isAutoBackupOnExitEnabled(): Boolean {
        val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        return prefs.getBoolean(KEY_AUTO_BACKUP_ON_EXIT, true)
    }

    private fun setAutoBackupOnExitEnabled(enabled: Boolean) {
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_AUTO_BACKUP_ON_EXIT, enabled)
            .apply()
    }

    private fun setSyncBusy(busy: Boolean) {
        isStateSyncing = busy
        btnSyncState.isEnabled = !busy
        btnSyncState.alpha = if (busy) 0.6f else 1f
        btnSyncState.setText(if (busy) R.string.btn_sync_icon_busy else R.string.btn_sync_icon)
    }

    private suspend fun exportStateFromWebView(timeoutMs: Long = 5000L): String? {
        if (!isPageLoaded) return null
        val reqId = UUID.randomUUID().toString()
        val deferred = CompletableDeferred<String?>()
        pendingExports[reqId] = deferred
        val quotedId = JSONObject.quote(reqId)
        webView.evaluateJavascript(
            "window.__leExportBookState && window.__leExportBookState($quotedId);",
            null
        )
        val result = withTimeoutOrNull(timeoutMs) { deferred.await() }
        pendingExports.remove(reqId)
        return result
    }

    private suspend fun applyStateToWebView(
        stateJson: String,
        replaceExisting: Boolean,
        timeoutMs: Long = 8000L
    ): Boolean {
        if (!isPageLoaded) return false
        val reqId = UUID.randomUUID().toString()
        val token = UUID.randomUUID().toString()
        val deferred = CompletableDeferred<Boolean>()
        pendingApplies[reqId] = deferred
        pendingPayloads[token] = stateJson
        val quotedId = JSONObject.quote(reqId)
        val quotedToken = JSONObject.quote(token)
        webView.evaluateJavascript(
            "window.__leApplyBookState && window.__leApplyBookState($quotedId, $quotedToken, $replaceExisting);",
            null
        )
        val ok = withTimeoutOrNull(timeoutMs) { deferred.await() } ?: false
        pendingApplies.remove(reqId)
        pendingPayloads.remove(token)
        return ok
    }

    private fun showSyncOptionsDialog() {
        if (isStateSyncing) return
        val autoExit = isAutoBackupOnExitEnabled()
        val items = arrayOf(
            "🔄 智能按题合并（推荐，自动留快照）",
            "⬆️ 用平板覆盖电脑枢纽（自动留快照）",
            "⬇️ 用电脑枢纽覆盖平板",
            if (autoExit) "☑️ 退出刷题页时静默备份（已开启）" else "⬜ 退出刷题页时静默备份（已关闭）"
        )
        AlertDialog.Builder(this)
            .setTitle("多端进度与手写同步")
            .setItems(items) { _, which ->
                when (which) {
                    0 -> runStateSync("merge")
                    1 -> confirmExplicitSync(
                        title = "覆盖电脑同步枢纽？",
                        message = "将用当前平板的进度、错因与手写覆盖电脑枢纽（电脑端会自动保留历史快照）。",
                        mode = "push"
                    )
                    2 -> confirmExplicitSync(
                        title = "覆盖当前平板进度？",
                        message = "将用电脑枢纽保存的数据覆盖当前平板的进度、错因与手写笔迹。",
                        mode = "pull"
                    )
                    3 -> {
                        val next = !autoExit
                        setAutoBackupOnExitEnabled(next)
                        Toast.makeText(
                            this,
                            if (next) "✅ 已开启退出刷题页静默备份" else "已关闭退出刷题页静默备份",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }
            }
            .setNegativeButton("取消", null)
            .show()
    }

    private fun confirmExplicitSync(title: String, message: String, mode: String) {
        AlertDialog.Builder(this)
            .setTitle(title)
            .setMessage(message)
            .setPositiveButton("确认同步") { _, _ -> runStateSync(mode) }
            .setNegativeButton("取消", null)
            .show()
    }

    private fun runStateSync(mode: String) {
        if (isStateSyncing) return
        if (!isPageLoaded) {
            Toast.makeText(this, "页面正在加载，请稍候再同步", Toast.LENGTH_SHORT).show()
            return
        }
        val serverUrl = getSavedServerUrl()
        if (serverUrl.isBlank()) {
            Toast.makeText(this, "请先返回书架填入电脑局域网同步地址", Toast.LENGTH_LONG).show()
            return
        }

        setSyncBusy(true)
        uiScope.launch {
            try {
                val localJson = exportStateFromWebView()
                    ?: throw IllegalStateException("读取本地刷题进度超时")
                val result = repository.syncBookState(
                    rawServerUrl = serverUrl,
                    bookId = currentBookId,
                    mode = mode,
                    clientPayloadJson = localJson,
                    connectTimeoutMs = 4500
                )

                if (!result.exists || result.stateJson.isNullOrBlank()) {
                    Toast.makeText(
                        this@WorkbookActivity,
                        "电脑同步枢纽暂无此书历史进度，请先点一次智能合并上传",
                        Toast.LENGTH_LONG
                    ).show()
                    return@launch
                }

                val summary =
                    "完成 ${result.doneCount} 题 · 错题 ${result.wrongCount} · 手写 ${result.inkLayerCount} 处 (rev ${result.revision})"

                if (mode == "pull" || result.clientNeedsUpdate) {
                    val applied = applyStateToWebView(
                        stateJson = result.stateJson,
                        replaceExisting = (mode == "pull")
                    )
                    if (!applied) {
                        throw IllegalStateException("写入合并后的笔迹数据失败")
                    }
                    Toast.makeText(
                        this@WorkbookActivity,
                        "✅ 已合并最新进度：$summary",
                        Toast.LENGTH_SHORT
                    ).show()
                    webView.reload()
                } else {
                    Toast.makeText(
                        this@WorkbookActivity,
                        "✅ 已同步到电脑枢纽：$summary",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            } catch (e: Exception) {
                val detail = e.message?.takeIf { it.isNotBlank() } ?: "无法连接电脑同步服务"
                Toast.makeText(
                    this@WorkbookActivity,
                    "⚠️ 进度同步未完成（离线刷题不受影响）：$detail",
                    Toast.LENGTH_LONG
                ).show()
            } finally {
                setSyncBusy(false)
            }
        }
    }

    private fun exitWorkbookGracefully() {
        if (isExiting) return
        val serverUrl = getSavedServerUrl()
        if (!isPageLoaded || serverUrl.isBlank() || !isAutoBackupOnExitEnabled()) {
            finish()
            return
        }
        isExiting = true
        val appCtx = applicationContext
        val bookId = currentBookId
        uiScope.launch {
            val snapshot = try {
                exportStateFromWebView(timeoutMs = 350L)
            } catch (_: Exception) {
                null
            }
            if (!snapshot.isNullOrBlank()) {
                bgBackupScope.launch {
                    runCatching {
                        SyncRepository(appCtx).syncBookState(
                            rawServerUrl = serverUrl,
                            bookId = bookId,
                            mode = "merge",
                            clientPayloadJson = snapshot,
                            connectTimeoutMs = 2500
                        )
                    }
                }
            }
            finish()
        }
    }

    private fun setTopBarHidden(hidden: Boolean) {
        isTopBarHidden = hidden
        val barVis = if (hidden) View.GONE else View.VISIBLE
        topBar.visibility = barVis
        topBarDivider.visibility = barVis
        btnShowTopBar.visibility = if (hidden) View.VISIBLE else View.GONE
    }

    private fun configureSystemBars() {
        val isNight = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = !isNight
        controller.isAppearanceLightNavigationBars = !isNight
    }

    private fun injectAndroidBackupHook(view: WebView) {
        view.evaluateJavascript(ANDROID_BACKUP_HOOK_JS, null)
    }

    private fun injectAndroidStateSyncBridge(view: WebView) {
        view.evaluateJavascript(ANDROID_STATE_SYNC_JS, null)
    }

    private fun injectAndroidThemeObserver(view: WebView) {
        view.evaluateJavascript(ANDROID_THEME_OBSERVER_JS, null)
    }

    private fun applyChromeTheme(isDark: Boolean) {
        val bg = if (isDark) Color.parseColor("#121513") else Color.parseColor("#EDE5D6")
        val barBg = if (isDark) Color.parseColor("#1C211E") else Color.parseColor("#FBF8F1")
        val divider = if (isDark) Color.parseColor("#2F3833") else Color.parseColor("#DCD2BF")
        val ink = if (isDark) Color.parseColor("#EAE4D7") else Color.parseColor("#221E18")
        val accent = if (isDark) Color.parseColor("#52C9B2") else Color.parseColor("#145349")
        val onPrimary = if (isDark) Color.parseColor("#F2EFE7") else Color.parseColor("#FBF8F1")

        workbookRoot.setBackgroundColor(bg)
        webView.setBackgroundColor(bg)
        topBar.setBackgroundColor(barBg)
        topBarDivider.setBackgroundColor(divider)
        tvWorkbookTitle.setTextColor(ink)
        btnBackShelf.setTextColor(ink)
        btnReload.setTextColor(ink)
        btnToggleImmersive.setTextColor(ink)
        btnSyncState.setTextColor(onPrimary)
        btnShowTopBar.setTextColor(accent)

        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = !isDark
        controller.isAppearanceLightNavigationBars = !isDark
    }

    private fun buildRuntimeAssetResponse(reqPath: String): WebResourceResponse? {
        val assetName = reqPath.removePrefix("/runtime/")
        if (assetName !in SyncRepository.RUNTIME_ASSET_NAMES) return null
        val assetFile = repository.getRuntimeAssetFile(assetName)
        if (!assetFile.isFile || assetFile.length() <= 0L) return null
        val mimeType = if (assetName.endsWith(".js")) "application/javascript" else "text/css"
        return try {
            WebResourceResponse(
                mimeType,
                "UTF-8",
                200,
                "OK",
                mapOf("Cache-Control" to "no-store, no-cache, must-revalidate"),
                FileInputStream(assetFile)
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun buildThemedWorkbookResponse(targetFile: File, isDark: Boolean): WebResourceResponse? {
        return try {
            val rawHtml = targetFile.readText(Charsets.UTF_8)
            val themeAttr = if (isDark) "dark" else "light"
            val bgHex = if (isDark) "#121513" else "#ede5d6"
            val inkHex = if (isDark) "#eae4d7" else "#221e18"

            val htmlMatch = REGEX_HTML_OPEN.find(rawHtml)
            var patched = if (htmlMatch != null) {
                val attrs = htmlMatch.groupValues[1]
                rawHtml.replaceRange(
                    htmlMatch.range,
                    "<html data-theme=\"$themeAttr\" class=\"le-native-app\"$attrs>"
                )
            } else {
                rawHtml
            }

            val runtimeHashes = repository.loadRuntimeAssetHashes()
            val studioCssFile = repository.getRuntimeAssetFile("studio.css")
            val studioJsFile = repository.getRuntimeAssetFile("studio.js")
            val themeCssFile = repository.getRuntimeAssetFile("glass_workbook_theme.css")

            var studioCssLink = ""
            if (studioCssFile.isFile && studioCssFile.length() > 0L &&
                patched.contains(SyncRepository.STUDIO_CSS_START) &&
                patched.contains(SyncRepository.STUDIO_CSS_END)
            ) {
                patched = SyncRepository.stripMarkedBlock(
                    patched,
                    SyncRepository.STUDIO_CSS_START,
                    SyncRepository.STUDIO_CSS_END
                )
                val ver = runtimeHashes["studio.css"].orEmpty().take(12)
                    .ifBlank { studioCssFile.lastModified().toString() }
                studioCssLink = "<link rel=\"stylesheet\" href=\"/runtime/studio.css?v=$ver\">\n"
            }

            var studioJsTag = ""
            if (studioJsFile.isFile && studioJsFile.length() > 0L &&
                patched.contains(SyncRepository.STUDIO_JS_START) &&
                patched.contains(SyncRepository.STUDIO_JS_END)
            ) {
                patched = SyncRepository.stripMarkedBlock(
                    patched,
                    SyncRepository.STUDIO_JS_START,
                    SyncRepository.STUDIO_JS_END
                )
                val ver = runtimeHashes["studio.js"].orEmpty().take(12)
                    .ifBlank { studioJsFile.lastModified().toString() }
                studioJsTag = "\n<script src=\"/runtime/studio.js?v=$ver\"></script>\n"
            }

            val earlyBootSnippet = """
                <style id="le-frame0-bg">html,body{background:$bgHex!important;color:$inkHex!important;}</style>
                <script>(function(){try{var k='learn_everything_studio_prefs_v2';var p=JSON.parse(localStorage.getItem(k)||'{}')||{};p.dark=$isDark;localStorage.setItem(k,JSON.stringify(p));}catch(e){}document.documentElement.setAttribute('data-theme','$themeAttr');document.documentElement.classList.add('le-native-app');})();</script>
            """.trimIndent()

            val headOpenMatch = REGEX_HEAD_OPEN.find(patched)
            if (headOpenMatch != null) {
                val pos = headOpenMatch.range.last + 1
                patched = patched.substring(0, pos) + "\n" + earlyBootSnippet + "\n" + patched.substring(pos)
            }

            val themeLink = if (themeCssFile.isFile && themeCssFile.length() > 0L) {
                val ver = runtimeHashes["glass_workbook_theme.css"].orEmpty().take(12)
                    .ifBlank { themeCssFile.lastModified().toString() }
                "<link rel=\"stylesheet\" href=\"/runtime/glass_workbook_theme.css?v=$ver\">"
            } else {
                "<link rel=\"stylesheet\" href=\"/assets/glass_workbook_theme.css\">"
            }
            val headInject = "$studioCssLink$themeLink"
            val headCloseIdx = patched.indexOf("</head>", ignoreCase = true)
            if (headCloseIdx >= 0) {
                patched = patched.substring(0, headCloseIdx) + "\n" + headInject + "\n" + patched.substring(headCloseIdx)
            } else {
                patched = "$earlyBootSnippet\n$headInject\n$patched"
            }

            if (studioJsTag.isNotEmpty()) {
                val bodyCloseIdx = patched.lastIndexOf("</body>", ignoreCase = true)
                patched = if (bodyCloseIdx >= 0) {
                    patched.substring(0, bodyCloseIdx) + studioJsTag + patched.substring(bodyCloseIdx)
                } else {
                    patched + studioJsTag
                }
            }

            val bytes = patched.toByteArray(Charsets.UTF_8)
            WebResourceResponse(
                "text/html",
                "UTF-8",
                200,
                "OK",
                mapOf("Cache-Control" to "no-store, no-cache, must-revalidate"),
                ByteArrayInputStream(bytes)
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun isInternalWorkbookUri(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase().orEmpty()
        val host = uri.host?.lowercase().orEmpty()
        return (scheme == "https" && host == "appassets.androidplatform.net") ||
            scheme == "about" ||
            scheme == "blob" ||
            scheme == "data"
    }

    private fun openExternalUri(uri: Uri) {
        val scheme = uri.scheme?.lowercase().orEmpty()
        val host = uri.host?.lowercase().orEmpty()

        // 1. Custom app scheme (e.g. bilibili://...) -> launch matching installed app directly
        if (scheme != "http" && scheme != "https") {
            if (launchExternalIntent(Intent(Intent.ACTION_VIEW, uri))) return
            Toast.makeText(this, "未检测到可打开此链接的应用（$scheme://）", Toast.LENGTH_SHORT).show()
            return
        }

        // 2. Bilibili web URL -> prefer launching installed Bilibili HD / standard app directly
        if (isBilibiliHost(host)) {
            if (launchBilibiliApp(uri)) return
        }

        // 3. Fallback -> external browser (never navigate workbook WebView away)
        if (!launchExternalIntent(Intent(Intent.ACTION_VIEW, uri))) {
            Toast.makeText(this, "无法打开外部链接", Toast.LENGTH_SHORT).show()
        }
    }

    private fun isBilibiliHost(host: String): Boolean {
        return host == "bilibili.com" ||
            host.endsWith(".bilibili.com") ||
            host == "b23.tv" ||
            host.endsWith(".b23.tv")
    }

    private fun launchBilibiliApp(webUri: Uri): Boolean {
        // Tier 1: Send the exact https://.../video/BV...?p=... URL directly to installed Bilibili package
        // so Bilibili parses BV, ?p= episode, and ?t= timestamp natively without going through browser.
        for (pkg in BILIBILI_PACKAGES) {
            val appLinkIntent = Intent(Intent.ACTION_VIEW, webUri).apply {
                setPackage(pkg)
                addCategory(Intent.CATEGORY_BROWSABLE)
            }
            if (tryStartTargetedIntent(appLinkIntent)) return true
        }

        // Tier 2: Convert /video/BV... or /video/av... to bilibili://video/... deep link
        val deepLinkUri = buildBilibiliDeepLink(webUri)
        if (deepLinkUri != null) {
            for (pkg in BILIBILI_PACKAGES) {
                val schemeIntent = Intent(Intent.ACTION_VIEW, deepLinkUri).apply {
                    setPackage(pkg)
                }
                if (tryStartTargetedIntent(schemeIntent)) return true
            }
            if (launchExternalIntent(Intent(Intent.ACTION_VIEW, deepLinkUri))) return true
        }
        return false
    }

    private fun buildBilibiliDeepLink(webUri: Uri): Uri? {
        val path = webUri.path.orEmpty()
        val bvMatch = REGEX_BILI_BV.find(path)
        val avMatch = REGEX_BILI_AV.find(path)
        val videoId = bvMatch?.groupValues?.getOrNull(1)
            ?: avMatch?.groupValues?.getOrNull(1)
            ?: return null

        val builder = Uri.Builder()
            .scheme("bilibili")
            .authority("video")
            .appendPath(videoId)

        val pRaw = webUri.getQueryParameter("p")?.toIntOrNull()
        if (pRaw != null && pRaw >= 1) {
            builder.appendQueryParameter("page", (pRaw - 1).toString())
            builder.appendQueryParameter("p", pRaw.toString())
        }
        val tRaw = webUri.getQueryParameter("t")?.toDoubleOrNull()
        if (tRaw != null && tRaw > 0) {
            builder.appendQueryParameter("start_progress", (tRaw * 1000).toLong().toString())
        }
        return builder.build()
    }

    private fun tryStartTargetedIntent(intent: Intent): Boolean {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            if (intent.resolveActivity(packageManager) != null) {
                startActivity(intent)
                true
            } else {
                false
            }
        } catch (_: ActivityNotFoundException) {
            false
        } catch (_: SecurityException) {
            false
        }
    }

    private fun launchExternalIntent(intent: Intent): Boolean {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            startActivity(intent)
            true
        } catch (_: ActivityNotFoundException) {
            false
        } catch (_: SecurityException) {
            false
        }
    }

    companion object {
        const val EXTRA_BOOK_ID = "extra_book_id"
        const val EXTRA_BOOK_TITLE = "extra_book_title"

        private const val PREFS_NAME = "learn_everything_prefs"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_AUTO_BACKUP_ON_EXIT = "auto_backup_on_exit"

        private val BILIBILI_PACKAGES = listOf(
            "tv.danmaku.bilibilihd",
            "tv.danmaku.bili",
            "com.bilibili.app.in"
        )
        private val REGEX_BILI_BV = Regex("/video/(BV[0-9A-Za-z]+)", RegexOption.IGNORE_CASE)
        private val REGEX_BILI_AV = Regex("/video/av([0-9]+)", RegexOption.IGNORE_CASE)
        private val REGEX_HTML_OPEN = Regex("<html\\b([^>]*)>", RegexOption.IGNORE_CASE)
        private val REGEX_HEAD_OPEN = Regex("<head\\b[^>]*>", RegexOption.IGNORE_CASE)

        private val ANDROID_THEME_OBSERVER_JS = """
            (function() {
                if (window.__leAndroidThemeObserverInstalled || !window.AndroidTheme) return;
                window.__leAndroidThemeObserverInstalled = true;
                var last = document.documentElement.getAttribute('data-theme') === 'dark';
                var obs = new MutationObserver(function() {
                    var now = document.documentElement.getAttribute('data-theme') === 'dark';
                    if (now !== last) {
                        last = now;
                        window.AndroidTheme.onThemeChanged(now);
                    }
                });
                obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
            })();
        """.trimIndent()

        private val bgBackupScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

        private val BACK_CLOSE_MODAL_JS = """
            (function() {
                var lb = document.querySelector('.fig-lightbox.open');
                if (lb) {
                    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
                    return 'closed';
                }
                var fm = document.querySelector('.focus-modal.open');
                if (fm) {
                    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
                    return 'closed';
                }
                return 'none';
            })();
        """.trimIndent()

        private val ANDROID_BACKUP_HOOK_JS = """
            (function() {
                if (window.__leAndroidBridgeInstalled || !window.AndroidBackup) return;
                window.__leAndroidBridgeInstalled = true;
                var blobRegistry = new Map();
                var origCreate = URL.createObjectURL;
                var origRevoke = URL.revokeObjectURL;
                URL.createObjectURL = function(obj) {
                    var url = origCreate.call(URL, obj);
                    if (obj instanceof Blob) {
                        blobRegistry.set(url, obj);
                    }
                    return url;
                };
                URL.revokeObjectURL = function(url) {
                    setTimeout(function() { blobRegistry.delete(url); }, 3000);
                    return origRevoke.call(URL, url);
                };
                var origClick = HTMLAnchorElement.prototype.click;
                HTMLAnchorElement.prototype.click = function() {
                    var href = this.href || '';
                    var downloadName = this.download || '';
                    if (downloadName && href.indexOf('blob:') === 0 && window.AndroidBackup) {
                        var blob = blobRegistry.get(href);
                        if (blob) {
                            var reader = new FileReader();
                            reader.onload = function() {
                                window.AndroidBackup.saveBackupFile(downloadName, String(reader.result || ''));
                            };
                            reader.readAsText(blob);
                            return;
                        }
                        fetch(href).then(function(r) { return r.text(); }).then(function(txt) {
                            window.AndroidBackup.saveBackupFile(downloadName, txt);
                        }).catch(function() {});
                        return;
                    }
                    return origClick.apply(this, arguments);
                };
            })();
        """.trimIndent()

        private val ANDROID_STATE_SYNC_JS = """
            (function() {
                if (window.__leAndroidStateSyncInstalled || !window.AndroidSync) return;
                window.__leAndroidStateSyncInstalled = true;

                var IDB_NAME = 'learn_everything_ink_v1';
                var IDB_STORE = 'layers';

                function detectKey() {
                    var scripts = document.querySelectorAll('script');
                    for (var i = 0; i < scripts.length; i++) {
                        var txt = scripts[i].textContent || '';
                        var m = txt.match(/(?:const|let|var)\s+KEY\s*=\s*['"]([^'"]+)['"]/);
                        if (m && m[1]) return m[1];
                    }
                    return 'learn_everything_workbook_v1';
                }

                function openDB(cb) {
                    if (!window.indexedDB) { cb(null); return; }
                    try {
                        var req = indexedDB.open(IDB_NAME, 1);
                        req.onupgradeneeded = function(ev) {
                            var db = ev.target.result;
                            if (!db.objectStoreNames.contains(IDB_STORE)) {
                                db.createObjectStore(IDB_STORE);
                            }
                        };
                        req.onsuccess = function(ev) { cb(ev.target.result); };
                        req.onerror = function() { cb(null); };
                    } catch (e) {
                        cb(null);
                    }
                }

                window.__leExportBookState = function(reqId) {
                    try {
                        var wbKey = detectKey();
                        var wrongMetaKey = wbKey + '__wrong_meta_v1';
                        var prog = null;
                        var wrongMeta = {};
                        try { prog = JSON.parse(localStorage.getItem(wbKey) || 'null'); } catch (e) {}
                        try { wrongMeta = JSON.parse(localStorage.getItem(wrongMetaKey) || '{}') || {}; } catch (e) {}

                        openDB(function(db) {
                            var inkLayers = {};
                            function finish() {
                                var payload = {
                                    schema: 'learn_everything_full_backup_v1',
                                    workbookKey: wbKey,
                                    exportedAt: new Date().toISOString(),
                                    progress: prog || { done: {}, wrong: {}, lastQid: '', path: '', filter: '' },
                                    wrongMeta: wrongMeta,
                                    inkLayers: inkLayers
                                };
                                window.AndroidSync.onStateExported(reqId, JSON.stringify(payload));
                            }
                            if (!db) { finish(); return; }
                            try {
                                var tx = db.transaction(IDB_STORE, 'readonly');
                                var store = tx.objectStore(IDB_STORE);
                                var prefix = wbKey + '::';
                                var req = store.openCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'));
                                req.onsuccess = function(ev) {
                                    var cursor = ev.target.result;
                                    if (cursor) {
                                        inkLayers[cursor.key] = cursor.value;
                                        cursor.continue();
                                    } else {
                                        finish();
                                    }
                                };
                                req.onerror = function() { finish(); };
                            } catch (e) {
                                finish();
                            }
                        });
                    } catch (e) {
                        window.AndroidSync.onStateExported(reqId, '');
                    }
                };

                window.__leApplyBookState = function(reqId, token, replaceExisting) {
                    try {
                        var raw = window.AndroidSync.consumePayload(token);
                        if (!raw) {
                            window.AndroidSync.onStateApplied(reqId, false);
                            return;
                        }
                        var data = JSON.parse(raw);
                        var wbKey = detectKey();
                        var wrongMetaKey = wbKey + '__wrong_meta_v1';
                        if (data.progress && typeof data.progress === 'object') {
                            try { localStorage.setItem(wbKey, JSON.stringify(data.progress)); } catch (e) {}
                        }
                        if (data.wrongMeta && typeof data.wrongMeta === 'object') {
                            try { localStorage.setItem(wrongMetaKey, JSON.stringify(data.wrongMeta)); } catch (e) {}
                        }
                        var incoming = (data.inkLayers && typeof data.inkLayers === 'object') ? data.inkLayers : {};
                        openDB(function(db) {
                            if (!db) {
                                window.AndroidSync.onStateApplied(reqId, true);
                                return;
                            }
                            try {
                                var tx = db.transaction(IDB_STORE, 'readwrite');
                                var store = tx.objectStore(IDB_STORE);
                                var prefix = wbKey + '::';

                                function writeAll() {
                                    Object.keys(incoming).forEach(function(k) {
                                        var val = incoming[k];
                                        if (val && typeof val === 'object') {
                                            store.put(val, k);
                                        }
                                    });
                                }

                                if (replaceExisting) {
                                    var curReq = store.openCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'));
                                    curReq.onsuccess = function(ev) {
                                        var cursor = ev.target.result;
                                        if (cursor) {
                                            if (!Object.prototype.hasOwnProperty.call(incoming, cursor.key)) {
                                                cursor.delete();
                                            }
                                            cursor.continue();
                                        } else {
                                            writeAll();
                                        }
                                    };
                                } else {
                                    writeAll();
                                }

                                tx.oncomplete = function() {
                                    window.AndroidSync.onStateApplied(reqId, true);
                                };
                                tx.onerror = function() {
                                    window.AndroidSync.onStateApplied(reqId, false);
                                };
                                tx.onabort = function() {
                                    window.AndroidSync.onStateApplied(reqId, false);
                                };
                            } catch (e) {
                                window.AndroidSync.onStateApplied(reqId, false);
                            }
                        });
                    } catch (e) {
                        window.AndroidSync.onStateApplied(reqId, false);
                    }
                };
            })();
        """.trimIndent()
    }
}
