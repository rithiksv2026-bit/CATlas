import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {pagePath, readPageRoute, type RouteParams} from '../../pageRoute.js';
import {clearOfflineSchedule, offlineScheduleKey, readOfflineSchedule, updateOfflineSchedule, saveOfflineSchedule} from '../offlineSchedule.js';
import {currentExamSubscription} from '../components/ExamPushSettings.js';
import { 
  AcademicCalendarEntry,
  AcademicCalendarGroup,
  CanonicalEvent, 
  DEFAULT_CALENDAR_GROUPS,
  mergeCalendarGroups,
  EventFieldChange, 
  NotificationRecord, 
  SourceHealth, 
  SourceStatusReport,
  ScreenId, 
  ClassRoom, 
  AppUser
} from '../types.js';

import { reconnectSaved } from '../savedSignIns.js';
import { connectInstalled, listenToConnect, requestConnectSync, setConnectWorkspace } from '../connect.js';
import type { VerifiedTimetable } from '../../connectors/types.js';
import type { CourseRule, ReviewCourse } from '../../domain/courseLearning.js';
import type { StudyPlan, StudyTask } from '../../domain/studyPlan.js';
import type { ClassroomAction, ClassroomSnapshot, PersonalEvent } from '../../domain/classrooms.js';

type SyncJobView = {id:string; source:string; status:string; message?:string; automatic?:boolean; results?:import('../../connectors/syncResult.js').SourceSyncResults};
type DailySyncPreference = {available:boolean; enabled:boolean};
type VtopChallengeResult = {success:boolean;sessionId?:string;captchaImage?:string;error?:string;interactiveChallenge?:boolean};
type VtopLoginFields = {sessionId:string; username:string; password:string; captchaStr:string; syncAll?:boolean};

const VERBOSE_SYNC_MESSAGE_RE = /empty schedule|^(?:(?:VTOP|LMS|VITOL)\s+(?:updated|verified an empty schedule|updated partially|session could not be verified|requires sign-in|temporarily unavailable|access denied|is rate limited|needs semester verification|response could not be read|is not connected|sync queued|is syncing)|Verified source sync completed for\b|All sources synced\.|VTOP authentication verified(?:;|,))/i;

function isVerboseSyncMessage(message?: string): boolean {
  return typeof message === 'string' && VERBOSE_SYNC_MESSAGE_RE.test(message.trim());
}

function hasSyncedSource(results?: Record<string, { state?: string }>): boolean {
  return Object.values(results ?? {}).some(
    result => result?.state === 'synchronized' || result?.state === 'verified_empty' || result?.state === 'partial'
  );
}

type SyncResults = Record<string, { state?: string; code?: string; dependency?: string } | undefined>;
/** Names every portal that did not sync. `undefined` when nothing synced and no sign-in explains it. */
function syncFeedback(results: SyncResults | undefined, synced: boolean, vtopCaptcha: boolean, locked: boolean): {text: string; type: 'success' | 'info' | 'warning'} | undefined {
  if (vtopCaptcha && !synced) return {text: 'VTOP needs you to sign in again before it can sync.', type: 'info'};
  const failed = Object.entries(results ?? {}).filter(([, result]) => result?.state && !['synchronized', 'verified_empty', 'partial', 'not_connected'].includes(result.state));
  const signedOut = failed.filter(([source, result]) => source !== 'vtop' && !result!.dependency && (result!.state === 'sign_in_required' || result!.code === 'AUTH_EXPIRED' || result!.code === 'CAPTCHA_REQUIRED'));
  const names = (list: typeof failed) => list.map(([source]) => source.toUpperCase()).join(' and ');
  if (signedOut.length) return {type: 'warning', text: `${synced ? 'Synced, but ' : ''}${names(signedOut)} ${signedOut.length > 1 ? 'need' : 'needs'} you to sign in again.${locked ? ' Enter your PIN in Settings to use your saved sign-ins.' : ''}`};
  if (!synced) return undefined;
  return failed.length ? {text: `Synced, except ${names(failed)}. Open Sync for details.`, type: 'warning'} : {text: 'Synced.', type: 'success'};
}

function vtopRequiresCaptcha(params: {
  statusReports?: Record<string, SourceStatusReport | undefined>;
  failures?: unknown;
  results?: Record<string, { state?: string; code?: string } | undefined>;
}): boolean {
  if (params.statusReports?.vtop?.status === 'auth_required') return true;
  if (params.failures && typeof params.failures === 'object' && !Array.isArray(params.failures)) {
    const code = (params.failures as Record<string, unknown>).vtop;
    if (code === 'AUTH_EXPIRED' || code === 'CAPTCHA_REQUIRED') return true;
  }
  const vtopResult = params.results?.vtop;
  return vtopResult?.state === 'sign_in_required' || vtopResult?.code === 'AUTH_EXPIRED' || vtopResult?.code === 'CAPTCHA_REQUIRED';
}

export type ThemeChoice = 'system' | 'light' | 'dark';

interface AppContextType {
  activeScreen: ScreenId;
  navigateTo: (screen: ScreenId, params?: RouteParams) => void;
  selectedEventId: string | null;
  selectedRoomId: string | null;
  selectedCourseCode: string | null;
  
  // User Authentication State
  currentUser: AppUser | null;
  isAuthenticated: boolean;
  isOffline: boolean;
  offlineSavedAt: number | null;
  logout: () => Promise<void>;

  // Real VTOP Auth Flow
  fetchVtopCaptcha: () => Promise<{ success: boolean; sessionId?: string; captchaImage?: string; error?: string; interactiveChallenge?: boolean }>;
  loginVtop: (params: VtopLoginFields) => Promise<{ success: boolean; syncSuccess?: boolean; message?: string; error?: string; eventCount?: number }>;
  
  // Real API state
  /** Exams, assignments and quizzes. Course material has no date, so it is kept apart. */
  events: CanonicalEvent[];
  materials?: CanonicalEvent[];
  academicCalendar: AcademicCalendarEntry[];
  academicCalendarGroups: AcademicCalendarGroup[];
  academicCalendarGroupId: string;
  academicCalendarByGroup: Record<string, AcademicCalendarEntry[]>;
  loadingAcademicGroup: string | null;
  selectAcademicCalendarGroup: (groupId: string, quiet?: boolean) => Promise<boolean>;
  health: Record<string, SourceHealth>;
  sourceReports: Record<string, SourceStatusReport>;
  changes: EventFieldChange[];
  notifications: NotificationRecord[];
  isLoading: boolean;
  feedbackMessage: { text: string; type: 'success' | 'warning' | 'error' | 'info' } | null;
  
  // Actions
  refreshData: () => Promise<void>;
  syncSource: (source?: 'vtop' | 'lms' | 'vitol' | 'all', semesterId?: string) => Promise<void>;
  syncJob: SyncJobView | null;
  syncInProgress: boolean;
  captchaPromptCount: number;
  dailySync: DailySyncPreference;
  setDailySync: (enabled:boolean)=>Promise<void>;
  markNotificationRead: (id: string) => void;
  /** Resolves to true once the server has forgotten the connection. */
  disconnectSource: (source:'vtop'|'lms'|'vitol')=>Promise<boolean>;
  markAllNotificationsRead: () => Promise<void>;
  plannerAlertsEnabled: boolean;
  setPlannerAlerts: (enabled:boolean) => Promise<void>;
  clearFeedback: () => void;
  
