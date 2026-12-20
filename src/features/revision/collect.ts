/** Rassemble les passages surlignés d'un document : ceux de Goliath, et ceux d'autres logiciels. */
import { displayRectToBase, unionRects } from "../../lib/geometry";
import { rgbToHex } from "../../lib/color";
import { getPageText, getPdfPage } from "../../state/registry";
import type { MarkupAnnotation, PageModel, Rect, Tab } from "../../state/types";
import { invert, pageMatrix, rectToPdf, type Matrix } from "../export/coords";
import { AnnotationMode } from "../viewer/pdfjs";
import type { PageView } from "../easyread/blocks";
import { passageText, zoneOrder, type CharWidth, type FontPiece, type PassageText } from "./passages";

export interface Passage {
  id: string;
  pageId: string;
  pageIndex: number;
  /** Rang de lecture dans la page. */
  order: number;
  color: string;
  underline: boolean;
  /** Zones couvertes, dans l'espace de base de la page. */
  rects: Rect[];
  /** Vide pour une zone sans texte (schéma, page numérisée) : la fiche en reprend l'image. */
  text: string;
  sentence: PassageText["sentence"];
  note: string;
}

type Markup = Pick<MarkupAnnotation, "id" | "type" | "rects" | "color" | "text" | "comment">;

/** Surlignage lu dans le fichier par PDF.js. */
interface FileMarkup {
  id: string;
  subtype?: string;
  rect?: number[];
  quadPoints?: ArrayLike<number> | null;
  color?: ArrayLike<number> | null;
  contentsObj?: { str?: string };
}

const widths = new Map<string, number>();
let context: CanvasRenderingContext2D | null = null;

/** Au-delà, le texte retenu avec un surlignage est coupé : il ne dit plus où le passage finit. */
const SAID_MAX = 2000;

/** Largeur d'un caractère dans une police chargée par la page. */
function screenWidth(ch: string, family: string): number {
  const key = `${family}|${ch}`;
  let width = widths.get(key);
  if (width === undefined) {
    context ??= document.createElement("canvas").getContext("2d");
    if (!context) return 1;
    context.font = `100px ${family}`;
    width = context.measureText(ch).width;
    widths.set(key, width);
  }
  return width;
}

