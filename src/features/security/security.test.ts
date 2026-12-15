/**
 * Protection des PDF. Les fichiers chiffrés ici sont relus par PDF.js, une implémentation
 * indépendante de la nôtre, dans toutes les variantes (RC4, AES 128, AES 256).
 */
import { md5 } from "@noble/hashes/legacy.js";
import { PDFArray, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString, decodePDFRawStream } from "pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { makeFormPdf, makePdf, modelFor, pageTexts } from "../../test/pdfFixtures";
import { exportPdf, type ExportInput } from "../export/exportPdf";
import { runJob, type SplitResult } from "../export/jobs";
import { mayBeEncrypted } from "./detect";
import { decryptPdf, encryptPdf, writeEncrypted } from "./pdfCrypt";
import { fromJson, seal, toJson, unseal } from "./vault";
import {
  ALL_PERMISSIONS,
  allows,
  authenticate,
  concat,
  createSecurity,
  isUnrestricted,
  permissionBits,
  rc4,
  type CryptMethod,
  type PdfSecurity,
} from "./security";

const bytesEqual = (a: Uint8Array, b: Uint8Array) => expect(Buffer.from(a).toString("hex")).toBe(Buffer.from(b).toString("hex"));

/** Document riche en chaînes : métadonnées, pièce jointe, formulaire, contenu accentué. */
async function sample(): Promise<PDFDocument> {
  const doc = await PDFDocument.load(await makePdf(3), { updateMetadata: false });
  doc.setTitle("Contrat (confidentiel) \\ été");
  doc.setAuthor("Élodie");
  const form = doc.getForm();
  const field = form.createTextField("nom");
  field.setText("Durand");
  field.addToPage(doc.getPage(0), { x: 40, y: 40, width: 120, height: 20 });
  await doc.attach(new TextEncoder().encode("pièce jointe secrète"), "note.txt", { mimeType: "text/plain" });
  await doc.flush();
  return doc;
}

const PAD = Uint8Array.from(
  "28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a".match(/../g)!,
  (x) => parseInt(x, 16),
);
const pad = (pw: string) => concat(new TextEncoder().encode(pw), PAD).slice(0, 32);

/** Protection ancienne, calculée ici d'après la norme (algorithmes 2 à 5). */
function legacySecurity(v: number, r: number, bits: number, method: CryptMethod, user: string, owner: string, p = -4, encryptMetadata = true): PdfSecurity {
  const n = bits / 8;
  const id0 = Uint8Array.from({ length: 16 }, (_, i) => i * 7 + 1);
  const le = new Uint8Array([p & 255, (p >> 8) & 255, (p >> 16) & 255, (p >> 24) & 255]);
  const rounds = (key: Uint8Array, data: Uint8Array) => {
    let x = rc4(key, data);
    if (r >= 3) for (let i = 1; i < 20; i++) x = rc4(key.map((b) => b ^ i), x);
    return x;
  };
  let h = md5(pad(owner || user));
  if (r >= 3) for (let i = 0; i < 50; i++) h = md5(h);
  const o = rounds(h.slice(0, n), pad(user));
  let k = md5(concat(pad(user), o, le, id0, r >= 4 && !encryptMetadata ? new Uint8Array([255, 255, 255, 255]) : new Uint8Array(0)));
  if (r >= 3) for (let i = 0; i < 50; i++) k = md5(k.slice(0, n));
  const key = k.slice(0, n);
  const u = r === 2 ? rc4(key, PAD) : concat(rounds(key, md5(concat(PAD, id0))), new Uint8Array(16));
  return { v, r, keyLength: n, p, o, u, encryptMetadata, streams: method, strings: method, files: method, id0, key };
}

const open = (bytes: Uint8Array, password?: string) =>
  pdfjs.getDocument({ data: bytes.slice(), password, disableFontFace: true, verbosity: 0 }).promise;

