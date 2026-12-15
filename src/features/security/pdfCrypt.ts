/**
 * Déchiffrement d'un PDF entier vers un PDF ordinaire (gardé en mémoire), et écriture chiffrée.
 * pdf-lib ne gère pas la protection : son analyseur et ses structures sont réutilisés, mais les
 * chaînes et les flux passent ici par le chiffrement.
 */
import {
  PDFArray,
  PDFBool,
  PDFCrossRefStream,
  PDFDict,
  PDFHeader,
  PDFHexString,
  PDFInvalidObject,
  PDFName,
  PDFNumber,
  PDFObjectStream,
  PDFObjectStreamParser,
  PDFParser,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFStreamWriter,
  PDFString,
  PDFTrailer,
  PDFXRefStreamParser,
  type PDFContext,
  type PDFObject,
} from "pdf-lib";
import { mayBeEncrypted } from "./detect";
import { authenticate, concat, cryptData, type CryptMethod, type LockedSecurity, type PdfSecurity } from "./security";

const N = (name: string) => PDFName.of(name);

export type DecryptResult =
  /** Le fichier n'est pas protégé. */
  | { status: "plain" }
  | { status: "password"; incorrect: boolean }
  /** Protection que Goliath ne sait pas ouvrir (certificats, module propriétaire…). */
  | { status: "unsupported"; detail: string }
  /** `owner` : ouvert avec tous les droits. */
  | { status: "ok"; bytes: Uint8Array; security: PdfSecurity; owner: boolean };

class UnsupportedSecurityError extends Error {}

// ---------------------------------------------------------------------------------------------
// Dictionnaire /Encrypt
// ---------------------------------------------------------------------------------------------

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

function hexString(bytes: Uint8Array): PDFHexString {
  let out = "";
  for (const b of bytes) out += HEX[b];
  return PDFHexString.of(out);
}

function bytesOf(value: PDFObject | undefined): Uint8Array {
  return value instanceof PDFString || value instanceof PDFHexString ? value.asBytes() : new Uint8Array(0);
}

const numberOf = (value: PDFObject | undefined): number | undefined => (value instanceof PDFNumber ? value.asNumber() : undefined);

function readSecurity(dict: PDFDict, id0: Uint8Array): LockedSecurity {
  const filter = dict.lookup(N("Filter"));
  if (filter !== N("Standard")) throw new UnsupportedSecurityError(filter ? String(filter) : "?");
  const v = numberOf(dict.lookup(N("V"))) ?? 0;
  const r = numberOf(dict.lookup(N("R"))) ?? 0;
  if (![1, 2, 4, 5].includes(v) || r < 2 || r > 6) throw new UnsupportedSecurityError(`V${v} R${r}`);

  const cf = dict.lookup(N("CF"));
  const filterNamed = (name: PDFName) => {
    const found = cf instanceof PDFDict ? cf.lookup(name) : undefined;
    return found instanceof PDFDict ? found : undefined;
  };
  const method = (key: string, fallback: CryptMethod): CryptMethod => {
    if (v < 4) return "rc4";
    const name = dict.lookup(N(key));
    if (!(name instanceof PDFName)) return fallback;
    if (name === N("Identity")) return "none";
    const cfm = filterNamed(name)?.lookup(N("CFM"));
    if (cfm === N("AESV3")) return "aes256";
    if (cfm === N("AESV2")) return "aes128";
    if (cfm === N("V2")) return "rc4";
    if (cfm === N("None")) return "none";
    throw new UnsupportedSecurityError(String(cfm ?? name));
  };
  const streams = method("StmF", "none");
  const strings = method("StrF", "none");
  const files = method("EFF", streams);

  let keyLength = 5;
  if (v === 5) keyLength = 32;
  else if (v === 4) {
    keyLength = 16;
    if (streams === "rc4" || strings === "rc4") {
      // Longueur exprimée en bits ou en octets selon les logiciels.
      const length = numberOf(dict.lookup(N("Length"))) ?? numberOf(filterNamed(N("StdCF"))?.lookup(N("Length"))) ?? 128;
      keyLength = Math.min(16, Math.max(5, length >= 40 ? length >> 3 : length));
    }
  } else if (v === 2) {
    keyLength = Math.min(16, Math.max(5, (numberOf(dict.lookup(N("Length"))) ?? 40) >> 3));
  }
  const metadata = dict.lookup(N("EncryptMetadata"));
  const optional = (key: string) => {
    const value = bytesOf(dict.lookup(N(key)));
    return value.length ? value : undefined;
  };
  return {
    v,
    r,
    keyLength,
    p: (numberOf(dict.lookup(N("P"))) ?? -1) | 0,
    o: bytesOf(dict.lookup(N("O"))),
    u: bytesOf(dict.lookup(N("U"))),
    oe: optional("OE"),
    ue: optional("UE"),
    perms: optional("Perms"),
    encryptMetadata: !(metadata instanceof PDFBool) || metadata.asBoolean(),
    streams,
    strings,
    files,
    id0,
  };
}

