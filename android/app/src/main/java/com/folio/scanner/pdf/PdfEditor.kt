package com.folio.scanner.pdf

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import com.folio.scanner.imaging.BitmapIO
import com.folio.scanner.storage.TempStore
import java.io.File
import java.io.FileOutputStream
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * PDF tools engine (merge, extract, reorder/rotate/delete, compress): every output page is a
 * source page rendered with the platform PdfRenderer, rotated, JPEG-encoded and written with
 * [JpegPdfWriter] at the source page's size in points (rotated pages swap width and height),
 * so pages keep their physical size.
 *
 * Optional image stamps (e.g. signatures: transparent PNGs) are drawn with alpha onto the final,
 * rotated page before JPEG encoding.
 *
 * Memory is bounded: one source renderer, one page and at most two page bitmaps (render + rotated)
 * plus one stamp bitmap exist at a time; each is recycled before the next.
 */
class PdfEditor(private val store: TempStore) {

  /** Image placed on the final (rotated) page; x/y/width/height are fractions, origin top-left. */
  data class Stamp(val file: File, val x: Double, val y: Double, val width: Double, val height: Double)
  data class PageRef(val index: Int, val rotation: Int, val stamps: List<Stamp> = emptyList())
  data class Source(val file: File, val pages: List<PageRef>)
  data class Options(val dpi: Int, val jpegQuality: Int)

  fun edit(
    sources: List<Source>,
    options: Options,
    isCancelled: () -> Boolean = { false },
    onProgress: (done: Int, total: Int) -> Unit = { _, _ -> },
  ): PdfComposer.Result {
    val total = sources.sumOf { it.pages.size }
    require(total > 0) { "No pages selected" }
    val target = store.newFile(TempStore.Area.PDF, "pdf")
    var success = false
    try {
      FileOutputStream(target).use { fos ->
        val writer = JpegPdfWriter(fos.buffered(256 * 1024))
        var done = 0
        onProgress(0, total)
        for (source in sources) {
          if (isCancelled()) throw InterruptedException("Cancelled")
          val fd = ParcelFileDescriptor.open(source.file, ParcelFileDescriptor.MODE_READ_ONLY)
          try {
            val renderer = try {
              PdfRenderer(fd)
            } catch (e: SecurityException) {
              throw IllegalArgumentException("This PDF is password-protected and can't be edited.")
            }
            try {
              for (ref in source.pages) {
                if (isCancelled()) throw InterruptedException("Cancelled")
                require(ref.index in 0 until renderer.pageCount) { "Page ${ref.index + 1} doesn't exist" }
                addPage(writer, renderer, ref, options)
                done++
                onProgress(done, total)
              }
            } finally {
              renderer.close()
            }
          } finally {
            fd.close()
          }
        }
        if (isCancelled()) throw InterruptedException("Cancelled")
        writer.finish()
        fos.flush()
        fos.fd.sync()
        writer.close()
        success = true
        return PdfComposer.Result(target, writer.pageCount)
      }
    } finally {
      if (!success) target.delete() // never leave a partial PDF behind
    }
  }

  private class Rendered(val bitmap: Bitmap, val wPt: Double, val hPt: Double)

  private fun render(renderer: PdfRenderer, index: Int, dpi: Int): Rendered =
    renderer.openPage(index).use { page ->
      // PdfRenderer reports page size in points (1/72 inch), with the page's own /Rotate applied.
      val wPt = page.width.toDouble().coerceAtLeast(1.0)
      val hPt = page.height.toDouble().coerceAtLeast(1.0)
      val (pxW, pxH) = pixelSize(wPt, hPt, dpi)
      val bmp = Bitmap.createBitmap(pxW, pxH, Bitmap.Config.ARGB_8888)
      try {
        bmp.eraseColor(Color.WHITE) // transparent areas become white, not black, in the JPEG
        page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
      } catch (e: Throwable) {
        bmp.recycle()
        throw e
      }
      Rendered(bmp, wPt, hPt)
    }

