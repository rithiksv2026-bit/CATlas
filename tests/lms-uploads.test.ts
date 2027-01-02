import {afterEach, describe, expect, it, vi} from 'vitest';
import {MoodleConnector} from '../src/connectors/moodle/moodleConnector.js';
import {MoodleClient} from '../src/connectors/moodle/moodleClient.js';
import {courseItems} from '../src/connectors/moodle/assessmentHtml.js';
import {settlePortalWork} from '../src/domain/courseLearning.js';
import {ChangeDetector} from '../src/engine/changeDetector.js';
import {NotificationGenerator} from '../src/engine/notificationGenerator.js';
import {AcademicEventRepository} from '../src/persistence/repository.js';

const HOST = 'lms.vit.ac.in';
const reg = (courseCode: string, classId: string, courseTitle: string, faculty: string) => ({courseCode, classId, courseTitle, faculty: `${faculty} - SCOPE`, slot: 'A1'});
const timetable = {semesterId: 'CH1', semesterLabel: 'Winter Semester 2026-27', registrations: [
  reg('TEST1001', 'CH0001', 'Fictional Physics', 'Iris Example'), reg('TEST1001', 'CH0002', 'Fictional Physics', 'Iris Example')]};
const file = (moduleId: number, title: string, type = 'resource') => ({moduleId: String(moduleId), type, title}) as any;

function connected(courses: Array<{id: number; fullname: string; teacher?: string; items: any[]}>, calendar: unknown[] = []) {
  vi.spyOn(MoodleClient.prototype, 'calendar').mockResolvedValue(calendar);
  vi.spyOn(MoodleClient.prototype, 'enrolledCourses').mockResolvedValue(courses.map(({id, fullname}) => ({id, fullname, shortname: fullname})));
  vi.spyOn(MoodleClient.prototype, 'courseTeachers').mockImplementation(async (_s, id) => { const name = courses.find(c => c.id === id)!.teacher; return name && `Teacher: ${name}`; });
  vi.spyOn(MoodleClient.prototype, 'materials').mockImplementation(async (_s, id) => courses.find(c => c.id === id)!.items);
  const connector = new MoodleConnector('lms');
  connector.setSession({source: 'lms', cookies: 'a=b', csrfToken: 'x', authorizedId: '5', createdAt: new Date().toISOString()});
  return connector;
}
const shown = async (connector: MoodleConnector) => {
  const result = await connector.sync({studentId: 'S', timetable});
  return settlePortalWork(result.normalizedEvents, [], timetable);
};
afterEach(() => vi.restoreAllMocks());

