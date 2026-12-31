"""The released Android app (pwa/catlas.apk) on an emulator, against the CATlas server and fictional portals.

Needs: npm run build, a booted google_apis emulator (API 33 or older, for `adb root`), openssl. Run by .github/workflows/android.yml.
"""
import hashlib, json, os, pathlib, re, subprocess, sys, time, urllib.request, xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = pathlib.Path(os.environ.get('E2E_SHOTS', '/tmp/android-shots')); OUT.mkdir(parents=True, exist_ok=True)
APP, SITE, PORTALS, PROXY = 'app.catlas.student', 3197, 8451, 8452
procs, report = [], []

def sh(*args, check=True, timeout=120):
    r = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
    if check and r.returncode: raise RuntimeError(f'{args}: {r.stdout}{r.stderr}')
    return r.stdout
adb = lambda *a, **k: sh('adb', *a, **k)
shell = lambda cmd, **k: adb('shell', cmd, **k)
def start(*args, **env):
    procs.append(subprocess.Popen([str(a) for a in args], cwd=ROOT, env={**os.environ, **env}, stdout=open(OUT/f'{len(procs)}.log', 'w'), stderr=subprocess.STDOUT))
shots = 0
def shot(name):
    global shots; shots += 1
    (OUT/f'{shots:02d}-{name}.png').write_bytes(subprocess.run(['adb', 'exec-out', 'screencap', '-p'], capture_output=True).stdout)
def ok(name, condition=True, detail=''):
    line = ('PASS ' if condition else 'FAIL ') + name + (f'  [{detail}]' if detail else '')
    print(line, flush=True); report.append(line)
    if not condition: raise AssertionError(line)

def nodes():
    shell('rm -f /sdcard/ui.xml', check=False)
    shell('uiautomator dump /sdcard/ui.xml', check=False, timeout=60)
    text = shell('cat /sdcard/ui.xml', check=False)
    try: return list(ET.fromstring(text[text.index('<?xml'):]).iter('node'))
    except (ValueError, ET.ParseError): return []
label = lambda n: ((n.get('text') or '') + ' ' + (n.get('content-desc') or '')).strip()
def find(pattern, among=None):
    for n in among if among is not None else nodes():
        if re.search(pattern, label(n)):
            x1, y1, x2, y2 = map(int, re.findall(r'-?\d+', n.get('bounds')))
            if x2 > x1 and y2 > y1: return n, (x1+x2)//2, (y1+y2)//2
def wait(pattern, seconds=60, gone=False):
    end = time.time() + seconds
    while time.time() < end:
        hit = find(pattern)
        if bool(hit) != gone: return hit or True
        time.sleep(.7)
    shot('timeout'); raise AssertionError(f'Timed out waiting for {pattern!r}; on screen: ' + ' | '.join(filter(None, map(label, nodes())))[:1500])
def tap(pattern, seconds=60):
    _, x, y = wait(pattern, seconds); shell(f'input tap {x} {y}'); time.sleep(1)
def until(check, what, seconds=60):
    end = time.time() + seconds
    while time.time() < end:
        value = check()
        if value: return value
        time.sleep(1)
    shot('timeout'); raise AssertionError('Timed out: ' + what)
def prefs():
    text = shell(f'cat /data/data/{APP}/shared_prefs/catlas.xml', check=False)
    try: return {n.get('name'): n.text or n.get('value') for n in ET.fromstring(text)}
    except ET.ParseError: return {}
portals = lambda: json.loads(prefs().get('portals') or '{}')
state = lambda s: portals().get(s, {}).get('state')
launch = lambda: shell(f'am start -W -n {APP}/.MainActivity')