/** Rectangles de base d'un surlignage du fichier (un par ligne). */
function fileRects(a: FileMarkup, toBase: Matrix): Rect[] {
  const boxes: number[][] = [];
  const q = a.quadPoints;
  for (let i = 0; q && i + 7 < q.length; i += 8) {
    const xs = [q[i], q[i + 2], q[i + 4], q[i + 6]];
    const ys = [q[i + 1], q[i + 3], q[i + 5], q[i + 7]];
    boxes.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
  }
  if (!boxes.length && a.rect) boxes.push(a.rect);
  return boxes.map(([x0, y0, x1, y1]) => {
    const [left, top, right, bottom] = rectToPdf(toBase, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    return { x: left, y: top, w: right - left, h: bottom - top };
  });
}

async function fileMarkups(tabId: string, page: PageModel, toBase: Matrix): Promise<Markup[]> {
  if (page.kind !== "pdf" || !page.source) return [];
  const pdfPage = await getPdfPage(tabId, page.source, page.index);
  const all = (await pdfPage.getAnnotations({ intent: "display" })) as FileMarkup[];
  return all
    .filter((a) => a.subtype === "Highlight" || a.subtype === "Underline")
    .map((a) => ({
      id: `${page.id}/${a.id}`,
      type: a.subtype === "Underline" ? "underline" : "highlight",
      rects: fileRects(a, toBase),
      color: a.color ? rgbToHex(a.color[0], a.color[1], a.color[2]) : "#fde047",
      comment: a.contentsObj?.str,
    }));
}

/** Passages surlignés ou soulignés, dans l'ordre de lecture. */
export async function collectPassages(tab: Tab): Promise<Passage[]> {
  const { pages, annotations } = tab.model;
  const out: Passage[] = [];
  const loaded = new Set([...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family));
  for (const [pageIndex, page] of pages.entries()) {
    const toBase = invert(pageMatrix(page));
    const own = annotations.filter((a): a is MarkupAnnotation => (a.type === "highlight" || a.type === "underline") && a.pageId === page.id);
    let marks: Markup[] = own;
    let pieces: FontPiece[] = [];
    let families: Record<string, { fontFamily?: string }> = {};
    try {
      marks = [...own, ...(await fileMarkups(tab.id, page, toBase))];
      if (!marks.length) continue;
      const content = await getPageText(tab.id, page, tab.model.annotations);
      pieces = content.items as FontPiece[];
      families = content.styles;
    } catch (err) {
      console.warn("Page illisible pour la fiche de révision", err);
    }
    // Les zones de Goliath suivent la couche de texte, donc sa police de remplacement ; celles d'un
    // autre logiciel suivent la vraie police du PDF, quand elle est chargée.
    const onScreen: CharWidth = (ch, font) => screenWidth(ch, (font && families[font]?.fontFamily) || "sans-serif");
    const inFile: CharWidth = (ch, font) => (font && loaded.has(font) ? screenWidth(ch, `"${font}"`) : onScreen(ch, font));
    const mine = new Set(own.map((a) => a.id));
    const found: Passage[] = [];
    for (const a of marks) {
      const zone = unionRects(a.rects);
      if (!zone) continue;
      const said = a.text && a.text.length < SAID_MAX ? a.text : undefined;
      const read = passageText(pieces, a.rects, toBase, mine.has(a.id) ? onScreen : inFile, page.view as PageView, said);
      const text = read?.text ?? a.text?.trim() ?? "";
      // Page vierge ajoutée : il n'y a ni texte ni image à reprendre.
      if (!text && page.kind !== "pdf") continue;
      found.push({
        id: a.id,
        pageId: page.id,
        pageIndex,
        order: read?.order ?? zoneOrder(pieces, zone, toBase),
        color: a.color.toLowerCase(),
        underline: a.type === "underline",
        rects: a.rects,
        text,
        sentence: read?.sentence ?? null,
        note: a.comment?.trim() ?? "",
      });
    }
    out.push(...found.sort((a, b) => a.order - b.order));
  }
  return out;
}

export interface ZoneImage {
  jpeg: Uint8Array;
  /** Taille sur la page, en points. */
  width: number;
  height: number;
}

/** Image d'une zone surlignée sans texte (schéma, page numérisée), telle qu'elle est affichée. */
export async function zoneImage(tab: Tab, passage: Passage): Promise<ZoneImage | null> {
  const page = tab.model.pages.find((p) => p.id === passage.pageId);
  const zone = unionRects(passage.rects);
  if (!page?.source || !zone) return null;
  const pdfPage = await getPdfPage(tab.id, page.source, page.index);
  const turned = page.rotation === 90 || page.rotation === 270;
  const [W, H] = turned ? [page.height, page.width] : [page.width, page.height];
  // Passage inverse : de la page telle qu'elle est tournée à l'écran.
  const back = ((360 - page.rotation) % 360) as PageModel["rotation"];
  const shown = displayRectToBase(zone, W, H, back);
  const x = Math.max(0, shown.x);
  const y = Math.max(0, shown.y);
  const w = Math.min(W, shown.x + shown.w) - x;
  const h = Math.min(H, shown.y + shown.h) - y;
  if (w < 4 || h < 4) return null;
  const scale = Math.min(200 / 72, 1800 / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const viewport = pdfPage.getViewport({ scale, rotation: (pdfPage.rotate + page.rotation) % 360 });
  await pdfPage.render({ canvas: null, canvasContext: ctx, viewport, transform: [1, 0, 0, 1, -x * scale, -y * scale], annotationMode: AnnotationMode.DISABLE }).promise;
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  canvas.width = 0;
  return blob && { jpeg: new Uint8Array(await blob.arrayBuffer()), width: w, height: h };
}
