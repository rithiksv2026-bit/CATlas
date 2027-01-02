// Real Chromium + the built extension + the CATlas server, against fictional portals. No university system is contacted.
// Covers staying signed in to VTOP, and LMS and VITOL sign-ins that come from VTOP or from the student.
//
// Run: npm run build && PLAYWRIGHT=/path/to/node_modules/playwright node tests/e2e/saved-logins.mjs   (also needs openssl)
import {execFileSync, spawn} from 'node:child_process';
import https from 'node:https';
import {createRequire} from 'node:module';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const PORT = 3197, TLS = 8447, SITE = `http://localhost:${PORT}`, OLD = 'fictional-secret', NEW = 'fictional-new-secret';
const work = mkdtempSync(path.join(tmpdir(), 'catlas-e2e-')), children = [];
const start = (args, env = {}) => children.push(spawn('node', args, {cwd: root, env: {...process.env, ...env}, stdio: 'ignore'}));
async function until(check, what, seconds = 30) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
    try { const value = await check(); if (value) return value; } catch { /* Not ready yet. */ }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error('Timed out: ' + what);
}
let passed = 0;
const began = Date.now();
function ok(name, condition, detail = '') {
  console.log(`${condition ? 'PASS' : 'FAIL'} ${Math.round((Date.now() - began) / 1000)}s ${name}${condition ? '' : '  ' + detail}`);
  if (!condition) throw new Error(name);
  passed++;
}
const portal = address => new Promise((resolve, reject) => https.get({host: '127.0.0.1', port: TLS, path: address, rejectUnauthorized: false}, response => {
  let body = ''; response.on('data', chunk => { body += chunk; }).on('end', () => resolve(body));
}).on('error', reject));
const log = async () => JSON.parse(await portal('/__log'));

