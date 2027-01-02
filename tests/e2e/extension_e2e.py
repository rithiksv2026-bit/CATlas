"""Real Chromium + the built extension + the CATlas server, against fictional portals. No university system is contacted.

Run: npm run test:extension   (needs Python Playwright, a Chromium build and openssl)
"""
import glob, json, os, pathlib, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
PORT, TLS = 3199, 8449
SITE = f'http://localhost:{PORT}'
shots = pathlib.Path(os.environ['E2E_SHOTS']) if os.environ.get('E2E_SHOTS') else None
work = pathlib.Path(tempfile.mkdtemp())
procs = []

def start(*args, **env):
    p = subprocess.Popen(args, cwd=ROOT, env={**os.environ, **env}, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    procs.append(p)
    return p

def wait_for(check, seconds=60, what='condition'):
    end = time.time() + seconds
    while time.time() < end:
        try:
            value = check()
            if value: return value
        except Exception: pass
        time.sleep(0.25)
    raise AssertionError('Timed out: ' + what)

def ok(name, condition, detail=''):
    print(('PASS ' if condition else 'FAIL ') + name + (f'  {detail}' if detail else ''))
    if not condition: raise SystemExit(1)

try:
    subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=mock', '-keyout', work/'k.pem', '-out', work/'c.pem'], check=True, capture_output=True)
    start('node', 'tests/e2e/mock-portals.mjs', str(work/'c.pem'), str(work/'k.pem'), str(TLS))
    start('node', 'dist/server.js', PORT=str(PORT), NODE_ENV='test-e2e')
    wait_for(lambda: urllib.request.urlopen(SITE + '/api/v1/status').status == 200, what='server')
    subprocess.run(['node', 'scripts/build-extension.mjs'], cwd=ROOT, check=True, capture_output=True,
                   env={**os.environ, 'CATLAS_API': SITE, 'CATLAS_ORIGINS': SITE, 'CATLAS_EXTENSION_OUT': 'dist-e2e'})
    ext = str(ROOT/'extension'/'dist-e2e')
    chrome = os.environ.get('CHROMIUM') or next(iter(sorted(glob.glob('/opt/pw-browsers/chromium-*/chrome-linux*/chrome') + glob.glob(os.path.expandvars(r'%LOCALAPPDATA%\\ms-playwright\\chromium-*\\chrome-win64\\chrome.exe')))), None)
    rules = ','.join(f'MAP {h} 127.0.0.1:{TLS}' for h in ['vtopcc.vit.ac.in', 'lms.vit.ac.in', 'vitolcc.vit.ac.in'])
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(str(work/'profile'), executable_path=chrome, headless=False, viewport={'width': 1280, 'height': 860},
            args=['--headless=new', f'--disable-extensions-except={ext}', f'--load-extension={ext}', f'--host-resolver-rules={rules}', '--ignore-certificate-errors', '--no-proxy-server'])
        worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
        ext_id = worker.url.split('/')[2]
        portals = lambda: worker.evaluate('chrome.storage.local.get("portals").then(x=>x.portals||{})')
        site = ctx.new_page()
        site.goto(SITE + '/')
        ok('the site can see that the extension is installed', bool(site.evaluate('document.documentElement.dataset.catlasConnect')))

        # A brand-new student with no VTOP sign-in at all.
        ok('a private workspace starts without VTOP', site.evaluate("fetch('/api/v1/workspaces',{method:'POST'}).then(r=>r.json())")['created'])
        code = site.evaluate("fetch('/api/v1/companion/pairing',{method:'POST',headers:{'Content-Type':'application/json'},body:'{\"kind\":\"extension\"}'}).then(r=>r.json())")['code']
        site.evaluate("code=>window.postMessage({to:'catlas-connect',type:'pair',code},location.origin)", code)
        wait_for(lambda: worker.evaluate('chrome.storage.local.get("token").then(x=>!!x.token)'), what='pairing')
        ok('one click links the browser', True)
        # Sign-ins that come from VTOP by themselves are covered in saved-logins.mjs. Adding one below turns them on again.
        worker.evaluate('chrome.storage.local.set({autofillOff:true})')
        wait_for(lambda: all(portals().get(s, {}).get('state') == 'signed_out' for s in ['vtop', 'lms', 'vitol']), what='signed-out states')
        ok('signed-out portals are reported as signed out, not as errors', True)
        for page in ctx.pages:
            if page is not site and 'vit.ac.in' in page.url: page.close()

        # The student signs in on the official pages, including the one with reCAPTCHA. The extension only watches.
        vtop = ctx.new_page(); vtop.goto('https://vtopcc.vit.ac.in/vtop/login')
        ok('VTOP is showing the reCAPTCHA form that the old app could not handle', vtop.locator('.g-recaptcha').count() == 1)
        vtop.click('button')
        wait_for(lambda: portals().get('vtop', {}).get('state') in ('synced', 'partial', 'failed'), what='VTOP sync')
        ok('VTOP syncs right after sign-in', portals()['vtop']['state'] == 'synced', json.dumps(portals()['vtop']))
        for host, source in [('lms.vit.ac.in', 'lms'), ('vitolcc.vit.ac.in', 'vitol')]:
            tab = ctx.new_page(); tab.goto(f'https://{host}/signin-for-test')
            wait_for(lambda: portals().get(source, {}).get('state') in ('synced', 'partial', 'failed'), what=source)
            ok(f'{source.upper()} syncs right after sign-in', portals()[source]['state'] == 'synced', json.dumps(portals()[source]))

        data = site.evaluate("fetch('/api/v1/workspace').then(r=>r.json())")
        by = lambda s: [e for e in data['events'] if e['origin'] == s]
        ok('2 exams arrive with seats', len(by('vtop')) == 2 and all(e.get('seatNo') and e.get('venue') for e in by('vtop')))
        ok('only assignments of timetable courses are listed', len(by('lms')) == 2 and all(e.get('semesterVerification') == 'verified' for e in by('lms')))
        ok('a course that VTOP does not list waits for a decision', [(r['reason'], len(r['items'])) for r in data['review']] == [('not_in_timetable', 1)], json.dumps(data['review']))
        ok('a submitted assignment is marked complete', [e['status'] for e in by('lms') if 'Problem' in e['title']] == ['completed'])
        ok('the quiz from a "2026–2027" course arrives', len(by('vitol')) == 1)
        ok('the academic calendar arrives', len(data['academicCalendar']) > 5, str(len(data['academicCalendar'])))
        ok('source status is live', data['statusReports']['vtop']['status'] == 'live_synced' and data['statusReports']['vtop']['connectionMethod'] == 'companion')
        raw = json.dumps(data)
        ok('no account number, token or key reached the server', '24TST0001' not in raw and '11111111-2222' not in raw and 'abc123XYZ9' not in raw)
        token_seen = vtop.evaluate("document.documentElement.outerHTML.includes('cat_')")
        ok('the device token is not exposed to portal pages', not token_seen)

        # Sync now from the CATlas page, with no portal tab open: background tabs open, read and close.
        for page in list(ctx.pages):
            if 'vit.ac.in' in page.url: page.close()
        before = {s: portals()[s]['at'] for s in portals()}
        site.evaluate("window.postMessage({to:'catlas-connect',type:'sync'},location.origin)")
        wait_for(lambda: all(portals()[s]['at'] > before[s] and portals()[s]['state'] in ('synced', 'partial') for s in before), what='sync now')
        wait_for(lambda: not [x for x in ctx.pages if 'vit.ac.in' in x.url], 10, 'tabs to close')
        ok('Sync now refreshes all three portals and closes its tabs', True)
        again = site.evaluate("fetch('/api/v1/workspace').then(r=>r.json())")
        ok('syncing again creates no duplicates', len(again['events']) == len(data['events']))

        # Someone else signs in to LMS in this browser: their work must not reach the linked student.
        own_accounts = worker.evaluate("chrome.storage.local.get('accounts').then(x=>x.accounts)")
        ok('the extension keeps only fingerprints of the portal accounts', sorted(own_accounts) == ['lms', 'vitolcc.vit.ac.in', 'vtop'] and all(len(x) == 64 for x in own_accounts.values()), json.dumps(own_accounts))
        worker.evaluate("a=>chrome.storage.local.set({accounts:{...a,lms:'another student'}})", own_accounts)
        uploads = []; ctx.on('request', lambda r: uploads.append(r.post_data or '') if r.url.endswith('/companion/ingest') else None)
        site.evaluate("window.postMessage({to:'catlas-connect',type:'sync'},location.origin)")
        wait_for(lambda: portals()['lms']['state'] == 'failed' and 'Another LMS account' in portals()['lms'].get('message', ''), 60, 'refusing another account')
        ok('another student\'s portal account is refused and reported', not [x for x in uploads if '"source":"lms"' in x])
        worker.evaluate('a=>chrome.storage.local.set({accounts:a})', own_accounts)
        wait_for(lambda: not [x for x in ctx.pages if 'vit.ac.in' in x.url] and all(portals()[s]['state'] != 'reading' for s in portals()), 60, 'that sync to end')

        # The timer: portals go stale, no portal tab is open, and none may be opened.
        worker.evaluate("chrome.storage.local.get('portals').then(({portals})=>{for(const p of Object.values(portals))p.syncedAt=1;return chrome.storage.local.set({portals})})")
        opened = []; ctx.on('page', lambda x: opened.append(x.url))
        worker.evaluate("chrome.alarms.create('refresh',{when:Date.now()})")
        wait_for(lambda: all(portals()[s]['syncedAt'] > 1 and portals()[s]['state'] == 'synced' for s in ['lms', 'vitol']), 90, 'timed refresh')
        ok('LMS and VITOL refresh on a timer without opening a tab', not opened, str(opened))

        popup = ctx.new_page(); popup.set_viewport_size({'width': 340, 'height': 520}); popup.goto(f'chrome-extension://{ext_id}/popup.html')
        popup.wait_for_selector('#portals li')
        ok('the popup shows all three portals', popup.locator('#portals li').count() == 3)
        if shots: popup.screenshot(path=str(shots/'popup.png'))

        # Saved sign-ins: the student saves a login once, then only answers the CAPTCHA.
        import ssl
        ctx_ssl = ssl.create_default_context(cafile=str(work/'c.pem')); ctx_ssl.check_hostname = False
        portal_log = lambda: json.load(urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPSHandler(context=ctx_ssl)).open(f'https://127.0.0.1:{TLS}/__log'))
        # portals() also lets Playwright notice new tabs.
        vtop_tabs = lambda: portals() and [x for x in ctx.pages if x.url.startswith('https://vtopcc.vit.ac.in/vtop/login')]
        def signed_out_sync():
            for page in list(ctx.pages):
                if 'vit.ac.in' in page.url: page.close()
            ctx.clear_cookies(domain='vtopcc.vit.ac.in'); ctx.clear_cookies(domain='lms.vit.ac.in'); ctx.clear_cookies(domain='vitolcc.vit.ac.in')
        signed_out_sync()
        popup.fill('#login-name', '24TST0001'); popup.fill('#login-password', 'fictional-secret'); popup.click('#vault-form button[type=submit]')
        popup.wait_for_selector('#vault-open:not([hidden])')
        ok('the popup forgets the password after saving it', popup.input_value('#login-password') == '')
        wait_for(vtop_tabs, what='the VTOP sign-in form')
        form = vtop_tabs()[0]
        wait_for(lambda: form.input_value('input[name=password]') == 'fictional-secret', what='autofill')
        ok('VTOP opens on the student form with the sign-in filled in', form.input_value('input[name=username]') == '24TST0001')
        form.wait_for_timeout(1500)
        ok('CATlas waits for the CAPTCHA and never submits', portal_log()['logins']['vtop'][1:] == [] and form.url.endswith('/vtop/login'), json.dumps(portal_log()['logins']))
        form.click('button')
        wait_for(lambda: portals()['lms']['state'] == 'synced' and portals()['vitol']['state'] == 'signed_out' and 'did not accept' in portals()['vitol'].get('message', ''), 90, 'LMS signing in by itself, and the refused VITOL password')
        ok('after the CAPTCHA, LMS signs in by itself with the account that VTOP publishes', portal_log()['logins']['lms'] == [True])
        ok('a refused password is reported', True)
        site.evaluate("window.postMessage({to:'catlas-connect',type:'sync'},location.origin)")
        before = portals()['lms']['at']; wait_for(lambda: portals()['lms']['at'] > before and portals()['lms']['state'] == 'synced' and portals()['vitol']['state'] == 'signed_out', 90, 'second sync')
        ok('a refused password is not tried again', portal_log()['logins']['vitol'] == [False], json.dumps(portal_log()['logins']))
        stored = worker.evaluate("Promise.all([chrome.storage.local.get(null),chrome.storage.session.get(null)]).then(x=>JSON.stringify(x))")
        ok('no password is in extension storage', 'fictional-secret' not in stored and 'old-password' not in stored)
        ok('CATlas is told only that a sign-in exists', site.evaluate("new Promise(r=>{addEventListener('message',e=>{if(e.data?.type==='status')r(JSON.stringify(e.data))});postMessage({to:'catlas-connect',type:'status'},location.origin)})").find('24TST0001') == -1)
        if shots: popup.screenshot(path=str(shots/'popup-saved.png'), full_page=True)
        popup.click('#pin-toggle'); popup.fill('#new-pin', '482913'); popup.click('#pin-form button[type=submit]'); popup.wait_for_selector('#vault-open:not([hidden])')
        popup.click('#vault-lock'); popup.wait_for_selector('#vault-unlock:not([hidden])')
        signed_out_sync()
        site.evaluate("window.postMessage({to:'catlas-connect',type:'sync'},location.origin)")
        wait_for(vtop_tabs, what='the VTOP form while locked'); locked = vtop_tabs()[0]; locked.wait_for_timeout(1500)
        ok('nothing is filled in while the PIN lock is on', locked.input_value('input[name=password]') == '')
        popup.fill('#pin', '000000'); popup.click('#vault-unlock button[type=submit]'); popup.wait_for_selector('text=That PIN is not correct')
        popup.fill('#pin', '482913'); popup.click('#vault-unlock button[type=submit]'); popup.wait_for_selector('#vault-open:not([hidden])')
        wait_for(lambda: vtop_tabs() and vtop_tabs()[0].input_value('input[name=password]') == 'fictional-secret', what='autofill after the PIN')
        ok('the right PIN fills in the waiting form', True)
        vtop_tabs()[0].click('button')
        wait_for(lambda: portals()['vtop']['state'] == 'synced' and portals()['lms']['state'] == 'synced', 90, 'sync after the PIN')

        # Open the same workspace on a phone.
        phone_code = site.evaluate("fetch('/api/v1/companion/pairing',{method:'POST',headers:{'Content-Type':'application/json'},body:'{\"kind\":\"phone\"}'}).then(r=>r.json())")['code']
        phone = p.chromium.launch(executable_path=chrome, args=['--headless=new', '--no-proxy-server'], headless=False).new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2).new_page()
        phone.goto(SITE + '/')
        link = "code=>fetch('/api/v1/companion/link',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code})}).then(r=>r.status)"
        ok('a phone opens the same workspace with a code', phone.evaluate(link, phone_code) == 200)
        ok('the phone sees the same events', len(phone.evaluate("fetch('/api/v1/workspace').then(r=>r.json())")['events']) == len(data['events']))
        # A student with only a phone: sign in to VTOP (reCAPTCHA form) in the phone browser, then tap the bookmark.
        solo = p.chromium.launch(executable_path=chrome, headless=False, args=['--headless=new', f'--host-resolver-rules={rules}', '--ignore-certificate-errors', '--no-proxy-server', '--disable-features=BlockInsecurePrivateNetworkRequests,LocalNetworkAccessChecks'])
        own = solo.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
        home = own.new_page(); home.goto(SITE + '/')
        home.evaluate("fetch('/api/v1/workspaces',{method:'POST'})"); home.wait_for_timeout(300); home.goto(SITE + '/sources')
        home.click('text=Make my bookmark'); address = home.input_value('#bookmark-address')
        ok('the bookmark steps fit a phone screen', home.evaluate('document.documentElement.scrollWidth<=innerWidth'))
        if shots: home.locator('main').screenshot(path=str(shots/'phone-bookmark.png'))
        portal = own.new_page(); portal.goto('https://vtopcc.vit.ac.in/vtop/login')
        tap = lambda: portal.evaluate('code=>{(0,eval)(code)}', address.removeprefix('javascript:'))
        tap(); portal.wait_for_selector('text=Sign in to VTOP on this page first')
        ok('the bookmark asks for a sign-in when there is none', True)
        portal.click('button:has-text("Submit")'); portal.wait_for_url('**/vtop/content'); tap()
        portal.wait_for_selector('text=Saved 2 exams from VTOP', timeout=60000)
        ok('a phone alone reads VTOP after reCAPTCHA', True)
        if shots: portal.screenshot(path=str(shots/'phone-vtop.png'))
        portal.goto('https://lms.vit.ac.in/signin-for-test'); tap(); portal.wait_for_selector('text=Saved 3 assignments from LMS', timeout=60000)
        solo_events = home.evaluate("fetch('/api/v1/workspace').then(r=>r.json())")['events']
        ok('the phone-only schedule has exams and matched assignments', len(solo_events) == 4 and sum(e.get('semesterVerification') == 'verified' for e in solo_events) == 2)
        solo.close()

        ok('a used code does not work again', phone.evaluate(link, phone_code) == 410)
        for route in ['dashboard', 'sources', 'calendar', 'settings']:
            phone.goto(f'{SITE}/{route}'); phone.wait_for_timeout(500)
            ok(f'{route} fits a phone screen', phone.evaluate('document.documentElement.scrollWidth<=innerWidth'), str(phone.evaluate('[document.documentElement.scrollWidth,innerWidth]')))
        if shots:
            for name, page in [('desktop', site), ('phone', phone)]:
                for route in ['dashboard', 'sources', 'exams', 'calendar', 'assignments']:
                    page.goto(f'{SITE}/{route}'); page.wait_for_timeout(900)
                    page.screenshot(path=str(shots/f'{name}-{route}.png'), full_page=True)

        devices = site.evaluate("fetch('/api/v1/companion/devices').then(r=>r.json())")['devices']
        site.evaluate("id=>fetch('/api/v1/companion/devices/'+id,{method:'DELETE'})", devices[0]['id'])
        site.evaluate("window.postMessage({to:'catlas-connect',type:'sync'},location.origin)")
        wait_for(lambda: not worker.evaluate('chrome.storage.local.get("token").then(x=>!!x.token)'), what='revocation')
        ok('removing a browser in CATlas revokes its access', True)
        wait_for(lambda: worker.evaluate("new Promise(r=>{const q=indexedDB.open('catlas-vault');q.onsuccess=()=>{const c=q.result.transaction('vault').objectStore('vault').count();c.onsuccess=()=>{q.result.close();r(c.result===0)}}})"), 20, 'vault wipe')
        ok('and deletes the sign-ins saved there', True)
        portal_log = portal_log()
        ok('the portals saw no bad origin, CSRF token or session key', portal_log['log'] == [], json.dumps(portal_log))
        ok('repeat syncs stay light on VTOP', portal_log['vtopRequests'] < 200, str(portal_log['vtopRequests']))
        ctx.close()
    print('ALL PASSED')
finally:
    for proc in procs: proc.terminate()
