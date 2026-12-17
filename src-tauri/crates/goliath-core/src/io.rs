use crate::error::{CoreError, CoreResult, ErrorCode};
use crate::names::{sanitize_file_name, unique_path};
use crate::pdf::{has_pdf_extension, looks_like_pdf};
use crate::time::{file_stamp, local_millis};
use serde::Serialize;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

static TMP_COUNTER: AtomicU32 = AtomicU32::new(0);

/// Informations sur un fichier, affichées par l'interface.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub read_only: bool,
    pub modified_ms: u64,
}

pub fn file_name_of(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned())
}

pub fn file_info(path: &Path) -> CoreResult<FileInfo> {
    let meta = fs::metadata(path).map_err(|e| CoreError::from_io(e, "Lecture des informations"))?;
    let modified_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(FileInfo {
        path: path.to_string_lossy().into_owned(),
        name: file_name_of(path),
        size: meta.len(),
        read_only: meta.permissions().readonly(),
        modified_ms,
    })
}

/// Lit un fichier PDF entier et vérifie son en-tête.
pub fn read_pdf(path: &Path) -> CoreResult<Vec<u8>> {
    let bytes = fs::read(path).map_err(|e| CoreError::from_io(e, "Lecture du PDF"))?;
    if !looks_like_pdf(&bytes) {
        return Err(CoreError::new(
            ErrorCode::NotPdf,
            format!("{} n'est pas un fichier PDF valide", file_name_of(path)),
        ));
    }
    Ok(bytes)
}

/// Lit un fichier quelconque (image, PDF de session...).
pub fn read_bytes(path: &Path) -> CoreResult<Vec<u8>> {
    fs::read(path).map_err(|e| CoreError::from_io(e, "Lecture du fichier"))
}

/// Écrit `bytes` dans `path` de façon atomique : écriture dans un fichier temporaire du même
/// dossier, synchronisation sur disque, puis renommage par-dessus la cible. En cas d'échec, le
/// fichier d'origine reste intact.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> CoreResult<()> {
    if let Ok(meta) = fs::metadata(path) {
        if meta.permissions().readonly() {
            return Err(CoreError::new(
                ErrorCode::ReadOnly,
                format!("{} est en lecture seule", file_name_of(path)),
            ));
        }
        if meta.is_dir() {
            return Err(CoreError::new(ErrorCode::Io, "La cible est un dossier"));
        }
    }
    let dir = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let tmp = dir.join(format!(
        ".{}.goliath-{}-{}.tmp",
        file_name_of(path),
        std::process::id(),
        TMP_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));

    let write_tmp = || -> std::io::Result<()> {
        let mut file = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    };

    match write_tmp() {
        Ok(()) => {
            if let Err(err) = fs::rename(&tmp, path) {
                let _ = fs::remove_file(&tmp);
                return Err(CoreError::from_io(err, "Remplacement du fichier"));
            }
            Ok(())
        }
        Err(err) => {
            let _ = fs::remove_file(&tmp);
            if err.kind() == std::io::ErrorKind::PermissionDenied && path.exists() {
                // Dossier non inscriptible mais fichier modifiable : écriture directe.
                let mut file = OpenOptions::new()
                    .write(true)
                    .truncate(true)
                    .open(path)
                    .map_err(|e| CoreError::from_io(e, "Écriture du fichier"))?;
                file.write_all(bytes)
                    .and_then(|_| file.sync_all())
                    .map_err(|e| CoreError::from_io(e, "Écriture du fichier"))?;
                Ok(())
            } else {
                Err(CoreError::from_io(err, "Écriture du fichier"))
            }
        }
    }
}

/// Copie `source` dans `backups_dir` sous un nom horodaté (heure locale : décalage UTC en
/// minutes) et renvoie le chemin de la copie.
pub fn create_backup(source: &Path, backups_dir: &Path, utc_offset_minutes: i32) -> CoreResult<PathBuf> {
    fs::create_dir_all(backups_dir).map_err(|e| CoreError::from_io(e, "Dossier des copies de secours"))?;
    let stem = source
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "document".into());
    let name = format!("{} (copie {}).pdf", crate::names::sanitize_file_name(&stem), file_stamp(local_millis(utc_offset_minutes)));
    let target = unique_path(backups_dir, &name);
    let mut input = File::open(source).map_err(|e| CoreError::from_io(e, "Lecture de l'original"))?;
    let mut output = File::create(&target).map_err(|e| CoreError::from_io(e, "Création de la copie de secours"))?;
    std::io::copy(&mut input, &mut output).map_err(|e| CoreError::from_io(e, "Copie de secours"))?;
    output.sync_all().map_err(|e| CoreError::from_io(e, "Copie de secours"))?;
    Ok(target)
}

