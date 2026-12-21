package com.learneverything.workbook

import android.annotation.SuppressLint
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import android.view.animation.OvershootInterpolator
import android.widget.TextView
import androidx.recyclerview.widget.RecyclerView

class BookAdapter(
    private val onBookClick: (LocalBook, View) -> Unit,
    private val onBookLongClick: (LocalBook) -> Unit
) : RecyclerView.Adapter<BookAdapter.BookViewHolder>() {

    private val items = mutableListOf<LocalBook>()
    private var isPoppingBook = false

    fun submitList(newItems: List<LocalBook>) {
        items.clear()
        items.addAll(newItems)
        isPoppingBook = false
        notifyDataSetChanged()
    }

    /**
     * Smoothly returns any popped book back onto the wooden bookshelf ledge
     * when returning from WorkbookActivity.
     */
    fun resetPoppedBooks(recyclerView: RecyclerView) {
        isPoppingBook = false
        for (i in 0 until recyclerView.childCount) {
            val child = recyclerView.getChildAt(i)
            child.animate().cancel()
            if (child.translationY != 0f || child.scaleX != 1f || child.rotationY != 0f || child.translationZ != 0f) {
                child.animate()
                    .translationY(0f)
                    .translationZ(0f)
                    .scaleX(1f)
                    .scaleY(1f)
                    .rotationY(0f)
                    .setDuration(220L)
                    .setInterpolator(DecelerateInterpolator())
                    .start()
            }
        }
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): BookViewHolder {
        val view = LayoutInflater.from(parent.context)
            .inflate(R.layout.item_book_card, parent, false)
        return BookViewHolder(view)
    }

    override fun onBindViewHolder(holder: BookViewHolder, position: Int) {
        holder.bind(items[position])
    }

    override fun getItemCount(): Int = items.size

    inner class BookViewHolder(itemView: View) : RecyclerView.ViewHolder(itemView) {
        private val tvSubjectBadge: TextView = itemView.findViewById(R.id.tvSubjectBadge)
        private val tvBookTitle: TextView = itemView.findViewById(R.id.tvBookTitle)
        private val tvBookEdition: TextView = itemView.findViewById(R.id.tvBookEdition)
        private val tvBookStats: TextView = itemView.findViewById(R.id.tvBookStats)

        @SuppressLint("ClickableViewAccessibility")
        fun bind(book: LocalBook) {
            val density = itemView.context.resources.displayMetrics.density
            val isCrash = book.subject.contains("速通") ||
                book.subject.contains("Crash", ignoreCase = true) ||
                book.id.contains("crash", ignoreCase = true) ||
                book.title.contains("速通")

            // Reset recycled view transform state cleanly
            itemView.animate().cancel()
            itemView.scaleX = 1f
            itemView.scaleY = 1f
            itemView.translationY = 0f
            itemView.translationZ = 0f
            itemView.rotationY = 0f
            itemView.cameraDistance = 8000f * density

            // Assign harmonious botanical hardcover cloth by subject
            itemView.setBackgroundResource(resolveCoverDrawable(book, isCrash))
            tvSubjectBadge.text = compactSubject(book.subject)
            tvBookTitle.text = compactTitle(book.title)
            tvBookEdition.text = if (isCrash) "考前速通版" else "专家精装版"
            tvBookStats.text = if (book.cards > 0) "· ${book.cards} 题 ·" else "· 离线本 ·"

            itemView.setOnTouchListener { v, ev ->
                if (isPoppingBook) return@setOnTouchListener false
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        v.animate().cancel()
                        v.animate()
                            .scaleX(0.98f)
                            .scaleY(0.98f)
                            .translationY(-3f * density)
                            .setDuration(85L)
                            .start()
                    }
                    MotionEvent.ACTION_CANCEL -> {
                        v.animate().cancel()
                        v.animate()
                            .scaleX(1f)
                            .scaleY(1f)
                            .translationY(0f)
                            .translationZ(0f)
                            .rotationY(0f)
                            .setDuration(140L)
                            .start()
                    }
                    MotionEvent.ACTION_UP -> {
                        v.postDelayed({
                            if (!isPoppingBook) {
                                v.animate()
                                    .scaleX(1f)
                                    .scaleY(1f)
                                    .translationY(0f)
                                    .setDuration(140L)
                                    .start()
                            }
                        }, 40L)
                    }
                }
                false
            }

            itemView.setOnClickListener { v ->
                if (isPoppingBook) return@setOnClickListener
                isPoppingBook = true
                v.animate().cancel()
                v.pivotX = v.width * 0.25f
                v.pivotY = v.height * 0.55f
                v.animate()
                    .translationY(-22f * density)
                    .translationZ(26f * density)
                    .scaleX(1.08f)
                    .scaleY(1.08f)
                    .rotationY(-6f)
                    .setDuration(220L)
                    .setInterpolator(OvershootInterpolator(1.35f))
                    .start()
                v.postDelayed({
                    onBookClick(book, v)
                }, 185L)
            }

            itemView.setOnLongClickListener {
                if (isPoppingBook) return@setOnLongClickListener true
                onBookLongClick(book)
                true
            }
        }
    }

    companion object {
        private val REGEX_UNIV = Regex("[（(][^）)]*大学[^）)]*[）)]")
        private val REGEX_SUFFIX = Regex("\\s*[—\\-·|]\\s*(?:离线自测刷题本|离线刷题本|自测刷题本).*$")

        private fun resolveCoverDrawable(book: LocalBook, isCrash: Boolean): Int {
            if (isCrash) return R.drawable.bg_hardcover_ochre
            val text = "${book.id} ${book.subject} ${book.title}"
            return when {
                text.contains("信号") || text.contains("signals", ignoreCase = true) -> R.drawable.bg_hardcover_moss
                text.contains("物理") || text.contains("physics", ignoreCase = true) -> R.drawable.bg_hardcover_cypress
                else -> R.drawable.bg_hardcover_pine
            }
        }

        fun compactTitle(raw: String): String {
            val cleaned = raw
                .replace(REGEX_UNIV, "")
                .replace(REGEX_SUFFIX, "")
                .trim()
            return cleaned.ifBlank { raw.trim() }
        }

        private fun compactSubject(raw: String): String {
            return raw
                .replace("模拟电子线路 A", "模电 A")
                .replace("大学物理（下）", "大学物理下")
                .trim()
        }
    }
}
