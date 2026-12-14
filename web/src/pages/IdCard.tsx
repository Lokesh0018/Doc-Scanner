import { Download, ImagePlus, RotateCcw, RotateCw, Save, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PageHeader } from '../components/layout';
import { downloadBlob, useSaveToDocuments } from '../components/tools';
import { Banner, Button, Dialog, IconButton } from '../components/ui';
import { A4_MM, ID1_HEIGHT_MM, ID1_WIDTH_MM, ID_SHEET_DPI, defaultIdCardTitle, idCardSheetGeometry, placeImage, type FitMode } from '../lib/idcard';
import { canvasToBlob, releaseCanvas, yieldToBrowser } from '../lib/pdfraster';
import { pdfFileName } from '../lib/pdftools';
import { A4_PT, buildPdf } from '../lib/pdfwrite';
import { mimeOf, rejectReason } from '../lib/upload';

type Side = { bitmap: ImageBitmap; name: string; rotation: 0 | 90 | 180 | 270; mode: FitMode };
type SideKey = 'front' | 'back';
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
/** Longest edge kept in memory: a card at 300 dpi is ~1011 px wide, so this leaves room for "fill" crops. */
const MAX_EDGE = 2400;

async function loadImage(file: File): Promise<ImageBitmap> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const long = Math.max(bmp.width, bmp.height);
  if (long <= MAX_EDGE) return bmp;
  const s = MAX_EDGE / long;
  const small = await createImageBitmap(bmp, { resizeWidth: Math.round(bmp.width * s), resizeHeight: Math.round(bmp.height * s), resizeQuality: 'high' });
  bmp.close();
  return small;
}

