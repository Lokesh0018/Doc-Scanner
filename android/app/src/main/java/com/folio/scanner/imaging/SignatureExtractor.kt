package com.folio.scanner.imaging

import android.graphics.Bitmap
import android.graphics.Color
import org.opencv.android.Utils
import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.core.Rect
import org.opencv.core.Scalar
import org.opencv.core.Size
import org.opencv.imgproc.Imgproc
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Turns a photo of a signature on paper into a transparent PNG:
 *  1. grayscale, then flat-field the lighting: the paper is estimated with a morphological close
 *     (removes the dark strokes) + blur at quarter resolution, and the image is divided by it;
 *  2. Otsu threshold on the ink strength (255 − normalised), shifted by the sensitivity;
 *  3. small connected components (specks) and large border-touching blobs (shadows, desk) dropped;
 *  4. alpha = ink strength ramped around the threshold (anti-aliased, not a hard 0/1 mask),
 *     limited to the slightly dilated clean mask and feathered with a small blur;
 *  5. cropped to the ink bounding box + padding; colour = chosen ink colour or the original pixel.
 */
object SignatureExtractor {
  const val MAX_EDGE = 2000

  class NoInkException : Exception("No signature was found in this image")

  sealed class Ink {
    object Original : Ink()
    data class Solid(val r: Int, val g: Int, val b: Int) : Ink()
  }

  /** PNG size, and its top-left / the decoded source size (for carrying a user crop across runs). */
  data class Result(
    val width: Int,
    val height: Int,
    val offsetX: Int,
    val offsetY: Int,
    val sourceWidth: Int,
    val sourceHeight: Int,
  )

  private val HEX = Regex("^#([0-9a-fA-F]{6})$")

  /** "original" or "#RRGGBB". */
  fun parseInk(value: String): Ink {
    if (value == "original") return Ink.Original
    val m = HEX.matchEntire(value) ?: throw IllegalArgumentException("Invalid ink colour")
    val rgb = m.groupValues[1].toInt(16)
    return Ink.Solid((rgb shr 16) and 0xFF, (rgb shr 8) and 0xFF, rgb and 0xFF)
  }

