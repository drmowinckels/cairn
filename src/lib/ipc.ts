import { invoke } from "@tauri-apps/api/core";
import type {
  Client,
  IdleResumeEvent,
  Project,
  RuleMatchEvent,
  Task,
} from "./types";
import type { Money } from "./money";
import { ROUNDING_OFF, type Rounding } from "./rounding";
import type { TrayMenuModel } from "./tray-menu";

export interface BackendEntry {
  id: string;
  projectId: string | null;
  taskId: string | null;
  description: string;
  startedAt: string;
  endedAt: string | null;
  source: string;
  ruleId: string | null;
}

export interface StartEntryInput {
  projectId?: string | null;
  taskId?: string | null;
  description?: string;
  source?: string;
  ruleId?: string | null;
}

export const inTauri =
  typeof window !== "undefined" &&
  typeof (window as unknown as { __TAURI_INTERNALS__?: unknown })
    .__TAURI_INTERNALS__ !== "undefined";

/** The OS locale (e.g. `"nb-NO"`), or `null`. The WKWebView reports `en-US`
 *  regardless of the macOS region, so date/time formatting reads the real
 *  locale from the backend instead of `navigator.language`. */
export async function systemLocale(): Promise<string | null> {
  if (!inTauri) return null;
  return invoke<string | null>("system_locale");
}

export async function listClients(): Promise<Client[]> {
  if (!inTauri) return [];
  return invoke<Client[]>("list_clients");
}

export interface SaveClientInput {
  id?: string | null;
  name: string;
  color?: string | null;
  archived?: boolean;
  address?: string | null;
  taxId?: string | null;
}

export async function saveClient(client: SaveClientInput): Promise<Client> {
  return invoke<Client>("save_client", { client });
}

export async function deleteClient(id: string): Promise<void> {
  await invoke("delete_client", { id });
}

export async function listProjects(): Promise<Project[]> {
  if (!inTauri) return [];
  return invoke<Project[]>("list_projects");
}

export interface SaveProjectInput {
  id?: string | null;
  name: string;
  clientId?: string | null;
  color: string;
  archived?: boolean;
  estimateHours?: number | null;
  /** Per-project rounding override (#107). Omit/`null` = inherit global. */
  rounding?: Rounding | null;
  /** New entries snapshot this at creation (#109). Omit = false. */
  billableDefault?: boolean;
}

export async function saveProject(project: SaveProjectInput): Promise<Project> {
  return invoke<Project>("save_project", { project });
}

export async function deleteProject(id: string): Promise<void> {
  await invoke("delete_project", { id });
}

export async function projectBudgetStatus(
  projectId: string,
): Promise<import("./types").ProjectBudgetStatus> {
  return invoke<import("./types").ProjectBudgetStatus>(
    "project_budget_status",
    { projectId },
  );
}

export async function listTasks(projectId?: string | null): Promise<Task[]> {
  if (!inTauri) return [];
  // `?? []` guards the a11y audit's stubbed `invoke` (returns null), mirroring
  // `listConnectors`; a real backend always returns an array.
  return (
    (await invoke<Task[]>("list_tasks", { projectId: projectId ?? null })) ?? []
  );
}

export interface SaveTaskInput {
  id?: string | null;
  projectId: string;
  name: string;
  archived?: boolean;
}

export async function saveTask(task: SaveTaskInput): Promise<Task> {
  return invoke<Task>("save_task", { task });
}

export async function deleteTask(id: string): Promise<void> {
  await invoke("delete_task", { id });
}

/** Entries for a local day (`YYYY-MM-DD`). The Today view passes today by
 *  default and steps the date back for past-day editing. */
export async function listDay(date: string): Promise<BackendEntry[]> {
  if (!inTauri) return [];
  return invoke<BackendEntry[]>("list_day", { date });
}

export interface BackendWeekDay {
  day: string;
  date: string;
  hours: number;
  segments: Array<[string, number]>;
  today: boolean;
  future: boolean;
  weekend: boolean;
}

export async function listWeek(): Promise<BackendWeekDay[]> {
  if (!inTauri) return [];
  return invoke<BackendWeekDay[]>("list_week");
}

export type ReportRange = "week" | "month" | "quarter" | "year";

export interface ReportProjectSlice {
  projectId: string | null;
  /** The remote project a connector task belongs to (#110), set only when the
   *  slice groups project-less entries attributed to a remote task; `null`
   *  whenever `projectId` is set (the backend always sends it). */
  remoteProjectName?: string | null;
  seconds: number;
}

export interface ReportDayBucket {
  date: string;
  byProject: ReportProjectSlice[];
}

export interface ReportSourceSplit {
  rule: number;
  calendar: number;
  manual: number;
}

export interface ReportSummary {
  totalSeconds: number;
  prevTotalSeconds: number;
  byDay: ReportDayBucket[];
  byProject: ReportProjectSlice[];
  bySource: ReportSourceSplit;
}

export async function reportSummary(
  range: ReportRange,
  rounding: Rounding = ROUNDING_OFF,
  anchor?: string,
): Promise<ReportSummary | null> {
  if (!inTauri) return null;
  return invoke<ReportSummary>("report_summary", { range, rounding, anchor });
}

export interface BackendRule {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  body: unknown;
}

export async function listRules(): Promise<BackendRule[]> {
  if (!inTauri) return [];
  return invoke<BackendRule[]>("list_rules");
}

/** One `app.category` value and the foreground apps that map to it (#189).
 *  Mirrors the Rust `AppCategory` bundled in `app_categories.json`. */
export interface AppCategory {
  category: string;
  label: string;
  apps: string[];
}

/** The bundled app→category table powering the `app.category` rule
 *  condition's helper text. Empty outside Tauri (fixture mode). */
export async function listAppCategories(): Promise<AppCategory[]> {
  if (!inTauri) return [];
  return invoke<AppCategory[]>("list_app_categories");
}

export interface SaveRuleInput {
  id: string | null;
  name: string;
  enabled: boolean;
  priority: number;
  body: unknown;
}

export async function saveRule(rule: SaveRuleInput): Promise<BackendRule> {
  return invoke<BackendRule>("save_rule", { rule });
}

export async function deleteRule(id: string): Promise<void> {
  await invoke("delete_rule", { id });
}

/**
 * Reorder all rules by id (issue #15). The backend assigns dense
 * priorities `10, 20, 30, …` in the order given and reloads the
 * matcher cache so the next snapshot tick uses the new order.
 * Outside Tauri this is a no-op — the frontend optimistic reorder
 * is the only persistence layer in fixture mode.
 */
export async function reorderRules(ids: string[]): Promise<void> {
  if (!inTauri) return;
  await invoke("reorder_rules", { ids });
}

export type ExclusionKind = "app" | "domain" | "window";

export interface BackendExclusion {
  id: string;
  kind: ExclusionKind;
  value: string;
}

export async function listExclusions(): Promise<BackendExclusion[]> {
  if (!inTauri) return [];
  return invoke<BackendExclusion[]>("list_exclusions");
}

