import { useEffect, useState } from "react";
import { Icon } from "../../lib/icon";
import { ProjectChip, Tag } from "../../lib/components";
import { formatElapsed } from "../../lib/tray-menu";
import { useApplyA11yChrome } from "../../lib/use-apply-a11y-chrome";
import { useNotificationWindow } from "../../lib/use-notification-window";
import { SuggestWhy } from "../today/suggest-why";

/**
 * The dedicated suggestion-notification window (#267). Rendered when the
 * app loads under `?win=notify`. Replaces the old "Modal" detection-prompt
 * tier's heavier CSS treatment of the inline `.suggest` banner with a real,
 * separate always-on-top window — so a match isn't lost while the user is
 * on another tab or the popover is hidden.
 *
 * Deliberately NOT a focus trap (unlike `IdleWindow`): the idle prompt is a
 * forced choice the user must resolve, but this is a dismissible proposal
 * ("suggestion ≠ auto-log") the user can simply ignore. Trapping focus on
 * something the user didn't ask to interact with would be a worse
 * interruption than the inline banner it replaces, and the backend
 * (`notification_window_painted_impl`) deliberately never steals OS focus
 * either — see the #267 PR notes.
 */
export function NotificationWindow() {
  useApplyA11yChrome();
  const {
    suggestion,
    reminder,
    projects,
    projectsById,
    confirm,
    dismiss,
    startTracking,
    dismissReminder,
    longRunning,
    stopLongRunning,
    dismissLongRunning,
  } = useNotificationWindow();
  const showLongRunning = !suggestion && longRunning !== null;
  const showReminder = !suggestion && !showLongRunning && reminder;
  const [projectId, setProjectId] = useState("");

  // Escape dismisses (and snoozes), same as the inline banner's keyboard
  // affordance — but no focus trap: Tab moves through the two buttons in
  // natural document order and can leave the window entirely.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showLongRunning) void dismissLongRunning();
        else if (showReminder) void dismissReminder();
        else void dismiss();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    dismiss,
    dismissReminder,
    dismissLongRunning,
    showReminder,
    showLongRunning,
  ]);

  if (showLongRunning) {
    // A timer past the user's "this is too long" threshold: a forgotten
    // timer, or one that ran through a sleep. Asks; never stops on its own.
    const project = longRunning.projectId
      ? projectsById[longRunning.projectId]
      : undefined;
    const elapsed = formatElapsed(
      Date.now() - Date.parse(longRunning.startedAt),
    );
    return (
      <section
        className="idle-win notify-win"
        aria-label="Long-running timer"
        aria-live="polite"
      >
        <div className="suggest-head">
          <Icon name="info" size={13} />
          <span>Still tracking?</span>
          <button
            className="suggest-x"
            aria-label="Dismiss warning"
            onClick={() => void dismissLongRunning()}
          >
            <Icon name="x" size={12} />
          </button>
        </div>
        <div className="suggest-body">
          {project ? <ProjectChip project={project} /> : "This timer"} has been
          running for <strong>{elapsed}</strong>. Stopping ends it now; the end
          time can be edited in Today.
        </div>
        <div className="suggest-actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void stopLongRunning()}
          >
            <Icon name="stop" size={13} /> Stop timer
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => void dismissLongRunning()}
          >
            Keep going
          </button>
        </div>
      </section>
    );
  }

  if (showReminder) {
    // The working-hours reminder (#99, #348): same window, same chrome, but
    // it offers a blank timer rather than a detected project.
    return (
      <section
        className="idle-win notify-win"
        aria-label="Start tracking reminder"
        aria-live="polite"
      >
        <div className="suggest-head">
          <Icon name="moon" size={13} />
          <span>Not tracking</span>
          <button
            className="suggest-x"
            aria-label="Dismiss reminder"
            onClick={() => void dismissReminder()}
          >
            <Icon name="x" size={12} />
          </button>
        </div>
        <div className="suggest-body">
          It&apos;s your working hours and no timer is running.
        </div>
        <div className="suggest-actions">
          <select
            className="field-input"
            aria-label="Project"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
          >
            <option value="">No project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="suggest-actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void startTracking(projectId || null)}
          >
            <Icon name="play" size={13} /> Start tracking
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => void dismissReminder()}
          >
            Dismiss
          </button>
        </div>
      </section>
    );
  }

  if (!suggestion) {
    // Nothing pending yet (the cold-start race before `pending_notification`
    // resolves, typically resolved within the same frame the backend shows
    // the window click-through). Render nothing rather than a flash of
    // empty card chrome; the paint ack only fires once real content mounts
    // below, so the backend keeps the window click-through until then.
    return null;
  }

  return (
    <section
      className="idle-win notify-win"
      aria-label="Auto-detected work"
      // A non-blocking notification, not a dialog: announce via the live
      // region rather than claiming a role this window doesn't honor (no
      // focus trap, no aria-modal, no forced choice).
      aria-live="assertive"
    >
      <div className="suggest-head">
        <Icon name="sparkle" size={13} />
        <span>Detected</span>
        <button
          className="suggest-x"
          aria-label="Dismiss suggestion"
          onClick={() => void dismiss()}
        >
          <Icon name="x" size={12} />
        </button>
      </div>
      <div className="suggest-body">
        {suggestion.project ? (
          <>
            Working on{" "}
            <ProjectChip project={projectsById[suggestion.project]} />
          </>
        ) : (
          <>Detected</>
        )}{" "}
        — <em>{suggestion.ruleName}</em>?
        {suggestion.tags.length > 0 && (
          <span className="suggest-tags">
            {suggestion.tags.map((t) => (
              <Tag key={t}>{t}</Tag>
            ))}
          </span>
        )}
      </div>
      <div className="suggest-why">
        <SuggestWhy signals={suggestion.matchedSignals ?? []} />
      </div>
      <div className="suggest-actions">
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => void confirm()}
        >
          <Icon name="check" size={13} /> Confirm
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => void dismiss()}
        >
          Dismiss
        </button>
      </div>
    </section>
  );
}
