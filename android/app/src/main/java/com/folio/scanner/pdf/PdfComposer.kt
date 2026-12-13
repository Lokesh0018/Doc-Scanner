package com.folio.scanner.pdf

import android.content.Context
import android.net.Uri
import com.folio.scanner.imaging.BitmapIO
import com.folio.scanner.storage.TempStore
import java.io.File
import java.io.FileOutputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Turns an ordered list of page images into a PDF in app-private storage.
 * Memory is bounded: one decoded page bitmap exists at a time and is recycled before the next.
 */
class PdfComposer(private val context: Context, private val store: TempStore) {

  enum class PageSize { A4, LETTER, ORIGINAL }
  enum class Quality(val dpi: Int, val jpegQuality: Int) { HIGH(300, 90), BALANCED(200, 82), SMALL(130, 70) }
  enum class Orientation { AUTO, PORTRAIT, LANDSCAPE }

  data class Options(val pageSize: PageSize, val quality: Quality, val orientation: Orientation)
  data class Result(val file: File, val pageCount: Int)

  /** Page geometry in PDF points (1/72 inch). Pure function — unit-testable. */
  data class Layout(val pageW: Double, val pageH: Double, val x: Double, val y: Double, val w: Double, val h: Double)

  fun compose(
    imageUris: List<String>,
    options: Options,
    isCancelled: () -> Boolean = { false },
    onProgress: (done: Int, total: Int) -> Unit = { _, _ -> },
  ): Result {
    require(imageUris.isNotEmpty()) { "No pages to export" }
    val target = store.newFile(TempStore.Area.PDF, "pdf")
    var success = false
    try {
      FileOutputStream(target).use { fos ->
        val writer = JpegPdfWriter(fos.buffered(256 * 1024))
        onProgress(0, imageUris.size)
        imageUris.forEachIndexed { i, uriString ->
          if (isCancelled()) throw InterruptedException("Cancelled")
          addPage(writer, Uri.parse(uriString), options)
          onProgress(i + 1, imageUris.size)
        }
        writer.finish()
        fos.flush()
        fos.fd.sync()
        writer.close()
        success = true
        return Result(target, writer.pageCount)
      }
    } finally {
      if (!success) target.delete() // never leave a partial PDF behind
    }
  }

  private fun addPage(writer: JpegPdfWriter, uri: Uri, options: Options) {
    val info = BitmapIO.readInfo(context, uri)
    val layout = layout(info.width, info.height, options)
    // Pixels needed to fill the drawn rectangle at the requested DPI; never upscale.
    val neededLongEdge = (max(layout.w, layout.h) / 72.0 * options.quality.dpi).roundToInt()
    val maxEdge = min(max(info.width, info.height), neededLongEdge).coerceAtLeast(1)

    val bitmap = BitmapIO.decode(context, uri, maxEdge)
    val jpeg = store.newFile(TempStore.Area.WORK, "jpg")
    try {
      BitmapIO.writeJpeg(bitmap, jpeg, options.quality.jpegQuality)
      writer.addJpegPage(jpeg, bitmap.width, bitmap.height, layout.pageW, layout.pageH, layout.x, layout.y, layout.w, layout.h)
    } finally {
      bitmap.recycle()
      jpeg.delete()
    }
  }

  companion object {
    const val A4_W = 595.276
    const val A4_H = 841.89
    const val LETTER_W = 612.0
    const val LETTER_H = 792.0
    /** "Original" pages are sized as if the image were 200 DPI; capped to the PDF 200-inch limit. */
    private const val ORIGINAL_DPI = 200.0
    private const val MAX_PT = 14400.0

    fun layout(imgW: Int, imgH: Int, o: Options): Layout {
      val landscapeImage = imgW > imgH
      if (o.pageSize == PageSize.ORIGINAL) {
        var w = imgW / ORIGINAL_DPI * 72
        var h = imgH / ORIGINAL_DPI * 72
        val f = min(1.0, MAX_PT / max(w, h))
        w *= f; h *= f
        return Layout(w, h, 0.0, 0.0, w, h)
      }
      val (shortSide, longSide) = if (o.pageSize == PageSize.A4) A4_W to A4_H else LETTER_W to LETTER_H
      val landscapePage = when (o.orientation) {
        Orientation.AUTO -> landscapeImage
        Orientation.PORTRAIT -> false
        Orientation.LANDSCAPE -> true
      }
      val pageW = if (landscapePage) longSide else shortSide
      val pageH = if (landscapePage) shortSide else longSide
      // Contain: fit inside the page preserving aspect ratio, centered. No stretching, no clipping.
      val scale = min(pageW / imgW, pageH / imgH)
      val w = imgW * scale
      val h = imgH * scale
      return Layout(pageW, pageH, (pageW - w) / 2, (pageH - h) / 2, w, h)
    }
  }
}
