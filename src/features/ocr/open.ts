/** Ouverture de la reconnaissance de texte depuis les menus, la recherche, la lecture… */
import { t } from "../../i18n";
import { activeTab, useApp, type Toast } from "../../state/store";
import { ensure } from "../security/access";

export function openOcr() {
  const tab = activeTab();
  if (tab?.status === "ready" && ensure(tab, "modify")) useApp.getState().openDialog({ type: "ocr" });
}

/** Bouton proposé quand une action échoue faute de texte dans le document. */
export const ocrAction = (): Pick<Toast, "action" | "timeout"> => ({ action: { label: t("ocr.menu"), run: openOcr }, timeout: 9000 });
