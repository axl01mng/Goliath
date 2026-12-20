/** Sélection : poignées de redimensionnement, aperçu pendant le geste et sommets des polygones. */
import type { CSSProperties } from "react";
import type { Annotation, Point } from "../../state/types";
import { isToggle } from "../forms/fields";
import { annotationBounds, editableRect, isResizable, resizeBox, resizeRotatedBox, scaleToRect, vertexPoints, type Handle } from "./geometry";

const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const HANDLE_POS: Record<Handle, [number, number]> = {
  nw: [0, 0],
  n: [0.5, 0],
  ne: [1, 0],
  e: [1, 0.5],
  se: [1, 1],
  s: [0.5, 1],
  sw: [0, 1],
  w: [0, 0.5],
};
const HANDLE_CURSOR: Record<Handle, string> = {
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
};


export function resizePreview(a: Annotation, handle: Handle, dx: number, dy: number, shift: boolean): Annotation {
  switch (a.type) {
    case "field":
      return { ...a, rect: resizeRotatedBox(a.rect, a.rotation, handle, dx, dy, isToggle(a.kind) ? !shift : shift) };
    case "math":
      return { ...a, rect: resizeRotatedBox(a.rect, a.rotation, handle, dx, dy, true) };
    case "text":
    case "image":
    case "stamp": {
      // Images et tampons gardent leurs proportions (Maj pour les déformer).
      const rect = resizeRotatedBox(a.rect, a.rotation, handle, dx, dy, a.type === "text" ? shift : !shift);
      return { ...a, rect };
    }
    case "rect":
    case "ellipse":
      return { ...a, rect: resizeBox(a.rect, handle, dx, dy, shift) };
    case "mark":
      return { ...a, rect: resizeBox(a.rect, handle, dx, dy, true) };
    case "redact":
      return { ...a, rects: [resizeBox(a.rects[0], handle, dx, dy, shift)] };
    case "ink":
    case "polygon":
    case "polyline":
    case "cloud": {
      const from = editableRect(a);
      if (!from) return a;
      const to = resizeBox(from.w && from.h ? from : { ...from, w: Math.max(from.w, 1), h: Math.max(from.h, 1) }, handle, dx, dy, shift);
      return scaleToRect(a, from, to);
    }
    default:
      return a;
  }
}

/** Point d'appui pour aligner un sommet à 45° : l'autre extrémité, ou le sommet précédent. */
export function vertexAnchor(a: Annotation, index: number): Point | null {
  const points = vertexPoints(a);
  if (!points || points.length < 2 || a.type === "text") return null;
  return points[index === 0 ? 1 : index - 1];
}

export function PolyVertices({ points, scale }: { points: Point[]; scale: number }) {
  const r = 3 / scale;
  return (
    <g fill="#ffffff" stroke="#4f46e5" strokeWidth={1.25 / scale}>
      {points.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={i === 0 ? r * 1.4 : r} />
      ))}
    </g>
  );
}

export function SelectionFrame({ a, scale, single }: { a: Annotation; scale: number; single: boolean }) {
  const hs = 9 / scale;
  const border = 1 / scale;
  const vertices = single ? vertexPoints(a) : null;
  const lineLike = a.type === "arrow" || a.type === "line" || a.type === "measure";
  const vertexHandles = vertices?.map((p, i) => (
    <div
      key={`v${i}`}
      data-handle="vertex"
      data-index={i}
      data-annotation={a.id}
      className="selection-handle"
      style={{ left: p.x, top: p.y, width: hs, height: hs, margin: `${-hs / 2}px 0 0 ${-hs / 2}px`, borderWidth: 1.5 / scale, borderRadius: hs, cursor: "move" }}
    />
  ));
  if (lineLike && vertexHandles) return <>{vertexHandles}</>;

  const boxed = a.type === "text" || a.type === "image" || a.type === "math" || a.type === "stamp" || a.type === "field";
  const frameRect = boxed ? a.rect : (editableRect(a) ?? annotationBounds(a));
  const pad = boxed ? 0 : 3 / scale;
  const style: CSSProperties = {
    left: frameRect.x - pad,
    top: frameRect.y - pad,
    width: frameRect.w + 2 * pad,
    height: frameRect.h + 2 * pad,
    borderWidth: border,
    transform: boxed && a.rotation ? `rotate(${a.rotation}deg)` : undefined,
  };
  return (
    <>
      <div className="selection-frame" style={style}>
        {single &&
          isResizable(a) &&
          // Une équation garde ses proportions et peut être petite : ses coins suffisent.
          HANDLES.filter((h) => a.type !== "math" || h.length === 2).map((h) => (
            <div
              key={h}
              data-handle={h}
              data-annotation={a.id}
              className="selection-handle"
              style={{
                left: `${HANDLE_POS[h][0] * 100}%`,
                top: `${HANDLE_POS[h][1] * 100}%`,
                width: hs,
                height: hs,
                margin: `${-hs / 2}px 0 0 ${-hs / 2}px`,
                borderWidth: 1.5 / scale,
                borderRadius: 2 / scale,
                cursor: HANDLE_CURSOR[h],
              }}
            />
          ))}
      </div>
      {vertexHandles}
    </>
  );
}
