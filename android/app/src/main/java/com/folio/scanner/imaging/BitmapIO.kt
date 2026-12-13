package com.folio.scanner.imaging

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Bounded, EXIF-aware image decoding. Full-resolution pixels are never handed to JavaScript;
 * callers request a maximum long edge and receive a bitmap no larger than that.
 */
object BitmapIO {

  data class SourceInfo(
    /** EXIF-corrected dimensions of the full-resolution image. */
    val width: Int,
    val height: Int,
    val mimeType: String,
    val exifOrientation: Int,
  )

  class DecodeException(message: String, cause: Throwable? = null) : IOException(message, cause)

  fun readInfo(context: Context, uri: Uri): SourceInfo {
    val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    open(context, uri).use { BitmapFactory.decodeStream(it, null, opts) }
    if (opts.outWidth <= 0 || opts.outHeight <= 0) {
      throw DecodeException("Unsupported or corrupt image")
    }
    val orientation = readOrientation(context, uri)
    val swap = swapsAxes(orientation)
    return SourceInfo(
      width = if (swap) opts.outHeight else opts.outWidth,
      height = if (swap) opts.outWidth else opts.outHeight,
      mimeType = opts.outMimeType ?: "image/*",
      exifOrientation = orientation,
    )
  }

  /**
   * Decodes [uri] with EXIF orientation applied, so that the long edge is at most [maxEdge].
   * Uses power-of-two subsampling first (cheap, low memory), then an exact scale if needed.
   */
  fun decode(context: Context, uri: Uri, maxEdge: Int): Bitmap {
    val info = readInfo(context, uri)
    val longEdge = max(info.width, info.height)
    var sample = 1
    while (longEdge / (sample * 2) >= maxEdge) sample *= 2

    val opts = BitmapFactory.Options().apply {
      inSampleSize = sample
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    val raw = open(context, uri).use { BitmapFactory.decodeStream(it, null, opts) }
      ?: throw DecodeException("Unsupported or corrupt image")

    val oriented = applyOrientation(raw, info.exifOrientation)
    val currentLong = max(oriented.width, oriented.height)
    if (currentLong <= maxEdge) return oriented

    val scale = maxEdge.toFloat() / currentLong
    val scaled = Bitmap.createScaledBitmap(
      oriented,
      (oriented.width * scale).roundToInt().coerceAtLeast(1),
      (oriented.height * scale).roundToInt().coerceAtLeast(1),
      true,
    )
    if (scaled !== oriented) oriented.recycle()
    return scaled
  }

  fun writeJpeg(bitmap: Bitmap, file: File, quality: Int) {
    FileOutputStream(file).use { out ->
      if (!bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)) {
        throw IOException("JPEG encoding failed")
      }
      out.fd.sync()
    }
  }

  private fun open(context: Context, uri: Uri) =
    context.contentResolver.openInputStream(uri) ?: throw DecodeException("Image could not be opened")

  private fun readOrientation(context: Context, uri: Uri): Int =
    try {
      open(context, uri).use {
        ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
      }
    } catch (_: Exception) {
      ExifInterface.ORIENTATION_NORMAL // formats without EXIF (PNG, some WebP)
    }

  private fun swapsAxes(orientation: Int) = when (orientation) {
    ExifInterface.ORIENTATION_ROTATE_90,
    ExifInterface.ORIENTATION_ROTATE_270,
    ExifInterface.ORIENTATION_TRANSPOSE,
    ExifInterface.ORIENTATION_TRANSVERSE -> true
    else -> false
  }

  private fun applyOrientation(src: Bitmap, orientation: Int): Bitmap {
    val m = Matrix()
    when (orientation) {
      ExifInterface.ORIENTATION_NORMAL, ExifInterface.ORIENTATION_UNDEFINED -> return src
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> m.setScale(-1f, 1f)
      ExifInterface.ORIENTATION_ROTATE_180 -> m.setRotate(180f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> m.setScale(1f, -1f)
      ExifInterface.ORIENTATION_TRANSPOSE -> { m.setRotate(90f); m.postScale(-1f, 1f) }
      ExifInterface.ORIENTATION_ROTATE_90 -> m.setRotate(90f)
      ExifInterface.ORIENTATION_TRANSVERSE -> { m.setRotate(-90f); m.postScale(-1f, 1f) }
      ExifInterface.ORIENTATION_ROTATE_270 -> m.setRotate(-90f)
      else -> return src
    }
    val out = Bitmap.createBitmap(src, 0, 0, src.width, src.height, m, true)
    if (out !== src) src.recycle()
    return out
  }
}
