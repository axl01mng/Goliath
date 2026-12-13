/** Mise en forme de valeurs pour l'affichage. */

/** Taille de fichier courte : « 12,4 Ko », « 3 Mo ». */
export function formatBytes(bytes: number, lang: "fr" | "en"): string {
  const locale = lang === "fr" ? "fr-FR" : "en-US";
  const units = lang === "fr" ? ["o", "Ko", "Mo", "Go"] : ["B", "KB", "MB", "GB"];
  let v = Math.max(0, bytes);
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: u === 0 ? 0 : 1 }).format(v)} ${units[u]}`;
}
