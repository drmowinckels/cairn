import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { dueWarning, useLongRunningWarning } from "./use-long-running-warning";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-25T12:00:00Z");
const startedHoursAgo = (h: number) => ({
  id: "e1",
  startedAt: new Date(NOW - h * HOUR).toISOString(),
});

afterEach(() => vi.clearAllMocks());

function setup(
  over: Partial<Parameters<typeof useLongRunningWarning>[0]> = {},
) {
  const fetchRunning =
    over.fetchRunning ?? vi.fn().mockResolvedValue(startedHoursAgo(5));
  const fetchIdleSeconds =
    over.fetchIdleSeconds ?? vi.fn().mockResolvedValue(5);
  const show = over.show ?? vi.fn().mockResolvedValue(undefined);
  const hook = renderHook(() =>
    useLongRunningWarning({
      prefs: { enabled: true, afterMinutes: 240 },
      enabled: true,
      pollMs: 1_000_000,
      now: () => NOW,
      ...over,
      fetchRunning,
      fetchIdleSeconds,
      show,
    }),
  );
  return { ...hook, fetchRunning, fetchIdleSeconds, show };
}

describe("dueWarning", () => {
  it("is null under the threshold and counts multiples past it", () => {
    expect(dueWarning(3 * HOUR, 240)).toBeNull();
    expect(dueWarning(4 * HOUR, 240)).toBe(1);
    expect(dueWarning(7 * HOUR, 240)).toBe(1);
    expect(dueWarning(72 * HOUR, 240)).toBe(18);
  });
});

describe("useLongRunningWarning", () => {
  it("shows once a running timer passes the threshold", async () => {
    const { show } = setup();
    await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
  });

  it("skips the backend while disabled", async () => {
    const { fetchRunning, show } = setup({
      prefs: { enabled: false, afterMinutes: 240 },
    });
    await act(async () => {});
    expect(fetchRunning).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });

  it("stays quiet with no timer or a young timer", async () => {
    const quiet = setup({ fetchRunning: vi.fn().mockResolvedValue(null) });
    await act(async () => {});
    expect(quiet.show).not.toHaveBeenCalled();
    const young = setup({
      fetchRunning: vi.fn().mockResolvedValue(startedHoursAgo(3)),
    });
    await act(async () => {});
    expect(young.show).not.toHaveBeenCalled();
    expect(young.fetchIdleSeconds).not.toHaveBeenCalled();
  });

  it("waits for the user to be present, then shows on return", async () => {
    vi.useFakeTimers();
    try {
      const fetchIdleSeconds = vi.fn().mockResolvedValue(900);
      const { show } = setup({ fetchIdleSeconds, pollMs: 1000 });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(show).not.toHaveBeenCalled();
      fetchIdleSeconds.mockResolvedValue(3);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(show).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats an unknown idle reading as present", async () => {
    const { show } = setup({
      fetchIdleSeconds: vi.fn().mockResolvedValue(null),
    });
    await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
  });

  it("shows once per threshold block per entry, not every poll", async () => {
    vi.useFakeTimers();
    try {
      const fetchRunning = vi.fn().mockResolvedValue(startedHoursAgo(5));
      const { show } = setup({ fetchRunning, pollMs: 1000 });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(show).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(show).toHaveBeenCalledTimes(1);
      fetchRunning.mockResolvedValue(startedHoursAgo(9));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(show).toHaveBeenCalledTimes(2);
      fetchRunning.mockResolvedValue({ ...startedHoursAgo(9), id: "e2" });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(show).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does nothing outside Tauri", async () => {
    const { fetchRunning, show } = setup({ enabled: false });
    await act(async () => {});
    expect(fetchRunning).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });

  it("retries on the next poll when showing the window failed", async () => {
    vi.useFakeTimers();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const show = vi.fn().mockRejectedValue(new Error("window missing"));
      setup({ show, pollMs: 1000 });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(show).toHaveBeenCalledTimes(1);
      show.mockResolvedValue(undefined);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(show).toHaveBeenCalledTimes(2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(show).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      error.mockRestore();
    }
  });

  it("logs and carries on when the backend fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { show } = setup({
      fetchRunning: vi.fn().mockRejectedValue(new Error("boom")),
    });
    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(show).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
