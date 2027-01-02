import type {ScreenId} from './ui/types.js';

const pages = ['landing', 'onboarding', 'dashboard', 'courses', 'exams', 'deadlines', 'assignments', 'quizzes',
  'calendar', 'updates', 'sources', 'rooms', 'settings', 'new-deadline', 'invite', 'help'] as const;

export interface RouteParams {eventId?: string; roomId?: string; courseCode?: string}
/** The address of a page. The deadline tabs keep the addresses that older reminders link to. */
export function pagePath(screen: ScreenId, params: RouteParams = {}) {
  if (screen === 'landing') return '/';
  if (screen === 'exam-detail') return params.eventId ? `/exams/${encodeURIComponent(params.eventId)}` : '/exams';
  if (screen === 'course-detail') return params.courseCode ? `/courses/${encodeURIComponent(params.courseCode)}` : '/courses';
  if (screen === 'room-detail') return params.roomId ? `/rooms/${encodeURIComponent(params.roomId)}` : '/rooms';
  return `/${screen}` + ((screen === 'new-deadline' || screen === 'invite') && params.roomId ? `/${encodeURIComponent(params.roomId)}` : '');
}

export function readPageRoute(pathname: string): {screen: ScreenId} & RouteParams {
  if (pathname === '/') return {screen: 'landing'};
  if (/^\/teams\/?$/.test(pathname)) return {screen:'dashboard'}; // Retired bookmark.
  const match = /^\/([^/]+)(?:\/([^/]+))?\/?$/.exec(pathname);
  if (!match) return {screen: 'not-found'};

  const [, page, segment] = match;
  if (!segment) return {screen: page === 'inbox' ? 'updates' : pages.find(name => name === page) ?? 'not-found'};
  if (page !== 'courses' && page !== 'exams' && page !== 'rooms' && page !== 'new-deadline' && page !== 'invite') {
    return {screen: 'not-found'};
  }

  let id = segment;
  try { id = decodeURIComponent(segment); } catch { /* Unknown IDs stay on the corresponding detail page. */ }
  if (page === 'courses') return {screen: 'course-detail', courseCode: id};
  if (page === 'exams') return {screen: 'exam-detail', eventId: id};
  return {screen: page === 'rooms' ? 'room-detail' : page, roomId: id};
}

