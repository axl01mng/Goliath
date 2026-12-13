/**
 * Liens des documents. Les liens internes déplacent la vue ; les liens externes (web,
 * messagerie) s'ouvrent dans le navigateur du système, après confirmation : Goliath lui-même
 * ne se connecte jamais à Internet et n'envoie aucun fichier.
 */
import { t } from "../../i18n";
import { usePrefs } from "../../state/prefs";
import { toast, useApp } from "../../state/store";
import { backend } from "../system/backend";

const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/**
 * Adresse normalisée (encodage des espaces, schéma ajouté à « www. »), ou null si le lien ne
 * mène pas à une page web ou à une adresse de messagerie (fichier local, programme, script…).
 */
export function normalizeExternalUrl(raw: string): string | null {
  let text = raw.trim();
  if (!text) return null;
  if (/^www\./i.test(text)) text = `http://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) return null;
  if (url.protocol !== "mailto:" && !url.hostname) return null;
  if (url.protocol === "mailto:" && url.pathname.length === 0) return null;
  const href = url.href;
  // eslint-disable-next-line no-control-regex
  if (href.length > 4096 || /[\s"\u0000-\u001f\u007f]/.test(href)) return null;
  return href;
}

/** Site d'un lien (pour « toujours autoriser »), ou « mailto: » pour la messagerie. */
export function linkHost(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === "mailto:" ? "mailto:" : u.hostname.toLowerCase();
  } catch {
    return "";
  }
}

export async function launchUrl(url: string) {
  try {
    await backend.openUrl(url);
  } catch (err) {
    console.warn(err);
    toast("error", t("link.failed"));
  }
}

/** Ouvre un lien externe : directement si son site est approuvé, sinon après confirmation. */
export function openExternalLink(raw: string) {
  const url = normalizeExternalUrl(raw);
  if (!url) {
    toast("error", t("link.unsupported"));
    return;
  }
  if (usePrefs.getState().trustedLinkHosts.includes(linkHost(url))) {
    void launchUrl(url);
    return;
  }
  useApp.getState().openDialog({ type: "openLink", url });
}
