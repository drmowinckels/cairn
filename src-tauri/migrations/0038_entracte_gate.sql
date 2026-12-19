-- Cairn ↔ Entracte coupling (#48): when on, Cairn keeps the sister app's
-- break schedule paused except while a Cairn timer is running, over
-- Entracte's local IPC. Off by default; nothing is sent until the user
-- opts in. Lives on the singleton app_state row so the backend gate loop
-- reads it without the webview.

ALTER TABLE app_state ADD COLUMN entracte_gate_enabled INTEGER NOT NULL DEFAULT 0;
