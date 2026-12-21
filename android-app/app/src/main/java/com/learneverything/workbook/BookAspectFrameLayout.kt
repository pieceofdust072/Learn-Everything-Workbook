package com.learneverything.workbook

import android.content.Context
import android.util.AttributeSet
import android.widget.FrameLayout

/**
 * Enforces authentic upright hardcover textbook proportions (width : height ≈ 1 : 1.36)
 * so books on the shelf always look like real standing bound volumes instead of wide cards.
 */
class BookAspectFrameLayout @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : FrameLayout(context, attrs, defStyleAttr) {

    private val density = context.resources.displayMetrics.density
    private val minBookHeightPx = (208f * density).toInt()
    private val maxBookHeightPx = (292f * density).toInt()

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val widthSize = MeasureSpec.getSize(widthMeasureSpec)
        if (widthSize > 0) {
            val targetHeight = (widthSize * 1.36f).toInt()
                .coerceIn(minBookHeightPx, maxBookHeightPx)
            val fixedHeightSpec = MeasureSpec.makeMeasureSpec(targetHeight, MeasureSpec.EXACTLY)
            super.onMeasure(widthMeasureSpec, fixedHeightSpec)
        } else {
            super.onMeasure(widthMeasureSpec, heightMeasureSpec)
        }
    }
}
