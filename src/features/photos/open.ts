/** Ouverture de la fenêtre « Photos vers PDF ». Déjà ouverte, elle reçoit les nouvelles photos. */
import { useApp } from "../../state/store";

export function openPhotos(paths?: string[]) {
  useApp.getState().openDialog({ type: "photos", paths });
}
