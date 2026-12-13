package com.folio.scanner.camera

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewManagerDelegate
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.viewmanagers.FolioCameraViewManagerDelegate
import com.facebook.react.viewmanagers.FolioCameraViewManagerInterface
import com.folio.scanner.specs.NativeFolioCameraSpec

@ReactModule(name = FolioCameraViewManager.NAME)
class FolioCameraViewManager : SimpleViewManager<FolioCameraView>(), FolioCameraViewManagerInterface<FolioCameraView> {

  private val delegate = FolioCameraViewManagerDelegate(this)

  override fun getDelegate(): ViewManagerDelegate<FolioCameraView> = delegate

  override fun getName() = NAME

  override fun createViewInstance(context: ThemedReactContext) = FolioCameraView(context)

  @ReactProp(name = "active", defaultBoolean = false)
  override fun setActive(view: FolioCameraView, value: Boolean) = view.setActive(value)

  @ReactProp(name = "flashMode")
  override fun setFlashMode(view: FolioCameraView, value: String?) = view.setFlashMode(value)

  @ReactProp(name = "detectEdges", defaultBoolean = true)
  override fun setDetectEdges(view: FolioCameraView, value: Boolean) = view.setDetectEdges(value)

  @ReactProp(name = "scanMode")
  override fun setScanMode(view: FolioCameraView, value: String?) = view.setScanMode(value)

  override fun onDropViewInstance(view: FolioCameraView) {
    view.release()
    super.onDropViewInstance(view)
  }

  override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> = mapOf(
    "topCameraReady" to mapOf("registrationName" to "onCameraReady"),
    "topDetection" to mapOf("registrationName" to "onDetection"),
    "topCameraError" to mapOf("registrationName" to "onCameraError"),
    "topQrCode" to mapOf("registrationName" to "onQrCode"),
  )

  companion object { const val NAME = "FolioCameraView" }
}

/** Capture command for the currently bound camera view. */
class FolioCameraModule(context: ReactApplicationContext) : NativeFolioCameraSpec(context) {
  override fun getName() = NAME

  override fun capture(promise: Promise) {
    UiThreadUtil.runOnUiThread {
      val view = ActiveCamera.view?.get() ?: return@runOnUiThread promise.reject("E_NOT_READY", "Camera is not ready yet.")
      view.capture(promise)
    }
  }

  companion object { const val NAME = "FolioCamera" }
}
