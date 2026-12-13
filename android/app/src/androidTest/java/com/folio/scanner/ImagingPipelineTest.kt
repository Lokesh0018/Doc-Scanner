package com.folio.scanner

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.exifinterface.media.ExifInterface
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.folio.scanner.imaging.BitmapIO
import com.folio.scanner.imaging.DocumentDetector
import com.folio.scanner.imaging.FolioImagingModule
import com.folio.scanner.imaging.PerspectiveWarper
import com.folio.scanner.pdf.PdfComposer
import com.folio.scanner.storage.TempStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.opencv.android.Utils
import org.opencv.core.Mat
import org.opencv.core.Point
import java.io.File
import java.util.Random
import kotlin.math.hypot

/**
 * Phase 0 proof-of-concept verification on a real Android runtime (emulator or device):
 * OpenCV loads, detects a document in synthetic images with known ground truth, perspective
 * correction produces an upright page, and multi-page PDFs are readable by the platform's own
 * PdfRenderer.
 */
@RunWith(AndroidJUnit4::class)
class ImagingPipelineTest {

  private val context = InstrumentationRegistry.getInstrumentation().targetContext
  private val store = TempStore(context)

  @Before
  fun setUp() {
    assertTrue("OpenCV must load from the bundled native library", FolioImagingModule.ensureOpenCv())
  }

  // ---------- detection ----------

  @Test
  fun detectsAngledPageOnDarkSurface() {
    val truth = listOf(Point(210.0, 180.0), Point(960.0, 260.0), Point(1010.0, 1420.0), Point(150.0, 1350.0))
    val bmp = scene(1200, 1600, background = Color.rgb(48, 44, 40), paper = Color.rgb(246, 245, 240), corners = truth)
    val result = detect(bmp)
    assertNotNull("Expected a document", result.quad)
    assertCornersNear(truth, result.quad!!, tolerance = 0.02 * hypot(1200.0, 1600.0))
    assertTrue("confidence ${result.confidence}", result.confidence >= 0.5)
  }

  @Test
  fun detectsWhitePaperOnLightTable() {
    val truth = listOf(Point(160.0, 140.0), Point(1050.0, 120.0), Point(1080.0, 1480.0), Point(130.0, 1460.0))
    val bmp = scene(1200, 1600, background = Color.rgb(214, 210, 202), paper = Color.rgb(250, 250, 248), corners = truth)
    val result = detect(bmp)
    assertNotNull("Expected a document on a light background", result.quad)
    assertCornersNear(truth, result.quad!!, tolerance = 0.025 * hypot(1200.0, 1600.0))
  }

  @Test
  fun reportsNothingForEmptyScene() {
    val bmp = Bitmap.createBitmap(1200, 1600, Bitmap.Config.ARGB_8888)
    val rnd = Random(7)
    val c = Canvas(bmp)
    c.drawColor(Color.rgb(120, 110, 100))
    val p = Paint()
    repeat(4000) {
      p.color = Color.rgb(100 + rnd.nextInt(40), 95 + rnd.nextInt(30), 90 + rnd.nextInt(30))
      c.drawCircle(rnd.nextFloat() * 1200, rnd.nextFloat() * 1600, 2f + rnd.nextFloat() * 4, p)
    }
    val result = detect(bmp)
    assertNull("Must not invent a document where there is none", result.quad)
  }

  @Test
  fun ordersCornersRegardlessOfInputOrder() {
    val q = DocumentDetector.orderCorners(listOf(Point(90.0, 95.0), Point(10.0, 12.0), Point(8.0, 90.0), Point(100.0, 5.0)))
    assertEquals(Point(10.0, 12.0), q.tl)
    assertEquals(Point(100.0, 5.0), q.tr)
    assertEquals(Point(90.0, 95.0), q.br)
    assertEquals(Point(8.0, 90.0), q.bl)
  }

