// @vitest-environment happy-dom
import React from 'react';
import {act, cleanup, render, screen, waitFor} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {AppProvider, useApp} from '../../src/ui/context/AppContext.js';

let app: ReturnType<typeof useApp>;
function Probe() { app = useApp(); return <p>{app.currentUser?.studentId ?? 'nobody'} {app.dailySync.enabled ? 'on' : 'off'}</p>; }
let clock: number, lastSync: string | undefined, enabled: boolean, syncs: number, vtopSignedOut: boolean, student = 0;
const report = () => ({isConfigured: !vtopSignedOut, status: vtopSignedOut ? 'auth_required' : 'live_synced', lastSuccessfulSyncAt: lastSync});
beforeEach(() => {
  clock = Date.parse('2027-01-05T08:00:00+05:30'); lastSync = '2027-01-04T10:00:00+05:30'; enabled = true; syncs = 0; vtopSignedOut = false; student++;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/classrooms') return Response.json({rooms: [], personalEvents: []});
    if (path === '/api/v1/workspace') return Response.json({user: {id: 'S' + student, studentId: 'S' + student, name: 'Fictional', vtopConnected: true}, events: [], changes: [], notifications: [], health: {},
      statusReports: {vtop: report()}, dailySync: {available: true, enabled}, studyPlans: [], expiresAt: clock + 3_600_000});
    if (path === '/api/v1/sync') {
      syncs++;
      return vtopSignedOut ? Response.json({success: false, error: 'NO_DIRECT_CONNECTION'}, {status: 409}) : Response.json({success: true, results: {vtop: {state: 'synchronized'}}});
    }
    return Response.json({});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });
const open = async () => { render(<AppProvider><Probe/></AppProvider>); await screen.findByText(new RegExp('^S' + student + (enabled ? ' on' : ' off'))); await act(() => new Promise(resolve => setTimeout(resolve, 30))); };
const comeBack = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); await new Promise(resolve => setTimeout(resolve, 30)); });

describe('The daily sync', () => {
  it('runs on the first open of the day and not again until the next day', async () => {
    await open();
    await waitFor(() => expect(syncs).toBe(1));
    await comeBack(); cleanup(); await open();
    expect(syncs).toBe(1);
    clock += 24 * 3_600_000;
    await comeBack();
    await waitFor(() => expect(syncs).toBe(2));
  });
  it('counts a sync that already ran today, by hand or on another device', async () => {
    lastSync = '2027-01-05T07:00:00+05:30';
    await open();
    expect(syncs).toBe(0);
  });
  it('stays off when the student turned it off', async () => {
    enabled = false;
    await open(); await comeBack();
    expect(syncs).toBe(0);
  });
  it('asks for the VTOP sign-in once when VTOP has ended its session', async () => {
    vtopSignedOut = true;
    await open();
    await waitFor(() => expect(app.captchaPromptCount).toBe(1));
    await comeBack();
    expect(app.captchaPromptCount).toBe(1);
  });
});
