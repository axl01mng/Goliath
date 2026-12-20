/**
 * Une page : rendu PDF.js (dans un worker, double tampon), couche de texte sélectionnable,
 * résultats de recherche, annotations et champs de formulaire.
 */
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { CSS_UNITS } from "../../lib/geometry";
import { customLayerConfig, getPageText, getPdfPage } from "../../state/registry";
import { useApp } from "../../state/store";
import { equationsKey } from "../math/textItems";
import type { PageModel, Tool } from "../../state/types";
import { AnnotationLayer } from "../annotations/AnnotationLayer";
import { DecorLayer } from "../decor/DecorLayer";
import { FillLayer } from "../fill/FillLayer";
import { isFormTool } from "../forms/fields";
import { FormLayer } from "../forms/FormLayer";
import { fieldRenderMode } from "../forms/forms";
import { QuizLayer } from "../revision/QuizLayer";
import type { PageBox } from "./layout";
import { LinkLayer } from "./LinkLayer";
import { RenderingCancelledException, TextLayer } from "./pdfjs";

/** Limite de pixels d'un canevas (au-delà, la netteté est réduite plutôt que la mémoire). */
const MAX_CANVAS_PIXELS = 16_777_216;
/** Outils qui se servent de la sélection de texte. */
const TEXT_TOOLS: Tool[] = ["select", "highlight", "underline", "strikeout", "replace", "redact"];

function releaseCanvas(canvas: HTMLCanvasElement | null | undefined) {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    /* canevas transféré au worker de rendu : libéré avec lui */
  }
  canvas.remove();
}

