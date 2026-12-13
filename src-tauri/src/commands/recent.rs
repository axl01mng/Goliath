use crate::menu::refresh_menu;
use crate::state::AppState;
use serde::Serialize;
use std::path::Path;
use tauri::{AppHandle, Emitter, Runtime, State};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentFile {
    pub path: String,
    pub name: String,
    pub opened_ms: u64,
    pub exists: bool,
}

#[tauri::command]
pub fn recent_list(state: State<'_, AppState>) -> Vec<RecentFile> {
    state
        .recent
        .lock()
        .unwrap()
        .entries
        .iter()
        .map(|e| RecentFile {
            exists: Path::new(&e.path).is_file(),
            path: e.path.clone(),
            name: e.name.clone(),
            opened_ms: e.opened_ms,
        })
        .collect()
}

fn persist_and_notify<R: Runtime>(app: &AppHandle<R>, state: &AppState) {
    if let Err(err) = state.recent.lock().unwrap().save(&state.paths.recent_file) {
        log::warn!("Fichiers récents non enregistrés : {err}");
    }
    refresh_menu(app);
    let _ = app.emit("recent-changed", ());
}

#[tauri::command]
pub fn recent_clear<R: Runtime>(app: AppHandle<R>, state: State<'_, AppState>) {
    state.recent.lock().unwrap().clear();
    persist_and_notify(&app, &state);
}

#[tauri::command]
pub fn recent_remove<R: Runtime>(app: AppHandle<R>, state: State<'_, AppState>, path: String) {
    state.recent.lock().unwrap().remove(&path);
    persist_and_notify(&app, &state);
}
