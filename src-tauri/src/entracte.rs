//! Cairn → Entracte coupling (#48): keep the sister app's break schedule
//! paused except while a Cairn timer is running.
//!
//! Cairn is the *client*. Entracte already exposes a token-authenticated,
//! user-scoped local IPC (AF_UNIX socket on macOS/Linux, named pipe on
//! Windows; newline-delimited JSON, one request + one reply per
//! connection) that its own CLI uses for `entracte pause` / `entracte
//! resume`. This module speaks that protocol and nothing else — no shared
//! files, no network, and no hard dependency: when Entracte is not running
//! the send fails, is logged, and nothing else changes.
//!
//! Running-entry state is observed by [`run_gate`], a short-interval poll
//! over `entries WHERE ended_at IS NULL`, so every mutation path (start /
//! stop, create, calendar auto-stop, delete) is covered without touching
//! each one. It sends only when the *desired* verb differs from the last
//! one Entracte acknowledged, so a manual pause in Entracte mid-timer is
//! respected until the next timer start, while an Entracte launched after
//! the timer began still receives the pending `resume`.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;
use sqlx::{Row, SqlitePool};
use tauri::State;
use tokio::time::{interval, MissedTickBehavior};

use crate::AppState;

const ENTRACTE_BUNDLE: &str = "io.drmowinckels.entracte";
pub const TICK_PERIOD: Duration = Duration::from_secs(2);
const IO_TIMEOUT: Duration = Duration::from_secs(5);
/// Entracte's own frame ceiling; a reply is a few dozen bytes.
const MAX_REPLY_BYTES: u64 = 64 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verb {
    Pause,
    Resume,
}

impl Verb {
    fn cmd(self) -> &'static str {
        match self {
            Verb::Pause => "pause",
            Verb::Resume => "resume",
        }
    }
}

#[derive(Debug, Deserialize)]
struct Reply {
    ok: bool,
    #[serde(default)]
    error: Option<String>,
}

// ── Pure core ─────────────────────────────────────────────────────────

/// What Entracte should be doing given whether a Cairn timer is running.
pub fn desired(running: bool) -> Verb {
    if running {
        Verb::Resume
    } else {
        Verb::Pause
    }
}

/// The verb to send now, if the desired state differs from the last one
/// Entracte acknowledged. `None` means nothing to do.
pub fn pending(delivered: Option<Verb>, running: bool) -> Option<Verb> {
    let want = desired(running);
    (delivered != Some(want)).then_some(want)
}

/// One Entracte IPC request line. `pause` with `duration_secs: null` is
/// Entracte's indefinite pause.
pub fn envelope(token: &str, verb: Verb) -> String {
    let request = match verb {
        Verb::Pause => serde_json::json!({ "cmd": verb.cmd(), "duration_secs": null }),
        Verb::Resume => serde_json::json!({ "cmd": verb.cmd() }),
    };
    serde_json::json!({ "token": token, "request": request }).to_string()
}

/// Entracte's reply, reduced to success or its error text.
pub fn parse_reply(raw: &str) -> Result<(), String> {
    let reply: Reply =
        serde_json::from_str(raw.trim()).map_err(|e| format!("parse entracte reply: {e}"))?;
    if reply.ok {
        Ok(())
    } else {
        Err(reply
            .error
            .unwrap_or_else(|| "entracte refused the request".to_string()))
    }
}

/// Entracte's data directory — the same resolution Entracte's CLI uses, so
/// Cairn finds the token file and socket without a discovery step.
pub fn entracte_data_dir() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME").map(|h| {
            PathBuf::from(h)
                .join("Library/Application Support")
                .join(ENTRACTE_BUNDLE)
        })
    }
    #[cfg(target_os = "linux")]
    {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
            .map(|d| d.join(ENTRACTE_BUNDLE))
    }
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("APPDATA").map(|d| PathBuf::from(d).join(ENTRACTE_BUNDLE))
    }
}

pub fn token_path(data_dir: &Path) -> PathBuf {
    data_dir.join("ipc-token")
}

/// Mirrors Entracte's `socket_path`: `<data_dir>/ipc.sock` unless that
/// would overflow `sun_path`, then `$TMPDIR/entracte-<uid>.sock`.
#[cfg(unix)]
pub fn socket_path(data_dir: &Path) -> PathBuf {
    const MAX_SOCKET_PATH_LEN: usize = 100;
    let preferred = data_dir.join("ipc.sock");
    if preferred.as_os_str().len() <= MAX_SOCKET_PATH_LEN {
        return preferred;
    }
    // SAFETY: `getuid` is async-signal-safe and cannot fail.
    let uid = unsafe { libc::getuid() };
    std::env::temp_dir().join(format!("entracte-{uid}.sock"))
}

