import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {pagePath, readPageRoute, type RouteParams} from '../src/pageRoute.js';
import type {ScreenId} from '../src/ui/types.js';

// A record of every screen, so a new screen does not compile until its address is checked here.
const screens: Record<Exclude<ScreenId, 'not-found'>, RouteParams> = {
  landing: {}, onboarding: {}, dashboard: {}, exams: {}, 'exam-detail': {eventId: 'x1'}, courses: {}, 'course-detail': {courseCode: 'TEST1001'}, deadlines: {}, assignments: {}, quizzes: {},
  calendar: {}, updates: {}, sources: {}, rooms: {}, 'room-detail': {roomId: 'r1'}, 'new-deadline': {roomId: 'r1'}, invite: {roomId: 'r1'}, help: {}, settings: {},
};
const routes = (JSON.parse(readFileSync('vercel.json', 'utf8')).routes as Array<{src?: string; dest?: string; status?: number}>).filter(route => route.dest === '/index.html');
const answer = (path: string) => routes.find(route => new RegExp(route.src!).test(path));

describe('page addresses on the live host', () => {
  it.each(Object.entries(screens))('opens %s directly', (screen, params) => {
    const path = pagePath(screen as ScreenId, params);
    expect(readPageRoute(path).screen).toBe(screen);
    expect(answer(path)?.dest).toBe('/index.html');
    expect(answer(path)?.status).toBeUndefined();
  });
  it('still answers 404 for an unknown page', () => expect(answer('/nothing-here')?.status).toBe(404));
});
