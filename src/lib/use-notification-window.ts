import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  currentRunning,
  dismissSuggestionNotification,
  inTauri,
  listProjects,
  notificationWindowPainted,
  pendingNotification,
  snoozeRule,
  startEntry,
  stopEntry,
  type BackendEntry,
} from "./ipc";
import type { Project, RuleMatchEvent } from "./types";
import { LONG_RUNNING_EVENT } from "./use-long-running-warning";
import { DEFAULT_SNOOZE_SECONDS, SIGNAL_MATCH_EVENT } from "./use-suggestion";
import { TRACKING_REMINDER_EVENT } from "./use-working-hours-reminder";

export interface UseNotificationWindowOpts {
  enabled?: boolean;
  listen?: typeof listen;
  pendingNotification?: typeof pendingNotification;
  listProjects?: typeof listProjects;
  startEntry?: typeof startEntry;
  snoozeRule?: typeof snoozeRule;
  dismissSuggestionNotification?: typeof dismissSuggestionNotification;
  notificationWindowPainted?: typeof notificationWindowPainted;
  currentRunning?: typeof currentRunning;
  stopEntry?: typeof stopEntry;
  /** How long to snooze the rule when the notification is dismissed
   *  (seconds). Mirrors `useSuggestion`'s default. */
  snoozeSeconds?: number;
}

export interface UseNotificationWindow {
  /** The suggestion to render, or null when nothing is pending. */
  suggestion: RuleMatchEvent | null;
  /** The working-hours "not tracking" reminder is pending (#348). A
   *  suggestion, when present, is rendered instead. */
  reminder: boolean;
  /** The timer the long-running warning is about, or null. Read live
   *  from the backend when the event arrives. A suggestion, when present,
   *  is rendered instead. */
  longRunning: BackendEntry | null;
  /** Stop that timer, then hide the window. */
  stopLongRunning: () => Promise<void>;
  /** Keep the timer; hides the window unless something else is pending. */
  dismissLongRunning: () => Promise<void>;
  /** Active projects for the reminder's picker, name-sorted. */
  projects: Project[];
  /** Start a timer from the reminder, on `projectId` or none, then hide
   *  the window. */
  startTracking: (projectId: string | null) => Promise<void>;
  /** Dismiss the reminder; hides the window unless a suggestion is pending. */
  dismissReminder: () => Promise<void>;
  /** Live project lookup so the notification can resolve the matched
   *  project's name/color for its chip. */
  projectsById: Record<string, Project>;
  /** Confirm: start a timer with the suggested project + rule id, then
   *  dismiss the window. */
  confirm: () => Promise<void>;
  /** Dismiss: snooze the rule (same duration the inline banner uses) and
   *  hide the window. */
  dismiss: () => Promise<void>;
}

/**
 * Drives the dedicated suggestion-notification window (#267). On mount it
 * fetches `pending_notification` (the cold-start backstop for when the
 * window's webview wasn't listening when the backend showed it) and
 * subscribes to live `signal:match` events for subsequent notifications
 * while the window stays loaded — mirroring `useIdleWindow`.
 *
 * Runs entirely independently of the popover's `useSuggestion` /
 * `useSuggestionNotifier` — a separate Tauri window is a separate webview
 * with its own JS heap, so it owns its own confirm/dismiss IPC calls
 * rather than reusing any in-memory state from the popover.
 */