  @Test
  fun rejectsCrossedCorners() {
    val crossed = DocumentDetector.Quad(Point(0.0, 0.0), Point(100.0, 100.0), Point(100.0, 0.0), Point(0.0, 100.0))
    assertFalse(DocumentDetector.isConvex(crossed))
  }

  // ---------- perspective correction ----------

  @Test
  fun warpProducesUprightRectangle() {
    val truth = listOf(Point(210.0, 180.0), Point(960.0, 260.0), Point(1010.0, 1420.0), Point(150.0, 1350.0))
    val bmp = scene(1200, 1600, Color.rgb(30, 30, 30), Color.WHITE, truth, drawText = false)
    val quad = DocumentDetector.Quad(truth[0], truth[1], truth[2], truth[3])
    val out = PerspectiveWarper.warp(bmp, quad)
    val (ew, eh) = PerspectiveWarper.outputSize(quad)
    assertEquals(ew, out.width)
    assertEquals(eh, out.height)
    // All four inset corners of the output should be paper (white), not background.
    val inset = 12
    for ((x, y) in listOf(inset to inset, out.width - inset to inset, out.width - inset to out.height - inset, inset to out.height - inset)) {
      val px = out.getPixel(x, y)
      assertTrue("corner ($x,$y) not paper: ${Integer.toHexString(px)}", Color.red(px) > 200 && Color.green(px) > 200)
    }
  }

  // ---------- EXIF ----------

