/** Détection d'un PDF protégé, sans charger pdf-lib (utilisée à chaque ouverture). */

const ENCRYPT_ENTRY = new TextEncoder().encode("/Encrypt");
const isLetter = (b: number) => (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a);

/** Repère une entrée /Encrypt (toujours écrite en clair), sans analyser le fichier. */
export function mayBeEncrypted(bytes: Uint8Array): boolean {
  for (let i = bytes.lastIndexOf(0x2f); i >= 0; i = i > 0 ? bytes.lastIndexOf(0x2f, i - 1) : -1) {
    // « /EncryptMetadata » seul ne veut rien dire.
    if (ENCRYPT_ENTRY.every((b, n) => bytes[i + n] === b) && !isLetter(bytes[i + ENCRYPT_ENTRY.length])) return true;
  }
  return false;
}
