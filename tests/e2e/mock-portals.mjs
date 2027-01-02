// Fictional VTOP, LMS and VITOL servers for the extension test. They reject anything a real portal would reject:
// missing cookies, a wrong CSRF token or session key, and requests that do not come from the portal's own origin.
import https from 'node:https';
import {readFileSync} from 'node:fs';

const [cert, key, port] = process.argv.slice(2);
const day = offset => new Date(Date.now() + 330 * 60000 + offset * 86400000);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const vtopDate = offset => { const d = day(offset); return `${String(d.getUTCDate()).padStart(2, '0')}-${MON[d.getUTCMonth()]}-${d.getUTCFullYear()}`; };
const SEM = 'CH20262705', CSRF = '11111111-2222-3333-4444-555555555555', SESSKEY = 'abc123XYZ9';
const semesters = `<select name="semesterSubId" id="semesterSubId"><option value="">--Choose--</option><option value="${SEM}">Winter Semester 2026-27</option><option value="CH20262701">Fall Semester 2026-27</option></select>`;
const shell = body => `<!doctype html><html><head><title>VTOP</title></head><body><input type="hidden" name="authorizedIDX" id="authorizedIDX" value="24TST0001"><input type="hidden" name="_csrf" value="${CSRF}"><p>Student Dashboard</p>${body}<a>Sign out</a></body></html>`;
const login = `<!doctype html><html><head><title>VIT Chennai - VTOP</title></head><body><form id="vtopLoginForm" action="/vtop/login" method="post"><input type="hidden" name="_csrf" value="x"><input name="username"><input type="password" name="password"><div class="g-recaptcha"></div><button>Submit</button></form></body></html>`;
const courses = [['CH1001', 'TEST1001', 'Fictional Physics', 'A1+TA1', 'IRIS EXAMPLE - SENSE'], ['CH1002', 'TEST1002', 'Imaginary Algebra', 'B1+TB1', 'OMAR SAMPLE - SAS']];
const log = [], logins = {vtop: [], lms: [], vitol: []};
const PASSWORD = 'fictional-secret';
let vtopRequests = 0, vtopPages = 0, lmsPassword = PASSWORD;

