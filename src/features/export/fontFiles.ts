/** Polices livrées avec l'application (dossier « pdfjs/standard_fonts »), pour les PDF que Goliath produit. */
export interface FontFiles {
  regular: Uint8Array;
  bold: Uint8Array;
}

let files: Promise<FontFiles> | null = null;

async function load(name: string): Promise<Uint8Array> {
  const url = new URL(`${import.meta.env.BASE_URL}pdfjs/standard_fonts/${name}.ttf`, window.location.href);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Police ${name} introuvable (${response.status}).`);
  return new Uint8Array(await response.arrayBuffer());
}

export function fontFiles(): Promise<FontFiles> {
  files ??= Promise.all([load("LiberationSans-Regular"), load("LiberationSans-Bold")]).then(([regular, bold]) => ({ regular, bold }));
  files.catch(() => (files = null));
  return files;
}