/// Mirrors Entracte's `pipe_name`: `\\.\pipe\entracte-<sanitized USERNAME>`.
#[cfg(windows)]
pub fn pipe_name() -> String {
    let raw = std::env::var("USERNAME").unwrap_or_else(|_| "default".to_string());
    let sanitized: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let name = if sanitized.is_empty() {
        "default".to_string()
    } else {
        sanitized
    };
    format!(r"\\.\pipe\entracte-{name}")
}

// ── Transport ─────────────────────────────────────────────────────────

/// Send `verb` to the Entracte instance whose data dir is `data_dir`.
/// Blocking; call from `spawn_blocking` on the runtime.
pub fn send(data_dir: &Path, verb: Verb) -> Result<(), String> {
    let token = std::fs::read_to_string(token_path(data_dir))
        .map_err(|e| format!("read entracte token: {e}. Is Entracte running?"))?;
    let body = envelope(token.trim(), verb);
    let raw = transport::call(data_dir, &body)?;
    parse_reply(&raw)
}

#[cfg(unix)]
mod transport {
    use super::{socket_path, IO_TIMEOUT, MAX_REPLY_BYTES};
    use std::io::{BufRead, BufReader, Read, Write};
    use std::os::unix::net::UnixStream;
    use std::path::Path;

    pub fn call(data_dir: &Path, body: &str) -> Result<String, String> {
        let sock = socket_path(data_dir);
        let mut stream = UnixStream::connect(&sock)
            .map_err(|e| format!("connect {}: {e}. Is Entracte running?", sock.display()))?;
        let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
        let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
        writeln!(&mut stream, "{body}").map_err(|e| e.to_string())?;
        stream
            .shutdown(std::net::Shutdown::Write)
            .map_err(|e| e.to_string())?;
        let mut buf = String::new();
        BufReader::new(stream.take(MAX_REPLY_BYTES))
            .read_line(&mut buf)
            .map_err(|e| e.to_string())?;
        Ok(buf)
    }
}

#[cfg(windows)]
mod transport {
    use super::{pipe_name, IO_TIMEOUT, MAX_REPLY_BYTES};
    use std::path::Path;
    use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
    use tokio::net::windows::named_pipe::ClientOptions;

    pub fn call(_data_dir: &Path, body: &str) -> Result<String, String> {
        // `ClientOptions::open` registers with a Tokio reactor, and the
        // round-trip must stay on that runtime; this runs under
        // `spawn_blocking`, so own a private current-thread runtime.
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| e.to_string())?;
        rt.block_on(async move {
            let name = pipe_name();
            let mut stream = ClientOptions::new()
                .open(&name)
                .map_err(|e| format!("connect {name}: {e}. Is Entracte running?"))?;
            tokio::time::timeout(IO_TIMEOUT, async {
                stream
                    .write_all(format!("{body}\n").as_bytes())
                    .await
                    .map_err(|e| e.to_string())?;
                let mut buf = String::new();
                BufReader::new((&mut stream).take(MAX_REPLY_BYTES))
                    .read_line(&mut buf)
                    .await
                    .map_err(|e| e.to_string())?;
                Ok(buf)
            })
            .await
            .map_err(|_| "entracte did not reply in time".to_string())?
        })
    }
}

// ── Persistence ───────────────────────────────────────────────────────

pub async fn load_enabled(pool: &SqlitePool) -> bool {
    sqlx::query("SELECT entracte_gate_enabled FROM app_state WHERE singleton = 1")
        .fetch_optional(pool)
        .await
        .ok()
        .flatten()
        .map(|r| r.get::<i64, _>("entracte_gate_enabled") != 0)
        .unwrap_or(false)
}

pub async fn save_enabled(pool: &SqlitePool, enabled: bool) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE app_state SET entracte_gate_enabled = ?1 WHERE singleton = 1")
        .bind(i64::from(enabled))
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn any_running_entry(pool: &SqlitePool) -> Result<bool, sqlx::Error> {
    let row = sqlx::query("SELECT EXISTS(SELECT 1 FROM entries WHERE ended_at IS NULL) AS running")
        .fetch_one(pool)
        .await?;
    Ok(row.get::<i64, _>("running") != 0)
}

// ── Gate loop ─────────────────────────────────────────────────────────