const FILTERS: Record<Exclude<CryptMethod, "none">, { cfm: string; length: (s: PdfSecurity) => number }> = {
  rc4: { cfm: "V2", length: (s) => s.keyLength },
  aes128: { cfm: "AESV2", length: () => 16 },
  aes256: { cfm: "AESV3", length: () => 32 },
};

function writeSecurity(context: PDFContext, s: PdfSecurity): PDFDict {
  const dict = context.obj({ Filter: "Standard", V: s.v, R: s.r, Length: s.keyLength * 8, P: s.p });
  for (const [key, value] of [["O", s.o], ["U", s.u], ["OE", s.oe], ["UE", s.ue], ["Perms", s.perms]] as const) {
    if (value) dict.set(N(key), hexString(value));
  }
  if (s.v >= 4) {
    const methods = new Set([s.streams, s.strings, s.files].filter((m) => m !== "none"));
    const cf = context.obj({});
    const nameOf = (method: CryptMethod): PDFName => {
      if (method === "none") return N("Identity");
      const { cfm, length } = FILTERS[method];
      const name = N(methods.size > 1 ? `Std${cfm}` : "StdCF");
      cf.set(name, context.obj({ Type: "CryptFilter", CFM: cfm, AuthEvent: "DocOpen", Length: length(s) }));
      return name;
    };
    dict.set(N("StmF"), nameOf(s.streams));
    dict.set(N("StrF"), nameOf(s.strings));
    if (s.files !== s.streams) dict.set(N("EFF"), nameOf(s.files));
    dict.set(N("CF"), cf);
    if (!s.encryptMetadata) dict.set(N("EncryptMetadata"), PDFBool.False);
  }
  return dict;
}

// ---------------------------------------------------------------------------------------------
// Parcours des objets
// ---------------------------------------------------------------------------------------------

/** Chaîne littérale contenant exactement ces octets. */
function literal(bytes: Uint8Array): PDFString {
  let out = "";
  for (const b of bytes) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += `\\${String.fromCharCode(b)}`;
    else if (b === 0x0d) out += "\\r";
    else if (b === 0x0a) out += "\\n";
    else out += String.fromCharCode(b);
  }
  return PDFString.of(out);
}

type StringMap = (bytes: Uint8Array) => PDFObject;

/** Copie un objet en transformant ses chaînes. Le contenu d'une signature reste toujours en clair. */
function mapStrings(obj: PDFObject, fn: StringMap, context: PDFContext): PDFObject {
  if (obj instanceof PDFString || obj instanceof PDFHexString) return fn(obj.asBytes());
  if (obj instanceof PDFArray) {
    const copy = PDFArray.withContext(context);
    for (const item of obj.asArray()) copy.push(mapStrings(item, fn, context));
    return copy;
  }
  if (obj instanceof PDFDict) {
    const signature = obj.has(N("ByteRange"));
    const copy = PDFDict.withContext(context);
    for (const [key, value] of obj.entries()) {
      copy.set(key, signature && key === N("Contents") ? value : mapStrings(value, fn, context));
    }
    return copy;
  }
  return obj;
}

