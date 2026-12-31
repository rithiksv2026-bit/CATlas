import type {VerifiedTimetable} from '../../src/connectors/types.js';
import {readMoodle, readVtop} from './read.js';
import {sourceOf} from './messages.js';

/** Runs in a portal page inside the Android app (android/). The app wraps this file in a function that supplies `__catlas`. */
declare const __catlas: {key: string; source: 'vtop' | 'lms' | 'vitol'; calendarDue: boolean; timetable?: VerifiedTimetable};
declare const CATlasPortal: {post(key: string, json: string): void};

const post = (message: object) => CATlasPortal.post(__catlas.key, JSON.stringify(message));
async function run() {
  const {source, calendarDue, timetable} = __catlas;
  if (sourceOf(location.hostname) !== source) return;
  const html = document.documentElement.outerHTML, started = () => post({state: 'reading'});
  const result = source === 'vtop' ? await readVtop(html, calendarDue, started) : await readMoodle(source, location.hostname, html, timetable, started);
  post(result.state === 'read' ? {state: 'read', upload: result.upload} : result);
}
run().catch(() => post({state: 'failed'}));