function vtop(req, res, url, body) {
  const signedIn = /(?:^|; )JSESSIONID=ok/.test(req.headers.cookie || '');
  const page = (html, status = 200, headers = {}) => { res.writeHead(status, {'Content-Type': 'text/html', ...headers}); res.end(html); };
  if (url.pathname === '/vtop/open/page') return page('<!doctype html><title>VTOP</title><h1>VTOP</h1><form id="stdForm" action="/vtop/prelogin/setup" method="post"><input type="hidden" name="_csrf" value="x"><input type="hidden" name="flag" value="VTOP"><button>Student</button></form>');
  if (url.pathname === '/vtop/prelogin/setup') return page('', 302, {Location: '/vtop/login'});
  if (url.pathname === '/vtop/login') {
    if (req.method === 'POST') { const sent = new URLSearchParams(body); logins.vtop.push(sent.get('username') === '24TST0001' && sent.get('password') === PASSWORD); }
    if (req.method === 'POST') return page('', 302, {'Set-Cookie': 'JSESSIONID=ok; Path=/; Secure; HttpOnly; SameSite=Lax', Location: '/vtop/content'});
    return page(login);
  }
  if (!signedIn) return page('', 302, {Location: '/vtop/login'});
  if (url.pathname === '/vtop/content') { vtopPages++; return page(shell('')); }
  if (req.method !== 'POST') return page('Not found', 404);
  vtopRequests++;
  const form = new URLSearchParams(body);
  // Spring rejects a foreign Origin before it looks at anything else.
  if (req.headers.origin !== 'https://vtopcc.vit.ac.in') { log.push('BAD_ORIGIN ' + req.headers.origin); return page('Invalid CORS request', 403); }
  if (form.get('_csrf') !== CSRF || form.get('authorizedID') !== '24TST0001') { log.push('BAD_CSRF ' + url.pathname); return page('Forbidden', 403); }
  switch (url.pathname) {
    // The VITOL password is out of date, as it is for a student who changed it.
    case '/vtop/proctor/viewStudentCredentials': return page(`<table><tr><th>Account</th><th>User Name</th><th>Default Credentials</th><th>URL</th></tr><tr><td>Moodle LMS</td><td>24TST0001</td><td>${PASSWORD}</td><td><a href="https://lms.vit.ac.in/">Open</a></td></tr><tr><td>VITOL</td><td>24TST0001</td><td>old-password</td><td><a href="https://vitolcc.vit.ac.in/">Open</a></td></tr></table>`);
    case '/vtop/academics/common/StudentTimeTableChn': case '/vtop/examinations/StudExamSchedule': return page(semesters);
    case '/vtop/get/dashboard/current/semester/course/details': return page('<div class="card-header">Current Semester Course Registration Details - WINSEM2026-27</div>');
    case '/vtop/processViewTimeTable': return page(`<table><tr><th>Class Nbr</th><th>Course</th><th>Course Title</th><th>Slot - Venue</th><th>Faculty Details</th></tr>${courses.map(([id, code, title, slot, faculty]) => `<tr><td>${id}</td><td>${code}</td><td>${title}</td><td>${slot}</td><td>${faculty}</td></tr>`).join('')}</table>`);
    case '/vtop/examinations/doSearchExamScheduleForStudent': return page(`<table class="customTable"><tr class="tableHeader">${['S.No.', 'Course Code', 'Course Title', 'Course Type', 'Class ID', 'Slot', 'Exam Date', 'Exam Session', 'Reporting Time', 'Exam Time', 'Venue', 'Seat Location', 'Seat No.'].map(h => `<td>${h}</td>`).join('')}</tr><tr class="tableContent"><td colspan="13">CAT1</td></tr>${courses.map(([id, code, title, slot], i) => `<tr class="tableContent">${[i + 1, code, title, 'TH', id, slot, vtopDate(6 + i * 2), 'FN', '09:15 AM', '09:30 AM - 11:00 AM', 'AB1-20' + i, 'R2C' + (i + 3), 41 + i].map(v => `<td>${v}</td>`).join('')}</tr>`).join('')}</table>`);
    case '/vtop/academics/common/CalendarPreview': return page(semesters + '<select name="classGroupId" id="classGroupId"><option value="ALL">General Semester</option><option value="WEI">Weekend Intra Semester</option></select>');
    case '/vtop/processViewCalendar': { const [, m, y] = form.get('calDate').split('-'); return page(`<h4>${m} ${y}</h4><table class="calendar-table"><tbody><tr><td><span>10</span><span>Instructional Day</span></td><td><span>14</span><span>Holiday</span><span>(Fictional Festival)</span></td></tr></tbody></table>`); }
  }
  return page('Not found', 404);
}

