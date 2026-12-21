import { useCallback, useState } from "react";
import { SCHEDULE_OFF, type PromptSchedule } from "./prompt-scheduler";

const STORAGE_KEY = "cairn:working-hours:v1";

const MINUTES_PER_DAY = 24 * 60;

/**
 * The working-hours reminder pref (#99): a persisted {@link PromptSchedule}.
 * Off by default — Cairn must not nag out of the box. localStorage-backed,
 * same pattern as the rounding and tray prefs. Older stored values carry an
 * `idleMinutes` field; it is ignored (#348).
 */
export interface WorkingHours extends PromptSchedule {
  /** Days the reminder may fire, as JS `getDay()` numbers (0 = Sunday). */
  days: number[];
}

/** Monday to Friday, the default "working" days. */
export const WEEKDAYS: number[] = [1, 2, 3, 4, 5];

export const WORKING_HOURS_OFF: WorkingHours = {
  ...SCHEDULE_OFF,
  days: WEEKDAYS,
};

function clampMinuteOfDay(n: unknown, fallback: number): number {
  return typeof n === "number" && Number.isFinite(n)
    ? Math.min(Math.max(0, Math.floor(n)), MINUTES_PER_DAY)
    : fallback;
}

function clampPositive(n: unknown, fallback: number): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0
    ? Math.floor(n)
    : fallback;
}

function cleanDays(v: unknown, fallback: number[]): number[] {
  if (!Array.isArray(v)) return fallback;
  const days = v.filter(
    (d): d is number => Number.isInteger(d) && d >= 0 && d <= 6,
  );
  return [...new Set(days)].sort((a, b) => a - b);
}

function read(): WorkingHours {
  try {
    const raw = window.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return WORKING_HOURS_OFF;
    const parsed = JSON.parse(raw) as Partial<WorkingHours>;
    return {
      enabled: parsed.enabled === true,
      startMinute: clampMinuteOfDay(
        parsed.startMinute,
        WORKING_HOURS_OFF.startMinute,
      ),
      endMinute: clampMinuteOfDay(
        parsed.endMinute,
        WORKING_HOURS_OFF.endMinute,
      ),
      throttleMinutes: clampPositive(
        parsed.throttleMinutes,
        WORKING_HOURS_OFF.throttleMinutes,
      ),
      days: cleanDays(parsed.days, WORKING_HOURS_OFF.days),
    };
  } catch {
    return WORKING_HOURS_OFF;
  }
}

export interface UseWorkingHours {
  workingHours: WorkingHours;
  setEnabled: (next: boolean) => void;
  setStartMinute: (minute: number) => void;
  setEndMinute: (minute: number) => void;
  setThrottleMinutes: (minutes: number) => void;
  /** Add or remove one weekday (JS `getDay()` number). */
  toggleDay: (day: number) => void;
}

export function useWorkingHours(): UseWorkingHours {
  const [workingHours, setWorkingHours] = useState<WorkingHours>(() => read());

  // Merge against current React state, not a fresh localStorage read, so an
  // in-memory change survives a failed write (private mode).
  const update = useCallback(
    (
      patch:
        | Partial<WorkingHours>
        | ((prev: WorkingHours) => Partial<WorkingHours>),
    ) => {
      setWorkingHours((prev) => {
        const next = {
          ...prev,
          ...(typeof patch === "function" ? patch(prev) : patch),
        };
        try {
          window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          /* private mode — preference just won't persist */
        }
        return next;
      });
    },
    [],
  );

  const setEnabled = useCallback(
    (next: boolean) => update({ enabled: next }),
    [update],
  );
  const setStartMinute = useCallback(
    (minute: number) => update({ startMinute: clampMinuteOfDay(minute, 0) }),
    [update],
  );
  const setEndMinute = useCallback(
    (minute: number) =>
      update({ endMinute: clampMinuteOfDay(minute, MINUTES_PER_DAY) }),
    [update],
  );
  const setThrottleMinutes = useCallback(
    (minutes: number) =>
      update({ throttleMinutes: Math.max(1, Math.floor(minutes)) }),
    [update],
  );

  const toggleDay = useCallback(
    (day: number) =>
      update((prev) => ({
        days: cleanDays(
          prev.days.includes(day)
            ? prev.days.filter((d) => d !== day)
            : [...prev.days, day],
          prev.days,
        ),
      })),
    [update],
  );

  return {
    workingHours,
    setEnabled,
    setStartMinute,
    setEndMinute,
    setThrottleMinutes,
    toggleDay,
  };
}
