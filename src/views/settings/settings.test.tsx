import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

const invokeMock = vi.fn();
const askMock = vi.fn();
const openMock = vi.fn();
const saveMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  ask: (...args: unknown[]) => askMock(...args),
  open: (...args: unknown[]) => openMock(...args),
  save: (...args: unknown[]) => saveMock(...args),
}));

import { SettingsView, type SettingsSectionId } from "./index";
import type { UseA11yPrefs } from "../../lib/use-a11y-prefs";
import type { UseSignalCapture } from "../../lib/use-signal-capture";
import type { UseRoundingPrefs } from "../../lib/use-rounding-prefs";
import type { UseDateTimeFormat } from "../../lib/use-datetime-format";

function stubRounding(
  overrides: Partial<UseRoundingPrefs> = {},
): UseRoundingPrefs {
  return {
    rounding: { intervalMinutes: 0, mode: "nearest" },
    setIntervalMinutes: vi.fn(),
    setMode: vi.fn(),
    ...overrides,
  };
}

type WithInternals = { __TAURI_INTERNALS__?: unknown };

function stubA11y(overrides: Partial<UseA11yPrefs> = {}): UseA11yPrefs {
  return {
    theme: "system",
    textScale: "md",
    highContrast: false,
    reduceMotion: false,
    colorblindSafe: false,
    announce: true,
    alwaysFocusRing: false,
    detectionPrompts: "subtle",
    ambiguityDefault: "prompt",
    setTheme: vi.fn(),
    setTextScale: vi.fn(),
    setHighContrast: vi.fn(),
    setReduceMotion: vi.fn(),
    setColorblindSafe: vi.fn(),
    setAnnounce: vi.fn(),
    setAlwaysFocusRing: vi.fn(),
    setDetectionPrompts: vi.fn(),
    setAmbiguityDefault: vi.fn(),
    ...overrides,
  };
}

function stubCapture(
  overrides: Partial<UseSignalCapture> = {},
): UseSignalCapture {
  return {
    status: { active: false, path: null, bytesWritten: 0 },
    error: null,
    start: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
    refresh: vi.fn(async () => undefined),
    ...overrides,
  };
}

beforeEach(() => {
  invokeMock.mockReset();
  askMock.mockReset();
  openMock.mockReset();
  saveMock.mockReset();
});

afterEach(() => {
  delete (globalThis as WithInternals).__TAURI_INTERNALS__;
});

