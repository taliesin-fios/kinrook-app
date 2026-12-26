import { configGet, configSet } from '../db/indexedDB';

export type CalendarPosition = 'above' | 'below';

export const CALENDAR_POSITION_KEY = 'calendarPosition';
export const DEFAULT_CALENDAR_POSITION: CalendarPosition = 'below';

/** Choices for the settings control, kept beside the type like ZOOM_OPTIONS. */
export const CALENDAR_POSITION_OPTIONS: readonly { value: CalendarPosition; label: string }[] = [
  { value: 'above', label: '⬆️ Above profiles' },
  { value: 'below', label: '⬇️ Below profiles' },
];

export async function loadCalendarPosition(): Promise<CalendarPosition> {
  const saved = await configGet(CALENDAR_POSITION_KEY);
  return (saved === 'above' || saved === 'below') ? saved : DEFAULT_CALENDAR_POSITION;
}

export async function saveCalendarPosition(pos: CalendarPosition): Promise<void> {
  await configSet(CALENDAR_POSITION_KEY, pos);
}
