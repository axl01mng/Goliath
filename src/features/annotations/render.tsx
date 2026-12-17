/**
 * Affichage des annotations dans l'espace de base de la page (points, Y vers le bas). Le rendu
 * reproduit celui de l'export (painter.ts) : épaisseurs, positions et polices identiques.
 */
import { memo, type CSSProperties } from "react";
import { arrowHead, smoothPathD } from "../../lib/geometry";
import { hasPressure, inkOutline } from "./ink";
import { assetUrl } from "../../lib/image";
import { usePrefs } from "../../state/prefs";
import { getAsset } from "../../state/registry";
import type { Annotation, FieldAnnotation, MeasureAnnotation, NoteAnnotation, StampAnnotation, TextAnnotation } from "../../state/types";
import { rotatedBounds } from "../export/coords";
import { CSS_FONT, TEXT_PADDING } from "../export/text";
import { cloudRadius, NOTE_SIZE } from "./geometry";
import { labelAnchor, MEASURE_FONT_SIZE, measureLabel } from "./measure";
import { calloutLine, caretPath, cloudPath, markPath, markStrokeWidth, openArrowHead, polyPath, toSvgPath } from "./shapes";
import { stampLayout } from "./stamps";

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

function StampShape({ a }: { a: StampAnnotation }) {
  const { x, y, w, h } = a.rect;
  const L = stampLayout(a.rect, a.label, a.detail);
  const cx = x + w / 2;
  const cy = y + h / 2;
  return (
    <g opacity={a.opacity} transform={a.rotation ? `rotate(${a.rotation} ${cx} ${cy})` : undefined}>
      <rect
        x={x + L.border / 2}
        y={y + L.border / 2}
        width={w - L.border}
        height={h - L.border}
        rx={L.radius}
        fill="rgba(255,255,255,0.35)"
        stroke={a.color}
        strokeWidth={L.border}
      />
      <text
        x={cx}
        y={y + L.labelBaseline}
        fill={a.color}
        fontFamily={CSS_FONT.helvetica}
        fontWeight={700}
        fontSize={L.labelSize}
        textAnchor="middle"
        textLength={L.labelWidth}
        lengthAdjust="spacingAndGlyphs"
      >
        {a.label}
      </text>
      {a.detail && (
        <text
          x={cx}
          y={y + L.detailBaseline}
          fill={a.color}
          fontFamily={CSS_FONT.helvetica}
          fontSize={L.detailSize}
          textAnchor="middle"
          textLength={L.detailWidth}
          lengthAdjust="spacingAndGlyphs"
        >
          {a.detail}
        </text>
      )}
    </g>
  );
}

function MeasureShape({ a }: { a: MeasureAnnotation }) {
  const lang = usePrefs((s) => s.language);
  const label = measureLabel(a, lang);
  const anchor = labelAnchor(a);
  const closed = a.kind === "area";
  const pts = a.points;
  const tick = Math.max(4, a.width * 3);
  const ends =
    a.kind === "distance" && pts.length >= 2
      ? [pts[0], pts[pts.length - 1]].map((p, i) => {
          const q = i === 0 ? pts[pts.length - 1] : pts[0];
          const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
          const nx = (-(q.y - p.y) / len) * tick;
          const ny = ((q.x - p.x) / len) * tick;
          return `M${p.x - nx} ${p.y - ny}L${p.x + nx} ${p.y + ny}`;
        })
      : [];
  const rotation = a.labelRotation ?? 0;
  return (
    <g opacity={a.opacity}>
      <path
        d={toSvgPath(polyPath(pts, closed))}
        fill={closed ? a.color : "none"}
        fillOpacity={closed ? 0.08 : undefined}
        stroke={a.color}
        strokeWidth={a.width}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {ends.map((d, i) => (
        <path key={i} d={d} stroke={a.color} strokeWidth={a.width} />
      ))}
      <g transform={rotation ? `rotate(${rotation} ${anchor.x} ${anchor.y})` : undefined}>
        <text
          x={anchor.x}
          y={anchor.y + MEASURE_FONT_SIZE * 0.35}
          fontFamily={CSS_FONT.helvetica}
          fontSize={MEASURE_FONT_SIZE}
          fontWeight={700}
          textAnchor="middle"
          fill={a.color}
          stroke="#fff"
          strokeWidth={2.5}
          paintOrder="stroke"
          strokeLinejoin="round"
        >
          {label}
        </text>
      </g>
    </g>
  );
}