describe("SettingsView (browser-dev mode)", () => {
  it("renders the Activity log section only when the activityLog prop is supplied (#190)", () => {
    const { rerender } = render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
      />,
    );
    // Absent by default (the optional prop).
    expect(
      screen.queryByRole("switch", { name: /save activity log/i }),
    ).toBeNull();
    rerender(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
        activityLog={{
          settings: { enabled: false, retentionDays: 7, minSpanMinutes: 5 },
          error: null,
          setEnabled: vi.fn(async () => undefined),
          setRetentionDays: vi.fn(async () => undefined),
          setMinSpanMinutes: vi.fn(async () => undefined),
          deleteAll: vi.fn(async () => undefined),
          exportToFile: vi.fn(async () => undefined),
        }}
      />,
    );
    expect(
      screen.getByRole("switch", { name: /save activity log/i }),
    ).toBeTruthy();
  });

  it("points to the Data tab for the privacy guarantees (moved there)", () => {
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
      />,
    );
    expect(screen.getByText(/local-first & open source/i)).toBeTruthy();
    expect(
      screen.getByText(/full privacy guarantees and your storage controls/i),
    ).toBeTruthy();
    // The verbatim guarantees now render in the Data tab, not Settings.
    expect(screen.queryByText(/Everything is stored locally/i)).toBeNull();
    expect(
      screen.queryByText(
        /Window titles are read locally and never leave the device\./i,
      ),
    ).toBeNull();
  });

  it("renders the Source on GitHub · Apache-2.0 attribution with a real link", () => {
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
      />,
    );
    const link = screen.getByRole("link", { name: /source on github/i });
    expect(link.getAttribute("href")).toBe(
      "https://github.com/drmowinckels/cairn",
    );
    expect(link.getAttribute("rel")).toMatch(/noopener/);
  });

  it("renders an exclusion list (or its empty hint) with at least one signal", () => {
    const { container } = render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
      />,
    );
    // Either there's an exclusion list section, OR the empty hint is shown.
    expect(container.querySelector(".excl-list, .settings-block")).toBeTruthy();
  });

  it("hides the rounding control when no rounding prefs are provided", () => {
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
      />,
    );
    expect(screen.queryByLabelText(/rounding interval/i)).toBeNull();
  });

  it("changing the rounding interval calls setIntervalMinutes", () => {
    const rounding = stubRounding();
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
        rounding={rounding}
      />,
    );
    fireEvent.change(screen.getByLabelText(/rounding interval/i), {
      target: { value: "15" },
    });
    expect(rounding.setIntervalMinutes).toHaveBeenCalledWith(15);
  });

  it("shows the direction control only when rounding is active, and sets the mode", () => {
    const off = stubRounding();
    const { rerender } = render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
        rounding={off}
      />,
    );
    expect(screen.queryByRole("radiogroup", { name: /direction/i })).toBeNull();

    const active = stubRounding({
      rounding: { intervalMinutes: 15, mode: "nearest" },
    });
    rerender(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
        rounding={active}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: /^up$/i }));
    expect(active.setMode).toHaveBeenCalledWith("up");
  });

  it("clicking an accessibility toggle calls the matching a11y setter", () => {
    const a11y = stubA11y({ highContrast: false });
    render(
      <SettingsView density="comfy" a11y={a11y} capture={stubCapture()} />,
    );
    const sw = screen.getByRole("switch", { name: /high contrast/i });
    fireEvent.click(sw);
    expect(a11y.setHighContrast).toHaveBeenCalledWith(true);
  });

  it("renders the Theme control with the current pref checked", () => {
    const a11y = stubA11y({ theme: "dark" });
    render(
      <SettingsView density="comfy" a11y={a11y} capture={stubCapture()} />,
    );
    const group = screen.getByRole("radiogroup", { name: /^theme$/i });
    expect(group).toBeTruthy();
    const dark = screen.getByRole("radio", { name: /^dark$/i });
    expect(dark.getAttribute("aria-checked")).toBe("true");
  });

  it("selecting a theme calls setTheme with the chosen pref", () => {
    const a11y = stubA11y({ theme: "system" });
    render(
      <SettingsView density="comfy" a11y={a11y} capture={stubCapture()} />,
    );
    fireEvent.click(screen.getByRole("radio", { name: /^dark$/i }));
    expect(a11y.setTheme).toHaveBeenCalledWith("dark");
  });

  it("renders the text-scale segmented control with the active option highlighted", () => {
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y({ textScale: "lg" })}
        capture={stubCapture()}
      />,
    );
    const group = screen.getByRole("radiogroup", { name: /text size/i });
    const active = Array.from(
      group.querySelectorAll<HTMLElement>('[role="radio"]'),
    ).find((b) => b.getAttribute("aria-checked") === "true");
    expect(active).toBeTruthy();
  });

  it("hides the popover-size control when no popoverSize prop is given", () => {
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
      />,
    );
    expect(
      screen.queryByRole("radiogroup", { name: /popover size/i }),
    ).toBeNull();
  });

  it("renders the popover-size control and drives setSize", () => {
    const setSize = vi.fn();
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
        popoverSize={{ size: "compact", setSize }}
      />,
    );
    const group = screen.getByRole("radiogroup", { name: /popover size/i });
    const compact = screen.getByRole("radio", { name: /compact/i });
    expect(compact.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: /large/i }));
    expect(setSize).toHaveBeenCalledWith("large");
    expect(group).toBeTruthy();
  });

  it("hides the tray-detail toggle when no trayDetail prop is given", () => {
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
      />,
    );
    expect(
      screen.queryByRole("switch", { name: /show project in menu bar/i }),
    ).toBeNull();
  });

  it("renders the tray-detail toggle and drives setEnabled", () => {
    const setEnabled = vi.fn();
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
        trayDetail={{ enabled: false, setEnabled }}
      />,
    );
    const sw = screen.getByRole("switch", {
      name: /show project in menu bar/i,
    });
    fireEvent.click(sw);
    expect(setEnabled).toHaveBeenCalledWith(true);
  });

  it("hides the long-running warning rows when no prefs are given", () => {
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
      />,
    );
    expect(
      screen.queryByRole("switch", { name: /warn about long-running timers/i }),
    ).toBeNull();
  });

  it("hides the long-running threshold while the warning is off", () => {
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
        longRunning={{
          prefs: { enabled: false, afterMinutes: 240 },
          setEnabled: vi.fn(),
          setAfterMinutes: vi.fn(),
        }}
      />,
    );
    expect(
      screen.getByRole("switch", { name: /warn about long-running timers/i }),
    ).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: /warn after/i })).toBeNull();
  });

  it("renders the long-running warning toggle and threshold and drives both setters", () => {
    const setEnabled = vi.fn();
    const setAfterMinutes = vi.fn();
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
        longRunning={{
          prefs: { enabled: true, afterMinutes: 240 },
          setEnabled,
          setAfterMinutes,
        }}
      />,
    );
    fireEvent.change(screen.getByRole("combobox", { name: /warn after/i }), {
      target: { value: "480" },
    });
    expect(setAfterMinutes).toHaveBeenCalledWith(480);
    fireEvent.click(
      screen.getByRole("switch", { name: /warn about long-running timers/i }),
    );
    expect(setEnabled).toHaveBeenCalledWith(false);
  });

  it("renders the Default ambiguity behaviour segmented control with the active option highlighted", () => {
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y({ ambiguityDefault: "log-to-uncategorized" })}
        capture={stubCapture()}
      />,
    );
    const group = screen.getByRole("radiogroup", {
      name: /default ambiguity behaviour/i,
    });
    const active = Array.from(
      group.querySelectorAll<HTMLElement>('[role="radio"]'),
    ).find((b) => b.getAttribute("aria-checked") === "true");
    expect(active?.textContent).toMatch(/Uncategorized/i);
  });

  it("clicking an ambiguity option calls setAmbiguityDefault with the new value", () => {
    const a11y = stubA11y({ ambiguityDefault: "prompt" });
    render(
      <SettingsView density="comfy" a11y={a11y} capture={stubCapture()} />,
    );
    const group = screen.getByRole("radiogroup", {
      name: /default ambiguity behaviour/i,
    });
    const skipBtn = Array.from(
      group.querySelectorAll<HTMLElement>('[role="radio"]'),
    ).find((b) => b.textContent === "Skip");
    expect(skipBtn).toBeTruthy();
    fireEvent.click(skipBtn!);
    expect(a11y.setAmbiguityDefault).toHaveBeenCalledExactlyOnceWith("skip");
  });

  it("does not call IPC in browser-dev mode", async () => {
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
      />,
    );
    await waitFor(() => {});
    expect(invokeMock).not.toHaveBeenCalled();
  });

  describe("Shortcuts card (issue #33)", () => {
    it("renders one row per binding listed in SHORTCUTS", () => {
      render(
        <SettingsView
          density="comfy"
          a11y={stubA11y()}
          capture={stubCapture()}
        />,
      );
      const heading = screen.getByRole("heading", { name: /^shortcuts$/i });
      const section = heading.closest("section")!;
      const items = section.querySelectorAll("li[data-shortcut-id]");
      expect(items.length).toBe(6);
      const ids = Array.from(items).map((li) =>
        li.getAttribute("data-shortcut-id"),
      );
      expect(ids).toEqual([
        "toggle-popover",
        "toggle-timer",
        "command-palette",
        "switch-view",
        "confirm",
        "dismiss",
      ]);
    });

    it("renders each binding's keys as <Kbd> chips, verbatim", () => {
      render(
        <SettingsView
          density="comfy"
          a11y={stubA11y()}
          capture={stubCapture()}
        />,
      );
      const togglePopover = document.querySelector(
        'li[data-shortcut-id="toggle-popover"]',
      )!;
      const kbds = Array.from(togglePopover.querySelectorAll(".kbd")).map(
        (el) => el.textContent,
      );
      expect(kbds).toEqual(["⌃", "⌥", "T"]);

      const toggleTimer = document.querySelector(
        'li[data-shortcut-id="toggle-timer"]',
      )!;
      const ttKbds = Array.from(toggleTimer.querySelectorAll(".kbd")).map(
        (el) => el.textContent,
      );
      expect(ttKbds).toEqual(["⌃", "⌥", "␣"]);

      const switchView = document.querySelector(
        'li[data-shortcut-id="switch-view"]',
      )!;
      const svKbds = Array.from(switchView.querySelectorAll(".kbd")).map(
        (el) => el.textContent,
      );
      expect(svKbds).toEqual(["1", "4"]);
      // Range dash sits between the two Kbd chips so the user reads "1 – 4".
      expect(switchView.textContent).toContain("–");
    });

    it("does not render a fake 'Reset to defaults' shortcuts button", () => {
      // Shortcuts are display-only constants — there is nothing to
      // reset, so the no-op button was removed rather than left as a
      // control that does nothing.
      render(
        <SettingsView
          density="comfy"
          a11y={stubA11y()}
          capture={stubCapture()}
        />,
      );
      expect(
        screen.queryByRole("button", { name: /reset to defaults/i }),
      ).toBeNull();
    });
  });
});

