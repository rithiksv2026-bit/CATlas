import React from 'react';

const NAMES: Record<string, string> = {vtop: 'VTOP', lms: 'LMS', vitol: 'VITOL', academic: 'Academic calendar', room: 'Classroom', personal: 'Personal'};
/** Where something came from: always a colour together with its name. */
export function SourceMark({source}: {source: string}) {
  return <span className="source" data-line={source}>{NAMES[source] ?? source}</span>;
}

const TONES: Record<string, string> = {scheduled: 'info', completed: 'ok', postponed: 'warn', rescheduled: 'warn', cancelled: 'bad', 'awaiting verification': 'warn'};
export function StatusBadge({status}: {status: string}) {
  const text = status.toLowerCase();
  return <span className="tag" data-tone={TONES[text]}>{text.charAt(0).toUpperCase() + text.slice(1)}</span>;
}