  @Test
  fun exifRotationIsApplied() {
    val raw = Bitmap.createBitmap(400, 300, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.GRAY) }
    val file = store.newFile(TempStore.Area.WORK, "jpg")
    BitmapIO.writeJpeg(raw, file, 90)
    ExifInterface(file).apply {
      setAttribute(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_ROTATE_90.toString())
      saveAttributes()
    }
    val uri = Uri.fromFile(file)
    val info = BitmapIO.readInfo(context, uri)
    assertEquals(300, info.width)
    assertEquals(400, info.height)
    val decoded = BitmapIO.decode(context, uri, 200)
    assertTrue(decoded.height > decoded.width)
    assertTrue(maxOf(decoded.width, decoded.height) <= 200)
    file.delete()
  }

  // ---------- PDF ----------

  @Test
  fun composesMultiPagePdfReadableByPlatform() {
    val pages = listOf(page(1240, 1754), page(1754, 1240), page(800, 2400)).map { Uri.fromFile(it).toString() }
    val composer = PdfComposer(context, store)
    val result = composer.compose(
      pages,
      PdfComposer.Options(PdfComposer.PageSize.A4, PdfComposer.Quality.BALANCED, PdfComposer.Orientation.AUTO),
    )
    val bytes = result.file.readBytes()
    assertTrue(String(bytes, 0, 8, Charsets.US_ASCII).startsWith("%PDF-1.4"))
    assertTrue(String(bytes, bytes.size - 6, 6, Charsets.US_ASCII).contains("%%EOF"))

    ParcelFileDescriptor.open(result.file, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
      PdfRenderer(fd).use { r ->
        assertEquals(3, r.pageCount)
        r.openPage(0).use { p -> assertEquals(595, p.width); assertEquals(842, p.height) }   // portrait A4
        r.openPage(1).use { p -> assertEquals(842, p.width); assertEquals(595, p.height) }   // landscape A4 (auto)
        r.openPage(2).use { p ->
          assertEquals(595, p.width)
          val bmp = Bitmap.createBitmap(p.width, p.height, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
          p.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
          // Tall narrow image is centered: middle column dark (image), far left margin white.
          assertTrue(Color.red(bmp.getPixel(p.width / 2, p.height / 2)) < 100)
          assertTrue(Color.red(bmp.getPixel(5, p.height / 2)) > 240)
        }
      }
    }
    result.file.delete()
  }

  @Test
  fun layoutNeverStretches() {
    val o = PdfComposer.Options(PdfComposer.PageSize.LETTER, PdfComposer.Quality.HIGH, PdfComposer.Orientation.PORTRAIT)
    val l = PdfComposer.layout(3000, 1000, o)
    assertEquals(612.0, l.pageW, 0.01)
    assertEquals(3.0, l.w / l.h, 0.001)
    assertTrue(l.x >= 0 && l.y >= 0 && l.x + l.w <= l.pageW + 1e-6 && l.y + l.h <= l.pageH + 1e-6)

    val orig = PdfComposer.layout(2000, 1000, o.copy(pageSize = PdfComposer.PageSize.ORIGINAL))
    assertEquals(720.0, orig.pageW, 0.01) // 2000 px at 200 dpi = 10 in = 720 pt
    assertEquals(360.0, orig.pageH, 0.01)
  }

  @Test
  fun failedComposeLeavesNoPartialFile() {
    val before = store.dir(TempStore.Area.PDF).listFiles()?.size ?: 0
    val bad = File(context.cacheDir, "not-an-image.jpg").apply { writeText("nope") }
    try {
      PdfComposer(context, store).compose(
        listOf(Uri.fromFile(bad).toString()),
        PdfComposer.Options(PdfComposer.PageSize.A4, PdfComposer.Quality.SMALL, PdfComposer.Orientation.AUTO),
      )
      error("Expected failure")
    } catch (_: BitmapIO.DecodeException) {
    }
    assertEquals(before, store.dir(TempStore.Area.PDF).listFiles()?.size ?: 0)
    bad.delete()
  }

  @Test
  fun tempStoreRejectsPathsOutsideAppStorage() {
    assertNull(store.toFile("file:///sdcard/DCIM/photo.jpg"))
    assertNull(store.toFile("content://media/external/images/1"))
    val f = store.newFile(TempStore.Area.RENDER, "jpg").apply { writeText("x") }
    assertNotNull(store.toFile(Uri.fromFile(f).toString()))
    f.delete()
  }

  // ---------- helpers ----------

  private fun detect(bmp: Bitmap): DocumentDetector.Result {
    val mat = Mat()
    Utils.bitmapToMat(bmp, mat)
    return DocumentDetector().detect(mat).also { mat.release() }
  }

  private fun assertCornersNear(truth: List<Point>, q: DocumentDetector.Quad, tolerance: Double) {
    q.points().zip(truth).forEachIndexed { i, (got, want) ->
      val d = hypot(got.x - want.x, got.y - want.y)
      assertTrue("corner $i off by ${"%.1f".format(d)}px (tol ${"%.1f".format(tolerance)}): got $got want $want", d <= tolerance)
    }
  }

  private fun scene(w: Int, h: Int, background: Int, paper: Int, corners: List<Point>, drawText: Boolean = true): Bitmap {
    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    c.drawColor(background)
    val path = Path().apply {
      moveTo(corners[0].x.toFloat(), corners[0].y.toFloat())
      corners.drop(1).forEach { lineTo(it.x.toFloat(), it.y.toFloat()) }
      close()
    }
    // Soft shadow + paper
    c.drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = paper })
    if (drawText) {
      val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(60, 60, 60); strokeWidth = 6f }
      for (i in 0 until 14) {
        val t = 0.15 + i * 0.05
        val l = lerp(lerp(corners[0], corners[3], t), lerp(corners[1], corners[2], t), 0.12)
        val r = lerp(lerp(corners[0], corners[3], t), lerp(corners[1], corners[2], t), if (i % 3 == 2) 0.6 else 0.85)
        c.drawLine(l.x.toFloat(), l.y.toFloat(), r.x.toFloat(), r.y.toFloat(), ink)
      }
    }
    return bmp
  }

  private fun page(w: Int, h: Int): File {
    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.rgb(20, 20, 20)) }
    val f = store.newFile(TempStore.Area.WORK, "jpg")
    BitmapIO.writeJpeg(bmp, f, 85)
    bmp.recycle()
    assertNotNull(BitmapFactory.decodeFile(f.path))
    return f
  }

  private fun lerp(a: Point, b: Point, t: Double) = Point(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
}
