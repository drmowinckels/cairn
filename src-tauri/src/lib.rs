mod activity_log;
mod auto_backup;
mod backup;
mod budgets;
mod connectors;
mod db;
mod entracte;
mod export;
mod ipc;
mod overlay;
mod plugins;
mod popover;
mod prompt_scheduler;
mod rounding;
mod rules;
mod shutdown;
mod signals;
mod tray;
mod update;

#[cfg(test)]
mod test_support;

// Linux CI runs headless, where production's Secret Service keyring has no
// D-Bus daemon. Pin the default keyring store to the in-memory mock before
// any test runs (a `ctor` runs at binary load, ahead of every test thread's
// first `keyring::Entry` use) so the real-keyring roundtrip tests — calendar
// and connector secrets — stay deterministic without provisioning a keyring
// daemon. Production never compiles this (`cfg(test)`) and keeps the Secret
// Service default. See `plugins::calendar::secrets` and #40.
#[cfg(all(test, target_os = "linux"))]
#[ctor::ctor]
fn pin_mock_keyring_for_linux_tests() {
    keyring::set_default_credential_builder(keyring::mock::default_credential_builder());
}

use std::sync::atomic::{AtomicBool, AtomicU64};
use std::sync::{Arc, RwLock};

use tauri::{Manager, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_log::{Target, TargetKind};
use tauri_plugin_updater::UpdaterExt;

pub use db::Db;

use update::{build_update_info, UpdateInfo};

/// Opt-in update check (#45). Thin shim around `app.updater().check()` —
/// the testable mapping lives in `update::build_update_info`. Returns the
/// newer version's info, or `None` when up to date. The error string is
/// deliberately generic: the frontend treats any failure as "no update"
/// and never surfaces the endpoint or transport details.
///
/// Lives here, in the coverage-ignored Tauri-wiring file, because
/// `updater().check()` needs the real updater runtime + network and has
/// no mockable surface to unit-test against.
#[tauri::command]
async fn check_for_update(app: tauri::AppHandle) -> Result<Option<UpdateInfo>, String> {
    let updater = app
        .updater()
        .map_err(|_| "update checker unavailable".to_string())?;

    match updater.check().await {
        Ok(Some(update)) => Ok(Some(build_update_info(
            &update.version,
            &update.current_version,
            update.body.clone(),
        ))),
        Ok(None) => Ok(None),
        Err(_) => Err("update check failed".to_string()),
    }
}

// Thin auto-backup command wrappers. The logic + branches live (and are
// tested) in `auto_backup`; these one-line `#[tauri::command]` shims sit
// in this coverage-ignored Tauri-wiring file so the generated invoke
// wrappers don't count against patch coverage (same rationale as
// `check_for_update`).
#[tauri::command]
async fn get_auto_backup_settings(
    state: tauri::State<'_, AppState>,
) -> Result<auto_backup::AutoBackupSettings, String> {
    auto_backup::get_settings(state).await
}

#[tauri::command]
async fn set_auto_backup_settings(
    state: tauri::State<'_, AppState>,
    settings: auto_backup::AutoBackupSettings,
) -> Result<auto_backup::AutoBackupSettings, String> {
    auto_backup::apply_settings(state, settings).await
}

#[tauri::command]
async fn auto_backup_status(
    state: tauri::State<'_, AppState>,
) -> Result<auto_backup::AutoBackupStatus, String> {
    auto_backup::current_status(state).await
}

#[tauri::command]
async fn backup_now(state: tauri::State<'_, AppState>) -> Result<String, String> {
    auto_backup::run_now(state).await
}

// Thin plugin command shims. Logic + tests live in `ipc::*_impl`; these
// one-line `#[tauri::command]` wrappers sit in this coverage-ignored
// file so the generated invoke wrappers don't count against patch
// coverage (#111, same rationale as the auto-backup shims above).
#[tauri::command]
async fn list_plugins(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<plugins::PluginStatus>, String> {
    ipc::list_plugins_impl(state).await
}

#[tauri::command]
async fn set_plugin_enabled(
    state: tauri::State<'_, AppState>,
    id: String,
    enabled: bool,
) -> Result<Vec<plugins::PluginStatus>, String> {
    ipc::set_plugin_enabled_impl(state, id, enabled).await
}

// Billing plugin shims (#109): the production Lemon Squeezy client
// (reqwest) is bound here so the tested impls stay injectable with a fake.
// A client that fails to build (TLS init) surfaces as a user-facing error
// rather than panicking the command.
fn lemon_api() -> Result<plugins::billing::lemonsqueezy::LemonSqueezyApi, String> {
    plugins::billing::lemonsqueezy::LemonSqueezyApi::new()
}

#[tauri::command]
async fn billing_status(
    state: tauri::State<'_, AppState>,
) -> Result<plugins::billing::BillingStatus, String> {
    ipc::billing_status_impl(state).await
}

#[tauri::command]
async fn activate_billing_license(
    state: tauri::State<'_, AppState>,
    license: String,
) -> Result<plugins::billing::BillingStatus, String> {
    ipc::activate_billing_license_impl(state, &lemon_api()?, license).await
}

#[tauri::command]
async fn refresh_billing_license(
    state: tauri::State<'_, AppState>,
) -> Result<plugins::billing::BillingStatus, String> {
    ipc::refresh_billing_license_impl(state, &lemon_api()?).await
}

#[tauri::command]
async fn deactivate_billing_license(
    state: tauri::State<'_, AppState>,
) -> Result<plugins::billing::BillingStatus, String> {
    ipc::deactivate_billing_license_impl(state, &lemon_api()?).await
}

/// Write the entries CSV export to `dest` (#276). Thin shim over the
/// testable `export::export_csv`.
#[tauri::command]
async fn export_csv(
    state: tauri::State<'_, AppState>,
    dest: String,
    rounding: Option<rounding::Rounding>,
) -> Result<String, String> {
    export::export_csv(state, dest, rounding).await
}

/// Write the versioned JSON export to `dest` (#109). Thin shim over the
/// testable `export::export_entries_json`.
#[tauri::command]
async fn export_entries_json(
    state: tauri::State<'_, AppState>,
    dest: String,
    rounding: Option<rounding::Rounding>,
    from: Option<String>,
    to: Option<String>,
) -> Result<String, String> {
    export::export_entries_json(state, dest, rounding, from, to).await
}

/// Every configured work-hour budget (#307). Thin shim over the testable
/// `ipc::list_budgets_impl`.
#[tauri::command]
async fn list_budgets(state: tauri::State<'_, AppState>) -> Result<Vec<budgets::Budget>, String> {
    ipc::list_budgets_impl(state).await
}

/// Create or replace a budget for a scope and period (#307).
#[tauri::command]
async fn set_budget(
    state: tauri::State<'_, AppState>,
    input: budgets::BudgetInput,
) -> Result<Vec<budgets::Budget>, String> {
    ipc::set_budget_impl(state, input).await
}

/// Remove a budget (#307).
#[tauri::command]
async fn delete_budget(
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<Vec<budgets::Budget>, String> {
    ipc::delete_budget_impl(state, id).await
}

/// How every budget is doing right now (#307). Drives the approaching /
/// over-budget prompts.
#[tauri::command]
async fn budget_status(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<budgets::BudgetStatus>, String> {
    ipc::budget_status_impl(state).await
}

#[tauri::command]
async fn billing_list_rates(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<plugins::billing::rates::Rate>, String> {
    ipc::billing_list_rates_impl(state).await
}

#[tauri::command]
async fn billing_get_business(
    state: tauri::State<'_, AppState>,
) -> Result<plugins::billing::business::BusinessDetails, String> {
    ipc::billing_get_business_impl(state).await
}

#[tauri::command]
async fn billing_set_business(
    state: tauri::State<'_, AppState>,
    details: plugins::billing::business::BusinessDetails,
) -> Result<plugins::billing::business::BusinessDetails, String> {
    ipc::billing_set_business_impl(state, details).await
}

#[tauri::command]
async fn billing_logo_from_path(
    state: tauri::State<'_, AppState>,
    path: String,
) -> Result<String, String> {
    ipc::billing_logo_from_path_impl(state, path).await
}

#[tauri::command]
async fn billing_set_rate(
    state: tauri::State<'_, AppState>,
    scope_type: String,
    scope_id: String,
    amount: plugins::billing::money::Money,
    effective_from: String,
) -> Result<Vec<plugins::billing::rates::Rate>, String> {
    ipc::billing_set_rate_impl(state, scope_type, scope_id, amount, effective_from).await
}

#[tauri::command]
async fn billing_delete_rate(
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<Vec<plugins::billing::rates::Rate>, String> {
    ipc::billing_delete_rate_impl(state, id).await
}

#[tauri::command]
async fn billing_effective_rate(
    state: tauri::State<'_, AppState>,
    client_id: Option<String>,
    project_id: Option<String>,
    task_id: Option<String>,
    at: String,
) -> Result<Option<plugins::billing::rates::ResolvedRate>, String> {
    ipc::billing_effective_rate_impl(state, client_id, project_id, task_id, at).await
}

#[tauri::command]
async fn billing_profitability(
    state: tauri::State<'_, AppState>,
    range: String,
    rounding: Option<crate::rounding::Rounding>,
) -> Result<plugins::billing::profitability::ProfitabilityReport, String> {
    ipc::billing_profitability_impl(state, range, rounding).await
}

#[tauri::command]
async fn create_invoice(
    state: tauri::State<'_, AppState>,
    client_id: String,
    from_date: String,
    to_date: String,
    tax_rate_bps: i64,
    notes: Option<String>,
    rounding: Option<crate::rounding::Rounding>,
) -> Result<plugins::billing::invoices::Invoice, String> {
    ipc::create_invoice_impl(
        state,
        client_id,
        from_date,
        to_date,
        tax_rate_bps,
        notes,
        rounding,
    )
    .await
}

#[tauri::command]
async fn list_invoices(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<plugins::billing::invoices::InvoiceSummary>, String> {
    ipc::list_invoices_impl(state).await
}

#[tauri::command]
async fn get_invoice(
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<Option<plugins::billing::invoices::Invoice>, String> {
    ipc::get_invoice_impl(state, id).await
}

#[tauri::command]
async fn entries_billing_status(
    state: tauri::State<'_, AppState>,
    entry_ids: Vec<String>,
) -> Result<std::collections::BTreeMap<String, String>, String> {
    ipc::entries_billing_status_impl(state, entry_ids).await
}

#[tauri::command]
async fn delete_invoice(
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<Vec<plugins::billing::invoices::InvoiceSummary>, String> {
    ipc::delete_invoice_impl(state, id).await
}

#[tauri::command]
async fn set_invoice_status(
    state: tauri::State<'_, AppState>,
    id: String,
    status: String,
) -> Result<plugins::billing::invoices::Invoice, String> {
    ipc::set_invoice_status_impl(state, id, status).await
}

#[tauri::command]
async fn export_invoice_html(
    state: tauri::State<'_, AppState>,
    id: String,
    dest: String,
) -> Result<String, String> {
    ipc::export_invoice_html_impl(state, id, dest).await
}

// Thin PM-connector command shims (#110), same coverage rationale.
#[tauri::command]
async fn list_connectors(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<connectors::ConnectorView>, String> {
    ipc::list_connectors_impl(state).await
}

#[tauri::command]
async fn set_connector_secret(
    state: tauri::State<'_, AppState>,
    connector_id: String,
    secret_key: Option<String>,
    token: String,
) -> Result<Vec<connectors::ConnectorView>, String> {
    ipc::set_connector_secret_impl(state, connector_id, secret_key, token).await
}

#[tauri::command]
async fn clear_connector_secret(
    state: tauri::State<'_, AppState>,
    connector_id: String,
    secret_key: Option<String>,
) -> Result<Vec<connectors::ConnectorView>, String> {
    ipc::clear_connector_secret_impl(state, connector_id, secret_key).await
}

#[tauri::command]
async fn set_connector_enabled(
    state: tauri::State<'_, AppState>,
    connector_id: String,
    enabled: bool,
) -> Result<Vec<connectors::ConnectorView>, String> {
    ipc::set_connector_enabled_impl(state, connector_id, enabled).await
}

#[tauri::command]
async fn set_connector_param(
    state: tauri::State<'_, AppState>,
    connector_id: String,
    key: String,
    value: String,
) -> Result<Vec<connectors::ConnectorView>, String> {
    ipc::set_connector_param_impl(state, connector_id, key, value).await
}

#[tauri::command]
async fn list_day(
    state: tauri::State<'_, AppState>,
    date: String,
) -> Result<Vec<ipc::Entry>, String> {
    ipc::list_day_impl(state, date).await
}

#[tauri::command]
async fn get_activity_log_settings(
    state: tauri::State<'_, AppState>,
) -> Result<activity_log::ActivityLogSettings, String> {
    ipc::get_activity_log_settings_impl(state).await
}

#[tauri::command]
async fn set_activity_log_settings(
    state: tauri::State<'_, AppState>,
    settings: activity_log::ActivityLogSettings,
) -> Result<(), String> {
    ipc::set_activity_log_settings_impl(state, settings).await
}

#[tauri::command]
async fn delete_activity_log(state: tauri::State<'_, AppState>) -> Result<(), String> {
    ipc::delete_activity_log_impl(state).await
}

#[tauri::command]
async fn get_entracte_gate(state: tauri::State<'_, AppState>) -> Result<bool, String> {
    entracte::get_enabled_impl(state).await
}

#[tauri::command]
async fn set_entracte_gate(
    state: tauri::State<'_, AppState>,
    enabled: bool,
) -> Result<bool, String> {
    entracte::set_enabled_impl(state, enabled).await
}

/// The idle prompt window's frontend calls this once its webview has
/// rendered (#261), confirming the overlay actually painted. Marks the
/// current show painted (cancelling the watchdog) and makes the window
/// interactive — it is shown click-through so a non-painting webview can
/// never become an invisible input trap. Thin shim over the testable
/// `ipc::idle_window_painted_impl`.
#[tauri::command]
fn idle_window_painted(app: tauri::AppHandle, state: tauri::State<'_, AppState>) {
    ipc::idle_window_painted_impl(&app, &state);
}

/// The About window's frontend calls this once its webview has rendered
/// (#300), confirming the overlay actually painted. Same contract as
/// `idle_window_painted`: the window is shown click-through with a watchdog
/// armed, so a webview that never renders can't sit invisibly in the middle
/// of the screen swallowing clicks. Thin shim over the testable
/// `ipc::about_window_painted_impl`.
#[tauri::command]
fn about_window_painted(app: tauri::AppHandle, state: tauri::State<'_, AppState>) {
    ipc::about_window_painted_impl(&app, &state);
}

/// Show the suggestion-notification overlay window and forward the match
/// payload to it (#267). Called by the always-mounted `useSuggestionNotifier`
/// hook when the "Detection prompts" setting is `"notification"` and a
/// Suggestive/`Prompt` rule match arrives — the frontend, not the backend,
/// owns the tier decision (`DetectionPrompts` is a frontend-only preference
/// the rules engine never sees). Thin shim over the testable
/// `ipc::show_suggestion_notification_impl`.
#[tauri::command]
fn show_suggestion_notification(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    payload: rules::RuleMatch,
) -> Result<(), String> {
    ipc::show_suggestion_notification_impl(&app, &state, payload)
}

/// Show the working-hours "not tracking" reminder in the notify window
/// (#99, #348). The popover decides *when* (its schedule and throttle are
/// frontend preferences); this only puts the window on screen. Thin shim
/// over the testable `ipc::show_tracking_reminder_impl`.
#[tauri::command]
fn show_tracking_reminder(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    ipc::show_tracking_reminder_impl(&app, &state)
}

/// Show the long-running-timer warning in the notify window. The popover
/// decides *when* (threshold and presence are frontend preferences); thin
/// shim over the testable `ipc::show_long_running_warning_impl`.
#[tauri::command]
fn show_long_running_warning(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    ipc::show_long_running_warning_impl(&app, &state)
}

/// The most recent suggestion-notification payload, or `None`. The
/// notification window calls this on mount to cover the cold-start race
/// where its webview wasn't yet listening when `show_suggestion_notification`
/// emitted the event (#267, same rationale as `pending_idle`). Thin shim
/// over the testable `ipc::pending_notification_impl`.
#[tauri::command]
async fn pending_notification(
    state: tauri::State<'_, AppState>,
) -> Result<Option<rules::RuleMatch>, String> {
    ipc::pending_notification_impl(&state).await
}

/// Dismiss the suggestion notification: clear the pending state and hide
/// the notify window. Called after the user confirms or dismisses the
/// notification (#267, mirrors `dismiss_idle`). Thin shim over the
/// testable `ipc::dismiss_suggestion_notification_impl`.
#[tauri::command]
fn dismiss_suggestion_notification(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    ipc::dismiss_suggestion_notification_impl(&app, &state)
}

/// The notification window's frontend calls this once its webview has
/// rendered, confirming the overlay actually painted (#267, mirrors
/// `idle_window_painted`). Marks the current show painted (cancelling the
/// watchdog) and makes the window interactive. Deliberately does NOT call
/// `set_focus()` — unlike the idle prompt's forced choice, a suggestion
/// notification is a dismissible proposal the user can ignore, and
/// stealing OS focus from whatever they're doing would be a worse
/// interruption than the banner it replaces. Thin shim over the testable
/// `ipc::notification_window_painted_impl`.
#[tauri::command]
fn notification_window_painted(app: tauri::AppHandle, state: tauri::State<'_, AppState>) {
    ipc::notification_window_painted_impl(&app, &state);
}

/// Whether launch-at-login is currently registered. Thin OS wiring over the
/// autostart plugin's manager.
#[tauri::command]
fn autostart_enabled(app: tauri::AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

/// Enable/disable launch-at-login, refusing to register a dev/unpackaged
/// build (#261) — the plugin would bake the current `target/debug` path
/// into a persistent login item. Returns the resulting enabled state. The
/// refusal decision lives in the testable `ipc::autostart_refusal`; this
/// shim is the OS-touching wiring (current_exe + the plugin manager).
#[tauri::command]
fn set_autostart(app: tauri::AppHandle, enable: bool) -> Result<bool, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    if let Some(reason) = ipc::autostart_refusal(enable, &exe) {
        return Err(reason);
    }
    let manager = app.autolaunch();
    if enable {
        manager.enable().map_err(|e| e.to_string())?;
    } else {
        manager.disable().map_err(|e| e.to_string())?;
    }
    manager.is_enabled().map_err(|e| e.to_string())
}

/// Read the pending autostart-repair notice (#264). Thin shim over the
/// testable `ipc::get_autostart_repair_notice_impl` — kept here (rather
/// than `#[tauri::command]` directly in `ipc.rs`) so the macro-generated
/// IPC wrapper's coverage region lands in this codecov-ignored file, not
/// on a line codecov would otherwise count as untested.
#[tauri::command]
async fn get_autostart_repair_notice(
    state: tauri::State<'_, AppState>,
) -> Result<ipc::AutostartRepairNotice, String> {
    ipc::get_autostart_repair_notice_impl(state).await
}

/// Dismiss the autostart-repair notice (#264). Thin shim over the
/// testable `ipc::dismiss_autostart_repair_notice_impl` — see
/// `get_autostart_repair_notice` for why it lives here.
#[tauri::command]
async fn dismiss_autostart_repair_notice(state: tauri::State<'_, AppState>) -> Result<(), String> {
    ipc::dismiss_autostart_repair_notice_impl(state).await
}

#[tauri::command]
async fn list_activity_log(
    state: tauri::State<'_, AppState>,
    date: String,
) -> Result<Vec<activity_log::ActivityRow>, String> {
    ipc::list_activity_log_impl(state, date).await
}

#[tauri::command]
async fn export_activity_log_csv(
    state: tauri::State<'_, AppState>,
    dest: String,
) -> Result<String, String> {
    ipc::export_activity_log_csv_impl(state, dest).await
}

#[tauri::command]
async fn count_uncategorized_activity(
    state: tauri::State<'_, AppState>,
    date: String,
) -> Result<i64, String> {
    ipc::count_uncategorized_activity_impl(state, date).await
}

#[tauri::command]
async fn preview_connector_manifest(path: String) -> Result<connectors::ConnectorManifest, String> {
    ipc::preview_connector_manifest_impl(path).await
}

#[tauri::command]
async fn install_connector_manifest(
    state: tauri::State<'_, AppState>,
    path: String,
) -> Result<Vec<connectors::ConnectorView>, String> {
    ipc::install_connector_manifest_impl(state, path).await
}

#[tauri::command]
async fn attribute_entry_to_remote_task(
    state: tauri::State<'_, AppState>,
    input: ipc::AttributeRemoteTaskInput,
) -> Result<ipc::AttributedEntry, String> {
    ipc::attribute_entry_to_remote_task_impl(state, input).await
}

#[tauri::command]
async fn list_connector_projects(
    state: tauri::State<'_, AppState>,
    connector_id: String,
) -> Result<connectors::CachedList<connectors::RemoteProject>, String> {
    ipc::list_connector_projects_impl(state, connector_id).await
}

#[tauri::command]
async fn list_connector_tasks(
    state: tauri::State<'_, AppState>,
    connector_id: String,
    project_id: String,
) -> Result<connectors::CachedList<connectors::RemoteTask>, String> {
    ipc::list_connector_tasks_impl(state, connector_id, project_id).await
}

/// Compose the text shown when Cairn can't start. Kept pure (and
/// separate from the dialog that displays it) so the wording is
/// unit-tested: this is the only thing the user ever sees for a fatal
/// startup failure, so it has to carry the underlying reason verbatim
/// plus somewhere to go next.
pub(crate) fn startup_error_text(reason: &str) -> String {
    format!(
        "Cairn couldn't start.\n\n{reason}\n\nYour tracked time is not affected — \
         this stopped Cairn before it opened anything. If this keeps happening, \
         report it at {ISSUES_URL} with the text above."
    )
}

/// Where the fatal-startup dialog points the user. Mirrors the frontend's
/// `PRIVACY_REPO_URL`.
const ISSUES_URL: &str = "https://github.com/drmowinckels/cairn/issues";

/// Handle a fatal startup failure and terminate.
///
/// The setup hook must NOT return `Err` for these: Tauri raises that with
/// `panic!("Failed to setup app: …")` from inside the event loop's `Ready`
/// callback (`tauri::app`), which is an `extern "C"` context that cannot
/// unwind — so the panic becomes `panic_cannot_unwind` → `abort()`, and the
/// user gets a silent `SIGABRT` with the actual reason visible only by
/// running the binary from a terminal. That is exactly how a migration
/// mismatch presented as "Cairn just crashes" (#302).
///
/// So: log it, show a native message box, and exit non-zero ourselves.
///
/// The exit skips `shutdown::drain_db_pool`. Two of the three callers fail
/// before the pool exists at all; the third (`calendar_registry_for_setup`)
/// runs just after `open_db_for_setup`, so a pool does exist — but setup has
/// not yet spawned anything that writes to it, so there is nothing in flight
/// to lose. If a future fatal branch is added after the first writer starts,
/// it must drain rather than call this.
fn fatal_startup(reason: &str) -> ! {
    log::error!("cairn: fatal startup failure: {reason}");
    // Not shown under `cargo test`: the helper is only ever reached from the
    // real setup hook, and a modal in CI would hang the run. `startup_error_text`
    // is composed inside the block so it isn't dead work (or an unused binding)
    // in test builds; it's covered directly by its own unit test.
    #[cfg(not(test))]
    rfd::MessageDialog::new()
        .set_level(rfd::MessageLevel::Error)
        .set_title("Cairn can't start")
        .set_description(startup_error_text(reason))
        .set_buttons(rfd::MessageButtons::Ok)
        .show();
    std::process::exit(1);
}

/// Open the SQLite database for the `.setup()` hook, mapping any
/// failure (locked/corrupt DB, unwritable path, disk full) to a
/// user-actionable message. Extracted from the Tauri `.setup()`
/// closure so the error branch is reachable from `--lib` tests.
async fn open_db_for_setup(path: &std::path::Path) -> Result<Db, String> {
    db::Db::open(path)
        .await
        .map_err(|e| format!("could not open the database; Cairn cannot start: {e}"))
}

/// Build the calendar registry for the `.setup()` hook, mapping a
/// failed fetcher init (pathological TLS-backend init) to a
/// user-actionable message. `build_fetcher` is injected so the error
/// branch — otherwise unreachable without a broken TLS backend — is
/// exercised from `--lib` tests; production passes `Fetcher::new`.
fn calendar_registry_for_setup(
    pool: sqlx::SqlitePool,
    data_dir: &std::path::Path,
    build_fetcher: impl FnOnce() -> anyhow::Result<plugins::calendar::fetcher::Fetcher>,
) -> Result<Arc<CalendarRegistry>, String> {
    let fetcher = build_fetcher().map_err(|e| {
        format!("could not initialise the calendar engine; Cairn cannot start: {e}")
    })?;
    Ok(Arc::new(CalendarRegistry::with_fetcher_in(
        pool, fetcher, data_dir,
    )))
}

use plugins::calendar::CalendarRegistry;
use rules::{Rule as EngineRule, Snoozer};
use signals::activity_recorder::ActivityRecorder;
use signals::browser_extension::BrowserExtensionState;
use signals::capture::SignalCapture;
use signals::exclusions::ExclusionMatcher;
use signals::git_watcher::GitWatcherStatus;
use signals::stream::{IdleResume, SnapshotStream};

pub struct AppState {
    pub db: Db,
    pub pinned: AtomicBool,
    pub calendar: Arc<CalendarRegistry>,
    pub stream: Arc<SnapshotStream>,
    /// Opt-in signal-source plugins (calendar today; #111). Behind a
    /// `tokio::Mutex` because `set_plugin_enabled` mutates running
    /// state while `list_plugins` reads it. The host owns each enabled
    /// source's abort handle so a plugin can be stopped without closing
    /// the shared signal channel.
    pub plugin_host: Arc<tokio::sync::Mutex<plugins::SignalSourceHost>>,
    /// PM connectors loaded from `<data_dir>/connectors/*.json` (#110).
    /// The loaded PM connectors. `RwLock<Arc<…>>` so importing a manifest
    /// can swap in a freshly-loaded registry at runtime: readers cheaply
    /// clone the inner `Arc` snapshot (releasing the lock immediately, so no
    /// guard is held across the network reads), and `install_connector`
    /// takes the write lock just long enough to replace it.
    pub connector_host: Arc<std::sync::RwLock<Arc<connectors::ConnectorHost>>>,
    /// Debug "Capture raw signals" handle. Always created off; the
    /// toggle is in-memory only and never persisted across launches.
    /// See `signals::capture` and `docs/PRIVACY.md`.
    pub capture: SignalCapture,
    /// Opt-in activity-log recorder (#190). Recreated off each launch; started
    /// at boot only when the persisted toggle is on. See
    /// `signals::activity_recorder` and `docs/PRIVACY.md`.
    pub activity_recorder: ActivityRecorder,
    /// Absolute path to the resolved app data dir. The capture IPC
    /// uses this to write `debug-signals.ndjson` so the writer
    /// doesn't need to re-resolve via `AppHandle::path()` on every
    /// start. Cloned at boot from `app.path().app_data_dir()`.
    pub data_dir: std::path::PathBuf,
    /// Live exclusion-list snapshot. The snapshot-stream driver
    /// consults this on every `Window` event to drop signals from
    /// excluded apps / window titles before they reach the rules
    /// engine. Mutators (`save_exclusion` / `delete_exclusion` IPC)
    /// reload it after a write.
    pub exclusions: Arc<RwLock<ExclusionMatcher>>,
    /// Serializes `(DB write, exclusions reload)` pairs so two
    /// concurrent `save_exclusion` / `delete_exclusion` IPC calls
    /// can't interleave such that the in-memory matcher ends up
    /// reflecting a stale DB snapshot. tokio Mutex (not std) so
    /// the await across the lock + DB roundtrip is non-blocking.
    pub exclusions_mutator: tokio::sync::Mutex<()>,
    /// Per-rule + global snooze map. The fanout's matcher consults
    /// this on every snapshot publish; snooze IPC mutators write to
    /// it. `std::sync::Mutex` because every critical section is a
    /// bounded `HashMap` operation with no `.await` inside.
    pub snoozer: Arc<std::sync::Mutex<Snoozer>>,
    /// Cache of rules in their engine shape (parsed `when`/`then`).
    /// Replaces the per-snapshot DB query + JSON parse on the
    /// fanout's hot path (issue #55). Mutator IPCs
    /// (`save_rule` / `delete_rule`) reload it after a write.
    pub rules_cache: Arc<RwLock<Vec<EngineRule>>>,
    /// Same pattern as `exclusions_mutator`: serializes
    /// `(DB write, rules reload)` pairs.
    pub rules_mutator: tokio::sync::Mutex<()>,
    /// The git watcher's discovery roots + watched repo count. Seeded
    /// at boot and rewritten by `set_git_discovery_roots` when the user
    /// edits their roots (issue #34 / #7). Behind a `Mutex` because the
    /// configurator IPC mutates it while `get_git_watcher_status` reads
    /// it; every critical section is a cheap clone/replace with no
    /// `.await` inside.
    pub git_watcher_status: std::sync::Mutex<GitWatcherStatus>,
    /// Abort handle for the live git-watcher task.
    /// `set_git_discovery_roots` aborts the running watcher and spawns a
    /// fresh one over the new roots, swapping the handle here.
    pub git_watcher_handle: std::sync::Mutex<Option<tokio::task::JoinHandle<()>>>,
    /// Serializes `set_git_discovery_roots` so two overlapping calls
    /// (double-click Save, or Save racing a `reset_all_data` re-arm)
    /// can't interleave the discover → abort → respawn → persist
    /// sequence and leak an un-abortable watcher. Same pattern as
    /// `rules_mutator` / `exclusions_mutator`.
    pub git_roots_mutator: tokio::sync::Mutex<()>,
    /// Most recent idle-resume event, stored so the idle prompt window
    /// (#93) can fetch it on mount via `pending_idle` — covering the
    /// cold-start race where the window's webview isn't yet listening
    /// when the event is emitted. Cleared by `dismiss_idle`.
    pub last_idle: std::sync::Mutex<Option<IdleResume>>,
    /// Idle-window paint coordination (#261). The idle prompt window is
    /// transparent + always-on-top + undecorated; if its webview never
    /// paints it is an invisible input trap. Each show bumps
    /// `idle_show_gen` and clears `idle_painted`; the window is presented
    /// click-through until the frontend confirms first paint via
    /// `idle_window_painted` (which sets `idle_painted`). A watchdog hides
    /// the window if no paint lands before the timeout — failing safe
    /// rather than leaving an undismissable overlay.
    pub idle_show_gen: AtomicU64,
    pub idle_painted: AtomicBool,
    /// Most recent suggestion-notification payload, stored so the
    /// notification window (#267) can fetch it on mount via
    /// `pending_notification` — covering the cold-start race where the
    /// window's webview isn't yet listening when
    /// `show_suggestion_notification` emits the event. Cleared by
    /// `dismiss_suggestion_notification`. Mirrors `last_idle`.
    ///
    /// This field plus the `notify_*` trio below duplicate the shape of
    /// `last_idle`/`idle_show_gen`/`idle_painted` one-for-one. The
    /// *behaviour* that reads them is no longer duplicated: `crate::overlay`
    /// owns one show/watchdog/paint-ack implementation and each window
    /// contributes an `Overlay` descriptor naming its pair of atomics
    /// (#300 added the third such window, About).
    pub last_notification: std::sync::Mutex<Option<rules::RuleMatch>>,
    /// Notification-window paint coordination (#267). Same pattern as
    /// `idle_show_gen` / `idle_painted`: the window is transparent +
    /// always-on-top + undecorated, so an unpainted webview would be an
    /// invisible input trap. Each show bumps `notify_show_gen` and clears
    /// `notify_painted`; the window is presented click-through until the
    /// frontend confirms first paint via `notification_window_painted`
    /// (which sets `notify_painted`). A watchdog hides the window if no
    /// paint lands before the timeout.
    pub notify_show_gen: AtomicU64,
    pub notify_painted: AtomicBool,
    /// Whether the notify window is currently shown, maintained by
    /// `show_notify_with_watchdog` / the watchdog hide path /
    /// `dismiss_suggestion_notification_impl` — NOT read from
    /// `Window::is_visible()`. A matching rule re-publishes `signal:match`
    /// on every snapshot tick (~2Hz) while it keeps matching;
    /// `show_suggestion_notification_impl` checks this flag to skip
    /// re-arming the show/position/watchdog on every tick (no flicker),
    /// only refreshing the emitted payload and cold-start stash.
    pub notify_currently_shown: AtomicBool,
    /// About-window paint coordination (#300). The About window is the
    /// third transparent + always-on-top + undecorated overlay and had none
    /// of the #261/#267 hardening: opening it on a build whose webview
    /// doesn't paint left an invisible, undismissable window swallowing
    /// clicks in the middle of the screen. Same contract as the pair above,
    /// driven by `crate::overlay::ABOUT`.
    pub about_show_gen: AtomicU64,
    pub about_painted: AtomicBool,
    /// Browser-extension liveness ledger (#34, #35). Heartbeats land
    /// here on every push from the `browser` plugin's local-IPC listener
    /// (`plugins::browser`); the IPC handler `browser_extension_status`
    /// reads from it for Settings → Integrations.
    pub browser_extension: Arc<BrowserExtensionState>,
    /// Serializes auto-backup snapshots so the periodic scheduler and a
    /// manual "Back up now" / settings-save trigger can't run two
    /// `VACUUM INTO`s into the same folder at once. `Arc` so the spawned
    /// scheduler task shares the same lock as the IPC handlers.
    pub auto_backup_lock: Arc<tokio::sync::Mutex<()>>,
}

/// Ensure the app data directory exists, mapping any I/O failure to a
/// startup-fatal message. Extracted from the Tauri `.setup()` closure
/// (which has no mockable surface) so the success and failure arms can
/// be unit-tested directly.
fn ensure_data_dir(data_dir: &std::path::Path) -> Result<(), String> {
    std::fs::create_dir_all(data_dir).map_err(|e| {
        format!(
            "could not create the app data directory {}; Cairn cannot start: {e}",
            data_dir.display()
        )
    })
}

/// macOS-only startup repair for a stale launch-at-login LaunchAgent
/// (#264). Detection/decision logic lives in `ipc` (pure, unit-tested);
/// this module is the OS-wiring shim — real paths under
/// `~/Library/LaunchAgents` and `launchctl` subprocess calls, neither of
/// which has a mockable surface, so — like every other `.setup()` step
/// in this file — it's exercised by the running app, never `--lib`
/// tests. Every failure here is logged and never fatal: Cairn always
/// finishes starting regardless of whether the repair itself succeeds.
#[cfg(target_os = "macos")]
mod autostart_repair {
    use std::path::PathBuf;
    use std::process::Command;

    use crate::ipc::{self, AutostartRepairDecision};

    fn launch_agent_plist_path() -> Option<PathBuf> {
        let home = dirs::home_dir()?;
        Some(
            home.join("Library")
                .join("LaunchAgents")
                .join(format!("{}.plist", ipc::MACOS_LAUNCH_AGENT_LABEL)),
        )
    }

    /// The current user's numeric uid, for addressing `launchctl bootout`'s
    /// `gui/<uid>/<label>` domain-target.
    fn current_uid() -> u32 {
        // SAFETY: `getuid()` takes no arguments, reads no user-supplied
        // pointers, and per POSIX cannot fail.
        unsafe { libc::getuid() }
    }

    /// Best-effort unload of a currently-loaded LaunchAgent job, so a
    /// dead/relocated one isn't left resident for the rest of this login
    /// session. Deliberately never reloads it afterwards: bootstrapping a
    /// corrected job whose plist has `RunAtLoad = true` would immediately
    /// relaunch Cairn a second time, from inside the very startup we're
    /// repairing. The plist rewrite/removal that follows is what actually
    /// matters — launchd re-reads the directory fresh at the next real
    /// login regardless of whether this unload succeeds.
    fn launchctl_bootout() {
        let target = format!("gui/{}/{}", current_uid(), ipc::MACOS_LAUNCH_AGENT_LABEL);
        match Command::new("launchctl")
            .args(["bootout", &target])
            .output()
        {
            Ok(output) if !output.status.success() => {
                // Not fatal — a job that was never loaded this session
                // (e.g. the plist is stale on disk but launchd hasn't
                // booted it) exits non-zero here, which is expected.
                log::debug!(
                    "autostart repair: launchctl bootout {target} exited {:?}: {}",
                    output.status.code(),
                    String::from_utf8_lossy(&output.stderr).trim()
                );
            }
            Err(e) => log::warn!("autostart repair: failed to run launchctl: {e}"),
            _ => {}
        }
    }

    /// Detect + repair a stale LaunchAgent baked before #263's dev-build
    /// guard existed (#264). Runs once at startup; see the module doc
    /// for why every failure here is logged rather than propagated.
    pub fn repair_stale_launch_agent(pool: &sqlx::SqlitePool) {
        let Some(plist_path) = launch_agent_plist_path() else {
            log::warn!("autostart repair: could not resolve the home directory; skipping");
            return;
        };
        if !plist_path.exists() {
            return; // Nothing registered — nothing to repair.
        }

        let Some(program_path) = ipc::read_launch_agent_program_path(&plist_path) else {
            // Missing, invalid XML, or an unexpected shape — leave an
            // agent we don't understand alone rather than guess (mirrors
            // `decide_autostart_repair`'s own `None` handling), and skip
            // resolving `current_exe`/the install candidate below since
            // they'd be unused either way.
            return;
        };
        let program_path_exists = program_path.exists();

        let current_exe = match std::env::current_exe() {
            Ok(exe) => exe,
            Err(e) => {
                log::warn!("autostart repair: could not resolve current_exe: {e}");
                return;
            }
        };
        let candidate = ipc::installed_bundle_candidate(&current_exe);
        // `tauri-plugin-autostart` canonicalizes the exe path before baking
        // it into the plist (see its `Builder::build()`), so compare against
        // an equally-canonicalized candidate — otherwise a symlink/aliasing
        // difference (e.g. macOS's `/var` -> `/private/var`) between this
        // raw path and the one already correctly registered would read as
        // "mismatched" and repoint a perfectly healthy LaunchAgent on every
        // single launch. `canonicalize()` fails exactly when the candidate
        // doesn't exist (or is otherwise unreachable), which we correctly
        // treat the same as "no known-good install to compare against."
        let installed_bundle_exe = candidate.canonicalize().ok();

        let decision = ipc::decide_autostart_repair(
            Some((&program_path, program_path_exists)),
            installed_bundle_exe.as_deref(),
        );

        let message = match decision {
            AutostartRepairDecision::NoAction => return,
            AutostartRepairDecision::Repoint(new_path) => {
                if let Err(e) = ipc::repoint_launch_agent_program_path(&plist_path, &new_path) {
                    log::warn!("autostart repair: failed to repoint stale LaunchAgent: {e}");
                    return;
                }
                launchctl_bootout();
                let old = program_path.display().to_string();
                log::info!(
                    "autostart repair: repointed stale LaunchAgent {old} -> {}",
                    new_path.display()
                );
                format!(
                    "Launch-at-login was pointing at a removed/dev build ({old}) and has \
                     been repointed to the installed app."
                )
            }
            AutostartRepairDecision::Clear => {
                launchctl_bootout();
                if let Err(e) = std::fs::remove_file(&plist_path) {
                    log::warn!("autostart repair: failed to remove stale LaunchAgent plist: {e}");
                }
                let old = program_path.display().to_string();
                log::info!("autostart repair: cleared stale LaunchAgent ({old})");
                "Launch-at-login was reset because it pointed at a removed/dev build.".to_string()
            }
        };

        tauri::async_runtime::block_on(async {
            if let Err(e) = ipc::set_autostart_repair_notice(pool, &message).await {
                log::warn!("autostart repair: failed to persist the repair notice: {e}");
            }
        });
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let log_level = if cfg!(debug_assertions) {
        log::LevelFilter::Debug
    } else {
        log::LevelFilter::Info
    };

    let mut log_targets = vec![Target::new(TargetKind::LogDir {
        file_name: Some("cairn".to_string()),
    })];
    if cfg!(debug_assertions) {
        log_targets.push(Target::new(TargetKind::Stdout));
        log_targets.push(Target::new(TargetKind::Stderr));
    }

    let logger = tauri_plugin_log::Builder::new()
        .targets(log_targets)
        .level(log_level)
        .max_file_size(1024 * 1024)
        .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(5))
        .build();

    tauri::Builder::default()
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "popover" {
                    // The close button hides the window rather than quitting;
                    // the tray icon (and ⌃⌥T) toggle it back. As a persistent
                    // window (#100) it no longer auto-hides on focus loss.
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        // Persist + restore the popover's position and size across
        // launches (#100). The idle window and the notification window
        // (#267) are both centered on every show, so both are excluded
        // from state management.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                // Only geometry — NOT visibility. The default flags
                // include VISIBLE, which would auto-show the tray-toggled
                // popover on every launch if it was open at quit.
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::POSITION,
                )
                .with_denylist(&["idle", "notify"])
                .build(),
        )
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            popover::toggle(app);
        }))
        .plugin(logger)
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_positioner::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        // Opt-in update checker (#45). Registering the plugin is inert on
        // its own — Cairn only performs a network check when the user has
        // turned on "Check for updates" in Settings, and the frontend is
        // what calls `update::check_for_update`. No check fires at launch
        // otherwise. See docs/PRIVACY.md.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            get_entracte_gate,
            set_entracte_gate,
            ipc::system_locale,
            ipc::list_clients,
            ipc::save_client,
            ipc::delete_client,
            ipc::list_projects,
            ipc::save_project,
            ipc::delete_project,
            ipc::project_budget_status,
            ipc::list_tasks,
            ipc::save_task,
            ipc::delete_task,
            ipc::list_today,
            list_day,
            ipc::list_week,
            ipc::report_summary,
            ipc::list_rules,
            ipc::list_app_categories,
            ipc::save_rule,
            ipc::delete_rule,
            ipc::reorder_rules,
            ipc::list_exclusions,
            ipc::save_exclusion,
            ipc::delete_exclusion,
            ipc::current_running,
            ipc::start_entry,
            ipc::stop_entry,
            ipc::create_entry,
            ipc::update_entry,
            ipc::delete_entry,
            ipc::resolve_idle,
            ipc::pending_idle,
            ipc::dismiss_idle,
            idle_window_painted,
            about_window_painted,
            show_suggestion_notification,
            show_tracking_reminder,
            show_long_running_warning,
            pending_notification,
            dismiss_suggestion_notification,
            notification_window_painted,
            autostart_enabled,
            set_autostart,
            ipc::idle_seconds,
            ipc::hide_popover,
            ipc::set_pinned,
            ipc::set_popover_size,
            ipc::list_calendar_sources,
            ipc::add_calendar_source,
            ipc::update_calendar_source,
            ipc::remove_calendar_source,
            ipc::refresh_calendar_source,
            ipc::current_calendar_events,
            ipc::upcoming_calendar_events,
            ipc::calendar_sync_status,
            ipc::current_snapshot,
            ipc::diagnostics,
            ipc::set_tray_title,
            ipc::update_tray_menu,
            ipc::get_git_watcher_status,
            ipc::get_git_discovery_roots,
            ipc::set_git_discovery_roots,
            ipc::browser_extension_status,
            ipc::start_signal_capture,
            ipc::stop_signal_capture,
            get_activity_log_settings,
            set_activity_log_settings,
            delete_activity_log,
            list_activity_log,
            export_activity_log_csv,
            count_uncategorized_activity,
            ipc::signal_capture_status,
            ipc::get_onboarding_state,
            ipc::complete_onboarding,
            ipc::reset_onboarding,
            get_autostart_repair_notice,
            dismiss_autostart_repair_notice,
            list_plugins,
            set_plugin_enabled,
            billing_status,
            activate_billing_license,
            refresh_billing_license,
            deactivate_billing_license,
            billing_list_rates,
            billing_get_business,
            billing_set_business,
            billing_logo_from_path,
            billing_set_rate,
            billing_delete_rate,
            billing_effective_rate,
            billing_profitability,
            create_invoice,
            list_invoices,
            get_invoice,
            entries_billing_status,
            delete_invoice,
            set_invoice_status,
            export_invoice_html,
            list_connectors,
            set_connector_secret,
            clear_connector_secret,
            set_connector_enabled,
            set_connector_param,
            preview_connector_manifest,
            install_connector_manifest,
            list_connector_projects,
            list_connector_tasks,
            attribute_entry_to_remote_task,
            ipc::dry_run_rules,
            ipc::snooze_rule,
            ipc::snooze_all,
            ipc::unsnooze_all,
            ipc::list_snoozes,
            backup::data_paths,
            backup::export_backup,
            backup::stage_import,
            backup::cancel_pending_import,
            export_csv,
            export_entries_json,
            list_budgets,
            set_budget,
            delete_budget,
            budget_status,
            export::suggested_json_name,
            backup::delete_everything,
            backup::suggested_backup_name,
            export::suggested_csv_name,
            backup::list_data_files,
            backup::reveal_data_folder,
            get_auto_backup_settings,
            set_auto_backup_settings,
            auto_backup_status,
            backup_now,
            check_for_update,
        ])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            // Every fatal branch below goes through `fatal_startup` rather
            // than `?`: a setup-hook `Err` becomes a non-unwinding panic
            // inside Tauri's event loop, i.e. a silent SIGABRT (#302).
            let data_dir = match app.path().app_data_dir() {
                Ok(dir) => dir,
                Err(e) => fatal_startup(&format!(
                    "could not resolve the app data directory; Cairn cannot start: {e}"
                )),
            };
            if let Err(e) = ensure_data_dir(&data_dir) {
                fatal_startup(&e);
            }

            if let Err(e) = backup::apply_pending_import(&data_dir) {
                log::warn!("backup: could not apply pending import: {e}");
            }

            // "Capture raw signals" never persists across launches.
            // If a previous crashed Cairn left an ndjson file behind,
            // delete it now so the on-disk state matches the UI's
            // sticky-off contract (`signals::capture::cleanup_stale`
            // logs a warning when it removes one).
            if let Err(e) = tauri::async_runtime::block_on(async {
                signals::capture::cleanup_stale(&data_dir).await
            }) {
                log::warn!("capture: stale-file cleanup failed: {e}");
            }

            let db = match tauri::async_runtime::block_on(async {
                open_db_for_setup(&backup::db_path(&data_dir)).await
            }) {
                Ok(db) => db,
                Err(e) => fatal_startup(&e),
            };

            // Detect + repair a stale launch-at-login LaunchAgent (#264):
            // one baked before #263's dev-build guard existed, still
            // pointing at a since-removed `target/debug` binary or a
            // relocated/uninstalled bundle. macOS only for this PR —
            // Windows' startup registry key and Linux's `.desktop`
            // autostart entry are the same class of bug, tracked as
            // separate follow-up work rather than silently dropped.
            #[cfg(target_os = "macos")]
            autostart_repair::repair_stale_launch_agent(&db.pool);

            let calendar = match calendar_registry_for_setup(
                db.pool.clone(),
                &data_dir,
                plugins::calendar::fetcher::Fetcher::new,
            ) {
                Ok(registry) => registry,
                Err(e) => fatal_startup(&e),
            };
            tauri::async_runtime::spawn(calendar.clone().run_scheduler());

            // Load the exclusion list once at startup; mutator IPC
            // handlers replace the contents under the same `Arc`.
            let exclusions =
                tauri::async_runtime::block_on(async { ExclusionMatcher::load(&db.pool).await });
            let exclusions = Arc::new(RwLock::new(exclusions));

            // Git watcher: discover repos under the user's
            // discovery roots so the snapshot stream gets a list of
            // repo paths to use for `derive_ide_folder`'s
            // longest-prefix fallback. Then start the actual
            // file-watcher task on each `.git/HEAD`.
            // Use the user's persisted discovery roots if they've
            // configured any (Settings → Integrations → Configure
            // roots…); otherwise fall back to the conventional dev
            // folders. Persisted roots are stored tilde-form and
            // expanded back to absolute paths here.
            let configured_roots =
                tauri::async_runtime::block_on(ipc::load_discovery_roots(&db.pool));
            let discovery_roots = if configured_roots.is_empty() {
                signals::git_watcher::default_discovery_roots()
            } else {
                signals::git_watcher::expand_roots(&configured_roots)
            };
            let discovered_repos = signals::git_watcher::discover_repos(&discovery_roots);
            let git_watcher_status =
                signals::git_watcher::build_status(&discovery_roots, &discovered_repos);

            // `spawn_full`, `spawn_default_sources`, and
            // `spawn_watcher_task` call `tokio::spawn` internally, but
            // the Tauri `setup` hook runs on the main thread *outside*
            // the async runtime — so a bare call panics with "there is
            // no reactor running". Enter the runtime via `block_on`;
            // the spawned driver/collector tasks live on Tauri's
            // runtime for the app's lifetime, and `block_on` returns as
            // soon as they're spawned.
            // Browser-extension liveness ledger (#34, #35): created
            // before the plugin host so the `browser` signal-source
            // plugin can record heartbeats into it, and shared with the
            // Settings → Integrations IPC via `AppState`.
            let browser_extension_state = Arc::new(BrowserExtensionState::new());
            let (stream, plugin_host) = tauri::async_runtime::block_on(async {
                let stream = signals::stream::spawn_full(
                    exclusions.clone(),
                    signals::stream::DEFAULT_DEBOUNCE,
                    std::time::Duration::from_secs(signals::stream::DEFAULT_IDLE_THRESHOLD_SECS),
                    discovered_repos.clone(),
                );
                signals::stream::spawn_default_sources(&stream);
                // Opt-in signal-source plugins (calendar #111, browser
                // #37): start them through the plugin host, applying any
                // persisted enable/disable choice, so they go through the
                // same boundary PM/billing plugins will. Calendar is
                // networked + secrets-bearing; browser is fully local (it
                // only receives over a per-user loopback socket).
                let mut plugin_host = plugins::SignalSourceHost::new();
                plugin_host.register(Box::new(plugins::calendar::CalendarPlugin::new(
                    calendar.clone(),
                )));
                plugin_host.register(Box::new(plugins::browser::BrowserPlugin::new(
                    // macOS binds the socket in the App Group container so
                    // the sandboxed Safari handler can reach it (#250);
                    // Linux/Windows keep the data dir. See
                    // `plugins::browser::browser_socket_base`.
                    plugins::browser::browser_socket_base(&data_dir),
                    exclusions.clone(),
                    browser_extension_state.clone(),
                )));
                let enabled_flags = plugins::store::load_enabled(&db.pool).await;
                plugin_host.start_with(&enabled_flags, stream.event_sender());
                // Transparency: log every opt-in plugin and the
                // capabilities it declared, so a networked /
                // secrets-bearing plugin is never active silently
                // (docs/PRIVACY.md).
                for plugin in plugin_host.statuses() {
                    log::info!(
                        "plugin '{}' ({}) enabled={} — network={} secrets={}",
                        plugin.name,
                        plugin.id,
                        plugin.enabled,
                        plugin.capabilities.contains(&plugins::Capability::Network),
                        plugin.capabilities.contains(&plugins::Capability::Secrets),
                    );
                }
                (stream, plugin_host)
            });
            let stream = Arc::new(stream);
            let plugin_host = Arc::new(tokio::sync::Mutex::new(plugin_host));

            // Spawn the git watcher *after* the stream so the
            // initial Git events flow into the stream's sender. Same
            // runtime-context requirement as above. The async block
            // yields the task's JoinHandle (itself a future) on
            // purpose — we keep it so `set_git_discovery_roots` can
            // abort + respawn — so silence `async_yields_async` here.
            #[allow(clippy::async_yields_async)]
            let git_watcher_handle = tauri::async_runtime::block_on(async {
                signals::git_watcher::spawn_watcher_task(stream.event_sender(), discovered_repos)
            });

            // The browser signal source's local-IPC socket is now owned
            // by the `browser` plugin and started through the plugin host
            // above (#37) — when enabled it binds `<base>/ipc/sock`
            // (Unix; owner-only 0700 parent + 0600 socket) or
            // `\\.\pipe\cairn` (Windows; `reject_remote_clients(true)`)
            // and clears its contribution when disabled. The base is the
            // App Group container on macOS (#250) and the data dir
            // elsewhere. A bind failure is logged, never fatal.

            // Rules cache: load once, refreshed by `save_rule` /
            // `delete_rule` IPC mutators. The fanout reads this on
            // every snapshot publish; per-tick DB queries used to
            // dominate the hot path (issue #55). A startup-load
            // failure here is unlikely (we just opened the pool)
            // but if it happens we boot with an empty cache — the
            // first save_rule mutator will repopulate.
            let rules_cache = tauri::async_runtime::block_on(async {
                signals::fanout::load_engine_rules(&db.pool)
                    .await
                    .unwrap_or_else(|e| {
                        log::warn!("rules: startup load failed: {e}; starting with empty cache");
                        Vec::new()
                    })
            });
            let rules_cache = Arc::new(RwLock::new(rules_cache));

            // Tauri fan-out: every published snapshot is evaluated
            // against the rules-cache snapshot and emitted as
            // `signal:snapshot` / `signal:match` to the popover
            // window. The snoozer gates the matcher so dismissed-
            // banner rules stay quiet. Exits on driver shutdown.
            let fanout_rx = stream.subscribe();
            let fanout_rules = rules_cache.clone();
            let fanout_handle = app.handle().clone();
            let snoozer_for_fanout = Arc::new(std::sync::Mutex::new(Snoozer::new()));
            let snoozer_for_state = snoozer_for_fanout.clone();
            let exclusions_for_fanout = exclusions.clone();
            tauri::async_runtime::spawn(async move {
                signals::fanout::run(
                    fanout_rx,
                    fanout_rules,
                    snoozer_for_fanout,
                    exclusions_for_fanout,
                    fanout_handle,
                )
                .await;
            });

            // Idle-resume fan-out: re-emits each `Idle → Active`
            // transition as `signal:idle-resume` to the popover so
            // the Today view's modal can render.
            let idle_rx = stream.subscribe_idle_resume();
            let idle_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                signals::fanout::run_idle_resume(idle_rx, idle_handle).await;
            });

            // Calendar auto-stop: closes Strict-rule-driven entries
            // whose bound calendar event has ended, unless the user
            // manually edited the entry in between. See M1 #10.
            let autostop_pool = db.pool.clone();
            let autostop_calendar = calendar.clone();
            let autostop_rules = rules_cache.clone();
            tauri::async_runtime::spawn(async move {
                plugins::calendar::autostop::run(autostop_pool, autostop_calendar, autostop_rules)
                    .await;
            });

            // Auto-backup scheduler (#data-resilience): periodic snapshot
            // task sharing one lock with the manual/settings triggers.
            let auto_backup_lock = Arc::new(tokio::sync::Mutex::new(()));
            {
                let pool = db.pool.clone();
                let lock = auto_backup_lock.clone();
                tauri::async_runtime::spawn(async move {
                    auto_backup::run_scheduler(pool, lock).await;
                });
            }

            // Entracte gate (#48): keeps the sister app's breaks paused
            // except while a Cairn timer runs. No-op until the user opts in.
            {
                let pool = db.pool.clone();
                tauri::async_runtime::spawn(async move {
                    entracte::run_gate_with(
                        pool,
                        entracte::TICK_PERIOD,
                        entracte::send_default_blocking,
                    )
                    .await;
                });
            }

            let connector_host = Arc::new(std::sync::RwLock::new(Arc::new(
                connectors::ConnectorHost::load(&data_dir.join("connectors")),
            )));

            // One-time reconcile of connector-secret presence so listing
            // connectors never reads the keychain (which re-prompts for access
            // on every macOS rebuild). Reads the keychain at most once per key,
            // ever — only for keys that have no recorded flag yet.
            {
                let keys: Vec<String> = connector_host
                    .read()
                    .expect("connector host lock poisoned")
                    .manifests()
                    .iter()
                    .flat_map(|m| m.secret_refs().into_iter().map(|r| r.key.to_string()))
                    .collect();
                let pool = db.pool.clone();
                tauri::async_runtime::block_on(async {
                    let key_refs: Vec<&str> = keys.iter().map(String::as_str).collect();
                    connectors::secret_state::backfill_missing(
                        &pool,
                        &key_refs,
                        &connectors::http::KeychainStore::new(),
                    )
                    .await;
                });
            }

            app.manage(AppState {
                db,
                pinned: AtomicBool::new(false),
                calendar,
                stream,
                plugin_host,
                connector_host,
                capture: SignalCapture::new(),
                activity_recorder: ActivityRecorder::new(),
                data_dir: data_dir.clone(),
                exclusions,
                exclusions_mutator: tokio::sync::Mutex::new(()),
                snoozer: snoozer_for_state,
                rules_cache,
                rules_mutator: tokio::sync::Mutex::new(()),
                git_watcher_status: std::sync::Mutex::new(git_watcher_status),
                git_watcher_handle: std::sync::Mutex::new(Some(git_watcher_handle)),
                git_roots_mutator: tokio::sync::Mutex::new(()),
                last_idle: std::sync::Mutex::new(None),
                idle_show_gen: AtomicU64::new(0),
                idle_painted: AtomicBool::new(false),
                last_notification: std::sync::Mutex::new(None),
                notify_show_gen: AtomicU64::new(0),
                notify_painted: AtomicBool::new(false),
                notify_currently_shown: AtomicBool::new(false),
                about_show_gen: AtomicU64::new(0),
                about_painted: AtomicBool::new(false),
                browser_extension: browser_extension_state,
                auto_backup_lock,
            });

            // Activity log (#190): apply retention and resume recording if the
            // user left the opt-in toggle on. Off by default, so a fresh
            // install does nothing here.
            {
                let state = app.state::<AppState>();
                let settings =
                    tauri::async_runtime::block_on(activity_log::load_settings(&state.db.pool));
                if settings.enabled {
                    tauri::async_runtime::block_on(async {
                        if let Err(e) = activity_log::purge_older_than(
                            &state.db.pool,
                            settings.retention_days,
                            chrono::Utc::now(),
                        )
                        .await
                        {
                            log::warn!("activity_log: boot purge failed: {e}");
                        }
                        if let Err(e) = state
                            .activity_recorder
                            .start_with_receiver(
                                state.db.pool.clone(),
                                state.stream.subscribe(),
                                state.stream.subscribe_idle_resume(),
                            )
                            .await
                        {
                            log::warn!("activity_log: boot recorder start failed: {e}");
                        }
                    });
                }
            }

            tray::setup(app.handle())?;
            popover::register_shortcut(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app_handle, event| {
            // Drain the SQLite pool before the Tokio runtime drops
            // — otherwise in-flight writes get aborted mid-
            // transaction and the most recent entry can be silently
            // lost. The helper lives in `shutdown.rs` so the
            // contract has tests (this closure can't be unit-
            // tested in a mock_app rig).
            static EXIT_HOOKS_RAN: std::sync::atomic::AtomicBool =
                std::sync::atomic::AtomicBool::new(false);
            if shutdown::is_exit_event(&event) && shutdown::first_exit(&EXIT_HOOKS_RAN) {
                if let Some(state) = app_handle.try_state::<AppState>() {
                    tauri::async_runtime::block_on(entracte::release_on_exit(&state.db.pool));
                }
                tauri::async_runtime::block_on(shutdown::drain_db_pool(app_handle));
            }
            // macOS: clicking the dock icon when the window is hidden (the
            // close button hides rather than quits) reshows it — the normal
            // app-window expectation now that we ship OS decorations.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = &event {
                if let Some(win) = app_handle.get_webview_window("popover") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{calendar_registry_for_setup, ensure_data_dir, open_db_for_setup};
    use crate::plugins::calendar::fetcher::Fetcher;

    #[test]
    fn startup_error_text_carries_the_reason_and_somewhere_to_go() {
        let text = super::startup_error_text(
            "could not open the database; Cairn cannot start: migration 16 \
             was previously applied but has been modified",
        );
        // The underlying reason must survive verbatim — it's the only
        // diagnostic the user gets, and the whole point of #302 is that it
        // used to be visible only from a terminal.
        assert!(text.contains("migration 16 was previously applied but has been modified"));
        assert!(text.contains("could not open the database"));
        assert!(text.contains("https://github.com/drmowinckels/cairn/issues"));
        // Reassure before instruct: a startup crash reads as data loss.
        assert!(text.contains("Your tracked time is not affected"));
    }

    /// Window labels declared in `tauri.conf.json`, and the window labels
    /// every `capabilities/*.json` claims to cover.
    fn declared_windows_and_capability_coverage() -> (Vec<String>, Vec<String>) {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let conf: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(root.join("tauri.conf.json")).unwrap())
                .unwrap();
        let labels = conf["app"]["windows"]
            .as_array()
            .expect("tauri.conf.json declares app.windows")
            .iter()
            .map(|w| w["label"].as_str().expect("window has a label").to_string())
            .collect();

        let mut covered = Vec::new();
        for entry in std::fs::read_dir(root.join("capabilities")).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let cap: serde_json::Value =
                serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
            if let Some(windows) = cap["windows"].as_array() {
                covered.extend(
                    windows
                        .iter()
                        .filter_map(|w| w.as_str())
                        .map(str::to_string),
                );
            }
        }
        (labels, covered)
    }

    /// A window matched by no capability is granted **nothing** — not even
    /// `core:event:default`, so its `listen()` calls are denied by the ACL.
    /// That is silent from Rust's side: the window loads, renders nothing,
    /// and (for the overlay windows) gets hidden by its paint watchdog.
    /// It's exactly how the notification window shipped broken (#301), so
    /// assert coverage rather than trusting the next window to remember.
    #[test]
    fn every_declared_window_is_covered_by_a_capability() {
        let (labels, covered) = declared_windows_and_capability_coverage();
        let missing: Vec<&String> = labels.iter().filter(|l| !covered.contains(l)).collect();
        assert!(
            missing.is_empty(),
            "these windows are matched by no capability, so every ACL-gated \
             call from them (events, window ops) is denied: {missing:?}"
        );
    }

    /// The other direction: a capability naming a window that no longer
    /// exists grants nothing and silently rots. Usually a typo or a
    /// renamed/removed window.
    #[test]
    fn every_capability_targets_a_declared_window() {
        let (labels, covered) = declared_windows_and_capability_coverage();
        let stale: Vec<&String> = covered.iter().filter(|w| !labels.contains(w)).collect();
        assert!(
            stale.is_empty(),
            "these capabilities target windows that aren't declared in \
             tauri.conf.json: {stale:?}"
        );
    }

    // ---- #304: capability *sufficiency*, not just coverage ----
    //
    // The two tests above catch a window matched by **nothing** (#301). They
    // do not catch the near-miss: a window that has a capability which lacks
    // a permission it actually uses. That fails identically silently — the
    // ACL rejects the `listen()`/`invoke()`, and the rejection surfaces only
    // as a console error. So correlate the two sides instead of checking one.
    //
    // Only the Rust half is statically decidable. Every window loads the same
    // bundle (`index.html?win=<label>`) and branches at runtime in `App.tsx`,
    // so no frontend file belongs to a single window and "this window's code
    // calls `hide()`" can't be derived from imports. What *is* derivable is
    // the backend's `emit_to(<label>, …)` calls: each one names the window it
    // targets, and that window's capability must grant event permission or
    // the event silently never arrives.

    /// `core:default` is a permission *set*, so a capability listing only it
    /// still grants events. Expanding it is what keeps the assertion below
    /// from failing on a perfectly valid capability.
    /// Mirrors the set documented in `gen/schemas/desktop-schema.json`, which
    /// `core_default_expansion_still_matches_the_schema` keeps honest.
    const CORE_DEFAULT_IMPLIES: &[&str] = &[
        "core:path:default",
        "core:event:default",
        "core:window:default",
        "core:webview:default",
        "core:app:default",
        "core:image:default",
        "core:resources:default",
        "core:menu:default",
        "core:tray:default",
    ];

    /// Every permission each window effectively holds, with permission sets
    /// expanded. A window covered by several capabilities holds their union.
    fn effective_permissions_by_window() -> std::collections::BTreeMap<String, Vec<String>> {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut by_window: std::collections::BTreeMap<String, Vec<String>> = Default::default();
        for entry in std::fs::read_dir(root.join("capabilities")).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let cap: serde_json::Value =
                serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
            let mut granted: Vec<String> = Vec::new();
            for p in cap["permissions"].as_array().into_iter().flatten() {
                let Some(p) = p.as_str() else { continue };
                granted.push(p.to_string());
                if p == "core:default" {
                    granted.extend(CORE_DEFAULT_IMPLIES.iter().map(|s| s.to_string()));
                }
            }
            for w in cap["windows"].as_array().into_iter().flatten() {
                if let Some(w) = w.as_str() {
                    by_window
                        .entry(w.to_string())
                        .or_default()
                        .extend(granted.iter().cloned());
                }
            }
        }
        by_window
    }

    /// The window-label constants `emit_to` call sites are allowed to name,
    /// paired with the label each one actually resolves to. Taken from the
    /// constants themselves rather than re-typed string literals, so renaming
    /// a label's *value* can't desynchronise this table from the code.
    const LABEL_CONSTANTS: &[(&str, &str)] = &[
        ("POPOVER_LABEL", crate::popover::POPOVER_LABEL),
        ("IDLE_LABEL", crate::signals::fanout::IDLE_LABEL),
        ("NOTIFY_LABEL", crate::signals::fanout::NOTIFY_LABEL),
        ("ABOUT_LABEL", crate::tray::ABOUT_LABEL),
    ];

    /// Window labels targeted by an `emit_to(<label>, …)` anywhere in `src/`.
    ///
    /// Deliberately strict: an `emit_to` whose first argument isn't one of
    /// [`LABEL_CONSTANTS`] panics rather than being skipped. A scanner that
    /// silently ignores what it can't parse would quietly stop guarding the
    /// moment someone introduces a new label constant — which is precisely
    /// the class of omission this test exists to catch.
    fn emit_to_target_labels() -> std::collections::BTreeSet<String> {
        // Assembled at runtime so the needle never appears as a literal in
        // this file — the scanner reads `src/`, which includes itself, and a
        // literal would match its own source and abort on a "target" that is
        // really this line.
        let needle = format!(".{}(", "emit_to");
        let mut targets = std::collections::BTreeSet::new();
        let mut stack = vec![std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src")];
        while let Some(dir) = stack.pop() {
            for entry in std::fs::read_dir(&dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    stack.push(path);
                    continue;
                }
                if path.extension().and_then(|e| e.to_str()) != Some("rs") {
                    continue;
                }
                // Comments mention `emit_to(...)` in prose (and with
                // non-constant arguments); only real code should be scanned.
                let code: String = std::fs::read_to_string(&path)
                    .unwrap()
                    .lines()
                    .filter(|l| !l.trim_start().starts_with("//"))
                    .collect::<Vec<_>>()
                    .join("\n");
                for (offset, _) in code.match_indices(needle.as_str()) {
                    let rest = &code[offset + needle.len()..];
                    let arg = rest
                        .split(',')
                        .next()
                        .expect("emit_to takes a label argument")
                        .trim();
                    let ident = arg.rsplit("::").next().unwrap_or(arg);
                    let label = LABEL_CONSTANTS
                        .iter()
                        .find(|(name, _)| *name == ident)
                        .map(|(_, label)| *label)
                        .unwrap_or_else(|| {
                            panic!(
                                "{}: emit_to's target `{arg}` is not a known window-label \
                                 constant. Add it to LABEL_CONSTANTS so its capability keeps \
                                 being checked (#304).",
                                path.display()
                            )
                        });
                    targets.insert(label.to_string());
                }
            }
        }
        targets
    }

    /// A backend `emit_to(<label>, …)` is only half a delivery: the target
    /// window's capability has to grant event permission or the webview's
    /// `listen()` is denied and the event silently never arrives. That is
    /// exactly how the notification window shipped broken (#301).
    ///
    /// Reach, stated honestly: because `core:default` already bundles
    /// `core:event:default`, this fires only for a capability granting
    /// *neither* — i.e. a deliberately minimal one written for a new window.
    /// Dropping the explicit `core:event:default` from a capability that
    /// keeps `core:default` is correctly not a failure; the window can still
    /// receive events.
    #[test]
    fn every_emit_to_target_window_can_receive_events() {
        let permissions = effective_permissions_by_window();
        let mut ungranted = Vec::new();
        for label in emit_to_target_labels() {
            let granted = permissions.get(&label);
            if !granted.is_some_and(|g| g.iter().any(|p| p == "core:event:default")) {
                ungranted.push(label);
            }
        }
        assert!(
            ungranted.is_empty(),
            "the backend emits to these windows, but their capabilities don't \
             grant `core:event:default` — every such event is dropped by the \
             ACL with no Rust-side error: {ungranted:?}"
        );
    }

    /// The scanner is only a guard if it actually finds the call sites. A
    /// refactor that moves or renames `emit_to` would otherwise leave it
    /// silently scanning nothing and passing forever.
    #[test]
    fn emit_to_scanner_finds_the_known_targets() {
        let targets = emit_to_target_labels();
        for expected in ["popover", "idle", "notify", "about"] {
            assert!(
                targets.contains(expected),
                "scanner found no emit_to targeting `{expected}`; it has stopped \
                 guarding: {targets:?}"
            );
        }
    }

    /// `CORE_DEFAULT_IMPLIES` is hand-mirrored from Tauri's generated schema.
    /// If a Tauri upgrade changes what `core:default` bundles, the expansion
    /// above goes stale and the sufficiency test starts lying in one
    /// direction or the other — so assert the two still agree.
    #[test]
    fn core_default_expansion_still_matches_the_schema() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let schema = std::fs::read_to_string(root.join("gen/schemas/desktop-schema.json")).unwrap();
        let described = schema
            .split("Default core plugins set.")
            .nth(1)
            .expect("schema documents the core:default set");
        // The description lists the members as "- `core:x:default`" before
        // the next JSON field begins.
        let described = &described[..described.find("\",").unwrap_or(described.len())];
        for implied in CORE_DEFAULT_IMPLIES {
            assert!(
                described.contains(implied),
                "`core:default` no longer bundles `{implied}` — update \
                 CORE_DEFAULT_IMPLIES to match the generated schema"
            );
        }
    }

    #[test]
    fn ensure_data_dir_creates_missing_nested_path() {
        let tmp = tempfile::tempdir().unwrap();
        let nested = tmp.path().join("a").join("b").join("cairn");
        assert!(!nested.exists());
        ensure_data_dir(&nested).expect("creating a fresh nested dir succeeds");
        assert!(nested.is_dir());
    }

    #[test]
    fn ensure_data_dir_is_idempotent_for_existing_dir() {
        let tmp = tempfile::tempdir().unwrap();
        ensure_data_dir(tmp.path()).expect("an already-existing dir is fine");
        assert!(tmp.path().is_dir());
    }

    #[test]
    fn ensure_data_dir_errors_when_path_is_a_file() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("not-a-dir");
        std::fs::write(&file, b"x").unwrap();
        let err = ensure_data_dir(&file).expect_err("create_dir_all over a file must fail");
        assert!(
            err.contains("could not create the app data directory")
                && err.contains("Cairn cannot start"),
            "error must carry the startup-fatal message, got: {err}"
        );
    }

    #[tokio::test]
    async fn open_db_for_setup_errors_when_path_is_unopenable() {
        let tmp = tempfile::tempdir().unwrap();
        // A regular file used as a parent directory: sqlite's
        // `create_if_missing` can't create the DB file under it, so
        // `Db::open` fails and we get the startup-fatal message.
        let not_a_dir = tmp.path().join("blocker");
        std::fs::write(&not_a_dir, b"x").unwrap();
        let db_path = not_a_dir.join("cairn.db");
        let result = open_db_for_setup(&db_path).await;
        let err = result.err().unwrap_or_default();
        assert!(
            err.contains("could not open the database") && err.contains("Cairn cannot start"),
            "opening a db under a file-as-parent must fail with the startup-fatal message, got: {err:?}"
        );
    }

    #[tokio::test]
    async fn calendar_registry_for_setup_builds_with_a_real_fetcher() {
        // A lazily-created pool is never connected to here — the
        // registry only stores it — so this stays a pure, sync test of
        // the happy path.
        let pool = sqlx::SqlitePool::connect_lazy("sqlite::memory:").expect("lazy pool");
        let dir = tempfile::tempdir().expect("tempdir");
        let result = calendar_registry_for_setup(pool, dir.path(), Fetcher::new);
        assert!(
            result.is_ok(),
            "a working fetcher builder must yield a registry"
        );
    }

    #[tokio::test]
    async fn calendar_registry_for_setup_maps_fetcher_failure() {
        // Inject a builder that fails the way a broken TLS backend
        // would. This is the branch that was previously an unreachable
        // `expect` (#160): the registry now surfaces a startup-fatal,
        // user-actionable message instead of panicking.
        let pool = sqlx::SqlitePool::connect_lazy("sqlite::memory:").expect("lazy pool");
        let dir = tempfile::tempdir().expect("tempdir");
        let result = calendar_registry_for_setup(pool, dir.path(), || {
            anyhow::bail!("simulated TLS backend init failure")
        });
        let err = result
            .err()
            .expect("a failing fetcher builder must surface as an error");
        assert!(
            err.contains("could not initialise the calendar engine")
                && err.contains("Cairn cannot start"),
            "fetcher-init failure must carry the startup-fatal message, got: {err}"
        );
    }
}
