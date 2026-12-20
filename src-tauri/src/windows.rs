//! Fenêtres, routage des événements du menu et fermeture de l'application.

use crate::scope::allow_file;
use crate::state::AppState;
use goliath_core::pdf::has_pdf_extension;
use goliath_core::time::now_millis;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use tauri::window::Color;
use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_store::StoreExt;

pub const MAIN_LABEL: &str = "main";

/// Fond de l'application (`--app-bg` des styles) selon le thème choisi. WebView2 met plusieurs
/// secondes à démarrer sur certains ordinateurs : la fenêtre garde ce fond en attendant, au lieu
/// d'un rectangle blanc. None : thème du système inconnu, fond par défaut.
fn app_background<R: Runtime>(app: &AppHandle<R>) -> Option<Color> {
    const LIGHT: Color = Color(0xf3, 0xf4, 0xf6, 0xff);
    const DARK: Color = Color(0x11, 0x13, 0x18, 0xff);
    let theme = app.store("settings.json").ok().and_then(|store| store.get("theme")).and_then(|v| v.as_str().map(str::to_string));
    match theme.as_deref() {
        Some("dark") => Some(DARK),
        Some("light") => Some(LIGHT),
        _ => system_dark().map(|dark| if dark { DARK } else { LIGHT }),
    }
}

/// Mode sombre des applications, réglé dans les paramètres de Windows.
#[cfg(windows)]
fn system_dark() -> Option<bool> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize").ok()?;
    key.get_value::<u32, _>("AppsUseLightTheme").ok().map(|light| light == 0)
}

#[cfg(not(windows))]
fn system_dark() -> Option<bool> {
    None
}

/// Version de développement seulement : `GOLIATH_DEBUG_PORT` ouvre le débogage distant de WebView2 sur
/// ce port, pour le test de bout en bout (scripts/e2e-smoke.mjs). La variable
/// WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS n'est pas toujours prise en compte (machines de GitHub
/// Actions). Les arguments par défaut de wry sont repris : ils sont remplacés, pas complétés, et
/// toutes les fenêtres doivent avoir les mêmes.
fn with_debug_port<'a, R: Runtime, M: Manager<R>>(builder: WebviewWindowBuilder<'a, R, M>) -> WebviewWindowBuilder<'a, R, M> {
    #[cfg(all(windows, debug_assertions))]
    if let Some(port) = std::env::var("GOLIATH_DEBUG_PORT").ok().and_then(|p| p.parse::<u16>().ok()) {
        return builder.additional_browser_args(&format!(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required --remote-debugging-port={port}"
        ));
    }
    builder
}

/// Fenêtre active (sinon la fenêtre principale, sinon n'importe laquelle).
pub fn focused_window<R: Runtime>(app: &AppHandle<R>) -> Option<WebviewWindow<R>> {
    let windows = app.webview_windows();
    windows
        .values()
        .find(|w| w.is_focused().unwrap_or(false))
        .cloned()
        .or_else(|| windows.get(MAIN_LABEL).cloned())
        .or_else(|| windows.values().next().cloned())
}

pub fn create_main_window<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    if let Some(existing) = app.get_webview_window(MAIN_LABEL) {
        return Ok(existing);
    }
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == MAIN_LABEL)
        .cloned()
        .unwrap_or_default();
    let mut builder = with_debug_port(WebviewWindowBuilder::from_config(app, &config)?);
    if let Some(color) = app_background(app) {
        builder = builder.background_color(color);
    }
    builder.build()
}

/// Ouvre une nouvelle fenêtre de documents. `session` : session de sauvegarde automatique à
/// reprendre (onglet détaché).
pub fn create_doc_window<R: Runtime>(app: &AppHandle<R>, session: Option<String>) -> tauri::Result<WebviewWindow<R>> {
    let label = format!("doc-{}", now_millis());
    let boot = serde_json::json!({ "session": session });
    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title("Goliath")
        .inner_size(1180.0, 820.0)
        .min_inner_size(760.0, 520.0)
        .zoom_hotkeys_enabled(false)
        .initialization_script(format!("window.__GOLIATH_BOOT__ = {boot};"));
    builder = with_debug_port(builder);
    if let Some(color) = app_background(app) {
        builder = builder.background_color(color);
    }
    if let Some(current) = focused_window(app) {
        if let Ok(pos) = current.outer_position() {
            let scale = current.scale_factor().unwrap_or(1.0);
            let logical = pos.to_logical::<f64>(scale);
            builder = builder.position(logical.x + 32.0, logical.y + 32.0);
        }
    } else {
        builder = builder.center();
    }
    builder.build()
}