function moodle(req, res, url, body, host) {
  const lms = host === 'lms.vit.ac.in', type = lms ? 'assign' : 'quiz';
  const signedIn = /MoodleSession=ok/.test(req.headers.cookie || '');
  const page = (html, status = 200, headers = {}) => { res.writeHead(status, {'Content-Type': 'text/html', ...headers}); res.end(html); };
  if (url.pathname === '/login/index.php' && req.method === 'POST') {
    const sent = new URLSearchParams(body), right = sent.get('logintoken') === 't' && sent.get('username') === '24TST0001' && sent.get('password') === (lms ? lmsPassword : PASSWORD);
    logins[lms ? 'lms' : 'vitol'].push(right);
    if (right) return page('', 303, {'Set-Cookie': 'MoodleSession=ok; Path=/; Secure; HttpOnly', Location: '/my/'});
  }
  if (url.pathname === '/login/index.php') return page((req.method === 'POST' ? '<div id="loginerrormessage">Invalid login, please try again</div>' : '') + '<!doctype html><title>Log in</title><form action="/login/index.php" method="post"><input name="logintoken" value="t"><input name="username"><input type="password" name="password"><button>Log in</button></form>');
  if (url.pathname === '/signin-for-test') return page('', 302, {'Set-Cookie': 'MoodleSession=ok; Path=/; Secure; HttpOnly', Location: '/my/'});
  if (!signedIn) return page('', 303, {Location: '/login/index.php'});
  const wrap = (html, id = 'page-my-index') => `<!doctype html><html><head><script>M={};M.cfg = {"wwwroot":"https://${host}","sesskey":"${SESSKEY}","userId":4242};</script></head><body id="${id}">${html}</body></html>`;
  if (url.pathname === '/my/') return page(wrap('<h1>Dashboard</h1>'));
  const items = lms
    ? [[501, 71, 'TEST1001 Fictional Physics', 'Digital Assignment 1', 2], [502, 72, 'TEST1002 Imaginary Algebra', 'Problem set 2', 4], [503, 99, 'Skill Course (not in VTOP)', 'Reflection note', 9]]
    : [[601, 81, 'TEST1001 Fictional Physics WINTER SEMESTER - 2026–2027', 'Week 1 quiz', 1]];
  if (url.pathname === '/lib/ajax/service.php') {
    if (url.searchParams.get('sesskey') !== SESSKEY) { log.push('BAD_SESSKEY'); return page(JSON.stringify([{error: true, exception: {errorcode: 'invalidsesskey'}}])); }
    const [call] = JSON.parse(body);
    if (call.methodname === 'core_calendar_get_action_events_by_timesort') return page(JSON.stringify([{error: false, data: {events: items.map(([id, course, full, name, d]) => ({id, name: name + ' is due', component: 'mod_' + type, modulename: type, eventtype: lms ? 'due' : 'close', timestart: Math.floor(Date.now() / 1000) + d * 86400, course: {id: course, fullname: full, shortname: full.split(' ')[0]}, url: `https://${host}/mod/${type}/view.php?id=${id}`, action: {url: `https://${host}/mod/${type}/view.php?id=${id}`}})), firstid: 1, lastid: 2}}]));
    if (call.methodname === 'core_course_get_enrolled_courses_by_timeline_classification') return page(JSON.stringify([{error: false, data: {courses: [...new Map(items.map(i => [i[1], {id: i[1], fullname: i[2], shortname: i[2].split(' ')[0]}])).values()], nextoffset: 50}}]));
  }
  if (url.pathname === '/course/info.php') { const id = Number(url.searchParams.get('id')); return page(wrap(`<div class="teachers"><ul><li>Teacher: ${id % 10 === 1 ? 'Iris Example' : 'Omar Sample'}</li></ul></div>`)); }
  if (url.pathname === `/mod/${type}/view.php`) {
    const item = items.find(i => String(i[0]) === url.searchParams.get('id'));
    const due = new Date(Date.now() + item[4] * 86400000 + 330 * 60000);
    return page(wrap(`<ol class="breadcrumb"><li><a href="https://${host}/course/view.php?id=${item[1]}">${item[2]}</a></li></ol><h1>${item[3]}</h1><div class="activity-dates"><div><strong>${lms ? 'Due' : 'Closes'}:</strong> ${due.getUTCDate()} ${MON[due.getUTCMonth()]} ${due.getUTCFullYear()}, 11:59 PM</div></div>${lms ? `<table class="submissionstatustable"><tr><th>Submission status</th><td>${item[0] === 502 ? 'Submitted for grading' : 'No submission'}</td></tr></table>` : ''}`, `page-mod-${type}-view`));
  }
  if (url.pathname === '/course/view.php') return page(wrap('<ul></ul>'));
  return page('Not found', 404);
}

https.createServer({cert: readFileSync(cert), key: readFileSync(key)}, (req, res) => {
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    const host = (req.headers.host || '').split(':')[0], url = new URL(req.url, 'https://' + host);
    if (url.pathname === '/__log') { res.end(JSON.stringify({log, logins, vtopRequests, vtopPages})); return; }
    // The student changes the LMS password on LMS. VTOP goes on publishing the old one.
    if (url.pathname === '/__lms-password') { lmsPassword = url.searchParams.get('to'); res.end(); return; }
    if (host === 'vtopcc.vit.ac.in') vtop(req, res, url, body); else moodle(req, res, url, body, host);
  });
}).listen(Number(port), '127.0.0.1', () => console.log('mock portals ready'));
