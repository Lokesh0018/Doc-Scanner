package com.folio.scanner.pdf

import java.io.Closeable
import java.io.File
import java.io.FilterOutputStream
import java.io.OutputStream
import java.util.Locale

/**
 * Minimal, standards-conformant PDF 1.4 writer for image-only documents.
 *
 * Each page embeds one baseline JPEG as an Image XObject with /DCTDecode, so the encoded
 * bytes are copied through verbatim (no re-encoding, exact quality control). Pages are
 * streamed: only one page's JPEG is ever read at a time, and it is copied in chunks.
 *
 * Object layout: 1 = Catalog, 2 = Pages, then per page: Image, Content, Page.
 */
class JpegPdfWriter(output: OutputStream) : Closeable {

  private val out = CountingStream(output)
  private val offsets = HashMap<Int, Long>()
  private val pageRefs = ArrayList<Int>()
  private var nextObj = 3
  private var closed = false

  init {
    // Header + binary comment so transfer tools treat the file as binary.
    out.write("%PDF-1.4\n".toByteArray(Charsets.US_ASCII))
    out.write(byteArrayOf('%'.code.toByte(), 0xE2.toByte(), 0xE3.toByte(), 0xCF.toByte(), 0xD3.toByte(), '\n'.code.toByte()))
  }

  val pageCount: Int get() = pageRefs.size

  /**
   * Adds a page of [pageWidthPt]×[pageHeightPt] points, drawing [jpeg] (pixel size [imgW]×[imgH])
   * into the rectangle ([x],[y],[w],[h]) in PDF user space (origin bottom-left).
   */
  fun addJpegPage(
    jpeg: File,
    imgW: Int,
    imgH: Int,
    pageWidthPt: Double,
    pageHeightPt: Double,
    x: Double,
    y: Double,
    w: Double,
    h: Double,
  ) {
    check(!closed) { "Writer closed" }
    val imageObj = nextObj++
    val contentObj = nextObj++
    val pageObj = nextObj++

    beginObj(imageObj)
    ascii(
      "<< /Type /XObject /Subtype /Image /Width $imgW /Height $imgH " +
        "/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length()} >>\nstream\n",
    )
    jpeg.inputStream().use { it.copyTo(out, 64 * 1024) }
    ascii("\nendstream\nendobj\n")

    val content = "q\n${n(w)} 0 0 ${n(h)} ${n(x)} ${n(y)} cm\n/Im0 Do\nQ\n".toByteArray(Charsets.US_ASCII)
    beginObj(contentObj)
    ascii("<< /Length ${content.size} >>\nstream\n")
    out.write(content)
    ascii("\nendstream\nendobj\n")

    beginObj(pageObj)
    ascii(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(pageWidthPt)} ${n(pageHeightPt)}] " +
        "/Resources << /XObject << /Im0 $imageObj 0 R >> >> /Contents $contentObj 0 R >>\nendobj\n",
    )
    pageRefs.add(pageObj)
  }

  /** Writes page tree, catalog, xref and trailer. Throws if no pages were added. */
  fun finish() {
    check(!closed) { "Writer closed" }
    check(pageRefs.isNotEmpty()) { "A PDF needs at least one page" }

    beginObj(2)
    ascii("<< /Type /Pages /Kids [${pageRefs.joinToString(" ") { "$it 0 R" }}] /Count ${pageRefs.size} >>\nendobj\n")
    beginObj(1)
    ascii("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")

    val size = nextObj
    val xrefAt = out.count
    val sb = StringBuilder()
    sb.append("xref\n0 $size\n")
    sb.append("0000000000 65535 f \n")
    for (i in 1 until size) {
      val off = offsets[i] ?: error("Missing object $i")
      sb.append(String.format(Locale.ROOT, "%010d 00000 n \n", off))
    }
    sb.append("trailer\n<< /Size $size /Root 1 0 R >>\nstartxref\n$xrefAt\n%%EOF\n")
    ascii(sb.toString())
    out.flush()
    closed = true
  }

  override fun close() {
    out.close()
    closed = true
  }

  private fun beginObj(num: Int) {
    offsets[num] = out.count
    ascii("$num 0 obj\n")
  }

  private fun ascii(s: String) = out.write(s.toByteArray(Charsets.US_ASCII))

  private fun n(v: Double): String {
    val s = String.format(Locale.ROOT, "%.3f", v).trimEnd('0').trimEnd('.')
    return if (s == "-0") "0" else s
  }

  private class CountingStream(o: OutputStream) : FilterOutputStream(o) {
    var count = 0L
      private set

    override fun write(b: Int) { out.write(b); count++ }
    override fun write(b: ByteArray, off: Int, len: Int) { out.write(b, off, len); count += len }
  }
}