try:
    work = OUT.parent/'android-work'; work.mkdir(exist_ok=True); real = work/'real'; real.touch()
    hosts = ['catalystcc.vercel.app', 'vtopcc.vit.ac.in', 'lms.vit.ac.in', 'vitolcc.vit.ac.in']
    (work/'leaf.ext').write_text('subjectAltName=' + ','.join('DNS:' + h for h in hosts) + '\nextendedKeyUsage=serverAuth\n')
    run = lambda *a: subprocess.run(a, cwd=work, check=True, capture_output=True)
    run('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '60', '-subj', '/CN=CATlas test CA', '-keyout', 'ca.key', '-out', 'ca.pem')
    run('openssl', 'req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=test', '-keyout', 'leaf.key', '-out', 'leaf.csr')
    run('openssl', 'x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '60', '-extfile', 'leaf.ext', '-out', 'leaf.pem')
    start('node', 'dist/server.js', PORT=str(SITE), NODE_ENV='test-e2e')
    start('node', 'tests/e2e/mock-portals.mjs', work/'leaf.pem', work/'leaf.key', PORTALS)
    start('node', 'tests/e2e/android-proxy.mjs', work/'leaf.pem', work/'leaf.key', PROXY, SITE, PORTALS, real)
    def up():
        try: return urllib.request.urlopen(f'http://localhost:{SITE}/api/v1/status').status == 200
        except OSError: return False
    until(up, 'CATlas server')

    # Trust the test CA on this emulator only. The app itself has no test switch.
    adb('root'); time.sleep(3); adb('wait-for-device')
    name = sh('openssl', 'x509', '-inform', 'PEM', '-subject_hash_old', '-noout', '-in', str(work/'ca.pem')).strip() + '.0'
    adb('push', str(work/'ca.pem'), '/data/local/tmp/' + name)
    shell(f'mkdir -p /data/local/tmp/ca && cp /system/etc/security/cacerts/* /data/local/tmp/ca/ && mount -t tmpfs tmpfs /system/etc/security/cacerts && '
          f'cp /data/local/tmp/ca/* /data/local/tmp/{name} /system/etc/security/cacerts/ && chmod 644 /system/etc/security/cacerts/* && chcon u:object_r:system_file:s0 /system/etc/security/cacerts/*')
    for key in ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale']: shell(f'settings put global {key} 0')
    shell(f'settings put global http_proxy 10.0.2.2:{PROXY}')
    adb('install', '-r', str(ROOT/'pwa'/'catlas.apk'))
    report.append('WebView: ' + (re.search(r'versionName=(\S+)', shell('dumpsys package com.google.android.webview')) or ['', '?'])[1])

    launch(); wait('Sync my schedule', 120); shot('start'); ok('the app opens on one clear button')
    tap('Sync my schedule')
    # The real VTOP page, once and without signing in. It cannot be reached from every network, so it is reported, not required.
    wait('Sign in to (VTOP|LMS)', 150); time.sleep(10); shot('real-vtop')
    report.append('INFO real VTOP: ' + json.dumps(portals().get('vtop')) + ' screen: ' + ' | '.join(filter(None, map(label, nodes())))[:600])
    direct = subprocess.run(['curl', '-sS', '-m', '25', '-o', '/dev/null', '-w', '%{http_code} verify=%{ssl_verify_result}', 'https://vtopcc.vit.ac.in/vtop/open/page'], capture_output=True, text=True)
    report.append('INFO real VTOP from this machine: ' + direct.stdout + ' ' + direct.stderr.strip())
    tap('Close and stop')
    until(lambda: state('vtop') in ('signed_out', 'failed'), 'closing the sign-in'); time.sleep(3); shot('closed')
    ok('closing the sign-in page stops the sync', not find('Sign in to (LMS|VITOL)'))
    real.unlink()

    tap('^Sync$'); wait('Sign in to VTOP', 90); shot('vtop-sign-in')
    tap('^Student$'); wait('^Submit$'); tap('^Submit$')
    until(lambda: state('vtop') == 'synced', 'VTOP to sync after sign-in', 90); ok('VTOP is read right after signing in', detail=json.dumps(portals()['vtop']))
    wait('Sign in to LMS', 60); shot('lms-sign-in'); tap('^Log in$')
    until(lambda: state('lms') == 'synced', 'LMS', 90); ok('LMS is read right after signing in', detail=json.dumps(portals()['lms']))
    wait('Sign in to VITOL', 60); tap('^Skip$')
    time.sleep(3)
    if find('^Allow$'): shot('permission'); tap('^Allow$')
    wait('Fictional Physics', 60); shot('home'); ok('exams show on the home screen')

    before = portals()['vtop']['syncedAt']
    tap('^Sync$'); until(lambda: portals()['vtop']['syncedAt'] > before and state('lms') == 'synced', 'second sync', 90); time.sleep(4)
    ok('the next sync is one tap: no sign-in page, and a skipped portal is not asked for again', not find('Sign in to')); shot('synced-again')

    tap('^More$'); tap('^Sources$'); wait('Your portals'); shot('sources'); tap('Sync VITOL')
    wait('Sign in to VITOL', 60); tap('^Log in$'); until(lambda: state('vitol') == 'synced', 'VITOL', 90); ok('a skipped portal can be connected later')

    shell('input keyevent 3'); time.sleep(3); shell(f'am force-stop {APP}'); launch(); wait('^Sync$', 60)
    before = portals()['vtop']['syncedAt']
    tap('^Sync$'); until(lambda: portals()['vtop']['syncedAt'] > before, 'sync after restart', 90); time.sleep(12)
    ok('portal sign-ins survive closing the app', all(state(s) == 'synced' for s in ['vtop', 'lms', 'vitol']) and not find('Sign in to'), json.dumps(portals()))

    planned = json.loads(prefs().get('reminderList') or '[]')
    ok('reminders are planned on the phone', len(planned) >= 5 and 'app.catlas.student' in shell('dumpsys alarm'), json.dumps(planned[:2]))
    tap('^More$'); tap('^Settings$'); wait('Reminders on this phone')
    for _ in range(4):
        if find('Send a test reminder'): break
        shell('input swipe 500 1500 500 700 300'); time.sleep(1)
    shot('settings'); tap('Send a test reminder'); until(lambda: 'Reminders work' in shell('dumpsys notification --noredact'), 'test notification', 20); ok('a test reminder arrives')

    shell('svc wifi disable; svc data disable'); time.sleep(3); shell(f'am force-stop {APP}'); launch()
    wait('Fictional Physics', 60); shot('offline'); ok('the saved schedule opens with no internet')
    shell('svc wifi enable; svc data enable'); time.sleep(8)

    # Move the clock to just past the first reminder. The app is closed, not force-stopped.
    launch(); wait('^Sync$', 60); shell('input keyevent 3'); time.sleep(2)
    first = min(json.loads(prefs()['reminderList']), key=lambda r: r['at'])
    before = portals()['lms']['syncedAt']
    shell('settings put global auto_time 0'); shell(f"date -u @{first['at']//1000 + 60}")
    until(lambda: first['title'] in shell('dumpsys notification --noredact'), 'reminder at its time', 240); ok('a real reminder arrives with the app closed', detail=first['title'] + ': ' + first['text'])
    shell('cmd statusbar expand-notifications'); time.sleep(3); shot('reminder'); shell('cmd statusbar collapse')
    shell(f'cmd jobscheduler run -f {APP} 1'); until(lambda: portals()['lms']['syncedAt'] > before + 3_000_000, 'background refresh', 150)
    ok('the background refresh reads signed-in portals without opening a page', not find('Sign in to'))

    launch(); tap('Log out of application'); until(lambda: 'token' not in prefs(), 'sign-out', 30); wait('Sync my schedule', 60)
    tap('Sync my schedule'); wait('Sign in to VTOP', 90); ok('signing out removes the portal sign-ins too'); shot('after-sign-out')
    ok('no crash was logged', 'FATAL EXCEPTION' not in shell(f'logcat -d -b crash', check=False))
except BaseException as error:
    report.append('ERROR ' + repr(error)[:3000]); shot('failure')
    print(report[-1]); code = 1
else: code = 0
finally:
    (OUT/'report.txt').write_text('\n'.join(report))
    (OUT/'logcat.txt').write_text(sh('adb', 'logcat', '-d', '-t', '3000', check=False))
    (OUT/'crash.txt').write_text(sh('adb', 'logcat', '-d', '-b', 'crash', check=False))
    for p in procs: p.kill()
sys.exit(code)
