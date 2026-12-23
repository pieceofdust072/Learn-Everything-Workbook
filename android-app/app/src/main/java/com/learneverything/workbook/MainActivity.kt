package com.learneverything.workbook

import android.app.ActivityOptions
import android.app.Dialog
import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {

    private val uiScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var repository: SyncRepository
    private lateinit var adapter: BookAdapter

    private lateinit var tvShelfCount: TextView
    private lateinit var btnSyncLan: LinearLayout
    private lateinit var tvSyncBtnLabel: TextView
    private lateinit var progressSync: ProgressBar
    private lateinit var btnSettings: TextView
    private lateinit var rvBooks: RecyclerView
    private lateinit var emptyStateLayout: LinearLayout
    private lateinit var tvFloatingStatus: TextView

    private var isSyncing = false
    private var statusHideJob: Job? = null

    private val importHtmlLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri == null) return@registerForActivityResult
        setBusy(true, "导入中...")
        uiScope.launch {
            try {
                val imported = repository.importLocalHtml(uri)
                refreshShelf()
                showFloatingStatus("✓ 已导入 ${BookAdapter.compactTitle(imported.title)}", isError = false)
            } catch (e: Exception) {
                showFloatingStatus("导入失败：${e.message ?: "无法解析"}", isError = true)
            } finally {
                setBusy(false)
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        setContentView(R.layout.activity_main)

        configureSystemBars()

        repository = SyncRepository(this)
        tvShelfCount = findViewById(R.id.tvShelfCount)
        btnSyncLan = findViewById(R.id.btnSyncLan)
        tvSyncBtnLabel = findViewById(R.id.tvSyncBtnLabel)
        progressSync = findViewById(R.id.progressSync)
        btnSettings = findViewById(R.id.btnSettings)
        rvBooks = findViewById(R.id.rvBooks)
        emptyStateLayout = findViewById(R.id.emptyStateLayout)
        tvFloatingStatus = findViewById(R.id.tvFloatingStatus)

        val btnEmptySync = findViewById<TextView>(R.id.btnEmptySync)
        val btnEmptyImport = findViewById<TextView>(R.id.btnEmptyImport)

        val rootContainer = findViewById<View>(R.id.rootContainer)
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        // Leave server URL empty on first launch so users configure their own PC Tailscale/LAN address.

        adapter = BookAdapter(
            onBookClick = { book, bookView -> openWorkbook(book, bookView) },
            onBookLongClick = { book -> confirmDeleteBook(book) }
        )
        val widthDp = resources.configuration.screenWidthDp
        val spanCount = when {
            widthDp >= 1080 -> 5
            widthDp >= 760 -> 4
            widthDp >= 500 -> 3
            else -> 2
        }
        rvBooks.layoutManager = GridLayoutManager(this, spanCount)
        rvBooks.addItemDecoration(BookshelfPlankDecoration(this))
        rvBooks.adapter = adapter

        btnSyncLan.setOnClickListener { startSync() }
        btnEmptySync.setOnClickListener { startSync() }
        btnEmptyImport.setOnClickListener { launchImportHtml() }
        btnSettings.setOnClickListener { showSettingsDialog() }
        tvFloatingStatus.setOnClickListener { hideFloatingStatus() }

        refreshShelf()
    }

    override fun onResume() {
        super.onResume()
        if (::adapter.isInitialized && ::rvBooks.isInitialized) {
            adapter.resetPoppedBooks(rvBooks)
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        uiScope.cancel()
    }

    private fun configureSystemBars() {
        val isNight = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = !isNight
        controller.isAppearanceLightNavigationBars = !isNight
    }

    private fun getSavedServerUrl(): String {
        val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        return SyncRepository.normalizeServerUrl(
            prefs.getString(KEY_SERVER_URL, "").orEmpty()
        )
    }

    private fun saveServerUrl(url: String) {
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .edit()
            .putString(KEY_SERVER_URL, url)
            .apply()
    }

    private fun refreshShelf() {
        val books = repository.loadLocalBooks()
        adapter.submitList(books)
        tvShelfCount.text = books.size.toString()
        tvShelfCount.visibility = if (books.isEmpty()) View.GONE else View.VISIBLE
        emptyStateLayout.visibility = if (books.isEmpty()) View.VISIBLE else View.GONE
        rvBooks.visibility = if (books.isEmpty()) View.GONE else View.VISIBLE
    }

    private fun launchImportHtml() {
        if (!isSyncing) {
            importHtmlLauncher.launch(arrayOf("text/html", "application/xhtml+xml", "*/*"))
        }
    }

    private fun showSettingsDialog() {
        val dialog = Dialog(this, R.style.Theme_LearnEverything_GlassDialog)
        val view = LayoutInflater.from(this).inflate(R.layout.dialog_sync_settings, null)
        dialog.setContentView(view)
        dialog.window?.setLayout(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        )

        val etUrl = view.findViewById<EditText>(R.id.etDialogServerUrl)
        val btnImport = view.findViewById<TextView>(R.id.btnDialogImport)
        val btnSaveSync = view.findViewById<TextView>(R.id.btnDialogSaveSync)

        etUrl.setText(getSavedServerUrl())
        etUrl.setSelection(etUrl.text?.length ?: 0)

        fun commitAndSync() {
            val normalized = SyncRepository.normalizeServerUrl(etUrl.text?.toString().orEmpty())
            if (normalized.isBlank()) {
                showFloatingStatus("请先输入 Tailscale 地址", isError = true)
                return
            }
            saveServerUrl(normalized)
            dialog.dismiss()
            startSync(normalized)
        }

        btnImport.setOnClickListener {
            dialog.dismiss()
            launchImportHtml()
        }
        btnSaveSync.setOnClickListener { commitAndSync() }
        etUrl.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_DONE) {
                commitAndSync()
                true
            } else {
                false
            }
        }

        dialog.show()
    }

    private fun startSync(overrideUrl: String? = null) {
        if (isSyncing) return
        val normalizedUrl = SyncRepository.normalizeServerUrl(overrideUrl ?: getSavedServerUrl())
        if (normalizedUrl.isBlank()) {
            showSettingsDialog()
            return
        }

        setBusy(true, "连接中...")
        val startedAt = System.currentTimeMillis()
        uiScope.launch {
            try {
                val result = repository.syncFromServer(normalizedUrl) { progressMsg ->
                    uiScope.launch(Dispatchers.Main.immediate) {
                        showFloatingStatus(progressMsg, isError = false, autoHide = false)
                    }
                }
                refreshShelf()
                val elapsedSec = (System.currentTimeMillis() - startedAt) / 1000.0
                val summary = when {
                    result.updatedCount > 0 && result.runtimeUpdatedCount > 0 -> String.format(
                        java.util.Locale.US,
                        "✓ 已更新 %d 本 + 运行时热更 (%.1fs)",
                        result.updatedCount,
                        elapsedSec
                    )
                    result.updatedCount > 0 -> String.format(
                        java.util.Locale.US,
                        "✓ 已更新 %d 本 (%.1fs)",
                        result.updatedCount,
                        elapsedSec
                    )
                    result.runtimeUpdatedCount > 0 -> {
                        val sizeHint = if (result.runtimeWireBytes > 0L) {
                            "${BookFormatters.formatSize(result.runtimeWireBytes)} · "
                        } else {
                            ""
                        }
                        String.format(
                            java.util.Locale.US,
                            "✓ 运行时热更完成 (%s%.1fs)",
                            sizeHint,
                            elapsedSec
                        )
                    }
                    else -> "✓ 全部最新"
                }
                showFloatingStatus(summary, isError = false)
            } catch (e: Exception) {
                val hint = e.message ?: "连接失败"
                showFloatingStatus("同步失败：$hint", isError = true)
            } finally {
                setBusy(false)
            }
        }
    }

    private fun openWorkbook(book: LocalBook, anchorView: View) {
        val intent = Intent(this, WorkbookActivity::class.java).apply {
            putExtra(WorkbookActivity.EXTRA_BOOK_ID, book.id)
            putExtra(WorkbookActivity.EXTRA_BOOK_TITLE, BookAdapter.compactTitle(book.title))
        }
        val options = ActivityOptions.makeScaleUpAnimation(
            anchorView,
            0,
            0,
            anchorView.width.coerceAtLeast(1),
            anchorView.height.coerceAtLeast(1)
        )
        startActivity(intent, options.toBundle())
    }

    private fun confirmDeleteBook(book: LocalBook) {
        AlertDialog.Builder(this)
            .setTitle(R.string.delete_dialog_title)
            .setMessage(BookAdapter.compactTitle(book.title))
            .setPositiveButton(R.string.delete_dialog_confirm) { _, _ ->
                uiScope.launch {
                    repository.deleteBook(book.id)
                    refreshShelf()
                    showFloatingStatus("已移除", isError = false)
                }
            }
            .setNegativeButton(R.string.delete_dialog_cancel, null)
            .show()
    }

    private fun setBusy(busy: Boolean, message: String? = null) {
        isSyncing = busy
        btnSyncLan.isEnabled = !busy
        btnSyncLan.alpha = if (busy) 0.65f else 1f
        btnSettings.isEnabled = !busy
        progressSync.visibility = if (busy) View.VISIBLE else View.GONE
        tvSyncBtnLabel.setText(if (busy) R.string.btn_sync_busy else R.string.btn_sync_short)
        if (message != null) {
            showFloatingStatus(message, isError = false, autoHide = false)
        }
    }

    private fun showFloatingStatus(message: String, isError: Boolean, autoHide: Boolean = true) {
        statusHideJob?.cancel()
        tvFloatingStatus.text = message
        val colorRes = if (isError) R.color.danger else R.color.glass_toast_text
        tvFloatingStatus.setTextColor(ContextCompat.getColor(this, colorRes))

        if (tvFloatingStatus.visibility != View.VISIBLE) {
            tvFloatingStatus.alpha = 0f
            tvFloatingStatus.translationY = 24f
            tvFloatingStatus.visibility = View.VISIBLE
        }
        tvFloatingStatus.animate()
            .alpha(1f)
            .translationY(0f)
            .setDuration(180)
            .start()

        if (autoHide) {
            statusHideJob = uiScope.launch {
                delay(if (isError) 4200L else 2600L)
                hideFloatingStatus()
            }
        }
    }

    private fun hideFloatingStatus() {
        statusHideJob?.cancel()
        if (tvFloatingStatus.visibility != View.VISIBLE) return
        tvFloatingStatus.animate()
            .alpha(0f)
            .translationY(16f)
            .setDuration(180)
            .withEndAction { tvFloatingStatus.visibility = View.GONE }
            .start()
    }

    companion object {
        private const val PREFS_NAME = "learn_everything_prefs"
        private const val KEY_SERVER_URL = "server_url"
    }
}
