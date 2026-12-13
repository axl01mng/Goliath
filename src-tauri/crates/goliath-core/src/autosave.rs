//! Sauvegarde automatique du travail en cours.
//!
//! Chaque document modifié possède une « session » : un dossier `<racine>/<id>/` qui contient
//! `meta.json` (le calque de modifications, en JSON) et les fichiers binaires nécessaires
//! (PDF source, images insérées). Après un plantage, les sessions restantes sont proposées à la
//! récupération.

use crate::error::{CoreError, CoreResult, ErrorCode};
use crate::io::atomic_write;
use crate::names::is_safe_identifier;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

pub const META_FILE: &str = "meta.json";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub id: String,
    pub modified_ms: u64,
    /// Contenu de `meta.json`, renvoyé tel quel à l'interface.
    pub meta: serde_json::Value,
}

#[derive(Debug, Clone)]
pub struct SessionStore {
    root: PathBuf,
}

fn check_id(id: &str) -> CoreResult<()> {
    if is_safe_identifier(id) {
        Ok(())
    } else {
        Err(CoreError::new(ErrorCode::InvalidName, format!("Identifiant invalide : {id}")))
    }
}

impl SessionStore {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn session_dir(&self, id: &str) -> CoreResult<PathBuf> {
        check_id(id)?;
        Ok(self.root.join(id))
    }

    /// Écrit (atomiquement) un fichier de la session.
    pub fn write(&self, id: &str, name: &str, bytes: &[u8]) -> CoreResult<()> {
        check_id(name)?;
        let dir = self.session_dir(id)?;
        fs::create_dir_all(&dir).map_err(|e| CoreError::from_io(e, "Dossier de sauvegarde automatique"))?;
        atomic_write(&dir.join(name), bytes)
    }

    pub fn read(&self, id: &str, name: &str) -> CoreResult<Vec<u8>> {
        check_id(name)?;
        let path = self.session_dir(id)?.join(name);
        fs::read(&path).map_err(|e| CoreError::from_io(e, "Lecture de la sauvegarde automatique"))
    }

    pub fn exists(&self, id: &str, name: &str) -> bool {
        check_id(name).is_ok()
            && self.session_dir(id).map(|d| d.join(name).is_file()).unwrap_or(false)
    }

    /// Supprime une session (sans erreur si elle n'existe pas).
    pub fn delete(&self, id: &str) -> CoreResult<()> {
        let dir = self.session_dir(id)?;
        match fs::remove_dir_all(&dir) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(CoreError::from_io(e, "Suppression de la sauvegarde automatique")),
        }
    }

    /// Liste les sessions valides (avec un `meta.json` lisible), les plus récentes d'abord.
    /// Les dossiers sans métadonnées (écriture interrompue) sont ignorés.
    pub fn list(&self) -> Vec<SessionSummary> {
        let Ok(entries) = fs::read_dir(&self.root) else { return Vec::new() };
        let mut sessions: Vec<SessionSummary> = entries
            .flatten()
            .filter_map(|entry| {
                let id = entry.file_name().to_string_lossy().into_owned();
                if !is_safe_identifier(&id) || !entry.path().is_dir() {
                    return None;
                }
                let meta_path = entry.path().join(META_FILE);
                let raw = fs::read(&meta_path).ok()?;
                let meta: serde_json::Value = serde_json::from_slice(&raw).ok()?;
                let modified_ms = fs::metadata(&meta_path)
                    .and_then(|m| m.modified())
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                Some(SessionSummary { id, modified_ms, meta })
            })
            .collect();
        sessions.sort_by_key(|s| std::cmp::Reverse(s.modified_ms));
        sessions
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    #[test]
    fn write_read_list_delete() {
        let dir = TempDir::new();
        let store = SessionStore::new(dir.path().join("autosave"));
        assert!(store.list().is_empty());

        store.write("s1", "source-base.pdf", b"%PDF-1.7").unwrap();
        // Sans meta.json, la session n'est pas listée.
        assert!(store.list().is_empty());

        store.write("s1", META_FILE, br#"{"title":"a.pdf"}"#).unwrap();
        store.write("s2", META_FILE, br#"{"title":"b.pdf"}"#).unwrap();
        let list = store.list();
        assert_eq!(list.len(), 2);
        let s1 = list.iter().find(|s| s.id == "s1").unwrap();
        assert_eq!(s1.meta["title"], "a.pdf");

        assert_eq!(store.read("s1", "source-base.pdf").unwrap(), b"%PDF-1.7");
        assert!(store.exists("s1", "source-base.pdf"));
        store.delete("s1").unwrap();
        store.delete("s1").unwrap(); // idempotent
        assert!(!store.exists("s1", "source-base.pdf"));
        assert_eq!(store.list().len(), 1);
    }

    #[test]
    fn ignores_corrupt_meta() {
        let dir = TempDir::new();
        let store = SessionStore::new(dir.path());
        store.write("bad", META_FILE, b"{not json").unwrap();
        assert!(store.list().is_empty());
    }

    #[test]
    fn rejects_path_traversal() {
        let dir = TempDir::new();
        let store = SessionStore::new(dir.path().join("autosave"));
        assert_eq!(store.write("../evil", META_FILE, b"{}").unwrap_err().code, ErrorCode::InvalidName);
        assert_eq!(store.write("ok", "../../x", b"{}").unwrap_err().code, ErrorCode::InvalidName);
        assert_eq!(store.read("ok", "a/b").unwrap_err().code, ErrorCode::InvalidName);
        assert!(store.delete("..").is_err());
        assert!(!dir.path().join("evil").exists());
    }

    #[test]
    fn overwrites_existing_entry() {
        let dir = TempDir::new();
        let store = SessionStore::new(dir.path());
        store.write("s", META_FILE, br#"{"v":1}"#).unwrap();
        store.write("s", META_FILE, br#"{"v":2}"#).unwrap();
        assert_eq!(store.list()[0].meta["v"], 2);
    }
}
