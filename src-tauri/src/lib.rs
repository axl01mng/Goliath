//! Goliath — vos PDF, sans limites.
//!
//! Backend Tauri : fenêtres, menu natif, accès aux fichiers (limité aux fichiers choisis par
//! l'utilisateur), sauvegarde automatique, fichiers récents, impression et mise à jour.

mod commands;
mod menu;
mod scope;
mod state;
mod windows;

use commands::{app as app_cmd, autosave, files, recent};
use goliath_core::pdf::{has_image_extension, has_pdf_extension};
use state::{AppPaths, AppState};
use std::sync::atomic::Ordering;
use tauri::{DragDropEvent, Emitter, Manager, RunEvent, Runtime, WindowEvent};
use tauri_plugin_store::StoreExt;

/// Langue enregistrée dans les préférences (`settings.json`), français par défaut.
fn initial_language<R: Runtime>(app: &tauri::App<R>) -> String {
    app.store("settings.json")
        .ok()
        .and_then(|store| store.get("language"))
        .and_then(|value| value.as_str().map(str::to_string))
        .filter(|lang| lang == "fr" || lang == "en")
        .unwrap_or_else(|| "fr".to_string())
}

pub fn run() {
    let mut builder = tauri::Builder::default();

    // Une seule instance : un double-clic sur un PDF alors que Goliath est ouvert l'ajoute en
    // onglet dans la fenêtre active au lieu de lancer un second processus.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let files = windows::pdf_paths_from_args(argv.into_iter().skip(1), Some(&cwd));
            if files.is_empty() {
                match windows::focused_window(app) {
                    Some(window) => {
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                    }
                    None => {
                        let _ = windows::create_main_window(app);
                    }
                }
            } else {
                windows::queue_files(app, files);
            }
        }));
    }

    builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_filter(|label| label == windows::MAIN_LABEL)
                .build(),
        );

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    let app = builder
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let paths = AppPaths::new(data_dir);
            let backups_dir = paths.backups_dir.clone();
            let state = AppState::new(paths, initial_language(app));

            // Les fichiers récents ont été choisis par l'utilisateur : ils restent accessibles.
            for path in state.recent.lock().unwrap().paths() {
                if path.is_file() {
                    scope::allow_file(app.handle(), &path);
                }
            }
            app.manage(state);

            // Les copies de secours sont conservées 30 jours.
            std::thread::spawn(move || goliath_core::io::prune_old_files(&backups_dir, 30));

            // Fichiers passés au lancement (double-clic, « Ouvrir avec », glisser sur l'icône).
            let launch = windows::pdf_paths_from_args(std::env::args().skip(1), None);
            if !launch.is_empty() {
                for path in &launch {
                    scope::allow_file(app.handle(), path);
                }
                app.state::<AppState>().pending_files.lock().unwrap().extend(launch);
            }

            menu::refresh_menu(app.handle());
            app.on_menu_event(|app, event| windows::handle_menu_event(app, event.id().as_ref()));
            // Fenêtre principale créée ici (et non d'office) pour lui donner le fond du thème.
            windows::create_main_window(app.handle())?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
                let app = window.app_handle();
                let accept = |wanted: fn(&std::path::Path) -> bool| -> Vec<String> {
                    paths
                        .iter()
                        .filter(|p| wanted(p) && p.is_file())
                        .map(|p| {
                            scope::allow_file(app, p);
                            p.to_string_lossy().into_owned()
                        })
                        .collect()
                };
                for (event, files) in [("files-dropped", accept(has_pdf_extension)), ("images-dropped", accept(has_image_extension))] {
                    if !files.is_empty() {
                        let _ = app.emit_to(window.label(), event, files);
                    }
                }
            }
            WindowEvent::Destroyed => {
                let app = window.app_handle();
                let state = app.state::<AppState>();
                autosave::release_window_claims(&state, window.label());
                let remaining = app
                    .webview_windows()
                    .keys()
                    .filter(|label| label.as_str() != window.label())
                    .count();
                if remaining == 0 && state.quitting.load(Ordering::SeqCst) {
                    app.exit(0);
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            files::open_pdf_dialog,
            files::save_pdf_dialog,
            files::pick_folder_dialog,
            files::pick_image_dialog,
            files::pick_images_dialog,
            files::list_pdfs,
            files::create_folder,
            files::read_pdf,
            files::read_image,
            files::file_info,
            files::save_pdf,
            files::write_pdf_in_folder,
            files::backup_file,
            files::take_launch_files,
            files::export_file,
            files::import_text_file,
            autosave::autosave_write,
            autosave::autosave_read,
            autosave::autosave_list,
            autosave::autosave_claim,
            autosave::autosave_release,
            autosave::autosave_delete,
            autosave::autosave_release_window,
            autosave::session_key_put,
            autosave::session_key_take,
            recent::recent_list,
            recent::recent_clear,
            recent::recent_remove,
            app_cmd::new_window,
            app_cmd::open_session_window,
            app_cmd::print_window,
            app_cmd::set_presenting,
            app_cmd::request_quit,
            app_cmd::cancel_quit,
            app_cmd::set_language,
            app_cmd::restart_app,
            app_cmd::updater_configured,
            app_cmd::open_default_apps_settings,
            app_cmd::app_paths,
            app_cmd::open_url,
            app_cmd::menu_catalog,
        ])
        .build(tauri::generate_context!())
        .expect("impossible de démarrer Goliath");

    app.run(|app, event| match event {
        RunEvent::ExitRequested { code, api, .. } => {
            // Fermeture demandée par programme (après confirmation) : on laisse faire.
            if code.is_some() {
                return;
            }
            let state = app.state::<AppState>();
            if !app.webview_windows().is_empty() {
                // Cmd+Q ou « Quitter » du Dock : chaque fenêtre confirme d'abord.
                api.prevent_exit();
                windows::start_quit(app);
            } else if cfg!(target_os = "macos") && !state.quitting.load(Ordering::SeqCst) {
                // Sur macOS, l'application reste active dans le Dock sans fenêtre.
                api.prevent_exit();
            }
        }
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => {
            let files = urls
                .into_iter()
                .filter_map(|url| url.to_file_path().ok())
                .filter(|p| has_pdf_extension(p))
                .collect();
            windows::queue_files(app, files);
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { has_visible_windows, .. } => {
            if !has_visible_windows && app.webview_windows().is_empty() {
                let _ = windows::create_main_window(app);
            }
        }
        _ => {}
    });
}
