//! Fichiers texte importés (cartes, barèmes) : lecture bornée et décodage tolérant.
//!
//! Un tableur enregistre souvent en « ANSI » (Windows-1252) plutôt qu'en UTF-8 : un fichier qui
//! n'est pas de l'UTF-8 valide est relu dans ce codage plutôt que refusé, pour garder les accents.

use crate::error::{CoreError, CoreResult, ErrorCode};
use std::fs;
use std::io::Read;
use std::path::Path;

/// Taille maximale d'un fichier texte importé.
pub const MAX_TEXT_BYTES: u64 = 4 * 1024 * 1024;

/// Caractères Windows-1252 des octets 0x80 à 0x9F (les autres coïncident avec Latin-1).
const CP1252_HIGH: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8D}', 'Ž', '\u{8F}',
    '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9D}', 'ž', 'Ÿ',
];

/// Texte d'un fichier : UTF-8 (marque d'ordre des octets retirée), UTF-16 s'il en porte la
/// marque, Windows-1252 sinon.
pub fn decode_text(bytes: &[u8]) -> String {
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(rest).into_owned();
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        let units: Vec<u16> = rest.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        return String::from_utf16_lossy(&units);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        let units: Vec<u16> = rest.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
        return String::from_utf16_lossy(&units);
    }
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_owned(),
        Err(_) => bytes
            .iter()
            .map(|&b| match b {
                0x80..=0x9F => CP1252_HIGH[(b - 0x80) as usize],
                _ => b as char,
            })
            .collect(),
    }
}

/// Lit un fichier texte d'au plus [`MAX_TEXT_BYTES`] octets.
pub fn read_text(path: &Path) -> CoreResult<String> {
    let file = fs::File::open(path).map_err(|e| CoreError::from_io(e, "Lecture du fichier"))?;
    let mut bytes = Vec::new();
    file.take(MAX_TEXT_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| CoreError::from_io(e, "Lecture du fichier"))?;
    if bytes.len() as u64 > MAX_TEXT_BYTES {
        return Err(CoreError::new(ErrorCode::Io, "Ce fichier est trop volumineux pour être importé"));
    }
    if bytes.iter().take(8000).any(|&b| b == 0) && !bytes.starts_with(&[0xFF, 0xFE]) && !bytes.starts_with(&[0xFE, 0xFF]) {
        return Err(CoreError::new(ErrorCode::Io, "Ce fichier n'est pas un fichier texte"));
    }
    Ok(decode_text(&bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    #[test]
    fn utf8_with_and_without_bom() {
        assert_eq!(decode_text("élève".as_bytes()), "élève");
        assert_eq!(decode_text(&[0xEF, 0xBB, 0xBF, b'a', 0xC3, 0xA9]), "aé");
    }

    #[test]
    fn windows_1252_fallback_keeps_accents() {
        // « Élève – 12 € » enregistré par un tableur en ANSI.
        let bytes = [0xC9, b'l', 0xE8, b'v', b'e', b' ', 0x96, b' ', b'1', b'2', b' ', 0x80];
        assert_eq!(decode_text(&bytes), "Élève – 12 €");
    }

    #[test]
    fn utf16_with_bom() {
        let mut bytes = vec![0xFF, 0xFE];
        bytes.extend("Œuf".encode_utf16().flat_map(|u| u.to_le_bytes()));
        assert_eq!(decode_text(&bytes), "Œuf");
    }

    #[test]
    fn read_text_refuses_binary_and_huge_files() {
        let dir = TempDir::new();
        let ok = dir.path().join("cartes.txt");
        fs::write(&ok, "question\tréponse\n").unwrap();
        assert_eq!(read_text(&ok).unwrap(), "question\tréponse\n");
        let binary = dir.path().join("image.png");
        fs::write(&binary, [0x89, b'P', b'N', b'G', 0, 0, 0, 0]).unwrap();
        assert!(read_text(&binary).is_err());
        let huge = dir.path().join("huge.txt");
        fs::write(&huge, vec![b'a'; (MAX_TEXT_BYTES + 1) as usize]).unwrap();
        assert!(read_text(&huge).is_err());
    }
}
