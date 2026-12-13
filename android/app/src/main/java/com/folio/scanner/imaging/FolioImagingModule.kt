package com.folio.scanner.imaging

import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.folio.scanner.specs.NativeFolioImagingSpec
import com.folio.scanner.storage.TempStore
import org.opencv.android.OpenCVLoader
import org.opencv.android.Utils
import org.opencv.core.Core
import org.opencv.core.Mat
import org.opencv.core.Point
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.math.max

class FolioImagingModule(context: ReactApplicationContext) : NativeFolioImagingSpec(context) {

  private val store = TempStore(context)
  private val executor: ExecutorService = Executors.newSingleThreadExecutor { r ->
    Thread(r, "folio-imaging").apply { priority = Thread.NORM_PRIORITY - 1 }
  }

  override fun getName() = NAME

  override fun getOpenCvVersion(): String = if (ensureOpenCv()) Core.VERSION else "unavailable"

  override fun getImageInfo(uri: String, promise: Promise) = run(promise) {
    val info = BitmapIO.readInfo(reactApplicationContext, Uri.parse(uri))
    Arguments.createMap().apply {
      putInt("width", info.width)
      putInt("height", info.height)
      putString("mimeType", info.mimeType)
    }
  }

  override fun detectDocument(uri: String, promise: Promise) = run(promise) {
    requireOpenCv()
    val ctx = reactApplicationContext
    val info = BitmapIO.readInfo(ctx, Uri.parse(uri))
    val small = BitmapIO.decode(ctx, Uri.parse(uri), DocumentDetector.DETECT_MAX_EDGE)
    val mat = Mat()
    try {
      Utils.bitmapToMat(small, mat)
      val result = DocumentDetector().detect(mat)
      // Map from the downscaled detection space back to full-resolution source pixels.
      val factor = info.width.toDouble() / small.width
      Arguments.createMap().apply {
        putBoolean("found", result.quad != null)
        putDouble("confidence", result.confidence)
        putArray("corners", Arguments.createArray().apply {
          result.quad?.scaled(factor)?.toArray()?.forEach { pushDouble(it) }
        })
      }
    } finally {
      mat.release()
      small.recycle()
    }
  }

  override fun warpPerspective(uri: String, corners: ReadableArray, maxOutputEdge: Double, promise: Promise) = run(promise) {
    requireOpenCv()
    require(corners.size() == 8) { "Expected 8 corner coordinates" }
    val ctx = reactApplicationContext
    val source = Uri.parse(uri)
    val info = BitmapIO.readInfo(ctx, source)
    val c = DoubleArray(8) { corners.getDouble(it) }
    val fullQuad = DocumentDetector.Quad(Point(c[0], c[1]), Point(c[2], c[3]), Point(c[4], c[5]), Point(c[6], c[7]))
    require(DocumentDetector.isConvex(fullQuad)) { "Corners must form a convex shape" }

    // Decode only as much resolution as the output needs (bounded memory).
    val (outW, outH) = PerspectiveWarper.outputSize(fullQuad)
    val cap = maxOutputEdge.toInt().coerceIn(256, 6000)
    val desiredOutLong = max(outW, outH).coerceAtMost(cap)
    val sourceScale = desiredOutLong.toDouble() / max(outW, outH)
    val decodeEdge = (max(info.width, info.height) * sourceScale).toInt().coerceAtLeast(1)

    val bitmap = BitmapIO.decode(ctx, source, decodeEdge)
    try {
      val f = bitmap.width.toDouble() / info.width
      val warped = PerspectiveWarper.warp(bitmap, fullQuad.scaled(f))
      try {
        val file = store.newFile(TempStore.Area.PAGES, "jpg")
        BitmapIO.writeJpeg(warped, file, 92)
        Arguments.createMap().apply {
          putString("uri", TempStore.uriOf(file))
          putInt("width", warped.width)
          putInt("height", warped.height)
        }
      } finally {
        warped.recycle()
      }
    } finally {
      bitmap.recycle()
    }
  }

  override fun processPage(
    uri: String,
    filter: String,
    rotation: Double,
    maxEdge: Double,
    preview: Boolean,
    promise: Promise,
  ) = run(promise) {
    requireOpenCv()
    val bmp = BitmapIO.decode(reactApplicationContext, Uri.parse(uri), maxEdge.toInt().coerceIn(64, 6000))
    val src = Mat()
    var filtered: Mat? = null
    var rotated: Mat? = null
    try {
      Utils.bitmapToMat(bmp, src)
      bmp.recycle()
      filtered = PageFilters.apply(src, PageFilters.parse(filter))
      rotated = PageFilters.rotate(filtered, rotation.toInt())
      val out = android.graphics.Bitmap.createBitmap(rotated.cols(), rotated.rows(), android.graphics.Bitmap.Config.ARGB_8888)
      Utils.matToBitmap(rotated, out)
      val file = store.newFile(if (preview) TempStore.Area.RENDER else TempStore.Area.PAGES, "jpg")
      try {
        BitmapIO.writeJpeg(out, file, if (preview) 80 else 92)
      } finally {
        out.recycle()
      }
      Arguments.createMap().apply {
        putString("uri", TempStore.uriOf(file))
        putInt("width", rotated.cols())
        putInt("height", rotated.rows())
      }
    } finally {
      if (!bmp.isRecycled) bmp.recycle()
      src.release(); filtered?.release(); rotated?.release()
    }
  }

  override fun createPreview(uri: String, maxEdge: Double, promise: Promise) = run(promise) {
    val bmp = BitmapIO.decode(reactApplicationContext, Uri.parse(uri), maxEdge.toInt().coerceIn(256, 4096))
    try {
      val file = store.newFile(TempStore.Area.RENDER, "jpg")
      BitmapIO.writeJpeg(bmp, file, 88)
      Arguments.createMap().apply {
        putString("uri", TempStore.uriOf(file))
        putInt("width", bmp.width)
        putInt("height", bmp.height)
      }
    } finally {
      bmp.recycle()
    }
  }

  override fun invalidate() {
    executor.shutdownNow()
    super.invalidate()
  }

  private fun run(promise: Promise, block: () -> Any?) {
    executor.execute {
      try {
        promise.resolve(block())
      } catch (e: BitmapIO.DecodeException) {
        promise.reject("E_DECODE", e.message, e)
      } catch (e: OutOfMemoryError) {
        promise.reject("E_MEMORY", "Not enough memory to process this image", e)
      } catch (e: IllegalArgumentException) {
        promise.reject("E_INVALID", e.message, e)
      } catch (e: Exception) {
        promise.reject("E_IMAGING", e.message ?: "Image processing failed", e)
      }
    }
  }

  private fun requireOpenCv() = check(ensureOpenCv()) { "OpenCV failed to load" }

  companion object {
    const val NAME = "FolioImaging"
    @Volatile private var openCvLoaded = false

    @Synchronized
    fun ensureOpenCv(): Boolean {
      if (!openCvLoaded) openCvLoaded = OpenCVLoader.initLocal()
      return openCvLoaded
    }
  }
}
