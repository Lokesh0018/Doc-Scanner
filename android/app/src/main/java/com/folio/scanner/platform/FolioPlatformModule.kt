package com.folio.scanner.platform

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.UiThreadUtil
import com.folio.scanner.specs.NativeFolioPlatformSpec
import com.folio.scanner.storage.TempStore
import java.util.concurrent.Executors

/**
 * Platform integrations that need an Activity: Android Photo Picker and the Storage Access
 * Framework save dialog. No broad storage permission is requested anywhere.
 */
class FolioPlatformModule(context: ReactApplicationContext) :
  NativeFolioPlatformSpec(context), ActivityEventListener {

  private val store = TempStore(context)
  private val io = Executors.newSingleThreadExecutor { r -> Thread(r, "folio-io") }

  private var pickPromise: Promise? = null
  private var pickMax = 1
  private var savePromise: Promise? = null
  private var saveSource: String? = null

  init {
    context.addActivityEventListener(this)
  }

  override fun getName() = NAME

  override fun pickImages(maxItems: Double, promise: Promise) {
    val activity = reactApplicationContext.currentActivity
      ?: return promise.reject("E_NO_ACTIVITY", "App is not in the foreground")
    if (pickPromise != null) return promise.reject("E_BUSY", "Photo picker is already open")

    val request = PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
    val limit = maxPickLimit()
    pickMax = maxItems.toInt().coerceIn(1, limit)
    val intent = if (pickMax > 1) {
      ActivityResultContracts.PickMultipleVisualMedia(pickMax).createIntent(activity, request)
    } else {
      ActivityResultContracts.PickVisualMedia().createIntent(activity, request)
    }
    pickPromise = promise
    try {
      activity.startActivityForResult(intent, REQ_PICK)
    } catch (e: Exception) {
      pickPromise = null
      promise.reject("E_PICKER", "Photo picker is unavailable on this device", e)
    }
  }

  override fun saveDocument(sourceUri: String, suggestedName: String, mimeType: String, promise: Promise) {
    val activity = reactApplicationContext.currentActivity
      ?: return promise.reject("E_NO_ACTIVITY", "App is not in the foreground")
    if (savePromise != null) return promise.reject("E_BUSY", "A save is already in progress")
    if (store.toFile(sourceUri)?.isFile != true) return promise.reject("E_INVALID", "Nothing to save")

    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      type = mimeType
      putExtra(Intent.EXTRA_TITLE, suggestedName)
    }
    savePromise = promise
    saveSource = sourceUri
    try {
      activity.startActivityForResult(intent, REQ_SAVE)
    } catch (e: Exception) {
      savePromise = null
      saveSource = null
      promise.reject("E_SAVE_UI", "No file manager is available to choose a location", e)
    }
  }

  override fun getTempUsage(promise: Promise) {
    io.execute {
      try { promise.resolve(store.usageBytes().toDouble()) } catch (e: Exception) { promise.reject("E_IO", e.message, e) }
    }
  }

  override fun clearTemp(keepUris: ReadableArray, promise: Promise) {
    val keep = (0 until keepUris.size()).mapNotNull { keepUris.getString(it) }
    io.execute {
      try { store.clear(keep); promise.resolve(null) } catch (e: Exception) { promise.reject("E_IO", e.message, e) }
    }
  }

  override fun readPreferences(promise: Promise) {
    promise.resolve(prefs().getString(PREFS_KEY, "") ?: "")
  }

  override fun writePreferences(json: String, promise: Promise) {
    // commit() on the io thread: resolves only once the value is durably stored.
    io.execute {
      if (prefs().edit().putString(PREFS_KEY, json).commit()) promise.resolve(null)
      else promise.reject("E_IO", "Settings could not be saved")
    }
  }

  override fun readState(key: String, promise: Promise) {
    io.execute {
      try {
        val f = stateFile(key)
        promise.resolve(if (f.isFile) f.readText() else "")
      } catch (e: Exception) { promise.reject("E_IO", e.message, e) }
    }
  }

  override fun writeState(key: String, json: String, promise: Promise) {
    io.execute {
      try {
        val f = stateFile(key)
        if (json.isEmpty()) { f.delete(); promise.resolve(null); return@execute }
        // Write-then-rename so a crash mid-write never leaves a truncated state file.
        val tmp = java.io.File(f.parentFile, f.name + ".tmp")
        java.io.FileOutputStream(tmp).use { it.write(json.toByteArray()); it.fd.sync() }
        if (!tmp.renameTo(f)) { f.delete(); if (!tmp.renameTo(f)) error("rename failed") }
        promise.resolve(null)
      } catch (e: Exception) { promise.reject("E_IO", e.message, e) }
    }
  }

  override fun importImage(uri: String, promise: Promise) {
    io.execute {
      try {
        val source = Uri.parse(uri)
        val resolver = reactApplicationContext.contentResolver
        val ext = when (resolver.getType(source)) {
          "image/png" -> "png"
          "image/webp" -> "webp"
          "image/heic", "image/heif" -> "heic"
          else -> "jpg"
        }
        val dest = store.newFile(TempStore.Area.ORIGINALS, ext)
        try {
          val input = resolver.openInputStream(source) ?: error("Photo could not be opened")
          input.use { inp -> java.io.FileOutputStream(dest).use { out -> inp.copyTo(out, 64 * 1024); out.fd.sync() } }
          if (dest.length() == 0L) error("Photo is empty")
        } catch (e: Exception) {
          dest.delete()
          throw e
        }
        promise.resolve(TempStore.uriOf(dest))
      } catch (e: SecurityException) {
        promise.reject("E_PERMISSION", "Access to this photo has expired. Pick it again.", e)
      } catch (e: Exception) {
        promise.reject("E_IMPORT", e.message ?: "Photo could not be copied", e)
      }
    }
  }

  override fun fileExists(uri: String, promise: Promise) {
    promise.resolve(store.toFile(uri)?.isFile == true)
  }

  override fun addToLibrary(stagedUri: String, promise: Promise) {
    io.execute {
      try {
        val src = store.toFile(stagedUri) ?: error("Nothing to save")
        // Keep the real type: PDFs and page images (JPEG/PNG) can both be library documents.
        val ext = src.extension.lowercase().takeIf { it in setOf("pdf", "jpg", "jpeg", "png", "webp") } ?: "pdf"
        val dest = store.newFile(TempStore.Area.LIBRARY, ext)
        try {
          src.inputStream().use { i -> java.io.FileOutputStream(dest).use { o -> i.copyTo(o, 64 * 1024); o.fd.sync() } }
          if (dest.length() != src.length()) error("Copy incomplete")
        } catch (e: Exception) {
          dest.delete()
          throw e
        }
        promise.resolve(TempStore.uriOf(dest))
      } catch (e: Exception) { promise.reject("E_WRITE", "The file could not be saved in the app.", e) }
    }
  }

  override fun deleteLibraryFile(uri: String, promise: Promise) {
    io.execute {
      val f = store.toFile(uri)
      val lib = store.dir(TempStore.Area.LIBRARY).canonicalPath + java.io.File.separator
      if (f != null && f.canonicalPath.startsWith(lib)) f.delete()
      promise.resolve(null)
    }
  }

  override fun getLibraryUsage(promise: Promise) {
    io.execute { promise.resolve(store.libraryBytes().toDouble()) }
  }

  override fun sharePdf(uri: String, title: String, promise: Promise) = shareFile(uri, title, "application/pdf", promise)

  override fun openPdf(uri: String, promise: Promise) = openFile(uri, "application/pdf", promise)

  override fun shareFile(uri: String, title: String, mimeType: String, promise: Promise) {
    val activity = reactApplicationContext.currentActivity
      ?: return promise.reject("E_NO_ACTIVITY", "App is not in the foreground")
    try {
      val content = shareableUri(uri)
      val send = Intent(Intent.ACTION_SEND).apply {
        type = mimeType
        putExtra(Intent.EXTRA_STREAM, content)
        putExtra(Intent.EXTRA_TITLE, title)
        clipData = android.content.ClipData.newRawUri(title, content)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      activity.startActivity(Intent.createChooser(send, title))
      promise.resolve(null)
    } catch (e: Exception) {
      promise.reject("E_SHARE", "Sharing is not available right now.", e)
    }
  }

  override fun openFile(uri: String, mimeType: String, promise: Promise) {
    val activity = reactApplicationContext.currentActivity
      ?: return promise.reject("E_NO_ACTIVITY", "App is not in the foreground")
    try {
      val view = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(shareableUri(uri), mimeType)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      activity.startActivity(view)
      promise.resolve(true)
    } catch (_: android.content.ActivityNotFoundException) {
      promise.resolve(false)
    } catch (e: Exception) {
      promise.reject("E_OPEN", "The PDF could not be opened.", e)
    }
  }

  override fun copyText(text: String, sensitive: Boolean, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      try {
        val cm = reactApplicationContext.getSystemService(android.content.Context.CLIPBOARD_SERVICE)
          as android.content.ClipboardManager
        val clip = android.content.ClipData.newPlainText("text", text)
        if (sensitive) {
          // Hides the value from the Android 13+ clipboard preview (passwords). Literal key works on older versions too.
          clip.description.extras = android.os.PersistableBundle().apply {
            putBoolean("android.content.extra.IS_SENSITIVE", true)
          }
        }
        cm.setPrimaryClip(clip)
        promise.resolve(null)
      } catch (e: Exception) {
        promise.reject("E_CLIPBOARD", "Couldn’t copy to the clipboard.", e)
      }
    }
  }

  override fun haptic() {
    val activity = reactApplicationContext.currentActivity ?: return
    activity.runOnUiThread {
      try {
        val effect = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          android.view.HapticFeedbackConstants.CONFIRM
        } else {
          android.view.HapticFeedbackConstants.VIRTUAL_KEY
        }
        // View haptics need no VIBRATE permission and respect the user's touch-feedback setting.
        activity.window?.decorView?.performHapticFeedback(effect)
      } catch (_: Exception) {
        // Haptics are best-effort.
      }
    }
  }

  /** App files are exposed only through FileProvider (read-only, per-intent grant). */
  private fun shareableUri(uri: String): Uri {
    val parsed = Uri.parse(uri)
    if (parsed.scheme == "content") return parsed
    val file = store.toFile(uri) ?: error("File is not available")
    return androidx.core.content.FileProvider.getUriForFile(
      reactApplicationContext, reactApplicationContext.packageName + ".files", file,
    )
  }

  private fun stateFile(key: String): java.io.File {
    require(key.matches(Regex("^[a-z0-9_.-]{1,40}$"))) { "Invalid state key" }
    return java.io.File(java.io.File(reactApplicationContext.filesDir, "folio-state").apply { mkdirs() }, "$key.json")
  }

  private fun prefs() = reactApplicationContext.getSharedPreferences(PREFS_FILE, android.content.Context.MODE_PRIVATE)

  override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
    when (requestCode) {
      REQ_PICK -> handlePick(resultCode, data)
      REQ_SAVE -> handleSave(resultCode, data)
    }
  }

  override fun onNewIntent(intent: Intent) = Unit

  private fun handlePick(resultCode: Int, data: Intent?) {
    val promise = pickPromise ?: return
    pickPromise = null
    val uris: List<Uri> = if (pickMax > 1) {
      ActivityResultContracts.PickMultipleVisualMedia(pickMax).parseResult(resultCode, data)
    } else {
      listOfNotNull(ActivityResultContracts.PickVisualMedia().parseResult(resultCode, data))
    }
    promise.resolve(Arguments.createArray().apply { uris.forEach { pushString(it.toString()) } })
  }

  private fun handleSave(resultCode: Int, data: Intent?) {
    val promise = savePromise ?: return
    val source = saveSource
    savePromise = null
    saveSource = null
    val dest = data?.data
    if (resultCode != Activity.RESULT_OK || dest == null || source == null) {
      promise.resolve(Arguments.createMap().apply {
        putString("status", "cancelled"); putString("uri", ""); putString("displayName", "")
      })
      return
    }
    io.execute {
      val resolver = reactApplicationContext.contentResolver
      try {
        val file = store.toFile(source) ?: error("Source missing")
        resolver.openOutputStream(dest, "wt").use { out ->
          requireNotNull(out) { "Destination could not be opened" }
          file.inputStream().use { it.copyTo(out, 64 * 1024) }
          out.flush()
        } // stream closed here — only now is the write complete
        promise.resolve(Arguments.createMap().apply {
          putString("status", "saved")
          putString("uri", dest.toString())
          putString("displayName", displayName(dest) ?: "")
        })
      } catch (e: Exception) {
        // Do not leave an empty/partial document at the chosen location.
        try { DocumentsContract.deleteDocument(resolver, dest) } catch (_: Exception) {}
        promise.reject("E_WRITE", "The PDF could not be written to the chosen location", e)
      }
    }
  }

  private fun displayName(uri: Uri): String? =
    reactApplicationContext.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
      if (it.moveToFirst()) it.getString(0) else null
    }

  private fun maxPickLimit(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) MediaStore.getPickImagesMaxLimit() else 100

  override fun invalidate() {
    reactApplicationContext.removeActivityEventListener(this)
    io.shutdown()
    super.invalidate()
  }

  companion object {
    const val NAME = "FolioPlatform"
    private const val REQ_PICK = 0x4F01
    private const val REQ_SAVE = 0x4F02
    private const val PREFS_FILE = "folio_preferences"
    private const val PREFS_KEY = "preferences.v1"
  }
}
