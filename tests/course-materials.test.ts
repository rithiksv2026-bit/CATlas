import {afterEach, describe, expect, it, vi} from 'vitest';
import {courseMaterials} from '../src/connectors/moodle/assessmentHtml.js';
import {MoodleClient, MoodleError} from '../src/connectors/moodle/moodleClient.js';
import {LmsConnector} from '../src/connectors/lms/lmsConnector.js';
import {settlePortalWork} from '../src/domain/courseLearning.js';
import {ChangeDetector} from '../src/engine/changeDetector.js';
import {NotificationGenerator} from '../src/engine/notificationGenerator.js';
import {AcademicEventRepository} from '../src/persistence/repository.js';
import {readUpload, toCanonicalEvents} from '../src/companion/payload.js';
import {toCompanionEvents} from '../bookmark/src/toUpload.js';
import type {CourseMaterial} from '../src/connectors/moodle/assessmentHtml.js';

const HOST = 'lms.vit.ac.in';
const module = (id: number, type: string, name: string, href = `https://${HOST}/mod/${type}/view.php?id=${id}`) =>
  `<li class="activity ${type}" id="module-${id}"><a href="${href}"><span class="instancename">${name}<span class="accesshide"> File</span></span></a></li>`;
const timetable = {semesterId: 'CH202600001', registrations: [{courseCode: 'TEST1001', classId: 'CH01', faculty: 'Iris Example', courseTitle: 'Fictional Physics'}]};
const file = (id: number, title: string, sectionTeacher?: string): CourseMaterial => ({moduleId: String(id), type: 'resource', title, sectionTeacher});

function connected(teachers: string, pages: () => Promise<CourseMaterial[]>) {
  const connector = new LmsConnector();
  connector.setSession({source: 'lms', cookies: 'MoodleSession=synthetic', csrfToken: 'synthetic', authorizedId: '42', createdAt: new Date().toISOString()});
  vi.spyOn(MoodleClient.prototype, 'calendar').mockResolvedValue([]);
  vi.spyOn(MoodleClient.prototype, 'enrolledCourses').mockResolvedValue([{id: 7, fullname: 'TEST1001 Fictional Physics', shortname: 'TEST1001'}]);
  vi.spyOn(MoodleClient.prototype, 'courseTeachers').mockResolvedValue(teachers);
  vi.spyOn(MoodleClient.prototype, 'materials').mockImplementation(pages);
  return connector;
}
const read = async (connector: LmsConnector) => (await connector.sync({studentId: 'STUDENT_A', timetable})).normalizedEvents;
afterEach(() => vi.restoreAllMocks());

describe('Course material on LMS pages', () => {
  it('reads files, folders and links, and ignores other activities and foreign links', () => {
    const html = `<ul><li id="section-1"><h3 class="sectionname">Dr. Iris Example</h3><ul>${module(11, 'resource', 'Module 1 notes')}${module(12, 'folder', 'Lab  sheets')}${module(13, 'url', 'Recording')}
      ${module(14, 'forum', 'Announcements')}${module(15, 'assign', 'DA 1')}${module(16, 'resource', 'Elsewhere', 'https://example.com/mod/resource/view.php?id=16')}${module(17, 'resource', 'Mismatch', `https://${HOST}/mod/resource/view.php?id=99`)}</ul></li></ul>`;
    expect(courseMaterials(html, HOST)).toEqual([
      {moduleId: '11', type: 'resource', title: 'Module 1 notes', sectionTeacher: 'Iris Example'},
      {moduleId: '12', type: 'folder', title: 'Lab sheets', sectionTeacher: 'Iris Example'},
      {moduleId: '13', type: 'url', title: 'Recording', sectionTeacher: 'Iris Example'},
    ]);
    expect(() => courseMaterials('<input name="password">', HOST)).toThrow(MoodleError);
  });

  it('ties material to the timetable and keeps assignments when a course page fails', async () => {
    const [event] = await read(connected('Teacher: Iris Example', async () => [file(11, 'Module 1 notes')]));
    expect(event).toMatchObject({kind: 'material', classId: 'CH01', courseCode: 'TEST1001', semesterVerification: 'verified', submissionUrl: `https://${HOST}/mod/resource/view.php?id=11`});
    vi.restoreAllMocks();
    const failing = connected('Teacher: Iris Example', async () => { throw new MoodleError('AUTH_EXPIRED', 'Signed out'); });
    vi.spyOn(MoodleClient.prototype, 'calendar').mockResolvedValue([{id: 1, name: 'DA 1', component: 'mod_assign', eventtype: 'due', timestart: 2000000000, course: {id: 7, shortname: 'TEST1001'}, action: {url: '/mod/assign/view.php?id=21'}}]);
    vi.spyOn(MoodleClient.prototype, 'activity').mockResolvedValue({courseId: 7, courseName: 'TEST1001', title: 'DA 1', deadline: '2033-05-18T03:33:20.000Z'});
    const result = await failing.sync({studentId: 'STUDENT_A', timetable});
    expect(result).toMatchObject({success: true, isPartial: true});
    expect(result.normalizedEvents.map(item => item.title)).toEqual(['DA 1']);
  });

  it('shows only the own teacher\'s section of a shared course', async () => {
    const events = await read(connected('Teacher: Iris Example\nTeacher: Other Faculty', async () => [file(11, 'Mine', 'Iris Example'), file(12, 'Theirs', 'Other Faculty'), file(13, 'Unclear')]));
    const {shown, review} = settlePortalWork(events, [], timetable);
    expect(shown.map(item => item.title)).toEqual(['Mine']);
    expect(review.flatMap(course => course.items.map(item => item.title))).toEqual(['Unclear']);
  });

  it('says nothing about the first read, then announces new uploads once for each course', async () => {
    let files = [file(11, 'Old notes')];
    const connector = connected('Teacher: Iris Example', async () => files);
    const data = new AcademicEventRepository(), detector = new ChangeDetector(data, new NotificationGenerator(data));
    const sync = async () => detector.processBatch('lms', await read(connector));
    const messages = () => data.getAllNotifications('STUDENT_A').map(item => `${item.title}: ${item.body}`);
    await sync();
    expect(messages()).toEqual([]);
    expect(data.getAllEvents('STUDENT_A')[0]!.arrivedAt).toBeUndefined();
    files = [...files, file(21, 'Module 2 slides'), file(22, 'Question bank')];
    await sync(); await sync();
    expect(messages()).toHaveLength(1);
    expect(messages()[0]).toMatch(/^2 new uploads in Fictional Physics: /);
    expect(data.getAllEvents('STUDENT_A').filter(item => item.arrivedAt).map(item => item.title).sort()).toEqual(['Module 2 slides', 'Question bank']);
  });

  it('accepts material from the phone bookmark, but only with a link to that portal', async () => {
    const events = toCompanionEvents(await read(connected('Teacher: Iris Example', async () => [file(11, 'Notes')])));
    const upload = {v: 1, source: 'lms', host: HOST, partial: false, events};
    expect(toCanonicalEvents(readUpload(JSON.parse(JSON.stringify(upload))), 'STUDENT_A', new Date().toISOString())[0]).toMatchObject({kind: 'material', title: 'Notes'});
    for (const submissionUrl of [`https://${HOST}/mod/assign/view.php?id=11`, 'https://example.com/mod/resource/view.php?id=11', `https://${HOST}/mod/resource/../../login?id=11`])
      expect(() => readUpload({...upload, events: [{...events[0], submissionUrl}]})).toThrow();
  });
});
