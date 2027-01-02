// @vitest-environment happy-dom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import {InstallAppInstructions, useAppInstall} from '../../src/ui/components/InstallApp.js';

function Harness() {
  const app = useAppInstall();
  return <>{!app.installed && <button onClick={() => void app.install()}>Download app</button>}
    <InstallAppInstructions open={app.showInstructions} onClose={app.closeInstructions}/></>;
}
function offer(outcome: 'accepted' | 'dismissed') {
  const prompt = vi.fn().mockResolvedValue(undefined);
  act(() => { window.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), {prompt, userChoice: Promise.resolve({outcome})})); });
  return prompt;
}

afterEach(cleanup);
describe('Download app', () => {
  it('opens the browser installer when there is one, and hides once installed', async () => {
    render(<Harness/>);
    const prompt = offer('accepted');
    await act(async () => { fireEvent.click(screen.getByRole('button', {name: 'Download app'})); });
    expect(prompt).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', {name: 'Download app'})).toBeNull();
  });
  it('shows the steps for each device when the browser has no installer', async () => {
    render(<Harness/>);
    await act(async () => { fireEvent.click(screen.getByRole('button', {name: 'Download app'})); });
    fireEvent.click(screen.getByRole('button', {name: 'iPhone / iPad'}));
    expect(screen.getByText('Add to Home Screen')).toBeTruthy();
  });
  it('stays available after the student closes the installer', async () => {
    render(<Harness/>);
    offer('dismissed');
    await act(async () => { fireEvent.click(screen.getByRole('button', {name: 'Download app'})); });
    expect(screen.getByRole('button', {name: 'Download app'})).toBeTruthy();
  });
});
