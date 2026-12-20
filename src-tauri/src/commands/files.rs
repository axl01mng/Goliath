//! Commandes fichiers : boîtes de dialogue natives, lecture et écriture des PDF.

use crate::menu::refresh_menu;
use crate::scope::{allow_dir, allow_file, ensure_allowed};
use crate::state::AppState;
use goliath_core::io::{self as core_io, FileInfo, FolderPdf};
use goliath_core::names::{sanitize_file_name, unique_path};
use goliath_core::pdf::{has_pdf_extension, looks_like_pdf, IMAGE_EXTENSIONS};
use goliath_core::{CoreError, ErrorCode};
use percent_encoding::percent_decode_str;
use std::path::{Path, PathBuf};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, Runtime, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder};

pub type CmdResult<T> = Result<T, CoreError>;

fn header(request: &Request<'_>, name: &str) -> CmdResult<String> {
    let raw = request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| CoreError::new(ErrorCode::Io, format!("En-tête manquant : {name}")))?;
    Ok(percent_decode_str(raw).decode_utf8_lossy().into_owned())
}

fn raw_body<'a>(request: &'a Request<'_>) -> CmdResult<&'a [u8]> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        _ => Err(CoreError::new(ErrorCode::Io, "Données binaires attendues")),
    }
}

fn pdf_filter_name(lang: &str) -> &'static str {
    if lang.starts_with("en") { "PDF documents" } else { "Documents PDF" }
}

fn to_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// Ajoute un fichier ouvert à la liste des récents et met le menu à jour.
pub fn remember_recent<R: Runtime>(app: &AppHandle<R>, path: &Path) {
    let state = app.state::<AppState>();
    {
        let mut recent = state.recent.lock().unwrap();
        recent.push(path);
        if let Err(err) = recent.save(&state.paths.recent_file) {
            log::warn!("Fichiers récents non enregistrés : {err}");
        }
    }
    refresh_menu(app);
    let _ = tauri::Emitter::emit(app, "recent-changed", ());
}

#[tauri::command]
pub async fn open_pdf_dialog<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    state: State<'_, AppState>,
    multiple: bool,
    title: Option<String>,
) -> CmdResult<Vec<String>> {
    let mut dialog = app
        .dialog()
        .file()
        .add_filter(pdf_filter_name(&state.language()), &["pdf", "PDF"])
        .set_parent(&window);
    if let Some(title) = title {
        dialog = dialog.set_title(title);
    }
    let picked = if multiple {
        dialog.blocking_pick_files().unwrap_or_default()
    } else {
        dialog.blocking_pick_file().into_iter().collect()
    };
    let mut paths = Vec::new();
    for file in picked {
        if let Ok(path) = file.into_path() {
            allow_file(&app, &path);
            paths.push(to_string(&path));
        }
    }
    Ok(paths)
}

#[tauri::command]
pub async fn save_pdf_dialog<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    state: State<'_, AppState>,
    default_name: String,
    default_dir: Option<String>,
    title: Option<String>,
) -> CmdResult<Option<String>> {
    let mut dialog = app
        .dialog()
        .file()
        .add_filter(pdf_filter_name(&state.language()), &["pdf"])
        .set_file_name(sanitize_file_name(&default_name))
        .set_can_create_directories(true)
        .set_parent(&window);
    if let Some(dir) = default_dir.filter(|d| Path::new(d).is_dir()) {
        dialog = dialog.set_directory(dir);
    }
    if let Some(title) = title {
        dialog = dialog.set_title(title);
    }
    let Some(file) = dialog.blocking_save_file() else { return Ok(None) };
    let mut path = file
        .into_path()
        .map_err(|e| CoreError::new(ErrorCode::Io, e.to_string()))?;
    if !has_pdf_extension(&path) {
        let mut name = path.file_name().map(|n| n.to_os_string()).unwrap_or_default();
        name.push(".pdf");
        path.set_file_name(name);
    }
    allow_file(&app, &path);
    Ok(Some(to_string(&path)))
}

#[tauri::command]
pub async fn pick_folder_dialog<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    title: Option<String>,
    default_dir: Option<String>,
) -> CmdResult<Option<String>> {
    let mut dialog = app.dialog().file().set_can_create_directories(true).set_parent(&window);
    if let Some(title) = title {
        dialog = dialog.set_title(title);
    }
    if let Some(dir) = default_dir.filter(|d| Path::new(d).is_dir()) {
        dialog = dialog.set_directory(dir);
    }
    let Some(folder) = dialog.blocking_pick_folder() else { return Ok(None) };
    let path = folder.into_path().map_err(|e| CoreError::new(ErrorCode::Io, e.to_string()))?;
    allow_dir(&app, &path);
    Ok(Some(to_string(&path)))
}

