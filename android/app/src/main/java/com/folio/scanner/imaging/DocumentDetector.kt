package com.folio.scanner.imaging

import org.opencv.core.Core
import org.opencv.core.Mat
import org.opencv.core.MatOfInt
import org.opencv.core.MatOfPoint
import org.opencv.core.MatOfPoint2f
import org.opencv.core.Point
import org.opencv.core.Size
import org.opencv.imgproc.Imgproc
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.atan2
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Finds the dominant four-corner document in an image using OpenCV.
 *
 * Pipeline (runs on a downscaled copy, see [DETECT_MAX_EDGE]):
 *  1. grayscale → Gaussian blur
 *  2. two edge maps: auto-threshold Canny (median-based) and Otsu threshold + morphological close
 *     (the latter helps white paper on light backgrounds where Canny edges are broken)
 *  3. external contours → polygon approximation at several tolerances → convex quads
 *  4. geometric validation (area, convexity, angles, bounds)
 *  5. score = area share × edge support (fraction of the quad outline lying on detected edges)
 *
 * The detector never invents a crop: if nothing passes validation it returns `found = false`
 * and the UI falls back to manual cropping (plan §3 "Failure journey").
 */
class DocumentDetector {

  data class Quad(val tl: Point, val tr: Point, val br: Point, val bl: Point) {
    fun points() = listOf(tl, tr, br, bl)
    fun scaled(f: Double) = Quad(tl.mul(f), tr.mul(f), br.mul(f), bl.mul(f))
    fun toArray(): DoubleArray = points().flatMap { listOf(it.x, it.y) }.toDoubleArray()
  }

  data class Result(val quad: Quad?, val confidence: Double)

  /** [rgba] is a CV_8UC4 or CV_8UC3 Mat. Coordinates in the result are in [rgba]'s pixel space. */
  fun detect(rgba: Mat): Result {
    val w = rgba.cols()
    val h = rgba.rows()
    val imageArea = w.toDouble() * h

    val gray = Mat()
    val conv = if (rgba.channels() == 4) Imgproc.COLOR_RGBA2GRAY else Imgproc.COLOR_RGB2GRAY
    Imgproc.cvtColor(rgba, gray, conv)
    Imgproc.GaussianBlur(gray, gray, Size(5.0, 5.0), 0.0)

    val cannyMap = cannyAuto(gray)
    val otsuMap = otsuEdges(gray)
    // Edge-support map: union of both, slightly dilated to tolerate 1–2px misalignment.
    val support = Mat()
    Core.bitwise_or(cannyMap, otsuMap, support)
    Imgproc.dilate(support, support, Imgproc.getStructuringElement(Imgproc.MORPH_RECT, Size(5.0, 5.0)))

    var best: Quad? = null
    var bestScore = 0.0
    for (map in listOf(cannyMap, otsuMap)) {
      for (quad in candidateQuads(map, imageArea)) {
        if (!isPlausible(quad, w, h, imageArea)) continue
        val areaShare = polygonArea(quad) / imageArea
        val edge = edgeSupport(quad, support)
        val score = edge * (0.6 + 0.4 * min(1.0, areaShare / 0.5))
        if (score > bestScore) {
          bestScore = score
          best = quad
        }
      }
    }

    listOf(gray, cannyMap, otsuMap, support).forEach { it.release() }
    if (best == null || bestScore < MIN_ACCEPT_SCORE) return Result(null, bestScore)
    return Result(best, bestScore.coerceIn(0.0, 1.0))
  }

  private fun cannyAuto(gray: Mat): Mat {
    val median = median(gray)
    val lower = max(0.0, 0.66 * median)
    val upper = min(255.0, 1.33 * median)
    val edges = Mat()
    Imgproc.Canny(gray, edges, lower, upper)
    val k = Imgproc.getStructuringElement(Imgproc.MORPH_RECT, Size(3.0, 3.0))
    Imgproc.dilate(edges, edges, k)
    Imgproc.morphologyEx(edges, edges, Imgproc.MORPH_CLOSE, k)
    return edges
  }

  private fun otsuEdges(gray: Mat): Mat {
    val bin = Mat()
    Imgproc.threshold(gray, bin, 0.0, 255.0, Imgproc.THRESH_BINARY + Imgproc.THRESH_OTSU)
    val k = Imgproc.getStructuringElement(Imgproc.MORPH_RECT, Size(9.0, 9.0))
    Imgproc.morphologyEx(bin, bin, Imgproc.MORPH_CLOSE, k)
    val edges = Mat()
    Imgproc.morphologyEx(bin, edges, Imgproc.MORPH_GRADIENT, Imgproc.getStructuringElement(Imgproc.MORPH_RECT, Size(3.0, 3.0)))
    bin.release()
    return edges
  }

