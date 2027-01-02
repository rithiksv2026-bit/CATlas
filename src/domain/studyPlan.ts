import type {CanonicalEvent} from './types.js';

export interface StudyTask { id: string; title: string; done: boolean }
/** One checklist for one exam. `rev` lets the server refuse a save that would overwrite a newer one from another device. */
export interface StudyPlan { examId: string; rev: number; tasks: StudyTask[] }
export const STUDY_LIMITS = {plans: 80, tasks: 40, title: 160} as const;

/** The modules each exam normally covers. A course can differ, so every item can be renamed or removed. */
export function defaultTasks(exam: Pick<CanonicalEvent, 'kind' | 'title' | 'examSession'>): StudyTask[] {
  const label = `${exam.examSession ?? ''} ${exam.title}`;
  const [from, to] = exam.kind === 'fat' || /\bFAT\b|final assessment/i.test(label) ? [1, 7]
    : /\bCAT\s*[-–]?\s*(?:2|II)\b/i.test(label) ? [4, 5]
    : /\bCAT\s*[-–]?\s*(?:1|I)\b/i.test(label) ? [1, 3] : [0, -1];
  const modules = Array.from({length: to - from + 1}, (_, index) => ({id: `m${from + index}`, title: `Module ${from + index}`, done: false}));
  return [...modules, {id: 'papers', title: 'Past papers', done: false}];
}
