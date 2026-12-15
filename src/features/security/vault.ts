/**
 * Coffre des sauvegardes automatiques : le travail en cours sur un document protégé est écrit
 * sur le disque, il doit donc rester illisible sans le mot de passe du document. Les fichiers de
 * la session sont chiffrés (AES-GCM) avec une clé tirée de celle du PDF.
 */
import { gcm } from "@noble/ciphers/aes.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base64ToBytes, bytesToBase64 } from "../../lib/bytes";
import { concat } from "./security";

const NONCE = 12;
const sessionKey = (key: Uint8Array) => sha256(concat(new TextEncoder().encode("goliath-session-v1"), key));

async function run(direction: "encrypt" | "decrypt", key: Uint8Array, nonce: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const secret = sessionKey(key);
  // Le chiffrement du système est bien plus rapide ; à défaut, la version JavaScript est identique.
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return gcm(secret, nonce)[direction](data);
  const native = await subtle.importKey("raw", secret as BufferSource, "AES-GCM", false, [direction]);
  return new Uint8Array(await subtle[direction]({ name: "AES-GCM", iv: nonce as BufferSource }, native, data as BufferSource));
}

export async function seal(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE));
  return concat(nonce, await run("encrypt", key, nonce, data));
}

/** Échoue si la clé est fausse ou si le fichier a été modifié. */
export function unseal(key: Uint8Array, sealed: Uint8Array): Promise<Uint8Array> {
  return run("decrypt", key, sealed.slice(0, NONCE), sealed.slice(NONCE));
}

/** JSON acceptant les suites d'octets (clés et empreintes). */
export function toJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => (v instanceof Uint8Array ? { $bytes: bytesToBase64(v) } : v));
}

export function fromJson<T>(text: string): T {
  return JSON.parse(text, (_key, v: unknown) =>
    v && typeof v === "object" && "$bytes" in v && typeof v.$bytes === "string" ? base64ToBytes(v.$bytes) : v,
  ) as T;
}
