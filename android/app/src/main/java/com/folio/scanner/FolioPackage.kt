package com.folio.scanner

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.ViewManager
import com.folio.scanner.camera.FolioCameraModule
import com.folio.scanner.camera.FolioCameraViewManager
import com.folio.scanner.imaging.FolioImagingModule
import com.folio.scanner.pdf.FolioPdfModule
import com.folio.scanner.platform.FolioPlatformModule
import com.folio.scanner.sync.FolioSyncModule

/** Registers the app's TurboModules (imaging, PDF, platform). */
class FolioPackage : BaseReactPackage() {

  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    when (name) {
      FolioImagingModule.NAME -> FolioImagingModule(reactContext)
      FolioPdfModule.NAME -> FolioPdfModule(reactContext)
      FolioPlatformModule.NAME -> FolioPlatformModule(reactContext)
      FolioCameraModule.NAME -> FolioCameraModule(reactContext)
      FolioSyncModule.NAME -> FolioSyncModule(reactContext)
      else -> null
    }

  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
    listOf(
      FolioImagingModule.NAME to FolioImagingModule::class.java.name,
      FolioPdfModule.NAME to FolioPdfModule::class.java.name,
      FolioPlatformModule.NAME to FolioPlatformModule::class.java.name,
      FolioCameraModule.NAME to FolioCameraModule::class.java.name,
      FolioSyncModule.NAME to FolioSyncModule::class.java.name,
    ).associate { (name, cls) ->
      name to ReactModuleInfo(name, cls, false, false, false, true)
    }
  }

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    listOf(FolioCameraViewManager())
}
