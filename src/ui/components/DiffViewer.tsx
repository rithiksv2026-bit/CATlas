import React from 'react';

export interface FieldChange {
  fieldName: string;
  previousValue: string;
  newValue: string;
  detectedAt?: string;
}

const humanize = (field: string) =>
  field
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

const formatTime = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
};

export function DiffViewer({ changes, title }: { changes: FieldChange[]; title?: string; compact?: boolean }) {
  if (!changes.length) {
    return <p className="muted small">No changes detected since the last sync.</p>;
  }
  return (
    <div className="grid gap-2">
      {title && <h3>{title}</h3>}
      <ul className="changes" aria-label="Detected changes">
        {changes.map((c, i) => (
          <li className="change" key={`${c.fieldName}-${c.detectedAt || i}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="small font-semibold">{humanize(c.fieldName)}</span>
              {c.detectedAt && (
                <time className="faint" dateTime={c.detectedAt}>
                  Detected {formatTime(c.detectedAt)}
                </time>
              )}
            </div>
            <div className="flex flex-wrap items-baseline gap-2 small num">
              <del className="change-old">{c.previousValue}</del>
              <span className="sr-only">changed to</span>
              <ins className="change-new no-underline">{c.newValue}</ins>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
