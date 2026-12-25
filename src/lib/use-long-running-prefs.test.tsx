import { afterEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  LONG_RUNNING_DEFAULT,
  useLongRunningPrefs,
} from "./use-long-running-prefs";

const KEY = "cairn:long-running:v1";

afterEach(() => window.localStorage.clear());

describe("useLongRunningPrefs", () => {
  it("defaults to on at four hours", () => {
    const { result } = renderHook(() => useLongRunningPrefs());
    expect(result.current.prefs).toEqual(LONG_RUNNING_DEFAULT);
    expect(result.current.prefs.enabled).toBe(true);
  });

  it("persists each setter and floors the threshold at one minute", () => {
    const { result } = renderHook(() => useLongRunningPrefs());
    act(() => result.current.setEnabled(false));
    act(() => result.current.setAfterMinutes(0.4));
    expect(result.current.prefs).toEqual({ enabled: false, afterMinutes: 1 });
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? "{}")).toEqual({
      enabled: false,
      afterMinutes: 1,
    });
  });

  it("rehydrates a stored value and falls back on garbage", () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify({ enabled: false, afterMinutes: -5 }),
    );
    const { result } = renderHook(() => useLongRunningPrefs());
    expect(result.current.prefs).toEqual({
      enabled: false,
      afterMinutes: LONG_RUNNING_DEFAULT.afterMinutes,
    });
    window.localStorage.setItem(
      KEY,
      JSON.stringify({ enabled: true, afterMinutes: "240" }),
    );
    const { result: stringy } = renderHook(() => useLongRunningPrefs());
    expect(stringy.current.prefs).toEqual(LONG_RUNNING_DEFAULT);
    window.localStorage.setItem(KEY, "{not json");
    const { result: broken } = renderHook(() => useLongRunningPrefs());
    expect(broken.current.prefs).toEqual(LONG_RUNNING_DEFAULT);
  });
});
