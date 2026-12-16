/// Un fichier PDF commence par `%PDF-`, éventuellement précédé de quelques octets parasites
/// (la spécification tolère jusqu'à 1024 octets avant l'en-tête).
pub fn looks_like_pdf(bytes: &[u8]) -> bool {
    const MAGIC: &[u8] = b"%PDF-";
    let window = &bytes[..bytes.len().min(1024)];
    window.windows(MAGIC.len()).any(|w| w == MAGIC)
}

/// Vrai si le chemin porte l'extension `.pdf` (sans tenir compte de la casse).
pub fn has_pdf_extension(path: &std::path::Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false)
}

/// Extensions des images lisibles (photos de copies, images à insérer).
pub const IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "bmp", "heic", "heif"];

/// Vrai si le chemin porte l'extension d'une image (sans tenir compte de la casse).
pub fn has_image_extension(path: &std::path::Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| IMAGE_EXTENSIONS.iter().any(|x| e.eq_ignore_ascii_case(x)))
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn detects_pdf_header() {
        assert!(looks_like_pdf(b"%PDF-1.4\n..."));
        assert!(looks_like_pdf(b"\xEF\xBB\xBF%PDF-2.0"));
        assert!(!looks_like_pdf(b"PK\x03\x04 zip file"));
        assert!(!looks_like_pdf(b""));
    }

    #[test]
    fn header_must_be_in_first_kilobyte() {
        let mut bytes = vec![b' '; 2000];
        bytes.extend_from_slice(b"%PDF-1.7");
        assert!(!looks_like_pdf(&bytes));
    }

    #[test]
    fn checks_extension() {
        assert!(has_pdf_extension(Path::new("a/b/Rapport.PDF")));
        assert!(has_pdf_extension(Path::new("x.pdf")));
        assert!(!has_pdf_extension(Path::new("x.pdf.txt")));
        assert!(!has_pdf_extension(Path::new("pdf")));
        assert!(has_image_extension(Path::new("a/IMG_0042.JPG")));
        assert!(has_image_extension(Path::new("cahier.heic")));
        assert!(!has_image_extension(Path::new("cahier.pdf")));
        assert!(!has_image_extension(Path::new("jpg")));
    }
}
