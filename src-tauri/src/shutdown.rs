//! Process-exit cleanup.
//!
//! Tauri 2's run loop emits `RunEvent::ExitRequested` *before* the
//! Tokio runtime drops. We use that window to drain the SQLite
//! pool: in-flight `start_entry` / `stop_entry` / calendar-sync
//! writes complete cleanly instead of being aborted mid-
//! transaction (which is the bug the reviewers caught on PR #64).
//!
//! Two run-loop events reach it. `ExitRequested` fires for tray "Quit
//! Cairn" (#54) and `backup::delete_everything` (both `app.exit`). OS
//! Cmd+Q, an AppleScript `quit` and logout go through tao's
//! `applicationWillTerminate`, which surfaces only as `RunEvent::Exit`.
//! A tray quit sees both, so the hooks run behind [`first_exit`].

use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

use tauri::{AppHandle, Manager, RunEvent};

use crate::AppState;

/// Whether `event` is one of the two exit notifications (see module doc).
pub(crate) fn is_exit_event(event: &RunEvent) -> bool {
    matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit)
}

/// True exactly once per process, so a quit that raises both exit events
/// runs the hooks a single time.
pub(crate) fn first_exit(flag: &AtomicBool) -> bool {
    !flag.swap(true, SeqCst)
}

/// Drain the DB pool: wait for every in-flight transaction to
/// finish, then close. Safe to call when `AppState` hasn't been
/// managed (e.g. setup failed): silently no-ops in that case.
///
/// Async because tokio's `block_on` panics when called from inside
/// an existing tokio runtime, which would make this untestable
/// under `#[tokio::test]`. The synchronous wrapping happens at the
/// single caller in `lib.rs`'s run-loop closure (which runs on a
/// non-tokio thread).
///
/// `pub(crate)` so the run-loop closure in `lib.rs` can call it.
pub(crate) async fn drain_db_pool<R: tauri::Runtime>(app: &AppHandle<R>) {
    let Some(state) = app.try_state::<AppState>() else {
        // Setup failed (or never ran) — nothing to drain.
        return;
    };
    state.db.pool.close().await;
    log::info!("cairn: shutdown — DB pool drained");
}

#[cfg(test)]
#[cfg(not(target_os = "windows"))]
mod tests {
    use super::*;

    #[test]
    fn first_exit_is_true_once() {
        let flag = AtomicBool::new(false);
        assert!(first_exit(&flag));
        assert!(!first_exit(&flag));
    }

    #[test]
    fn exit_is_an_exit_event_and_ready_is_not() {
        assert!(is_exit_event(&RunEvent::Exit));
        assert!(!is_exit_event(&RunEvent::Ready));
    }

    #[tokio::test]
    async fn drain_closes_the_pool() {
        // Regression for the bug both PR #64 reviewers caught:
        // `tray.rs`'s `app.exit(0)` used to abort in-flight SQLite
        // writes because no run-loop hook closed the pool first.
        // This test pins the contract: the helper actually closes
        // the pool. If it stops doing so, the bug is back.
        let (_dir, app, db) = crate::test_support::mock_app_with_db().await;
        assert!(
            !db.pool.is_closed(),
            "fresh test pool should be open before drain",
        );
        drain_db_pool(app.handle()).await;
        assert!(
            db.pool.is_closed(),
            "pool must be closed after drain — otherwise quit can lose writes",
        );
    }

    #[tokio::test]
    async fn drain_is_no_op_when_appstate_unmanaged() {
        // If setup() panicked before `app.manage(AppState { … })`
        // ran, the run-loop's ExitRequested handler still fires.
        // `try_state` returns None; we must NOT panic — that would
        // mask the original setup failure with a noisy shutdown
        // panic on top.
        use tauri::test::{mock_builder, mock_context, noop_assets};
        let app = mock_builder()
            .build(mock_context(noop_assets()))
            .expect("mock_app builds");
        drain_db_pool(app.handle()).await;
    }
}
