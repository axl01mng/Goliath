//! Liens externes des documents : seules les adresses web et de messagerie peuvent être
//! ouvertes, et uniquement après un clic de l'utilisateur (avec confirmation dans l'interface).

/// Longueur maximale acceptée pour une adresse.
pub const MAX_URL_LENGTH: usize = 4096;

/// Vrai si `url` est une adresse `http`, `https` ou `mailto` sans caractère qui pourrait être
/// interprété par le système (espaces, guillemets, caractères de contrôle).
pub fn is_safe_external_url(url: &str) -> bool {
    if url.is_empty() || url.len() > MAX_URL_LENGTH {
        return false;
    }
    if url.chars().any(|c| c.is_whitespace() || c.is_control() || c == '"') {
        return false;
    }
    let lower = url.to_ascii_lowercase();
    let rest = if let Some(rest) = lower.strip_prefix("https://") {
        rest
    } else if let Some(rest) = lower.strip_prefix("http://") {
        rest
    } else if let Some(rest) = lower.strip_prefix("mailto:") {
        return !rest.is_empty();
    } else {
        return false;
    };
    // Un nom d'hôte est obligatoire pour une adresse web.
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = host.rsplit('@').next().unwrap_or("");
    !host.is_empty() && !host.starts_with(':')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepte_les_adresses_web_et_mail() {
        assert!(is_safe_external_url("https://example.com"));
        assert!(is_safe_external_url("http://example.com/chemin?q=1&r=2#ancre"));
        assert!(is_safe_external_url("HTTPS://EXAMPLE.COM/"));
        assert!(is_safe_external_url("mailto:contact@example.com?subject=Bonjour"));
        assert!(is_safe_external_url("https://user@example.com:8443/a"));
    }

    #[test]
    fn refuse_les_autres_schemas() {
        assert!(!is_safe_external_url("file:///C:/Windows/System32/calc.exe"));
        assert!(!is_safe_external_url("javascript:alert(1)"));
        assert!(!is_safe_external_url("C:\\Windows\\notepad.exe"));
        assert!(!is_safe_external_url("ms-settings:defaultapps"));
        assert!(!is_safe_external_url("smb://serveur/partage"));
        assert!(!is_safe_external_url("mailto:"));
        assert!(!is_safe_external_url(""));
    }

    #[test]
    fn refuse_les_caracteres_dangereux() {
        assert!(!is_safe_external_url("https://example.com/a b"));
        assert!(!is_safe_external_url("https://example.com/\"&calc"));
        assert!(!is_safe_external_url("https://example.com/\n"));
        assert!(!is_safe_external_url("https://"));
        assert!(!is_safe_external_url("https:///chemin"));
        assert!(!is_safe_external_url("https://:80/"));
        assert!(!is_safe_external_url(&format!("https://example.com/{}", "a".repeat(MAX_URL_LENGTH))));
    }
}
