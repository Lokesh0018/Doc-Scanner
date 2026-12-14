package com.folio.scanner.storage

import android.content.Context
import android.net.Uri
import java.io.File
import java.util.UUID

/**
 * App-private working storage. Nothing here is visible to other apps or the gallery.
 * File names are random UUIDs — never derived from user document names (privacy, plan §1).
 *
 *  files/folio/library    saved PDFs in the in-app library (never removed by clear())
 *  files/folio/originals  byte-exact copies of picked photos and camera captures (session sources)
 *  files/folio/pages   processed page images that must survive process death during a session
 *  files/folio/signatures  saved signature PNGs (user data: never removed by clear(), not "temp")
 *  cache/folio/work    short-lived intermediates (per-page JPEGs while composing a PDF)
 *  cache/folio/pdf     staged PDFs before the user saves them via SAF
 *  cache/folio/render  rendered PDF preview pages
 *  cache/folio/share   generated images handed to the share sheet / SAF save (e.g. QR code PNGs)
 */
class TempStore(private val context: Context) {

  enum class Area(val persistent: Boolean, val dirName: String) {
    LIBRARY(true, "library"),
    ORIGINALS(true, "originals"),
    PAGES(true, "pages"),
    SIGNATURES(true, "signatures"),
    WORK(false, "work"),
    PDF(false, "pdf"),
    RENDER(false, "render"),
    SHARE(false, "share"),
  }

  fun dir(area: Area): File {
    val base = if (area.persistent) context.filesDir else context.cacheDir
    return File(File(base, ROOT), area.dirName).apply { mkdirs() }
  }

  fun newFile(area: Area, extension: String): File =
    File(dir(area), "${UUID.randomUUID()}.$extension")

  fun roots(): List<File> =
    listOf(File(context.filesDir, ROOT), File(context.cacheDir, ROOT))

  /** Working/temporary files only — the document library and saved signatures are user data. */
  fun usageBytes(): Long = roots().sumOf { root ->
    root.walkBottomUp().filter { it.isFile && !isUserData(it) }.sumOf { it.length() }
  }

  fun libraryBytes(): Long = dir(Area.LIBRARY).walkBottomUp().filter { it.isFile }.sumOf { it.length() }

  private fun isLibrary(f: File) = f.canonicalPath.startsWith(dir(Area.LIBRARY).canonicalPath + File.separator)

  private fun isSignature(f: File) = f.canonicalPath.startsWith(dir(Area.SIGNATURES).canonicalPath + File.separator)

  /** Files clear() never removes and usageBytes() never counts. */
  private fun isUserData(f: File) = isLibrary(f) || isSignature(f)

  /** Deletes every managed file except those referenced by [keepUris]. */
  fun clear(keepUris: Collection<String>) {
    val keep = keepUris.mapNotNull { toFile(it)?.canonicalPath }.toSet()
    roots().forEach { root ->
      root.walkBottomUp().forEach { f ->
        if (f.isFile && f.canonicalPath !in keep && !isUserData(f)) f.delete()
      }
    }
  }

  /** Returns the managed File behind a file:// URI, or null if it is outside our storage. */
  fun toFile(uriString: String): File? {
    val uri = Uri.parse(uriString)
    if (uri.scheme != "file") return null
    val file = File(uri.path ?: return null).canonicalFile
    val inside = roots().any { file.path.startsWith(it.canonicalPath + File.separator) }
    return if (inside) file else null
  }

  companion object {
    private const val ROOT = "folio"
    fun uriOf(file: File): String = Uri.fromFile(file).toString()
  }
}