export async function saveExclusion(
  kind: ExclusionKind,
  value: string,
): Promise<BackendExclusion> {
  return invoke<BackendExclusion>("save_exclusion", { input: { kind, value } });
}

export async function deleteExclusion(id: string): Promise<void> {
  await invoke("delete_exclusion", { id });
}

export interface UpdateEntryInput {
  id: string;
  projectId?: string | null;
  taskId?: string | null;
  description?: string;
  startedAt?: string;
  endedAt?: string | null;
}

export async function updateEntry(
  input: UpdateEntryInput,
): Promise<BackendEntry> {
  return invoke<BackendEntry>("update_entry", { input });
}

export interface CreateEntryInput {
  projectId?: string | null;
  taskId?: string | null;
  description?: string;
  /** RFC 3339 timestamp. Required. */
  startedAt: string;
  /** RFC 3339 timestamp. `null` / omitted ⇒ open-ended (running). */
  endedAt?: string | null;
  source?: string;
  /** Links this entry back to the activity-log span it was created from
   *  (#190 follow-up), so the review surface can tell the span is now
   *  categorized. */
  activityRowId?: number | null;
}

export async function createEntry(
  input: CreateEntryInput,
): Promise<BackendEntry> {
  return invoke<BackendEntry>("create_entry", { input });
}

export async function deleteEntry(id: string): Promise<void> {
  await invoke("delete_entry", { id });
}

export async function currentRunning(): Promise<BackendEntry | null> {
  if (!inTauri) return null;
  return invoke<BackendEntry | null>("current_running");
}

export async function startEntry(
  input: StartEntryInput,
): Promise<BackendEntry> {
  return invoke<BackendEntry>("start_entry", { input });
}

export async function stopEntry(id: string): Promise<BackendEntry> {
  return invoke<BackendEntry>("stop_entry", { id });
}

export async function hidePopover(): Promise<void> {
  if (!inTauri) return;
  await invoke("hide_popover");
}

export async function setPinned(pinned: boolean): Promise<void> {
  if (!inTauri) return;
  await invoke("set_pinned", { pinned });
}

export async function setPopoverSize(
  width: number,
  height: number,
): Promise<void> {
  if (!inTauri) return;
  await invoke("set_popover_size", { width, height });
}

export interface DataPaths {
  dataDir: string;
  dbPath: string;
  pendingImport: string | null;
}

export async function dataPaths(): Promise<DataPaths> {
  return invoke<DataPaths>("data_paths");
}

export async function exportBackup(dest: string): Promise<string> {
  return invoke<string>("export_backup", { dest });
}

export async function stageImport(src: string): Promise<string> {
  return invoke<string>("stage_import", { src });
}

export async function cancelPendingImport(): Promise<void> {
  await invoke("cancel_pending_import");
}

export async function exportCsv(
  dest: string,
  rounding: Rounding = ROUNDING_OFF,
): Promise<string> {
  return invoke<string>("export_csv", { dest, rounding });
}

export async function suggestedBackupName(): Promise<string> {
  return invoke<string>("suggested_backup_name");
}

export async function suggestedCsvName(): Promise<string> {
  return invoke<string>("suggested_csv_name");
}

/**
 * Versioned structured export (#109) — the contract downstream plugins
 * consume. `from`/`to` are optional RFC 3339 bounds on `startedAt`
 * (inclusive / exclusive).
 */
export async function exportJson(
  dest: string,
  rounding: Rounding = ROUNDING_OFF,
  from?: string,
  to?: string,
): Promise<string> {
  return invoke<string>("export_entries_json", {
    dest,
    rounding,
    from: from ?? null,
    to: to ?? null,
  });
}

export async function suggestedJsonName(): Promise<string> {
  return invoke<string>("suggested_json_name");
}

export async function deleteEverything(): Promise<void> {
  await invoke("delete_everything");
}

/**
 * Metadata for a single file under the data directory, surfaced to the
 * UI by the "View what's stored" privacy action. Only file names + byte
 * sizes are read — never file contents (PRIVACY.md, issue #24).
 */
export interface DataFileInfo {
  name: string;
  sizeBytes: number;
}

export async function listDataFiles(): Promise<DataFileInfo[]> {
  if (!inTauri) return [];
  return invoke<DataFileInfo[]>("list_data_files");
}

export async function revealDataFolder(): Promise<void> {
  if (!inTauri) return;
  await invoke("reveal_data_folder");
}

export interface AutoBackupSettings {
  enabled: boolean;
  dir: string | null;
  intervalHours: number;
  keep: number;
}

export interface AutoBackupStatus {
  lastBackupAt: string | null;
  count: number;
}

export const AUTO_BACKUP_DEFAULTS: AutoBackupSettings = {
  enabled: false,
  dir: null,
  intervalHours: 24,
  keep: 14,
};

export async function getAutoBackupSettings(): Promise<AutoBackupSettings> {
  if (!inTauri) return { ...AUTO_BACKUP_DEFAULTS };
  return invoke<AutoBackupSettings>("get_auto_backup_settings");
}

export async function setAutoBackupSettings(
  settings: AutoBackupSettings,
): Promise<AutoBackupSettings> {
  if (!inTauri) return settings;
  return invoke<AutoBackupSettings>("set_auto_backup_settings", { settings });
}

export async function autoBackupStatus(): Promise<AutoBackupStatus> {
  if (!inTauri) return { lastBackupAt: null, count: 0 };
  return invoke<AutoBackupStatus>("auto_backup_status");
}

export async function backupNow(): Promise<string> {
  return invoke<string>("backup_now");
}

export type CalendarKind = "url" | "file";

export interface CalendarSource {
  id: string;
  kind: CalendarKind;
  label: string;
  location: string;
  pollSeconds: number;
  enabled: boolean;
  lastSyncedAt: string | null;
  lastEtag: string | null;
  lastModified: string | null;
  lastError: string | null;
}

export interface AddCalendarInput {
  kind: CalendarKind;
  label: string;
  /**
   * For `url`: full subscription URL including any secret token (stored
   * in the OS keychain; never persisted to SQLite).
   * For `file`: absolute path on disk.
   */
  raw: string;
}

export interface UpdateCalendarInput {
  id: string;
  label?: string;
  pollSeconds?: number;
  enabled?: boolean;
}

export interface ActiveCalendarEvent {
  sourceId: string;
  sourceLabel: string;
  uid: string;
  summary: string;
  start: string;
  end: string;
  allDay: boolean;
  attendees: string[];
}

export interface CalendarSyncStatus {
  sourceId: string;
  lastSyncedAt: string | null;
  lastError: string | null;
  eventCount: number;
}

export async function listCalendarSources(): Promise<CalendarSource[]> {
  if (!inTauri) return [];
  return invoke<CalendarSource[]>("list_calendar_sources");
}

export async function addCalendarSource(
  input: AddCalendarInput,
): Promise<CalendarSource> {
  return invoke<CalendarSource>("add_calendar_source", { input });
}

