/// Liste des commandes exposées à l'interface. Chacune reçoit une permission `allow-<nom>`
/// générée automatiquement, accordée explicitement dans `capabilities/default.json`.
const COMMANDS: &[&str] = &[
    // Fichiers
    "open_pdf_dialog",
    "save_pdf_dialog",
    "pick_folder_dialog",
    "pick_image_dialog",
    "pick_images_dialog",
    "list_pdfs",
    "create_folder",
    "read_pdf",
    "read_image",
    "file_info",
    "save_pdf",
    "write_pdf_in_folder",
    "backup_file",
    "take_launch_files",
    "export_file",
    "import_text_file",
    // Sauvegarde automatique
    "autosave_write",
    "autosave_read",
    "autosave_list",
    "autosave_claim",
    "autosave_release",
    "autosave_delete",
    "autosave_release_window",
    "session_key_put",
    "session_key_take",
    // Fichiers récents
    "recent_list",
    "recent_clear",
    "recent_remove",
    // Application et fenêtres
    "new_window",
    "open_session_window",
    "print_window",
    "set_presenting",
    "request_quit",
    "cancel_quit",
    "set_language",
    "restart_app",
    "updater_configured",
    "open_default_apps_settings",
    "app_paths",
    "open_url",
    "menu_catalog",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("échec de tauri-build");
}
