/**
 * Liens d'une page (annotations « Link » du PDF) : zones cliquables au-dessus du texte.
 */
import { memo, useEffect, useState } from "react";
import { useT } from "../../i18n";
import { CSS_UNITS } from "../../lib/geometry";
import { getPdfPage } from "../../state/registry";
import type { PageModel } from "../../state/types";
import { resolveDestination, type PdfDest } from "./destinations";
import { openExternalLink } from "./links";
import { goToPage, navigateHistory, stepPages } from "./viewerEvents";

interface PageLink {
  left: number;
  top: number;
  width: number;
  height: number;
  url?: string;
  dest?: PdfDest;
  action?: string;
}

interface LinkData {
  subtype?: string;
  rect: number[];
  url?: string;
  unsafeUrl?: string;
  dest?: PdfDest;
  action?: string;
}

async function follow(tabId: string, sourceKey: string, link: PageLink) {
  if (link.dest) {
    const target = await resolveDestination(tabId, sourceKey, link.dest).catch(() => null);
    if (target) goToPage({ tabId, ...target, record: true });
    return;
  }
  if (link.url) {
    openExternalLink(link.url);
    return;
  }
  switch (link.action) {
    case "NextPage":
      stepPages(tabId, 1);
      break;
    case "PrevPage":
      stepPages(tabId, -1);
      break;
    case "FirstPage":
      stepPages(tabId, "first");
      break;
    case "LastPage":
      stepPages(tabId, "last");
      break;
    case "GoBack":
      navigateHistory(tabId, -1);
      break;
    case "GoForward":
      navigateHistory(tabId, 1);
      break;
    case "Print":
    case "Find": {
      const { runCommand } = await import("../system/commands");
      runCommand(link.action === "Print" ? "print" : "find");
      break;
    }
  }
}

export const LinkLayer = memo(function LinkLayer({ tabId, page, zoom, active }: { tabId: string; page: PageModel; zoom: number; active: boolean }) {
  const t = useT();
  const [links, setLinks] = useState<PageLink[]>([]);

  useEffect(() => {
    if (page.kind !== "pdf" || !page.source) {
      setLinks([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const pdfPage = await getPdfPage(tabId, page.source!, page.index);
        const annotations = (await pdfPage.getAnnotations({ intent: "display" })) as LinkData[];
        if (cancelled) return;
        const viewport = pdfPage.getViewport({ scale: zoom * CSS_UNITS, rotation: (pdfPage.rotate + page.rotation) % 360 });
        const out: PageLink[] = [];
        for (const a of annotations) {
          if (a.subtype !== "Link" || !Array.isArray(a.rect)) continue;
          const url = a.url ?? a.unsafeUrl;
          if (!url && !a.dest && !a.action) continue;
          const [x0, y0] = viewport.convertToViewportPoint(a.rect[0], a.rect[1]) as number[];
          const [x1, y1] = viewport.convertToViewportPoint(a.rect[2], a.rect[3]) as number[];
          const left = Math.min(x0, x1);
          const top = Math.min(y0, y1);
          const width = Math.abs(x1 - x0);
          const height = Math.abs(y1 - y0);
          if (width < 1 || height < 1) continue;
          out.push({ left, top, width, height, url: url || undefined, dest: a.dest, action: a.action });
        }
        setLinks(out);
      } catch {
        /* liens indisponibles : la page reste lisible */
      }
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tabId, page.kind, page.source, page.index, page.rotation, zoom]);

  if (links.length === 0) return null;
  return (
    <div className="link-layer" aria-label={t("link.layer")}>
      {links.map((link, i) => {
        const label = link.url ? t("link.external", { url: link.url }) : t("link.internal");
        return (
          <button
            key={i}
            type="button"
            className="page-link"
            tabIndex={active ? 0 : -1}
            aria-label={label}
            title={link.url ?? undefined}
            style={{ left: link.left, top: link.top, width: link.width, height: link.height, pointerEvents: active ? "auto" : "none" }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void follow(tabId, page.source!, link);
            }}
          />
        );
      })}
    </div>
  );
});