let context;
try {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=mock', '-keyout', path.join(work, 'k.pem'), '-out', path.join(work, 'c.pem')], {stdio: 'ignore', env: {...process.env, MSYS_NO_PATHCONV: '1'}});
  start(['tests/e2e/mock-portals.mjs', path.join(work, 'c.pem'), path.join(work, 'k.pem'), String(TLS)]);
  start(['dist/server.js'], {PORT: String(PORT), NODE_ENV: 'test-e2e'});
  execFileSync('node', ['scripts/build-extension.mjs'], {cwd: root, env: {...process.env, CATLAS_API: SITE, CATLAS_ORIGINS: SITE, CATLAS_EXTENSION_OUT: 'dist-e2e'}});
  await until(async () => (await fetch(SITE + '/api/v1/status')).ok && await log(), 'servers');
  const extension = path.join(root, 'extension', 'dist-e2e');
  const rules = ['vtopcc.vit.ac.in', 'lms.vit.ac.in', 'vitolcc.vit.ac.in'].map(host => `MAP ${host} 127.0.0.1:${TLS}`).join(',');
  context = await chromium.launchPersistentContext(path.join(work, 'profile'), {headless: false, ...(process.env.CHROMIUM ? {executablePath: process.env.CHROMIUM} : {}),
    args: ['--headless=new', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`, `--host-resolver-rules=${rules}`, '--ignore-certificate-errors', '--no-proxy-server']});
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const portals = () => worker.evaluate(() => chrome.storage.local.get('portals').then(x => x.portals ?? {}));
  const session = () => worker.evaluate(() => chrome.storage.session.get(null));
  const state = async (source, ...wanted) => wanted.includes((await portals())[source]?.state);
  const awake = () => worker.evaluate(() => chrome.alarms.create('awake', {when: Date.now()}));
  const closePortals = async () => { for (const tab of context.pages()) if (tab.url().includes('vit.ac.in')) await tab.close(); };
  const popup = await context.newPage();
  const savedRow = async name => { await popup.goto(`chrome-extension://${worker.url().split('/')[2]}/popup.html`); await popup.waitForSelector('#portals li'); await popup.waitForTimeout(300); return (await popup.locator('#logins li', {hasText: name}).count()) ? popup.locator('#logins li', {hasText: name}).innerText() : ''; };
  const signIn = async (tab, password) => { await tab.fill('input[name=username]', '24TST0001'); await tab.fill('input[name=password]', password); await tab.click('button'); };
  const openSignIn = async host => { const tab = await context.newPage(); await tab.goto(`https://${host}/my/`); await tab.waitForURL('**/login/index.php'); return tab; };
  const outdated = tab => tab.waitForSelector('[data-catlas=outdated]', {timeout: 10_000});

  const site = await context.newPage();
  await site.goto(SITE);
  const code = await site.evaluate(async () => {
    await fetch('/api/v1/workspaces', {method: 'POST'});
    return (await (await fetch('/api/v1/companion/pairing', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{"kind":"extension"}'})).json()).code;
  });
  await site.evaluate(value => window.postMessage({to: 'catlas-connect', type: 'pair', code: value}, location.origin), code);
  await until(async () => await state('vtop', 'signed_out') && await state('lms', 'signed_out') && await state('vitol', 'signed_out'), 'the first, signed-out sync');
  await closePortals();

  // The student signs in to VTOP only.
  const vtop = await context.newPage();
  await vtop.goto('https://vtopcc.vit.ac.in/vtop/login');
  ok('VTOP is not contacted in the background while its sign-in form is open', !(await session()).vtopUsed);
  await vtop.click('button');
  await until(async () => await state('lms', 'synced') && (await log()).logins.vitol.length, 'LMS signing in with the account from VTOP', 60);
  ok('LMS signs in with the account on VTOP\'s credentials page', (await log()).logins.lms.join() === 'true');
  ok('the popup says where the LMS sign-in came from', /24TST0001 \(from VTOP\)/.test(await savedRow('LMS')));

  // Staying signed in to VTOP, with its tab closed.
  await until(async () => (await session()).vtopUsed, 'the VTOP visit');
  await closePortals();
  let pages = (await log()).vtopPages;
  await awake();
  await until(async () => (await log()).vtopPages > pages, 'the keep-awake visit', 45);
  ok('VTOP is kept awake without a tab', !context.pages().some(tab => tab.url().includes('vtopcc')));
  const used = (await session()).vtopUsed;
  await worker.evaluate(() => chrome.storage.session.set({vtopUsed: Date.now() - 9 * 60 * 60_000}));
  pages = (await log()).vtopPages; await awake();
  await until(async () => !(await session()).vtopUsed, 'the end of the working day', 45);
  ok('it stops a working day after the last visit', (await log()).vtopPages === pages);
  await worker.evaluate(value => chrome.storage.session.set({vtopUsed: value}), used);
  await context.clearCookies({domain: 'vtopcc.vit.ac.in'}); await awake();
  await until(async () => !(await session()).vtopUsed, 'noticing that VTOP ended the session', 45);
  ok('a session that VTOP ended stays ended', (await log()).logins.vtop.length === 1);

  // VTOP publishes an outdated VITOL password.
  let tab = await openSignIn('vitolcc.vit.ac.in');
  await outdated(tab);
  ok('an outdated password is explained and not filled in', await tab.inputValue('input[name=password]') === '');
  if (process.env.E2E_SHOTS) await tab.screenshot({path: path.join(process.env.E2E_SHOTS, 'outdated.png')});
  await signIn(tab, OLD); await tab.waitForURL('**/my/');
  await until(async () => /24TST0001/.test(await savedRow('VITOL')) && !/from VTOP/.test(await savedRow('VITOL')), 'remembering the VITOL password');
  ok('the password that worked replaces the one from VTOP', true);

  // The student changes the LMS password.
  await closePortals(); await context.clearCookies({domain: 'lms.vit.ac.in'});
  tab = await openSignIn('lms.vit.ac.in');
  await until(async () => await tab.inputValue('input[name=password]') === OLD, 'LMS autofill');
  ok('the LMS link opens with the sign-in filled in', await tab.inputValue('input[name=username]') === '24TST0001');
  ok('the student presses the button', tab.url().endsWith('/login/index.php'));
  await portal('/__lms-password?to=' + NEW);
  await tab.click('button'); await outdated(tab);
  ok('after a password change, CATlas says so', await tab.inputValue('input[name=password]') === '');
  await signIn(tab, 'a-typing-mistake'); await tab.waitForLoadState(); await outdated(tab);
  ok('a wrong password is not remembered', /from VTOP/.test(await savedRow('LMS')));
  await signIn(tab, NEW); await tab.waitForURL('**/my/');
  await until(async () => !/from VTOP/.test(await savedRow('LMS')), 'remembering the new LMS password');
  ok('nothing typed stays in extension storage', !JSON.stringify([await session(), await worker.evaluate(() => chrome.storage.local.get(null))]).includes(NEW));

  // VTOP still publishes the old one.
  await closePortals(); await context.clearCookies({domain: 'lms.vit.ac.in'});
  await worker.evaluate(() => chrome.storage.local.set({rejected: ['lms']}));
  const again = await context.newPage(); await again.goto('https://vtopcc.vit.ac.in/vtop/login');
  const synced = (await portals()).vtop?.syncedAt ?? 0;
  await worker.evaluate(() => chrome.storage.local.get('portals').then(({portals: all}) => chrome.storage.local.set({portals: {...all, vtop: {...all.vtop, state: 'signed_out'}}})));
  await again.click('button');
  await until(async () => (await portals()).vtop.syncedAt > synced, 'another VTOP read', 60);
  ok('VTOP\'s old password never replaces the student\'s', !/from VTOP/.test(await savedRow('LMS')));
  await worker.evaluate(() => chrome.storage.local.set({rejected: []}));
  await until(async () => !await state('lms', 'reading'), 'the sync to end', 60);
  await context.clearCookies({domain: 'lms.vit.ac.in'});
  tab = await openSignIn('lms.vit.ac.in');
  await until(async () => await tab.inputValue('input[name=password]') === NEW, 'autofill with the new password');
  ok('the new password is filled in from now on', true);

  // Deleting means deleting.
  await savedRow('LMS'); await popup.click('#vault-forget'); await popup.waitForSelector('#vault-form:not([hidden])');
  await tab.reload(); await tab.waitForTimeout(800);
  ok('nothing is filled in after Delete all', await tab.inputValue('input[name=password]') === '');
  await signIn(tab, NEW); await tab.waitForURL('**/my/'); await tab.waitForTimeout(800);
  ok('nothing is saved again after Delete all', !/24TST0001/.test(await savedRow('LMS')));
  await savedRow('LMS'); await popup.click('#unlink');
  await until(async () => !Object.keys(await worker.evaluate(() => chrome.storage.local.get(null))).length, 'unlinking');
  ok('unlinking leaves nothing behind, also in memory', !Object.keys(await session()).some(key => ['typed', 'vtopUsed', 'pinKey'].includes(key)));
  console.log(`\n${passed} checks passed`);
} finally {
  await context?.close();
  for (const child of children) child.kill();
}