export async function updateCalendarSource(
  input: UpdateCalendarInput,
): Promise<CalendarSource> {
  return invoke<CalendarSource>("update_calendar_source", { input });
}

export async function removeCalendarSource(id: string): Promise<void> {
  await invoke("remove_calendar_source", { id });
}

export async function refreshCalendarSource(
  id: string,
): Promise<CalendarSource> {
  return invoke<CalendarSource>("refresh_calendar_source", { id });
}

export async function currentCalendarEvents(): Promise<ActiveCalendarEvent[]> {
  if (!inTauri) return [];
  return invoke<ActiveCalendarEvent[]>("current_calendar_events");
}

/**
 * Next `limit` calendar events strictly after now, across every
 * enabled source, sorted by start time (#20). Backend clamps `limit`
 * to 1..=10.
 */
export async function upcomingCalendarEvents(
  limit = 3,
): Promise<ActiveCalendarEvent[]> {
  if (!inTauri) return [];
  return invoke<ActiveCalendarEvent[]>("upcoming_calendar_events", { limit });
}

export async function calendarSyncStatus(): Promise<CalendarSyncStatus[]> {
  if (!inTauri) return [];
  return invoke<CalendarSyncStatus[]>("calendar_sync_status");
}

export interface SignalCalendarEvent {
  title: string;
  sourceLabel: string;
  attendees: string[];
  allDay: boolean;
}

/**
 * The live `SignalSnapshot` the rules engine evaluates against. The
 * shape mirrors `rules::SignalSnapshot` 1:1. Today only window + app +
 * calendar are populated; git / browser / IDE folder land in follow-up
 * collector work.
 */
export interface SignalSnapshot {
  ideFolder: string | null;
  gitBranch: string | null;
  windowTitle: string | null;
  appName: string | null;
  browserDomain: string | null;
  calendar: SignalCalendarEvent[];
}

export async function currentSnapshot(): Promise<SignalSnapshot | null> {
  if (!inTauri) return null;
  return invoke<SignalSnapshot>("current_snapshot");
}

/**
 * Seconds since the last user input, or `null` when the host can't report
 * idle (permission denied / unsupported) or we're outside Tauri. Read-only
 * and ephemeral — the working-hours reminder (#99) polls this. No content,
 * just a count, so the privacy contract holds.
 */
export async function idleSeconds(): Promise<number | null> {
  if (!inTauri) return null;
  return invoke<number | null>("idle_seconds");
}

/** Payload of a `dry_run_rules` IPC result. Mirrors `rules::RuleMatch`. */
export interface DryRunResult {
  ruleId: string;
  ruleName: string;
  confidence: "suggestive" | "strict";
  project: string | null;
  tags: string[];
  /** Pre-substituted description (no `{tokens}` left). Empty when the
   *  rule has no `descriptionTemplate`. */
  description: string;
}

/** Snapshot fields the Test bench sends to the backend. Mirrors
 *  `rules::SignalSnapshot` for the fields the bench exposes today
 *  (folder / branch / title); the other fields default server-side. */
export interface DryRunSnapshot {
  ideFolder?: string | null;
  gitBranch?: string | null;
  windowTitle?: string | null;
  appName?: string | null;
  browserDomain?: string | null;
}

/**
 * Evaluate the current rule set against a user-constructed snapshot.
 * Powers the rule editor's Test bench (issue #13). Returns `null`
 * when no rule matches — the bench renders a "no match" row in that
 * case so the user knows the call landed.
 *
 * Outside Tauri (Vite dev / vitest with no IPC mock) we return
 * `null` instead of throwing, so the bench in a fixture-only build
 * shows the no-match state instead of an error.
 */
export async function dryRunRules(
  snapshot: DryRunSnapshot,
): Promise<DryRunResult | null> {
  if (!inTauri) return null;
  return invoke<DryRunResult | null>("dry_run_rules", { snapshot });
}

export type IdleChoice =
  | "keep"
  | "discard"
  | "break"
  | "discard-continue"
  | "new-session";

export interface ResolveIdleInput {
  entryId: string;
  since: string;
  until: string;
  choice: IdleChoice;
}

export async function resolveIdle(
  input: ResolveIdleInput,
): Promise<BackendEntry | null> {
  return invoke<BackendEntry | null>("resolve_idle", { input });
}

export async function pendingIdle(): Promise<IdleResumeEvent | null> {
  if (!inTauri) return null;
  return invoke<IdleResumeEvent | null>("pending_idle");
}

export async function dismissIdle(): Promise<void> {
  if (!inTauri) return;
  await invoke("dismiss_idle");
}

/** Confirm the idle window's webview has painted (#261). The backend shows
 *  the idle prompt click-through until this lands, then makes it interactive
 *  and cancels the paint watchdog — so a webview that never renders can't
 *  become an invisible, always-on-top input trap. */
export async function idleWindowPainted(): Promise<void> {
  if (!inTauri) return;
  await invoke("idle_window_painted");
}

/** Confirm the About window's webview has painted (#300). The backend shows
 *  the About window click-through until this lands, then makes it
 *  interactive, focuses it and cancels the paint watchdog — mirrors
 *  `idleWindowPainted`, so a webview that never renders can't become an
 *  invisible, always-on-top input trap. */
export async function aboutWindowPainted(): Promise<void> {
  if (!inTauri) return;
  await invoke("about_window_painted");
}

/** Show the suggestion-notification overlay window and forward `payload`
 *  to it (#267). Called by `useSuggestionNotifier` when the "Detection
 *  prompts" setting is `"notification"` and a Suggestive/`Prompt` rule
 *  match arrives — the backend never decides this on its own, since
 *  `DetectionPrompts` is a frontend-only preference. */
export async function showSuggestionNotification(
  payload: RuleMatchEvent,
): Promise<void> {
  if (!inTauri) return;
  await invoke("show_suggestion_notification", { payload });
}

/** Show the working-hours "not tracking" reminder in the notify window
 *  (#99, #348). The popover's `useWorkingHoursReminder` decides when. */
export async function showTrackingReminder(): Promise<void> {
  if (!inTauri) return;
  await invoke("show_tracking_reminder");
}

/** Show the "still tracking?" warning for a timer that has run past the
 *  user's threshold. The popover's `useLongRunningWarning` decides when. */
export async function showLongRunningWarning(): Promise<void> {
  if (!inTauri) return;
  await invoke("show_long_running_warning");
}

/** The most recent suggestion-notification payload, or `null`. The
 *  notification window fetches this on mount to cover the cold-start race
 *  where its webview wasn't yet listening when `showSuggestionNotification`
 *  emitted the event (#267, mirrors `pendingIdle`). */
export async function pendingNotification(): Promise<RuleMatchEvent | null> {
  if (!inTauri) return null;
  return invoke<RuleMatchEvent | null>("pending_notification");
}

/** Dismiss the suggestion notification: clears the pending state and hides
 *  the notify window (#267, mirrors `dismissIdle`). */
export async function dismissSuggestionNotification(): Promise<void> {
  if (!inTauri) return;
  await invoke("dismiss_suggestion_notification");
}

