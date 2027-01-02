// @vitest-environment happy-dom
import React from 'react';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {PushOffer} from '../../src/ui/components/ExamPushSettings.js';

const subscription = {endpoint: 'https://fcm.googleapis.com/fcm/send/fixture', toJSON: () => ({endpoint: 'https://fcm.googleapis.com/fcm/send/fixture'})};
let permission: string, existing: unknown;
const subscribe = vi.fn(async () => subscription);
const request = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({publicKey: 'AAAA'})));

beforeEach(() => {
  permission = 'default'; existing = null; localStorage.clear(); subscribe.mockClear(); request.mockClear();
  vi.stubGlobal('Notification', {get permission() { return permission; }});
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('fetch', request);
  Object.defineProperty(navigator, 'serviceWorker', {configurable: true, value: {getRegistration: async () => ({pushManager: {getSubscription: async () => existing, subscribe}})}});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete (navigator as {serviceWorker?: unknown}).serviceWorker; });

describe('Notification offer on Home', () => {
  it('turns notifications on with one tap', async () => {
    render(<PushOffer/>);
    fireEvent.click(await screen.findByRole('button', {name: 'Turn on'}));
    await screen.findByText('Notifications are on for this device.');
    expect(subscribe).toHaveBeenCalledOnce();
    expect(JSON.parse(request.mock.calls.at(-1)![1]!.body as string)).toMatchObject({endpoint: subscription.endpoint, academic: true});
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('stays away after Not now', async () => {
    render(<PushOffer/>);
    fireEvent.click(await screen.findByRole('button', {name: 'Not now'}));
    cleanup(); request.mockClear();
    const {container} = render(<PushOffer/>);
    expect(container.innerHTML).toBe('');
    expect(request).not.toHaveBeenCalled();
  });

  it('says nothing when notifications are already on or blocked', async () => {
    existing = subscription;
    const {container} = render(<PushOffer/>);
    await waitFor(() => expect(container.innerHTML).toBe(''));
    await new Promise(done => setTimeout(done, 20));
    expect(container.innerHTML).toBe('');
    expect(request).not.toHaveBeenCalled();
    cleanup(); existing = null; permission = 'denied';
    expect(render(<PushOffer/>).container.innerHTML).toBe('');
  });
});
