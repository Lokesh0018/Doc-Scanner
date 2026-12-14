package com.folio.scanner.imaging

import android.graphics.Bitmap
import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.folio.scanner.specs.NativeFolioImagingSpec
import com.folio.scanner.storage.TempStore
import org.opencv.android.OpenCVLoader
import org.opencv.android.Utils
import org.opencv.core.Core
import org.opencv.core.Mat
import org.opencv.core.Point
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.math.ceil
import kotlin.math.floor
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

  override fun composeIdCardPage(imageUris: ReadableArray, options: ReadableMap, promise: Promise) = run(promise) {
    val uris = (0 until imageUris.size()).map { imageUris.getString(it) ?: error("Invalid page reference") }
    val tops = options.getArray("tops") ?: error("Missing card positions")
    val geometry = IdCardComposer.Geometry(
      pageWidth = options.getDouble("pageWidth").toInt(),
      pageHeight = options.getDouble("pageHeight").toInt(),
      cardWidth = options.getDouble("cardWidth").toInt(),
      cardHeight = options.getDouble("cardHeight").toInt(),
      left = options.getDouble("left").toInt(),
      tops = (0 until tops.size()).map { tops.getDouble(it).toInt() },
    )
    val file = store.newFile(TempStore.Area.WORK, "jpg")
    try {
      val out = IdCardComposer.compose(reactApplicationContext, uris, geometry, file, 92)
      Arguments.createMap().apply {
        putString("uri", TempStore.uriOf(file))
        putInt("width", out.width)
        putInt("height", out.height)
      }
    } catch (e: Throwable) {
      file.delete() // never leave a partial sheet behind
      throw e
    }
  }

  override fun decodeQrFromImage(uri: String, promise: Promise) = run(promise) {
    requireOpenCv()
    val bmp = BitmapIO.decode(reactApplicationContext, Uri.parse(uri), QrImageDecoder.DECODE_MAX_EDGE)
    val rgba = Mat()
    val gray = Mat()
    try {
      Utils.bitmapToMat(bmp, rgba)
      bmp.recycle()
      org.opencv.imgproc.Imgproc.cvtColor(rgba, gray, org.opencv.imgproc.Imgproc.COLOR_RGBA2GRAY)
      rgba.release()
      QrImageDecoder.decode(gray) // null → JS null ("no QR code found")
    } finally {
      if (!bmp.isRecycled) bmp.recycle()
      rgba.release()
      gray.release()
    }
  }

  override fun renderQrPng(size: Double, modules: String, scale: Double, margin: Double, promise: Promise) = run(promise) {
    val file = store.newFile(TempStore.Area.SHARE, "png")
    val dim = QrImageDecoder.writePng(size.toInt(), modules, scale.toInt(), margin.toInt(), file)
    Arguments.createMap().apply {
      putString("uri", TempStore.uriOf(file))
      putInt("width", dim)
      putInt("height", dim)
    }
  }

  override fun extractSignature(uri: String, options: ReadableMap, promise: Promise) = run(promise) {
    requireOpenCv()
    val ink = SignatureExtractor.parseInk(options.getString("inkColor") ?: "#111827")
    val sensitivity = if (options.hasKey("sensitivity")) options.getDouble("sensitivity") else 0.5
    require(sensitivity.isFinite()) { "Invalid sensitivity" }
    val persist = options.hasKey("persist") && options.getBoolean("persist")
    val bmp = BitmapIO.decode(reactApplicationContext, Uri.parse(uri), SignatureExtractor.MAX_EDGE)
    // Previews go to the share cache (shareable, cleaned up); saved signatures to persistent storage.
    val file = store.newFile(if (persist) TempStore.Area.SIGNATURES else TempStore.Area.SHARE, "png")
    try {
      val r = SignatureExtractor.extract(bmp, ink, sensitivity, file)
      Arguments.createMap().apply {
        putString("uri", TempStore.uriOf(file))
        putInt("width", r.width)
        putInt("height", r.height)
        putInt("offsetX", r.offsetX)
        putInt("offsetY", r.offsetY)
        putInt("sourceWidth", r.sourceWidth)
        putInt("sourceHeight", r.sourceHeight)
      }
    } catch (e: Throwable) {
      file.delete() // never leave a partial PNG behind
      throw e
    } finally {
      bmp.recycle()
    }
  }

  /**
   * Crops a PNG to a rectangle given in fractions of the image (alpha kept). Edges are rounded
   * outwards to whole pixels, at least 1 px, inside the image (same as cropToPixels in
   * src/domain/signatures.ts). The source file is never changed.
   */
  override fun cropPng(uri: String, options: ReadableMap, promise: Promise) = run(promise) {
    val fx = options.getDouble("x")
    val fy = options.getDouble("y")
    val fw = options.getDouble("width")
    val fh = options.getDouble("height")
    require(fx.isFinite() && fy.isFinite() && fw.isFinite() && fh.isFinite()) { "Invalid crop" }
    require(fw > 0.0 && fh > 0.0) { "Invalid crop" }
    val persist = options.hasKey("persist") && options.getBoolean("persist")
    val src = BitmapIO.decode(reactApplicationContext, Uri.parse(uri), CROP_MAX_EDGE)
    val file = store.newFile(if (persist) TempStore.Area.SIGNATURES else TempStore.Area.SHARE, "png")
    var out: Bitmap? = null
    try {
      val w = src.width
      val h = src.height
      val x0 = floor(fx * w).toInt().coerceIn(0, w - 1)
      val y0 = floor(fy * h).toInt().coerceIn(0, h - 1)
      val x1 = ceil((fx + fw) * w).toInt().coerceIn(x0 + 1, w)
      val y1 = ceil((fy + fh) * h).toInt().coerceIn(y0 + 1, h)
      val cropped = Bitmap.createBitmap(src, x0, y0, x1 - x0, y1 - y0)
      out = cropped
      cropped.setHasAlpha(true)
      SignatureExtractor.writePng(cropped, file)
      Arguments.createMap().apply {
        putString("uri", TempStore.uriOf(file))
        putInt("width", cropped.width)
        putInt("height", cropped.height)
      }
    } catch (e: Throwable) {
      file.delete() // never leave a partial PNG behind
      throw e
    } finally {
      // createBitmap may hand back `src` itself for a full-size crop: recycle each bitmap once.
      out?.let { if (it !== src && !it.isRecycled) it.recycle() }
      if (!src.isRecycled) src.recycle()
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
      } catch (e: SignatureExtractor.NoInkException) {
        promise.reject("E_NO_INK", e.message, e)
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
    /** Saved signatures are ≤ 2000 px; decode them at full size. */
    private const val CROP_MAX_EDGE = 4096
    @Volatile private var openCvLoaded = false

    @Synchronized
    fun ensureOpenCv(): Boolean {
      if (!openCvLoaded) openCvLoaded = OpenCVLoader.initLocal()
      return openCvLoaded
    }
  }
}