/** Méthode qui s'applique à un flux, selon son type et ses filtres. */
function streamMethod(dict: PDFDict, s: PdfSecurity): CryptMethod {
  const type = dict.lookup(N("Type"));
  if (type === N("XRef")) return "none";
  if (type === N("Metadata") && !s.encryptMetadata && s.v >= 4) return "none";
  const filter = dict.lookup(N("Filter"));
  if ((filter instanceof PDFArray ? filter.lookup(0) : filter) === N("Crypt")) {
    const parms = dict.lookup(N("DecodeParms"));
    const own = parms instanceof PDFArray ? parms.lookup(0) : parms;
    const name = own instanceof PDFDict ? own.lookup(N("Name")) : undefined;
    if (!name || name === N("Identity")) return "none";
  }
  return type === N("EmbeddedFile") ? s.files : s.streams;
}

// ---------------------------------------------------------------------------------------------
// Lecture
// ---------------------------------------------------------------------------------------------

interface ParsedObject {
  ref: PDFRef;
  object: PDFObject;
  /** Début du flux, quand sa longueur (donnée par un autre objet) n'était pas encore connue. */
  start?: number;
}

/** Membres internes de PDFParser utilisés ici (pdf-lib 1.17.1, dernière version publiée). */
interface ParserInternals {
  context: PDFContext;
  bytes: { offset(): number };
  parseIndirectObjectHeader(): PDFRef;
  skipWhitespaceAndComments(): void;
  parseObject(): PDFObject;
  matchKeyword(keyword: ArrayLike<number>): boolean;
  findEndOfStreamFallback(position: unknown): number;
  parseIndirectObject(): Promise<PDFRef>;
  parseDocument(): Promise<PDFContext>;
}

const ENDOBJ = [...new TextEncoder().encode("endobj")];
const ENDSTREAM = new TextEncoder().encode("endstream");

/** Analyse le fichier sans ouvrir les flux d'objets, encore chiffrés. */
async function parseEncrypted(bytes: Uint8Array): Promise<{ context: PDFContext; objects: ParsedObject[] }> {
  const parser = PDFParser.forBytesWithOptions(bytes) as unknown as ParserInternals;
  const objects: ParsedObject[] = [];
  let start: number | undefined;
  const fallback = parser.findEndOfStreamFallback.bind(parser);
  parser.findEndOfStreamFallback = (position) => {
    start = parser.bytes.offset();
    return fallback(position);
  };
  parser.parseIndirectObject = async () => {
    start = undefined;
    const ref = parser.parseIndirectObjectHeader();
    parser.skipWhitespaceAndComments();
    const object = parser.parseObject();
    parser.skipWhitespaceAndComments();
    parser.matchKeyword(ENDOBJ);
    const type = object instanceof PDFRawStream ? object.dict.get(N("Type")) : undefined;
    if (type === N("XRef")) PDFXRefStreamParser.forStream(object as PDFRawStream).parseIntoContext();
    else {
      if (type !== N("ObjStm")) parser.context.assign(ref, object);
      objects.push({ ref, object, start });
    }
    return ref;
  };
  return { context: await parser.parseDocument(), objects };
}

/** Contenu d'un flux, relu avec sa vraie longueur si elle était donnée par un autre objet. */
function rawContents(entry: ParsedObject, stream: PDFRawStream, file: Uint8Array): Uint8Array {
  if (entry.start === undefined) return stream.contents;
  const length = numberOf(stream.dict.lookup(N("Length")));
  if (length === undefined) return stream.contents;
  const end = entry.start + length;
  let at = end;
  while (at < end + 4 && (file[at] === 0x0d || file[at] === 0x0a || file[at] === 0x20)) at++;
  return ENDSTREAM.every((b, i) => file[at + i] === b) ? file.slice(entry.start, end) : stream.contents;
}

const sameSecurity = (a: LockedSecurity, b: LockedSecurity) =>
  a.r === b.r && a.u.length > 0 && String(a.u) === String(b.u) && String(a.o) === String(b.o);

