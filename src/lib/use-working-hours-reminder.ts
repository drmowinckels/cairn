import { useCallback, useEffect, useRef } from "react";
import {
  currentRunning,
  idleSeconds as idleSecondsIpc,
  inTauri,
  showTrackingReminder,
} from "./ipc";
import { decidePrompt, minuteOfDay } from "./prompt-scheduler";
import type { WorkingHours } from "./use-working-hours";

/** How often the reminder re-evaluates whether to prompt. */
export const REMINDER_POLL_MS = 60_000;

/** The user counts as present when the OS saw input this recently. A
 *  reminder shown to an empty chair cannot paint (the display is off or
 *  locked), arms the throttle for nothing, and is gone when they return. */
export const REMINDER_PRESENT_SECONDS = 120;

/** Event the notify window receives when the reminder should show (#348). */
export const TRACKING_REMINDER_EVENT = "notify:tracking-reminder";

export interface UseWorkingHoursReminderOpts {
  /** The persisted working-hours config (from `useWorkingHours`). */
  workingHours: WorkingHours;
  /** Bypass the inTauri guard / inject polling cadence (tests). */
  enabled?: boolean;
  pollMs?: number;
  /** Injected for tests. */
  now?: () => number;
  fetchRunning?: typeof currentRunning;
  fetchIdleSeconds?: typeof idleSecondsIpc;
  show?: typeof showTrackingReminder;
}

/**
 * Drives the #99 working-hours reminder. Inside the configured hours, with
 * no timer running and the user present (input within
 * {@link REMINDER_PRESENT_SECONDS}), it asks the notify window to show
 * "Not tracking" and then stays quiet for the throttle. Mounted at the popover-shell level so
 * it runs whether or not the popover is open or on the Today tab (#348).
 *
 * Showing only ever *offers*: the window's "Start tracking" is the user's
 * tap. The throttle arms when the reminder is shown, not when it is
 * dismissed, so an ignored reminder comes back after the throttle too.
 */
export function useWorkingHoursReminder(
  opts: UseWorkingHoursReminderOpts,
): void {
  const { workingHours } = opts;
  const enabled = opts.enabled ?? inTauri;
  const pollMs = opts.pollMs ?? REMINDER_POLL_MS;
  const now = opts.now ?? Date.now;
  const fetchRunning = opts.fetchRunning ?? currentRunning;
  const fetchIdle = opts.fetchIdleSeconds ?? idleSecondsIpc;
  const show = opts.show ?? showTrackingReminder;

  const lastPromptRef = useRef<number | null>(null);
  // Keep the latest config without re-arming the interval each render.
  const scheduleRef = useRef<WorkingHours>(workingHours);
  scheduleRef.current = workingHours;

  const evaluate = useCallback(async () => {
    const schedule = scheduleRef.current;
    if (!schedule.enabled) return;
    if (!schedule.days.includes(new Date(now()).getDay())) return;
    let running = false;
    let idle: number | null = null;
    try {
      running = (await fetchRunning()) !== null;
      idle = await fetchIdle();
    } catch {
      return;
    }
    // `null` means the host cannot report idle; treat the user as present
    // rather than never reminding.
    const present = idle === null || idle < REMINDER_PRESENT_SECONDS;
    const decision = decidePrompt(schedule, {
      minuteOfDay: minuteOfDay(),
      nowMs: now(),
      lastPromptMs: lastPromptRef.current,
      triggered: !running && present,
    });
    if (decision !== "prompt") return;
    lastPromptRef.current = now();
    show().catch((e) =>
      console.error(
        "useWorkingHoursReminder: show_tracking_reminder failed",
        e,
      ),
    );
  }, [fetchRunning, fetchIdle, now, show]);

  useEffect(() => {
    if (!enabled) return;
    void evaluate();
    const id = window.setInterval(() => void evaluate(), pollMs);
    return () => window.clearInterval(id);
  }, [enabled, pollMs, evaluate]);
}
