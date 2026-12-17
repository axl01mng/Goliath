/** Numéros, en-tête, pied de page et filigrane, par-dessus la page affichée. */
import { memo } from "react";
import { rotatedSize } from "../../lib/geometry";
import { useApp } from "../../state/store";
import type { PageModel } from "../../state/types";
import { CSS_FONT } from "../export/text";
import { decorTexts, type DecorPage, type PageDecor } from "./decor";

let context: CanvasRenderingContext2D | null = null;
const widths = new Map<string, number>();

function unitWidth(text: string, bold: boolean): number {
  const key = `${bold ? "b" : "n"}${text}`;
  let width = widths.get(key);
  if (width === undefined) {
    context ??= document.createElement("canvas").getContext("2d");
    if (!context) return text.length * 0.5;
    context.font = `${bold ? "bold " : ""}100px ${CSS_FONT.helvetica}`;
    width = context.measureText(text).width / 100;
    if (widths.size > 4000) widths.clear();
    widths.set(key, width);
  }
  return width;
}

export function DecorSvg({ decor, page }: { decor: PageDecor; page: DecorPage }) {
  return (
    <svg className="decor-layer" viewBox={`0 0 ${page.width} ${page.height}`} preserveAspectRatio="none" aria-hidden="true">
      {decorTexts(decor, page, unitWidth).map((d, i) => (
        <text
          key={i}
          x={d.x}
          y={d.y}
          fontFamily={CSS_FONT.helvetica}
          fontSize={d.size}
          fontWeight={d.bold ? 700 : 400}
          fill={d.color}
          opacity={d.opacity}
          transform={d.angle ? `rotate(${-d.angle} ${d.x} ${d.y})` : undefined}
        >
          {d.text}
        </text>
      ))}
    </svg>
  );
}

export const DecorLayer = memo(function DecorLayer({ tabId, page, pageIndex }: { tabId: string; page: PageModel; pageIndex: number }) {
  const decor = useApp((s) => s.tabs.find((tab) => tab.id === tabId)?.model.decor);
  const total = useApp((s) => s.tabs.find((tab) => tab.id === tabId)?.model.pages.length ?? 0);
  if (!decor) return null;
  const size = rotatedSize(page.width, page.height, page.rotation);
  return <DecorSvg decor={decor} page={{ width: size.w, height: size.h, index: pageIndex, total }} />;
});
