import type {CanonicalEvent} from '../domain/types.js';

export type Line = 'vtop' | 'lms' | 'vitol';
export const LINES: Line[] = ['vtop', 'lms', 'vitol'];
export interface Stop {event: CanonicalEvent; line: Line; at: number; day: string; clock?: string; verb: string}
export interface StopDay {day: string; stops: Stop[]}

const IST = 330 * 60_000, DAY = 86_400_000;
export const istDay = (time: number) => new Date(time + IST).toISOString().slice(0, 10);
const startOf = (day: string) => Date.parse(`${day}T00:00:00+05:30`);
const clockAt = (time: number) => new Date(time).toLocaleTimeString('en-IN', {timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true});

/** Place an event on its line. Events without a published day have no place on the map yet. */
function toStop(event: CanonicalEvent, now: number): Stop | undefined {
  if (event.origin !== 'vtop' && event.origin !== 'lms' && event.origin !== 'vitol') return undefined;
  const line = event.origin;
  const opens = event.startsOn ? Date.parse(`${event.startsOn}T${event.startsAt ?? '00:00'}:00+05:30`) : NaN;
  if (line === 'vtop') {
    if (!event.startsOn || !Number.isFinite(opens)) return undefined;
    // An exam stays on the map until it ends. Without a published end time it stays for the day.
    const ends = event.endsAt ? Date.parse(`${event.startsOn}T${event.endsAt}:00+05:30`) : startOf(event.startsOn) + DAY;
    return ends <= now ? undefined : {event, line, at: opens, day: event.startsOn, clock: event.startsAt ? clockAt(opens) : undefined, verb: 'starts'};
  }
  const due = event.dueAt ? Date.parse(event.dueAt) : NaN;
  if (line === 'vitol' && opens > now && event.startsAt) return {event, line, at: opens, day: event.startsOn!, clock: clockAt(opens), verb: 'opens'};
  if (Number.isFinite(due)) return due <= now ? undefined : {event, line, at: due, day: istDay(due), clock: clockAt(due), verb: line === 'lms' ? 'is due' : 'closes'};
  const day = event.calendarDate ?? event.startsOn;
  return !day || startOf(day) + DAY <= now ? undefined : {event, line, at: startOf(day) + DAY - 1, day, verb: line === 'lms' ? 'is due' : 'is listed'};
}

export function upcomingStops(events: CanonicalEvent[], now = Date.now()): Stop[] {
  return events.filter(event => event.status !== 'completed' && event.status !== 'cancelled')
    .flatMap(event => toStop(event, now) ?? []).sort((a, b) => a.at - b.at || a.event.title.localeCompare(b.event.title));
}
const STALE_MS = 3 * DAY, EXAM_SOON_MS = 21 * DAY;
/** Rooms and seats are published late. Old VTOP data only matters when an exam is close. */
export function examDataIsStale(stops: Stop[], checkedAt: string | undefined, now = Date.now()) {
  const exam = stops.find(stop => stop.line === 'vtop');
  return !!exam && !!checkedAt && exam.at - now < EXAM_SOON_MS && now - Date.parse(checkedAt) > STALE_MS;
}
export function byDay(stops: Stop[]): StopDay[] {
  const days = new Map<string, Stop[]>();
  for (const stop of stops) days.set(stop.day, [...days.get(stop.day) ?? [], stop]);
  return [...days].map(([day, items]) => ({day, stops: items}));
}
export function dayDistance(day: string, now = Date.now()) {
  return Math.round((startOf(day) - startOf(istDay(now))) / DAY);
}
export function dayName(day: string, now = Date.now()) {
  const distance = dayDistance(day, now);
  if (distance === 0) return 'today';
  if (distance === 1) return 'tomorrow';
  const date = new Date(startOf(day));
  return distance < 7 ? 'on ' + date.toLocaleDateString('en-IN', {weekday: 'long', timeZone: 'Asia/Kolkata'})
    : 'on ' + date.toLocaleDateString('en-IN', {day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata'});
}
