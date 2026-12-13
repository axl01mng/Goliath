/** Signatures enregistrées pour être réutilisées (stockées localement, dans les données de Goliath). */
import { bytesToDataUrl, dataUrlToBytes } from "../../lib/bytes";
import { uid } from "../../lib/id";
import { isTauri } from "../../lib/platform";

export interface SavedSignature {
  id: string;
  /** Image PNG en data URL. */
  dataUrl: string;
  createdAt: number;
}

const FILE = "signatures.json";
const KEY = "signatures";
const LOCAL = "goliath.signatures";
const MAX = 12;

type StoreHandle = { get<T>(key: string): Promise<T | undefined>; set(key: string, v: unknown): Promise<void>; save(): Promise<void> };

async function store(): Promise<StoreHandle | null> {
  if (!isTauri()) return null;
  const { load } = await import("@tauri-apps/plugin-store");
  return (await load(FILE, { autoSave: false, defaults: {} })) as unknown as StoreHandle;
}

export async function listSignatures(): Promise<SavedSignature[]> {
  try {
    const s = await store();
    const list = s ? await s.get<SavedSignature[]>(KEY) : JSON.parse(localStorage.getItem(LOCAL) || "[]");
    return Array.isArray(list) ? list.filter((x) => typeof x?.dataUrl === "string" && x.dataUrl.startsWith("data:image/")) : [];
  } catch {
    return [];
  }
}

async function write(list: SavedSignature[]) {
  const s = await store();
  if (s) {
    await s.set(KEY, list);
    await s.save();
  } else {
    localStorage.setItem(LOCAL, JSON.stringify(list));
  }
}

export async function saveSignature(png: Uint8Array): Promise<void> {
  const list = await listSignatures();
  list.unshift({ id: uid("sig"), dataUrl: bytesToDataUrl(png, "image/png"), createdAt: Date.now() });
  await write(list.slice(0, MAX));
}

export async function deleteSignature(id: string): Promise<void> {
  await write((await listSignatures()).filter((s) => s.id !== id));
}

export function signatureBytes(sig: SavedSignature): Uint8Array {
  return dataUrlToBytes(sig.dataUrl).bytes;
}
