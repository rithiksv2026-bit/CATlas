/**
 * VIT Chennai slot times. VTOP publishes only slot codes with a registration.
 * Two independent student planners list exactly these theory slots (compared 2026-12-31):
 * github.com/HarshitTaneja006/FFCSketch (src/lib/ffcs/slots.ts) and ultimateffcs.in/chennai.
 * Neither is an official VIT page, so an unknown code is returned without a time instead of a guess.
 */
export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as const;
export type Day = typeof DAYS[number];
export interface ClassMeeting { day: Day; startsAt: string; endsAt: string; code: string; lab: boolean }

const THEORY: Array<[startsAt: string, endsAt: string, codes: string]> = [
  ['08:00', '08:50', 'A1 B1 C1 D1 E1'], ['08:55', '09:45', 'F1 G1 A1 B1 C1'], ['09:50', '10:40', 'D1 E1 F1 G1 TA1'],
  ['10:45', '11:35', 'TB1 TC1 TD1 TE1 TF1'], ['11:40', '12:30', 'TG1 TAA1 TBB1 TCC1 TDD1'], ['12:35', '13:25', 'S11 - - - S15'],
  ['14:00', '14:50', 'A2 B2 C2 D2 E2'], ['14:55', '15:45', 'F2 G2 A2 B2 C2'], ['15:50', '16:40', 'D2 E2 F2 G2 TA2'],
  ['16:45', '17:35', 'TB2 TC2 TD2 TE2 TF2'], ['17:40', '18:30', 'TG2 TAA2 TBB2 TCC2 TDD2'], ['18:35', '19:25', 'S3 S1 S4 S2 -'],
];
/** Six 50-minute lab periods each morning (L1 to L30) and each afternoon (L31 to L60). */
const LAB: Array<[string, string]> = [
  ['08:00', '08:50'], ['08:50', '09:40'], ['09:50', '10:40'], ['10:40', '11:30'], ['11:40', '12:30'], ['12:30', '13:20'],
  ['14:00', '14:50'], ['14:50', '15:40'], ['15:50', '16:40'], ['16:40', '17:30'], ['17:40', '18:30'], ['18:30', '19:20'],
];

function meetingsFor(code: string): ClassMeeting[] {
  const lab = /^L([1-9]|[1-5]\d|60)$/.exec(code);
  if (lab) {
    const index = Number(lab[1]) - 1;
    const [startsAt, endsAt] = LAB[index % 6 + (index >= 30 ? 6 : 0)]!;
    return [{day: DAYS[Math.floor(index % 30 / 6)]!, startsAt, endsAt, code, lab: true}];
  }
  return THEORY.flatMap(([startsAt, endsAt, codes]) => codes.split(' ')
    .flatMap((slot, day) => slot === code ? [{day: DAYS[day]!, startsAt, endsAt, code, lab: false}] : []));
}

/** Reads "A1+TA1", "L31+L32" or "A1+TA1 - AB1 205". Back-to-back lab periods become one block. */
export function classMeetings(slot = ''): {meetings: ClassMeeting[]; unknown: string[]} {
  const codes = [...new Set((/^\s*[A-Z]{1,4}\d{0,2}(?:\s*\+\s*[A-Z]{1,4}\d{0,2})*/i.exec(slot)?.[0] ?? '').toUpperCase().split('+').map(code => code.trim()).filter(Boolean))];
  const unknown = codes.filter(code => !meetingsFor(code).length);
  const sorted = codes.flatMap(meetingsFor).sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || a.startsAt.localeCompare(b.startsAt));
  const meetings: ClassMeeting[] = [];
  for (const next of sorted) {
    const last = meetings.at(-1);
    if (last?.lab && next.lab && last.day === next.day && last.endsAt === next.startsAt) { last.endsAt = next.endsAt; last.code += '+' + next.code; }
    else meetings.push({...next});
  }
  return {meetings, unknown};
}