describe("SettingsView · Diagnostics / Capture raw signals", () => {
  it("renders a Diagnostics section with the capture toggle (no About card)", () => {
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
      />,
    );
    const diagnostics = screen.getByRole("region", { name: /diagnostics/i });
    expect(diagnostics).toBeTruthy();
    expect(diagnostics.textContent).toContain("Capture raw signals");
    // The version/maker/links card now lives only in the tray's About window,
    // so its copy-diagnostics action is no longer in Settings.
    expect(
      screen.queryByRole("button", { name: /copy diagnostics/i }),
    ).toBeNull();
  });

  it("opens the confirmation dialog instead of starting capture immediately", async () => {
    const capture = stubCapture();
    render(
      <SettingsView density="comfy" a11y={stubA11y()} capture={capture} />,
    );
    fireEvent.click(
      screen.getByRole("switch", { name: /capture raw signals/i }),
    );

    const dialog = await screen.findByTestId("capture-confirm");
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toMatch(
      /troubleshooting|writes|toggle is never persisted/i,
    );
    expect(capture.start).not.toHaveBeenCalled();
  });

  it("invokes capture.start() only after the confirmation button is pressed", async () => {
    const capture = stubCapture();
    render(
      <SettingsView density="comfy" a11y={stubA11y()} capture={capture} />,
    );
    fireEvent.click(
      screen.getByRole("switch", { name: /capture raw signals/i }),
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: /I understand — capture for this session/i,
      }),
    );

    await waitFor(() => expect(capture.start).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.queryByTestId("capture-confirm")).toBeNull(),
    );
  });

  it("cancelling the dialog does not start capture", async () => {
    const capture = stubCapture();
    render(
      <SettingsView density="comfy" a11y={stubA11y()} capture={capture} />,
    );
    fireEvent.click(
      screen.getByRole("switch", { name: /capture raw signals/i }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /cancel/i }));
    await waitFor(() =>
      expect(screen.queryByTestId("capture-confirm")).toBeNull(),
    );
    expect(capture.start).not.toHaveBeenCalled();
  });

  it("clicking the toggle when active calls stop() without re-opening the dialog", () => {
    const capture = stubCapture({
      status: {
        active: true,
        path: "/tmp/cairn/debug-signals.ndjson",
        bytesWritten: 1,
      },
    });
    render(
      <SettingsView density="comfy" a11y={stubA11y()} capture={capture} />,
    );
    expect(screen.queryByTestId("capture-confirm")).toBeNull();
    fireEvent.click(
      screen.getByRole("switch", { name: /capture raw signals/i }),
    );
    expect(capture.stop).toHaveBeenCalledTimes(1);
  });

  it("renders the on-disk path while capture is active", () => {
    const capture = stubCapture({
      status: {
        active: true,
        path: "/tmp/cairn/debug-signals.ndjson",
        bytesWritten: 256,
      },
    });
    render(
      <SettingsView density="comfy" a11y={stubA11y()} capture={capture} />,
    );
    expect(screen.getByTestId("capture-path").textContent).toContain(
      "/tmp/cairn/debug-signals.ndjson",
    );
  });

  it("renders an error banner when capture.error is set", () => {
    const capture = stubCapture({ error: "boom" });
    render(
      <SettingsView density="comfy" a11y={stubA11y()} capture={capture} />,
    );
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("boom");
  });
});

