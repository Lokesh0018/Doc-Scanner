package com.folio.scanner.pdf

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.folio.scanner.imaging.BitmapIO
import com.folio.scanner.specs.NativeFolioPdfSpec
import com.folio.scanner.storage.TempStore
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.roundToInt

class FolioPdfModule(context: ReactApplicationContext) : NativeFolioPdfSpec(context) {

  private val store = TempStore(context)
  private val executor = Executors.newSingleThreadExecutor { r -> Thread(r, "folio-pdf") }

  override fun getName() = NAME

  private val cancelled = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

  override fun compose(imageUris: ReadableArray, options: ReadableMap, jobId: String, promise: Promise) = run(promise) {
    val uris = (0 until imageUris.size()).map { imageUris.getString(it) ?: error("Invalid page reference") }
    val opts = PdfComposer.Options(
      pageSize = enumValueOf(options.getString("pageSize") ?: "A4"),
      quality = enumValueOf((options.getString("quality") ?: "balanced").uppercase()),
      orientation = enumValueOf((options.getString("orientation") ?: "auto").uppercase()),
    )
    cancelled.remove(jobId)
    val result = try {
      PdfComposer(reactApplicationContext, store).compose(
        uris,
        opts,
        isCancelled = { jobId in cancelled },
        onProgress = { done, total ->
          reactApplicationContext.emitDeviceEvent(
            "FolioPdfProgress",
            Arguments.createMap().apply { putString("jobId", jobId); putInt("done", done); putInt("total", total) },
          )
        },
      )
    } finally {
      cancelled.remove(jobId)
    }
    Arguments.createMap().apply {
      putString("uri", TempStore.uriOf(result.file))
      putInt("pageCount", result.pageCount)
      putDouble("byteSize", result.file.length().toDouble())
    }
  }

  override fun editPdf(sources: ReadableArray, options: ReadableMap, jobId: String, promise: Promise) = run(promise) {
    val parsed = (0 until sources.size()).map { i ->
      val src = sources.getMap(i) ?: throw IllegalArgumentException("Invalid source")
      val uri = src.getString("uri") ?: throw IllegalArgumentException("Invalid source")
      val file = store.toFile(uri) ?: throw IllegalArgumentException("PDF is not in app storage")
      require(file.isFile) { "A source PDF is missing" }
      val pages = src.getArray("pages") ?: throw IllegalArgumentException("Invalid page list")
      PdfEditor.Source(
        file,
        (0 until pages.size()).map { j ->
          val p = pages.getMap(j) ?: throw IllegalArgumentException("Invalid page")
          PdfEditor.PageRef(p.getDouble("index").toInt(), p.getDouble("rotation").toInt(), parseStamps(p))
        },
      )
    }
    val pageSize = if (options.hasKey("pageSize")) options.getString("pageSize") else "source"
    require(pageSize == null || pageSize == "source") { "Unsupported page size" }
    val opts = PdfEditor.Options(
      dpi = (if (options.hasKey("dpi")) options.getDouble("dpi") else 200.0).toInt().coerceIn(72, 300),
      jpegQuality = (if (options.hasKey("quality")) options.getDouble("quality") else 82.0).toInt().coerceIn(30, 95),
    )
    // Job ids are unique per job: a cancel that arrives while the job is still queued must stick.
    val result = try {
      PdfEditor(store).edit(
        parsed,
        opts,
        isCancelled = { jobId in cancelled },
        onProgress = { done, total ->
          reactApplicationContext.emitDeviceEvent(
            "FolioPdfProgress",
            Arguments.createMap().apply { putString("jobId", jobId); putInt("done", done); putInt("total", total) },
          )
        },
      )
    } finally {
      cancelled.remove(jobId)
    }
    Arguments.createMap().apply {
      putString("uri", TempStore.uriOf(result.file))
      putInt("pageCount", result.pageCount)
      putDouble("byteSize", result.file.length().toDouble())
    }
  }

  private fun parseStamps(page: ReadableMap): List<PdfEditor.Stamp> {
    if (!page.hasKey("stamps") || page.isNull("stamps")) return emptyList()
    val list = page.getArray("stamps") ?: return emptyList()
    return (0 until list.size()).map { k ->
      val st = list.getMap(k) ?: throw IllegalArgumentException("Invalid stamp")
      val uri = st.getString("uri") ?: throw IllegalArgumentException("Invalid stamp")
      val file = store.toFile(uri) ?: throw IllegalArgumentException("Stamp image is not in app storage")
      require(file.isFile) { "A stamp image is missing" }
      fun frac(key: String) = st.getDouble(key).also { require(it.isFinite()) { "Invalid stamp $key" } }
      PdfEditor.Stamp(file, frac("x"), frac("y"), frac("width"), frac("height"))
    }
  }

  override fun cancelCompose(jobId: String) {
    cancelled.add(jobId)
  }

  override fun deleteFile(uri: String, promise: Promise) {
    store.toFile(uri)?.delete()
    promise.resolve(null)
  }

  override fun addListener(eventName: String) = Unit

  override fun removeListeners(count: Double) = Unit

  override fun getPageCount(pdfUri: String, promise: Promise) = run(promise) {
    openRenderer(pdfUri).use { (renderer, _) -> renderer.pageCount }
  }

  override fun renderPage(pdfUri: String, pageIndex: Double, targetWidth: Double, promise: Promise) = run(promise) {
    openRenderer(pdfUri).use { (renderer, _) ->
      val index = pageIndex.toInt()
      require(index in 0 until renderer.pageCount) { "Page out of range" }
      renderer.openPage(index).use { page ->
        val w = targetWidth.toInt().coerceIn(64, 2400)
        val h = (w.toDouble() * page.height / page.width).roundToInt().coerceAtLeast(1)
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        bmp.eraseColor(Color.WHITE)
        page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
        val out = store.newFile(TempStore.Area.RENDER, "jpg")
        try {
          BitmapIO.writeJpeg(bmp, out, 90)
        } finally {
          bmp.recycle()
        }
        Arguments.createMap().apply {
          putString("uri", TempStore.uriOf(out))
          putInt("width", w)
          putInt("height", h)
        }
      }
    }
  }

  override fun invalidate() {
    executor.shutdownNow()
    super.invalidate()
  }

  private class RendererHandle(val renderer: PdfRenderer, val fd: ParcelFileDescriptor) : AutoCloseable {
    operator fun component1() = renderer
    operator fun component2() = fd
    override fun close() { renderer.close(); fd.close() }
  }

  private fun openRenderer(pdfUri: String): RendererHandle {
    val file: File = store.toFile(pdfUri) ?: throw IllegalArgumentException("PDF is not in app storage")
    val fd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    return RendererHandle(PdfRenderer(fd), fd)
  }

  private fun run(promise: Promise, block: () -> Any?) {
    executor.execute {
      try {
        promise.resolve(block())
      } catch (e: BitmapIO.DecodeException) {
        promise.reject("E_DECODE", e.message, e)
      } catch (e: InterruptedException) {
        promise.reject("E_CANCELLED", "Cancelled", e)
      } catch (e: OutOfMemoryError) {
        promise.reject("E_MEMORY", "Not enough memory to build the PDF", e)
      } catch (e: IllegalArgumentException) {
        promise.reject("E_INVALID", e.message, e)
      } catch (e: Exception) {
        promise.reject("E_PDF", e.message ?: "PDF generation failed", e)
      }
    }
  }

  companion object { const val NAME = "FolioPdf" }
}
