package com.folio.scanner.camera

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import android.os.SystemClock
import android.util.Size
import android.widget.FrameLayout
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.CameraState
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.Observer
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.Event
import com.folio.scanner.imaging.BitmapIO
import com.folio.scanner.imaging.DocumentDetector
import com.folio.scanner.imaging.FolioImagingModule
import com.folio.scanner.storage.TempStore
import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.Mat
import java.lang.ref.WeakReference
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.max

/**
 * Camera preview + live OpenCV document detection + full-quality capture (CameraX 1.7).
 *
 * Detection runs natively on ~640×480 RGBA analysis frames at most every [ANALYSIS_INTERVAL_MS];
 * only state changes (found / stable) cross to JavaScript.
 */
class FolioCameraView(private val reactContext: ThemedReactContext) : FrameLayout(reactContext) {

  private val previewView = PreviewView(reactContext).apply {
    scaleType = PreviewView.ScaleType.FIT_CENTER
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
  }
  private val overlay = DetectionOverlayView(reactContext)
  private val store = TempStore(reactContext)

  private var active = false
  private var flashMode = "off"
  private var detectEdges = true
  @Volatile private var qrMode = false
  private var lastQr: String? = null
  private val qrDetector by lazy { org.opencv.objdetect.QRCodeDetector() }

  private var provider: ProcessCameraProvider? = null
  private var camera: Camera? = null
  private var imageCapture: ImageCapture? = null
  private var analysisExecutor: ExecutorService? = null
  private var stateObserver: Observer<CameraState>? = null

  // Detection smoothing state (analysis thread only).
  private var smoothed: FloatArray? = null
  private var stableFrames = 0
  private var missedFrames = 0
  private var lastAnalysis = 0L
  @Volatile private var lastEmitted: Pair<Boolean, Boolean>? = null

  init {
    setBackgroundColor(0xFF050E1C.toInt())
    addView(previewView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    addView(overlay, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  // ---------- props ----------

  fun setActive(value: Boolean) {
    if (active == value) return
    active = value
    updateBinding()
  }

  fun setFlashMode(value: String?) {
    flashMode = value ?: "off"
    imageCapture?.flashMode = flashModeConstant()
  }

  fun setDetectEdges(value: Boolean) {
    detectEdges = value
    if (!value) post { overlay.update(null, 3f / 4f, false) }
  }

  fun setScanMode(value: String?) {
    qrMode = value == "qr"
    lastQr = null
    if (qrMode) post { overlay.update(null, 3f / 4f, false) }
  }

  // ---------- lifecycle ----------

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    updateBinding()
  }

  override fun onDetachedFromWindow() {
    unbind()
    super.onDetachedFromWindow()
  }

  /** React Native measures children itself; force CameraX's PreviewView to lay out. */
  override fun requestLayout() {
    super.requestLayout()
    post(measureAndLayout)
  }

  private val measureAndLayout = Runnable {
    measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY))
    layout(left, top, right, bottom)
  }

  fun release() = unbind()

  private fun updateBinding() {
    if (active && isAttachedToWindow) bind() else unbind()
  }

  private fun bind() {
    val owner = reactContext.currentActivity as? LifecycleOwner
      ?: return emitError("NO_ACTIVITY", "Camera is unavailable right now.")
    if (ContextCompat.checkSelfPermission(reactContext, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
      return emitError("PERMISSION", "Camera permission is not granted.")
    }
    val future = ProcessCameraProvider.getInstance(reactContext)
    future.addListener({
      if (!active || !isAttachedToWindow) return@addListener
      try {
        val p = future.get()
        provider = p
        if (!p.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) {
          emitError("NO_CAMERA", "This device has no rear camera.")
          return@addListener
        }
        val ratio = ResolutionSelector.Builder()
          .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
          .build()
        val preview = Preview.Builder().setResolutionSelector(ratio).build().also {
          it.surfaceProvider = previewView.surfaceProvider
        }
        val capture = ImageCapture.Builder()
          .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
          .setResolutionSelector(ratio)
          .setFlashMode(flashModeConstant())
          .build()
        val analysis = ImageAnalysis.Builder()
          .setResolutionSelector(
            ResolutionSelector.Builder()
              .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
              .setResolutionStrategy(
                ResolutionStrategy(Size(640, 480), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER),
              )
              .build(),
          )
          .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
          .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
          .build()
        val executor = analysisExecutor ?: Executors.newSingleThreadExecutor { r -> Thread(r, "folio-camera-analysis") }
        analysisExecutor = executor
        analysis.setAnalyzer(executor, ::analyze)

        p.unbindAll()
        val cam = p.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, capture, analysis)
        camera = cam
        imageCapture = capture
        ActiveCamera.view = WeakReference(this)
        observeState(cam, owner)
        emit("topCameraReady", Arguments.createMap().apply { putBoolean("hasFlash", cam.cameraInfo.hasFlashUnit()) })
      } catch (e: Exception) {
        emitError("BIND_FAILED", "The camera could not be started.")
      }
    }, ContextCompat.getMainExecutor(reactContext))
  }

