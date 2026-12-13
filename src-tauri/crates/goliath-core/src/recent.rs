//! Liste des fichiers récemment ouverts, enregistrée en JSON dans le dossier de données.

use crate::io::{atomic_write, file_name_of};
use crate::time::now_millis;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const MAX_RECENT: usize = 15;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecentEntry {
    pub path: String,
    pub name: String,
    pub opened_ms: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct RecentList {
    pub entries: Vec<RecentEntry>,
}

/// Compare deux chemins comme le système de fichiers : sans casse sur Windows et macOS.
fn same_path(a: &str, b: &str) -> bool {
    if cfg!(any(windows, target_os = "macos")) {
        a.to_lowercase() == b.to_lowercase()
    } else {
        a == b
    }
}

impl RecentList {
    /// Charge la liste ; un fichier absent ou illisible donne une liste vide.
    pub fn load(file: &Path) -> Self {
        std::fs::read(file)
            .ok()
            .and_then(|raw| serde_json::from_slice::<RecentList>(&raw).ok())
            .map(|mut list| {
                list.entries.truncate(MAX_RECENT);
                list
            })
            .unwrap_or_default()
    }

    pub fn save(&self, file: &Path) -> crate::error::CoreResult<()> {
        if let Some(parent) = file.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let json = serde_json::to_vec_pretty(self).expect("serialisation de la liste récente");
        atomic_write(file, &json)
    }

    /// Place `path` en tête de liste (sans doublon) et limite la taille.
    pub fn push(&mut self, path: &Path) {
        let path_str = path.to_string_lossy().into_owned();
        self.entries.retain(|e| !same_path(&e.path, &path_str));
        self.entries.insert(
            0,
            RecentEntry { name: file_name_of(path), path: path_str, opened_ms: now_millis() },
        );
        self.entries.truncate(MAX_RECENT);
    }

    pub fn remove(&mut self, path: &str) {
        self.entries.retain(|e| !same_path(&e.path, path));
    }

    pub fn clear(&mut self) {
        self.entries.clear();
    }

    pub fn contains(&self, path: &str) -> bool {
        self.entries.iter().any(|e| same_path(&e.path, path))
    }

    pub fn paths(&self) -> Vec<PathBuf> {
        self.entries.iter().map(|e| PathBuf::from(&e.path)).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    #[test]
    fn push_moves_to_front_without_duplicates() {
        let mut list = RecentList::default();
        list.push(Path::new("/docs/a.pdf"));
        list.push(Path::new("/docs/b.pdf"));
        list.push(Path::new("/docs/a.pdf"));
        let names: Vec<_> = list.entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["a.pdf", "b.pdf"]);
    }

    #[test]
    fn limits_size() {
        let mut list = RecentList::default();
        for i in 0..40 {
            list.push(Path::new(&format!("/docs/{i}.pdf")));
        }
        assert_eq!(list.entries.len(), MAX_RECENT);
        assert_eq!(list.entries[0].name, "39.pdf");
    }

    #[test]
    fn remove_and_clear() {
        let mut list = RecentList::default();
        list.push(Path::new("/x/a.pdf"));
        list.push(Path::new("/x/b.pdf"));
        assert!(list.contains("/x/a.pdf"));
        list.remove("/x/a.pdf");
        assert!(!list.contains("/x/a.pdf"));
        list.clear();
        assert!(list.entries.is_empty());
    }

    #[test]
    fn persists_round_trip_and_tolerates_garbage() {
        let dir = TempDir::new();
        let file = dir.path().join("data").join("recent.json");
        assert_eq!(RecentList::load(&file), RecentList::default());
        let mut list = RecentList::default();
        list.push(Path::new("/docs/rapport.pdf"));
        list.save(&file).unwrap();
        assert_eq!(RecentList::load(&file), list);
        std::fs::write(&file, b"garbage").unwrap();
        assert!(RecentList::load(&file).entries.is_empty());
    }

    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn dedupes_case_insensitively() {
        let mut list = RecentList::default();
        list.push(Path::new("C:/Docs/A.pdf"));
        list.push(Path::new("c:/docs/a.PDF"));
        assert_eq!(list.entries.len(), 1);
    }
}
