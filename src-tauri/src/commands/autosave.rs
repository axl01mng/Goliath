//! Sauvegarde automatique : chaque fenêtre « réserve » les sessions qu'elle utilise, pour que
//! seules les sessions orphelines (après un plantage) soient proposées à la récupération.

use super::files::CmdResult;
use crate::state::AppState;
use goliath_core::autosave::SessionSummary;
use goliath_core::{CoreError, ErrorCode};
use percent_encoding::percent_decode_str;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Runtime, State, WebviewWindow};

fn header(request: &Request<'_>, name: &str) -> CmdResult<String> {
    request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(|v| percent_decode_str(v).decode_utf8_lossy().into_owned())
        .ok_or_else(|| CoreError::new(ErrorCode::Io, format!("En-tête manquant : {name}")))
}

fn claim(state: &AppState, session: &str, label: &str) {
    state.claims.lock().unwrap().insert(session.to_string(), label.to_string());
}

/// Corps : contenu du fichier. En-têtes : `x-goliath-session`, `x-goliath-name`.
#[tauri::command]
pub async fn autosave_write<R: Runtime>(
    window: WebviewWindow<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> CmdResult<()> {
    let session = header(&request, "x-goliath-session")?;
    let name = header(&request, "x-goliath-name")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(CoreError::new(ErrorCode::Io, "Données binaires attendues"));
    };
    claim(&state, &session, window.label());
    state.sessions.write(&session, &name, bytes)
}

#[tauri::command]
pub async fn autosave_read(state: State<'_, AppState>, session: String, name: String) -> CmdResult<Response> {
    Ok(Response::new(state.sessions.read(&session, &name)?))
}

/// Sessions récupérables : celles qu'aucune fenêtre ouverte n'utilise.
#[tauri::command]
pub fn autosave_list(state: State<'_, AppState>) -> Vec<SessionSummary> {
    let claims = state.claims.lock().unwrap();
    state
        .sessions
        .list()
        .into_iter()
        .filter(|s| !claims.contains_key(&s.id))
        .collect()
}

#[tauri::command]
pub fn autosave_claim<R: Runtime>(window: WebviewWindow<R>, state: State<'_, AppState>, session: String) {
    claim(&state, &session, window.label());
}

#[tauri::command]
pub fn autosave_release(state: State<'_, AppState>, session: String) {
    state.claims.lock().unwrap().remove(&session);
}

/// Garde la clé d'une session chiffrée jusqu'à ce que la fenêtre qui la reprend la demande.
#[tauri::command]
pub fn session_key_put(state: State<'_, AppState>, session: String, key: Vec<u8>) {
    state.session_keys.lock().unwrap().insert(session, key);
}

/// Remet la clé une seule fois.
#[tauri::command]
pub fn session_key_take(state: State<'_, AppState>, session: String) -> Option<Vec<u8>> {
    state.session_keys.lock().unwrap().remove(&session)
}

#[tauri::command]
pub fn autosave_delete(state: State<'_, AppState>, session: String) -> CmdResult<()> {
    state.claims.lock().unwrap().remove(&session);
    state.session_keys.lock().unwrap().remove(&session);
    state.sessions.delete(&session)
}

/// Appelée au démarrage de l'interface d'une fenêtre : après un rechargement de la page, les
/// sessions encore réservées par cette fenêtre n'ont plus d'onglet et redeviennent récupérables.
#[tauri::command]
pub fn autosave_release_window<R: Runtime>(window: WebviewWindow<R>, state: State<'_, AppState>) {
    release_window_claims(&state, window.label());
}

/// Libère les sessions d'une fenêtre fermée.
pub fn release_window_claims(state: &AppState, label: &str) {
    state.claims.lock().unwrap().retain(|_, owner| owner != label);
}
