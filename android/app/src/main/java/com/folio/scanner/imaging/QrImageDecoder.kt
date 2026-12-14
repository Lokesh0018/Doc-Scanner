package com.folio.scanner.imaging

import android.graphics.Bitmap
import org.opencv.core.Core
import org.opencv.core.Mat
import org.opencv.core.Scalar
import org.opencv.core.Size
import org.opencv.imgproc.Imgproc
import org.opencv.objdetect.QRCodeDetector
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import kotlin.math.max

/**
 * QR helpers for still images (no ML Kit): OpenCV QRCodeDetector decoding of a picked photo, and a
 * crisp PNG renderer for generated codes.
 */
object QrImageDecoder {

  /** Long edge (px) the photo is decoded at; bounds memory for 12–200 MP sources. */
  const val DECODE_MAX_EDGE = 2400

  /** Extra long edges tried after the decoded image: small copies help with large, blurry codes. */
  private val SCALED_EDGES = intArrayOf(1200, 640)

  /** Largest PNG edge renderQrPng will produce (2048² ARGB ≈ 16 MB). */
  const val MAX_PNG_EDGE = 2048

  /**
   * Tries the image as decoded, then downscaled copies; each also with a white quiet zone added
   * (tightly cropped screenshots often have none). Returns null when nothing decodes.
   */
  fun decode(gray: Mat): String? {
    val detector = QRCodeDetector()
    val long = max(gray.cols(), gray.rows())
    if (long <= 0) return null
    attempt(detector, gray)?.let { return it }
    var lastEdge = long
    for (target in SCALED_EDGES) {
      val edge = minOf(target, long)
      if (edge >= lastEdge) continue
      lastEdge = edge
      val f = edge.toDouble() / long
      val scaled = Mat()
      try {
        Imgproc.resize(gray, scaled, Size(), f, f, Imgproc.INTER_AREA)
        attempt(detector, scaled)?.let { return it }
      } finally {
        scaled.release()
      }
    }
    return null
  }

  private fun attempt(detector: QRCodeDetector, m: Mat): String? {
    tryDecode(detector, m)?.let { return it }
    val pad = max(8, max(m.cols(), m.rows()) / 10)
    val padded = Mat()
    return try {
      Core.copyMakeBorder(m, padded, pad, pad, pad, pad, Core.BORDER_CONSTANT, Scalar(255.0))
      tryDecode(detector, padded)
    } catch (_: Exception) {
      null
    } finally {
      padded.release()
    }
  }

  private fun tryDecode(detector: QRCodeDetector, m: Mat): String? =
    try {
      val text: String? = detector.detectAndDecode(m)
      if (text.isNullOrEmpty()) null else text
    } catch (_: Exception) {
      null // OpenCV can throw on degenerate detections; treat as "not found"
    }

  /**
   * Renders a QR module matrix ('0'/'1', row-major, [size]×[size]) as a black-on-white PNG with
   * [margin] quiet-zone modules and [scale] px per module. Pure integer fills: no smoothing.
   */
  fun writePng(size: Int, modules: String, scale: Int, margin: Int, file: File): Int {
    require(size in 21..177 && (size - 21) % 4 == 0) { "Invalid QR size" }
    require(modules.length == size * size) { "Module data does not match the QR size" }
    require(scale in 1..64) { "Invalid scale" }
    require(margin in 0..16) { "Invalid margin" }
    val dim = (size + 2 * margin) * scale
    require(dim <= MAX_PNG_EDGE) { "The image would be too large" }

    val pixels = IntArray(dim * dim) { WHITE }
    for (y in 0 until size) {
      val row = y * size
      val py0 = (y + margin) * scale
      for (x in 0 until size) {
        when (modules[row + x]) {
          '1' -> {
            val px0 = (x + margin) * scale
            for (dy in 0 until scale) {
              val start = (py0 + dy) * dim + px0
              java.util.Arrays.fill(pixels, start, start + scale, BLACK)
            }
          }
          '0' -> Unit
          else -> throw IllegalArgumentException("Invalid module data")
        }
      }
    }
    val bmp = Bitmap.createBitmap(pixels, dim, dim, Bitmap.Config.ARGB_8888)
    try {
      FileOutputStream(file).use { out ->
        if (!bmp.compress(Bitmap.CompressFormat.PNG, 100, out)) throw IOException("PNG encoding failed")
        out.fd.sync()
      }
    } catch (e: Throwable) {
      file.delete() // never leave a partial image behind
      throw e
    } finally {
      bmp.recycle()
    }
    return dim
  }

  private const val WHITE = -0x1 // 0xFFFFFFFF
  private const val BLACK = -0x1000000 // 0xFF000000
}
