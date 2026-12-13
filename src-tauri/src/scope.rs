//! Accès aux fichiers limité à ceux choisis par l'utilisateur.
//!
//! Chaque chemin choisi (boîte de dialogue, glisser-déposer, double-clic, fichiers récents) est
//! ajouté au périmètre du plugin `fs` de Tauri. Les commandes de lecture et d'écriture refusent
//! tout chemin qui n'y figure pas.

use goliath_core::{CoreError, ErrorCode};
use std::path::Path;
use tauri::{AppHandle, Runtime};
use tauri_plugin_fs::FsExt;

pub fn allow_file<R: Runtime>(app: &AppHandle<R>, path: &Path) {
    let scope = app.fs_scope();
    let _ = scope.allow_file(path);
    if let Ok(canonical) = std::fs::canonicalize(path) {
        let _ = scope.allow_file(canonical);
    }
}

pub fn allow_dir<R: Runtime>(app: &AppHandle<R>, path: &Path) {
    let scope = app.fs_scope();
    let _ = scope.allow_directory(path, false);
    if let Ok(canonical) = std::fs::canonicalize(path) {
        let _ = scope.allow_directory(canonical, false);
    }
}

pub fn ensure_allowed<R: Runtime>(app: &AppHandle<R>, path: &Path) -> Result<(), CoreError> {
    if app.fs_scope().is_allowed(path) {
        Ok(())
    } else {
        Err(CoreError::new(
            ErrorCode::NotAllowed,
            format!("Accès refusé : {} n'a pas été choisi par l'utilisateur", path.display()),
        ))
    }
}
