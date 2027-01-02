import type {TimetableRegistration} from '../types.js';
import type {MoodleCourse} from './moodleClient.js';

const normalize = (value: string) => value.toUpperCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const contains = (text: string, value: string) => !!value && ` ${text} `.includes(` ${value} `);
// VIT timetable names carry school codes; Moodle can display the same code
// parenthesized or after a dash. Strip only explicit known school suffixes.
// Moodle's actual teacher labels append the numeric university staff identifier.
export const stripStaffIdentifier = (value:string) => value.replace(/(?<=[\p{L}.])\s+(?:[0-9]{5,6}|\([0-9]{5,6}\))\s*$/u,'').trim();
export const normalizeFaculty = (value: string) => normalize(stripStaffIdentifier(value)
  .replace(/\s*(?:[-–]\s*|\(\s*)(?:SCOPE|SENSE|SELECT|SMEC|SAS|SCE|SSL|VITBS|VITSOL|SCHOOL OF ADVANCED SCIENCES)\s*\)?\s*$/i,''))
  .replace(/^(?:(?:DR|PROF|PROFESSOR|MR|MRS|MS)\s+)+/, '').trim();
const academicTitle = (title:string) => normalize(title.replace(/\s*\(\s*(?:embedded\s+(?:theory|lab)|(?:theory|lab)\s+only|online\s+course|project\s+only|practical\s+only)\s*\)\s*$/i,''));

// Section headings are not necessarily faculty names. Compare only known names exactly.
export function sameFacultyLabel(a:string,b:string) {
  const label=(value:string)=>normalizeFaculty(value.replace(/^[^:]*:\s*/, '')).split(' ').filter(Boolean).sort().join(' ');
  return !!label(a) && label(a)===label(b);
}
/** One added, missing or changed letter in a long name. Short names differ by a letter too often to risk it. */
function oneLetterApart(a:string,b:string) {
  if(Math.min(a.length,b.length)<7||Math.abs(a.length-b.length)>1)return false;
  let start=0;
  while(start<a.length&&a[start]===b[start])start++;
  let end=0;
  while(end<Math.min(a.length,b.length)-start&&a[a.length-1-end]===b[b.length-1-end])end++;
  return Math.max(a.length,b.length)-start-end<=1;
}

/** The same person written another way: initials for full names, joined or split names, or one spelling slip.
 * Every part must be accounted for. An extra part on either side can be another teacher, so it never matches. */
export function compatibleFaculty(a:string,b:string) {
  const parts=(value:string)=>normalizeFaculty(value.replace(/^[^:]*:\s*/, '')).split(' ').filter(Boolean);
  const left=parts(a);
  let right=parts(b);
  if(!left.length||!right.length)return false;
  if(left.join('')===right.join(''))return true;
  if(left.length!==right.length)return false;
  const rest=left.filter(part=>{const at=right.indexOf(part);if(at<0)return true;right=right.filter((_,index)=>index!==at);return false;});
  if(!left.some(part=>part.length>=3&&!rest.includes(part)))return false;
  for(const part of rest) {
    const at=right.findIndex(other=>(part.length===1||other.length===1)?part[0]===other[0]:oneLetterApart(part,other));
    if(at<0)return false;
    right=right.filter((_,index)=>index!==at);
  }
  return true;
}
/** Close enough to ask about: the names share a full part, and only one of them has other full parts, such as "Ramesh Kumar" and "RAMESH KUMAR S". */
function maybeSameFaculty(a:string,b:string) {
  const parts=(value:string)=>normalizeFaculty(value.replace(/^[^:]*:\s*/, '')).split(' ').filter(part=>part.length>=3);
  const left=parts(a),right=parts(b);
  const same=(one:string,other:string)=>one===other||oneLetterApart(one,other);
  const unmatched=(names:string[],others:string[])=>names.filter(name=>!others.some(other=>same(name,other)));
  return left.some(one=>one.length>=4&&right.some(other=>same(one,other))) && (!unmatched(left,right).length||!unmatched(right,left).length);
}
// Accept separators between the alphabetic prefix and numeric part, not fuzzy subject names.
export function hasCode(title:string,raw:string){
  const code=normalize(raw);const parts=/^([A-Z]+)(\d+[A-Z]?)$/.exec(code);
  return contains(title,code)||!!parts&&contains(title,parts[1]+' '+parts[2]);
}

