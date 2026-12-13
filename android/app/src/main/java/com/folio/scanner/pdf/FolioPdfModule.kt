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
