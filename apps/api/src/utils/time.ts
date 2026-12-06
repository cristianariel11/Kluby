// Los boliches operan en hora de Argentina (UTC-3, sin horario de verano).
// EventNight.date guarda el día de la noche; startTime/endTime son "HH:mm" locales.
// Si endTime <= startTime la noche termina al día siguiente (por ejemplo 23:30 → 06:00).

export const AR_OFFSET = "-03:00";
const AR_OFFSET_MS = -3 * 60 * 60 * 1000;

/** "YYYY-MM-DD" del día en Argentina para un instante dado. */
export function arDateKey(date: Date): string {
  return new Date(date.getTime() + AR_OFFSET_MS).toISOString().slice(0, 10);
}

/** Medianoche de Argentina del día indicado ("YYYY-MM-DD" o Date). */
export function arMidnight(day: string | Date): Date {
  const key = typeof day === "string" ? day.slice(0, 10) : arDateKey(day);
  return new Date(`${key}T00:00:00${AR_OFFSET}`);
}

function atLocalTime(dayKey: string, hhmm: string): Date {
  return new Date(`${dayKey}T${hhmm}:00${AR_OFFSET}`);
}

export function eventStartsAt(event: { date: Date; startTime: string }): Date {
  return atLocalTime(arDateKey(event.date), event.startTime);
}

export function eventEndsAt(event: { date: Date; startTime: string; endTime: string }): Date {
  const end = atLocalTime(arDateKey(event.date), event.endTime);
  if (event.endTime <= event.startTime) end.setTime(end.getTime() + 24 * 60 * 60 * 1000);
  return end;
}

export const hoursUntil = (target: Date, from = new Date()) => (target.getTime() - from.getTime()) / 3_600_000;

export const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000);