/// Liste les PDF d'un dossier choisi par l'utilisateur (copies d'une classe), et y donne accès.
#[tauri::command]
pub async fn list_pdfs<R: Runtime>(app: AppHandle<R>, dir: String) -> CmdResult<Vec<FolderPdf>> {
    let dir = PathBuf::from(dir);
    // Le dossier lui-même n'est pas dans le périmètre, seulement ce qu'il contient.
    ensure_allowed(&app, &dir.join("x.pdf"))?;
    let files = core_io::list_pdfs(&dir)?;
    for file in &files {
        allow_file(&app, &file.path);
    }
    Ok(files)
}

/// Crée un dossier dans un dossier choisi par l'utilisateur (copies d'un paquet), et y donne accès.
#[tauri::command]
pub async fn create_folder<R: Runtime>(app: AppHandle<R>, parent: String, name: String) -> CmdResult<String> {
    let parent = PathBuf::from(parent);
    ensure_allowed(&app, &parent.join("x.pdf"))?;
    let path = core_io::create_folder(&parent, &name)?;
    allow_dir(&app, &path);
    Ok(to_string(&path))
}

#[tauri::command]
pub async fn pick_image_dialog<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    title: Option<String>,
) -> CmdResult<Option<String>> {
    let Some(file) = image_dialog(&app, &window, title).blocking_pick_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| CoreError::new(ErrorCode::Io, e.to_string()))?;
    allow_file(&app, &path);
    Ok(Some(to_string(&path)))
}

/// Choix de plusieurs photos à assembler en PDF.
#[tauri::command]
pub async fn pick_images_dialog<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    title: Option<String>,
) -> CmdResult<Vec<String>> {
    let files = image_dialog(&app, &window, title).blocking_pick_files().unwrap_or_default();
    let mut paths = Vec::with_capacity(files.len());
    for file in files {
        let path = file.into_path().map_err(|e| CoreError::new(ErrorCode::Io, e.to_string()))?;
        allow_file(&app, &path);
        paths.push(to_string(&path));
    }
    Ok(paths)
}

fn image_dialog<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>, title: Option<String>) -> FileDialogBuilder<R> {
    // Certains systèmes distinguent la casse des extensions.
    let upper: Vec<String> = IMAGE_EXTENSIONS.iter().map(|e| e.to_uppercase()).collect();
    let extensions: Vec<&str> = IMAGE_EXTENSIONS.iter().copied().chain(upper.iter().map(String::as_str)).collect();
    let dialog = app.dialog().file().add_filter("Images", &extensions).set_parent(window);
    match title {
        Some(title) => dialog.set_title(title),
        None => dialog,
    }
}

