/** Sim time is minutes since Monday 00:00 of week 1. */
export const DAY = 1440;
export const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const START_MIN = 6 * 60; // the job starts Monday 06:00

export type Shifts = 1 | 2 | 3;

export function dayOf(t: number): number { return Math.floor(t / DAY); }
export function dow(t: number): number { return dayOf(t) % 7; }
export function tod(t: number): number { return ((t % DAY) + DAY) % DAY; }
export function isWeekday(t: number): boolean { return dow(t) < 5; }

/** Shop and yard hours. 1 shift: 06:00–14:30. 2 shifts: 06:00–22:30. 3 shifts: around the clock. Mon–Fri. */
export function shopOn(t: number, shifts: Shifts): boolean {
  if (!isWeekday(t)) return false;
  const m = tod(t);
  if (shifts === 3) return true;
  if (shifts === 2) return m >= 360 && m < 1350;
  return m >= 360 && m < 870;
}

/** Which shift is running (1, 2, 3) or 0 when the shop is closed. */
export function shiftAt(t: number, shifts: Shifts): 0 | 1 | 2 | 3 {
  if (!shopOn(t, shifts)) return 0;
  const m = tod(t);
  if (m >= 360 && m < 870) return 1;
  if (m >= 870 && m < 1350) return 2;
  return 3;
}

/** Ironworker hours: 07:00–15:30, Mon–Fri. */
export const FIELD_START = 7 * 60;
export const FIELD_END = 15 * 60 + 30;
export function fieldOn(t: number): boolean {
  if (!isWeekday(t)) return false;
  const m = tod(t);
  return m >= FIELD_START && m < FIELD_END;
}

/** Jobsite gate accepts deliveries 06:00–15:30, Mon–Fri. */
export function receivingOn(t: number): boolean {
  if (!isWeekday(t)) return false;
  const m = tod(t);
  return m >= 360 && m < FIELD_END;
}

export function hhmm(t: number): string {
  const m = Math.floor(tod(t));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export function clockLabel(t: number): string {
  return `${DOW[dow(t)]} ${hhmm(t)}`;
}
