package com.learneverything.workbook

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import android.util.AttributeSet
import android.view.View
import androidx.core.content.ContextCompat

/**
 * Archival study wall & fine paper-fiber backdrop for the bookshelf.
 * Renders a matte warm linen/charcoal wall with an ultra-subtle tiled paper grain
 * and soft overhead reading-lamp vignette (zero glassmorphism, 120Hz smooth).
 */
class AmbientGlassBackdropView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    private val lampPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val grainPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var baseColor: Int = ContextCompat.getColor(context, R.color.paper_bg)

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (w <= 0 || h <= 0) return

        baseColor = ContextCompat.getColor(context, R.color.paper_bg)
        val lampWarm = ContextCompat.getColor(context, R.color.lamp_glow_warm)
        val grainDot = ContextCompat.getColor(context, R.color.paper_grain_dot)

        val maxDim = maxOf(w, h).toFloat()
        lampPaint.shader = RadialGradient(
            w * 0.50f,
            0f,
            maxDim * 0.78f,
            intArrayOf(lampWarm, Color.TRANSPARENT),
            floatArrayOf(0f, 1f),
            Shader.TileMode.CLAMP
        )

        val tileSize = (24 * resources.displayMetrics.density).toInt().coerceAtLeast(16)
        val tile = Bitmap.createBitmap(tileSize, tileSize, Bitmap.Config.ARGB_8888)
        val tileCanvas = Canvas(tile)
        val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = grainDot
            style = Paint.Style.FILL
        }
        val radius = (0.75f * resources.displayMetrics.density).coerceAtLeast(0.8f)
        tileCanvas.drawCircle(tileSize * 0.25f, tileSize * 0.25f, radius, dotPaint)
        tileCanvas.drawCircle(tileSize * 0.75f, tileSize * 0.75f, radius, dotPaint)
        grainPaint.shader = BitmapShader(tile, Shader.TileMode.REPEAT, Shader.TileMode.REPEAT)
    }

    override fun onDraw(canvas: Canvas) {
        canvas.drawColor(baseColor)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return
        canvas.drawRect(0f, 0f, w, h, grainPaint)
        canvas.drawRect(0f, 0f, w, h, lampPaint)
    }
}