/// Lit un PDF choisi par l'utilisateur. Le contenu est renvoyé en binaire (sans JSON).
#[tauri::command]
pub async fn read_pdf<R: Runtime>(app: AppHandle<R>, path: String, remember: Option<bool>) -> CmdResult<Response> {
    let path = PathBuf::from(path);
    ensure_allowed(&app, &path)?;
    let bytes = tauri::async_runtime::spawn_blocking({
        let path = path.clone();
        move || core_io::read_pdf(&path)
    })
    .await
    .map_err(|e| CoreError::new(ErrorCode::Io, e.to_string()))??;
    if remember.unwrap_or(true) {
        remember_recent(&app, &path);
    }
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn read_image<R: Runtime>(app: AppHandle<R>, path: String) -> CmdResult<Response> {
    let path = PathBuf::from(path);
    ensure_allowed(&app, &path)?;
    let bytes = core_io::read_bytes(&path)?;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn file_info<R: Runtime>(app: AppHandle<R>, path: String) -> CmdResult<FileInfo> {
    let path = PathBuf::from(path);
    ensure_allowed(&app, &path)?;
    core_io::file_info(&path)
}

/// Enregistre un PDF. Corps : octets du PDF. En-tête `x-goliath-path` : chemin (encodé URL).
/// En-tête facultatif `x-goliath-remember: false` : ne pas l'ajouter aux fichiers récents.
#[tauri::command]
pub async fn save_pdf<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> CmdResult<FileInfo> {
    let path = PathBuf::from(header(&request, "x-goliath-path")?);
    let bytes = raw_body(&request)?;
    ensure_allowed(&app, &path)?;
    if !looks_like_pdf(bytes) {
        return Err(CoreError::new(ErrorCode::NotPdf, "Le contenu à enregistrer n'est pas un PDF"));
    }
    core_io::atomic_write(&path, bytes)?;
    allow_file(&app, &path);
    if header(&request, "x-goliath-remember").map_or(true, |v| v != "false") {
        remember_recent(&app, &path);
    }
    core_io::file_info(&path)
}

/// Écrit un PDF dans un dossier choisi par l'utilisateur (découpage). Renvoie le chemin créé.
#[tauri::command]
pub async fn write_pdf_in_folder<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> CmdResult<String> {
    let dir = PathBuf::from(header(&request, "x-goliath-dir")?);
    let name = sanitize_file_name(&header(&request, "x-goliath-name")?);
    let bytes = raw_body(&request)?;
    if !dir.is_dir() {
        return Err(CoreError::new(ErrorCode::NotFound, "Dossier introuvable"));
    }
    let target = unique_path(&dir, &name);
    ensure_allowed(&app, &target)?;
    if !looks_like_pdf(bytes) {
        return Err(CoreError::new(ErrorCode::NotPdf, "Le contenu à enregistrer n'est pas un PDF"));
    }
    core_io::atomic_write(&target, bytes)?;
    allow_file(&app, &target);
    Ok(to_string(&target))
}

/// Crée une copie de secours du fichier d'origine avant sa première modification.
#[tauri::command]
pub async fn backup_file<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    path: String,
    utc_offset_minutes: Option<i32>,
) -> CmdResult<String> {
    let path = PathBuf::from(path);
    ensure_allowed(&app, &path)?;
    let backup = core_io::create_backup(&path, &state.paths.backups_dir, utc_offset_minutes.unwrap_or(0))?;
    Ok(to_string(&backup))
}

/// Renvoie (et vide) la liste des fichiers reçus au lancement ou par une autre instance.
#[tauri::command]
pub fn take_launch_files(state: State<'_, AppState>) -> Vec<String> {
    let mut pending = state.pending_files.lock().unwrap();
    pending.drain(..).map(|p| to_string(&p)).collect()
}

/// Enregistre des données produites par Goliath (texte extrait, pièce jointe, image) dans un
/// fichier que l'utilisateur choisit dans la boîte de dialogue « Enregistrer ». Corps : octets.
/// En-tête `x-goliath-name` : nom proposé (son extension détermine le filtre).
/// Renvoie le chemin écrit, ou `None` si l'utilisateur annule.
#[tauri::command]
pub async fn export_file<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    request: Request<'_>,
) -> CmdResult<Option<String>> {
    let name = sanitize_file_name(&header(&request, "x-goliath-name")?);
    let bytes = raw_body(&request)?;
    let extension = Path::new(&name)
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .filter(|e| !e.is_empty() && e.len() <= 10 && e.chars().all(|c| c.is_ascii_alphanumeric()));
    let mut dialog = app
        .dialog()
        .file()
        .set_file_name(&name)
        .set_can_create_directories(true)
        .set_parent(&window);
    // Simple proposition : c'est toujours l'utilisateur qui choisit où écrire.
    if let Some(dir) = header(&request, "x-goliath-dir").ok().filter(|d| Path::new(d).is_dir()) {
        dialog = dialog.set_directory(dir);
    }
    if let Some(ext) = &extension {
        dialog = dialog.add_filter(format!(".{ext}"), &[ext.as_str()]);
    }
    let Some(file) = dialog.blocking_save_file() else { return Ok(None) };
    let mut path = file.into_path().map_err(|e| CoreError::new(ErrorCode::Io, e.to_string()))?;
    if let Some(ext) = &extension {
        let has_ext = path
            .extension()
            .map(|e| e.to_string_lossy().eq_ignore_ascii_case(ext))
            .unwrap_or(false);
        if !has_ext {
            let mut file_name = path.file_name().map(|n| n.to_os_string()).unwrap_or_default();
            file_name.push(format!(".{ext}"));
            path.set_file_name(file_name);
        }
    }
    core_io::atomic_write(&path, bytes)?;
    Ok(Some(to_string(&path)))
}

/// Fichier texte choisi pour un import (cartes, barème) : son nom et son contenu.
#[derive(serde::Serialize)]
pub struct ImportedText {
    name: String,
    text: String,
}

/// Choix et lecture d'un fichier texte à importer. Le fichier n'est lu qu'ici, une fois, et
/// n'entre pas dans les chemins autorisés : il n'en reste rien de lisible par la page ensuite.
#[tauri::command]
pub async fn import_text_file<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    title: Option<String>,
    filter_name: String,
    extensions: Vec<String>,
) -> CmdResult<Option<ImportedText>> {
    let extensions: Vec<String> = extensions
        .into_iter()
        .filter(|e| !e.is_empty() && e.len() <= 16 && e.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
        .take(8)
        .flat_map(|e| [e.to_ascii_lowercase(), e.to_ascii_uppercase()])
        .collect();
    let refs: Vec<&str> = extensions.iter().map(String::as_str).collect();
    let mut dialog = app.dialog().file().set_parent(&window);
    if !refs.is_empty() {
        dialog = dialog.add_filter(filter_name, &refs);
    }
    if let Some(title) = title {
        dialog = dialog.set_title(title);
    }
    let Some(file) = dialog.blocking_pick_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| CoreError::new(ErrorCode::Io, e.to_string()))?;
    let text = tauri::async_runtime::spawn_blocking({
        let path = path.clone();
        move || goliath_core::text::read_text(&path)
    })
    .await
    .map_err(|e| CoreError::new(ErrorCode::Io, e.to_string()))??;
    let name = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(Some(ImportedText { name, text }))
}
