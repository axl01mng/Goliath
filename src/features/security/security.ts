/**
 * Protection standard des PDF (ISO 32000-2, 7.6) : mots de passe, clé du fichier, autorisations.
 *
 * Goliath lit toutes les variantes courantes (RC4 40 à 128 bits, AES 128 et AES 256) et ne crée
 * que la plus solide : AES 256, révision 6. Fonctions pures, utilisables dans un Web Worker ;
 * les mots de passe et les clés ne quittent jamais la mémoire de l'application.
 */
import { cbc, ecb } from "@noble/ciphers/aes.js";
import { md5 } from "@noble/hashes/legacy.js";
import { sha256, sha384, sha512 } from "@noble/hashes/sha2.js";

export type CryptMethod = "none" | "rc4" | "aes128" | "aes256";

/** Protection d'un document ouvert (ou à écrire) : dictionnaire /Encrypt et clé du fichier. */
export interface PdfSecurity {
  v: number;
  r: number;
  /** Longueur de la clé, en octets. */
  keyLength: number;
  /** Autorisations (entier signé de 32 bits). */
  p: number;
  o: Uint8Array;
  u: Uint8Array;
  oe?: Uint8Array;
  ue?: Uint8Array;
  perms?: Uint8Array;
  encryptMetadata: boolean;
  streams: CryptMethod;
  strings: CryptMethod;
  /** Pièces jointes. */
  files: CryptMethod;
  /** Premier identifiant du fichier : il entre dans le calcul des clés anciennes. */
  id0: Uint8Array;
  key: Uint8Array;
}

/** Ce qu'il faut pour vérifier un mot de passe, sans la clé. */
export type LockedSecurity = Omit<PdfSecurity, "key">;

export type Permission = "print" | "modify" | "copy" | "annotate" | "fill" | "assemble" | "printHigh";

const PERMISSION_BITS: Record<Permission, number> = {
  print: 1 << 2,
  modify: 1 << 3,
  copy: 1 << 4,
  annotate: 1 << 5,
  fill: 1 << 8,
  assemble: 1 << 10,
  printHigh: 1 << 11,
};

/** Bit d'extraction pour l'accessibilité : toujours accordé (il est obsolète en PDF 2.0). */
const ACCESSIBILITY = 1 << 9;

export function allows(p: number, permission: Permission): boolean {
  const has = (name: Permission) => (p & PERMISSION_BITS[name]) !== 0;
  // Annoter donne aussi le droit de remplir les champs.
  if (permission === "fill") return has("fill") || has("annotate");
  return has(permission);
}

/** Vrai si rien n'est interdit. */
export function isUnrestricted(p: number): boolean {
  return (["print", "modify", "copy", "annotate", "fill", "assemble"] as const).every((x) => allows(p, x));
}

export const ALL_PERMISSIONS: readonly Permission[] = ["print", "modify", "copy", "annotate", "fill", "assemble", "printHigh"];

export function permissionBits(allowed: Iterable<Permission>): number {
  let bits = ACCESSIBILITY;
  for (const name of allowed) bits |= PERMISSION_BITS[name];
  // Bits réservés à 1 (7, 8 et 13 à 32), bits 1 et 2 à 0.
  return bits | 0xfffff0c0 | 0;
}

// ---------------------------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------------------------

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function equal(a: Uint8Array, b: Uint8Array, length = Math.max(a.length, b.length)): boolean {
  if (a.length < length || b.length < length) return false;
  let diff = 0;
  for (let i = 0; i < length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    const x = s[i];
    s[i] = s[j];
    s[j] = x;
  }
  const out = new Uint8Array(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255;
    const x = s[i];
    j = (j + x) & 255;
    const y = s[j];
    s[i] = y;
    s[j] = x;
    out[n] = data[n] ^ s[(x + y) & 255];
  }
  return out;
}

const int32le = (n: number) => new Uint8Array([n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255]);

function aesDecrypt(key: Uint8Array, data: Uint8Array): Uint8Array {
  // Vecteur d'initialisation, puis blocs entiers ; un éventuel reste (fichier abîmé) est ignoré.
  const length = (data.length - 16) & ~15;
  if (length <= 0) return new Uint8Array(0);
  const out = cbc(key, data.slice(0, 16), { disablePadding: true }).decrypt(data.slice(16, 16 + length));
  const pad = out[out.length - 1];
  return pad >= 1 && pad <= 16 ? out.slice(0, out.length - pad) : out;
}