/** Confirm the notification window's webview has painted (#267). The
 *  backend shows the notification click-through until this lands, then
 *  makes it interactive and cancels the paint watchdog — mirrors
 *  `idleWindowPainted`, but the backend deliberately does not steal OS
 *  focus for this window (it's a dismissible proposal, not a forced
 *  choice). */
export async function notificationWindowPainted(): Promise<void> {
  if (!inTauri) return;
  await invoke("notification_window_painted");
}

/** Whether Cairn gates Entracte's breaks to run only while a timer runs
 *  (#48). The sister app is driven over its local IPC; off by default. */
export async function getEntracteGate(): Promise<boolean> {
  if (!inTauri) return false;
  return (await invoke<boolean>("get_entracte_gate")) === true;
}

/** Persist the Entracte gate toggle, returning the stored state. Turning
 *  it off hands Entracte back (resume) immediately. */
export async function setEntracteGate(enabled: boolean): Promise<boolean> {
  if (!inTauri) return enabled;
  return invoke<boolean>("set_entracte_gate", { enabled });
}

/** Whether launch-at-login is currently registered. */
export async function autostartEnabled(): Promise<boolean> {
  if (!inTauri) return false;
  return invoke<boolean>("autostart_enabled");
}

/** Enable/disable launch-at-login, returning the resulting state. The
 *  backend refuses to register a dev/unpackaged build — which would bake a
 *  `target/debug` path into the login item (#261) — and rejects with an
 *  explanatory message. Outside Tauri this just echoes the request so the
 *  dev-harness toggle still reflects the user's intent. */
export async function setAutostart(enable: boolean): Promise<boolean> {
  if (!inTauri) return enable;
  return invoke<boolean>("set_autostart", { enable });
}

export interface SnoozeSnapshot {
  rules: Array<[string, string]>;
  global: string | null;
}

export async function snoozeRule(
  ruleId: string,
  durationSeconds: number,
): Promise<void> {
  await invoke("snooze_rule", {
    input: { ruleId, durationSeconds },
  });
}

export async function snoozeAll(durationSeconds: number): Promise<void> {
  await invoke("snooze_all", { input: { durationSeconds } });
}

export async function unsnoozeAll(): Promise<void> {
  await invoke("unsnooze_all");
}

export async function listSnoozes(): Promise<SnoozeSnapshot> {
  if (!inTauri) return { rules: [], global: null };
  return invoke<SnoozeSnapshot>("list_snoozes");
}

/**
 * Status payload for the debug "Capture raw signals" mode. Mirrors
 * `signals::capture::CaptureStatus`. Returned by `signal_capture_status`
 * and used by `useSignalCapture` to drive the footer banner.
 */
export interface SignalCaptureStatus {
  active: boolean;
  /** Absolute path of the on-disk ndjson file while active. */
  path: string | null;
  /** Running counter of bytes appended since `start_signal_capture`. */
  bytesWritten: number;
}

/**
 * Start the debug raw-signal capture. Returns the absolute path of
 * the `debug-signals.ndjson` file. The toggle is never persisted; a
 * fresh launch always starts off.
 */
export async function startSignalCapture(): Promise<string> {
  return invoke<string>("start_signal_capture");
}

/**
 * Stop the writer, flush, close, and delete the ndjson file.
 */
export async function stopSignalCapture(): Promise<void> {
  await invoke("stop_signal_capture");
}

/**
 * Poll status for the footer banner. Outside Tauri (Vite dev /
 * vitest) the status is permanently inactive.
 */
export async function signalCaptureStatus(): Promise<SignalCaptureStatus> {
  if (!inTauri) {
    return { active: false, path: null, bytesWritten: 0 };
  }
  return invoke<SignalCaptureStatus>("signal_capture_status");
}

/** Lowest selectable minimum activity length (#313), in minutes — also the
 *  default. Mirrors Rust `activity_log::MIN_SPAN_MINUTES_FLOOR`; the backend
 *  raises anything smaller, so the UI must never offer a lower value. */
export const ACTIVITY_MIN_SPAN_FLOOR_MINUTES = 5;

/** Opt-in activity-log settings (#190). Mirrors Rust `ActivityLogSettings`.
 *  `retentionDays === 0` means "keep until I delete"; `minSpanMinutes` is the
 *  shortest span offered for review (#313). */
export interface ActivityLogSettings {
  enabled: boolean;
  retentionDays: number;
  minSpanMinutes: number;
}

export const ACTIVITY_LOG_DEFAULTS: ActivityLogSettings = {
  enabled: false,
  retentionDays: 7,
  minSpanMinutes: ACTIVITY_MIN_SPAN_FLOOR_MINUTES,
};

export async function getActivityLogSettings(): Promise<ActivityLogSettings> {
  if (!inTauri) return ACTIVITY_LOG_DEFAULTS;
  // A stubbed invoke (tests / a11y audit harness) resolves null for un-mocked
  // commands; never hand the UI a non-object it would deref.
  return (
    (await invoke<ActivityLogSettings>("get_activity_log_settings")) ??
    ACTIVITY_LOG_DEFAULTS
  );
}

/** Persist the toggle + retention + review minimum. Enabling starts recording
 *  and applies retention; disabling stops recording and purges every row
 *  (backend). */
export async function setActivityLogSettings(
  settings: ActivityLogSettings,
): Promise<void> {
  if (!inTauri) return;
  await invoke("set_activity_log_settings", { settings });
}

/** Hard-delete every activity-log row now, leaving the toggle untouched. */
export async function deleteActivityLog(): Promise<void> {
  if (!inTauri) return;
  await invoke("delete_activity_log");
}

/** One recorded activity span (#190). Mirrors Rust `ActivityRow`. */
export interface ActivityRow {
  id: number;
  startedAt: string;
  endedAt: string;
  appName: string;
  titleHint: string | null;
  source: string;
  /** True when an entry already links back to this span — the "Add" in the
   *  review UI already ran for it. */
  hasEntry: boolean;
}

/** The recorded spans for a local day (`YYYY-MM-DD`), oldest first. Empty
 *  outside Tauri. */
export async function listActivityLog(date: string): Promise<ActivityRow[]> {
  if (!inTauri) return [];
  return (await invoke<ActivityRow[]>("list_activity_log", { date })) ?? [];
}

/** Count of the local day's activity-log spans with no linked entry yet —
 *  the cheap poll behind the "Workday in Review" banner trigger. `0` outside
 *  Tauri. */
export async function countUncategorizedActivity(
  date: string,
): Promise<number> {
  if (!inTauri) return 0;
  return (await invoke<number>("count_uncategorized_activity", { date })) ?? 0;
}

/** Write the whole activity log to `dest` as CSV; returns the path written.
 *  Separate from the entries export, which never touches this table (#190). */
export async function exportActivityLogCsv(dest: string): Promise<string> {
  return invoke<string>("export_activity_log_csv", { dest });
}