describe('everything a teacher posts on LMS', () => {
  it('shows both pages when theory and lab of one teacher have their own', async () => {
    const work = await shown(connected([
      {id: 7, fullname: 'TEST1001 Fictional Physics (Theory Only)', teacher: 'Iris Example', items: [file(11, 'Theory notes')]},
      {id: 8, fullname: 'TEST1001 Fictional Physics (Lab Only)', teacher: 'Iris Example', items: [file(12, 'Lab manual')]}]));
    expect(work.shown.map(item => item.title).sort()).toEqual(['Lab manual', 'Theory notes']);
  });
  it('finds an assignment on the course page that the LMS calendar does not list', async () => {
    vi.spyOn(MoodleClient.prototype, 'activity').mockResolvedValue({courseId: 7, courseName: 'TEST1001 Fictional Physics', title: 'DA without a date'});
    const work = await shown(connected([{id: 7, fullname: 'TEST1001 Fictional Physics', teacher: 'Iris Example', items: [file(21, 'DA without a date', 'assign')]}]));
    expect(work.shown).toMatchObject([{kind: 'da', title: 'DA without a date', courseCode: 'TEST1001', semesterVerification: 'verified'}]);
  });
  it('announces the first assignment of a course that only had files before', async () => {
    const items = [file(11, 'Notes')], data = new AcademicEventRepository(), detector = new ChangeDetector(data, new NotificationGenerator(data));
    vi.spyOn(MoodleClient.prototype, 'activity').mockResolvedValue({courseId: 7, courseName: 'TEST1001 Fictional Physics', title: 'DA 1'});
    const connector = connected([{id: 7, fullname: 'TEST1001 Fictional Physics', teacher: 'Iris Example', items}]);
    const sync = async () => detector.processBatch('lms', (await connector.sync({studentId: 'S', timetable})).normalizedEvents);
    await sync(); items.push(file(21, 'DA 1', 'assign')); await sync(); await sync();
    expect(data.getAllEvents('S').filter(item => item.arrivedAt).map(item => item.title)).toEqual(['DA 1']);
    expect(data.getAllNotifications('S')).toHaveLength(1);
  });
  it('asks about files when the teacher name is close to VTOP, and leaves out other teachers', async () => {
    const read = (teacher: string) => shown(connected([{id: 7, fullname: 'TEST1001 Fictional Physics', teacher, items: [file(11, 'Notes')]}]));
    const close = await read('Iris Example Kumar');
    expect(close.shown).toEqual([]);
    expect(close.review.flatMap(course => course.items.map(item => item.title))).toEqual(['Notes']);
    expect(await read('Irene Somebody')).toEqual({shown: [], review: []});
  });
  it('reads folders shown open on the page and files placed in a text block', () => {
    const html = `<ul><li id="section-1" class="section"><h3 class="sectionname">Unit 1</h3><ul>
      <li class="activity folder modtype_folder" id="module-31"><div class="foldertree"><span class="fp-filename">Unit 1 papers</span><a href="https://${HOST}/pluginfile.php/1/a.pdf">a.pdf</a></div></li>
      <li class="activity label modtype_label" id="module-32"><p>Read this <a href="https://${HOST}/pluginfile.php/2/Syllabus.pdf">Syllabus copy</a></p></li>
      <li class="activity label modtype_label" id="module-33"><p>Welcome</p></li>
      <li class="activity assign modtype_assign" id="module-34"><a href="https://${HOST}/mod/assign/view.php?id=34"><span class="instancename">DA 1<span class="accesshide"> Assignment</span></span></a></li>
      <li class="activity resource modtype_resource" id="module-35"><div class="dimmed_text">Locked file</div></li></ul></li></ul>`;
    expect(courseItems(html, HOST).map(({moduleId, type, title}) => [moduleId, type, title])).toEqual([
      ['31', 'folder', 'Unit 1 papers'], ['32', 'label', 'Syllabus copy'], ['34', 'assign', 'DA 1']]);
  });
  it('opens the sections of a course that shows one section on each page', async () => {
    const pages: Record<string, string> = {
      '/course/view.php?id=7': `<ul><li id="section-1" class="section"><h3 class="sectionname"><a href="https://${HOST}/course/view.php?id=7&amp;section=1">Unit 1</a></h3></li><li id="section-2" class="section"><h3 class="sectionname"><a href="https://${HOST}/course/view.php?id=7&amp;section=2">Unit 2</a></h3></li></ul>`,
      '/course/view.php?id=7&section=1': `<ul><li id="section-1"><ul><li id="module-41"><a href="/mod/resource/view.php?id=41">Unit 1 slides</a></li></ul></li></ul>`,
      '/course/view.php?id=7&section=2': `<ul><li id="section-2"><ul><li id="module-42"><a href="/mod/url/view.php?id=42">Recording</a></li></ul></li></ul>`};
    const client = new MoodleClient(HOST);
    (client as any).request = async (path: string) => pages[path] ?? '';
    const items = await client.materials({host: HOST, cookies: [], sesskey: 'x', userId: 5} as any, 7, 5000);
    expect(items.map(item => item.title)).toEqual(['Unit 1 slides', 'Recording']);
  });
  it('marks what Moodle locks for another group, and keeps what the student can open', () => {
    const notice = (group: string) => `<div class="availabilityinfo isrestricted"><span class="badge">Restricted</span> Not available unless: You belong to <strong>${group}</strong></div>`;
    const html = `<ul><li id="section-1" class="section"><ul>
      <li class="activity folder modtype_folder" id="module-51"><span class="instancename">Other notes<span class="accesshide"> Folder</span></span>${notice('Irene Somebody')}</li>
      <li class="activity folder modtype_folder" id="module-52"><a href="https://${HOST}/mod/folder/view.php?id=52"><span class="instancename">My notes</span></a></li>
      <li class="activity label modtype_label" id="module-53"><p>Slides</p><div>Not available unless: The activity <a href="https://${HOST}/mod/quiz/view.php?id=9">Quiz</a> is complete</div></li>
      <li class="activity folder modtype_folder" id="module-54"><span class="instancename">Nothing to open</span></li></ul></li>
      <li id="section-2" class="section"><div class="availabilityinfo">Not available unless: You belong to Irene Somebody</div><ul>
      <li class="activity resource modtype_resource" id="module-55"><span class="instancename">Other slides</span></li></ul></li></ul>`;
    expect(courseItems(html, HOST).map(({moduleId, locked}) => [moduleId, !!locked])).toEqual([['51', true], ['52', false], ['53', true], ['55', true]]);
  });
  it('never saves locked items, quietly hides ones saved earlier, and announces one that opens later', async () => {
    const items = [file(11, 'Other notes', 'folder'), file(12, 'My notes', 'folder')];
    const data = new AcademicEventRepository(), detector = new ChangeDetector(data, new NotificationGenerator(data));
    const connector = connected([{id: 7, fullname: 'TEST1001 Fictional Physics', teacher: 'Iris Example', items}]);
    const sync = async () => {
      detector.processBatch('lms', (await connector.sync({studentId: 'S', timetable})).normalizedEvents);
      return settlePortalWork(data.getAllEvents('S'), [], timetable).shown.map(item => item.title).sort();
    };
    expect(await sync()).toEqual(['My notes', 'Other notes']);
    items[0] = {...items[0], locked: true};
    items.push({...file(13, 'Opens later'), locked: true});
    expect(await sync()).toEqual(['My notes']);
    expect(data.getAllEvents('S')).toHaveLength(2);
    expect(data.getAllNotifications('S')).toEqual([]);
    items[2] = file(13, 'Opens later');
    expect(await sync()).toEqual(['My notes', 'Opens later']);
    expect(data.getAllNotifications('S')).toHaveLength(1);
  });
});
