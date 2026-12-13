package com.folio.scanner.camera

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.view.View
import kotlin.math.min

/**
 * Draws the live document outline on top of the letterboxed camera preview.
 *
 * Corners arrive normalised (0..1) in the upright analysis frame. Preview and analysis both use a
 * 4:3 stream shown with FIT_CENTER, so the same fitted rectangle maps both exactly.
 */
class DetectionOverlayView(context: Context) : View(context) {

  private val density = resources.displayMetrics.density
  private var corners: FloatArray? = null // tl, tr, br, bl as x,y pairs (normalised)
  private var frameAspect = 3f / 4f       // width / height of the upright frame
  private var stable = false

  private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = 2.5f * density
    strokeJoin = Paint.Join.ROUND
    color = DETECT
  }
  private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.FILL
    color = Color.argb(41, 63, 178, 234)
  }
  private val dot = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = DETECT }
  private val path = Path()

  init {
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
  }

  fun update(normalised: FloatArray?, aspect: Float, isStable: Boolean) {
    corners = normalised
    frameAspect = aspect
    stable = isStable
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    val c = corners ?: return
    // Fitted rectangle of the preview inside this view (FIT_CENTER).
    val vw = width.toFloat()
    val vh = height.toFloat()
    val scale = min(vw / frameAspect, vh)
    val fw = frameAspect * scale
    val fh = scale
    val ox = (vw - fw) / 2f
    val oy = (vh - fh) / 2f

    path.reset()
    for (i in 0 until 4) {
      val x = ox + c[i * 2] * fw
      val y = oy + c[i * 2 + 1] * fh
      if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
    }
    path.close()
    fill.alpha = if (stable) 56 else 30
    canvas.drawPath(path, fill)
    canvas.drawPath(path, stroke)
    val r = (if (stable) 5.5f else 4f) * density
    for (i in 0 until 4) canvas.drawCircle(ox + c[i * 2] * fw, oy + c[i * 2 + 1] * fh, r, dot)
  }

  companion object {
    private val DETECT = Color.rgb(63, 178, 234) // immersive.detect #3FB2EA
  }
}
