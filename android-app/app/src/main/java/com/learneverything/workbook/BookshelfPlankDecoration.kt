package com.learneverything.workbook

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.view.View
import androidx.core.content.ContextCompat
import androidx.recyclerview.widget.RecyclerView

/**
 * Draws a 2-plane perspective wooden bookshelf ledge beneath every row of standing hardcover books:
 * 1. Trapezoidal horizontal shelf deck (where book bases rest)
 * 2. Solid oak/walnut front fascia plank
 * 3. Soft downward wall cast shadow
 */
class BookshelfPlankDecoration(context: Context) : RecyclerView.ItemDecoration() {

    private val density = context.resources.displayMetrics.density
    private fun dp(value: Float): Float = value * density
    private fun dpInt(value: Float): Int = (value * density).toInt()

    private val deckColor = ContextCompat.getColor(context, R.color.shelf_wood_top)
    private val faceColor = ContextCompat.getColor(context, R.color.shelf_wood_face)
    private val edgeColor = ContextCompat.getColor(context, R.color.shelf_wood_edge)
    private val shadowColor = ContextCompat.getColor(context, R.color.shelf_shadow)

    private val deckPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val facePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val shadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val deckPath = Path()

    private val itemHorizontalGapPx = dpInt(12f)
    private val shelfTopGapPx = dpInt(22f)
    private val shelfBottomSpacePx = dpInt(34f)
    private val deckDepthPx = dp(12f)
    private val fasciaHeightPx = dp(13f)
    private val shadowHeightPx = dp(12f)
    private val plankRadiusPx = dp(3f)
    private val shelfInsetPx = dp(8f)

    override fun getItemOffsets(
        outRect: Rect,
        view: View,
        parent: RecyclerView,
        state: RecyclerView.State
    ) {
        outRect.set(itemHorizontalGapPx, shelfTopGapPx, itemHorizontalGapPx, shelfBottomSpacePx)
    }

    override fun onDraw(canvas: Canvas, parent: RecyclerView, state: RecyclerView.State) {
        if (parent.childCount == 0) return

        val rowBottoms = LinkedHashSet<Int>()
        for (i in 0 until parent.childCount) {
            val child = parent.getChildAt(i)
            val rowBottom = child.bottom
            val existing = rowBottoms.firstOrNull { kotlin.math.abs(it - rowBottom) <= dpInt(6f) }
            if (existing == null) {
                rowBottoms.add(rowBottom)
            }
        }

        val left = shelfInsetPx
        val right = (parent.width - shelfInsetPx).coerceAtLeast(left + dp(60f))
        val backInset = dp(10f)

        for (bottomY in rowBottoms) {
            // Books rest slightly inside the wooden deck so they feel grounded on the shelf
            val deckBackY = bottomY.toFloat() - dp(7f)
            val deckFrontY = deckBackY + deckDepthPx
            val fasciaBottomY = deckFrontY + fasciaHeightPx
            val shadowBottomY = fasciaBottomY + shadowHeightPx

            // 1. Cast shadow falling on the study wall below the wooden plank
            shadowPaint.shader = LinearGradient(
                0f, fasciaBottomY, 0f, shadowBottomY,
                shadowColor, Color.TRANSPARENT,
                Shader.TileMode.CLAMP
            )
            canvas.drawRect(left + dp(6f), fasciaBottomY - dp(1f), right - dp(6f), shadowBottomY, shadowPaint)

            // 2. Trapezoidal horizontal wooden shelf deck (books stand on this surface)
            deckPath.reset()
            deckPath.moveTo(left + backInset, deckBackY)
            deckPath.lineTo(right - backInset, deckBackY)
            deckPath.lineTo(right, deckFrontY)
            deckPath.lineTo(left, deckFrontY)
            deckPath.close()
            deckPaint.shader = LinearGradient(
                0f, deckBackY, 0f, deckFrontY,
                faceColor, deckColor,
                Shader.TileMode.CLAMP
            )
            canvas.drawPath(deckPath, deckPaint)

            // 3. Thick front vertical wooden plank edge
            facePaint.shader = LinearGradient(
                0f, deckFrontY, 0f, fasciaBottomY,
                faceColor, edgeColor,
                Shader.TileMode.CLAMP
            )
            val fasciaRect = RectF(left, deckFrontY, right, fasciaBottomY)
            canvas.drawRoundRect(fasciaRect, plankRadiusPx, plankRadiusPx, facePaint)
        }
    }
}