function aesEncrypt(key: Uint8Array, data: Uint8Array): Uint8Array {
  const iv = randomBytes(16);
  return concat(iv, cbc(key, iv).encrypt(data));
}

/** Clé propre à un objet (algorithme 1) ; AES 256 utilise directement la clé du fichier. */
function objectKey(security: PdfSecurity, method: CryptMethod, num: number, gen: number): Uint8Array {
  if (method === "aes256") return security.key;
  const salt = method === "aes128" ? [0x73, 0x41, 0x6c, 0x54] : [];
  const id = [num & 255, (num >> 8) & 255, (num >> 16) & 255, gen & 255, (gen >> 8) & 255];
  return md5(concat(security.key, new Uint8Array([...id, ...salt]))).slice(0, Math.min(security.key.length + 5, 16));
}

/** Chiffre ou déchiffre les données d'un objet. */
export function cryptData(
  security: PdfSecurity,
  method: CryptMethod,
  num: number,
  gen: number,
  data: Uint8Array,
  direction: "encrypt" | "decrypt",
): Uint8Array {
  if (method === "none") return data;
  const key = objectKey(security, method, num, gen);
  if (method === "rc4") return rc4(key, data);
  return direction === "encrypt" ? aesEncrypt(key, data) : aesDecrypt(key, data);
}

// ---------------------------------------------------------------------------------------------
// Mots de passe
// ---------------------------------------------------------------------------------------------

const PAD = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6,
  0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

const padded = (password: Uint8Array) => concat(password.subarray(0, 32), PAD).slice(0, 32);

const latin1 = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0) & 255);
const utf8 = (text: string) => new TextEncoder().encode(text);

/** Préparation du texte prévue par la norme (SASLprep) : espaces, caractères invisibles, NFKC. */
export function normalizePassword(password: string): string {
  return password
    .replace(/[   -​  　]/g, " ")
    .replace(/[­͏᠆᠋-᠍‌‍⁠︀-️﻿]/g, "")
    .normalize("NFKC");
}

/** Écritures possibles d'un mot de passe : les logiciels ne codent pas tous les accents pareil. */
function candidates(password: string, r: number): Uint8Array[] {
  const texts = [...new Set([normalizePassword(password), password])];
  const all = r >= 5 ? texts.map((x) => utf8(x).slice(0, 127)) : texts.flatMap((x) => [latin1(x), utf8(x)]);
  return all.filter((x, i) => all.findIndex((y) => equal(x, y)) === i);
}

const NONE = new Uint8Array(0);
const ZERO_IV = new Uint8Array(16);
const raw = { disablePadding: true };

/** Empreinte de la révision 6 (algorithme 2.B) ; la révision 5 s'arrête au premier SHA-256. */
function passwordHash(r: number, password: Uint8Array, salt: Uint8Array, user: Uint8Array): Uint8Array {
  let k: Uint8Array = sha256(concat(password, salt, user));
  if (r < 6) return k;
  for (let i = 0, last = 0; i < 64 || last > i - 32; i++) {
    const unit = concat(password, k, user);
    const block = new Uint8Array(unit.length * 64);
    for (let n = 0; n < 64; n++) block.set(unit, n * unit.length);
    const e = cbc(k.slice(0, 16), k.slice(16, 32), raw).encrypt(block);
    let sum = 0;
    for (let n = 0; n < 16; n++) sum += e[n];
    k = [sha256, sha384, sha512][sum % 3](e);
    last = e[e.length - 1];
  }
  return k.slice(0, 32);
}

/** Clé du fichier à partir du mot de passe d'ouverture, révisions 2 à 4 (algorithme 2). */
function legacyKey(s: LockedSecurity, password: Uint8Array): Uint8Array {
  const metadata = s.r >= 4 && !s.encryptMetadata ? new Uint8Array([255, 255, 255, 255]) : NONE;
  let hash = md5(concat(padded(password), s.o.subarray(0, 32), int32le(s.p), s.id0, metadata));
  if (s.r >= 3) for (let i = 0; i < 50; i++) hash = md5(hash.slice(0, s.keyLength));
  return hash.slice(0, s.keyLength);
}

/** RC4 répété, avec une clé modifiée à chaque tour (révisions 3 et 4). */
function rc4Rounds(key: Uint8Array, data: Uint8Array, rounds: readonly number[]): Uint8Array {
  return rounds.reduce((x, i) => rc4(key.map((b) => b ^ i), x), data);
}

const ROUNDS = Array.from({ length: 20 }, (_, i) => i);
const ROUNDS_BACK = ROUNDS.slice().reverse();