/**
 * Snapshot of the single-row `app_state` marker (issue #31). When
 * `completedAt` is `null` the popover renders the onboarding overlay
 * instead of the main view.
 */
export interface OnboardingState {
  completedAt: string | null;
}

/**
 * Read the onboarding marker. Outside Tauri the flow is implicitly
 * "completed" so the fixture-only dev mode doesn't trap the developer
 * in the onboarding overlay on every Vite reload.
 */
export async function getOnboardingState(): Promise<OnboardingState> {
  if (!inTauri) return { completedAt: new Date(0).toISOString() };
  return invoke<OnboardingState>("get_onboarding_state");
}

export async function completeOnboarding(): Promise<OnboardingState> {
  if (!inTauri) return { completedAt: new Date().toISOString() };
  return invoke<OnboardingState>("complete_onboarding");
}

export async function resetOnboarding(): Promise<OnboardingState> {
  if (!inTauri) return { completedAt: null };
  return invoke<OnboardingState>("reset_onboarding");
}

/**
 * One-time notice (#264) surfaced in Settings → Integrations when
 * startup detected and repaired a stale launch-at-login LaunchAgent —
 * one baked before #263's dev-build guard existed, still pointing at a
 * since-removed dev build or a relocated/uninstalled bundle. `message`
 * is `null` once nothing was ever repaired, or after it's dismissed.
 */
export interface AutostartRepairNotice {
  message: string | null;
}

export async function getAutostartRepairNotice(): Promise<AutostartRepairNotice> {
  if (!inTauri) return { message: null };
  return invoke<AutostartRepairNotice>("get_autostart_repair_notice");
}

export async function dismissAutostartRepairNotice(): Promise<void> {
  if (!inTauri) return;
  await invoke("dismiss_autostart_repair_notice");
}

export async function setTrayTitle(title: string): Promise<void> {
  if (!inTauri) return;
  await invoke("set_tray_title", { title });
}

export async function updateTrayMenu(model: TrayMenuModel): Promise<void> {
  if (!inTauri) return;
  await invoke("update_tray_menu", { model });
}

export interface Diagnostics {
  appVersion: string;
  os: string;
  arch: string;
  projects: number;
  clients: number;
  rules: number;
  exclusions: number;
  entries: number;
}

export async function diagnostics(): Promise<Diagnostics | null> {
  if (!inTauri) return null;
  return invoke<Diagnostics>("diagnostics");
}

export interface GitWatcherStatus {
  discoveryRoots: string[];
  watchedCount: number;
}

export async function getGitWatcherStatus(): Promise<GitWatcherStatus | null> {
  if (!inTauri) return null;
  return invoke<GitWatcherStatus>("get_git_watcher_status");
}

export async function getGitDiscoveryRoots(): Promise<string[]> {
  if (!inTauri) return ["~/code"];
  return invoke<string[]>("get_git_discovery_roots");
}

export async function setGitDiscoveryRoots(
  roots: string[],
): Promise<GitWatcherStatus> {
  if (!inTauri) return { discoveryRoots: roots, watchedCount: 0 };
  return invoke<GitWatcherStatus>("set_git_discovery_roots", { roots });
}

export interface BrowserExtensionStatus {
  connected: boolean;
  lastSeen: string | null;
  browserLabel: string | null;
}

export async function browserExtensionStatus(): Promise<BrowserExtensionStatus | null> {
  if (!inTauri) return null;
  return invoke<BrowserExtensionStatus>("browser_extension_status");
}

export interface UpdateInfo {
  version: string;
  currentVersion: string;
  notes: string | null;
  releaseUrl: string;
}

/**
 * Opt-in update check (#45). Performs a single HTTPS GET of the release
 * manifest via tauri-plugin-updater and returns the newer version's info,
 * or null when up to date / outside Tauri. Callers must only invoke this
 * when the user has enabled "Check for updates" (see useUpdatePrefs).
 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!inTauri) return null;
  return invoke<UpdateInfo | null>("check_for_update");
}

/** A capability a plugin declares (mirrors the Rust `Capability` enum,
 *  kebab-serialized). Surfaced as a badge so the privacy posture of an
 *  optional plugin is visible (docs/PRIVACY.md). `paid` = requires a
 *  Pro license, verified locally (#109). */
export type PluginCapability = "network" | "secrets" | "paid";

export interface Plugin {
  id: string;
  name: string;
  capabilities: PluginCapability[];
  enabled: boolean;
}

/** Registered signal-source plugins with their capabilities + enabled
 *  state (#111). Empty outside Tauri so the Settings card simply hides.
 *  The `?? []` guards a stubbed `invoke` (the a11y audit harness) that
 *  resolves `undefined` for un-mocked commands — never hand the UI a
 *  non-array it would call `.length` on. */
export async function listPlugins(): Promise<Plugin[]> {
  if (!inTauri) return [];
  return (await invoke<Plugin[]>("list_plugins")) ?? [];
}

/** Enable/disable a plugin; returns the updated list. No-op (empty)
 *  outside Tauri so the dev harness keeps the optimistic UI state. */
export async function setPluginEnabled(
  id: string,
  enabled: boolean,
): Promise<Plugin[]> {
  if (!inTauri) return [];
  return (await invoke<Plugin[]>("set_plugin_enabled", { id, enabled })) ?? [];
}

/** The Lemon Squeezy activation stored on this device (#109). Mirrors the
 *  Rust `LicenseView`. `active` is the single flag Pro features gate on;
 *  `status` is Lemon Squeezy's raw status for display. */
export interface LicenseView {
  status: string;
  active: boolean;
  customerEmail: string | null;
  productName: string | null;
  expiresAt: string | null;
  lastValidatedAt: string;
}

/** The billing card's state in one round trip (#109). `license` is the
 *  stored activation (read with no network); `null` means not activated
 *  on this device. */
export interface BillingStatus {
  enabled: boolean;
  license: LicenseView | null;
}

/** Inert status for the dev harness: outside Tauri, the mutators keep the
 *  file's no-throw invariant by resolving to an unlicensed state rather
 *  than hitting a missing `invoke`. */
const BILLING_OUTSIDE_TAURI: BillingStatus = { enabled: false, license: null };

export async function billingStatus(): Promise<BillingStatus | null> {
  if (!inTauri) return null;
  return invoke<BillingStatus>("billing_status");
}

/** Activate a pasted key on this device via Lemon Squeezy (a network
 *  call). Rejects (throws Lemon Squeezy's reason) without storing when the
 *  key is invalid / over its device limit. */
export async function activateBillingLicense(
  license: string,
): Promise<BillingStatus> {
  if (!inTauri) return BILLING_OUTSIDE_TAURI;
  return invoke<BillingStatus>("activate_billing_license", { license });
}

/** Re-check the stored license against Lemon Squeezy (a network call). */
export async function refreshBillingLicense(): Promise<BillingStatus> {
  if (!inTauri) return BILLING_OUTSIDE_TAURI;
  return invoke<BillingStatus>("refresh_billing_license");
}

