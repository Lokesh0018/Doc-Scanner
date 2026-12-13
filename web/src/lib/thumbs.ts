/** Client-side thumbnails (TECHNICAL_DECISIONS D-22): images via canvas, PDFs via PDF.js page 1. */
const EDGE = 512;

async function canvasToJpeg(c: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise(r => c.toBlob(b => r(b), 'image/jpeg', 0.8));
}

function fit(w: number, h: number) {
  const s = Math.min(1, EDGE / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

export async function makeThumbnail(file: Blob, kind: 'pdf' | 'image'): Promise<{ jpeg: Blob | null; pageCount?: number }> {
  if (kind === 'image') {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const { w, h } = fit(bmp.width, bmp.height);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    return { jpeg: await canvasToJpeg(c) };
  }
  const pdfjs = await import('pdfjs-dist');
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = EDGE / Math.max(base.width, base.height);
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = Math.ceil(vp.width);
    c.height = Math.ceil(vp.height);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvas: c, canvasContext: ctx, viewport: vp }).promise;
    return { jpeg: await canvasToJpeg(c), pageCount: doc.numPages };
  } finally {
    await task.destroy();
  }
}