/// Extrait les PDF d'une liste d'arguments (double-clic, « Ouvrir avec », autre instance).
pub fn pdf_paths_from_args(args: impl IntoIterator<Item = String>, cwd: Option<&str>) -> Vec<PathBuf> {
    args.into_iter()
        .filter(|a| !a.starts_with('-'))
        .map(|a| {
            let p = PathBuf::from(&a);
            match (p.is_relative(), cwd) {
                (true, Some(cwd)) => PathBuf::from(cwd).join(p),
                _ => p,
            }
        })
        .filter(|p| has_pdf_extension(p) && p.is_file())
        .collect()
}

/// Reçoit des fichiers à ouvrir : les autorise, les met en attente et prévient la fenêtre active.
pub fn queue_files<R: Runtime>(app: &AppHandle<R>, files: Vec<PathBuf>) {
    if files.is_empty() {
        return;
    }
    let state = app.state::<AppState>();
    for f in &files {
        allow_file(app, f);
    }
    state.pending_files.lock().unwrap().extend(files);
    let target = match focused_window(app) {
        Some(w) => Some(w),
        None => create_main_window(app).ok(),
    };
    if let Some(window) = target {
        let _ = window.unminimize();
        let _ = window.set_focus();
        let _ = app.emit_to(window.label(), "launch-files", ());
    }
}

/// Demande la fermeture de toutes les fenêtres ; chacune confirme s'il reste des modifications.
pub fn start_quit<R: Runtime>(app: &AppHandle<R>) {
    let state = app.state::<AppState>();
    state.quitting.store(true, Ordering::SeqCst);
    let windows = app.webview_windows();
    if windows.is_empty() {
        app.exit(0);
        return;
    }
    for label in windows.keys() {
        let _ = app.emit_to(label.as_str(), "quit-requested", ());
    }
}

/// Transmet une commande du menu à la fenêtre active.
pub fn handle_menu_event<R: Runtime>(app: &AppHandle<R>, id: &str) {
    match id {
        "quit" => start_quit(app),
        "new_window" => {
            if let Err(err) = create_doc_window(app, None) {
                log::error!("Nouvelle fenêtre impossible : {err}");
            }
        }
        "recent_clear" => {
            let state = app.state::<AppState>();
            state.recent.lock().unwrap().clear();
            let _ = state.recent.lock().unwrap().save(&state.paths.recent_file);
            crate::menu::refresh_menu(app);
            let _ = app.emit("recent-changed", ());
        }
        _ if id.starts_with("recent:") => {
            let index: usize = id["recent:".len()..].parse().unwrap_or(usize::MAX);
            let path = app.state::<AppState>().recent.lock().unwrap().entries.get(index).map(|e| e.path.clone());
            if let (Some(path), Some(window)) = (path, focused_window(app)) {
                let _ = app.emit_to(window.label(), "open-paths", vec![path]);
            }
        }
        _ => {
            if let Some(window) = focused_window(app) {
                let _ = app.emit_to(window.label(), "menu", id.to_string());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_existing_pdfs_from_args() {
        let dir = std::env::temp_dir().join(format!("goliath-args-{}", now_millis()));
        std::fs::create_dir_all(&dir).unwrap();
        let pdf = dir.join("a.pdf");
        std::fs::write(&pdf, b"%PDF-1.7").unwrap();
        let txt = dir.join("b.txt");
        std::fs::write(&txt, b"x").unwrap();
        let args = vec![
            "--flag".to_string(),
            pdf.to_string_lossy().into_owned(),
            txt.to_string_lossy().into_owned(),
            dir.join("missing.pdf").to_string_lossy().into_owned(),
        ];
        assert_eq!(pdf_paths_from_args(args, None), vec![pdf.clone()]);
        let relative = pdf_paths_from_args(vec!["a.pdf".into()], Some(&dir.to_string_lossy()));
        assert_eq!(relative, vec![dir.join("a.pdf")]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