/** Dessine la page dans un canevas ; l'ancien reste affiché (étiré) jusqu'au nouveau rendu. */
function usePageCanvas(
  holder: React.RefObject<HTMLDivElement | null>,
  tabId: string,
  page: PageModel,
  zoom: number,
  onRendered?: () => void,
) {
  const firstRender = useRef(true);
  const layersVersion = useApp((s) => s.layersVersion);
  // Champs du fichier que Goliath affiche lui-même.
  const taken = useApp((s) => s.tabs.find((tab) => tab.id === tabId)?.model.takenFields);
  useEffect(() => {
    if (page.kind !== "pdf" || !page.source) return;
    let cancelled = false;
    let task: { cancel(): void; promise: Promise<void> } | null = null;
    const delay = firstRender.current ? 0 : 140;
    const timer = setTimeout(async () => {
      try {
        const pdfPage = await getPdfPage(tabId, page.source!, page.index);
        if (cancelled) return;
        const viewport = pdfPage.getViewport({ scale: zoom * CSS_UNITS, rotation: (pdfPage.rotate + page.rotation) % 360 });
        const dpr = window.devicePixelRatio || 1;
        let output = dpr;
        if (viewport.width * viewport.height * dpr * dpr > MAX_CANVAS_PIXELS) {
          output = Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height));
        }
        const canvas = document.createElement("canvas");
        canvas.className = "page-canvas";
        canvas.setAttribute("aria-hidden", "true");
        canvas.width = Math.max(1, Math.floor(viewport.width * output));
        canvas.height = Math.max(1, Math.floor(viewport.height * output));
        task = pdfPage.render({
          canvas,
          viewport,
          transform: output !== 1 ? [output, 0, 0, output, 0, 0] : undefined,
          annotationMode: fieldRenderMode(tabId, page.source!, taken),
          optionalContentConfigPromise: customLayerConfig(tabId, page.source!),
        });
        try {
          await task.promise;
        } catch (err) {
          releaseCanvas(canvas);
          if (!(err instanceof RenderingCancelledException) && !cancelled) console.warn("Rendu de page impossible", err);
          return;
        }
        if (cancelled || !holder.current) {
          releaseCanvas(canvas);
          return;
        }
        const previous = holder.current.querySelectorAll("canvas.page-canvas");
        holder.current.prepend(canvas);
        previous.forEach((c) => releaseCanvas(c as HTMLCanvasElement));
        firstRender.current = false;
        onRendered?.();
      } catch (err) {
        if (!cancelled) console.warn("Page indisponible", err);
      }
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      task?.cancel();
    };
  }, [holder, tabId, page.kind, page.source, page.index, page.rotation, zoom, onRendered, layersVersion, taken]);

  // Libère le canevas et les ressources PDF.js quand la page sort de la zone visible.
  useEffect(() => {
    const el = holder.current;
    return () => {
      el?.querySelectorAll("canvas.page-canvas").forEach((c) => releaseCanvas(c as HTMLCanvasElement));
      if (page.kind === "pdf" && page.source) {
        void getPdfPage(tabId, page.source, page.index)
          .then((p) => p.cleanup())
          .catch(() => undefined);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

interface TextLayerProps {
  tabId: string;
  page: PageModel;
  pageIndex: number;
  zoom: number;
  selectable: boolean;
  pageRef: React.RefObject<HTMLDivElement | null>;
}

/** Couche de texte (sélection, copie) et surlignage des résultats de recherche. */
function TextLayerView({ tabId, page, pageIndex, zoom, selectable, pageRef }: TextLayerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [divs, setDivs] = useState<HTMLElement[] | null>(null);
  const matches = useApp((s) => s.search.matches);
  const current = useApp((s) => s.search.current);
  const revealToken = useApp((s) => s.search.revealToken);
  const searchOpen = useApp((s) => s.search.open);
  const equations = useApp((s) => equationsKey(s.tabs.find((x) => x.id === tabId)?.model.annotations, page.id));
  const [hits, setHits] = useState<{ left: number; top: number; width: number; height: number; current: boolean }[]>([]);
  const hitsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = ref.current;
    if (!container || page.kind !== "pdf" || !page.source) return;
    let cancelled = false;
    let layer: InstanceType<typeof TextLayer> | null = null;
    const timer = setTimeout(async () => {
      try {
        const [pdfPage, content] = await Promise.all([
          getPdfPage(tabId, page.source!, page.index),
          getPageText(tabId, page, useApp.getState().tabs.find((x) => x.id === tabId)?.model.annotations),
        ]);
        if (cancelled) return;
        const viewport = pdfPage.getViewport({ scale: zoom * CSS_UNITS, rotation: (pdfPage.rotate + page.rotation) % 360 });
        container.replaceChildren();
        container.style.setProperty("--total-scale-factor", String(viewport.scale));
        container.style.setProperty("--scale-round-x", "1px");
        container.style.setProperty("--scale-round-y", "1px");
        layer = new TextLayer({ textContentSource: content, container, viewport });
        await layer.render();
        if (cancelled) return;
        const end = document.createElement("div");
        end.className = "endOfContent";
        container.append(end);
        const textDivs = layer.textDivs as HTMLElement[];
        // Police PDF de chaque élément (outil « Modifier le texte » : gras, italique, famille).
        content.items.forEach((item, i) => {
          if ("fontName" in item && textDivs[i]) textDivs[i].dataset.font = item.fontName;
        });
        setDivs(textDivs);
      } catch (err) {
        if (!cancelled && (err as Error)?.name !== "AbortException") console.warn("Couche de texte indisponible", err);
      }
    }, 80);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      layer?.cancel();
      setDivs(null);
    };
    // equations : le texte des équations posées sur la page en fait partie.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId, page.kind, page.source, page.index, page.rotation, page.ocr, zoom, equations]);

  // Améliore la sélection (comme la visionneuse de PDF.js) : la fin de contenu suit le pointeur.
  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    const down = () => container.classList.add("selecting");
    const up = () => container.classList.remove("selecting");
    container.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    return () => {
      container.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
    };
  }, []);

  // Rectangles des résultats de cette page.
  useLayoutEffect(() => {
    const pageEl = pageRef.current;
    if (!divs || !pageEl || !searchOpen) {
      setHits([]);
      return;
    }
    const pageRect = pageEl.getBoundingClientRect();
    const out: typeof hits = [];
    matches.forEach((m, index) => {
      if (m.page !== pageIndex) return;
      for (let item = m.start[0]; item <= m.end[0]; item++) {
        const div = divs[item];
        const node = div?.firstChild;
        if (!node || node.nodeType !== Node.TEXT_NODE) continue;
        const length = node.textContent?.length ?? 0;
        const from = item === m.start[0] ? m.start[1] : 0;
        const to = item === m.end[0] ? m.end[1] : length;
        if (to <= from) continue;
        const range = document.createRange();
        try {
          range.setStart(node, Math.min(from, length));
          range.setEnd(node, Math.min(to, length));
        } catch {
          continue;
        }
        for (const r of range.getClientRects()) {
          out.push({ left: r.left - pageRect.left, top: r.top - pageRect.top, width: r.width, height: r.height, current: index === current });
        }
      }
    });
    setHits(out);
  }, [divs, matches, current, pageIndex, searchOpen, pageRef, zoom]);

  // Fait défiler jusqu'au résultat courant.
  useEffect(() => {
    if (!hits.some((h) => h.current)) return;
    hitsRef.current?.querySelector(".search-hit.current")?.scrollIntoView({ block: "center", inline: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealToken, hits.length > 0]);

  return (
    <>
      <div ref={ref} className={`textLayer${selectable ? "" : " no-select"}`} />
      <div ref={hitsRef} aria-hidden="true">
        {hits.map((h, i) => (
          <div key={i} className={`search-hit${h.current ? " current" : ""}`} style={{ left: h.left, top: h.top, width: h.width, height: h.height }} />
        ))}
      </div>
    </>
  );
}

interface PageViewProps {
  tabId: string;
  page: PageModel;
  pageIndex: number;
  box: PageBox;
  zoom: number;
  /** Faux en mode présentation : affichage seul. */
  interactive?: boolean;
  /** Afficher les champs de formulaire (pas sur les doublons d'une page). */
  showForms?: boolean;
  style?: React.CSSProperties;
  className?: string;
}

export const PageView = memo(function PageView({ tabId, page, pageIndex, box, zoom, interactive = true, showForms = true, style, className }: PageViewProps) {
  const t = useT();
  const pageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const tool = useApp((s) => s.tool);
  usePageCanvas(canvasRef, tabId, page, zoom);
  const selectable = interactive && TEXT_TOOLS.includes(tool);

  return (
    <div
      ref={pageRef}
      className={`page ${className ?? ""}`}
      data-page-index={pageIndex}
      role="region"
      aria-label={t("sidebar.pageN", { n: pageIndex + 1 })}
      style={{ top: box.top, left: box.left, width: box.width, height: box.height, ...style }}
    >
      <div ref={canvasRef} className="absolute inset-0" />
      {page.kind === "pdf" && (
        <TextLayerView tabId={tabId} page={page} pageIndex={pageIndex} zoom={zoom} selectable={selectable} pageRef={pageRef} />
      )}
      <DecorLayer tabId={tabId} page={page} pageIndex={pageIndex} />
      {interactive && page.kind === "pdf" && <LinkLayer tabId={tabId} page={page} zoom={zoom} active={tool === "select" || tool === "hand"} />}
      <AnnotationLayer tabId={tabId} page={page} zoom={zoom} width={box.width} height={box.height} pageRef={pageRef} interactive={interactive} fileFields={showForms && page.kind === "pdf"} />
      {interactive && !isFormTool(tool) && <FormLayer tabId={tabId} page={page} zoom={zoom} active={tool === "select"} fromFile={showForms && page.kind === "pdf"} />}
      {interactive && tool === "fillBlank" && <FillLayer tabId={tabId} page={page} zoom={zoom} />}
      <QuizLayer tabId={tabId} page={page} zoom={zoom} />
    </div>
  );
});
