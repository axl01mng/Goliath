use goliath_core::autosave::SessionStore;
use goliath_core::recent::RecentList;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;

/// Dossiers de données de Goliath (dans le dossier de données de l'application).
#[derive(Debug, Clone)]
pub struct AppPaths {
    pub data_dir: PathBuf,
    pub autosave_dir: PathBuf,
    pub backups_dir: PathBuf,
    pub recent_file: PathBuf,
}

impl AppPaths {
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            autosave_dir: data_dir.join("autosave"),
            backups_dir: data_dir.join("backups"),
            recent_file: data_dir.join("recent.json"),
            data_dir,
        }
    }
}

pub struct AppState {
    pub paths: AppPaths,
    pub sessions: SessionStore,
    pub recent: Mutex<RecentList>,
    /// Fichiers reçus au lancement (double-clic, « Ouvrir avec », icône) en attente d'ouverture.
    pub pending_files: Mutex<Vec<PathBuf>>,
    /// Sessions de sauvegarde automatique utilisées par une fenêtre ouverte : id -> fenêtre.
    pub claims: Mutex<HashMap<String, String>>,
    /// Clés des sessions chiffrées (documents protégés) en cours de transfert vers une nouvelle
    /// fenêtre. Gardées en mémoire, jamais écrites sur le disque.
    pub session_keys: Mutex<HashMap<String, Vec<u8>>>,
    /// Vrai pendant une demande de fermeture de l'application.
    pub quitting: AtomicBool,
    pub language: Mutex<String>,
}

impl AppState {
    pub fn new(paths: AppPaths, language: String) -> Self {
        let recent = RecentList::load(&paths.recent_file);
        Self {
            sessions: SessionStore::new(paths.autosave_dir.clone()),
            recent: Mutex::new(recent),
            pending_files: Mutex::new(Vec::new()),
            claims: Mutex::new(HashMap::new()),
            session_keys: Mutex::new(HashMap::new()),
            quitting: AtomicBool::new(false),
            language: Mutex::new(language),
            paths,
        }
    }

    pub fn language(&self) -> String {
        self.language.lock().unwrap().clone()
    }
}