describe("SettingsView — Run onboarding again (#31)", () => {
  it("clicking 'Run onboarding again' invokes the passed handler", () => {
    const onRerun = vi.fn().mockResolvedValue(undefined);
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
        onRerunOnboarding={onRerun}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /run onboarding again/i }),
    );
    expect(onRerun).toHaveBeenCalledTimes(1);
  });

  it("the 'Run onboarding again' button is disabled when no handler is wired", () => {
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
      />,
    );
    const btn = screen.getByRole("button", { name: /run onboarding again/i });
    expect(btn.hasAttribute("disabled")).toBe(true);
  });
});

describe("SettingsView · Updates section (#45)", () => {
  it("is hidden when no updatePrefs is provided", () => {
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
      />,
    );
    expect(
      screen.queryByRole("switch", { name: /check for updates/i }),
    ).toBeNull();
  });

  it("renders an off toggle and wires setEnabled", () => {
    const setEnabled = vi.fn();
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
        updatePrefs={{ enabled: false, setEnabled }}
      />,
    );
    const toggle = screen.getByRole("switch", { name: /check for updates/i });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(setEnabled).toHaveBeenCalledWith(true);
  });
});

describe("Dates & times settings (#308)", () => {
  function stubFormat(
    overrides: Partial<UseDateTimeFormat> = {},
  ): UseDateTimeFormat {
    return {
      prefs: { time: "system", date: "system" },
      setTimeFormat: vi.fn(),
      setDateFormat: vi.fn(),
      ...overrides,
    };
  }

  it("is hidden when the preference isn't wired in", () => {
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
      />,
    );
    expect(
      screen.queryByRole("radiogroup", { name: /time format/i }),
    ).toBeNull();
  });

  it("offers System, 24-hour and 12-hour, and reports the current one", () => {
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
        dateTimeFormat={stubFormat({ prefs: { time: "24h", date: "system" } })}
      />,
    );
    const group = screen.getByRole("radiogroup", { name: /time format/i });
    const labels = within(group)
      .getAllByRole("radio")
      .map((b) => b.textContent);
    expect(labels).toEqual(["System", "24-hour", "12-hour"]);
    // The chosen option is what a screen reader announces as selected.
    expect(
      within(group)
        .getByRole("radio", { name: "24-hour" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(within(group).getAllByRole("radio", { checked: true })).toHaveLength(
      1,
    );
  });

  it("choosing a time format calls setTimeFormat", () => {
    const format = stubFormat();
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
        dateTimeFormat={format}
      />,
    );
    fireEvent.click(
      within(
        screen.getByRole("radiogroup", { name: /time format/i }),
      ).getByRole("radio", { name: "12-hour" }),
    );
    expect(format.setTimeFormat).toHaveBeenCalledWith("12h");
  });

  it("choosing a date format calls setDateFormat", () => {
    const format = stubFormat();
    render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
        dateTimeFormat={format}
      />,
    );
    fireEvent.click(
      within(
        screen.getByRole("radiogroup", { name: /date format/i }),
      ).getByRole("radio", { name: "Y-M-D" }),
    );
    expect(format.setDateFormat).toHaveBeenCalledWith("ymd");
  });

  it("previews the chosen formats so the difference is visible before committing", () => {
    // The preview date is an afternoon on the 25th precisely so 12h vs 24h
    // and day- vs month-first are both legible at a glance.
    const { rerender } = render(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
        dateTimeFormat={stubFormat({ prefs: { time: "24h", date: "dmy" } })}
      />,
    );
    expect(screen.getByText(/Preview: 13:05/)).toBeTruthy();
    expect(screen.getByText(/Preview: .*25 Dec/)).toBeTruthy();

    rerender(
      <SettingsView
        density="comfy"
        a11y={stubA11y()}
        capture={stubCapture()}
        dateTimeFormat={stubFormat({ prefs: { time: "12h", date: "mdy" } })}
      />,
    );
    expect(screen.getByText(/Preview: 1:05\s*PM/i)).toBeTruthy();
    expect(screen.getByText(/Preview: .*Dec 25/)).toBeTruthy();
  });
});

