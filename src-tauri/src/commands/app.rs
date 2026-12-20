//! Commandes liées à l'application : fenêtres, impression, langue, mise à jour, fermeture.

use super::files::CmdResult;
use crate::menu::{catalog, refresh_menu, CatalogEntry};
use crate::state::AppState;
use crate::windows::{create_doc_window, start_quit};
use goliath_core::{CoreError, ErrorCode};
use serde::Serialize;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager, Runtime, State, WebviewWindow};

// Les commandes qui créent une fenêtre sont asynchrones : sous Windows, une commande synchrone
// s'exécute sur le fil principal, et y créer une vue WebView2 bloque (fenêtre restée blanche).
#[tauri::command]
pub async fn new_window<R: Runtime>(app: AppHandle<R>) -> CmdResult<String> {
    create_doc_window(&app, None)
        .map(|w| w.label().to_string())
        .map_err(|e| CoreError::new(ErrorCode::Io, e.to_string()))
}

/// Ouvre une fenêtre qui reprend une session (onglet détaché).
#[tauri::command]
pub async fn open_session_window<R: Runtime>(app: AppHandle<R>, state: State<'_, AppState>, session: String) -> CmdResult<String> {
    if !goliath_core::names::is_safe_identifier(&session) {
        return Err(CoreError::new(ErrorCode::InvalidName, "Session invalide"));
    }
    state.claims.lock().unwrap().remove(&session);
    create_doc_window(&app, Some(session))
        .map(|w| w.label().to_string())
        .map_err(|e| CoreError::new(ErrorCode::Io, e.to_string()))
}

/// Ouvre la boîte de dialogue d'impression du système pour la fenêtre.
#[tauri::command]
pub fn print_window<R: Runtime>(window: WebviewWindow<R>) -> CmdResult<()> {
    window.print().map_err(|e| CoreError::new(ErrorCode::Io, e.to_string()))
}

/// Présentation en plein écran : la barre de menus de Windows resterait affichée en haut.
#[tauri::command]
pub async fn set_presenting<R: Runtime>(window: WebviewWindow<R>, on: bool) -> CmdResult<()> {
    #[cfg(not(target_os = "macos"))]
    if on {
        let _ = window.hide_menu();
    }
    let result = window.set_fullscreen(on);
    #[cfg(not(target_os = "macos"))]
    if !on {
        let _ = window.show_menu();
    }
    result.map_err(|e| CoreError::new(ErrorCode::Io, e.to_string()))
}

/// Commandes du menu, dans la langue de l'interface : la palette de commandes (Ctrl+K) les propose.
#[tauri::command]
pub fn menu_catalog(state: State<'_, AppState>) -> Vec<CatalogEntry> {
    catalog(&state.language())
}

#[tauri::command]
pub fn request_quit<R: Runtime>(app: AppHandle<R>) {
    start_quit(&app);
}

#[tauri::command]
pub fn cancel_quit(state: State<'_, AppState>) {
    state.quitting.store(false, Ordering::SeqCst);
}

#[tauri::command]
pub fn set_language<R: Runtime>(app: AppHandle<R>, state: State<'_, AppState>, language: String) {
    let language = if language.starts_with("en") { "en" } else { "fr" }.to_string();
    let changed = {
        let mut current = state.language.lock().unwrap();
        let changed = *current != language;
        *current = language;
        changed
    };
    if changed || app.menu().is_none() {
        refresh_menu(&app);
    }
}

#[tauri::command]
pub fn restart_app<R: Runtime>(app: AppHandle<R>) {
    app.restart();
}

/// Vrai si la mise à jour automatique est configurée (clé publique et adresse renseignées).
#[tauri::command]
pub fn updater_configured<R: Runtime>(app: AppHandle<R>) -> bool {
    let Some(updater) = app.config().plugins.0.get("updater") else { return false };
    let pubkey = updater.get("pubkey").and_then(|v| v.as_str()).unwrap_or("");
    let endpoints_ok = updater
        .get("endpoints")
        .and_then(|v| v.as_array())
        .map(|list| {
            !list.is_empty()
                && list.iter().all(|e| e.as_str().map(|s| !s.contains("/OWNER/")).unwrap_or(false))
        })
        .unwrap_or(false);
    pubkey.len() > 40 && !pubkey.starts_with("REMPLACEZ") && endpoints_ok
}

/// Ouvre la page « Applications par défaut » de Windows, directement sur Goliath lorsque
/// l'installateur l'a déclaré (clé RegisteredApplications). Renvoie faux sur les autres systèmes.
#[tauri::command]
pub fn open_default_apps_settings() -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use std::process::{Command, Stdio};
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let registered = |root: &str| {
            Command::new("reg")
                .args(["query", &format!(r"{root}\Software\RegisteredApplications"), "/v", "Goliath"])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .status()
                .map(|s| s.success())
                .unwrap_or(false)
        };
        // L'installateur MSI déclare Goliath pour la machine, l'installateur NSIS pour l'utilisateur.
        let uri = if registered("HKCU") {
            "ms-settings:defaultapps?registeredAppUser=Goliath"
        } else if registered("HKLM") {
            "ms-settings:defaultapps?registeredAppMachine=Goliath"
        } else {
            "ms-settings:defaultapps"
        };
        // « start » transmet l'URI au shell (ShellExecute). Elle doit être entre guillemets : cmd
        // coupe sinon les arguments au signe « = ». explorer.exe, lui, ignore les paramètres.
        return Command::new("cmd")
            .raw_arg(format!("/C start \"\" \"{uri}\""))
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .is_ok();
    }
    #[allow(unreachable_code)]
    false
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPathsInfo {
    pub data_dir: String,
    pub backups_dir: String,
    pub autosave_dir: String,
    pub default_documents_dir: Option<String>,
}

#[tauri::command]
pub fn app_paths<R: Runtime>(app: AppHandle<R>, state: State<'_, AppState>) -> AppPathsInfo {
    AppPathsInfo {
        data_dir: state.paths.data_dir.to_string_lossy().into_owned(),
        backups_dir: state.paths.backups_dir.to_string_lossy().into_owned(),
        autosave_dir: state.paths.autosave_dir.to_string_lossy().into_owned(),
        default_documents_dir: app
            .path()
            .document_dir()
            .ok()
            .map(|p| p.to_string_lossy().into_owned()),
    }
}

/// Ouvre un lien externe d'un document (web ou messagerie) dans l'application du système,
/// après confirmation dans l'interface. Les autres schémas (fichiers, programmes) sont refusés.
#[tauri::command]
pub fn open_url(url: String) -> CmdResult<()> {
    if !goliath_core::links::is_safe_external_url(&url) {
        return Err(CoreError::new(ErrorCode::NotAllowed, "Adresse refusée"));
    }
    #[cfg(windows)]
    let spawned = {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        // Pas d'interpréteur de commandes : l'adresse est passée telle quelle au gestionnaire
        // de protocoles du shell.
        std::process::Command::new("rundll32")
            .arg("url.dll,FileProtocolHandler")
            .arg(&url)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
    };
    #[cfg(target_os = "macos")]
    let spawned = std::process::Command::new("open").arg(&url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let spawned = std::process::Command::new("xdg-open").arg(&url).spawn();
    spawned.map(|_| ()).map_err(|e| CoreError::new(ErrorCode::Io, e.to_string()))
}