function facultyName(details = '') {
  const fields = details.split(/\s+[-–]\s+/).map(normalizeFaculty);
  return fields.find(field => /\p{L}/u.test(field) && field.split(' ').length >= 2)
    || fields.find(field => /\p{L}/u.test(field) && !/\d/.test(field))
    || '';
}

export function courseCandidates(course: MoodleCourse, registrations: TimetableRegistration[]) {
  const title = normalize([course.fullname, course.shortname, course.idnumber].filter(Boolean).join(' '));
  return registrations.filter(registration => {
    const courseTitle = academicTitle(registration.courseTitle || '');
    return contains(title, normalize(registration.classId)) || hasCode(title, registration.courseCode) ||
      (courseTitle.length >= 8 && contains(title, courseTitle));
  });
}

/** The student's own classes that a portal course can belong to. Empty when VTOP has no such course, or the portal names only other teachers. */
export function ownClasses(title:string, teachers:string[], registrations:TimetableRegistration[]) {
  const rows=courseCandidates({id:0,fullname:title,shortname:''},registrations);
  if(!teachers.length)return rows;
  const taughtBy=(same:(a:string,b:string)=>boolean)=>rows.filter(row=>{const name=facultyName(row.faculty);return !!name&&teachers.some(teacher=>same(teacher,name));});
  const exact=taughtBy(compatibleFaculty);
  // A class without a teacher in VTOP cannot rule anyone out.
  return exact.length?exact:[...taughtBy(maybeSameFaculty),...rows.filter(row=>!facultyName(row.faculty))];
}

/** One subject can have several classes, such as theory and lab. Keep a teacher, title or slot only when all of them agree. */
export function combineClasses(rows:TimetableRegistration[]):TimetableRegistration {
  const same=(field:'faculty'|'slot'|'courseTitle')=>new Set(rows.map(row=>row[field])).size===1?rows[0]![field]:undefined;
  return {courseCode:rows[0]!.courseCode,classId:rows.map(row=>row.classId).sort().join(' / '),courseTitle:same('courseTitle'),faculty:same('faculty'),slot:same('slot')};
}

/** Teacher names from a course page, without role labels, staff numbers or shared administrator accounts. */
export const publishedTeachers = (teachers = '') => [...new Set(teachers.split('\n')
  .map(name => stripStaffIdentifier(name.replace(/^[^:]*:\s*/, '').trim()))
  .filter(name => name && !/\b(?:admin(?:istrator)?|support|help\s?desk)\b/i.test(name)))].slice(0, 10);

function termOf(value:string) {
  // The portals write the same term as "Winter Semester 2026-27", "WINTER SEMESTER - 2026–2027" and "WINSEM 2026-27".
  const found=/\b(win(?:ter)?|fall|summer)(?:\s*sem(?:ester)?)?\s*[-–—:]?\s*(20\d{2})\s*[-–—/]\s*(?:20)?(\d{2})\b/i.exec(value);
  return found ? [found[1]!.toLowerCase().startsWith('win')?'winter':found[1]!.toLowerCase(),found[2],found[3],/\bindustry\b/i.test(value)?'industry':/\bspecial\b/i.test(value)?'special':'regular'].join(':') : undefined;
}

/** A unique enrolled Moodle shell can identify a subject, not a faculty section.
 * VITOL also publishes its term in the shell title; require it to match VTOP.
 */
export function matchCourseSubjects(courses:MoodleCourse[], registrations:TimetableRegistration[], semesterLabel?:string, requireTerm=false) {
  const codes=[...new Set(registrations.map(row=>row.courseCode))];
  const termKey=semesterLabel?termOf(semesterLabel):undefined;
  const matches=new Map<number,string>();
  for(const course of courses){
    const title=normalize([course.fullname,course.shortname,course.idnumber].filter(Boolean).join(' '));
    if(requireTerm && (!termKey || termOf(course.fullname)!==termKey))continue;
    const candidates=codes.filter(code=>hasCode(title,code));
    if(candidates.length===1)matches.set(course.id,candidates[0]!);
  }
  // Remove all duplicated shells, not only the first one.
  return new Map([...matches].filter(([id,code])=>[...matches].filter(([,otherCode])=>otherCode===code).length===1));
}

