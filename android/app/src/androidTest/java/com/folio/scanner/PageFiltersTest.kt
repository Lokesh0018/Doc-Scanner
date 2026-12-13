package com.folio.scanner

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.folio.scanner.imaging.FolioImagingModule
import com.folio.scanner.imaging.PageFilters
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.opencv.android.Utils
import org.opencv.core.Core
import org.opencv.core.Mat
import org.opencv.imgproc.Imgproc

/** Phase 4: filters produce the intended effect on a shadowed synthetic page. */
@RunWith(AndroidJUnit4::class)
class PageFiltersTest {

  @Before
  fun setUp() {
    assertTrue(FolioImagingModule.ensureOpenCv())
  }

  /** Paper with a strong left→right shadow (white → mid grey) and dark "text" bars. */
  private fun shadowedPage(): Mat {
    val bmp = Bitmap.createBitmap(1200, 1600, Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    c.drawRect(0f, 0f, 1200f, 1600f, Paint().apply {
      shader = LinearGradient(0f, 0f, 1200f, 0f, Color.rgb(250, 250, 246), Color.rgb(120, 118, 112), Shader.TileMode.CLAMP)
    })
    val ink = Paint().apply { color = Color.rgb(30, 30, 30) }
    for (i in 0 until 20) c.drawRect(100f, 150f + i * 60f, 1100f, 168f + i * 60f, ink)
    val m = Mat()
    Utils.bitmapToMat(bmp, m)
    return m
  }

  private fun grayAt(m: Mat, x: Int, y: Int): Double {
    val g = Mat()
    Imgproc.cvtColor(m, g, Imgproc.COLOR_RGBA2GRAY)
    return g.get(y, x)[0].also { g.release() }
  }

  @Test
  fun enhancedRemovesShadowAndKeepsInk() {
    val src = shadowedPage()
    val out = PageFilters.apply(src, PageFilters.Filter.ENHANCED)
    // Paper in the shadowed right side becomes close to the left side's white.
    val leftPaper = grayAt(out, 60, 120)
    val rightPaper = grayAt(out, 1140, 120)
    assertTrue("paper not flattened: $leftPaper vs $rightPaper", rightPaper > 200 && kotlin.math.abs(leftPaper - rightPaper) < 40)
    // Ink stays dark on both sides.
    assertTrue(grayAt(out, 150, 158) < 90)
    assertTrue(grayAt(out, 1050, 158) < 90)
    assertEquals(src.size(), out.size())
  }

  @Test
  fun blackWhiteIsBinaryAndLegible() {
    val out = PageFilters.apply(shadowedPage(), PageFilters.Filter.BLACK_WHITE)
    val g = Mat()
    Imgproc.cvtColor(out, g, Imgproc.COLOR_RGBA2GRAY)
    val mid = Mat()
    Core.inRange(g, org.opencv.core.Scalar(1.0), org.opencv.core.Scalar(254.0), mid)
    assertEquals("B&W output must contain only black and white", 0, Core.countNonZero(mid))
    assertEquals(255.0, g.get(120, 1140)[0], 0.0) // shadowed paper → white
    assertEquals(0.0, g.get(158, 1050)[0], 0.0)   // ink in shadow → black
  }

  @Test
  fun filtersAreNonDestructive() {
    val src = shadowedPage()
    val before = src.clone()
    PageFilters.apply(src, PageFilters.Filter.BLACK_WHITE)
    PageFilters.apply(src, PageFilters.Filter.ENHANCED)
    val diff = Mat()
    Core.absdiff(src, before, diff)
    assertEquals(0.0, Core.sumElems(diff).`val`.sum(), 0.0)
  }

  @Test
  fun rotationSwapsDimensions() {
    val src = shadowedPage()
    val r = PageFilters.rotate(src, 90)
    assertEquals(src.rows(), r.cols())
    assertEquals(src.cols(), r.rows())
  }
}
