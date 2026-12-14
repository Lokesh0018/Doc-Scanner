package com.folio.scanner.sync

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.folio.scanner.specs.NativeFolioSyncSpec
import com.folio.scanner.storage.TempStore
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import java.security.MessageDigest
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class FolioSyncModule(context: ReactApplicationContext) : NativeFolioSyncSpec(context) {

  private val store = TempStore(context)
  private val io = Executors.newFixedThreadPool(2) { r -> Thread(r, "folio-sync") }
  private var netCallback: ConnectivityManager.NetworkCallback? = null

  override fun getName() = NAME

  // ---------- secure storage (Android Keystore) ----------

  private fun prefs() = reactApplicationContext.getSharedPreferences(SECURE_PREFS, Context.MODE_PRIVATE)

  private fun key(): SecretKey {
    val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (ks.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
    val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    gen.init(
      KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return gen.generateKey()
  }

  override fun secureSet(key: String, value: String, promise: Promise) {
    io.execute {
      try {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, key())
        val blob = c.iv + c.doFinal(value.toByteArray(Charsets.UTF_8))
        if (!prefs().edit().putString(key, Base64.encodeToString(blob, Base64.NO_WRAP)).commit()) error("commit failed")
        promise.resolve(null)
      } catch (e: Exception) {
        promise.reject("E_SECURE", "Could not store the secret securely", e)
      }
    }
  }

  override fun secureGet(key: String, promise: Promise) {
    io.execute {
      try {
        val raw = prefs().getString(key, null) ?: return@execute promise.resolve("")
        val blob = Base64.decode(raw, Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, blob, 0, 12))
        promise.resolve(String(c.doFinal(blob, 12, blob.size - 12), Charsets.UTF_8))
      } catch (_: Exception) {
        // Key invalidated (e.g. device restore) → treat as not paired; never crash.
        promise.resolve("")
      }
    }
  }

  override fun secureDelete(key: String, promise: Promise) {
    prefs().edit().remove(key).commit()
    promise.resolve(null)
  }

  // ---------- files & HTTP ----------

  override fun sha256File(uri: String, promise: Promise) {
    io.execute {
      try {
        val f = store.toFile(uri) ?: error("File is not in app storage")
        promise.resolve(hashOf(f))
      } catch (e: Exception) {
        promise.reject("E_IO", e.message, e)
      }
    }
  }

  override fun uploadChunk(
    url: String,
    token: String,
    fileUri: String,
    offset: Double,
    length: Double,
    total: Double,
    promise: Promise,
  ) {
    io.execute {
      try {
        val f = store.toFile(fileUri) ?: error("File is not in app storage")
        val start = offset.toLong()
        val len = length.toInt()
        val bytes = ByteArray(len)
        RandomAccessFile(f, "r").use { raf ->
          raf.seek(start)
          raf.readFully(bytes)
        }
        val conn = open(url, "PUT", token).apply {
          setRequestProperty("Content-Type", "application/octet-stream")
          setRequestProperty("Content-Range", "bytes $start-${start + len - 1}/${total.toLong()}")
          setFixedLengthStreamingMode(len)
          doOutput = true
        }
        conn.outputStream.use { it.write(bytes) }
        promise.resolve(result(conn))
      } catch (e: IOException) {
        promise.reject("E_NETWORK", "Network error", e)
      } catch (e: Exception) {
        promise.reject("E_IO", e.message, e)
      }
    }
  }

  override fun putFile(url: String, token: String, fileUri: String, contentType: String, promise: Promise) {
    io.execute {
      try {
        val f = store.toFile(fileUri) ?: error("File is not in app storage")
        val conn = open(url, "PUT", token).apply {
          setRequestProperty("Content-Type", contentType)
          setFixedLengthStreamingMode(f.length())
          doOutput = true
        }
        conn.outputStream.use { out -> f.inputStream().use { it.copyTo(out) } }
        promise.resolve(result(conn))
      } catch (e: IOException) {
        promise.reject("E_NETWORK", "Network error", e)
      } catch (e: Exception) {
        promise.reject("E_IO", e.message, e)
      }
    }
  }

  override fun download(
    url: String,
    token: String,
    extension: String,
    expectedSize: Double,
    expectedSha256: String,
    jobId: String,
    promise: Promise,
  ) {
    io.execute {
      val ext = extension.lowercase().takeIf { it.matches(Regex("^[a-z0-9]{1,5}$")) } ?: "bin"
      val tmp = store.newFile(TempStore.Area.WORK, "part")
      try {
        val total = expectedSize.toLong()
        val (done, hash) = fetchTo(url, token, tmp, total, jobId)
        if (done != total) throw IOException("Download incomplete ($done of $total bytes)")
        if (!hash.equals(expectedSha256, ignoreCase = true)) throw IOException("Checksum mismatch")
        val dest = store.newFile(TempStore.Area.LIBRARY, ext)
        if (!tmp.renameTo(dest)) {
          tmp.copyTo(dest, overwrite = true)
          tmp.delete()
        }
        promise.resolve(Arguments.createMap().apply {
          putString("uri", TempStore.uriOf(dest))
          putDouble("byteSize", done.toDouble())
          putString("sha256", hash)
        })
      } catch (e: HttpError) {
        tmp.delete()
        promise.reject("E_HTTP_${e.status}", e.body.take(500), e)
      } catch (e: IOException) {
        tmp.delete()
        promise.reject("E_NETWORK", e.message ?: "Network error", e)
      } catch (e: Exception) {
        tmp.delete()
        promise.reject("E_IO", e.message, e)
      }
    }
  }

  /** Streams url into dest, emitting progress; returns (bytes, sha256 hex). Throws HttpError / IOException. */
  private fun fetchTo(url: String, token: String, dest: File, total: Long, jobId: String): Pair<Long, String> {
    val conn = open(url, "GET", token)
    val code = conn.responseCode
    if (code != 200) {
      val body = conn.errorStream?.bufferedReader()?.readText() ?: ""
      throw HttpError(code, body)
    }
    val md = MessageDigest.getInstance("SHA-256")
    var done = 0L
    var lastEmit = 0L
    conn.inputStream.use { input ->
      FileOutputStream(dest).use { out ->
        val buf = ByteArray(64 * 1024)
        while (true) {
          val n = input.read(buf)
          if (n < 0) break
          out.write(buf, 0, n)
          md.update(buf, 0, n)
          done += n
          if (done - lastEmit > 256 * 1024 || done == total) {
            lastEmit = done
            emitProgress(jobId, done, total)
          }
        }
        out.fd.sync()
      }
    }
    return done to md.digest().joinToString("") { "%02x".format(it) }
  }

  // ---------- self-hosted app updates (DEPLOYMENT_GUIDE §8) ----------

  override fun fileSize(fileUri: String, promise: Promise) {
    try {
      val f = File(java.net.URI(fileUri))
      if (!f.isFile) throw IOException("File not found")
      promise.resolve(f.length().toDouble())
    } catch (e: Exception) {
      promise.reject("E_IO", e.message, e)
    }
  }

  override fun getAppVersion(promise: Promise) {
    try {
      val ctx = reactApplicationContext
      val info = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
      promise.resolve(Arguments.createMap().apply {
        putDouble("versionCode", androidx.core.content.pm.PackageInfoCompat.getLongVersionCode(info).toDouble())
        putString("versionName", info.versionName ?: "")
      })
    } catch (e: Exception) {
      promise.reject("E_IO", e.message, e)
    }
  }

  private fun updateFile() = File(reactApplicationContext.cacheDir, "folio/updates/update.apk")

  /** Downloads the APK to a fixed private cache file and verifies size + SHA-256 before it can be installed. */
  override fun downloadUpdate(url: String, expectedSize: Double, expectedSha256: String, jobId: String, promise: Promise) {
    io.execute {
      val dest = updateFile()
      val tmp = File(dest.parentFile, "update.part")
      try {
        dest.parentFile?.mkdirs()
        val total = expectedSize.toLong()
        val (done, hash) = fetchTo(url, "", tmp, total, jobId)
        if (done != total) throw IOException("Download incomplete ($done of $total bytes)")
        if (!hash.equals(expectedSha256, ignoreCase = true)) throw IOException("Checksum mismatch")
        dest.delete()
        if (!tmp.renameTo(dest)) throw IOException("Could not save the update")
        promise.resolve(TempStore.uriOf(dest))
      } catch (e: HttpError) {
        tmp.delete()
        promise.reject("E_HTTP_${e.status}", e.body.take(500), e)
      } catch (e: IOException) {
        tmp.delete()
        promise.reject("E_NETWORK", e.message ?: "Network error", e)
      } catch (e: Exception) {
        tmp.delete()
        promise.reject("E_IO", e.message, e)
      }
    }
  }

  /**
   * Opens Android's package installer for the verified update. Android itself refuses an APK not signed with
   * this app's key. Resolves "needs_permission" (and opens the setting) when "Install unknown apps" is off.
   */
  override fun installUpdate(promise: Promise) {
    try {
      val ctx = reactApplicationContext
      val f = updateFile()
      if (!f.isFile) throw IOException("Download the update first")
      if (android.os.Build.VERSION.SDK_INT >= 26 && !ctx.packageManager.canRequestPackageInstalls()) {
        val settings = android.content.Intent(
          android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          android.net.Uri.parse("package:${ctx.packageName}"),
        ).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(settings)
        promise.resolve("needs_permission")
        return
      }
      val uri = androidx.core.content.FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", f)
      val intent = android.content.Intent(android.content.Intent.ACTION_VIEW)
        .setDataAndType(uri, "application/vnd.android.package-archive")
        .addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION or android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
      ctx.startActivity(intent)
      promise.resolve("started")
    } catch (e: Exception) {
      promise.reject("E_IO", e.message, e)
    }
  }

  private class HttpError(val status: Int, val body: String) : Exception("HTTP $status")

  private fun open(url: String, method: String, token: String): HttpURLConnection {
    val u = URL(url)
    require(u.protocol == "https" || (u.protocol == "http" && (u.host == "localhost" || u.host == "10.0.2.2" || u.host == "127.0.0.1"))) {
      "Only HTTPS servers are allowed"
    }
    return (u.openConnection() as HttpURLConnection).apply {
      requestMethod = method
      connectTimeout = 15_000
      readTimeout = 120_000
      instanceFollowRedirects = false
      useCaches = false
      if (token.isNotEmpty()) setRequestProperty("Authorization", "Bearer $token")
      setRequestProperty("Accept", "application/json")
    }
  }

  private fun result(conn: HttpURLConnection) = Arguments.createMap().apply {
    val code = conn.responseCode
    val stream = if (code >= 400) conn.errorStream else conn.inputStream
    putInt("status", code)
    putString("body", stream?.bufferedReader()?.use { it.readText() }?.take(64 * 1024) ?: "")
    conn.disconnect()
  }

  private fun hashOf(f: File): String {
    val md = MessageDigest.getInstance("SHA-256")
    f.inputStream().use { input ->
      val buf = ByteArray(64 * 1024)
      while (true) {
        val n = input.read(buf)
        if (n < 0) break
        md.update(buf, 0, n)
      }
    }
    return md.digest().joinToString("") { "%02x".format(it) }
  }

  private fun emitProgress(jobId: String, done: Long, total: Long) {
    reactApplicationContext.emitDeviceEvent("FolioTransferProgress", Arguments.createMap().apply {
      putString("jobId", jobId)
      putDouble("done", done.toDouble())
      putDouble("total", total.toDouble())
    })
  }

  // ---------- connectivity ----------

  private fun cm() = reactApplicationContext.getSystemService(ConnectivityManager::class.java)

  private fun state(): Pair<Boolean, Boolean> {
    val cm = cm() ?: return false to false
    val caps = cm.activeNetwork?.let { cm.getNetworkCapabilities(it) }
    val online = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true &&
      caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    return online to cm.isActiveNetworkMetered
  }

  override fun getNetworkState(promise: Promise) {
    val (online, metered) = state()
    promise.resolve(Arguments.createMap().apply { putBoolean("online", online); putBoolean("metered", metered) })
  }

  override fun addListener(eventName: String) {
    if (eventName != "FolioNetwork" || netCallback != null) return
    val cb = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) = emitNetwork()
      override fun onLost(network: Network) = emitNetwork()
      override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) = emitNetwork()
    }
    try {
      cm()?.registerDefaultNetworkCallback(cb)
      netCallback = cb
    } catch (_: Exception) {}
  }

  override fun removeListeners(count: Double) = Unit

  private fun emitNetwork() {
    val (online, metered) = state()
    reactApplicationContext.emitDeviceEvent("FolioNetwork", Arguments.createMap().apply {
      putBoolean("online", online)
      putBoolean("metered", metered)
    })
  }

  override fun invalidate() {
    netCallback?.let { try { cm()?.unregisterNetworkCallback(it) } catch (_: Exception) {} }
    netCallback = null
    io.shutdown()
    super.invalidate()
  }

  companion object {
    const val NAME = "FolioSync"
    private const val SECURE_PREFS = "folio_secure"
    private const val KEY_ALIAS = "folio_device_token_key"
  }
}
