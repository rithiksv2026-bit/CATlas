import React from 'react';
import {dayDistance, type Stop} from '../timeline.js';
import {PhoneStops} from './Phone.js';

export function daysAway(day: string, now?: number) {
  const days = dayDistance(day, now);
  return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
}

/** Exams and deadlines in the order they arrive. */
export function StopList(props: {stops: Stop[]; first?: number; oneCourse?: boolean; arrived?: Set<string>}) {
  return <PhoneStops {...props}/>;
}