/** Release this device's slot with Lemon Squeezy and clear local state. */
export async function deactivateBillingLicense(): Promise<BillingStatus> {
  if (!inTauri) return BILLING_OUTSIDE_TAURI;
  return invoke<BillingStatus>("deactivate_billing_license");
}

/** A stored Pro hourly rate (#109). Mirrors the Rust `Rate`. The amount and
 *  its currency arrive as one `Money`, so neither can be read without the
 *  other; `scopeId` is `""` for the workspace default, else the
 *  client/project/task id. */
export interface Rate {
  id: string;
  scopeType: "workspace" | "client" | "project" | "task";
  scopeId: string;
  amount: Money;
  /** ISO date (`YYYY-MM-DD`); the rate applies to work on or after it. */
  effectiveFrom: string;
  createdAt: string;
}

/** The rate that applies to a piece of work, plus which scope supplied it
 *  (mirrors the Rust `ResolvedRate`). */
export interface ResolvedRate {
  amount: Money;
  scopeType: string;
  effectiveFrom: string;
}

/** Every configured Pro rate. Requires the billing plugin enabled. */
export async function billingListRates(): Promise<Rate[]> {
  if (!inTauri) return [];
  return invoke<Rate[]>("billing_list_rates");
}

/** The invoice issuer's business details (the "From" block). Every field is
 *  optional free text; an all-empty profile omits the block on the invoice. */
export interface BusinessDetails {
  name: string;
  address: string;
  email: string;
  taxId: string;
  /** A self-contained image data URI (`data:image/png;base64,…`) or empty. */
  logo: string;
  /** The invoice tax line's label ("VAT", "GST", …); empty renders as "Tax". */
  taxLabel: string;
  /** The invoice look: "classic" (default / empty), "modern", or "minimal". */
  template: string;
  /** How the client pays (bank / IBAN / …); shown as a "Payment" block, or
   *  omitted when empty. */
  paymentDetails: string;
  /** Default payment terms in days ("Net N"); the invoice due date is its
   *  issue date plus this. 0 shows no due date. */
  paymentTermsDays: number;
  /** Invoice number prefix; empty renders the default "INV-". */
  invoicePrefix: string;
  /** Zero-pad width of the sequential invoice number; 0 = default width (4). */
  invoiceNumberPadding: number;
}

/** The invoice template presets. Empty is treated as "classic". */
export const INVOICE_TEMPLATES = ["classic", "modern", "minimal"] as const;

const EMPTY_BUSINESS: BusinessDetails = {
  name: "",
  address: "",
  email: "",
  taxId: "",
  logo: "",
  taxLabel: "",
  template: "",
  paymentDetails: "",
  paymentTermsDays: 0,
  invoicePrefix: "",
  invoiceNumberPadding: 0,
};

/** Read the stored issuer details. Requires the billing plugin enabled. */
export async function billingGetBusiness(): Promise<BusinessDetails> {
  if (!inTauri) return { ...EMPTY_BUSINESS };
  return invoke<BusinessDetails>("billing_get_business");
}

/** Store the issuer details (trimmed server-side). Requires an active Pro
 *  license; returns the stored form. */
export async function billingSetBusiness(
  details: BusinessDetails,
): Promise<BusinessDetails> {
  if (!inTauri) return details;
  return invoke<BusinessDetails>("billing_set_business", { details });
}

/** Read a picked image file into a validated, size-capped logo data URI ready
 *  to store on the business details. Requires an active Pro license. */
export async function billingLogoFromPath(path: string): Promise<string> {
  if (!inTauri) return "";
  return invoke<string>("billing_logo_from_path", { path });
}

/** The rate to upsert — declared once, because both `billingSetRate` and the
 *  `useRates` hook take it and a field added to one belongs in the other. */
export interface RateInput extends Record<string, unknown> {
  scopeType: Rate["scopeType"];
  scopeId: string;
  amount: Money;
  /** ISO date (`YYYY-MM-DD`) the rate takes effect on. */
  effectiveFrom: string;
}

/** Upsert the rate for a scope effective from a date (one rate per scope
 *  per date). Requires an active Pro license; returns the fresh list. */
export async function billingSetRate(input: RateInput): Promise<Rate[]> {
  if (!inTauri) return [];
  return invoke<Rate[]>("billing_set_rate", input);
}

/** Remove a rate by id. Requires an active Pro license; returns the fresh
 *  list. */
export async function billingDeleteRate(id: string): Promise<Rate[]> {
  if (!inTauri) return [];
  return invoke<Rate[]>("billing_delete_rate", { id });
}

/** The rate that applies to work at `at` for a client/project/task — the
 *  resolver a preview / profitability view calls. Requires the plugin
 *  enabled; `null` when nothing is configured. */
export async function billingEffectiveRate(input: {
  clientId?: string | null;
  projectId?: string | null;
  taskId?: string | null;
  at: string;
}): Promise<ResolvedRate | null> {
  if (!inTauri) return null;
  return invoke<ResolvedRate | null>("billing_effective_rate", input);
}

/** A billable subtotal in one currency (amounts never mix currencies).
 *  Mirrors the Rust `CurrencyAmount`. */
export interface CurrencyAmount {
  amount: Money;
  billableSeconds: number;
}

/** One project's row in the profitability report (mirrors `ProjectProfit`).
 *  Grouped like the time report: local project, else remote-task project
 *  name, else the no-project bucket (both ids `null`). */
export interface ProjectProfit {
  projectId: string | null;
  remoteProjectName: string | null;
  billableSeconds: number;
  nonbillableSeconds: number;
  unratedBillableSeconds: number;
  amounts: CurrencyAmount[];
}

/** The Pro profitability report over a range (mirrors `ProfitabilityReport`). */
export interface ProfitabilityReport {
  from: string;
  to: string;
  billableSeconds: number;
  nonbillableSeconds: number;
  unratedBillableSeconds: number;
  totals: CurrencyAmount[];
  byProject: ProjectProfit[];
}

/** Billable hours + amounts over `range`, priced at each entry's historical
 *  rate. Requires an active Pro license; `null` outside Tauri. */
export async function billingProfitability(
  range: ReportRange,
  rounding?: Rounding,
): Promise<ProfitabilityReport | null> {
  if (!inTauri) return null;
  return invoke<ProfitabilityReport>("billing_profitability", {
    range,
    rounding,
  });
}

export type InvoiceStatus = "draft" | "sent" | "paid";

/** One line of an invoice (mirrors the Rust `InvoiceLine`). */
export interface InvoiceLine {
  id: string;
  description: string;
  seconds: number;
  /** Carries its own currency rather than inheriting the invoice's. */
  amount: Money;
  sort: number;
}

/** The buyer's details as frozen onto an invoice at creation (#331) — the
 *  counterpart to the issuer snapshot. Empty strings when the client had none;
 *  the name itself is the invoice's own `clientName`. */
export interface InvoiceClient {
  address: string;
  taxId: string;
}