  private fun addPage(writer: JpegPdfWriter, renderer: PdfRenderer, ref: PageRef, options: Options) {
    val rotation = normalizeRotation(ref.rotation)
    val page = render(renderer, ref.index, options.dpi)
    var out: Bitmap = page.bitmap
    val jpeg = store.newFile(TempStore.Area.WORK, "jpg")
    try {
      if (rotation != 0) {
        // Draw rotated into a new mutable bitmap (stamps need a mutable canvas afterwards).
        val src = page.bitmap
        val swap = rotation == 90 || rotation == 270
        out = Bitmap.createBitmap(if (swap) src.height else src.width, if (swap) src.width else src.height, Bitmap.Config.ARGB_8888)
        val m = Matrix()
        m.postRotate(rotation.toFloat())
        when (rotation) {
          90 -> m.postTranslate(src.height.toFloat(), 0f)
          180 -> m.postTranslate(src.width.toFloat(), src.height.toFloat())
          270 -> m.postTranslate(0f, src.width.toFloat())
        }
        Canvas(out).drawBitmap(src, m, Paint(Paint.FILTER_BITMAP_FLAG))
        src.recycle() // free the unrotated copy before stamping/encoding
      }
      if (ref.stamps.isNotEmpty()) drawStamps(out, ref.stamps)
      BitmapIO.writeJpeg(out, jpeg, options.jpegQuality)
      val swap = rotation == 90 || rotation == 270
      val w = if (swap) page.hPt else page.wPt
      val h = if (swap) page.wPt else page.hPt
      writer.addJpegPage(jpeg, out.width, out.height, w, h, 0.0, 0.0, w, h)
    } finally {
      if (!page.bitmap.isRecycled) page.bitmap.recycle()
      if (!out.isRecycled) out.recycle()
      jpeg.delete()
    }
  }

  /** Draws each stamp (PNG with alpha) into its rectangle on [page]; one stamp bitmap at a time. */
  private fun drawStamps(page: Bitmap, stamps: List<Stamp>) {
    val canvas = Canvas(page)
    val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
    for (stamp in stamps) {
      val left = (stamp.x * page.width).toFloat()
      val top = (stamp.y * page.height).toFloat()
      val dst = RectF(left, top, left + (stamp.width * page.width).toFloat(), top + (stamp.height * page.height).toFloat())
      if (dst.width() < 1f || dst.height() < 1f) continue
      val bmp = decodeStamp(stamp.file, dst.width().roundToInt(), dst.height().roundToInt())
      try {
        canvas.drawBitmap(bmp, null, dst, paint)
      } finally {
        bmp.recycle()
      }
    }
  }

  /** Decodes [file] subsampled to no less than the target size (never much bigger than drawn). */
  private fun decodeStamp(file: File, targetW: Int, targetH: Int): Bitmap {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, bounds)
    require(bounds.outWidth > 0 && bounds.outHeight > 0) { "A stamp image couldn't be read" }
    val opts = BitmapFactory.Options().apply {
      inSampleSize = stampSampleSize(bounds.outWidth, bounds.outHeight, targetW, targetH)
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    return BitmapFactory.decodeFile(file.path, opts) ?: throw IllegalArgumentException("A stamp image couldn't be read")
  }

  companion object {
    /** Upper bound on rendered pixels per page (ARGB: 4 bytes each → ≤ 24 MB per bitmap). */
    const val MAX_PIXELS = 6_000_000.0
    const val MAX_EDGE = 5000.0

    /** Largest power-of-two sample size that keeps the decoded stamp ≥ the drawn size. Pure. */
    fun stampSampleSize(srcW: Int, srcH: Int, targetW: Int, targetH: Int): Int {
      var n = 1
      while (srcW / (n * 2) >= max(1, targetW) && srcH / (n * 2) >= max(1, targetH)) n *= 2
      return n
    }

    fun normalizeRotation(r: Int): Int {
      val n = ((r % 360) + 360) % 360
      require(n % 90 == 0) { "Rotation must be a multiple of 90°" }
      return n
    }

    /** Pixel size for a page of [wPt]×[hPt] points at [dpi], capped for memory. Pure. */
    fun pixelSize(wPt: Double, hPt: Double, dpi: Int): Pair<Int, Int> {
      var w = wPt / 72.0 * dpi
      var h = hPt / 72.0 * dpi
      var f = 1.0
      if (w * h > MAX_PIXELS) f = sqrt(MAX_PIXELS / (w * h))
      if (max(w, h) * f > MAX_EDGE) f = MAX_EDGE / max(w, h)
      w *= f
      h *= f
      return w.roundToInt().coerceAtLeast(1) to h.roundToInt().coerceAtLeast(1)
    }
  }
}