describe("SettingsView — jump row", () => {
  it("lists the six groups and scrolls the chosen one into view with focus", () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollTo;
    Element.prototype.scrollTo = scroll;
    try {
      render(
        <SettingsView
          density="comfy"
          a11y={stubA11y()}
          capture={stubCapture()}
        />,
      );
      const nav = screen.getByRole("navigation", {
        name: /settings sections/i,
      });
      expect(
        Array.from(nav.querySelectorAll("button")).map((b) => b.textContent),
      ).toEqual([
        "Appearance",
        "Accessibility",
        "Tracking",
        "Time",
        "Shortcuts",
        "Advanced",
      ]);
      fireEvent.click(screen.getByRole("button", { name: /^tracking$/i }));
      const target = document.querySelector('[data-section="tracking"]');
      expect(scroll).toHaveBeenCalledWith({ top: 0, behavior: "auto" });
      expect(target?.getAttribute("tabindex")).toBe("-1");
      expect(document.activeElement).toBe(target);
    } finally {
      Element.prototype.scrollTo = original;
    }
  });

  it("a deep link to an unknown section is a no-op", () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollTo;
    Element.prototype.scrollTo = scroll;
    try {
      render(
        <SettingsView
          density="comfy"
          a11y={stubA11y()}
          capture={stubCapture()}
          scrollToSection={"nowhere" as SettingsSectionId}
        />,
      );
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      Element.prototype.scrollTo = original;
    }
  });

  it("a deep link to a block inside a group still lands (palette → diagnostics)", () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollTo;
    Element.prototype.scrollTo = scroll;
    try {
      render(
        <SettingsView
          density="comfy"
          a11y={stubA11y()}
          capture={stubCapture()}
          scrollToSection="diagnostics"
        />,
      );
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(document.activeElement?.getAttribute("data-section")).toBe(
        "diagnostics",
      );
    } finally {
      Element.prototype.scrollTo = original;
    }
  });
});
