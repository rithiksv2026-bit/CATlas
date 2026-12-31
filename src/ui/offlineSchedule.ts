import type {AcademicCalendarEntry, AcademicCalendarGroup, AppUser, CanonicalEvent, ClassRoom, SourceHealth, SourceStatusReport} from './types.js';
import type {PersonalEvent} from '../domain/classrooms.js';
import type {VerifiedTimetable} from '../connectors/types.js';
import type {StudyPlan} from '../domain/studyPlan.js';
import type {ReviewCourse} from '../domain/courseLearning.js';

export const offlineScheduleKey = 'catalyst-offline-schedule-v1';

export interface SavedSchedule {
  user: AppUser;
  events: CanonicalEvent[];
  academicCalendar?: AcademicCalendarEntry[];
  academicCalendarGroups?: AcademicCalendarGroup[];
  academicCalendarGroupId?: string;
  academicCalendarByGroup?: Record<string, AcademicCalendarEntry[]>;
  health: Record<string, SourceHealth>;
  statusReports: Record<string, SourceStatusReport>;
  timetable?: VerifiedTimetable;
  studyPlans?: StudyPlan[];
  review?: ReviewCourse[];
  rooms?: ClassRoom[];
  personalEvents?: PersonalEvent[];
  savedAt?: number;
  expiresAt: number;
}

export function readOfflineSchedule(): SavedSchedule | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(offlineScheduleKey) || 'null') as SavedSchedule | null;
    if (saved?.user?.studentId && saved.expiresAt > Date.now() &&
        Array.isArray(saved.events) && saved.health && saved.statusReports) return saved;
    clearOfflineSchedule();
  } catch { /* Storage can be unavailable. */ }
}

export function saveOfflineSchedule({user, events, academicCalendar, academicCalendarGroups, academicCalendarGroupId, academicCalendarByGroup, health, statusReports, timetable, studyPlans, review, rooms, personalEvents, expiresAt}: SavedSchedule) {
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return;
  try {
    const existing = readOfflineSchedule();
    const sameUser = existing?.user.studentId === user.studentId;
    localStorage.setItem(offlineScheduleKey, JSON.stringify({
      user,
      events,
      academicCalendar: Array.isArray(academicCalendar) ? academicCalendar : [],
      academicCalendarGroups: Array.isArray(academicCalendarGroups) ? academicCalendarGroups : [],
      academicCalendarGroupId: typeof academicCalendarGroupId === 'string' ? academicCalendarGroupId : 'ALL',
      academicCalendarByGroup: academicCalendarByGroup && typeof academicCalendarByGroup === 'object' ? academicCalendarByGroup : {},
      health,
      statusReports,
      timetable: timetable ?? undefined,
      studyPlans: Array.isArray(studyPlans) ? studyPlans : [],
      review: Array.isArray(review) ? review : [],
      rooms: Array.isArray(rooms) ? rooms : sameUser ? existing.rooms : undefined,
      personalEvents: Array.isArray(personalEvents) ? personalEvents : sameUser ? existing.personalEvents : undefined,
      savedAt: Date.now(),
      expiresAt,
    }));
  } catch { /* The online schedule remains usable if the browser cannot save it. */ }
}

/** Replaces parts of the saved copy without a new read from the server. */
export function updateOfflineSchedule(parts: Partial<Pick<SavedSchedule, 'rooms' | 'personalEvents' | 'studyPlans'>>) {
  try {
    const existing = readOfflineSchedule();
    if (!existing) return;
    localStorage.setItem(offlineScheduleKey, JSON.stringify({
      ...existing,
      ...parts,
      savedAt: Date.now(),
    }));
  } catch { /* Storage can be unavailable. */ }
}

export function clearOfflineSchedule() {
  try { localStorage.removeItem(offlineScheduleKey); } catch { /* Storage can be unavailable. */ }
}
