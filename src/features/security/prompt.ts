/**
 * Ouverture d'un autre PDF (fusion, comparaison) : demande son mot de passe si nécessaire, par
 * dessus la boîte de dialogue en cours.
 */
import { t } from "../../i18n";
import { useApp } from "../../state/store";
import { loadSource, type LoadedSource } from "../system/documents";
import { PdfPasswordError } from "../viewer/pdfjs";
import { accessFor, can } from "./access";

function askPassword(name: string, owner: boolean, retry: boolean): Promise<string | null> {
  return new Promise((resolve) => {
    useApp.setState({
      passwordRequest: {
        name,
        owner,
        retry,
        answer: (password) => {
          useApp.setState({ passwordRequest: null });
          resolve(password);
        },
      },
    });
  });
}

/**
 * Charge un PDF choisi par l'utilisateur. `reuse` : ses pages vont entrer dans un autre
 * document, il faut donc en avoir le droit (mot de passe des autorisations, s'il est limité).
 */
export async function loadWithPassword(bytes: Uint8Array, name: string, reuse: boolean): Promise<LoadedSource> {
  let password: string | undefined;
  let owner = false;
  for (;;) {
    let loaded: LoadedSource | null = null;
    try {
      loaded = await loadSource(bytes, password, true);
    } catch (err) {
      if (!(err instanceof PdfPasswordError)) throw err;
    }
    if (loaded) {
      if (loaded.unsupported) {
        await loaded.pdf.loadingTask.destroy();
        throw new Error(t("security.unsupportedFile", { name }));
      }
      const access = accessFor(loaded.security, loaded.owner);
      if (!reuse || (can(access, "assemble") && can(access, "copy"))) return loaded;
      await loaded.pdf.loadingTask.destroy();
    }
    // Un mot de passe d'ouverture correct ne suffit pas toujours : on demande alors l'autre.
    const wantsOwner = !!loaded;
    const answer = await askPassword(name, wantsOwner, password !== undefined && wantsOwner === owner);
    if (answer === null) throw new Error(t(wantsOwner ? "security.reuseDenied" : "security.needPassword"));
    owner = wantsOwner;
    password = answer;
  }
}
