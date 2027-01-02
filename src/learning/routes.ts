import {randomUUID} from 'node:crypto';
import type {Express, Request, RequestHandler, Response} from 'express';
import type {AppSession} from '../server.js';
import {cleanText} from '../companion/payload.js';
import type {VerifiedTimetable} from '../connectors/types.js';
import {RULE_LIMIT, type CourseRule, type ReviewCourse} from '../domain/courseLearning.js';
import {STUDY_LIMITS, type StudyTask} from '../domain/studyPlan.js';
import type {AcademicEventRepository} from '../persistence/repository.js';

export interface LearningDeps {
  handleAsync(handler: (req: Request, res: Response) => Promise<unknown>): RequestHandler;
  requireSession(req: Request, res: Response): Promise<AppSession | null>;
  mutate<T>(owner: string, edit: (data: AcademicEventRepository) => T): Promise<T>;
  review(session: AppSession, data: AcademicEventRepository): ReviewCourse[];
  timetable(session: AppSession, data: AcademicEventRepository): VerifiedTimetable | undefined;
  /** Reminders follow what the main screens show, so they are settled again after every rule change. */
  refreshReminders(session: AppSession, data: AcademicEventRepository): void;
  afterChange(owner: string): Promise<void>;
}

type Outcome = {status: number; body: object};
const refuse = (status: number, error: string, message: string): Outcome => ({status, body: {success: false, error, message}});

function readTasks(value: unknown): StudyTask[] | undefined {
  if (!Array.isArray(value) || value.length > STUDY_LIMITS.tasks) return undefined;
  const tasks: StudyTask[] = [];
  for (const item of value as Array<Record<string, unknown> | null>) {
    if (!item || typeof item.id !== 'string' || !/^[\w-]{1,40}$/.test(item.id) || typeof item.done !== 'boolean' ||
        typeof item.title !== 'string' || item.title.length > STUDY_LIMITS.title) return undefined;
    const title = cleanText(item.title);
    if (!title || tasks.some(task => task.id === item.id)) return undefined;
    tasks.push({id: item.id, title, done: item.done});
  }
  return tasks;
}

export function registerLearningRoutes(app: Express, deps: LearningDeps) {
  const {handleAsync, requireSession} = deps;

  // The course, teacher and title come from the student's own waiting items, never from the request.
  app.post('/api/v1/course-rules', handleAsync(async (req, res) => {
    const session = await requireSession(req, res);
    if (!session) return;
    const owner = session.user.studentId;
    const {course: id, decision, classIds} = req.body ?? {};
    if (typeof id !== 'string' || id.length > 2000 || (decision !== 'trust' && decision !== 'ignore')) {
      const {status, body} = refuse(400, 'INVALID_RULE', 'Choose a course to keep or ignore.');
      return res.status(status).json(body);
    }
    const result = await deps.mutate(owner, (data): Outcome => {
      const course = deps.review(session, data).find(item => item.id === id);
      if (!course) return refuse(404, 'NOT_WAITING', 'That course is no longer waiting. Refresh to see the latest list.');
      const rule: CourseRule = {id: randomUUID(), key: course.key, title: course.title, teachers: course.teachers, decision, createdAt: new Date().toISOString()};
      if (decision === 'trust') {
        const rows = Array.isArray(classIds) && classIds.length <= 4
          ? deps.timetable(session, data)?.registrations.filter(row => classIds.includes(row.classId)) ?? [] : [];
        if (!rows.length || rows.length !== classIds.length || new Set(rows.map(row => row.courseCode)).size !== 1) {
          return refuse(400, 'INVALID_CLASS', 'Choose the VTOP course that this belongs to.');
        }
        rule.classIds = rows.map(row => row.classId);
      }
      if (!data.addCourseRule(owner, rule, RULE_LIMIT)) return refuse(409, 'RULE_LIMIT', 'Remove a saved choice first.');
      deps.refreshReminders(session, data);
      return {status: 201, body: {success: true, rule}};
    });
    if (result.status === 201) await deps.afterChange(owner);
    return res.status(result.status).json(result.body);
  }));

  app.delete('/api/v1/course-rules/:id', handleAsync(async (req, res) => {
    const session = await requireSession(req, res);
    if (!session) return;
    const owner = session.user.studentId;
    const removed = await deps.mutate(owner, data => {
      const found = data.removeCourseRule(owner, String(req.params.id));
      if (found) deps.refreshReminders(session, data);
      return found;
    });
    if (removed) await deps.afterChange(owner);
    return res.status(removed ? 200 : 404).json({success: removed});
  }));

  app.put('/api/v1/study-plans/:examId', handleAsync(async (req, res) => {
    const session = await requireSession(req, res);
    if (!session) return;
    const owner = session.user.studentId, examId = String(req.params.examId), rev = req.body?.rev, tasks = readTasks(req.body?.tasks);
    if (!tasks || !Number.isSafeInteger(rev) || rev < 0) {
      return res.status(400).json({success: false, error: 'INVALID_PLAN', message: `Use up to ${STUDY_LIMITS.tasks} items of ${STUDY_LIMITS.title} characters.`});
    }
    const result = await deps.mutate(owner, (data): Outcome => {
      if (!data.getAllEvents(owner).some(event => event.id === examId && event.origin === 'vtop')) return refuse(404, 'EXAM_NOT_FOUND', 'That exam is no longer in your schedule.');
      const saved = data.saveStudyPlan(owner, {examId, rev, tasks}, STUDY_LIMITS.plans);
      if (saved === 'full') return refuse(409, 'PLAN_LIMIT', 'Too many study plans are saved.');
      // Another device saved first. Send its version back so that nothing is lost without the student seeing it.
      return saved.accepted ? {status: 200, body: {success: true, plan: saved.plan}}
        : {status: 409, body: {success: false, error: 'PLAN_CHANGED', message: 'This list changed on another device. The latest version is shown.', plan: saved.plan}};
    });
    return res.status(result.status).json(result.body);
  }));
}
