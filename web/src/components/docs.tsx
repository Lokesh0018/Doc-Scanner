import { FileText, Image as ImageIcon, Star } from 'lucide-react';
import { useEffect, useState, type MouseEvent } from 'react';
import { Link } from 'react-router';
import { Api, errorText, thumbnailUrl } from '../api/client';
import type { Doc } from '../api/types';
import { formatBytes, formatDate, pages, typeLabel } from '../lib/format';
import { useToast } from '../state/app';

export const favoriteLabel = (on: boolean) => (on ? 'Remove from favourites' : 'Add to favourites');

/**
 * Star toggle. Optimistic: flips at once, rolls back if the server refuses. The server call is
 * idempotent (no If-Match), so it never conflicts with a rename made elsewhere.
 */
export function FavoriteButton({
  doc,
  onChange,
  className = '',
  iconClassName = 'size-4',
}: {
  doc: Doc;
  onChange?: (d: Doc) => void;
  className?: string;
  iconClassName?: string;
}) {
  const toast = useToast();
  const [on, setOn] = useState(doc.favorite);
  const [busy, setBusy] = useState(false);
  useEffect(() => setOn(doc.favorite), [doc.favorite]);

  const toggle = async (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    const next = !on;
    setOn(next);
    setBusy(true);
    try {
      const r = await Api.setFavorite(doc.id, next);
      onChange?.(r.document);
      toast({ message: next ? `Added “${doc.title}” to favourites` : `Removed “${doc.title}” from favourites` });
    } catch (err) {
      setOn(!next);
      toast({ message: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={on}
      aria-label={favoriteLabel(on)}
      title={favoriteLabel(on)}
      className={`inline-flex items-center justify-center rounded-md transition-colors ${on ? 'text-star' : 'text-ink-2 hover:text-ink'} ${className}`}>
      <Star className={iconClassName} fill={on ? 'currentColor' : 'none'} strokeWidth={1.75} aria-hidden />
    </button>
  );
}

export function Thumb({ doc, className = '' }: { doc: Doc; className?: string }) {
  const [failed, setFailed] = useState(false);
  const Icon = doc.kind === 'pdf' ? FileText : ImageIcon;
  return (
    <div className={`flex items-center justify-center overflow-hidden bg-surface ${className}`}>
      {doc.current?.hasThumbnail && !failed ? (
        <img src={thumbnailUrl(doc)} alt="" loading="lazy" className="h-full w-full object-contain" onError={() => setFailed(true)} />
      ) : (
        <Icon className="size-8 text-ink-disabled" strokeWidth={1.5} aria-hidden />
      )}
    </div>
  );
}

export const meta = (d: Doc) =>
  [typeLabel(d.current?.mimeType), pages(d.pageCount), d.current ? formatBytes(d.current.byteSize) : null].filter(Boolean).join(' · ');

export function DocCard({ doc, onChange }: { doc: Doc; onChange?: (d: Doc) => void }) {
  return (
    <div className="group relative">
      <Link
        to={`/documents/${doc.id}`}
        className="flex flex-col gap-2 rounded-lg p-2 transition-colors hover:bg-surface focus-visible:bg-surface"
        aria-label={`${doc.title}, ${meta(doc)}${doc.favorite ? ', favourite' : ''}`}>
        <Thumb doc={doc} className="aspect-[3/4] rounded-sm border border-line p-2 shadow-e1 transition-shadow group-hover:shadow-e2" />
        <div className="px-0.5">
          <div className="line-clamp-2 text-[13px] leading-[18px] font-medium">{doc.title}</div>
          <div className="mt-0.5 truncate text-xs text-ink-2 tabular">{meta(doc)}</div>
        </div>
      </Link>
      {/* Sibling of the link (a button inside <a> is invalid). Always visible when starred. */}
      <FavoriteButton
        doc={doc}
        onChange={onChange}
        className={`absolute top-3.5 right-3.5 size-8 bg-surface/90 shadow-e1 hover:bg-surface focus-visible:opacity-100 ${doc.favorite ? '' : 'opacity-0 group-hover:opacity-100'}`}
      />
    </div>
  );
}

export function DocTable({ docs, onChange }: { docs: Doc[]; onChange?: (d: Doc) => void }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-sunken text-left text-xs font-semibold tracking-wide text-ink-2 uppercase">
          <tr>
            <th className="w-12 px-3 py-2.5" />
            <th className="w-10 px-1 py-2.5">
              <span className="sr-only">Favourite</span>
            </th>
            <th className="px-3 py-2.5">Name</th>
            <th className="px-3 py-2.5">Type</th>
            <th className="px-3 py-2.5">Pages</th>
            <th className="px-3 py-2.5 text-right">Size</th>
            <th className="px-3 py-2.5 text-right">Updated</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {docs.map(d => (
            <tr key={d.id} className="hover:bg-canvas">
              <td className="px-3 py-2">
                <Thumb doc={d} className="size-10 rounded-sm border border-line" />
              </td>
              <td className="px-1 py-2">
                <FavoriteButton doc={d} onChange={onChange} className="size-8 hover:bg-sunken" />
              </td>
              <td className="max-w-0 px-3 py-2">
                <Link to={`/documents/${d.id}`} className="block truncate font-medium hover:text-blue-text">
                  {d.title}
                </Link>
              </td>
              <td className="px-3 py-2 text-ink-2">{typeLabel(d.current?.mimeType)}</td>
              <td className="px-3 py-2 text-ink-2 tabular">{d.pageCount ?? '—'}</td>
              <td className="px-3 py-2 text-right text-ink-2 tabular">{d.current ? formatBytes(d.current.byteSize) : '—'}</td>
              <td className="px-3 py-2 text-right text-ink-2 tabular">{formatDate(d.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
