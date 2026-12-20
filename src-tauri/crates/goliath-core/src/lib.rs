//! Logique fichiers de Goliath, indépendante de Tauri pour pouvoir être testée seule.
//!
//! - [`pdf`] : validation rapide d'un fichier PDF ;
//! - [`io`] : lecture, écriture atomique, copies de secours ;
//! - [`autosave`] : stockage des sessions de travail pour la récupération après plantage ;
//! - [`recent`] : liste des fichiers récents ;
//! - [`names`] : noms de fichiers sûrs et chemins uniques ;
//! - [`links`] : validation des liens externes (web, messagerie) ;
//! - [`text`] : fichiers texte importés (cartes, barèmes).

pub mod autosave;
pub mod error;
pub mod io;
pub mod links;
pub mod names;
pub mod pdf;
pub mod recent;
pub mod text;
pub mod time;

pub use error::{CoreError, ErrorCode};

#[cfg(test)]
pub(crate) mod testutil {
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicUsize, Ordering};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    /// Dossier temporaire supprimé à la fin du test.
    pub struct TempDir(PathBuf);

    impl TempDir {
        pub fn new() -> Self {
            let n = COUNTER.fetch_add(1, Ordering::SeqCst);
            let dir = std::env::temp_dir().join(format!(
                "goliath-core-test-{}-{}-{}",
                std::process::id(),
                n,
                crate::time::now_millis()
            ));
            std::fs::create_dir_all(&dir).unwrap();
            TempDir(dir)
        }

        pub fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    pub const MINIMAL_PDF: &[u8] = b"%PDF-1.7\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n";
}