  private fun observeState(cam: Camera, owner: LifecycleOwner) {
    stateObserver?.let { camera?.cameraInfo?.cameraState?.removeObserver(it) }
    val obs = Observer<CameraState> { state ->
      val err = state.error ?: return@Observer
      val (code, msg) = when (err.code) {
        CameraState.ERROR_CAMERA_IN_USE, CameraState.ERROR_MAX_CAMERAS_IN_USE ->
          "IN_USE" to "Another app is using the camera."
        CameraState.ERROR_CAMERA_DISABLED -> "DISABLED" to "The camera is disabled on this device."
        CameraState.ERROR_DO_NOT_DISTURB_MODE_ENABLED -> "DND" to "Turn off Do Not Disturb to use the camera."
        else -> "INTERRUPTED" to "The camera stopped unexpectedly."
      }
      emitError(code, msg)
    }
    stateObserver = obs
    cam.cameraInfo.cameraState.observe(owner, obs)
  }

  private fun unbind() {
    stateObserver?.let { camera?.cameraInfo?.cameraState?.removeObserver(it) }
    stateObserver = null
    try { provider?.unbindAll() } catch (_: Exception) {}
    camera = null
    imageCapture = null
    if (ActiveCamera.view?.get() === this) ActiveCamera.view = null
    analysisExecutor?.shutdown()
    analysisExecutor = null
    smoothed = null
    lastEmitted = null
    post { overlay.update(null, 3f / 4f, false) }
  }

  // ---------- capture ----------

  fun capture(promise: Promise) {
    val cap = imageCapture ?: return promise.reject("E_NOT_READY", "Camera is not ready yet.")
    val file = store.newFile(TempStore.Area.ORIGINALS, "jpg")
    val options = ImageCapture.OutputFileOptions.Builder(file).build()
    cap.takePicture(options, ContextCompat.getMainExecutor(reactContext), object : ImageCapture.OnImageSavedCallback {
      override fun onImageSaved(output: ImageCapture.OutputFileResults) {
        try {
          val info = BitmapIO.readInfo(reactContext, Uri.fromFile(file))
          promise.resolve(Arguments.createMap().apply {
            putString("uri", TempStore.uriOf(file))
            putInt("width", info.width)
            putInt("height", info.height)
          })
        } catch (e: Exception) {
          file.delete()
          promise.reject("E_CAPTURE", "The photo could not be saved.", e)
        }
      }

      override fun onError(exception: ImageCaptureException) {
        file.delete()
        promise.reject("E_CAPTURE", "The photo could not be taken. Try again.", exception)
      }
    })
  }

  // ---------- analysis ----------

  private fun analyze(image: ImageProxy) {
    try {
      if (!FolioImagingModule.ensureOpenCv()) return
      if (qrMode) {
        analyzeQr(image)
        return
      }
      if (!detectEdges) return
      val now = SystemClock.elapsedRealtime()
      if (now - lastAnalysis < ANALYSIS_INTERVAL_MS) return
      lastAnalysis = now

      val rgba = toRgbaMat(image)
      val upright = Mat()
      when (image.imageInfo.rotationDegrees) {
        90 -> Core.rotate(rgba, upright, Core.ROTATE_90_CLOCKWISE)
        180 -> Core.rotate(rgba, upright, Core.ROTATE_180)
        270 -> Core.rotate(rgba, upright, Core.ROTATE_90_COUNTERCLOCKWISE)
        else -> rgba.copyTo(upright)
      }
      rgba.release()
      val w = upright.cols().toFloat()
      val h = upright.rows().toFloat()
      val result = DocumentDetector().detect(upright)
      upright.release()

      val q = result.quad
      if (q != null) {
        val raw = floatArrayOf(
          (q.tl.x / w).toFloat(), (q.tl.y / h).toFloat(), (q.tr.x / w).toFloat(), (q.tr.y / h).toFloat(),
          (q.br.x / w).toFloat(), (q.br.y / h).toFloat(), (q.bl.x / w).toFloat(), (q.bl.y / h).toFloat(),
        )
        val prev = smoothed
        if (prev != null && maxDelta(prev, raw) < STABLE_DELTA) stableFrames++ else stableFrames = 0
        smoothed = prev?.let { p -> FloatArray(8) { i -> p[i] * 0.45f + raw[i] * 0.55f } } ?: raw
        missedFrames = 0
      } else if (++missedFrames >= MISSES_BEFORE_CLEAR) {
        smoothed = null
        stableFrames = 0
      }
      val shown = smoothed
      val stable = shown != null && stableFrames >= STABLE_FRAMES
      post { overlay.update(shown, w / h, stable) }

      val state = (shown != null) to stable
      if (state != lastEmitted) {
        lastEmitted = state
        emit("topDetection", Arguments.createMap().apply {
          putBoolean("found", state.first)
          putBoolean("stable", state.second)
          putDouble("confidence", result.confidence)
        })
      }
    } catch (_: Throwable) {
      // A failed frame is skipped; the next frame retries. Capture is unaffected.
    } finally {
      image.close()
    }
  }

