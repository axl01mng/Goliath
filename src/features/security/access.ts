/**
 * Droits sur le document ouvert : limites fixées par son auteur, déverrouillage avec le mot de
 * passe des autorisations, ajout et retrait d'une protection.
 */
import { t } from "../../i18n";
import { resources } from "../../state/registry";
import { getTab, toast, useApp } from "../../state/store";
import type { Tab } from "../../state/types";
import { allows, authenticate, createSecurity, isUnrestricted, type PdfSecurity, type Permission, type ProtectOptions } from "./security";

type Access = Pick<Tab, "restrictions" | "locked">;

/** Limites en vigueur après l'ouverture. `owner` : mot de passe des autorisations fourni. */
export function accessFor(security: PdfSecurity | null | undefined, owner: boolean): Access {
  if (!security || owner || isUnrestricted(security.p)) return { restrictions: null, locked: false };
  const editable = (["modify", "annotate", "fill", "assemble"] as const).every((x) => allows(security.p, x));
  return { restrictions: security.p, locked: !editable };
}

/** Vrai si l'action est permise sur ce document. */
export function can(tab: Pick<Tab, "restrictions" | "locked">, permission: Permission): boolean {
  if (permission === "modify" || permission === "assemble") return !tab.locked;
  if (tab.restrictions === null) return permission === "print" || permission === "copy" || !tab.locked;
  return allows(tab.restrictions, permission);
}

const DENIED = {
  print: "security.denied.print",
  copy: "security.denied.copy",
  modify: "security.denied.modify",
} as const;

/** Vérifie un droit ; s'il manque, l'explique et propose de déverrouiller le document. */
export function ensure(tab: Tab, permission: keyof typeof DENIED): boolean {
  if (can(tab, permission)) return true;
  if (tab.restrictions === null) toast("info", t("tool.editLocked"));
  else {
    toast("info", t(DENIED[permission]), {
      timeout: 8000,
      action: { label: t("security.unlock"), run: () => useApp.getState().openDialog({ type: "unlock", tabId: tab.id }) },
    });
  }
  return false;
}

/** Lève les limites avec le mot de passe des autorisations. Renvoie faux s'il est incorrect. */
export function unlock(tabId: string, password: string): boolean {
  const tab = getTab(tabId);
  const security = tab?.model.security;
  if (!tab || !security) return false;
  if (!authenticate(security, password)?.owner) return false;
  useApp.getState().updateTab(tabId, { restrictions: null, locked: false });
  toast("success", t("security.unlocked"));
  return true;
}

/**
 * Ajoute, remplace ou retire (null) la protection. Elle fait partie des modifications du
 * document : annulable, et appliquée à l'enregistrement.
 */
export function setProtection(tabId: string, options: ProtectOptions | null) {
  const security = options ? createSecurity(options) : null;
  // Dès maintenant, la sauvegarde automatique de ce document est chiffrée elle aussi.
  if (security) resources(tabId).vault = security;
  useApp.getState().edit(tabId, (m) => ({ ...m, security }));
  toast("success", t(security ? "security.ready" : "security.removed"), {
    timeout: 10000,
    action: { label: t("toolbar.save"), run: () => void import("../system/save").then((m) => m.saveTab(tabId)) },
  });
}
