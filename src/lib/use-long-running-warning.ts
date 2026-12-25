import { useCallback, useEffect, useRef } from "react";
import {
  currentRunning,
  idleSeconds as idleSecondsIpc,
  inTauri,
  showLongRunningWarning,
} from "./ipc";
import type { LongRunningPrefs } from "./use-long-running-prefs";
import {
  REMINDER_POLL_MS,
  REMINDER_PRESENT_SECONDS,
} from "./use-working-hours-reminder";

/** Event the notify window receives when the warning should show. */
export const LONG_RUNNING_EVENT = "notify:long-running";

/**
 * Which warning a running entry is due, or `null`: the first once it has
 * run `afterMinutes`, then one more every further `afterMinutes`. Exported
 * for the hook's tests.
 */
export function dueWarning(
  elapsedMs: number,
  afterMinutes: number,
): number | null {
  const n = Math.floor(elapsedMs / (afterMinutes * 60_000));
  return n >= 1 ? n : null;
}

export interface UseLongRunningWarningOpts {
  prefs: LongRunningPrefs;
  enabled?: boolean;
  pollMs?: number;
  now?: () => number;
  fetchRunning?: typeof currentRunning;
  fetchIdleSeconds?: typeof idleSecondsIpc;
  show?: typeof showLongRunningWarning;
}

/**
 * Warns when a timer has been running longer than the user expects — the
 * backstop for a timer left on overnight or through a sleep the idle
 * detector never saw. Shown only while the user is present (same gate as
 * the start reminder) so it waits for them to come back rather than
 * painting to an empty chair. Mounted at the popover-shell level, like
 * `useWorkingHoursReminder`, so it runs with the popover hidden.
 *
 * Showing only ever *asks*: the window's "Stop timer" is the user's tap.
 */
export function useLongRunningWarning(opts: UseLongRunningWarningOpts): void {
  const enabled = opts.enabled ?? inTauri;
  const pollMs = opts.pollMs ?? REMINDER_POLL_MS;
  const now = opts.now ?? Date.now;
  const fetchRunning = opts.fetchRunning ?? currentRunning;
  const fetchIdle = opts.fetchIdleSeconds ?? idleSecondsIpc;
  const show = opts.show ?? showLongRunningWarning;

  const prefsRef = useRef<LongRunningPrefs>(opts.prefs);
  prefsRef.current = opts.prefs;
  const lastShownRef = useRef<string | null>(null);

  const evaluate = useCallback(async () => {
    const prefs = prefsRef.current;
    if (!prefs.enabled) return;
    try {
      const running = await fetchRunning();
      if (!running) return;
      const due = dueWarning(
        now() - Date.parse(running.startedAt),
        prefs.afterMinutes,
      );
      if (due === null) return;
      const key = `${running.id}:${due}`;
      if (key === lastShownRef.current) return;
      const idle = await fetchIdle();
      if (idle !== null && idle >= REMINDER_PRESENT_SECONDS) return;
      await show();
      lastShownRef.current = key;
    } catch (e) {
      console.error("useLongRunningWarning: evaluate failed", e);
    }
  }, [fetchRunning, fetchIdle, now, show]);

  useEffect(() => {
    if (!enabled) return;
    void evaluate();
    const id = window.setInterval(() => void evaluate(), pollMs);
    return () => window.clearInterval(id);
  }, [enabled, pollMs, evaluate]);
}