/** A stored invoice with its lines (mirrors the Rust `Invoice`). */
export interface Invoice {
  id: string;
  number: string;
  clientId: string;
  clientName: string;
  /** Buyer address and tax id, frozen at creation — editing the client later
   *  never alters an already-issued invoice. */
  client: InvoiceClient;
  issueDate: string;
  fromDate: string;
  toDate: string;
  taxRateBps: number;
  /** The issuer's tax-line label frozen at creation; "" renders as "Tax". */
  taxLabel: string;
  /** The invoice's three figures, all in its single currency — which is
   *  `total.currency`, since every amount already carries it. */
  subtotal: Money;
  tax: Money;
  total: Money;
  /** Billable time in range that had no rate — uninvoiced, flagged. */
  unratedSeconds: number;
  status: InvoiceStatus;
  notes: string | null;
  createdAt: string;
  lines: InvoiceLine[];
}

/** An invoice list row without lines (mirrors the Rust `InvoiceSummary`). */
export interface InvoiceSummary {
  id: string;
  number: string;
  clientName: string;
  issueDate: string;
  total: Money;
  status: InvoiceStatus;
}

/** Generate and store an invoice for a client's billable, priced time over
 *  `[fromDate, toDate)`. Requires an active Pro license; `null` outside
 *  Tauri. */
export async function createInvoice(input: {
  clientId: string;
  fromDate: string;
  toDate: string;
  taxRateBps: number;
  notes?: string | null;
  rounding?: Rounding;
}): Promise<Invoice | null> {
  if (!inTauri) return null;
  return invoke<Invoice>("create_invoice", input);
}

/** Every stored invoice (without lines). Requires the plugin enabled. */
export async function listInvoices(): Promise<InvoiceSummary[]> {
  if (!inTauri) return [];
  return invoke<InvoiceSummary[]>("list_invoices");
}

/** One invoice with its lines, or `null`. Requires the plugin enabled. */
export async function getInvoice(id: string): Promise<Invoice | null> {
  if (!inTauri) return null;
  return invoke<Invoice | null>("get_invoice", { id });
}

/** For each given entry id that's been invoiced, the number of the invoice
 *  billing it (unbilled ids are absent), as a `{ entryId: invoiceNumber }`
 *  map. Requires the plugin enabled; empty outside Tauri. */
export async function entriesBillingStatus(
  entryIds: string[],
): Promise<Record<string, string>> {
  if (!inTauri || entryIds.length === 0) return {};
  return invoke<Record<string, string>>("entries_billing_status", { entryIds });
}

/** Delete an invoice; returns the fresh list. Requires an active Pro license. */
export async function deleteInvoice(id: string): Promise<InvoiceSummary[]> {
  if (!inTauri) return [];
  return invoke<InvoiceSummary[]>("delete_invoice", { id });
}

/** Set an invoice's status. Requires an active Pro license; `null` outside
 *  Tauri. */
export async function setInvoiceStatus(
  id: string,
  status: InvoiceStatus,
): Promise<Invoice | null> {
  if (!inTauri) return null;
  return invoke<Invoice>("set_invoice_status", { id, status });
}

/** Render an invoice to a self-contained HTML file at `dest`; returns the
 *  written path. The user prints that file to PDF. */
export async function exportInvoiceHtml(
  id: string,
  dest: string,
): Promise<string> {
  if (!inTauri) return "";
  return invoke<string>("export_invoice_html", { id, dest });
}

/** A capability a PM connector declares (mirrors the Rust `Capability`,
 *  kebab-serialized). A local-file connector declares none. */
export type ConnectorCapability = "network" | "secrets";

export type ConnectorFileFormat = "todotxt" | "markdown" | "taskpaper";

/** The connector's interpreter + its config (mirrors Rust `ConnectorKind`,
 *  externally tagged): a local file read by a built-in parser, or a remote
 *  read by the declarative HTTP interpreter. The http variant carries more
 *  than `baseUrl` on the wire (auth key, operations); the card only needs
 *  the host it contacts. */
export type ConnectorKind =
  | { file: { format: ConnectorFileFormat; path: string } }
  | { http: { baseUrl: string } };

/** Whether one of a connector's secrets is present (mirrors Rust
 *  `SecretState`). `missing` — needed but not stored; `set` — in the keychain.
 *  A connector needing no secret has an empty `secrets` list (there is no
 *  "not required" per secret). The token itself never crosses IPC. */
export type ConnectorSecretState = "missing" | "set";

/** One secret a connector needs (mirrors Rust `SecretView`): its keychain
 *  `key` (passed back to set/clear it), a human `label` for the field, and
 *  whether a token is stored. */
export interface ConnectorSecret {
  key: string;
  label: string;
  state: ConnectorSecretState;
}

/** One configuration param a connector declares (mirrors Rust `ParamView`):
 *  its `key` (passed back to set/clear it), a human `label`, an optional
 *  `placeholder` hint, and the stored `value` (empty ⇒ unset). Unlike a
 *  secret, the value is not sensitive and round-trips so the field shows it. */
export interface ConnectorParam {
  key: string;
  label: string;
  placeholder: string | null;
  value: string;
}

/** A connector manifest as validated by the backend (mirrors Rust
 *  `ConnectorManifest`) — what `previewConnectorManifest` returns so the
 *  import UI can show what would be installed before committing. */
export interface ConnectorManifest {
  id: string;
  name: string;
  capabilities: ConnectorCapability[];
  kind: ConnectorKind;
}

export interface Connector {
  id: string;
  name: string;
  capabilities: ConnectorCapability[];
  kind: ConnectorKind;
  /** The secrets this connector needs, one card field each. Empty ⇒ none
   *  (a local file, or `auth: none`). */
  secrets: ConnectorSecret[];
  /** The configuration params this connector declares, one editable field
   *  each (e.g. the GitHub `owner`). Empty ⇒ none. */
  params: ConnectorParam[];
  /** Whether the user has this connector enabled. A disabled connector is
   *  listed but makes no requests — browsing it is refused. */
  enabled: boolean;
}

/** A project as seen in the connected planner. */
export interface RemoteProject {
  id: string;
  name: string;
  description: string | null;
}

/** A task as seen in the connected planner. */
export interface RemoteTask {
  id: string;
  label: string;
  url: string | null;
  status: string | null;
  done: boolean;
}

/** Loaded PM connectors (#110). Empty outside Tauri so the Settings card
 *  hides; `?? []` guards the a11y audit's stubbed `invoke` (see
 *  `listPlugins`). */
export async function listConnectors(): Promise<Connector[]> {
  if (!inTauri) return [];
  return (await invoke<Connector[]>("list_connectors")) ?? [];
}

/** Store a connector's auth token in the OS keychain (#110), returning the
 *  refreshed connector list so the card can flip the badge to "set". The
 *  token is write-only — it is never read back. No-ops outside Tauri. */
export async function setConnectorSecret(
  connectorId: string,
  secretKey: string | null,
  token: string,
): Promise<Connector[]> {
  if (!inTauri) return [];
  return (
    (await invoke<Connector[]>("set_connector_secret", {
      connectorId,
      secretKey,
      token,
    })) ?? []
  );
}

