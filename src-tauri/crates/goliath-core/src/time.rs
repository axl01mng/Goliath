use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Instant présent décalé du fuseau horaire de l'utilisateur (en minutes, borné à ±14 h), pour
/// des noms de fichiers à l'heure locale.
pub fn local_millis(utc_offset_minutes: i32) -> u64 {
    let offset = i64::from(utc_offset_minutes.clamp(-14 * 60, 14 * 60)) * 60_000;
    (now_millis() as i64 + offset).max(0) as u64
}

/// Convertit un nombre de jours depuis 1970-01-01 en date civile (algorithme de H. Hinnant).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// Horodatage lisible et compatible avec les noms de fichiers : `2026-12-13_140533`.
pub fn file_stamp(millis: u64) -> String {
    let secs = (millis / 1000) as i64;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02}_{:02}{:02}{:02}",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_known_dates() {
        assert_eq!(file_stamp(0), "1970-01-01_000000");
        // 2024-02-29 12:34:56 UTC
        assert_eq!(file_stamp(1_709_210_096_000), "2024-02-29_123456");
        // 2026-12-13 00:00:00 UTC
        assert_eq!(file_stamp(1_797_120_000_000), "2026-12-13_000000");
    }

    #[test]
    fn local_time_is_shifted_and_bounded() {
        let utc = now_millis();
        let paris = local_millis(60);
        assert!(paris >= utc + 3_599_000 && paris <= utc + 3_700_000);
        let absurd = local_millis(100_000);
        assert!(absurd <= now_millis() + 14 * 3_600_000 + 100_000);
    }
}
