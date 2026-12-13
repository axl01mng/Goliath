/** Identifiant court et unique, sûr pour les noms de fichiers (lettres, chiffres, tirets). */
export function uid(prefix = ""): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
      : Math.random().toString(36).slice(2, 18);
  return `${prefix}${Date.now().toString(36)}-${random}`;
}