  /**
   * Extracts the signature from [bitmap] (ARGB_8888; not recycled here) and writes a PNG to [file].
   * [sensitivity] 0..1: higher keeps fainter strokes (lower threshold).
   * Throws [NoInkException] when nothing that looks like ink is left.
   */
  fun extract(bitmap: Bitmap, ink: Ink, sensitivity: Double, file: File): Result {
    val rgba = Mat()
    val gray = Mat()
    val small = Mat()
    val bg = Mat()
    val norm = Mat()
    val dark = Mat()
    val mask = Mat()
    val labels = Mat()
    val stats = Mat()
    val centroids = Mat()
    val alpha = Mat()
    val grown = Mat()
    var kernel: Mat? = null
    var dilateKernel: Mat? = null
    try {
      Utils.bitmapToMat(bitmap, rgba) // CV_8UC4, RGBA order
      Imgproc.cvtColor(rgba, gray, Imgproc.COLOR_RGBA2GRAY)
      val w = gray.cols()
      val h = gray.rows()
      require(w >= 16 && h >= 16) { "Image is too small" }

      // 1. Paper estimate at quarter resolution (cheap), back to full size, then flat-field.
      val sw = max(1, w / 4)
      val sh = max(1, h / 4)
      Imgproc.resize(gray, small, Size(sw.toDouble(), sh.toDouble()), 0.0, 0.0, Imgproc.INTER_AREA)
      var k = (min(sw, sh) / 12).coerceIn(7, 61)
      if (k % 2 == 0) k += 1
      kernel = Imgproc.getStructuringElement(Imgproc.MORPH_ELLIPSE, Size(k.toDouble(), k.toDouble()))
      Imgproc.morphologyEx(small, small, Imgproc.MORPH_CLOSE, kernel)
      Imgproc.GaussianBlur(small, small, Size(0.0, 0.0), k / 2.0)
      Imgproc.resize(small, bg, Size(w.toDouble(), h.toDouble()), 0.0, 0.0, Imgproc.INTER_LINEAR)
      Core.max(bg, Scalar(1.0), bg) // never divide by zero
      Core.divide(gray, bg, norm, 255.0) // paper → ~255, saturating
      Core.bitwise_not(norm, dark) // ink strength 0..255

      // 2. Threshold: Otsu, moved by the sensitivity, with a floor so blank paper stays empty.
      val s = sensitivity.coerceIn(0.0, 1.0)
      val otsu = Imgproc.threshold(dark, mask, 0.0, 255.0, Imgproc.THRESH_BINARY or Imgproc.THRESH_OTSU)
      val floor = 10.0 + 20.0 * (1.0 - s)
      val t = (otsu * (1.5 - s)).coerceIn(floor, 220.0)
      Imgproc.threshold(dark, mask, t, 255.0, Imgproc.THRESH_BINARY)

      // 3. Connected components: drop specks and big blobs touching the border.
      val n = Imgproc.connectedComponentsWithStats(mask, labels, stats, centroids, 8, CvType.CV_32S)
      val minArea = max(6, ((w.toLong() * h) / 60_000L).toInt())
      val keep = BooleanArray(max(n, 1))
      var left = w
      var top = h
      var right = -1
      var bottom = -1
      val row = IntArray(5)
      for (i in 1 until n) {
        stats.get(i, 0, row) // left, top, width, height, area
        val cx = row[Imgproc.CC_STAT_LEFT]
        val cy = row[Imgproc.CC_STAT_TOP]
        val cw = row[Imgproc.CC_STAT_WIDTH]
        val ch = row[Imgproc.CC_STAT_HEIGHT]
        val area = row[Imgproc.CC_STAT_AREA]
        val touchesBorder = cx == 0 || cy == 0 || cx + cw >= w || cy + ch >= h
        val huge = cw.toLong() * ch > (w.toLong() * h) * 2 / 5
        if (area < minArea || (touchesBorder && huge)) continue
        keep[i] = true
        left = min(left, cx)
        top = min(top, cy)
        right = max(right, cx + cw)
        bottom = max(bottom, cy + ch)
      }
      if (right < 0 || bottom < 0) throw NoInkException()

      val lab = IntArray(w * h)
      labels.get(0, 0, lab)
      val clean = ByteArray(w * h)
      for (i in lab.indices) if (keep[lab[i]]) clean[i] = 0xFF.toByte()
      mask.put(0, 0, clean)

      // 4. Soft alpha from the ink strength, limited to the (slightly grown) clean mask.
      val lo = t * 0.55
      val hi = min(255.0, max(t * 1.6 + 10.0, lo + 16.0))
      val gain = 255.0 / (hi - lo)
      dark.convertTo(alpha, CvType.CV_8U, gain, -lo * gain) // saturating ramp
      dilateKernel = Imgproc.getStructuringElement(Imgproc.MORPH_ELLIPSE, Size(5.0, 5.0))
      Imgproc.dilate(mask, grown, dilateKernel)
      Core.bitwise_and(alpha, grown, alpha)
      Imgproc.GaussianBlur(alpha, alpha, Size(3.0, 3.0), 0.0)

      // 5. Crop to the ink + padding.
      val pad = max(4, (max(right - left, bottom - top) * 0.03).roundToInt())
      val x0 = max(0, left - pad)
      val y0 = max(0, top - pad)
      val x1 = min(w, right + pad)
      val y1 = min(h, bottom + pad)
      val cw = x1 - x0
      val ch = y1 - y0
      val rect = Rect(x0, y0, cw, ch)

      val a = ByteArray(cw * ch)
      val aCrop = alpha.submat(rect).clone()
      try { aCrop.get(0, 0, a) } finally { aCrop.release() }
      val src: ByteArray? = if (ink is Ink.Original) {
        val buf = ByteArray(cw * ch * 4)
        val cCrop = rgba.submat(rect).clone()
        try { cCrop.get(0, 0, buf) } finally { cCrop.release() }
        buf
      } else null

      val colors = IntArray(cw * ch)
      for (i in colors.indices) {
        val av = a[i].toInt() and 0xFF
        colors[i] = when (ink) {
          is Ink.Solid -> Color.argb(av, ink.r, ink.g, ink.b)
          Ink.Original -> {
            val p = i * 4
            Color.argb(av, src!![p].toInt() and 0xFF, src[p + 1].toInt() and 0xFF, src[p + 2].toInt() and 0xFF)
          }
        }
      }
      val out = Bitmap.createBitmap(cw, ch, Bitmap.Config.ARGB_8888)
      try {
        out.setHasAlpha(true)
        out.setPixels(colors, 0, cw, 0, 0, cw, ch)
        writePng(out, file)
      } finally {
        out.recycle()
      }
      return Result(cw, ch, x0, y0, w, h)
    } finally {
      rgba.release(); gray.release(); small.release(); bg.release(); norm.release(); dark.release()
      mask.release(); labels.release(); stats.release(); centroids.release(); alpha.release(); grown.release()
      kernel?.release(); dilateKernel?.release()
    }
  }

  fun writePng(bitmap: Bitmap, file: File) {
    FileOutputStream(file).use { out ->
      if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)) {
        throw IOException("PNG encoding failed")
      }
      out.fd.sync()
    }
  }
}