/** Champ de formulaire en préparation : son cadre, son aspect et son nom. */
function FieldShape({ a }: { a: FieldAnnotation }) {
  const { x, y, w, h } = a.rect;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const stroke = a.border ?? "#6366f1";
  const frame = { fill: a.background ?? "#e0e7ff", fillOpacity: a.background ? 1 : 0.6, stroke, strokeWidth: 1, strokeDasharray: a.border ? undefined : "3 2" };
  const font = Math.max(5, Math.min(a.size, 11, h * 0.75));
  const side = Math.min(w, h);
  let content: React.ReactNode = null;
  if (a.kind === "checkbox") {
    content = <path d={`M${cx - side * 0.25} ${cy}l${side * 0.18} ${side * 0.2}l${side * 0.32} ${-side * 0.4}`} fill="none" stroke="#4f46e5" strokeOpacity={0.55} strokeWidth={Math.max(1, side * 0.1)} />;
  } else if (a.kind === "radio") {
    content = <circle cx={cx} cy={cy} r={side * 0.2} fill="#4f46e5" fillOpacity={0.45} />;
  } else {
    const lines = a.kind === "list" ? [a.name, ...a.options.filter((o) => o.trim())] : [a.name];
    content = (
      // Cadre imbriqué : le texte ne dépasse pas du champ.
      <svg x={x} y={y} width={w} height={h}>
        {lines.map((line, i) => (
          <text
            key={i}
            x={4}
            y={a.kind === "list" || a.multiline ? font * 1.25 + i * font * 1.25 : h / 2 + font * 0.35}
            fontFamily={CSS_FONT.helvetica}
            fontSize={font}
            fontStyle={i ? undefined : "italic"}
            fill={i ? "#374151" : "#4338ca"}
          >
            {line}
          </text>
        ))}
        {a.kind === "combo" && <path d={`M${w - 12} ${h / 2 - 2}l4 4l4 -4`} fill="none" stroke="#4338ca" strokeWidth={1.2} />}
      </svg>
    );
  }
  return (
    <g transform={a.rotation ? `rotate(${a.rotation} ${cx} ${cy})` : undefined}>
      {a.kind === "radio" ? <circle cx={cx} cy={cy} r={side / 2} {...frame} /> : <rect x={x} y={y} width={w} height={h} {...frame} />}
      {content}
      {a.required && <text x={x + w + 1.5} y={y + 7} fontFamily={CSS_FONT.helvetica} fontSize={10} fill="#dc2626">*</text>}
    </g>
  );
}

