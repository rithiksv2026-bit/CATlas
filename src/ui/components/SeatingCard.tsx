import React, { useEffect, useRef, useState } from 'react';
import { Button } from './Button.js';

export interface SeatingCardProps {
  venue: string;
  row: string;
  seatNo: string;
  reportingTime?: string;
  examSlot?: string;
  session?: string;
  maskByDefault?: boolean;
  className?: string;
}

const MASK_LONG = '••••••••';
const MASK_SHORT = '••';

export function SeatingCard({
  venue, row, seatNo, reportingTime, examSlot, session, maskByDefault = false, className,
}: SeatingCardProps) {
  const [masked, setMasked] = useState(maskByDefault);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copyAllocation() {
    const parts = [`Venue: ${venue}`, `Row: ${row}`, `Seat: ${seatNo}`];
    if (reportingTime) parts.push(`Report: ${reportingTime}`);
    try {
      await navigator.clipboard.writeText(parts.join(' | '));
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard unavailable: leave the button unchanged */
    }
  }

  return (
    <article className={`panel ${className || ''}`.trim()} aria-label="Exam seating allocation">
      <div className="seat-hero">
        <div>
          <p className="faint">Venue</p>
          <p className="seat-val">{masked ? MASK_LONG : venue}</p>
        </div>
        <div>
          <p className="faint">Seat</p>
          <p className="seat-val">{masked ? MASK_LONG : seatNo}</p>
        </div>
      </div>

      <dl className="facts">
        <div><dt>Row</dt><dd>{masked ? MASK_SHORT : row}</dd></div>
        {examSlot && <div><dt>Slot</dt><dd>{examSlot}</dd></div>}
        {session && <div><dt>Session</dt><dd>{session}</dd></div>}
        {reportingTime && <div><dt>Report by</dt><dd><time>{reportingTime}</time></dd></div>}
      </dl>

      <div className="actions">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={copyAllocation}
          aria-label="Copy seating allocation"
        >
          <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => setMasked((m) => !m)}
          aria-label={masked ? 'Reveal seating details' : 'Hide seating details'}
        >
          {masked ? 'Show' : 'Hide'}
        </Button>
      </div>
    </article>
  );
}
