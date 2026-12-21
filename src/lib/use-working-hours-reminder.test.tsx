import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useWorkingHoursReminder } from "./use-working-hours-reminder";
import { WORKING_HOURS_OFF, type WorkingHours } from "./use-working-hours";

// A window covering all 24h so `minuteOfDay` (real local clock) is always
// inside it — the tests drive triggering via the injected running fetcher.
const ALL_DAY: WorkingHours = {
  enabled: true,
  startMinute: 0,
  endMinute: 24 * 60,
  throttleMinutes: 30,
  days: [0, 1, 2, 3, 4, 5, 6],
};

let nowMs = 1_000_000;
const now = () => nowMs;

beforeEach(() => {
  nowMs = 1_000_000;
});
afterEach(() => {
  vi.clearAllMocks();
});

function setup(
  over: Partial<Parameters<typeof useWorkingHoursReminder>[0]> = {},
) {
  const fetchRunning = over.fetchRunning ?? vi.fn().mockResolvedValue(null);
  const fetchIdleSeconds =
    over.fetchIdleSeconds ?? vi.fn().mockResolvedValue(5);
  const show = over.show ?? vi.fn().mockResolvedValue(undefined);
  const hook = renderHook(() =>
    useWorkingHoursReminder({
      workingHours: ALL_DAY,
      enabled: true,
      pollMs: 1_000_000,
      now,
      ...over,
      fetchRunning,
      fetchIdleSeconds,
      show,
    }),
  );
  return { ...hook, fetchRunning, fetchIdleSeconds, show };
}

describe("useWorkingHoursReminder", () => {
  it("shows the reminder when no timer runs inside the window", async () => {
    const { show } = setup();
    await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
  });

  it("stays quiet on a day that is not in the schedule", async () => {
    const today = new Date(nowMs).getDay();
    const { show, fetchRunning } = setup({
      workingHours: {
        ...ALL_DAY,
        days: [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== today),
      },
    });
    await act(async () => {});
    expect(fetchRunning).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });

  it("skips the backend entirely while disabled", async () => {
    const { fetchRunning, show } = setup({ workingHours: WORKING_HOURS_OFF });
    await act(async () => {});
    expect(fetchRunning).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });

  it("stays quiet when a timer is already running", async () => {
    const { show } = setup({
      fetchRunning: vi.fn().mockResolvedValue({ id: "e1" }),
    });
    await act(async () => {});
    expect(show).not.toHaveBeenCalled();
  });

  it("stays quiet while the user is away from the keyboard", async () => {
    const { show } = setup({
      fetchIdleSeconds: vi.fn().mockResolvedValue(10 * 60),
    });
    await act(async () => {});
    expect(show).not.toHaveBeenCalled();
  });

  it("treats an unknown idle state as present", async () => {
    const { show } = setup({
      fetchIdleSeconds: vi.fn().mockResolvedValue(null),
    });
    await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
  });

  it("stays quiet when the running check fails", async () => {
    const { show } = setup({
      fetchRunning: vi.fn().mockRejectedValue(new Error("ipc down")),
    });
    await act(async () => {});
    expect(show).not.toHaveBeenCalled();
  });

  it("throttles: a second poll inside the throttle does not re-show", async () => {
    const { show, rerender } = setup({ pollMs: 50 });
    await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
    nowMs += 10 * 60_000; // 10 min < 30 min throttle
    rerender();
    await new Promise((r) => setTimeout(r, 120));
    expect(show).toHaveBeenCalledTimes(1);
    nowMs += 25 * 60_000; // now past the throttle
    await waitFor(() => expect(show).toHaveBeenCalledTimes(2));
  });

  it("logs and carries on when the show call rejects", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    setup({ show: vi.fn().mockRejectedValue(new Error("no window")) });
    await waitFor(() => expect(err).toHaveBeenCalled());
    err.mockRestore();
  });

  it("does nothing outside Tauri", async () => {
    const { fetchRunning } = setup({ enabled: false });
    await act(async () => {});
    expect(fetchRunning).not.toHaveBeenCalled();
  });
});