export function useNotificationWindow(
  opts: UseNotificationWindowOpts = {},
): UseNotificationWindow {
  const enabled = opts.enabled ?? inTauri;
  const listenFn = opts.listen ?? listen;
  const fetchPending = opts.pendingNotification ?? pendingNotification;
  const fetchProjects = opts.listProjects ?? listProjects;
  const start = opts.startEntry ?? startEntry;
  const snooze = opts.snoozeRule ?? snoozeRule;
  const dismissFn =
    opts.dismissSuggestionNotification ?? dismissSuggestionNotification;
  const notifyPainted =
    opts.notificationWindowPainted ?? notificationWindowPainted;
  const fetchRunning = opts.currentRunning ?? currentRunning;
  const stop = opts.stopEntry ?? stopEntry;
  const snoozeSeconds = Math.max(
    1,
    opts.snoozeSeconds ?? DEFAULT_SNOOZE_SECONDS,
  );

  const [suggestion, setSuggestion] = useState<RuleMatchEvent | null>(null);
  const [reminder, setReminder] = useState(false);
  const [longRunning, setLongRunning] = useState<BackendEntry | null>(null);
  // Read inside the long-running listener without re-subscribing per render.
  const pendingRef = useRef(false);
  pendingRef.current = suggestion !== null || reminder;
  const [projects, setProjects] = useState<Project[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let unlisten: UnlistenFn | null = null;

    void fetchPending()
      .then((p) => {
        if (!cancelled && p) setSuggestion(p);
      })
      .catch((e) => console.error("pending_notification failed", e));

    void listenFn<RuleMatchEvent>(SIGNAL_MATCH_EVENT, (event) => {
      setSuggestion(event.payload);
    })
      .then((un) => {
        if (cancelled) {
          un();
        } else {
          unlisten = un;
        }
      })
      // Without this the ACL denial that made every notification invisible
      // (#301 — the window was matched by no capability, so `listen` was
      // rejected) surfaced only as an unhandled rejection, and the sole
      // symptom was the paint watchdog hiding the window 4s later.
      .catch((e) =>
        console.error("notification: signal:match listen failed", e),
      );

    let unlistenReminder: UnlistenFn | null = null;
    void listenFn<null>(TRACKING_REMINDER_EVENT, () => setReminder(true))
      .then((un) => {
        if (cancelled) {
          un();
        } else {
          unlistenReminder = un;
        }
      })
      .catch((e) =>
        console.error("notification: tracking-reminder listen failed", e),
      );
    let unlistenLongRunning: UnlistenFn | null = null;
    void listenFn<null>(LONG_RUNNING_EVENT, () => {
      // The popover saw the timer a poll ago; it may have been stopped
      // since. Read live, and show nothing for a timer that is gone.
      void fetchRunning()
        .then((entry) => {
          if (cancelled) return;
          setLongRunning(entry);
          // Shown for a timer that is gone: hide again unless another
          // card is pending, or the empty window sits there until the
          // paint watchdog clears it.
          if (!entry && !pendingRef.current) {
            dismissFn().catch((e) =>
              console.error("dismiss_suggestion_notification failed", e),
            );
          }
        })
        .catch((e) => console.error("notification: current_running failed", e));
    })
      .then((un) => {
        if (cancelled) {
          un();
        } else {
          unlistenLongRunning = un;
        }
      })
      .catch((e) =>
        console.error("notification: long-running listen failed", e),
      );
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
      if (unlistenReminder) unlistenReminder();
      if (unlistenLongRunning) unlistenLongRunning();
    };
  }, [enabled, listenFn, fetchPending, fetchRunning, dismissFn]);

  // Resolve the project list whenever something is on screen: the chip
  // needs the matched project's name/color, the reminder offers the list.
  useEffect(() => {
    if (!enabled || !(suggestion || reminder || longRunning)) return;
    let cancelled = false;
    void fetchProjects()
      .then((list) => {
        if (!cancelled) setProjects(list);
      })
      .catch((e) => console.error("notification: list_projects failed", e));
    return () => {
      cancelled = true;
    };
  }, [enabled, suggestion, reminder, longRunning, fetchProjects]);

  // Once a suggestion is on screen, confirm to the backend that the
  // window's webview actually painted (#267, mirrors #261's idle-window
  // ack). Until this ack lands the window is shown click-through with a
  // watchdog poised to hide it, so a webview that never renders can't
  // become an invisible input trap.
  useEffect(() => {
    if (!enabled || !(suggestion || reminder || longRunning)) return;
    const raf = requestAnimationFrame(() => {
      void notifyPainted().catch((e) =>
        console.error("notification_window_painted failed", e),
      );
    });
    return () => cancelAnimationFrame(raf);
  }, [enabled, suggestion, reminder, longRunning, notifyPainted]);

  const projectsById = useMemo(
    () => Object.fromEntries(projects.map((p) => [p.id, p])),
    [projects],
  );

  const dismiss = useCallback(async () => {
    const current = suggestion;
    setSuggestion(null);
    setReminder(false);
    if (current) {
      try {
        await snooze(current.ruleId, snoozeSeconds);
      } catch (e) {
        console.error("useNotificationWindow: snooze_rule failed", e);
      }
    }
    // A long-running warning the suggestion was covering surfaces now
    // instead of being thrown away with it.
    if (longRunning) return;
    try {
      await dismissFn();
    } catch (e) {
      console.error("dismiss_suggestion_notification failed", e);
    }
  }, [suggestion, longRunning, snooze, snoozeSeconds, dismissFn]);

  const confirm = useCallback(async () => {
    if (!suggestion) return;
    const current = suggestion;
    setSuggestion(null);
    setReminder(false);
    setLongRunning(null);
    try {
      await start({
        projectId: current.project ?? null,
        source: "rule",
        ruleId: current.ruleId,
        description: current.description || undefined,
      });
    } catch (e) {
      console.error("useNotificationWindow: confirm start_entry failed", e);
    }
    try {
      await dismissFn();
    } catch (e) {
      console.error("dismiss_suggestion_notification failed", e);
    }
  }, [suggestion, start, dismissFn]);

  const dismissReminder = useCallback(async () => {
    setReminder(false);
    if (suggestion || longRunning) return;
    try {
      await dismissFn();
    } catch (e) {
      console.error("dismiss_suggestion_notification failed", e);
    }
  }, [suggestion, longRunning, dismissFn]);

  const dismissLongRunning = useCallback(async () => {
    setLongRunning(null);
    if (suggestion || reminder) return;
    try {
      await dismissFn();
    } catch (e) {
      console.error("dismiss_suggestion_notification failed", e);
    }
  }, [suggestion, reminder, dismissFn]);

  const stopLongRunning = useCallback(async () => {
    const current = longRunning;
    setLongRunning(null);
    setReminder(false);
    setSuggestion(null);
    if (current) {
      try {
        await stop(current.id);
      } catch (e) {
        console.error("useNotificationWindow: stop_entry failed", e);
      }
    }
    try {
      await dismissFn();
    } catch (e) {
      console.error("dismiss_suggestion_notification failed", e);
    }
  }, [longRunning, stop, dismissFn]);

  const startTracking = useCallback(
    async (projectId: string | null) => {
      setReminder(false);
      setSuggestion(null);
      setLongRunning(null);
      try {
        await start({ projectId, source: "manual" });
      } catch (e) {
        console.error("useNotificationWindow: reminder start_entry failed", e);
      }
      try {
        await dismissFn();
      } catch (e) {
        console.error("dismiss_suggestion_notification failed", e);
      }
    },
    [start, dismissFn],
  );

  const activeProjects = useMemo(
    () =>
      projects
        .filter((p) => !p.archived)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [projects],
  );

  return {
    suggestion,
    reminder,
    projects: activeProjects,
    projectsById,
    confirm,
    dismiss,
    startTracking,
    dismissReminder,
    longRunning,
    stopLongRunning,
    dismissLongRunning,
  };
}