function legacyUserKey(s: LockedSecurity, password: Uint8Array): Uint8Array | null {
  const key = legacyKey(s, password);
  if (s.r === 2) return equal(rc4(key, PAD), s.u, 32) ? key : null;
  return equal(rc4Rounds(key, md5(concat(PAD, s.id0)), ROUNDS), s.u, 16) ? key : null;
}

function legacyOwnerKey(s: LockedSecurity, password: Uint8Array): Uint8Array | null {
  let hash = md5(padded(password));
  if (s.r >= 3) for (let i = 0; i < 50; i++) hash = md5(hash);
  const key = hash.slice(0, s.keyLength);
  const o = s.o.slice(0, 32);
  return legacyUserKey(s, s.r === 2 ? rc4(key, o) : rc4Rounds(key, o, ROUNDS_BACK));
}

export interface Access {
  key: Uint8Array;
  /** Mot de passe des autorisations : tout est permis. */
  owner: boolean;
}

/** Vérifie un mot de passe. Renvoie null s'il n'ouvre pas le document. */
export function authenticate(s: LockedSecurity, password: string): Access | null {
  for (const pw of candidates(password, s.r)) {
    if (s.r >= 5) {
      const { o, u, oe, ue } = s;
      if (!oe || !ue) return null;
      const user = u.slice(0, 48);
      const unwrap = (key: Uint8Array, wrapped: Uint8Array) => cbc(key, ZERO_IV, raw).decrypt(wrapped.slice(0, 32));
      if (equal(passwordHash(s.r, pw, o.subarray(32, 40), user), o, 32)) {
        return { key: unwrap(passwordHash(s.r, pw, o.subarray(40, 48), user), oe), owner: true };
      }
      if (equal(passwordHash(s.r, pw, u.subarray(32, 40), NONE), u, 32)) {
        return { key: unwrap(passwordHash(s.r, pw, u.subarray(40, 48), NONE), ue), owner: false };
      }
    } else {
      // Un document ancien sans mot de passe des autorisations réutilise celui d'ouverture.
      const owner = legacyOwnerKey(s, pw);
      if (owner) return { key: owner, owner: true };
      const user = legacyUserKey(s, pw);
      if (user) return { key: user, owner: false };
    }
  }
  return null;
}

export interface ProtectOptions {
  /** Mot de passe demandé à l'ouverture (vide : le document s'ouvre librement). */
  userPassword: string;
  /** Mot de passe des autorisations (vide : celui d'ouverture donne tous les droits). */
  ownerPassword: string;
  allowed: Iterable<Permission>;
}

/** Nouvelle protection AES 256 (révision 6). */
export function createSecurity(options: ProtectOptions): PdfSecurity {
  const userPw = utf8(normalizePassword(options.userPassword)).slice(0, 127);
  const ownerPw = utf8(normalizePassword(options.ownerPassword || options.userPassword)).slice(0, 127);
  const key = randomBytes(32);
  const wrap = (k: Uint8Array) => cbc(k, ZERO_IV, raw).encrypt(key);

  const userSalt = randomBytes(16);
  const u = concat(passwordHash(6, userPw, userSalt.subarray(0, 8), NONE), userSalt);
  const ue = wrap(passwordHash(6, userPw, userSalt.subarray(8), NONE));
  const ownerSalt = randomBytes(16);
  const o = concat(passwordHash(6, ownerPw, ownerSalt.subarray(0, 8), u), ownerSalt);
  const oe = wrap(passwordHash(6, ownerPw, ownerSalt.subarray(8), u));

  const p = permissionBits(options.allowed);
  // Copie chiffrée des autorisations : « T » (métadonnées chiffrées) et « adb ».
  const block = concat(int32le(p), new Uint8Array([255, 255, 255, 255, 0x54, 0x61, 0x64, 0x62]), randomBytes(4));
  const perms = ecb(key, raw).encrypt(block);
  return {
    v: 5,
    r: 6,
    keyLength: 32,
    p,
    o,
    u,
    oe,
    ue,
    perms,
    encryptMetadata: true,
    streams: "aes256",
    strings: "aes256",
    files: "aes256",
    id0: randomBytes(16),
    key,
  };
}

/** Nom lisible du chiffrement. */
export function cipherName(s: LockedSecurity): string {
  const method = s.streams !== "none" ? s.streams : s.files;
  if (method === "aes256") return "AES 256 bits";
  if (method === "aes128") return "AES 128 bits";
  return `RC4 ${s.keyLength * 8} bits`;
}
