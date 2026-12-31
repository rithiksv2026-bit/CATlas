import React, {useState} from 'react';
import {Pencil, Plus, Trash2} from 'lucide-react';
import {defaultTasks, STUDY_LIMITS, type StudyTask} from '../../domain/studyPlan.js';
import {useApp} from '../context/AppContext.js';
import type {CanonicalEvent} from '../types.js';
import {Button} from './Button.js';

export function useStudyTasks(exam: CanonicalEvent): StudyTask[] {
  return useApp().studyPlans?.find(plan => plan.examId === exam.id)?.tasks ?? defaultTasks(exam);
}

export function StudyProgress({exam, bar = false}: {exam: CanonicalEvent; bar?: boolean}) {
  const tasks = useStudyTasks(exam), done = tasks.filter(task => task.done).length;
  if (!tasks.length) return null;
  return <>
    <span className="small muted num">{done === tasks.length ? 'Everything revised' : `${done} of ${tasks.length} revised`}</span>
    {bar && <span className="progress" aria-hidden="true"><i style={{transform: `scaleX(${done / tasks.length})`}}/></span>}
  </>;
}

/** The revision list for one exam. Every change is saved to the workspace, so it follows the student to other devices. */
export function StudyList({exam}: {exam: CanonicalEvent}) {
  const {changeStudyPlan, isOffline} = useApp();
  const tasks = useStudyTasks(exam);
  const [editing, setEditing] = useState<string | null>(null);
  const change = (edit: (tasks: StudyTask[]) => StudyTask[]) => changeStudyPlan(exam.id, defaultTasks(exam), edit);
  const rename = (id: string, value: string) => {
    const title = value.trim().slice(0, STUDY_LIMITS.title);
    setEditing(null);
    if (title && title !== tasks.find(task => task.id === id)?.title) change(list => list.map(task => task.id === id ? {...task, title} : task));
  };
  const add = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget, title = String(new FormData(form).get('task') ?? '').trim();
    if (!title) return;
    const task = {id: crypto.randomUUID(), title, done: false};
    change(list => list.length < STUDY_LIMITS.tasks ? [...list, task] : list);
    form.reset();
  };
  return <section className="section" aria-labelledby="study-heading">
    <div className="section-head"><h2 id="study-heading">Revision</h2><StudyProgress exam={exam}/></div>
    <span className="progress" aria-hidden="true"><i style={{transform: `scaleX(${tasks.length ? tasks.filter(task => task.done).length / tasks.length : 0})`}}/></span>
    <ul className="rows">
      {tasks.map(task => <li key={task.id} className="check">
        {editing === task.id
          ? <form className="flex flex-1 gap-2" onSubmit={event => { event.preventDefault(); rename(task.id, String(new FormData(event.currentTarget).get('title'))); }}>
            <input className="input" name="title" aria-label="Rename this item" defaultValue={task.title} maxLength={STUDY_LIMITS.title} autoFocus
              onKeyDown={event => { if (event.key === 'Escape') setEditing(null); }}/>
            <Button type="submit" size="sm">Save</Button>
          </form>
          : <>
            <label><input type="checkbox" checked={task.done} disabled={isOffline}
              onChange={() => { const done = !task.done; change(list => list.map(item => item.id === task.id ? {...item, done} : item)); }}/><span>{task.title}</span></label>
            {!isOffline && <>
              <button type="button" className="icon-btn" aria-label={`Rename ${task.title}`} onClick={() => setEditing(task.id)}><Pencil size={15} aria-hidden="true"/></button>
              <button type="button" className="icon-btn" aria-label={`Remove ${task.title}`} onClick={() => change(list => list.filter(item => item.id !== task.id))}><Trash2 size={15} aria-hidden="true"/></button>
            </>}
          </>}
      </li>)}
    </ul>
    {isOffline ? <p className="faint">Go online to change this list.</p> : tasks.length < STUDY_LIMITS.tasks && <form className="flex gap-2" onSubmit={add}>
      <input className="input" name="task" aria-label="Add something to revise" placeholder="Add a topic, chapter or paper" maxLength={STUDY_LIMITS.title}/>
      <Button type="submit" variant="outline" leftIcon={<Plus size={16} aria-hidden="true"/>}>Add</Button>
    </form>}
    {defaultTasks(exam).length > 1 && <p className="faint prose">The modules follow the usual VIT pattern. Check them against your own syllabus and rename or remove what does not apply.</p>}
  </section>;
}
