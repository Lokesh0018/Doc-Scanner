package com.folio.scanner.imaging

import android.graphics.Bitmap
import org.opencv.android.Utils
import org.opencv.core.Mat
import org.opencv.core.MatOfPoint2f
import org.opencv.core.Point
import org.opencv.core.Scalar
import org.opencv.core.Size
import org.opencv.imgproc.Imgproc
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Perspective correction with OpenCV: maps an arbitrary convex quad onto an upright rectangle
 * whose size is derived from the quad's own edge lengths (no stretching to a fixed aspect).
 */
object PerspectiveWarper {

  /** Output size: the longer of each pair of opposite edges. */
  fun outputSize(q: DocumentDetector.Quad): Pair<Int, Int> {
    val width = max(DocumentDetector.dist(q.tl, q.tr), DocumentDetector.dist(q.bl, q.br))
    val height = max(DocumentDetector.dist(q.tl, q.bl), DocumentDetector.dist(q.tr, q.br))
    return width.roundToInt().coerceAtLeast(1) to height.roundToInt().coerceAtLeast(1)
  }

  /** [quad] must be in [src]'s pixel space. Returns a new ARGB_8888 bitmap; [src] is untouched. */
  fun warp(src: Bitmap, quad: DocumentDetector.Quad): Bitmap {
    val (outW, outH) = outputSize(quad)
    val srcMat = Mat()
    Utils.bitmapToMat(src, srcMat)

    val from = MatOfPoint2f(quad.tl, quad.tr, quad.br, quad.bl)
    val to = MatOfPoint2f(
      Point(0.0, 0.0),
      Point(outW - 1.0, 0.0),
      Point(outW - 1.0, outH - 1.0),
      Point(0.0, outH - 1.0),
    )
    val transform = Imgproc.getPerspectiveTransform(from, to)
    val dst = Mat()
    Imgproc.warpPerspective(
      srcMat, dst, transform, Size(outW.toDouble(), outH.toDouble()),
      Imgproc.INTER_CUBIC, org.opencv.core.Core.BORDER_CONSTANT, Scalar(255.0, 255.0, 255.0, 255.0),
    )
    val out = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
    Utils.matToBitmap(dst, out)

    listOf(srcMat, from, to, transform, dst).forEach { it.release() }
    return out
  }
}