/// One evaluation: read the toggle and running state, send the pending
/// verb through `sender`, and record it in `delivered` on success. With
/// the toggle off, `delivered` is cleared so re-enabling re-asserts.
pub async fn tick<F, Fut>(pool: &SqlitePool, delivered: &mut Option<Verb>, sender: F)
where
    F: FnOnce(Verb) -> Fut,
    Fut: std::future::Future<Output = Result<(), String>>,
{
    if !load_enabled(pool).await {
        *delivered = None;
        return;
    }
    let running = match any_running_entry(pool).await {
        Ok(running) => running,
        Err(e) => {
            log::warn!("entracte gate: running-entry query failed: {e}");
            return;
        }
    };
    let Some(verb) = pending(*delivered, running) else {
        return;
    };
    match sender(verb).await {
        Ok(()) => {
            log::info!("entracte gate: sent {}", verb.cmd());
            *delivered = Some(verb);
        }
        Err(e) => log::debug!("entracte gate: {} not delivered: {e}", verb.cmd()),
    }
}

fn send_default(verb: Verb) -> Result<(), String> {
    let dir = entracte_data_dir().ok_or("entracte data dir unresolvable")?;
    send(&dir, verb)
}

pub async fn send_default_blocking(verb: Verb) -> Result<(), String> {
    tokio::task::spawn_blocking(move || send_default(verb))
        .await
        .map_err(|e| e.to_string())?
}

/// Background loop; the first tick fires immediately so launch with no
/// running timer pauses Entracte right away. `lib.rs` runs it with
/// [`TICK_PERIOD`] and [`send_default_blocking`].
pub async fn run_gate_with<F, Fut>(pool: SqlitePool, period: Duration, sender: F)
where
    F: Fn(Verb) -> Fut,
    Fut: std::future::Future<Output = Result<(), String>>,
{
    let mut ticker = interval(period);
    ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
    let mut delivered = None;
    loop {
        ticker.tick().await;
        tick(&pool, &mut delivered, &sender).await;
    }
}

/// Hand Entracte back on quit so a gone Cairn never leaves it paused.
pub async fn release_on_exit(pool: &SqlitePool) {
    if load_enabled(pool).await {
        if let Err(e) = send_default_blocking(Verb::Resume).await {
            log::debug!("entracte gate: resume on exit not delivered: {e}");
        }
    }
}

// ── Commands ──────────────────────────────────────────────────────────

pub async fn get_enabled_impl(state: State<'_, AppState>) -> Result<bool, String> {
    Ok(load_enabled(&state.db.pool).await)
}

