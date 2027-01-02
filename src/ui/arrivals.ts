import type {CanonicalEvent} from './types.js';

const KEEP = 14 * 86_400_000, SEEN = 'catlas-seen-arrivals';

/** What teachers added to LMS and VITOL in the last two weeks, newest first. */
export function recentArrivals(items: CanonicalEvent[], now = Date.now()) {
  return items.filter(item => item.arrivedAt && now - Date.parse(item.arrivedAt) < KEEP && item.status !== 'completed' && item.status !== 'cancelled')
    .sort((a, b) => b.arrivedAt!.localeCompare(a.arrivedAt!) || a.title.localeCompare(b.title));
}

export function arrivalType(item: CanonicalEvent) {
  if (item.kind !== 'material') return item.origin === 'vitol' ? 'Quiz' : 'Assignment';
  const type = /\/mod\/(\w+)\//.exec(item.submissionUrl ?? '')?.[1];
  return ({folder: 'Folder', url: 'Link', page: 'Page', book: 'Book', label: 'Post', quiz: 'Quiz', lesson: 'Lesson', h5pactivity: 'Activity', hvp: 'Activity', workshop: 'Activity', scorm: 'Activity', lti: 'Activity'} as Record<string, string>)[type ?? ''] ?? 'File';
}

export function readSeen(): Set<string> {
  try { const saved = JSON.parse(localStorage.getItem(SEEN) ?? '[]'); return new Set(Array.isArray(saved) ? saved : []); } catch { return new Set(); }
}
export function markSeen(items: CanonicalEvent[]) {
  try { localStorage.setItem(SEEN, JSON.stringify([...new Set([...items.map(item => item.id), ...readSeen()])].slice(0, 300))); } catch { /* It is announced again next time. */ }
}