/// PDF d'un dossier de copies. `folder` : sous-dossier où il se trouve, s'il n'est pas à la racine.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FolderPdf {
    pub path: PathBuf,
    pub name: String,
    pub folder: Option<String>,
}

/// Nombre maximal de PDF listés dans un dossier.
const MAX_FOLDER_PDFS: usize = 1000;

/// Liste les PDF d'un dossier. Quand il n'en contient aucun directement, ceux de ses
/// sous-dossiers sont listés (un dossier par élève), sans aller plus profond.
pub fn list_pdfs(dir: &Path) -> CoreResult<Vec<FolderPdf>> {
    let mut found = Vec::new();
    let subfolders = collect_pdfs(dir, None, &mut found)?;
    if found.is_empty() {
        for sub in subfolders {
            let name = file_name_of(&sub);
            // Un sous-dossier illisible n'empêche pas de lister les autres.
            let _ = collect_pdfs(&sub, Some(&name), &mut found);
        }
    }
    found.sort_by(|a, b| a.path.cmp(&b.path));
    found.truncate(MAX_FOLDER_PDFS);
    Ok(found)
}

/// Crée un dossier dans `parent`, sous un nom libre, et renvoie son chemin.
pub fn create_folder(parent: &Path, name: &str) -> CoreResult<PathBuf> {
    // Un point du nom (« DM 2.1 ») n'est pas une extension.
    let path = unique_path(parent, &sanitize_file_name(name));
    fs::create_dir(&path).map_err(|e| CoreError::from_io(e, "Création du dossier"))?;
    Ok(path)
}

/// Ajoute les PDF visibles de `dir` à `found` et renvoie ses sous-dossiers visibles.
fn collect_pdfs(dir: &Path, folder: Option<&str>, found: &mut Vec<FolderPdf>) -> CoreResult<Vec<PathBuf>> {
    let entries = fs::read_dir(dir).map_err(|e| CoreError::from_io(e, "Lecture du dossier"))?;
    let mut subfolders = Vec::new();
    for path in entries.flatten().map(|e| e.path()) {
        let name = file_name_of(&path);
        // Fichiers masqués, et fichiers « ._nom.pdf » que macOS laisse sur les clés USB.
        if name.starts_with('.') || name == "__MACOSX" {
            continue;
        }
        if path.is_dir() {
            subfolders.push(path);
        } else if has_pdf_extension(&path) && path.is_file() {
            found.push(FolderPdf { path, name, folder: folder.map(str::to_owned) });
        }
    }
    Ok(subfolders)
}