  /** Pairing QR codes: OpenCV QRCodeDetector on the luminance of each analysis frame. */
  private fun analyzeQr(image: ImageProxy) {
    val now = SystemClock.elapsedRealtime()
    if (now - lastAnalysis < 200) return
    lastAnalysis = now
    val rgba = toRgbaMat(image)
    val gray = Mat()
    org.opencv.imgproc.Imgproc.cvtColor(rgba, gray, org.opencv.imgproc.Imgproc.COLOR_RGBA2GRAY)
    rgba.release()
    try {
      val text = qrDetector.detectAndDecode(gray)
      if (!text.isNullOrEmpty() && text != lastQr) {
        lastQr = text
        emit("topQrCode", Arguments.createMap().apply { putString("value", text) })
      }
    } finally {
      gray.release()
    }
  }

  private fun toRgbaMat(image: ImageProxy): Mat {
    val plane = image.planes[0]
    val buffer = plane.buffer
    val w = image.width
    val h = image.height
    val rowStride = plane.rowStride
    val mat = Mat(h, w, CvType.CV_8UC4)
    val rowBytes = w * 4
    if (rowStride == rowBytes) {
      val bytes = ByteArray(rowBytes * h)
      buffer.rewind(); buffer.get(bytes, 0, bytes.size)
      mat.put(0, 0, bytes)
    } else {
      val row = ByteArray(rowBytes)
      for (y in 0 until h) {
        buffer.position(y * rowStride)
        buffer.get(row, 0, rowBytes)
        mat.put(y, 0, row)
      }
    }
    // Keep detection cheap regardless of the resolution CameraX picked.
    val longEdge = max(w, h)
    if (longEdge > 800) {
      val small = Mat()
      val f = 800.0 / longEdge
      org.opencv.imgproc.Imgproc.resize(mat, small, org.opencv.core.Size(w * f, h * f))
      mat.release()
      return small
    }
    return mat
  }

  private fun maxDelta(a: FloatArray, b: FloatArray): Float {
    var m = 0f
    for (i in a.indices) m = max(m, abs(a[i] - b[i]))
    return m
  }

  private fun flashModeConstant() = when (flashMode) {
    "on" -> ImageCapture.FLASH_MODE_ON
    "auto" -> ImageCapture.FLASH_MODE_AUTO
    else -> ImageCapture.FLASH_MODE_OFF
  }

  // ---------- events ----------

  private fun emitError(code: String, message: String) =
    emit("topCameraError", Arguments.createMap().apply { putString("code", code); putString("message", message) })

  private fun emit(name: String, data: WritableMap) {
    post {
      val surfaceId = UIManagerHelper.getSurfaceId(reactContext)
      UIManagerHelper.getEventDispatcherForReactTag(reactContext, id)
        ?.dispatchEvent(CameraEvent(surfaceId, id, name, data))
    }
  }

  private class CameraEvent(surfaceId: Int, viewId: Int, private val name: String, private val data: WritableMap) :
    Event<CameraEvent>(surfaceId, viewId) {
    override fun getEventName() = name
    override fun getEventData() = data
  }

  companion object {
    private const val ANALYSIS_INTERVAL_MS = 150L
    private const val STABLE_DELTA = 0.025f
    private const val STABLE_FRAMES = 3
    private const val MISSES_BEFORE_CLEAR = 3
  }
}

/** The single camera view currently bound (the app shows at most one). */
object ActiveCamera {
  @Volatile var view: WeakReference<FolioCameraView>? = null
}