/** Forme SVG d'une annotation (tout sauf le texte libre lui-même). */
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
    case "redact":
      // Marque non appliquée : contour et voile, pour ne pas la confondre avec un vrai cache.
      return (
        <g>
          {a.rects.map((r, i) => (
            <g key={i}>
              <rect x={r.x} y={r.y} width={r.w} height={r.h} fill={a.color} fillOpacity={0.22} stroke="#dc2626" strokeWidth={1} />
              <path d={`M${r.x} ${r.y}L${r.x + r.w} ${r.y + r.h}M${r.x} ${r.y + r.h}L${r.x + r.w} ${r.y}`} stroke="#dc2626" strokeWidth={0.4} strokeOpacity={0.6} />
            </g>
          ))}
        </g>
      );
    case "underline":
    case "strikeout": {
      const last = a.rects[a.rects.length - 1];
      return (
        <g stroke={a.color} opacity={a.opacity}>
          {a.rects.map((r, i) => {
            const lw = Math.max(0.75, r.h * 0.075);
            const y = a.type === "underline" ? r.y + r.h - lw / 2 - r.h * 0.04 : r.y + r.h * 0.55;
            return <line key={i} x1={r.x} x2={r.x + r.w} y1={y} y2={y} strokeWidth={lw} />;
          })}
          {a.replace && last && <path d={toSvgPath(caretPath({ x: last.x + last.w, y: last.y + last.h }, Math.max(6, last.h * 0.6)))} fill={a.color} stroke="none" />}
        </g>
      );
    }
    case "ink":
      return (
        <g fill="none" stroke={a.color} strokeWidth={a.width} strokeLinecap="round" strokeLinejoin="round" opacity={a.opacity}>
          {a.paths.map((p, i) =>
            hasPressure(p) ? (
              <path key={i} d={toSvgPath(inkOutline(p, a.width))} fill={a.color} stroke="none" />
            ) : (
              <path key={i} d={p.length === 1 ? `M${p[0].x} ${p[0].y}h0.01` : smoothPathD(p)} />
            ),
          )}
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
    case "line":
      return <line x1={a.from.x} y1={a.from.y} x2={a.to.x} y2={a.to.y} stroke={a.color} strokeWidth={a.width} strokeLinecap="round" opacity={a.opacity} />;
    case "polygon":
    case "polyline":
    case "cloud": {
      const segs = a.type === "cloud" ? cloudPath(a.points, cloudRadius(a.width)) : polyPath(a.points, a.type === "polygon");
      return (
        <path
          d={toSvgPath(segs)}
          fill={a.type !== "polyline" && a.fill ? a.fill : "none"}
          stroke={a.color}
          strokeWidth={a.width}
          strokeLinejoin="round"
          strokeLinecap="round"
          opacity={a.opacity}
        />
      );
    }
    case "measure":
      return <MeasureShape a={a} />;
    case "note":
      return <NotePath a={a} />;
    case "caret":
      return <path d={toSvgPath(caretPath(a.at, a.size))} fill={a.color} />;
    case "mark": {
      const segs = markPath(a.shape, a.rect, a.rotation);
      return a.shape === "dot" ? (
        <path d={toSvgPath(segs)} fill={a.color} />
      ) : (
        <path d={toSvgPath(segs)} fill="none" stroke={a.color} strokeWidth={markStrokeWidth(a.rect, a.width)} strokeLinecap="round" strokeLinejoin="round" />
      );
    }
    case "stamp":
      return <StampShape a={a} />;
    case "field":
      return <FieldShape a={a} />;
    case "math": {
      const { x, y, w, h } = a.rect;
      const turn = a.rotation ? `rotate(${a.rotation} ${x + w / 2} ${y + h / 2}) ` : "";
      return <path d={a.path} fill={a.color} opacity={a.opacity} transform={`${turn}translate(${x} ${y}) scale(${w / a.box.w} ${h / a.box.h})`} />;
    }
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
    case "text": {
      // La boîte elle-même est affichée en HTML (édition en place) ; ici, le trait de légende.
      if (!a.callout) return null;
      const line = calloutLine(a.callout, rotatedBounds(a.rect, a.rotation));
      if (!line) return null;
      const color = a.border ?? a.color;
      const width = a.borderWidth ?? 1;
      const [p, tip, q] = openArrowHead(line[1], line[0], Math.max(6, width * 5));
      return (
        <g stroke={color} strokeWidth={width} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <line x1={line[0].x} y1={line[0].y} x2={line[1].x} y2={line[1].y} />
          <polyline points={`${p.x},${p.y} ${tip.x},${tip.y} ${q.x},${q.y}`} />
        </g>
      );
    }
  }
});

/** Style CSS d'une boîte de texte libre (dans l'espace de base). */
export function textBoxStyle(a: TextAnnotation): CSSProperties {
  const border = a.border ? (a.borderWidth ?? 1) : 0;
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
    ...(a.leading ? { lineHeight: `${a.leading}px` } : null),
    background: a.background ?? "transparent",
    // Contour à l'intérieur de la boîte, sans décaler le texte (comme dans le PDF).
    outline: border ? `${border}px solid ${a.border}` : undefined,
    outlineOffset: border ? -border : undefined,
    transform: a.rotation ? `rotate(${a.rotation}deg)` : undefined,
  };
}
