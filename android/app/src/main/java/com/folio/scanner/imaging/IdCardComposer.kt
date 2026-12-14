package com.folio.scanner.imaging

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.net.Uri
import java.io.File
import kotlin.math.max
import kotlin.math.min

/**
 * Draws ID card images onto one white sheet at true size (ID card scan mode).
 *
 * The geometry (sheet size, card box size and positions, all in pixels) is computed in JS
 * (src/domain/idcard.ts) so that sheet pixels map 1:1 to the PDF page: the sheet has exactly the
 * page's aspect ratio and is placed edge-to-edge by PdfComposer, so a box of
 * 85.6 mm × dpi / 25.4 px prints as 85.6 mm.
 *
 * Memory: one sheet bitmap plus one card bitmap (decoded no larger than the card box) at a time.
 */
object IdCardComposer {

  data class Geometry(
    val pageWidth: Int,
    val pageHeight: Int,
    val cardWidth: Int,
    val cardHeight: Int,
    val left: Int,
    val tops: List<Int>,
  ) {
    fun validate(cardCount: Int) {
      require(cardCount in 1..2) { "Expected 1 or 2 card images" }
      require(tops.size >= cardCount) { "Missing card position" }
      require(pageWidth in 64..MAX_SHEET_EDGE && pageHeight in 64..MAX_SHEET_EDGE) { "Invalid sheet size" }
      require(cardWidth > 0 && cardHeight > 0) { "Invalid card size" }
      require(left >= 0 && left + cardWidth <= pageWidth) { "Card does not fit the sheet" }
      tops.take(cardCount).forEach { top ->
        require(top >= 0 && top + cardHeight <= pageHeight) { "Card does not fit the sheet" }
      }
    }
  }

  data class Output(val width: Int, val height: Int)

  /** Composes [imageUris] (front, then optional back) and writes a JPEG to [target]. */
  fun compose(context: Context, imageUris: List<String>, g: Geometry, target: File, jpegQuality: Int): Output {
    g.validate(imageUris.size)
    val sheet = Bitmap.createBitmap(g.pageWidth, g.pageHeight, Bitmap.Config.ARGB_8888)
    try {
      val canvas = Canvas(sheet)
      canvas.drawColor(Color.WHITE)
      val imagePaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)
      val outlinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        color = OUTLINE_COLOR
        strokeWidth = OUTLINE_WIDTH_PX
      }

      imageUris.forEachIndexed { i, uri ->
        val top = g.tops[i]
        val box = RectF(
          g.left.toFloat(),
          top.toFloat(),
          (g.left + g.cardWidth).toFloat(),
          (top + g.cardHeight).toFloat(),
        )
        drawCard(context, canvas, Uri.parse(uri), box, imagePaint)
        // Hairline just outside the box so it never covers card pixels; helps cutting.
        val half = OUTLINE_WIDTH_PX / 2f
        canvas.drawRect(box.left - half, box.top - half, box.right + half, box.bottom + half, outlinePaint)
      }

      BitmapIO.writeJpeg(sheet, target, jpegQuality)
      return Output(sheet.width, sheet.height)
    } finally {
      sheet.recycle()
    }
  }

  private fun drawCard(context: Context, canvas: Canvas, uri: Uri, box: RectF, paint: Paint) {
    // Decode no larger than needed: the card's long edge is the box's long edge after rotation.
    val maxEdge = max(box.width(), box.height()).toInt().coerceAtLeast(1)
    var card = BitmapIO.decode(context, uri, maxEdge)
    try {
      if (card.height > card.width) {
        // Portrait capture of a landscape card: turn it landscape (clockwise).
        val m = Matrix().apply { setRotate(90f) }
        val rotated = Bitmap.createBitmap(card, 0, 0, card.width, card.height, m, true)
        if (rotated !== card) {
          card.recycle()
          card = rotated
        }
      }
      // Contain: fit inside the box preserving aspect ratio, centred; white letterbox, no stretch.
      val scale = min(box.width() / card.width, box.height() / card.height)
      val w = card.width * scale
      val h = card.height * scale
      val dst = RectF(
        box.left + (box.width() - w) / 2f,
        box.top + (box.height() - h) / 2f,
        box.left + (box.width() + w) / 2f,
        box.top + (box.height() + h) / 2f,
      )
      canvas.drawBitmap(card, Rect(0, 0, card.width, card.height), dst, paint)
    } finally {
      card.recycle()
    }
  }

  private const val MAX_SHEET_EDGE = 6000
  private const val OUTLINE_WIDTH_PX = 1f
  private val OUTLINE_COLOR = Color.rgb(0xD6, 0xD6, 0xD6)
}