/// Supprime les copies de secours plus anciennes que `max_age_days`. Renvoie le nombre supprimé.
pub fn prune_old_files(dir: &Path, max_age_days: u64) -> usize {
    let Ok(entries) = fs::read_dir(dir) else { return 0 };
    let max_age = std::time::Duration::from_secs(max_age_days * 86_400);
    let now = std::time::SystemTime::now();
    let mut removed = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        let too_old = meta
            .modified()
            .ok()
            .and_then(|m| now.duration_since(m).ok())
            .map(|age| age > max_age)
            .unwrap_or(false);
        if too_old && fs::remove_file(&path).is_ok() {
            removed += 1;
        }
    }
    removed
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::{TempDir, MINIMAL_PDF};

    #[test]
    fn atomic_write_creates_and_replaces() {
        let dir = TempDir::new();
        let target = dir.path().join("doc.pdf");
        atomic_write(&target, b"first").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"first");
        atomic_write(&target, b"second version").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"second version");
        // Aucun fichier temporaire ne doit rester.
        let leftovers: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty());
    }

    #[test]
    fn atomic_write_refuses_read_only_files() {
        let dir = TempDir::new();
        let target = dir.path().join("locked.pdf");
        fs::write(&target, MINIMAL_PDF).unwrap();
        let mut perms = fs::metadata(&target).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&target, perms.clone()).unwrap();

        let err = atomic_write(&target, b"new").unwrap_err();
        assert_eq!(err.code, ErrorCode::ReadOnly);
        assert_eq!(fs::read(&target).unwrap(), MINIMAL_PDF);
        assert!(file_info(&target).unwrap().read_only);

        #[allow(clippy::permissions_set_readonly_false)]
        perms.set_readonly(false);
        fs::set_permissions(&target, perms).unwrap();
    }

    #[test]
    fn read_pdf_validates_header() {
        let dir = TempDir::new();
        let good = dir.path().join("good.pdf");
        let bad = dir.path().join("bad.pdf");
        fs::write(&good, MINIMAL_PDF).unwrap();
        fs::write(&bad, b"hello world").unwrap();
        assert_eq!(read_pdf(&good).unwrap(), MINIMAL_PDF);
        assert_eq!(read_pdf(&bad).unwrap_err().code, ErrorCode::NotPdf);
        assert_eq!(
            read_pdf(&dir.path().join("missing.pdf")).unwrap_err().code,
            ErrorCode::NotFound
        );
    }

    #[test]
    fn backup_copies_original_with_unique_names() {
        let dir = TempDir::new();
        let original = dir.path().join("Rapport annuel.pdf");
        fs::write(&original, MINIMAL_PDF).unwrap();
        let backups = dir.path().join("backups");
        let first = create_backup(&original, &backups, 60).unwrap();
        let second = create_backup(&original, &backups, 60).unwrap();
        assert_ne!(first, second);
        assert_eq!(fs::read(&first).unwrap(), MINIMAL_PDF);
        let name = first.file_name().unwrap().to_string_lossy().into_owned();
        assert!(name.starts_with("Rapport annuel (copie "), "{name}");
        assert!(name.ends_with(".pdf"));
    }

    #[test]
    fn file_info_reports_name_and_size() {
        let dir = TempDir::new();
        let p = dir.path().join("a.pdf");
        fs::write(&p, MINIMAL_PDF).unwrap();
        let info = file_info(&p).unwrap();
        assert_eq!(info.name, "a.pdf");
        assert_eq!(info.size, MINIMAL_PDF.len() as u64);
        assert!(!info.read_only);
    }

    #[test]
    fn creates_a_folder_under_a_free_name() {
        let dir = TempDir::new();
        let first = create_folder(dir.path(), "DM 3 : ../4e B").unwrap();
        assert!(first.is_dir());
        assert_eq!(first.parent(), Some(dir.path()));
        let second = create_folder(dir.path(), "DM 3 : ../4e B").unwrap();
        assert!(second.is_dir() && second != first);
        assert!(create_folder(&dir.path().join("absent"), "x").is_err());
    }

    #[test]
    fn lists_pdfs_of_a_folder() {
        let dir = TempDir::new();
        let sub = dir.path().join("Dupont Marie");
        fs::create_dir(&sub).unwrap();
        fs::write(sub.join("devoir.pdf"), MINIMAL_PDF).unwrap();
        fs::create_dir_all(dir.path().join("Vide").join("trop loin")).unwrap();
        fs::write(dir.path().join("Vide").join("trop loin").join("x.pdf"), MINIMAL_PDF).unwrap();
        let names = |v: Vec<FolderPdf>| v.into_iter().map(|f| (f.folder, f.name)).collect::<Vec<_>>();
        // Un dossier par élève.
        assert_eq!(names(list_pdfs(dir.path()).unwrap()), [(Some("Dupont Marie".into()), "devoir.pdf".to_string())]);
        // Copies à la racine : les sous-dossiers (copies rendues…) sont ignorés.
        fs::write(dir.path().join("b.PDF"), MINIMAL_PDF).unwrap();
        fs::write(dir.path().join("a.pdf"), MINIMAL_PDF).unwrap();
        fs::write(dir.path().join("._a.pdf"), b"x").unwrap();
        fs::write(dir.path().join("liste.txt"), b"x").unwrap();
        assert_eq!(names(list_pdfs(dir.path()).unwrap()), [(None, "a.pdf".to_string()), (None, "b.PDF".to_string())]);
        assert_eq!(list_pdfs(&dir.path().join("absent")).unwrap_err().code, ErrorCode::NotFound);
    }

    #[test]
    fn prune_keeps_recent_files() {
        let dir = TempDir::new();
        fs::write(dir.path().join("recent.pdf"), b"x").unwrap();
        assert_eq!(prune_old_files(dir.path(), 30), 0);
        assert!(dir.path().join("recent.pdf").exists());
        assert_eq!(prune_old_files(&dir.path().join("absent"), 30), 0);
    }
}