/** Clear a connector's stored auth token, returning the refreshed list.
 *  `secretKey` names which one for a multi-secret connector. */
export async function clearConnectorSecret(
  connectorId: string,
  secretKey: string | null,
): Promise<Connector[]> {
  if (!inTauri) return [];
  return (
    (await invoke<Connector[]>("clear_connector_secret", {
      connectorId,
      secretKey,
    })) ?? []
  );
}

/** Enable or disable a connector (#110), returning the refreshed list. A
 *  disabled connector makes no requests — browsing it is refused. */
export async function setConnectorEnabled(
  connectorId: string,
  enabled: boolean,
): Promise<Connector[]> {
  if (!inTauri) return [];
  return (
    (await invoke<Connector[]>("set_connector_enabled", {
      connectorId,
      enabled,
    })) ?? []
  );
}

/** Set or clear a connector's configuration param (#110), returning the
 *  refreshed list so the card reflects the new value. An empty `value` clears
 *  it. Unlike a token, the value is not secret and is shown back. */
export async function setConnectorParam(
  connectorId: string,
  key: string,
  value: string,
): Promise<Connector[]> {
  if (!inTauri) return [];
  return (
    (await invoke<Connector[]>("set_connector_param", {
      connectorId,
      key,
      value,
    })) ?? []
  );
}

/** Validate a picked connector-manifest file WITHOUT installing it (#110),
 *  so the import UI can show what it would add (host, capabilities) for
 *  consent. Returns null outside Tauri. */
export async function previewConnectorManifest(
  path: string,
): Promise<ConnectorManifest | null> {
  if (!inTauri) return null;
  return invoke<ConnectorManifest>("preview_connector_manifest", { path });
}

/** Install a picked connector-manifest file (#110): copies it into the
 *  connectors dir and hot-reloads. Returns the refreshed connector list. */
export async function installConnectorManifest(
  path: string,
): Promise<Connector[]> {
  if (!inTauri) return [];
  return (
    (await invoke<Connector[]>("install_connector_manifest", { path })) ?? []
  );
}

/** A connector read paired with its freshness (mirrors Rust `CachedList`).
 *  `stale` means the live read failed and `items` came from the offline
 *  cache; `fetchedAt` is when the snapshot was taken (RFC 3339). */
export interface CachedList<T> {
  items: T[];
  stale: boolean;
  fetchedAt: string | null;
}

export function emptyList<T>(): CachedList<T> {
  return { items: [], stale: false, fetchedAt: null };
}

/** A connector's projects, through the offline cache. */
export async function listConnectorProjects(
  connectorId: string,
): Promise<CachedList<RemoteProject>> {
  if (!inTauri) return emptyList();
  return (
    (await invoke<CachedList<RemoteProject>>("list_connector_projects", {
      connectorId,
    })) ?? emptyList()
  );
}

/** The tasks in one of a connector's projects, through the offline cache. */
export async function listConnectorTasks(
  connectorId: string,
  projectId: string,
): Promise<CachedList<RemoteTask>> {
  if (!inTauri) return emptyList();
  return (
    (await invoke<CachedList<RemoteTask>>("list_connector_tasks", {
      connectorId,
      projectId,
    })) ?? emptyList()
  );
}

/** Identity of a connector task to attribute an entry to (#110). The fields
 *  come from a `RemoteTask` the UI already fetched via `listConnectorTasks`,
 *  plus the connector + remote-project context needed to intern it. */
export interface AttributeRemoteTaskInput {
  entryId: string;
  connectorId: string;
  remoteId: string;
  label: string;
  url?: string | null;
  remoteProjectName?: string | null;
}

/** The result of attributing an entry: the updated entry plus the interned
 *  task it now points at. Mirrors the Rust `AttributedEntry`. */
export interface AttributedEntry {
  entry: BackendEntry;
  task: Task;
}

/** Attribute a time entry to a remote PM-connector task (#110): interns the
 *  task into the local `tasks` table and points the entry's `taskId` at it.
 *  The connector must be enabled. Throws outside Tauri — it is only ever
 *  invoked from a real attribution action, never during a stubbed render. */
export async function attributeEntryToRemoteTask(
  input: AttributeRemoteTaskInput,
): Promise<AttributedEntry> {
  return invoke<AttributedEntry>("attribute_entry_to_remote_task", { input });
}

// ── Work-hour budgets (#307) ──────────────────────────────────────────

/** Which slice of tracked time a budget caps. Most-granular-wins:
 *  `project` beats `client` beats `workspace`. */
export type BudgetScopeType = "workspace" | "client" | "project";

export type BudgetPeriod = "daily" | "weekly" | "monthly";

/** Where a budget sits against its cap. */
export type BudgetState = "under" | "approaching" | "over";

/** A configured cap. `minutes` rather than hours so "7.5 hours" never drifts
 *  through a float; the UI converts at the edges. */
export interface Budget {
  id: string;
  scopeType: BudgetScopeType;
  /** Empty for the workspace default; the client/project id otherwise. */
  scopeId: string;
  period: BudgetPeriod;
  minutes: number;
  /** Percentage at which the approaching-warning fires. 100 means only the
   *  breach warns. */
  warnPercent: number;
}

/** How a budget is doing in the current period. */
export interface BudgetStatus {
  budget: Budget;
  usedMinutes: number;
  /** Rounded down; can exceed 100, so the UI can say by how much. */
  percent: number;
  state: BudgetState;
  /** RFC3339 start of the period the usage was measured over. */
  periodStart: string;
}

/** Every configured work-hour budget (#307).
 *
 *  Coerces a non-array reply to `[]`, matching `getActivityLogSettings`: a
 *  backend that answered `null` would otherwise make every caller's
 *  `.map`/`.filter` throw from inside a render. */
export async function listBudgets(): Promise<Budget[]> {
  if (!inTauri) return [];
  const rows = await invoke<Budget[] | null>("list_budgets");
  return Array.isArray(rows) ? rows : [];
}

/** Create or replace the budget for a scope and period; returns the fresh
 *  list so the caller re-renders from one round trip. */
export async function setBudget(input: {
  scopeType: BudgetScopeType;
  scopeId: string;
  period: BudgetPeriod;
  minutes: number;
  warnPercent: number;
}): Promise<Budget[]> {
  if (!inTauri) return [];
  const rows = await invoke<Budget[] | null>("set_budget", { input });
  return Array.isArray(rows) ? rows : [];
}

/** Remove a budget; returns what's left. */
export async function deleteBudget(id: string): Promise<Budget[]> {
  if (!inTauri) return [];
  const rows = await invoke<Budget[] | null>("delete_budget", { id });
  return Array.isArray(rows) ? rows : [];
}

/** Current standing of every budget — drives the approaching/over prompts. */
export async function budgetStatus(): Promise<BudgetStatus[]> {
  if (!inTauri) return [];
  const rows = await invoke<BudgetStatus[] | null>("budget_status");
  return Array.isArray(rows) ? rows : [];
}