/// Persist the toggle. Turning it off releases Entracte immediately; the
/// gate loop picks up a turn-on within one tick.
pub async fn set_enabled_impl(state: State<'_, AppState>, enabled: bool) -> Result<bool, String> {
    save_enabled(&state.db.pool, enabled)
        .await
        .map_err(|e| e.to_string())?;
    if !enabled {
        if let Err(e) = send_default_blocking(Verb::Resume).await {
            log::debug!("entracte gate: resume on disable not delivered: {e}");
        }
    }
    Ok(enabled)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pending_sends_on_first_observation_and_on_change_only() {
        assert_eq!(pending(None, false), Some(Verb::Pause));
        assert_eq!(pending(None, true), Some(Verb::Resume));
        assert_eq!(pending(Some(Verb::Pause), false), None);
        assert_eq!(pending(Some(Verb::Resume), true), None);
        assert_eq!(pending(Some(Verb::Pause), true), Some(Verb::Resume));
        assert_eq!(pending(Some(Verb::Resume), false), Some(Verb::Pause));
    }

    #[test]
    fn envelope_matches_entracte_wire_shape() {
        let pause: serde_json::Value = serde_json::from_str(&envelope("tok", Verb::Pause)).unwrap();
        assert_eq!(pause["token"], "tok");
        assert_eq!(pause["request"]["cmd"], "pause");
        assert!(pause["request"]["duration_secs"].is_null());
        assert!(pause["request"]
            .as_object()
            .unwrap()
            .contains_key("duration_secs"));

        let resume: serde_json::Value =
            serde_json::from_str(&envelope("tok", Verb::Resume)).unwrap();
        assert_eq!(resume["request"]["cmd"], "resume");
        assert_eq!(resume["request"].as_object().unwrap().len(), 1);
    }

    #[test]
    fn parse_reply_maps_ok_and_error() {
        assert_eq!(parse_reply("{\"ok\":true}\n"), Ok(()));
        assert_eq!(
            parse_reply("{\"ok\":false,\"error\":\"bad token\"}"),
            Err("bad token".to_string())
        );
        assert_eq!(
            parse_reply("{\"ok\":false}"),
            Err("entracte refused the request".to_string())
        );
        assert!(parse_reply("not json")
            .unwrap_err()
            .starts_with("parse entracte reply"));
    }

    #[test]
    fn data_dir_resolves_under_the_entracte_bundle() {
        let dir = entracte_data_dir().expect("resolves on test platform");
        assert!(dir.ends_with(ENTRACTE_BUNDLE), "{}", dir.display());
    }

    #[cfg(unix)]
    #[test]
    fn socket_path_prefers_data_dir_and_falls_back_when_too_long() {
        let short = Path::new("/tmp/e");
        assert_eq!(socket_path(short), short.join("ipc.sock"));
        let long = PathBuf::from(format!("/tmp/{}", "x".repeat(120)));
        let fallback = socket_path(&long);
        assert!(fallback.starts_with(std::env::temp_dir()));
        let name = fallback.file_name().unwrap().to_string_lossy().into_owned();
        assert!(
            name.starts_with("entracte-") && name.ends_with(".sock"),
            "{name}"
        );
    }

    #[cfg(unix)]
    mod socket {
        use super::*;
        use std::io::{BufRead, BufReader, Write};
        use std::os::unix::net::UnixListener;

        fn fake_entracte(
            reply: &'static str,
        ) -> (tempfile::TempDir, std::thread::JoinHandle<String>) {
            let dir = tempfile::tempdir().unwrap();
            std::fs::write(token_path(dir.path()), "secret\n").unwrap();
            let listener = UnixListener::bind(socket_path(dir.path())).unwrap();
            let server = std::thread::spawn(move || {
                let (stream, _) = listener.accept().unwrap();
                let mut line = String::new();
                BufReader::new(&stream).read_line(&mut line).unwrap();
                let mut w = &stream;
                writeln!(w, "{reply}").unwrap();
                line
            });
            (dir, server)
        }

        #[test]
        fn send_delivers_the_token_and_verb_and_reads_ok() {
            let (dir, server) = fake_entracte("{\"ok\":true}");
            assert_eq!(send(dir.path(), Verb::Pause), Ok(()));
            let received: serde_json::Value =
                serde_json::from_str(&server.join().unwrap()).unwrap();
            assert_eq!(received["token"], "secret");
            assert_eq!(received["request"]["cmd"], "pause");
        }

        #[test]
        fn send_surfaces_a_refusal() {
            let (dir, server) = fake_entracte("{\"ok\":false,\"error\":\"nope\"}");
            assert_eq!(send(dir.path(), Verb::Resume), Err("nope".to_string()));
            server.join().unwrap();
        }

        #[test]
        fn send_fails_cleanly_without_a_token_or_server() {
            let dir = tempfile::tempdir().unwrap();
            let err = send(dir.path(), Verb::Pause).unwrap_err();
            assert!(err.contains("Is Entracte running?"), "{err}");

            std::fs::write(token_path(dir.path()), "t").unwrap();
            let err = send(dir.path(), Verb::Pause).unwrap_err();
            assert!(err.starts_with("connect "), "{err}");
        }
    }

    mod gate {
        use super::*;
        use std::cell::RefCell;

        async fn insert_entry(pool: &SqlitePool, id: &str, ended: Option<&str>) {
            sqlx::query(
                "INSERT INTO entries (id, project_id, task_id, description, started_at, ended_at, source, rule_id, created_at, updated_at) \
                 VALUES (?1, NULL, NULL, '', '2026-01-01T09:00:00Z', ?2, 'manual', NULL, '2026-01-01T09:00:00Z', '2026-01-01T09:00:00Z')",
            )
            .bind(id)
            .bind(ended)
            .execute(pool)
            .await
            .unwrap();
        }

        #[tokio::test]
        async fn enabled_roundtrips_and_defaults_off() {
            let (_dir, db) = crate::test_support::test_db().await;
            assert!(!load_enabled(&db.pool).await);
            save_enabled(&db.pool, true).await.unwrap();
            assert!(load_enabled(&db.pool).await);
            sqlx::query("DELETE FROM app_state")
                .execute(&db.pool)
                .await
                .unwrap();
            assert!(!load_enabled(&db.pool).await);
        }

        #[tokio::test]
        async fn any_running_entry_sees_only_open_entries() {
            let (_dir, db) = crate::test_support::test_db().await;
            assert!(!any_running_entry(&db.pool).await.unwrap());
            insert_entry(&db.pool, "done", Some("2026-01-01T10:00:00Z")).await;
            assert!(!any_running_entry(&db.pool).await.unwrap());
            insert_entry(&db.pool, "open", None).await;
            assert!(any_running_entry(&db.pool).await.unwrap());
        }

        #[tokio::test]
        async fn tick_follows_running_state_and_retries_until_acknowledged() {
            let (_dir, db) = crate::test_support::test_db().await;
            let sent: RefCell<Vec<Verb>> = RefCell::new(Vec::new());
            let ok = |v: Verb| {
                sent.borrow_mut().push(v);
                async { Ok(()) }
            };
            let fail = |v: Verb| {
                sent.borrow_mut().push(v);
                async { Err("down".to_string()) }
            };
            let mut delivered = None;

            tick(&db.pool, &mut delivered, ok).await;
            assert!(sent.borrow().is_empty(), "disabled gate sends nothing");

            save_enabled(&db.pool, true).await.unwrap();
            tick(&db.pool, &mut delivered, fail).await;
            assert_eq!(delivered, None, "a failed send is not recorded");
            tick(&db.pool, &mut delivered, ok).await;
            assert_eq!(delivered, Some(Verb::Pause));
            tick(&db.pool, &mut delivered, ok).await;
            assert_eq!(
                *sent.borrow(),
                vec![Verb::Pause, Verb::Pause],
                "no resend once acknowledged"
            );

            insert_entry(&db.pool, "open", None).await;
            tick(&db.pool, &mut delivered, ok).await;
            assert_eq!(delivered, Some(Verb::Resume));

            save_enabled(&db.pool, false).await.unwrap();
            tick(&db.pool, &mut delivered, ok).await;
            assert_eq!(
                delivered, None,
                "disabling clears the ack so re-enable re-asserts"
            );
            assert_eq!(*sent.borrow(), vec![Verb::Pause, Verb::Pause, Verb::Resume]);
        }

        #[tokio::test]
        async fn run_gate_ticks_immediately_and_keeps_ticking() {
            use std::sync::{Arc, Mutex};
            let (_dir, db) = crate::test_support::test_db().await;
            save_enabled(&db.pool, true).await.unwrap();
            let sent = Arc::new(Mutex::new(Vec::new()));
            let seen = sent.clone();
            let gate = tokio::spawn(run_gate_with(
                db.pool.clone(),
                Duration::from_millis(20),
                move |v| {
                    seen.lock().unwrap().push(v);
                    async { Err("down".to_string()) }
                },
            ));
            tokio::time::sleep(Duration::from_millis(150)).await;
            gate.abort();
            let n = sent.lock().unwrap().len();
            assert!(
                n >= 2,
                "expected the unacknowledged pause to be retried, got {n}"
            );
            assert!(sent.lock().unwrap().iter().all(|v| *v == Verb::Pause));
        }

        #[tokio::test]
        async fn tick_logs_and_keeps_state_when_the_query_fails() {
            let (_dir, db) = crate::test_support::test_db().await;
            save_enabled(&db.pool, true).await.unwrap();
            sqlx::query("DROP TABLE entries")
                .execute(&db.pool)
                .await
                .unwrap();
            let mut delivered = Some(Verb::Resume);
            tick(&db.pool, &mut delivered, |_| async {
                panic!("must not send")
            })
            .await;
            assert_eq!(delivered, Some(Verb::Resume));
        }

        #[tokio::test]
        async fn exit_and_disable_paths_tolerate_a_missing_entracte() {
            let (_dir, db) = crate::test_support::test_db().await;
            release_on_exit(&db.pool).await;
            save_enabled(&db.pool, true).await.unwrap();
            release_on_exit(&db.pool).await;
        }

        #[cfg(not(target_os = "windows"))]
        #[tokio::test]
        async fn commands_roundtrip_through_app_state() {
            use tauri::Manager;
            let (_dir, app, _db) = crate::test_support::mock_app_with_db().await;
            assert!(!get_enabled_impl(app.state()).await.unwrap());
            assert!(set_enabled_impl(app.state(), true).await.unwrap());
            assert!(get_enabled_impl(app.state()).await.unwrap());
            assert!(!set_enabled_impl(app.state(), false).await.unwrap());
            assert!(!get_enabled_impl(app.state()).await.unwrap());
        }
    }
}