/** Catalogue rangé dans un flux d'objets et absent du pied de fichier : on le cherche. */
function recoverRoot(context: PDFContext) {
  if (context.lookup(context.trailerInfo.Root) instanceof PDFDict) return;
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (object instanceof PDFDict && object.lookup(N("Type")) === N("Catalog")) context.trailerInfo.Root = ref;
  }
}

/**
 * Déchiffre un PDF. Sans mot de passe, essaie le mot de passe vide : c'est le cas des documents
 * qui s'ouvrent librement mais dont l'impression, la copie ou la modification sont limitées.
 * `known` : protection déjà ouverte (copie que Goliath vient d'écrire), sans mot de passe à saisir.
 */
export async function decryptPdf(bytes: Uint8Array, password?: string, known?: PdfSecurity): Promise<DecryptResult> {
  if (!mayBeEncrypted(bytes)) return { status: "plain" };
  const { context, objects } = await parseEncrypted(bytes);
  const { Encrypt, ID } = context.trailerInfo;
  const dict = context.lookup(Encrypt);
  if (!(dict instanceof PDFDict)) return { status: "plain" };

  const ids = context.lookup(ID);
  let locked: LockedSecurity;
  try {
    locked = readSecurity(dict, ids instanceof PDFArray ? bytesOf(ids.lookup(0)) : new Uint8Array(0));
  } catch (err) {
    if (err instanceof UnsupportedSecurityError) return { status: "unsupported", detail: err.message };
    throw err;
  }
  const access = known && sameSecurity(known, locked) ? { key: known.key, owner: true } : authenticate(locked, password ?? "");
  if (!access) return { status: "password", incorrect: password !== undefined };
  const security: PdfSecurity = { ...locked, key: access.key };

  // Dans l'ordre du fichier : la dernière version d'un objet l'emporte, comme à la lecture.
  for (const entry of objects) {
    const { ref, object } = entry;
    if (ref === Encrypt) continue;
    const { objectNumber: num, generationNumber: gen } = ref;
    const decrypt: StringMap = (data) => literal(cryptData(security, security.strings, num, gen, data, "decrypt"));
    if (!(object instanceof PDFRawStream)) {
      context.assign(ref, mapStrings(object, decrypt, context));
      continue;
    }
    const method = streamMethod(object.dict, security);
    const contents = cryptData(security, method, num, gen, rawContents(entry, object, bytes), "decrypt");
    const plainDict = mapStrings(object.dict, decrypt, context) as PDFDict;
    plainDict.set(N("Length"), PDFNumber.of(contents.length));
    const plain = PDFRawStream.of(plainDict, contents);
    if (object.dict.get(N("Type")) === N("ObjStm")) await PDFObjectStreamParser.forStream(plain).parseIntoContext();
    else context.assign(ref, plain);
  }

  if (Encrypt instanceof PDFRef) context.delete(Encrypt);
  context.trailerInfo.Encrypt = undefined;
  recoverRoot(context);
  const plain = await PDFStreamWriter.forContext(context, Infinity).serializeToBuffer();
  return { status: "ok", bytes: plain, security, owner: access.owner };
}

// ---------------------------------------------------------------------------------------------
// Écriture
// ---------------------------------------------------------------------------------------------

const OBJECTS_PER_STREAM = 50;

function objectBytes(ref: PDFRef, object: PDFObject): Uint8Array {
  const head = new TextEncoder().encode(`${ref.objectNumber} ${ref.generationNumber} obj\n`);
  const tail = new TextEncoder().encode("\nendobj\n\n");
  const size = object.sizeInBytes();
  const out = new Uint8Array(head.length + size + tail.length);
  out.set(head);
  object.copyBytesInto(out, head.length);
  out.set(tail, head.length + size);
  return out;
}

/**
 * Écrit le document en le chiffrant. Même disposition que pdf-lib : objets simples regroupés
 * dans des flux d'objets (chiffrés d'un bloc), table des références en clair.
 */
export async function encryptPdf(bytes: Uint8Array, security: PdfSecurity): Promise<Uint8Array> {
  return writeEncrypted(await PDFParser.forBytesWithOptions(bytes).parseDocument(), security);
}

