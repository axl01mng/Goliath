use std::path::{Path, PathBuf};

const RESERVED_WINDOWS: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Rend un nom de fichier valide sur Windows et macOS : retire les caractères interdits,
/// les séparateurs, les espaces et points finaux, et évite les noms réservés.
pub fn sanitize_file_name(name: &str) -> String {
    let mut out: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    while out.ends_with(['.', ' ']) {
        out.pop();
    }
    let trimmed = out.trim_start().to_string();
    let mut out = if trimmed.is_empty() { "document".to_string() } else { trimmed };
    let stem_upper = out.split('.').next().unwrap_or("").to_ascii_uppercase();
    if RESERVED_WINDOWS.contains(&stem_upper.as_str()) {
        out.insert(0, '_');
    }
    if out.chars().count() > 180 {
        out = out.chars().take(180).collect();
    }
    out
}

/// Vrai si `name` est un identifiant sûr (lettres, chiffres, `-`, `_`, `.`), sans `..`.
/// Utilisé pour les identifiants de session et les noms de fichiers internes.
pub fn is_safe_identifier(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name != "."
        && !name.contains("..")
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// Renvoie `dir/name`, ou `dir/stem (2).ext`, `dir/stem (3).ext`... si le fichier existe déjà.
pub fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(name);
    let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = path.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    for i in 2.. {
        let candidate = dir.join(format!("{stem} ({i}){ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    unreachable!()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    #[test]
    fn sanitizes_names() {
        assert_eq!(sanitize_file_name("a/b:c*d?.pdf"), "a_b_c_d_.pdf");
        assert_eq!(sanitize_file_name("rapport. "), "rapport");
        assert_eq!(sanitize_file_name("   "), "document");
        assert_eq!(sanitize_file_name("CON.pdf"), "_CON.pdf");
        assert_eq!(sanitize_file_name("Été 2026 — bilan"), "Été 2026 — bilan");
    }

    #[test]
    fn validates_identifiers() {
        assert!(is_safe_identifier("3f2a-11_b.json"));
        assert!(!is_safe_identifier("../etc"));
        assert!(!is_safe_identifier("a/b"));
        assert!(!is_safe_identifier("a\\b"));
        assert!(!is_safe_identifier(""));
        assert!(!is_safe_identifier("."));
        assert!(!is_safe_identifier("C:x"));
    }

    #[test]
    fn unique_path_adds_counter() {
        let dir = TempDir::new();
        let first = unique_path(dir.path(), "part.pdf");
        assert_eq!(first, dir.path().join("part.pdf"));
        std::fs::write(&first, b"x").unwrap();
        let second = unique_path(dir.path(), "part.pdf");
        assert_eq!(second, dir.path().join("part (2).pdf"));
        std::fs::write(&second, b"x").unwrap();
        assert_eq!(unique_path(dir.path(), "part.pdf"), dir.path().join("part (3).pdf"));
    }
}