async function readWithPdfjs(bytes: Uint8Array, password?: string) {
  const pdf = await open(bytes, password);
  try {
    const { info } = await pdf.getMetadata();
    const page = await pdf.getPage(1);
    const text = (await page.getTextContent()).items.map((i) => ("str" in i ? i.str : "")).join("");
    const attachments = await pdf.getAttachments();
    const note = [...(attachments?.values() ?? [])][0] as { filename: string; content?: Uint8Array } | undefined;
    const fields = await pdf.getFieldObjects();
    const permissions = await pdf.getPermissions();
    return {
      title: (info as { Title?: string }).Title,
      author: (info as { Author?: string }).Author,
      pages: pdf.numPages,
      text,
      note: note?.filename,
      field: (fields as Map<string, { value?: string }[]> | null)?.get("nom")?.find((f) => f.value !== undefined)?.value,
      permissions,
    };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

const VARIANTS: [string, () => PdfSecurity][] = [
  ["RC4 40 bits (révision 2)", () => legacySecurity(1, 2, 40, "rc4", "ouvrir", "maitre")],
  ["RC4 128 bits (révision 3)", () => legacySecurity(2, 3, 128, "rc4", "ouvrir", "maitre")],
  ["RC4 128 bits (révision 4)", () => legacySecurity(4, 4, 128, "rc4", "ouvrir", "maitre")],
  ["AES 128 bits (révision 4)", () => legacySecurity(4, 4, 128, "aes128", "ouvrir", "maitre")],
  ["AES 128 bits, métadonnées en clair", () => legacySecurity(4, 4, 128, "aes128", "ouvrir", "maitre", -4, false)],
  ["AES 256 bits (révision 6)", () => createSecurity({ userPassword: "ouvrir", ownerPassword: "maitre", allowed: ALL_PERMISSIONS })],
];

describe("chiffrement des PDF", () => {
  for (const [name, make] of VARIANTS) {
    it(`${name} : relu par PDF.js, puis déchiffré à l'identique`, async () => {
      const doc = await sample();
      const security = make();
      const encrypted = writeEncrypted(doc.context, security);

      // Rien de lisible dans le fichier.
      const raw = Buffer.from(encrypted).toString("latin1");
      for (const secret of ["confidentiel", "Durand", "note.txt"]) expect(raw).not.toContain(secret);

      await expect(open(encrypted)).rejects.toMatchObject({ name: "PasswordException" });
      await expect(open(encrypted, "faux")).rejects.toMatchObject({ name: "PasswordException" });
      const seen = await readWithPdfjs(encrypted, "ouvrir");
      expect(seen).toMatchObject({ title: "Contrat (confidentiel) \\ été", author: "Élodie", pages: 3, note: "note.txt", field: "Durand" });
      expect(seen.text).toContain("Page 1");

      expect(await decryptPdf(encrypted)).toEqual({ status: "password", incorrect: false });
      expect(await decryptPdf(encrypted, "faux")).toEqual({ status: "password", incorrect: true });
      const plain = await decryptPdf(encrypted, "ouvrir");
      if (plain.status !== "ok") throw new Error(plain.status);
      expect(plain.owner).toBe(false);
      bytesEqual(plain.security.key, security.key);
      expect(mayBeEncrypted(plain.bytes)).toBe(false);
      expect(await readWithPdfjs(plain.bytes)).toMatchObject({ title: "Contrat (confidentiel) \\ été", note: "note.txt", field: "Durand" });
      expect(await pageTexts(plain.bytes)).toHaveLength(3);

      // Rechiffré avec la même protection : les deux mots de passe restent valables.
      const again = await encryptPdf(plain.bytes, plain.security);
      expect((await readWithPdfjs(again, "ouvrir")).field).toBe("Durand");
      expect((await readWithPdfjs(again, "maitre")).field).toBe("Durand");
      const asOwner = await decryptPdf(again, "maitre");
      expect(asOwner.status === "ok" && asOwner.owner).toBe(true);
    });
  }

  it("crée un fichier AES 256 au dictionnaire conforme", async () => {
    const doc = await sample();
    const encrypted = writeEncrypted(doc.context, createSecurity({ userPassword: "a", ownerPassword: "b", allowed: [] }));
    const raw = Buffer.from(encrypted).toString("latin1");
    expect(raw).toMatch(/\/V 5\s/);
    expect(raw).toMatch(/\/R 6\s/);
    expect(raw).toMatch(/\/CFM \/AESV3/);
    expect(raw.startsWith("%PDF-1.7")).toBe(true);
  });

  it("accepte les mots de passe accentués, quelle que soit leur écriture", async () => {
    const s = createSecurity({ userPassword: "été à Nîmes", ownerPassword: "", allowed: ALL_PERMISSIONS });
    expect(authenticate(s, "été à Nîmes".normalize("NFD"))).not.toBeNull();
    expect(authenticate(s, "été à Nîmes")).not.toBeNull();
    expect(authenticate(s, "ete a Nimes")).toBeNull();
    const encrypted = writeEncrypted((await sample()).context, s);
    expect((await readWithPdfjs(encrypted, "été à Nîmes")).pages).toBe(3);
    // Sans mot de passe des autorisations, celui d'ouverture donne tous les droits.
    expect(authenticate(s, "été à Nîmes")?.owner).toBe(true);
  });

  it("ouvre sans rien demander un document seulement restreint, et signale les limites", async () => {
    const s = createSecurity({ userPassword: "", ownerPassword: "maitre", allowed: ["print", "fill"] });
    const encrypted = writeEncrypted((await sample()).context, s);
    const seen = await readWithPdfjs(encrypted);
    expect(seen.permissions).toContain(pdfjs.PermissionFlag.PRINT);
    expect(seen.permissions).not.toContain(pdfjs.PermissionFlag.COPY);
    expect(seen.permissions).not.toContain(pdfjs.PermissionFlag.MODIFY_CONTENTS);
    const plain = await decryptPdf(encrypted);
    if (plain.status !== "ok") throw new Error(plain.status);
    expect(plain.owner).toBe(false);
    expect(isUnrestricted(plain.security.p)).toBe(false);
    expect(allows(plain.security.p, "print")).toBe(true);
    expect(allows(plain.security.p, "fill")).toBe(true);
    expect(allows(plain.security.p, "copy")).toBe(false);
    expect(authenticate(plain.security, "maitre")?.owner).toBe(true);
    expect(authenticate(plain.security, "autre")).toBeNull();
  });

  it("calcule les autorisations comme la norme", () => {
    expect(permissionBits(ALL_PERMISSIONS)).toBe(-4);
    expect(isUnrestricted(-4)).toBe(true);
    expect(permissionBits([])).toBe(-3392);
    expect(allows(permissionBits(["annotate"]), "fill")).toBe(true);
  });

  it("laisse passer un fichier non protégé", async () => {
    const bytes = await makePdf(1);
    expect(mayBeEncrypted(bytes)).toBe(false);
    expect(await decryptPdf(bytes)).toEqual({ status: "plain" });
  });

  it("relit un flux dont la longueur est donnée par un autre objet et un fichier mis à jour", async () => {
    // Fichier « à l'ancienne » : table des références classique, sans flux d'objets.
    const s = legacySecurity(4, 4, 128, "aes128", "", "maitre");
    const { cryptData } = await import("./security");
    const enc = (num: number, text: string) => cryptData(s, "aes128", num, 0, new TextEncoder().encode(text), "encrypt");
    const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
    const content = enc(4, "BT /F1 12 Tf 20 50 Td (Bonjour) Tj ET");
    const b = (x: string) => new Uint8Array(Buffer.from(x, "latin1"));
    const file = concat(
      b("%PDF-1.6\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"),
      b("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"),
      b("3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R >>\nendobj\n"),
      b("4 0 obj\n<< /Length 5 0 R >>\nstream\n"),
      content,
      b(`\nendstream\nendobj\n5 0 obj\n${content.length}\nendobj\n`),
      b(`6 0 obj\n<< /Title <${hex(enc(6, "Ancien"))}> >>\nendobj\n`),
      b(`7 0 obj\n<< /Filter /Standard /V 4 /R 4 /Length 128 /P -4 /O <${hex(s.o)}> /U <${hex(s.u)}> /CF << /StdCF << /CFM /AESV2 /Length 16 >> >> /StmF /StdCF /StrF /StdCF >>\nendobj\n`),
      // Mise à jour ajoutée à la fin : elle remplace l'objet 6.
      b(`6 0 obj\n<< /Title <${hex(enc(6, "Nouveau"))}> >>\nendobj\n`),
      b(`trailer\n<< /Size 8 /Root 1 0 R /Info 6 0 R /Encrypt 7 0 R /ID [<${hex(s.id0)}> <${hex(s.id0)}>] >>\nstartxref\n0\n%%EOF\n`),
    );
    const plain = await decryptPdf(file);
    if (plain.status !== "ok") throw new Error(plain.status);
    const doc = await PDFDocument.load(plain.bytes);
    expect(doc.getTitle()).toBe("Nouveau");
    const stream = doc.context.lookup(doc.getPage(0).node.get(PDFName.of("Contents")));
    const data = decodePDFRawStream(stream as PDFRawStream).decode();
    expect(new TextDecoder().decode(data)).toBe("BT /F1 12 Tf 20 50 Td (Bonjour) Tj ET");
  });

  it("garde en clair le contenu d'une signature, comme l'exige la norme", async () => {
    const doc = await PDFDocument.load(await makePdf(1), { updateMetadata: false });
    const sig = doc.context.obj({ Type: "Sig", ByteRange: [0, 1, 2, 3] });
    sig.set(PDFName.of("Contents"), PDFHexString.of("c0ffee"));
    sig.set(PDFName.of("Reason"), PDFHexString.fromText("Motif privé"));
    doc.catalog.set(PDFName.of("Perms"), doc.context.obj([doc.context.register(sig)]));
    const s = createSecurity({ userPassword: "x", ownerPassword: "", allowed: ALL_PERMISSIONS });
    const plain = await decryptPdf(writeEncrypted(doc.context, s), "x");
    if (plain.status !== "ok") throw new Error(plain.status);
    const back = await PDFDocument.load(plain.bytes);
    const dict = (back.catalog.lookup(PDFName.of("Perms")) as PDFArray).lookup(0) as typeof sig;
    expect(String(dict.get(PDFName.of("Contents")))).toBe("<c0ffee>");
    expect((dict.get(PDFName.of("Reason")) as PDFString).decodeText()).toBe("Motif privé");
  });

  it("signale une protection par certificat au lieu de planter", async () => {
    const text = "%PDF-1.6\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n3 0 obj\n<< /Filter /Adobe.PubSec /V 4 >>\nendobj\ntrailer\n<< /Root 1 0 R /Encrypt 3 0 R >>\nstartxref\n0\n%%EOF\n";
    expect((await decryptPdf(new TextEncoder().encode(text), "x")).status).toBe("unsupported");
  });
});

describe("enregistrement d'un document protégé", () => {
  const protect = () => createSecurity({ userPassword: "ouvrir", ownerPassword: "maitre", allowed: ["print", "fill"] });

  async function input(bytes: Uint8Array, security: PdfSecurity | null): Promise<ExportInput> {
    const model = await modelFor(bytes);
    return { sources: { base: bytes }, baseKey: "base", model: { ...model, security }, assets: {}, options: { flatten: false } };
  }

  it("garde la protection, les limites et les valeurs saisies", async () => {
    const base = await input(await makeFormPdf(), protect());
    const { bytes, warnings } = await exportPdf({ ...base, model: { ...base.model, formValues: { nom: "Élodie", accord: true } } });
    expect(warnings).toEqual([]);
    await expect(open(bytes)).rejects.toMatchObject({ name: "PasswordException" });
    const seen = await readWithPdfjs(bytes, "ouvrir");
    expect(seen).toMatchObject({ pages: 2, field: "Élodie" });
    expect(seen.permissions).not.toContain(pdfjs.PermissionFlag.COPY);
  });

  it("n'écrit un fichier ordinaire que si la protection est retirée ou pour un usage interne", async () => {
    const source = await makePdf(2);
    const removed = await exportPdf(await input(source, null));
    expect(await decryptPdf(removed.bytes)).toEqual({ status: "plain" });
    const internal = await input(source, protect());
    const plain = await exportPdf({ ...internal, options: { flatten: true, plain: true } });
    expect(await decryptPdf(plain.bytes)).toEqual({ status: "plain" });
  });

  it("protège aussi chaque partie d'un document découpé", async () => {
    const { result } = await runJob({ op: "split", input: await input(await makePdf(3), protect()), groups: [[0], [1, 2]] });
    const { files } = result as SplitResult;
    expect(files).toHaveLength(2);
    for (const [i, file] of files.entries()) {
      await expect(open(file)).rejects.toMatchObject({ name: "PasswordException" });
      expect((await readWithPdfjs(file, "ouvrir")).pages).toBe(i + 1);
    }
  });

  it("n'inscrit jamais la clé ni les mots de passe dans le fichier", async () => {
    const security = protect();
    const { bytes } = await exportPdf(await input(await makePdf(1), security));
    const hex = Buffer.from(bytes).toString("hex");
    expect(hex).not.toContain(Buffer.from(security.key).toString("hex"));
    const text = Buffer.from(bytes).toString("latin1");
    for (const secret of ["ouvrir", "maitre", Buffer.from(security.key).toString("hex")]) expect(text).not.toContain(secret);
  });
});

describe("coffre des sauvegardes automatiques", () => {
  const { key } = createSecurity({ userPassword: "x", ownerPassword: "", allowed: [] });
  const data = new TextEncoder().encode("contenu confidentiel");

  it("rend le contenu illisible, et le restitue avec la clé", async () => {
    const sealed = await seal(key, data);
    expect(Buffer.from(sealed).toString("latin1")).not.toContain("confidentiel");
    bytesEqual(await unseal(key, sealed), data);
    const other = key.slice();
    other[0] ^= 1;
    await expect(unseal(other, sealed)).rejects.toThrow();
    sealed[sealed.length - 1] ^= 1;
    await expect(unseal(key, sealed)).rejects.toThrow();
  });

  it("conserve la protection d'un document en JSON", () => {
    const security = createSecurity({ userPassword: "x", ownerPassword: "y", allowed: ["print"] });
    const { key: _key, ...locked } = security;
    void _key;
    const back = fromJson<typeof locked>(toJson(locked));
    expect(back).toEqual(locked);
    expect(authenticate(back, "y")?.owner).toBe(true);
  });
});