export function matchCourses(courses: MoodleCourse[], registrations: TimetableRegistration[], requireTimetableFaculty = false) {
  const proposals = new Map<number, {registration: TimetableRegistration; rank: number}>();
  const ambiguous = new Set<number>();
  const uniqueRegistrations = [...new Map(registrations.map(row => [row.classId, row])).values()];

  for (const course of courses) {
    const title = normalize([course.fullname, course.shortname, course.idnumber].filter(Boolean).join(' '));
    const description = normalize(typeof course.summary === 'string' ? course.summary.replace(/<[^>]*>/g, ' ') : '');
    const teacherNames = (course.teachers || '').split('\n')
      .map(teacher => normalizeFaculty(teacher.replace(/^[^:]*:\s*/, '')));
    const tokens=(value:string)=>value.split(' ').filter(Boolean).sort().join(' ');
    const teaches=(registration:TimetableRegistration)=>{const name=facultyName(registration.faculty);return !!name&&teacherNames.some(teacher=>teacher===name||tokens(teacher)===tokens(name));};
    const possible=courseCandidates(course, uniqueRegistrations);
    // Another spelling counts only if no name fits exactly and it points to a single timetable teacher.
    const similar=requireTimetableFaculty&&!possible.some(teaches)
      ? possible.filter(row=>teacherNames.some(teacher=>compatibleFaculty(teacher,facultyName(row.faculty)))) : [];
    const oneTeacher=new Set(similar.map(row=>facultyName(row.faculty))).size===1;
    const scored = possible.flatMap(registration => {
      const exactClass = contains(title, normalize(registration.classId));
      const code = hasCode(title, registration.courseCode);
      const name = facultyName(registration.faculty);
      const officialTeacher = requireTimetableFaculty
        ? teaches(registration) || (oneTeacher && similar.includes(registration))
        : contains(normalize(course.teachers || ''), name);
      if (requireTimetableFaculty && !officialTeacher) return [];
      const facultyMatch = contains(title, name) || contains(description, name);
      return [{registration, rank: exactClass ? 16 : (code ? 8 : 1) + (officialTeacher ? 4 : facultyMatch ? 2 : 0), officialTeacher}];
    }).sort((a,b) => b.rank - a.rank);
    const best = scored[0];
    if (!best) continue;
    const tied = scored.filter(match => match.rank === best.rank);
    if (tied.length === 1) {
      proposals.set(course.id, best);
    } else if (best.officialTeacher && tied.every(({registration, officialTeacher}) =>
      officialTeacher && registration.courseCode === best.registration.courseCode &&
      facultyName(registration.faculty) === facultyName(best.registration.faculty))) {
      // A Moodle shell can serve multiple timetable sections taught by the same faculty.
      const classId = tied.map(match => match.registration.classId).sort().join(' / ');
      proposals.set(course.id, {registration:{...best.registration,classId}, rank:best.rank});
    }
  }

  // A timetable class may have several Moodle shells, including old terms.
  // Keep only a unique strongest match for each class.
  for (const [id, match] of proposals) {
    if ([...proposals].some(([otherId, other]) =>
      id !== otherId && match.registration.classId.split(' / ').some(classId => other.registration.classId.split(' / ').includes(classId)) &&
      other.rank >= match.rank)) {
      ambiguous.add(id);
    }
  }
  return new Map([...proposals].filter(([id]) => !ambiguous.has(id)).map(([id, match]) => [id, match.registration]));
}

/** Every enrolled page taught by the student's own teacher. Theory and lab of one subject often have a page each, and
 * both belong to the student. Code and teacher must still fit VTOP, and a page that names another term is left out. */
export function matchTeacherPages(courses:MoodleCourse[], registrations:TimetableRegistration[], semesterLabel?:string) {
  const matches=matchCourses(courses,registrations,true);
  const current=semesterLabel?termOf(semesterLabel):undefined;
  for(const course of courses){
    const term=termOf(course.fullname);
    if(matches.has(course.id)||(term&&current&&term!==current))continue;
    const own=matchCourses([course],registrations,true).get(course.id);
    if(own)matches.set(course.id,own);
  }
  return matches;
}
