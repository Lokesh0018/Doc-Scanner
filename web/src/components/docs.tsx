import { FileText, Image as ImageIcon } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { thumbnailUrl } from '../api/client';
import type { Doc } from '../api/types';
import { formatBytes, formatDate, pages, typeLabel } from '../lib/format';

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

export function DocCard({ doc }: { doc: Doc }) {
  return (
    <Link
      to={`/documents/${doc.id}`}
      className="group flex flex-col gap-2 rounded-lg p-2 transition-colors hover:bg-surface focus-visible:bg-surface"
      aria-label={`${doc.title}, ${meta(doc)}`}>
      <Thumb doc={doc} className="aspect-[3/4] rounded-sm border border-line p-2 shadow-e1 transition-shadow group-hover:shadow-e2" />
      <div className="px-0.5">
        <div className="line-clamp-2 text-[13px] leading-[18px] font-medium">{doc.title}</div>
        <div className="mt-0.5 truncate text-xs text-ink-2 tabular">{meta(doc)}</div>
      </div>
    </Link>
  );
}

export function DocTable({ docs }: { docs: Doc[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-sunken text-left text-xs font-semibold tracking-wide text-ink-2 uppercase">
          <tr>
            <th className="w-12 px-3 py-2.5" />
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
