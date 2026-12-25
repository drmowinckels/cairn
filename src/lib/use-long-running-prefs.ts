import { useCallback, useState } from "react";

const STORAGE_KEY = "cairn:long-running:v1";

/**
 * The long-running-timer warning pref. Unlike the start reminder this is
 * on by default: a forgotten timer silently corrupts the day's data, so
 * the safe default is to ask. Also the backstop for a sleep the idle
 * detector failed to notice.
 */
export interface LongRunningPrefs {
  enabled: boolean;
  /** Warn once a timer has run this long, and again every multiple. */
  afterMinutes: number;
}

export const LONG_RUNNING_DEFAULT: LongRunningPrefs = {
  enabled: true,
  afterMinutes: 4 * 60,
};

function read(): LongRunningPrefs {
  try {
    const raw = window.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return LONG_RUNNING_DEFAULT;
    const parsed = JSON.parse(raw) as Partial<LongRunningPrefs>;
    return {
      enabled: parsed.enabled !== false,
      afterMinutes:
        typeof parsed.afterMinutes === "number" &&
        Number.isFinite(parsed.afterMinutes) &&
        parsed.afterMinutes > 0
          ? Math.floor(parsed.afterMinutes)
          : LONG_RUNNING_DEFAULT.afterMinutes,
    };
  } catch {
    return LONG_RUNNING_DEFAULT;
  }
}

export interface UseLongRunningPrefs {
  prefs: LongRunningPrefs;
  setEnabled: (next: boolean) => void;
  setAfterMinutes: (minutes: number) => void;
}

export function useLongRunningPrefs(): UseLongRunningPrefs {
  const [prefs, setPrefs] = useState<LongRunningPrefs>(() => read());

  const update = useCallback((patch: Partial<LongRunningPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* private mode — preference just won't persist */
      }
      return next;
    });
  }, []);

  const setEnabled = useCallback(
    (next: boolean) => update({ enabled: next }),
    [update],
  );
  const setAfterMinutes = useCallback(
    (minutes: number) =>
      update({ afterMinutes: Math.max(1, Math.floor(minutes)) }),
    [update],
  );

  return { prefs, setEnabled, setAfterMinutes };
}