/** Draws the A4 sheet at `dpi`. Empty sides get a labelled placeholder only when `placeholders` is set (preview). */
function drawSheet(canvas: HTMLCanvasElement, dpi: number, sides: (Side | null)[], placeholders: boolean) {
  const cards = sides[1] || placeholders ? 2 : 1;
  const g = idCardSheetGeometry(dpi, cards);
  canvas.width = g.pageWidth;
  canvas.height = g.pageHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, g.pageWidth, g.pageHeight);
  const unit = dpi / 300;
  g.tops.forEach((top, i) => {
    const side = sides[i] ?? null;
    if (side) {
      const { bitmap: bmp, rotation } = side;
      const turned = rotation % 180 ? { w: bmp.height, h: bmp.width } : { w: bmp.width, h: bmp.height };
      const pl = placeImage(turned, { w: g.cardWidth, h: g.cardHeight }, side.mode);
      const s = pl.w / turned.w;
      ctx.save();
      ctx.beginPath();
      ctx.rect(g.left, top, g.cardWidth, g.cardHeight);
      ctx.clip();
      ctx.translate(g.left + g.cardWidth / 2, top + g.cardHeight / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, (-bmp.width * s) / 2, (-bmp.height * s) / 2, bmp.width * s, bmp.height * s);
      ctx.restore();
    } else if (placeholders) {
      ctx.fillStyle = '#f1f5fa';
      ctx.fillRect(g.left, top, g.cardWidth, g.cardHeight);
      ctx.fillStyle = '#667085';
      ctx.font = `${Math.round(40 * unit)}px Inter, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(i === 0 ? 'Front' : 'Back (optional)', g.left + g.cardWidth / 2, top + g.cardHeight / 2);
    }
    // Light cutting outline just outside the card.
    ctx.save();
    ctx.strokeStyle = '#b8c1cc';
    ctx.lineWidth = Math.max(1, 3 * unit);
    ctx.setLineDash([18 * unit, 12 * unit]);
    const o = ctx.lineWidth / 2;
    ctx.strokeRect(g.left - o, top - o, g.cardWidth + 2 * o, g.cardHeight + 2 * o);
    ctx.restore();
  });
}

async function buildIdCardPdf(sides: (Side | null)[]): Promise<Blob> {
  const canvas = document.createElement('canvas');
  try {
    drawSheet(canvas, ID_SHEET_DPI, sides, false);
    await yieldToBrowser();
    const jpeg = await canvasToBlob(canvas, 'image/jpeg', 0.9);
    return buildPdf([{ jpeg, pxWidth: canvas.width, pxHeight: canvas.height, pageWidth: A4_PT.width, pageHeight: A4_PT.height }]);
  } finally {
    releaseCanvas(canvas);
  }
}

export function IdCardPage() {
  const [sides, setSides] = useState<Record<SideKey, Side | null>>({ front: null, back: null });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'download' | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const preview = useRef<HTMLCanvasElement>(null);
  const save = useSaveToDocuments();
  const sidesRef = useRef(sides);
  sidesRef.current = sides;

  // Free decoded images when leaving the page.
  useEffect(() => () => Object.values(sidesRef.current).forEach(s => s?.bitmap.close()), []);

  useEffect(() => {
    if (!preview.current) return;
    const dpi = Math.min(150, 72 * (window.devicePixelRatio || 1));
    drawSheet(preview.current, dpi, [sides.front, sides.back], true);
  }, [sides]);

  const setSide = (key: SideKey, next: Side | null) => {
    setSides(s => {
      const old = s[key];
      if (old && old.bitmap !== next?.bitmap) old.bitmap.close();
      return { ...s, [key]: next };
    });
    setSaved(false);
  };

  const pick = async (key: SideKey, file: File) => {
    setError(null);
    const reason = rejectReason(file.name, file.type, file.size);
    const mime = mimeOf(file.name, file.type);
    if (reason || !mime || !IMAGE_TYPES.includes(mime)) {
      setError(reason && !/Only PDF/.test(reason) ? reason : 'Choose a JPG, PNG or WebP photo of the card.');
      return;
    }
    try {
      const bitmap = await loadImage(file);
      setSide(key, { bitmap, name: file.name, rotation: 0, mode: 'fill' });
    } catch {
      setError('This image couldn’t be read. Try a JPG or PNG.');
    }
  };

  const run = async (what: 'save' | 'download') => {
    if (!sides.front) return;
    setBusy(what);
    setError(null);
    try {
      const blob = await buildIdCardPdf([sides.front, sides.back]);
      const title = defaultIdCardTitle(new Date());
      if (what === 'save') {
        save(blob, title);
        setSaved(true);
      } else downloadBlob(blob, pdfFileName(title));
    } catch {
      setError('The PDF couldn’t be created. Try smaller images.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader title="ID card" subtitle={`Front and back of a card at true size (${ID1_WIDTH_MM} × ${ID1_HEIGHT_MM} mm) on one A4 page, ready to print.`} />
      <div className="grid gap-6 px-4 py-5 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] lg:px-8">
        <div className="space-y-4">
          {(['front', 'back'] as const).map(key => (
            <SidePicker
              key={key}
              label={key === 'front' ? 'Front' : 'Back (optional)'}
              side={sides[key]}
              onFile={f => pick(key, f)}
              onChange={s => setSide(key, s)}
            />
          ))}
          {error ? <Banner tone="danger">{error}</Banner> : null}
          <p className="text-sm text-ink-2">Photos are trimmed to the card shape: use “Fill” for a tightly cropped photo, or “Fit” to keep the whole image. Print at 100 % (“Actual size”) to keep the true card size.</p>
          <div className="flex flex-wrap gap-2">
            <Button icon={<Save className="size-4" aria-hidden />} disabled={!sides.front || !!busy || saved} loading={busy === 'save'} onClick={() => run('save')}>
              {saved ? 'Added to uploads' : 'Save to documents'}
            </Button>
            <Button variant="secondary" icon={<Download className="size-4" aria-hidden />} disabled={!sides.front || !!busy} loading={busy === 'download'} onClick={() => run('download')}>
              Download PDF
            </Button>
            <Button variant="ghost" disabled={!sides.front && !sides.back} onClick={() => setConfirmClear(true)}>
              Start over
            </Button>
          </div>
        </div>
        <figure className="mx-auto w-full max-w-[420px]">
          <canvas
            ref={preview}
            role="img"
            aria-label={`A4 preview: ${sides.front ? 'front' : 'no front yet'}, ${sides.back ? 'back' : 'no back'}`}
            className="h-auto w-full rounded-sm border border-line bg-surface shadow-e2"
            style={{ aspectRatio: `${A4_MM.widthMm} / ${A4_MM.heightMm}` }}
          />
          <figcaption className="mt-2 text-center text-xs text-ink-2">A4 · 300 dpi · dashed lines are cutting guides</figcaption>
        </figure>
      </div>
      <Dialog
        open={confirmClear}
        title="Start over?"
        confirmLabel="Remove both sides"
        destructive
        onConfirm={() => {
          setSide('front', null);
          setSide('back', null);
          setConfirmClear(false);
        }}
        onClose={() => setConfirmClear(false)}>
        The front and back photos will be removed from this page. Nothing saved is affected.
      </Dialog>
    </>
  );
}

function SidePicker({ label, side, onFile, onChange }: { label: string; side: Side | null; onFile: (f: File) => void; onChange: (s: Side | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <section aria-label={label} className="rounded-xl border border-line bg-surface p-4">
      <div className="mb-3 flex items-center gap-2">
        <h2 className="flex-1 text-sm font-semibold">{label}</h2>
        {side ? (
          <>
            <IconButton label={`Rotate ${label.toLowerCase()} left`} onClick={() => onChange({ ...side, rotation: (((side.rotation + 270) % 360) as Side['rotation']) })}>
              <RotateCcw className="size-4" />
            </IconButton>
            <IconButton label={`Rotate ${label.toLowerCase()} right`} onClick={() => onChange({ ...side, rotation: (((side.rotation + 90) % 360) as Side['rotation']) })}>
              <RotateCw className="size-4" />
            </IconButton>
            <IconButton label={`Remove ${label.toLowerCase()}`} onClick={() => onChange(null)}>
              <Trash2 className="size-4" />
            </IconButton>
          </>
        ) : null}
      </div>
      <div
        data-local-drop
        onDragOver={e => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={e => {
          // preventDefault tells the app-wide drop handler not to upload this file.
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files[0];
          if (f) onFile(f);
        }}>
        <button
          type="button"
          onClick={() => input.current?.click()}
          className={`flex w-full items-center gap-3 rounded-lg border-2 border-dashed px-4 py-4 text-left transition-colors ${over ? 'border-blue bg-blue-soft' : 'border-line-strong bg-sunken hover:border-blue'}`}>
          <ImagePlus className="size-6 shrink-0 text-blue" aria-hidden />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{side ? side.name : `Choose or drop the ${label.toLowerCase().replace(' (optional)', '')} photo`}</span>
            <span className="block text-xs text-ink-2">{side ? 'Click to replace' : 'JPG, PNG or WebP'}</span>
          </span>
        </button>
      </div>
      <input
        ref={input}
        type="file"
        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
        hidden
        onChange={e => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
      {side ? (
        <fieldset className="mt-3 flex items-center gap-4 text-sm">
          <legend className="sr-only">How the photo fills the card</legend>
          {(
            [
              ['fill', 'Fill (crop edges)'],
              ['fit', 'Fit (whole photo)'],
            ] as const
          ).map(([v, l]) => (
            <label key={v} className="flex items-center gap-2">
              <input type="radio" name={`fit-${label}`} checked={side.mode === v} onChange={() => onChange({ ...side, mode: v })} className="accent-[var(--color-blue)]" /> {l}
            </label>
          ))}
        </fieldset>
      ) : null}
    </section>
  );
}
