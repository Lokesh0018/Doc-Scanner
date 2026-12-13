package com.folio.scanner.imaging

import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.core.Size
import org.opencv.imgproc.Imgproc
import java.util.ArrayList
import kotlin.math.max

/**
 * Page enhancement filters (OpenCV). Every call starts from the cropped master, so switching filters
 * never stacks or degrades quality (non-destructive, plan Phase 4).
 *
 * - ORIGINAL:   unchanged colour.
 * - ENHANCED:   illumination flattening (removes shadows / uneven light, whitens paper) + gentle
 *               local contrast. Colour is preserved.
 * - GRAYSCALE:  luminance only.
 * - BLACK_WHITE: illumination-flattened grayscale → adaptive threshold → speck removal.
 *
 * Parameters scale with image size so previews and full pages look the same.
 */
object PageFilters {

  enum class Filter { ORIGINAL, ENHANCED, GRAYSCALE, BLACK_WHITE }

  fun parse(name: String): Filter = when (name) {
    "enhanced" -> Filter.ENHANCED
    "grayscale" -> Filter.GRAYSCALE
    "blackWhite" -> Filter.BLACK_WHITE
    else -> Filter.ORIGINAL
  }

  /** [rgba] CV_8UC4 in, returns a new CV_8UC4 Mat. [rgba] is not modified. */
  fun apply(rgba: Mat, filter: Filter): Mat {
    val out = Mat()
    when (filter) {
      Filter.ORIGINAL -> rgba.copyTo(out)
      Filter.GRAYSCALE -> {
        val g = gray(rgba)
        Imgproc.cvtColor(g, out, Imgproc.COLOR_GRAY2RGBA)
        g.release()
      }
      Filter.ENHANCED -> {
        val rgb = Mat()
        Imgproc.cvtColor(rgba, rgb, Imgproc.COLOR_RGBA2RGB)
        val planes = ArrayList<Mat>()
        Core.split(rgb, planes)
        val flat = planes.map { p -> flatten(p).also { p.release() } }
        val merged = Mat()
        Core.merge(flat, merged)
        flat.forEach { it.release() }
        // Gentle local contrast on lightness only (colours stay natural).
        val lab = Mat()
        Imgproc.cvtColor(merged, lab, Imgproc.COLOR_RGB2Lab)
        val labPlanes = ArrayList<Mat>()
        Core.split(lab, labPlanes)
        val clahe = Imgproc.createCLAHE(1.6, Size(8.0, 8.0))
        val l2 = Mat()
        clahe.apply(labPlanes[0], l2)
        labPlanes[0].release()
        labPlanes[0] = l2
        Core.merge(labPlanes, lab)
        labPlanes.forEach { it.release() }
        Imgproc.cvtColor(lab, merged, Imgproc.COLOR_Lab2RGB)
        Imgproc.cvtColor(merged, out, Imgproc.COLOR_RGB2RGBA)
        listOf(rgb, merged, lab).forEach { it.release() }
      }
      Filter.BLACK_WHITE -> {
        val g = gray(rgba)
        val flat = flatten(g)
        g.release()
        val block = oddAtLeast(max(flat.cols(), flat.rows()) / 40, 15)
        val bw = Mat()
        Imgproc.adaptiveThreshold(flat, bw, 255.0, Imgproc.ADAPTIVE_THRESH_GAUSSIAN_C, Imgproc.THRESH_BINARY, block, 12.0)
        flat.release()
        // Remove isolated dark specks without eroding thin strokes.
        Imgproc.medianBlur(bw, bw, 3)
        Imgproc.cvtColor(bw, out, Imgproc.COLOR_GRAY2RGBA)
        bw.release()
      }
    }
    return out
  }

  /** Rotates clockwise by 0/90/180/270 into a new Mat. */
  fun rotate(src: Mat, degrees: Int): Mat {
    val out = Mat()
    when (((degrees % 360) + 360) % 360) {
      90 -> Core.rotate(src, out, Core.ROTATE_90_CLOCKWISE)
      180 -> Core.rotate(src, out, Core.ROTATE_180)
      270 -> Core.rotate(src, out, Core.ROTATE_90_COUNTERCLOCKWISE)
      else -> src.copyTo(out)
    }
    return out
  }

  private fun gray(rgba: Mat): Mat {
    val g = Mat()
    Imgproc.cvtColor(rgba, g, Imgproc.COLOR_RGBA2GRAY)
    return g
  }

  /**
   * Illumination flattening for one 8-bit plane: estimate the paper background (ink removed by a
   * dilation, smoothed by a large median), then divide it out so the paper becomes uniformly white
   * while ink keeps its relative darkness.
   */
  private fun flatten(plane: Mat): Mat {
    // The background is low-frequency: estimate it at 1/4 resolution, then upscale (≈16× faster).
    val small = Mat()
    Imgproc.resize(plane, small, Size(), 0.25, 0.25, Imgproc.INTER_AREA)
    val longEdge = max(small.cols(), small.rows())
    val k = oddAtLeast(longEdge / 150, 3)
    Imgproc.dilate(small, small, Imgproc.getStructuringElement(Imgproc.MORPH_RECT, Size(k.toDouble(), k.toDouble())))
    Imgproc.medianBlur(small, small, oddAtLeast(longEdge / 40, 7).coerceAtMost(101))
    val bg = Mat()
    Imgproc.resize(small, bg, plane.size(), 0.0, 0.0, Imgproc.INTER_LINEAR)
    small.release()

    val p32 = Mat()
    val b32 = Mat()
    plane.convertTo(p32, CvType.CV_32F)
    bg.convertTo(b32, CvType.CV_32F)
    Core.max(b32, org.opencv.core.Scalar(1.0), b32)
    val ratio = Mat()
    Core.divide(p32, b32, ratio, 255.0)
    val out = Mat()
    ratio.convertTo(out, CvType.CV_8U) // saturates: paper → 255, ink keeps relative darkness
    Core.normalize(out, out, 0.0, 255.0, Core.NORM_MINMAX)
    listOf(bg, p32, b32, ratio).forEach { it.release() }
    return out
  }

  private fun oddAtLeast(v: Int, min: Int): Int {
    val x = max(v, min)
    return if (x % 2 == 0) x + 1 else x
  }
}