  // Course matching and study lists
  timetable?: VerifiedTimetable;
  review: ReviewCourse[];
  courseRules: CourseRule[];
  studyPlans: StudyPlan[];
  /** Remember whether a waiting portal course belongs to the student. Resolves to true once it is saved. */
  decideCourse: (course: string, decision: 'trust' | 'ignore', classIds?: string[]) => Promise<boolean>;
  undoCourseRule: (id: string) => Promise<boolean>;
  /** Applies one change to an exam's list. `start` is the list to use when nothing is saved yet. */
  changeStudyPlan: (examId: string, start: StudyTask[], change: (tasks: StudyTask[]) => StudyTask[]) => void;

  // Theme & Preferences
  theme: 'dark' | 'light';
  themeChoice: ThemeChoice;
  setThemeChoice: (choice: ThemeChoice) => void;
  toggleTheme: () => void;
  
  // Collaborative Rooms State
  rooms: ClassRoom[];
  personalEvents: PersonalEvent[];
  classroomsLoading: boolean;
  classroomAction: (action: ClassroomAction) => Promise<{ roomId?: string } | null>;
}

const initialRooms: ClassRoom[] = [];

const AppContext = createContext<AppContextType | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const authEpoch = useRef(0);
  // Restarts the background effects, which capture authEpoch, when the same account signs in again.
  const [signInCount, setSignInCount] = useState(0);
  const pendingLoginPreparation=useRef<Promise<VtopChallengeResult>|null>(null);
  const workspaceRead = useRef(0);
  const loginPending = useRef(false);
  const finishedJob = useRef<string>(undefined);
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isOffline, setIsOffline] = useState(() => !navigator.onLine);
  const [offlineSavedAt, setOfflineSavedAt] = useState<number | null>(null);
  const [workspaceExpiry, setWorkspaceExpiry] = useState<number>();
  const retryTimer = useRef<number | undefined>(undefined);
  const retryAttempt = useRef(0);

  const [activeScreen, setActiveScreen] = useState<ScreenId>(() => readPageRoute(window.location.pathname).screen);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [selectedCourseCode, setSelectedCourseCode] = useState<string | null>(null);
  
  const [events, setEvents] = useState<CanonicalEvent[]>([]);
  const datedEvents = useMemo(() => events.filter(event => event.kind !== 'material'), [events]);
  const materials = useMemo(() => events.filter(event => event.kind === 'material'), [events]);
  const [academicCalendar, setAcademicCalendar] = useState<AcademicCalendarEntry[]>([]);
  const [academicCalendarGroups, setAcademicCalendarGroups] = useState<AcademicCalendarGroup[]>(DEFAULT_CALENDAR_GROUPS);
  const [academicCalendarGroupId, setAcademicCalendarGroupId] = useState('ALL');
  // A group chosen on this page outranks the last one that the server loaded.
  const calendarGroupChosen = useRef(false);
  const applySavedCalendarGroup = (groupId: unknown) => {
    if (!calendarGroupChosen.current) setAcademicCalendarGroupId(typeof groupId === 'string' && groupId ? groupId : 'ALL');
  };
  const [academicCalendarByGroup, setAcademicCalendarByGroup] = useState<Record<string, AcademicCalendarEntry[]>>({});
  const [loadingAcademicGroup, setLoadingAcademicGroup] = useState<string | null>(null);
  const [health, setHealth] = useState<Record<string, SourceHealth>>({});
  const [sourceReports, setSourceReports] = useState<Record<string, SourceStatusReport>>({});
  const [changes, setChanges] = useState<EventFieldChange[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [plannerAlertsEnabled, setPlannerAlertsEnabled] = useState(false);
  
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const syncLock = useRef(false);
  const [syncInProgress,setSyncInProgress]=useState(false);
  const [syncJob, setSyncJobState] = useState<SyncJobView | null>(null);
  const syncJobRef = useRef<SyncJobView | null>(null);
  const setSyncJob = useCallback((next: SyncJobView | null) => {
    syncJobRef.current = next;
    setSyncJobState(next);
  }, []);
  const [captchaPromptCount, setCaptchaPromptCount] = useState(0);
  const [dailySync, setDailySyncPreference] = useState<DailySyncPreference>({available:false,enabled:false});
  const [feedbackMessage, setFeedbackMessage] = useState<{ text: string; type: 'success' | 'warning' | 'error' | 'info' } | null>(null);
  
  const [timetable, setTimetable] = useState<VerifiedTimetable>();
  const [review, setReview] = useState<ReviewCourse[]>([]);
  const [courseRules, setCourseRules] = useState<CourseRule[]>([]);
  const [studyPlans, setStudyPlans] = useState<StudyPlan[]>([]);
  const studyPlansRef = useRef<StudyPlan[]>([]);
  const putStudyPlans = useCallback((plans: StudyPlan[]) => { studyPlansRef.current = plans; setStudyPlans(plans); }, []);
  // One queue per exam: each save must carry the revision that the one before it returned.
  /** Study list changes that the server has not confirmed, with the list it last confirmed. */
  const planEdits = useRef(new Map<string, {saved?: StudyPlan; waiting: Array<(tasks: StudyTask[]) => StudyTask[]>}>());
  const workspaceOwner = useRef<string | undefined>(undefined);
  const extensionLinked = useRef<boolean | undefined>(undefined);
  /** The last sync could not use the saved sign-ins, because they wait for the PIN. */
  const signInsLocked = useRef(false);

  const [themeChoice, setThemeChoiceState] = useState<ThemeChoice>(() => {
    const asked = new URLSearchParams(window.location.search).get('theme');
    if (asked === 'light' || asked === 'dark') return asked;
    try { const saved = localStorage.getItem('catlas-theme'); if (saved === 'light' || saved === 'dark') return saved; } catch {}
    return 'system';
  });
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: dark)');
    const follow = () => setSystemDark(query.matches);
    query?.addEventListener?.('change', follow);
    return () => query?.removeEventListener?.('change', follow);
  }, []);
  const theme = themeChoice === 'system' ? systemDark ? 'dark' : 'light' : themeChoice;
  const setThemeChoice = useCallback((choice: ThemeChoice) => {
    setThemeChoiceState(choice);
    try { if (choice === 'system') localStorage.removeItem('catlas-theme'); else localStorage.setItem('catlas-theme', choice); } catch {}
  }, []);
  const [rooms, setRooms] = useState<ClassRoom[]>(initialRooms);
  const [personalEvents, setPersonalEvents] = useState<PersonalEvent[]>([]);
  const [classroomsLoading, setClassroomsLoading] = useState(true);
  const classroomRead = useRef(0);
  const classroomPending = useRef(false);
  const invite = useRef(new URLSearchParams(window.location.search).get('join'));

  // Sync theme class to document
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.add('light');
      root.classList.remove('dark');
    }
  }, [theme]);

  // Resolve directly opened pages and browser back/forward navigation.
  useEffect(() => {
    const readRoute = () => {
      const route = readPageRoute(window.location.pathname);
      setSelectedEventId(route.eventId ?? null);
      setSelectedRoomId(route.roomId ?? null);
      setSelectedCourseCode(route.courseCode ?? null);
      setActiveScreen(route.screen);
    };
    readRoute();
    window.addEventListener('popstate', readRoute);
    return () => window.removeEventListener('popstate', readRoute);
  }, []);

  const navigateTo = useCallback((screen: ScreenId, params?: RouteParams) => {
    setSelectedCourseCode(params?.courseCode ?? null);
    setSelectedEventId(params?.eventId ?? null);
    setSelectedRoomId(params?.roomId ?? null);
    setActiveScreen(screen);
    if (typeof window.scrollTo === 'function') window.scrollTo({ top: 0, behavior: 'instant' });

    // Update browser history URL
    const path = pagePath(screen, params);
    if (window.location.pathname !== path) window.history.pushState(null, '', path);
  }, []);

  const forgetWorkspace = useCallback(() => {
    authEpoch.current++;
    window.clearTimeout(retryTimer.current);
    retryAttempt.current = 0;
    clearOfflineSchedule();
    setWorkspaceExpiry(undefined);
    setOfflineSavedAt(null);
    setCurrentUser(null); setIsAuthenticated(false);
    setEvents([]); setAcademicCalendar([]); setAcademicCalendarGroups(DEFAULT_CALENDAR_GROUPS); calendarGroupChosen.current = false; setAcademicCalendarGroupId('ALL'); setAcademicCalendarByGroup({}); setLoadingAcademicGroup(null); setChanges([]); setNotifications([]); setHealth({}); setSourceReports({});
    setTimetable(undefined); setReview([]); setCourseRules([]); putStudyPlans([]); planEdits.current.clear();
    setRooms([]); setPersonalEvents([]);
    setIsLoading(false);
    syncLock.current=false; setSyncInProgress(false);
    setSyncJob(null);
    setPlannerAlertsEnabled(false);
    setDailySyncPreference({available:false,enabled:false});
  }, []);

  const refreshData = useCallback(async () => {
    // The server replaces the session during sign-in. A read with the old cookie would sign the user out.
    if (loginPending.current) return;
    const epoch = authEpoch.current;
    const request = ++workspaceRead.current;
    const isCurrent = () => epoch === authEpoch.current && request === workspaceRead.current;
    try {
      setIsLoading(true);
      if (!navigator.onLine) throw new Error('Offline');
      const response = await fetch('/api/v1/workspace',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(20000)});
      if (!isCurrent()) return;
      if (response.status === 401) {
        const body=await response.json().catch(()=>null);
        if (!isCurrent()) return;
        // Only the application's explicit auth rejection may end its session.
        if (body?.error !== 'AUTH_REQUIRED') throw new Error('Unexpected authentication response');
        setIsOffline(false);
        forgetWorkspace();
        return;
      }
      if (!response.ok) throw new Error('Workspace unavailable');
      const data = await response.json().catch(() => null);
      if (!isCurrent()) return;
      if (!data || !data.user || !Array.isArray(data.events) || !Array.isArray(data.changes) ||
          !Array.isArray(data.notifications) || !data.health || !data.statusReports || !data.dailySync) {
        throw new Error('Workspace response incomplete');
      }
      window.clearTimeout(retryTimer.current);
      retryAttempt.current = 0;
      const sameWorkspace = workspaceOwner.current === data.user.studentId;
      setConnectWorkspace(typeof data.workspaceTag === 'string' ? data.workspaceTag : undefined);
      if (!sameWorkspace) {
        // A code can open another workspace in this page. These are loaded apart from this response.
        if (workspaceOwner.current) { setRooms([]); setPersonalEvents([]); planEdits.current.clear(); }
        workspaceOwner.current = data.user.studentId;
      }
      setCurrentUser(data.user);
      setIsAuthenticated(true);
      setIsOffline(false);
      setOfflineSavedAt(null);
      setWorkspaceExpiry(Number.isFinite(data.expiresAt) ? data.expiresAt : undefined);
      saveOfflineSchedule(data);
      setEvents(data.events);
      setTimetable(data.timetable ?? undefined);
      setReview(Array.isArray(data.review) ? data.review : []);
      setCourseRules(Array.isArray(data.courseRules) ? data.courseRules : []);
      // A list that this page is saving, or saved while this answer was on its way, is newer.
      const plans = Array.isArray(data.studyPlans) ? data.studyPlans as StudyPlan[] : [];
      const newer = sameWorkspace ? studyPlansRef.current.filter(plan => planEdits.current.has(plan.examId) || plan.rev > (plans.find(item => item.examId === plan.examId)?.rev ?? 0)) : [];
      putStudyPlans([...plans.filter(plan => !newer.some(item => item.examId === plan.examId)), ...newer]);
      setAcademicCalendar(Array.isArray(data.academicCalendar) ? data.academicCalendar : []);
      setAcademicCalendarGroups(mergeCalendarGroups(Array.isArray(data.academicCalendarGroups) ? data.academicCalendarGroups : undefined));
      applySavedCalendarGroup(data.academicCalendarGroupId);
      setAcademicCalendarByGroup(data.academicCalendarByGroup && typeof data.academicCalendarByGroup === 'object' ? data.academicCalendarByGroup : {});
      setChanges(data.changes);
      setNotifications(data.notifications);
      setPlannerAlertsEnabled(data.plannerAlertsEnabled === true);
      setHealth(data.health);
      setSourceReports(data.statusReports);
      if (data.syncJob && data.syncJob.id !== finishedJob.current) setSyncJob(data.syncJob);
      setDailySyncPreference(data.dailySync);
    } catch {
      if (!isCurrent()) return;
      setIsOffline(true);
      if (navigator.onLine) {
        setFeedbackMessage({text:'CATlas is temporarily unavailable. Your last verified data is kept.',type:'warning'});
        const delays = [3000, 10000, 25000];
        const delay = delays[retryAttempt.current];
        if (delay !== undefined) {
          retryAttempt.current += 1;
          window.clearTimeout(retryTimer.current);
          retryTimer.current = window.setTimeout(() => {
            if (navigator.onLine && epoch === authEpoch.current) void refreshData();
          }, delay);
        }
      }
      const saved = readOfflineSchedule();
      if (!saved) return;
      setWorkspaceExpiry(saved.expiresAt);
      setOfflineSavedAt(saved.savedAt ?? null);
      setCurrentUser(saved.user);
      setIsAuthenticated(true);
      setEvents(saved.events);
      setTimetable(saved.timetable);
      setReview(saved.review ?? []);
      putStudyPlans(saved.studyPlans ?? []);
      setAcademicCalendar(Array.isArray(saved.academicCalendar) ? saved.academicCalendar : []);
      setAcademicCalendarGroups(mergeCalendarGroups(Array.isArray(saved.academicCalendarGroups) ? saved.academicCalendarGroups : undefined));
      applySavedCalendarGroup(saved.academicCalendarGroupId);
      setAcademicCalendarByGroup(saved.academicCalendarByGroup && typeof saved.academicCalendarByGroup === 'object' ? saved.academicCalendarByGroup : {});
      if (Array.isArray(saved.rooms)) setRooms(saved.rooms);
      if (Array.isArray(saved.personalEvents)) setPersonalEvents(saved.personalEvents);
      setHealth(saved.health);
      setSourceReports(saved.statusReports);
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  }, [forgetWorkspace]);

  // Show new results as soon as the extension has saved them.
  useEffect(() => {
    const seen = new Map<string, number>();
    let timer: number | undefined;
    const stop = listenToConnect(({status}) => {
      if (!status) return;
      extensionLinked.current = status.linked;
      const first = seen.size === 0;
      let changed = false;
      for (const [source, portal] of Object.entries(status.portals)) {
        const syncedAt = portal?.syncedAt ?? 0;
        if (syncedAt > (seen.get(source) ?? 0)) { seen.set(source, syncedAt); changed = true; }
      }
      if (!changed || first) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refreshData(), 400);
    });
    return () => { stop(); window.clearTimeout(timer); };
  }, [refreshData]);

  // Expiry is enforced by the server. A local clock/timer must not log users out.
  useEffect(() => {
    if (workspaceExpiry === undefined) return;
    const checkExpiry = () => { if (Date.now() >= workspaceExpiry) { if (navigator.onLine) void refreshData(); else forgetWorkspace(); } };
    const timer=window.setTimeout(checkExpiry,Math.min(Math.max(workspaceExpiry-Date.now(),0),2_147_483_647));
    window.addEventListener('focus',checkExpiry);
    return () => {window.clearTimeout(timer);window.removeEventListener('focus',checkExpiry);};
  }, [workspaceExpiry,refreshData,forgetWorkspace]);

  const watchedJob = syncJob?.id;
  useEffect(() => {
    if (!watchedJob || !isAuthenticated || isOffline) return;
    const controller = new AbortController();
    const epoch = authEpoch.current;
    const startedAt = Date.now();
    let timer: number | undefined;
    let checking = false;
    const retry = (delay:number) => {
      timer = window.setTimeout(() => void check(), delay + Math.random() * 600);
    };
    const check = async () => {
      if (checking || document.hidden || controller.signal.aborted || epoch !== authEpoch.current) return;
      checking = true;
      try {
        const response = await fetch('/api/v1/sync/' + encodeURIComponent(watchedJob),{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]),cache:'no-store'});
        if (controller.signal.aborted || epoch !== authEpoch.current) return;
        if (response.status === 401 || response.status === 404) {
          finishedJob.current = watchedJob;
          setSyncJob(null);
          if (response.status === 401) void refreshData();
          else setFeedbackMessage({text:'Could not confirm sync completion. Try syncing again.',type:'warning'});
          return;
        }
        if (!response.ok) {retry(8000);return;}
        const body = await response.json().catch(() => null) as {job?:SyncJobView} | null;
        if (controller.signal.aborted || epoch !== authEpoch.current) return;
        if (!body?.job) {retry(8000);return;}
        const {job} = body;
        if (job.status === 'queued' || job.status === 'running') {
          setSyncJob(job);
          const recentlyStarted = Date.now() - startedAt < 12000;
          retry(recentlyStarted ? (job.status === 'running' ? 1300 : 2200) : 4500);
          return;
        }
        finishedJob.current = watchedJob;
        setSyncJob(null);
        if(job.automatic){void refreshData();return;}
        const results = Object.values(job.results ?? {});
        const allOk = job.status === 'succeeded' && !results.some(result => result.state !== 'synchronized' && result.state !== 'verified_empty');
        const anySynced = hasSyncedSource(job.results);
        const vtopCaptcha = vtopRequiresCaptcha({ results: job.results });
        const feedback = syncFeedback(job.results, allOk || anySynced, vtopCaptcha, signInsLocked.current);
        if (vtopCaptcha) setCaptchaPromptCount(count => count + 1);
        if (feedback) setFeedbackMessage(feedback);
        else {
          const msg = typeof job.message === 'string' ? job.message.trim() : '';
          setFeedbackMessage({
            text: msg && !isVerboseSyncMessage(msg) ? msg : 'Sync finished — open Sync to check details.',
            type: 'warning',
          });
        }
        void refreshData();
      } catch {
        if (!controller.signal.aborted) retry(8000);
      } finally {
        checking = false;
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden || checking) return;
      window.clearTimeout(timer);
      void check();
    };
    void check();
    document.addEventListener('visibilitychange',onVisibilityChange);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange',onVisibilityChange);
    };
  }, [watchedJob,isAuthenticated,isOffline,refreshData]);

  const setDailySync = async (enabled:boolean) => {
    const epoch = authEpoch.current;
    try {
      const response = await fetch('/api/sources/daily-sync',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled}),
      });
      if (!response.ok) throw new Error('Preference unavailable.');
      const preference = await response.json().catch(() => null);
      if (!preference || typeof preference.enabled !== 'boolean') throw new Error('Preference unavailable.');
      if (epoch === authEpoch.current) setDailySyncPreference(preference);
    } catch {
      if (epoch === authEpoch.current) setFeedbackMessage({text:'Could not update daily sync. Try again.',type:'error'});
    }
  };

  const syncSource = async (source: 'vtop' | 'lms' | 'vitol' | 'all' = 'all', semesterId?: string) => {
    if (!navigator.onLine || syncLock.current || syncJobRef.current) return;
    // Portals that were read by the extension are refreshed by it, in this browser.
    const wanted = source === 'all' ? Object.values(sourceReports) : [sourceReports[source]];
    if (!semesterId && connectInstalled() && (extensionLinked.current ?? wanted.some(report => report?.connectionMethod === 'companion'))) {
      requestConnectSync();
      setFeedbackMessage({ text: 'CATlas Connect is reading your portals. If a VTOP tab opens, type the CAPTCHA there.', type: 'info' });
      return;
    }
    syncLock.current=true; setSyncInProgress(true);
    const epoch=authEpoch.current;
    try {
      setIsLoading(true);
      const other = (['lms', 'vitol'] as const).filter(id => (source === 'all' || source === id) && sourceReports[id]?.status === 'auth_required');
      signInsLocked.current = !!other.length && !!currentUser && await reconnectSaved(other, currentUser);
      if (epoch !== authEpoch.current) return;
      const res = await fetch('/api/v1/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, semesterId }),
        signal:AbortSignal.timeout(25000),
      });
      const data = await res.json().catch(() => null);
      if(epoch!==authEpoch.current)return;
      if (data?.statusReports) setSourceReports(data.statusReports);
      if (data?.health) setHealth(data.health);
      if (res.status === 401) { await refreshData(); return; }
      if (!data) throw new Error('Sync unavailable');
      if ((res.status === 202 || res.status === 409) && data.job) {
        setSyncJob(data.job);
        setFeedbackMessage(res.status===409?{text:data.message||'Another academic sync is already running.',type:'warning'}:null);
        return;
      }
      const anySynced = Boolean(
        data.partial ||
        Object.keys(data.outcomes ?? {}).length > 0 ||
        hasSyncedSource(data.results)
      );
      const vtopCaptcha = vtopRequiresCaptcha({ statusReports: data.statusReports, failures: data.failures, results: data.results });
      const feedback = syncFeedback(data.results, data.success || anySynced, vtopCaptcha, signInsLocked.current);
      if (vtopCaptcha) setCaptchaPromptCount(count => count + 1);
      if (feedback) {
        setFeedbackMessage(feedback);
        if (data.statusReports) setSourceReports(data.statusReports);
        if (data.health) setHealth(data.health);
        await refreshData();
      } else {
        const msg = typeof data.message === 'string' ? data.message.trim() : '';
        const err = typeof data.error === 'string' ? data.error.trim() : '';
        setFeedbackMessage({
          text: msg && !isVerboseSyncMessage(msg)
            ? msg
            : err && !isVerboseSyncMessage(err)
              ? err
              : 'Sync finished — open Sync to check details.',
          type: 'warning',
        });
        await refreshData();
      }
    } catch (err) {
      if (epoch!==authEpoch.current) return;
      setFeedbackMessage({
        text: `Could not sync right now. Your saved data is unchanged.`,
        type: 'error',
      });
    } finally {
      if (epoch===authEpoch.current) {syncLock.current=false;setSyncInProgress(false);setIsLoading(false);}
    }
  };

  const selectAcademicCalendarGroup = useCallback(async (groupId: string, quiet = false): Promise<boolean> => {
    const clean = groupId.trim();
    if (!clean) return false;
    if (isOffline || loadingAcademicGroup) return false;
    if (clean === '__ALL_LOADED__') { calendarGroupChosen.current = true; setAcademicCalendarGroupId(clean); return true; }
    const choose = (group = clean) => {
      if (clean === '__ALL_GROUPS__') return;
      calendarGroupChosen.current = true;
      setAcademicCalendarGroupId(group);
    };
    const cached = academicCalendarByGroup[clean];
    if (Array.isArray(cached) && cached.length > 0) {
      choose();
      setAcademicCalendar(cached);
      return true;
    }
    const epoch = authEpoch.current;
    setLoadingAcademicGroup(clean);
    try {
      const res = await fetch('/api/v1/academic-calendar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ classGroupId: clean }),
        signal: AbortSignal.timeout(45_000),
      });
      const data = await res.json().catch(() => null);
      if (epoch !== authEpoch.current) return false;
      if (!res.ok || !data?.success) {
        if (data?.error === 'VTOP_AUTH_EXPIRED') {
          void refreshData();
        }
        if (!quiet) setFeedbackMessage({ text: data?.message || 'Could not load that VTOP academic calendar option.', type: 'warning' });
        return false;
      }
      if (Array.isArray(data.groups) && data.groups.length > 0) setAcademicCalendarGroups(mergeCalendarGroups(data.groups));
      if (data.byGroup && typeof data.byGroup === 'object') {
        setAcademicCalendarByGroup(current => ({ ...current, ...data.byGroup }));
      }
      if (Array.isArray(data.entries)) setAcademicCalendar(data.entries);
      // The server falls back to another group for summer terms or while VTOP is busy.
      const loaded = typeof data.classGroupId === 'string' && data.classGroupId ? data.classGroupId : clean;
      choose(loaded);
      if (loaded !== clean && clean !== '__ALL_GROUPS__') {
        setFeedbackMessage({ text: 'VTOP did not return that calendar option. Showing the one that is available.', type: 'info' });
      }
      return true;
    } catch {
      if (epoch !== authEpoch.current) return false;
      if (!quiet) setFeedbackMessage({ text: 'Could not reach VTOP to load that academic calendar.', type: 'warning' });
      return false;
    } finally {
      if (epoch === authEpoch.current) setLoadingAcademicGroup(null);
    }
  }, [academicCalendarByGroup, isOffline, loadingAcademicGroup, refreshData]);

  const disconnectSource=async(source:'vtop'|'lms'|'vitol')=>{
    const epoch=authEpoch.current;
    try{
      const res=await fetch('/api/sources/disconnect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source})});
      if(epoch!==authEpoch.current)return false;
      if(res.ok){await refreshData();return true;}
      const data=await res.json().catch(()=>null);
      if(epoch!==authEpoch.current)return false;
      setFeedbackMessage({text:data?.message||'Could not disconnect this source. Try again.',type:'warning'});
    }catch{
      if(epoch!==authEpoch.current)return false;
      setFeedbackMessage({text:'Could not disconnect this source. Try again.',type:'warning'});
    }
    return false;
  };

  useEffect(() => {
    let lastRefreshAt = Date.now();
    const onConnectionChange = () => {
      retryAttempt.current = 0;
      lastRefreshAt = Date.now();
      void refreshData();
    };
    const onVisibilityChange = () => {
      if (!document.hidden && navigator.onLine && Date.now() - lastRefreshAt >= 5 * 60 * 1000) {
        lastRefreshAt = Date.now();
        void refreshData();
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && navigator.onLine) {
        lastRefreshAt = Date.now();
        void refreshData();
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === offlineScheduleKey && event.newValue === null) {
        if (navigator.onLine) void refreshData();
        else forgetWorkspace();
      }
    };
    void refreshData();
    window.addEventListener('online',onConnectionChange);
    window.addEventListener('offline',onConnectionChange);
    window.addEventListener('pageshow',onPageShow);
    window.addEventListener('storage',onStorage);
    document.addEventListener('visibilitychange',onVisibilityChange);
    return () => {
      window.clearTimeout(retryTimer.current);
      window.removeEventListener('online',onConnectionChange);
      window.removeEventListener('offline',onConnectionChange);
      window.removeEventListener('pageshow',onPageShow);
      window.removeEventListener('storage',onStorage);
      document.removeEventListener('visibilitychange',onVisibilityChange);
    };
  }, [forgetWorkspace,refreshData]);

  // Opt-in foreground checks. The server enforces a per-owner 30-minute cooldown
  // and queues only authorized portal sessions, even with multiple browser tabs.
  useEffect(()=>{
    if(!isAuthenticated||isOffline||!dailySync.available||!dailySync.enabled)return;
    const epoch=authEpoch.current;
    let lastCheck=0,busy=false,stopped=false;
    const check=async()=>{
      if(stopped||document.hidden||!navigator.onLine||busy||syncLock.current||syncJobRef.current||Date.now()-lastCheck<30*60000)return;
      lastCheck=Date.now();busy=true;
      try{
        const response=await fetch('/api/sources/refresh-if-stale',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(15000)});
        if(response.status===202){const data=await response.json();if(!stopped&&epoch===authEpoch.current&&data.job?.automatic)setSyncJob(data.job);}
      }catch{/* Saved data and manual sync remain available. */}finally{busy=false;}
    };
    void check();
    const timer=window.setInterval(()=>void check(),60000);
    const resume=()=>{void check();};
    window.addEventListener('online',resume);document.addEventListener('visibilitychange',resume);
    return()=>{stopped=true;window.clearInterval(timer);window.removeEventListener('online',resume);document.removeEventListener('visibilitychange',resume);};
  },[isAuthenticated,isOffline,dailySync.available,dailySync.enabled,currentUser?.studentId,signInCount]);

  const vtopConfigured = sourceReports.vtop?.isConfigured === true;
  const vtopStatus = sourceReports.vtop?.status;
  useEffect(() => {
    if (!isAuthenticated || isOffline || !vtopConfigured || vtopStatus === 'auth_required') return;
    const epoch = authEpoch.current;
    const intervalMs = 5 * 60 * 1000;
    const resumeMinGapMs = 4 * 60 * 1000;
    let lastKeepaliveAt = Date.now();
    const ping = async () => {
      if (document.hidden || epoch !== authEpoch.current) return;
      lastKeepaliveAt = Date.now();
      try {
        const res = await fetch('/api/v1/vtop-keepalive', { method: 'POST', credentials: 'same-origin' });
        if (epoch !== authEpoch.current) return;
        const data = await res.json().catch(() => null);
        if (data?.status === 'auth_required') {
          void refreshData();
        }
      } catch {
        // Ignore transient network errors silently.
      }
    };
    const onVisibilityChange = () => {
      if (!document.hidden && Date.now() - lastKeepaliveAt >= resumeMinGapMs) {
        void ping();
      }
    };
    const timer = window.setInterval(() => void ping(), intervalMs);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [isAuthenticated, isOffline, vtopConfigured, vtopStatus, refreshData, signInCount]);

  useEffect(() => {
    if (!isAuthenticated || activeScreen !== 'updates' || !plannerAlertsEnabled) return;
    const refreshOpenInbox = () => { if (!document.hidden) void refreshData(); };
    refreshOpenInbox();
    const timer = window.setInterval(refreshOpenInbox, 60000);
    document.addEventListener('visibilitychange', refreshOpenInbox);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshOpenInbox);
    };
  }, [activeScreen,isAuthenticated,plannerAlertsEnabled,refreshData]);

  const changeCourses = async (request: () => Promise<Response>) => {
    const epoch = authEpoch.current;
    const problem = 'Could not save that choice. Try again.';
    try {
      const response = await request();
      const data = await response.json().catch(() => null);
      if (epoch !== authEpoch.current) return false;
      if (!response.ok) setFeedbackMessage({text: typeof data?.message === 'string' ? data.message : problem, type: 'warning'});
      // Also after a refusal: the list on screen was out of date.
      await refreshData();
      return response.ok;
    } catch {
      if (epoch === authEpoch.current) setFeedbackMessage({text: problem, type: 'error'});
      return false;
    }
  };
  const decideCourse = (course: string, decision: 'trust' | 'ignore', classIds?: string[]) => changeCourses(() =>
    fetch('/api/v1/course-rules', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({course, decision, classIds})}));
  const undoCourseRule = (id: string) => changeCourses(() => fetch('/api/v1/course-rules/' + encodeURIComponent(id), {method: 'DELETE'}));

  const changeStudyPlan = (examId: string, start: StudyTask[], change: (tasks: StudyTask[]) => StudyTask[]) => {
    const edits = planEdits.current, others = () => studyPlansRef.current.filter(plan => plan.examId !== examId);
    const stored = studyPlansRef.current.find(plan => plan.examId === examId);
    const latest = () => studyPlansRef.current.find(plan => plan.examId === examId) ?? {examId, rev: 0, tasks: start};
    const show = (plan: StudyPlan) => putStudyPlans([...others(), plan]);
    const running = edits.get(examId), edit = running ?? {saved: stored, waiting: []};
    edits.set(examId, edit);
    edit.waiting.push(change);
    show({...latest(), tasks: change(latest().tasks)});
    if (running) return; // The save in progress sends this change next.
    // Another student may have signed in since the request was sent.
    const replaced = () => edits.get(examId) !== edit;
    void (async () => {
      try {
        let conflicts = 0;
        while (edit.waiting.length) {
          const {rev, tasks} = latest(), sent = edit.waiting.length;
          const response = await fetch('/api/v1/study-plans/' + encodeURIComponent(examId), {
            method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({rev, tasks}), signal: AbortSignal.timeout(15000),
          });
          const data = await response.json().catch(() => null);
          if (replaced()) return;
          if (response.status === 409 && data?.plan && conflicts++ < 3) {
            // Another device saved first. Put every unsaved change on top of its list.
            edit.saved = data.plan;
            show({...data.plan, tasks: edit.waiting.reduce((list, next) => next(list), data.plan.tasks as StudyTask[])});
            continue;
          }
          if (!response.ok || !data?.plan) throw new Error(data?.message);
          conflicts = 0;
          edit.waiting.splice(0, sent);
          edit.saved = data.plan;
          show({...latest(), rev: data.plan.rev});
        }
        updateOfflineSchedule({studyPlans: studyPlansRef.current});
      } catch {
        if (replaced()) return;
        // Show what is really saved, so an unsaved tick is not mistaken for a saved one.
        putStudyPlans(edit.saved ? [...others(), edit.saved] : others());
        setFeedbackMessage({text: 'Your study list was not saved. Check your connection and change it again.', type: 'error'});
      } finally { if (!replaced()) edits.delete(examId); }
    })();
  };

  const logout = async () => {
    try {
      setIsLoading(true);
      const subscription=await currentExamSubscription().catch(()=>undefined);
      const response = await fetch('/api/v1/logout', subscription
        ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pushEndpoint:subscription.endpoint})}
        : {method:'POST'});
      if (!response.ok) throw new Error('Server did not confirm logout');
      if (subscription) await subscription.unsubscribe().catch(()=>false);
      forgetWorkspace();
      setFeedbackMessage({ text: 'Signed out. Sign in to VTOP again to reconnect.', type: 'info' });
      navigateTo('landing');
    } catch (err: any) {
      setFeedbackMessage({ text: `Logout error: ${err?.message || err}`, type: 'warning' });
    } finally {
      setIsLoading(false);
    }
  };

  const requestVtopChallenge = async ():Promise<VtopChallengeResult> => {
    const failure = 'Could not load the VTOP CAPTCHA. Try again.';
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const res = await fetch('/api/v1/login/challenge', {
          cache: 'no-store', headers: {Accept: 'application/json'}, signal:AbortSignal.timeout(30_000),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success === true && typeof data.sessionId === 'string' &&
            typeof data.captchaImage === 'string' && data.captchaImage.startsWith('data:image/')) {
          return {success: true, sessionId: data.sessionId, captchaImage: data.captchaImage};
        }
        const blocked = res.status === 401 || res.status === 403 || res.status === 429 ||
          res.headers?.get('cf-mitigated') === 'challenge';
        if (!blocked && attempt === 0 && ((!data && (res.ok || res.status >= 500)) ||
          data?.error === 'UPSTREAM_RESPONSE_UNEXPECTED')) continue;
        return {
          success: false,
          interactiveChallenge: data?.error === 'VTOP_INTERACTIVE_CHALLENGE',
          error: res.headers?.get('cf-mitigated') === 'challenge' ? 'CATlas could not reach the sign-in service. Try again later.' : typeof data?.message === 'string' ? data.message : failure,
        };
      }
    } catch {
      return {success: false, error: failure};
    }
    return {success: false, error: failure};
  };

  // React StrictMode and overlapping modal renders must not issue concurrent
  // challenge requests, which replace the browser's login challenge cookie.
  const fetchVtopCaptcha=():Promise<VtopChallengeResult>=>{
    if(pendingLoginPreparation.current)return pendingLoginPreparation.current;
    const pending=requestVtopChallenge().finally(()=>{
      if(pendingLoginPreparation.current===pending)pendingLoginPreparation.current=null;
    });
    pendingLoginPreparation.current=pending;
    return pending;
  };

  const loginVtop = async (params: VtopLoginFields) => {
    let chainingSync = false;
    try {
      // Advance the epoch only once sign-in succeeds: a rejected attempt must not detach sync polling or keep-alive.
      const epoch = authEpoch.current;
      loginPending.current = true;
      workspaceRead.current++;
      setIsLoading(true);
      setFeedbackMessage(null);
      const res = await fetch('/api/v1/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({...params, deferSync:true}),
        signal:AbortSignal.timeout(55_000),
      });
      const data = await res.json().catch(() => null);
      loginPending.current = false;
      if (epoch !== authEpoch.current) return {success:false,error:'SESSION_CHANGED',message:'Your CATlas session changed. Start sign-in again.'};
      if (res.ok && data?.success === true && typeof data.user?.studentId === 'string') {
        const authedId = data.user.studentId;
        const saved = readOfflineSchedule();
        const verifiedCopy = saved?.user.studentId === authedId ? saved : undefined;
        if (!verifiedCopy) clearOfflineSchedule();
        const nextExpiry = Number.isFinite(data.expiresAt) ? data.expiresAt : verifiedCopy?.expiresAt;
        setWorkspaceExpiry(nextExpiry);
        const joiningClass = Boolean(invite.current);
        const postLoginReports = (data.statusReports ?? (data.report ? { vtop: data.report } : {})) as Record<string, SourceStatusReport | undefined>;
        const postLoginSyncedAny = Boolean(
          data.syncSuccess ||
          Object.values(postLoginReports).some(report => report?.status === 'live_synced') ||
          hasSyncedSource(data.results)
        );
        const loginMessage = typeof data.message === 'string' ? data.message.trim() : '';
        setFeedbackMessage(
          data.syncDeferred || data.syncJob
            ? {
                text: loginMessage && !isVerboseSyncMessage(loginMessage) ? loginMessage : 'VTOP authentication verified.',
                type: 'success',
              }
            : postLoginSyncedAny
              ? { text: 'Synced.', type: 'success' }
              : data.syncSuccess === false
                ? {
                    text: loginMessage && !isVerboseSyncMessage(loginMessage) ? loginMessage : 'Sync finished — open Sync to check details.',
                    type: 'warning',
                  }
                : {
                    text: loginMessage && !isVerboseSyncMessage(loginMessage) ? loginMessage : 'VTOP authentication verified.',
                    type: 'success',
                  }
        );
        const studentUser: AppUser = {
          id: `user_${authedId.toLowerCase()}`,
          studentId: authedId,
          name: data.user.name || data.studentName || 'VTOP Student',
          vtopConnected: data.report ? data.report.isConfigured : true,
          ...(data.user.workspace === true ? { workspace: true } : {}),
        };
        const sameAccount=currentUser?.studentId===authedId;
        if (!sameAccount) {
          setRooms([]);setPersonalEvents([]);setClassroomsLoading(true);
          setTimetable(undefined);setReview([]);setCourseRules([]);putStudyPlans([]);planEdits.current.clear();
          workspaceOwner.current=authedId;extensionLinked.current=undefined;
          calendarGroupChosen.current = false;
          applySavedCalendarGroup(verifiedCopy?.academicCalendarGroupId);
        }
        setLoadingAcademicGroup(null);
        setCurrentUser(studentUser);
        setIsAuthenticated(true);
        syncLock.current=false;setSyncInProgress(false);
        setSyncJob(data.syncJob ?? null);
        setIsOffline(false);
        if (data.events) setEvents(data.events);
        else if (verifiedCopy) {
          setEvents(verifiedCopy.events);
          setAcademicCalendar(Array.isArray(verifiedCopy.academicCalendar) ? verifiedCopy.academicCalendar : []);
          setAcademicCalendarGroups(mergeCalendarGroups(Array.isArray(verifiedCopy.academicCalendarGroups) ? verifiedCopy.academicCalendarGroups : undefined));
          applySavedCalendarGroup(verifiedCopy.academicCalendarGroupId);
          setAcademicCalendarByGroup(verifiedCopy.academicCalendarByGroup && typeof verifiedCopy.academicCalendarByGroup === 'object' ? verifiedCopy.academicCalendarByGroup : {});
        } else if (!sameAccount) {
          setEvents([]);
          setAcademicCalendar([]);
          setAcademicCalendarGroups(DEFAULT_CALENDAR_GROUPS);
          setAcademicCalendarGroupId('ALL');
          setAcademicCalendarByGroup({});
        }
        if (!sameAccount) {setChanges([]);setNotifications([]);setPlannerAlertsEnabled(false);}
        const previousReports = {...(sameAccount ? sourceReports : verifiedCopy?.statusReports)};
        delete previousReports.vtop;
        const nextReports = data.statusReports ?? (data.report ? {...previousReports,vtop:data.report} : previousReports);
        const nextHealth = data.health ? (data.health.vtop ? data.health : {...(sameAccount?health:verifiedCopy?.health),vtop:data.health}) : sameAccount ? health : verifiedCopy?.health ?? {};
        setSourceReports(nextReports);
        setHealth(nextHealth);
        if (nextExpiry) {
          saveOfflineSchedule({
            user: studentUser,
            events: data.events ?? verifiedCopy?.events ?? (sameAccount ? events : []),
            academicCalendar: Array.isArray(data.academicCalendar) ? data.academicCalendar : verifiedCopy?.academicCalendar ?? (sameAccount ? academicCalendar : []),
            academicCalendarGroups: Array.isArray(data.academicCalendarGroups) ? data.academicCalendarGroups : verifiedCopy?.academicCalendarGroups ?? (sameAccount ? academicCalendarGroups : []),
            academicCalendarGroupId: sameAccount ? academicCalendarGroupId : verifiedCopy?.academicCalendarGroupId,
            academicCalendarByGroup: data.academicCalendarByGroup && typeof data.academicCalendarByGroup === 'object' ? data.academicCalendarByGroup : verifiedCopy?.academicCalendarByGroup ?? (sameAccount ? academicCalendarByGroup : {}),
            health: nextHealth,
            statusReports: nextReports,
            expiresAt: nextExpiry,
          });
        }
        authEpoch.current++;
        setSignInCount(count => count + 1);
        const route=readPageRoute(window.location.pathname).screen;
        if (!joiningClass && !isAuthenticated && route!=='calendar') navigateTo('dashboard');
        if (data.syncDeferred) {
          setSyncJob(null);
          if (navigator.onLine && !syncLock.current) {
            chainingSync = true;
            void syncSource(params.syncAll ? 'all' : 'vtop');
          }
        } else {
          void refreshData();
        }
        return { success: true, syncSuccess: data.syncSuccess, message: data.message, eventCount: data.events?.length };
      } else {
        const msg = typeof data?.message === 'string' ? data.message : 'Could not complete VTOP sign-in. Try again.';
        // Catch up on workspace reads that were held back during the attempt.
        if (isAuthenticated) void refreshData();
        return { success: false, message: msg, error: typeof data?.error === 'string' ? data.error : undefined };
      }
    } catch {
      const msg = 'Could not reach CATlas for VTOP sign-in. Please try again.';
      loginPending.current = false;
      if (isAuthenticated) void refreshData();
      return { success: false, message: msg };
    } finally {
      if (!chainingSync) setIsLoading(false);
    }
  };

  const markNotificationRead = (id: string) => {
    const epoch = authEpoch.current;
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    void fetch(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' }).then((res) => {
      if (!res.ok && epoch === authEpoch.current) void refreshData();
    }).catch(() => {
      if (epoch === authEpoch.current) void refreshData();
    });
  };

  const markAllNotificationsRead = async () => {
    const epoch = authEpoch.current;
    try {
      const response = await fetch('/api/notifications/read-all', {method:'POST'});
      if (epoch !== authEpoch.current) return;
      if (response.status === 401) { await refreshData(); return; }
      if (!response.ok) throw new Error();
      const result = await response.json().catch(() => null) as {ids?: string[]} | null;
      if (epoch !== authEpoch.current) return;
      if (!Array.isArray(result?.ids)) throw new Error();
      const readIds = new Set(result.ids);
      setNotifications(items => items.map(item => readIds.has(item.id) ? {...item,isRead:true} : item));
      void refreshData();
    } catch {
      if (epoch === authEpoch.current) setFeedbackMessage({type:'error',text:'Could not mark updates as read. Try again.'});
    }
  };

  const setPlannerAlerts = async (enabled:boolean) => {
    const epoch = authEpoch.current;
    try {
      const response = await fetch('/api/notifications/planner-preference', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({enabled}),
      });
      if (epoch !== authEpoch.current) return;
      if (response.status === 401) {await refreshData(); return;}
      if (!response.ok) throw new Error();
      setPlannerAlertsEnabled(enabled);
      await refreshData();
    } catch {
      if (epoch === authEpoch.current) setFeedbackMessage({type:'error',text:'Could not save Calendar alerts. Try again.'});
    }
  };

  const clearFeedback = useCallback(() => setFeedbackMessage(null), []);

  const toggleTheme = () => setThemeChoice(theme === 'dark' ? 'light' : 'dark');

  const applyClassrooms = useCallback((snapshot: ClassroomSnapshot) => {
    setRooms(snapshot.rooms);
    setPersonalEvents(snapshot.personalEvents);
    setClassroomsLoading(false);
    updateOfflineSchedule({rooms: snapshot.rooms, personalEvents: snapshot.personalEvents});
  }, []);

  const classroomAction = useCallback(async (action: ClassroomAction) => {
    if (isOffline || !navigator.onLine) {
      setFeedbackMessage({type:'warning',text:'Connect to the internet to change calendar or classroom data.'});
      return null;
    }
    if (classroomPending.current) return null;
    classroomPending.current = true;
    const epoch = authEpoch.current;
    classroomRead.current++;
    try {
      const response = await fetch('/api/classrooms', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(action),
      });
      const data = await response.json().catch(() => null) as (ClassroomSnapshot & { roomId?: string; message?: string }) | null;
      if (epoch !== authEpoch.current) return null;
      if (response.status === 401) { await refreshData(); return null; }
      if (!response.ok || !data) throw new Error(data?.message || 'Could not save your calendar change.');
      applyClassrooms(data);
      if (action.type === 'add') {
        const group = data.rooms.find(room => room.id === action.roomId);
        const suggesting = group?.userRole === 'member';
        setFeedbackMessage({
          type: suggesting ? 'info' : 'success',
          text: suggesting ? 'Reminder sent for approval.' : 'Reminder added to the class calendar.',
        });
      } else if (action.type === 'edit' || action.type === 'personal-edit') {
        setFeedbackMessage({type:'success',text:action.type === 'edit' ? 'Class reminder updated.' : 'Personal event updated.'});
      } else if (action.type === 'delete') {
        setFeedbackMessage({type:'success', text:'Class group deleted.'});
      }
      return {roomId: data.roomId};
    } catch (error) {
      if (epoch === authEpoch.current) {
        setFeedbackMessage({type: 'error', text: error instanceof Error ? error.message : 'Could not save your calendar change.'});
      }
      return null;
    } finally {
      classroomPending.current = false;
    }
  }, [applyClassrooms, isOffline, refreshData]);

  useEffect(() => {
    if (!isAuthenticated) {
      setRooms([]);
      setPersonalEvents([]);
      setClassroomsLoading(true);
      return;
    }
    if (isOffline) {
      setClassroomsLoading(false);
      return;
    }
    if (!['calendar', 'rooms', 'room-detail', 'new-deadline', 'invite'].includes(activeScreen)) return;
    const epoch = authEpoch.current;
    const controller = new AbortController();
    const refreshClassrooms = async () => {
      if (classroomPending.current || document.visibilityState === 'hidden') return;
      const request = ++classroomRead.current;
      try {
        const response = await fetch('/api/classrooms', {signal: controller.signal});
        if (!response.ok) throw new Error();
        const data = await response.json().catch(() => null) as ClassroomSnapshot | null;
        if (!controller.signal.aborted && epoch === authEpoch.current && request === classroomRead.current) {
          if (Array.isArray(data?.rooms) && Array.isArray(data?.personalEvents)) applyClassrooms(data);
          else setClassroomsLoading(false);
        }
      } catch {
        if (!controller.signal.aborted && epoch === authEpoch.current && request === classroomRead.current) {
          setClassroomsLoading(false);
        }
      }
    };

    void refreshClassrooms();
    const timer = window.setInterval(refreshClassrooms, 15000 + Math.random() * 2500);
    document.addEventListener('visibilitychange', refreshClassrooms);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshClassrooms);
      controller.abort();
    };
  }, [activeScreen, applyClassrooms, isAuthenticated, isOffline, currentUser?.studentId, signInCount]);

  useEffect(() => {
    if (!isAuthenticated || isOffline || !invite.current) return;
    const token = invite.current;
    invite.current = null;
    const url = new URL(window.location.href);
    url.searchParams.delete('join');
    window.history.replaceState(null, '', url);
    void classroomAction({type: 'join', token}).then(result => {
      if (result?.roomId) navigateTo('room-detail', {roomId: result.roomId});
      else navigateTo('rooms');
    });
  }, [classroomAction, isAuthenticated, isOffline, navigateTo]);

  return (
    <AppContext.Provider
      value={{
        activeScreen,
        navigateTo,
        selectedEventId,
        selectedRoomId,
        selectedCourseCode,
        currentUser,
        isAuthenticated,
        isOffline,
        offlineSavedAt,
        logout,
        fetchVtopCaptcha,
        loginVtop,
        events: datedEvents,
        materials,
        academicCalendar,
        academicCalendarGroups,
        academicCalendarGroupId,
        academicCalendarByGroup,
        loadingAcademicGroup,
        selectAcademicCalendarGroup,
        health,
        sourceReports,
        changes,
        notifications,
        isLoading,
        feedbackMessage,
        refreshData,
        syncSource,
        syncInProgress,
        syncJob,
        captchaPromptCount,
        dailySync,
        setDailySync,
        disconnectSource,
        markNotificationRead,
        markAllNotificationsRead,
        plannerAlertsEnabled,
        setPlannerAlerts,
        clearFeedback,
        timetable,
        review,
        courseRules,
        studyPlans,
        decideCourse,
        undoCourseRule,
        changeStudyPlan,
        theme,
        themeChoice,
        setThemeChoice,
        toggleTheme,
        rooms,
        personalEvents,
        classroomsLoading,
        classroomAction,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};