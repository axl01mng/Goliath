/**
 * Affichage des annotations dans l'espace de base de la page (points, Y vers le bas). Le rendu
 * reproduit celui de l'export (painter.ts) : épaisseurs, positions et polices identiques.
 */
import { memo, type CSSProperties } from "react";
import { arrowHead, smoothPathD } from "../../lib/geometry";
import { assetUrl } from "../../lib/image";
import { getAsset } from "../../state/registry";
import type { Annotation, NoteAnnotation, TextAnnotation } from "../../state/types";
import { CSS_FONT, TEXT_PADDING } from "../export/text";
import { NOTE_SIZE } from "./geometry";

export const NotePath = memo(function NotePath({ a }: { a: NoteAnnotation }) {
  const { x, y } = a.at;
  const s = NOTE_SIZE;
  const d = `M${x + 2} ${y + 2}H${x + s - 2}V${y + s - 6}H${x + s - 8}L${x + 5} ${y + s - 1}L${x + 6} ${y + s - 6}H${x + 2}Z`;
  return (
    <g>
      <path d={d} fill={a.color} stroke="rgba(0,0,0,0.45)" strokeWidth={1} strokeLinejoin="round" />
      <path
        d={`M${x + 5} ${y + 6.5}H${x + s - 5}M${x + 5} ${y + 10}H${x + s - 5}M${x + 5} ${y + 13.5}H${x + s - 9}`}
        stroke="rgba(0,0,0,0.5)"
        strokeWidth={1.2}
      />
    </g>
  );
});

/** Forme SVG d'une annotation (tout sauf le texte libre). */
export const AnnotationShape = memo(function AnnotationShape({ a, tabId }: { a: Annotation; tabId: string }) {
  switch (a.type) {
    case "highlight":
      return (
        <g style={{ mixBlendMode: "multiply" }} opacity={a.opacity}>
          {a.rects.map((r, i) => (
            <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill={a.color} />
          ))}
        </g>
      );
    case "underline":
    case "strikeout":
      return (
        <g stroke={a.color} opacity={a.opacity}>
          {a.rects.map((r, i) => {
            const lw = Math.max(0.75, r.h * 0.075);
            const y = a.type === "underline" ? r.y + r.h - lw / 2 - r.h * 0.04 : r.y + r.h * 0.55;
            return <line key={i} x1={r.x} x2={r.x + r.w} y1={y} y2={y} strokeWidth={lw} />;
          })}
        </g>
      );
    case "ink":
      return (
        <g fill="none" stroke={a.color} strokeWidth={a.width} strokeLinecap="round" strokeLinejoin="round" opacity={a.opacity}>
          {a.paths.map((p, i) => (
            <path key={i} d={p.length === 1 ? `M${p[0].x} ${p[0].y}h0.01` : smoothPathD(p)} />
          ))}
        </g>
      );
    case "rect":
      return (
        <rect
          x={a.rect.x}
          y={a.rect.y}
          width={a.rect.w}
          height={a.rect.h}
          fill={a.fill ?? "none"}
          stroke={a.color}
          strokeWidth={a.width}
          opacity={a.opacity}
        />
      );
    case "ellipse":
      return (
        <ellipse
          cx={a.rect.x + a.rect.w / 2}
          cy={a.rect.y + a.rect.h / 2}
          rx={a.rect.w / 2}
          ry={a.rect.h / 2}
          fill={a.fill ?? "none"}
          stroke={a.color}
          strokeWidth={a.width}
          opacity={a.opacity}
        />
      );
    case "arrow": {
      const [l, tip, r] = arrowHead(a.from, a.to, a.width);
      const back = { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 };
      return (
        <g stroke={a.color} fill={a.color} strokeWidth={a.width} strokeLinecap="round" strokeLinejoin="round" opacity={a.opacity}>
          <line x1={a.from.x} y1={a.from.y} x2={back.x} y2={back.y} />
          <polygon points={`${l.x},${l.y} ${tip.x},${tip.y} ${r.x},${r.y}`} />
        </g>
      );
    }
    case "note":
      return <NotePath a={a} />;
    case "image": {
      const asset = getAsset(tabId, a.assetId);
      const cx = a.rect.x + a.rect.w / 2;
      const cy = a.rect.y + a.rect.h / 2;
      if (!asset) {
        return (
          <rect x={a.rect.x} y={a.rect.y} width={a.rect.w} height={a.rect.h} fill="none" stroke="#9ca3af" strokeDasharray="4 3" transform={`rotate(${a.rotation} ${cx} ${cy})`} />
        );
      }
      return (
        <image
          href={assetUrl(asset)}
          x={a.rect.x}
          y={a.rect.y}
          width={a.rect.w}
          height={a.rect.h}
          preserveAspectRatio="none"
          opacity={a.opacity}
          transform={a.rotation ? `rotate(${a.rotation} ${cx} ${cy})` : undefined}
        />
      );
    }
    case "text":
      return null;
  }
});

/** Style CSS d'une boîte de texte libre (dans l'espace de base). */
export function textBoxStyle(a: TextAnnotation): CSSProperties {
  return {
    left: a.rect.x,
    top: a.rect.y,
    width: a.rect.w,
    height: a.rect.h,
    padding: TEXT_PADDING,
    boxSizing: "border-box",
    fontFamily: CSS_FONT[a.font],
    fontSize: a.size,
    fontWeight: a.bold ? 700 : 400,
    fontStyle: a.italic ? "italic" : "normal",
    color: a.color,
    textAlign: a.align,
    background: a.background ?? "transparent",
    transform: a.rotation ? `rotate(${a.rotation}deg)` : undefined,
  };
}