  private fun candidateQuads(edgeMap: Mat, imageArea: Double): List<Quad> {
    val contours = ArrayList<MatOfPoint>()
    val hierarchy = Mat()
    Imgproc.findContours(edgeMap.clone(), contours, hierarchy, Imgproc.RETR_LIST, Imgproc.CHAIN_APPROX_SIMPLE)
    hierarchy.release()

    val big = contours
      .map { it to Imgproc.contourArea(it) }
      .filter { it.second >= MIN_AREA_SHARE * imageArea }
      .sortedByDescending { it.second }
      .take(8)

    val quads = ArrayList<Quad>()
    for ((contour, _) in big) {
      val hullIdx = MatOfInt()
      Imgproc.convexHull(contour, hullIdx)
      val pts = contour.toArray()
      val hull = MatOfPoint2f(*hullIdx.toArray().map { pts[it] }.toTypedArray())
      val peri = Imgproc.arcLength(hull, true)
      for (eps in doubleArrayOf(0.02, 0.03, 0.05, 0.08)) {
        val approx = MatOfPoint2f()
        Imgproc.approxPolyDP(hull, approx, eps * peri, true)
        if (approx.total() == 4L) {
          quads.add(orderCorners(approx.toArray().toList()))
          approx.release()
          break
        }
        approx.release()
      }
      hull.release(); hullIdx.release()
    }
    contours.forEach { it.release() }
    return quads
  }

  private fun isPlausible(q: Quad, w: Int, h: Int, imageArea: Double): Boolean {
    val margin = 2.0
    if (q.points().any { it.x < -margin || it.y < -margin || it.x > w + margin || it.y > h + margin }) return false
    val share = polygonArea(q) / imageArea
    if (share < MIN_AREA_SHARE || share > MAX_AREA_SHARE) return false
    if (!isConvex(q)) return false
    val angles = interiorAngles(q)
    if (angles.any { it < MIN_ANGLE || it > MAX_ANGLE }) return false
    val sides = sides(q)
    if (sides.min() < 0.08 * max(w, h)) return false
    return true
  }

  /** Fraction of points sampled along the quad outline that fall on edge pixels. */
  private fun edgeSupport(q: Quad, support: Mat): Double {
    val pts = q.points()
    var hits = 0
    var total = 0
    val buf = ByteArray(1)
    for (i in 0 until 4) {
      val a = pts[i]
      val b = pts[(i + 1) % 4]
      val samples = 40
      for (s in 1 until samples) {
        val t = s.toDouble() / samples
        val x = (a.x + (b.x - a.x) * t).toInt().coerceIn(0, support.cols() - 1)
        val y = (a.y + (b.y - a.y) * t).toInt().coerceIn(0, support.rows() - 1)
        support.get(y, x, buf)
        if (buf[0].toInt() != 0) hits++
        total++
      }
    }
    return hits.toDouble() / total
  }

  companion object {
    const val DETECT_MAX_EDGE = 1024
    private const val MIN_AREA_SHARE = 0.12
    private const val MAX_AREA_SHARE = 0.985
    private const val MIN_ANGLE = 45.0
    private const val MAX_ANGLE = 135.0
    private const val MIN_ACCEPT_SCORE = 0.35

    /** Orders four points as TL, TR, BR, BL by angle around the centroid. */
    fun orderCorners(points: List<Point>): Quad {
      require(points.size == 4)
      val cx = points.sumOf { it.x } / 4
      val cy = points.sumOf { it.y } / 4
      val byAngle = points.sortedBy { atan2(it.y - cy, it.x - cx) } // clockwise in image coords, from left
      val start = byAngle.indices.minBy { byAngle[it].x + byAngle[it].y }
      val r = List(4) { byAngle[(start + it) % 4] }
      return Quad(r[0], r[1], r[2], r[3])
    }

    fun polygonArea(q: Quad): Double {
      val p = q.points()
      var s = 0.0
      for (i in 0 until 4) {
        val a = p[i]; val b = p[(i + 1) % 4]
        s += a.x * b.y - b.x * a.y
      }
      return abs(s) / 2
    }

    fun isConvex(q: Quad): Boolean {
      val p = q.points()
      var sign = 0
      for (i in 0 until 4) {
        val a = p[i]; val b = p[(i + 1) % 4]; val c = p[(i + 2) % 4]
        val cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
        val s = if (cross > 0) 1 else if (cross < 0) -1 else 0
        if (s == 0) return false
        if (sign == 0) sign = s else if (s != sign) return false
      }
      return true
    }

    fun interiorAngles(q: Quad): List<Double> {
      val p = q.points()
      return (0 until 4).map { i ->
        val prev = p[(i + 3) % 4]; val cur = p[i]; val next = p[(i + 1) % 4]
        val v1x = prev.x - cur.x; val v1y = prev.y - cur.y
        val v2x = next.x - cur.x; val v2y = next.y - cur.y
        val cos = (v1x * v2x + v1y * v2y) / (hypot(v1x, v1y) * hypot(v2x, v2y))
        Math.toDegrees(acos(cos.coerceIn(-1.0, 1.0)))
      }
    }

    fun sides(q: Quad): List<Double> {
      val p = q.points()
      return (0 until 4).map { i -> dist(p[i], p[(i + 1) % 4]) }
    }

    fun dist(a: Point, b: Point) = sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y))

    private fun median(gray: Mat): Double {
      val hist = IntArray(256)
      val data = ByteArray((gray.total() * gray.channels()).toInt())
      gray.get(0, 0, data)
      for (b in data) hist[b.toInt() and 0xFF]++
      val half = data.size / 2
      var acc = 0
      for (i in 0 until 256) {
        acc += hist[i]
        if (acc >= half) return i.toDouble()
      }
      return 127.0
    }
  }
}

private fun Point.mul(f: Double) = Point(x * f, y * f)