/** Variante de `encryptPdf` pour un document déjà analysé. */
export function writeEncrypted(context: PDFContext, security: PdfSecurity): Uint8Array {
  const { Root, Info, ID } = context.trailerInfo;
  const catalog = context.lookup(Root);
  if (security.v === 5 && catalog instanceof PDFDict) {
    // AES 256 : extension de PDF 1.7, reprise ensuite par PDF 2.0.
    const known = catalog.lookup(N("Extensions"));
    const extensions = known instanceof PDFDict ? known : context.obj({});
    extensions.set(N("ADBE"), context.obj({ BaseVersion: "1.7", ExtensionLevel: security.r === 6 ? 8 : 3 }));
    catalog.set(N("Extensions"), extensions);
  }

  const parts: Uint8Array[] = [];
  let offset = 0;
  const push = (bytes: Uint8Array) => {
    parts.push(bytes);
    offset += bytes.length;
  };
  const header = PDFHeader.forVersion(1, 7);
  const start = new Uint8Array(header.sizeInBytes() + 2).fill(0x0a);
  header.copyBytesInto(start, 0);
  push(start);

  let next = context.largestObjectNumber + 1;
  const encryptRef = PDFRef.of(next++);
  const ids = context.lookup(ID);
  const changing = ids instanceof PDFArray && ids.size() > 1 ? bytesOf(ids.lookup(1)) : security.id0;
  const trailer = context.obj({ Size: 0, Root, Info, Encrypt: encryptRef });
  // Le premier identifiant entre dans la clé des protections anciennes : il doit rester le même.
  trailer.set(N("ID"), context.obj([hexString(security.id0), hexString(changing)]));
  const xref = PDFCrossRefStream.create(trailer);

  const encryptStrings = (object: PDFObject, { objectNumber, generationNumber }: PDFRef) =>
    mapStrings(object, (data) => hexString(cryptData(security, security.strings, objectNumber, generationNumber, data, "encrypt")), context);
  const pushStream = (ref: PDFRef, stream: PDFStream) => {
    const data = stream.getContents();
    const contents = cryptData(security, streamMethod(stream.dict, security), ref.objectNumber, ref.generationNumber, data, "encrypt");
    const dict = encryptStrings(stream.dict, ref) as PDFDict;
    dict.set(N("Length"), PDFNumber.of(contents.length));
    push(objectBytes(ref, PDFRawStream.of(dict, contents)));
  };

  // Les entrées de la table doivent être ajoutées par numéro d'objet croissant.
  const chunks: { ref: PDFRef; objects: [PDFRef, PDFObject][] }[] = [];
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (object instanceof PDFStream) {
      xref.addUncompressedEntry(ref, offset);
      pushStream(ref, object);
    } else if (ref.generationNumber !== 0 || object instanceof PDFInvalidObject) {
      xref.addUncompressedEntry(ref, offset);
      push(objectBytes(ref, encryptStrings(object, ref)));
    } else {
      let chunk = chunks[chunks.length - 1];
      if (!chunk || chunk.objects.length === OBJECTS_PER_STREAM) {
        chunk = { ref: PDFRef.of(next++), objects: [] };
        chunks.push(chunk);
      }
      xref.addCompressedEntry(ref, chunk.ref, chunk.objects.length);
      chunk.objects.push([ref, object]);
    }
  }
  xref.addUncompressedEntry(encryptRef, offset);
  push(objectBytes(encryptRef, writeSecurity(context, security)));
  for (const chunk of chunks) {
    xref.addUncompressedEntry(chunk.ref, offset);
    pushStream(chunk.ref, PDFObjectStream.withContextAndObjects(context, chunk.objects));
  }

  const xrefRef = PDFRef.of(next++);
  xref.dict.set(N("Size"), PDFNumber.of(next));
  xref.addUncompressedEntry(xrefRef, offset);
  const xrefOffset = offset;
  push(objectBytes(xrefRef, xref));
  const end = PDFTrailer.forLastCrossRefSectionOffset(xrefOffset);
  const tail = new Uint8Array(end.sizeInBytes());
  end.copyBytesInto(tail, 0);
  push(tail);
  return concat(...parts);
}
