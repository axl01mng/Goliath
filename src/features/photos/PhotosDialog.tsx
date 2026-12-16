/**
 * Photos vers PDF : liste des photos, coins de la feuille à ajuster, aperçu du résultat, puis
 * création d'un PDF (nouveau document, ou pages ajoutées au document ouvert).
 */
import { ArrowDown, ArrowUp, ImagePlus, Maximize, RotateCcw, RotateCw, ScanLine, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useT, type MessageKey } from "../../i18n";
import { basename } from "../../lib/bytes";
import { uid } from "../../lib/id";
import { activeTab, toast, useApp } from "../../state/store";
import type { Point } from "../../state/types";
import { Button, cx, Dialog, IconButton } from "../../components/ui";
import { photosDocument } from "../export/client";
import { ocrAction } from "../ocr/open";
import { untitledTitle } from "../pages/newDocument";
import { backend } from "../system/backend";
import { addGeneratedPdf } from "../system/documents";
import { drawOn, findSheet, readPhoto, renderSheet, stopPhotoWorker, toJpeg } from "./client";
import { FULL_QUAD, validQuad, type Quad, type RgbaImage, type ScanMode } from "./scan";
import type { PhotoPage } from "./toPdf";

/** Grand côté maximal, en pixels : affichage, recherche des bords, lecture et page finale. */
const VIEW = 1000;
const DETECT = 480;
const READ = 4200;
const PAGE = 2600;

interface Photo {
  id: string;
  name: string;
  blob: Blob | null;
  view: RgbaImage | null;
  quad: Quad;
  /** Feuille trouvée dans la photo (null : pas trouvée ; absent : pas encore cherchée). */
  found?: Quad | null;
  /** Quarts de tour horaires. */
  turns: number;
  error?: string;
}

const MODES: ScanMode[] = ["color", "bw", "photo"];
const CORNERS: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];

/** Photo et coins de la feuille, à déplacer à la souris, au doigt ou au clavier. */
function CornerEditor({ photo, onChange }: { photo: Photo; onChange: (quad: Quad) => void }) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const loupe = useRef<HTMLCanvasElement>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  const view = photo.view!;

  useEffect(() => drawOn(canvas.current!, view), [view]);

  const set = (index: number, p: Point) => {
    const next = photo.quad.map((q, i) => (i === index ? { x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) } : q)) as Quad;
    if (validQuad(next)) onChange(next);
  };

  // Loupe : le coin visé est caché par le doigt ou le pointeur.
  useEffect(() => {
    if (dragged === null || !loupe.current || !canvas.current) return;
    const g = loupe.current.getContext("2d")!;
    const size = loupe.current.width;
    const p = photo.quad[dragged];
    const zone = 70;
    g.fillStyle = "#111827";
    g.fillRect(0, 0, size, size);
    g.drawImage(canvas.current, p.x * view.width - zone / 2, p.y * view.height - zone / 2, zone, zone, 0, 0, size, size);
    g.strokeStyle = "#4f46e5";
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(size / 2, 0);
    g.lineTo(size / 2, size);
    g.moveTo(0, size / 2);
    g.lineTo(size, size / 2);
    g.stroke();
  }, [dragged, photo.quad, view]);

  const move = (e: ReactPointerEvent) => {
    if (dragged === null) return;
    const r = canvas.current!.getBoundingClientRect();
    set(dragged, { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
  };

  const keyMove = (index: number, e: KeyboardEvent) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const step = (e.shiftKey ? 10 : 1) / VIEW;
    set(index, { x: photo.quad[index].x + d[0] * step, y: photo.quad[index].y + d[1] * step });
  };

  return (
    <div className="relative flex min-h-0 flex-1 items-center justify-center rounded-lg bg-black/5 p-3 dark:bg-black/30">
      <div className="relative max-h-full" style={{ aspectRatio: `${view.width} / ${view.height}`, height: view.width > view.height ? "auto" : "100%", width: view.width > view.height ? "100%" : "auto" }}>
        <canvas ref={canvas} className="block h-full w-full rounded-sm" aria-hidden="true" />
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
          <path d={`M0 0H1V1H0Z M${photo.quad.map((p) => `${p.x} ${p.y}`).join("L")}Z`} fill="rgba(0,0,0,0.45)" fillRule="evenodd" />
          <path d={`M${photo.quad.map((p) => `${p.x} ${p.y}`).join("L")}Z`} fill="none" stroke="#6366f1" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        </svg>
        {photo.quad.map((p, i) => (
          <button
            key={i}
            type="button"
            data-corner={i}
            aria-label={t(`photos.corner.${i}` as MessageKey)}
            title={t(`photos.corner.${i}` as MessageKey)}
            style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, touchAction: "none" }}
            className="absolute -mt-3.5 -ml-3.5 h-7 w-7 cursor-grab rounded-full border-2 border-white bg-accent-600/70 shadow focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:outline-none active:cursor-grabbing"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDragged(i);
            }}
            onPointerMove={move}
            onPointerUp={() => setDragged(null)}
            onPointerCancel={() => setDragged(null)}
            onKeyDown={(e) => keyMove(i, e)}
          />
        ))}
      </div>
      {dragged !== null && (
        <canvas
          ref={loupe}
          width={132}
          height={132}
          aria-hidden="true"
          className={cx("pointer-events-none absolute top-3 rounded-full border-2 border-white shadow-lg", CORNERS[dragged][0] ? "left-3" : "right-3")}
        />
      )}
    </div>
  );
}

/** Page obtenue, recalculée à chaque réglage (seul le dernier compte). */
function ResultView({ photo, mode }: { photo: Photo; mode: ScanMode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { view, quad, turns } = photo;
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      renderSheet({ image: view!, quad, turns, mode, maxPixels: 900 }, true)
        .then((page) => alive && canvas.current && drawOn(canvas.current, page))
        .catch((err) => console.warn("Aperçu indisponible", err));
    }, 60);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [view, quad, turns, mode]);
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center rounded-lg bg-black/5 p-3 dark:bg-black/30">
      <canvas ref={canvas} width={1} height={1} data-result className="max-h-full max-w-full rounded-sm bg-white shadow" aria-hidden="true" />
    </div>
  );
}

function Thumb({ image }: { image: RgbaImage }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const full = document.createElement("canvas");
    drawOn(full, image);
    const k = 56 / Math.max(image.width, image.height);
    const c = ref.current!;
    c.width = Math.round(image.width * k * 2);
    c.height = Math.round(image.height * k * 2);
    c.getContext("2d")!.drawImage(full, 0, 0, c.width, c.height);
    c.style.width = `${c.width / 2}px`;
  }, [image]);
  return <canvas ref={ref} className="rounded-sm" aria-hidden="true" />;
}

export function PhotosDialog({ paths }: { paths?: string[] }) {
  const t = useT();
  const closeDialog = useApp((s) => s.closeDialog);
  const tab = activeTab();
  const canAppend = !!tab && tab.status === "ready" && !tab.locked;
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [mode, setMode] = useState<ScanMode>("color");
  const [target, setTarget] = useState<"append" | "new">("new");
  const [progress, setProgress] = useState<number | null>(null);
  const open = useRef(true);

  const patch = useCallback((id: string, change: Partial<Photo>) => setPhotos((list) => list.map((p) => (p.id === id ? { ...p, ...change } : p))), []);

  const add = useCallback(
    async (files: string[]) => {
      const fresh: Photo[] = files.map((path) => ({ id: uid("ph"), name: basename(path), blob: null, view: null, quad: FULL_QUAD, turns: 0 }));
      setPhotos((list) => [...list, ...fresh]);
      setCurrent((id) => id ?? fresh[0]?.id ?? null);
      // Une photo à la fois : la mémoire reste raisonnable, même avec tout un cahier.
      for (const [i, photo] of fresh.entries()) {
        if (!open.current) return;
        try {
          const blob = new Blob([(await backend.readImage(files[i])) as BlobPart]);
          const [view, small] = await readPhoto(blob, [VIEW, DETECT]);
          const found = await findSheet(small).catch(() => null);
          patch(photo.id, { blob, view, found, quad: found ?? FULL_QUAD });
        } catch (err) {
          console.warn("Photo illisible", err);
          patch(photo.id, { error: t(/\.hei[cf]$/i.test(photo.name) ? "photos.heic" : "photos.unreadable", { name: photo.name }) });
        }
      }
    },
    [patch, t],
  );

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      stopPhotoWorker();
    };
  }, []);

  // Photos déposées sur la fenêtre, à l'ouverture ou ensuite.
  const handled = useRef<string[] | undefined>(undefined);
  useEffect(() => {
    if (!paths?.length || handled.current === paths) return;
    handled.current = paths;
    void add(paths);
  }, [add, paths]);

  const pick = async () => {
    const files = await backend.pickImagesDialog(t("photos.add"));
    if (files.length) await add(files);
  };

  const move = (index: number, delta: number) =>
    setPhotos((list) => {
      const next = list.slice();
      const [it] = next.splice(index, 1);
      next.splice(index + delta, 0, it);
      return next;
    });

  const remove = (index: number) => {
    const next = photos.filter((_, i) => i !== index);
    if (photos[index].id === current) setCurrent(next[Math.min(index, next.length - 1)]?.id ?? null);
    setPhotos(next);
  };

  const ready = photos.filter((p) => p.view);
  const loading = photos.some((p) => !p.view && !p.error);
  const photo = photos.find((p) => p.id === current);
  const busy = progress !== null;

  const create = async () => {
    const into = target === "append" && canAppend ? tab!.id : null;
    try {
      const pages: PhotoPage[] = [];
      for (const [i, p] of ready.entries()) {
        setProgress(i + 1);
        const [image] = await readPhoto(p.blob!, [READ]);
        const page = await renderSheet({ image, quad: p.quad, turns: p.turns, mode, maxPixels: PAGE });
        pages.push({ jpeg: await toJpeg(page), width: page.pageWidth, height: page.pageHeight });
        if (!open.current) return;
      }
      const title = untitledTitle(t("photos.fileName"), useApp.getState().tabs.map((x) => x.title));
      await addGeneratedPdf(await photosDocument(pages), title, into);
      closeDialog();
      toast("success", pages.length === 1 ? t("photos.done1") : t("photos.done", { n: pages.length }), ocrAction());
    } catch (err) {
      if (!open.current) return;
      toast("error", t("error.generic", { message: err instanceof Error ? err.message : String(err) }));
      setProgress(null);
    }
  };

  return (
    <Dialog
      title={t("photos.title")}
      onClose={closeDialog}
      dismissable={!busy}
      width="w-[980px]"
      footer={
        <>
          {canAppend && (
            <label className="mr-auto flex items-center gap-2">
              <input type="checkbox" checked={target === "append"} disabled={busy} onChange={(e) => setTarget(e.target.checked ? "append" : "new")} className="accent-accent-600" />
              <span className="max-w-[420px] truncate">{t("merge.appendCurrent", { name: tab!.title })}</span>
            </label>
          )}
          {busy && (
            <span role="status" className="text-[var(--text-muted)]">
              {t("photos.progress", { i: progress, n: ready.length })}
            </span>
          )}
          <Button onClick={closeDialog}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={busy || loading || ready.length === 0} onClick={() => void create()}>
            {t(target === "append" && canAppend ? "photos.append" : "photos.create")}
          </Button>
        </>
      }
    >
      {photos.length === 0 ? (
        <div className="flex flex-col items-center gap-4 px-6 py-10 text-center">
          <p className="max-w-md leading-relaxed text-[var(--text-muted)]">{t("photos.intro")}</p>
          <Button variant="primary" className="h-10 px-5" data-autofocus onClick={() => void pick()}>
            <ImagePlus size={16} aria-hidden="true" /> {t("photos.add")}
          </Button>
        </div>
      ) : (
        <div className={cx("flex h-[min(560px,66vh)] gap-4", busy && "pointer-events-none opacity-60")} aria-busy={busy}>
          <div className="flex w-[190px] shrink-0 flex-col">
            <ol aria-label={t("photos.list")} className="scroll-thin min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
              {photos.map((p, i) => (
                <li key={p.id} className={cx("group flex items-center gap-1 rounded-md", p.id === current ? "bg-accent-100 dark:bg-accent-900/50" : "hover:bg-black/5 dark:hover:bg-white/5")}>
                  <button
                    type="button"
                    aria-label={t("photos.select", { n: i + 1, name: p.name })}
                    aria-pressed={p.id === current}
                    title={p.error ?? p.name}
                    onClick={() => setCurrent(p.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 p-1.5 text-left"
                  >
                    <span className="flex h-14 w-14 shrink-0 items-center justify-center">
                      {p.view ? <Thumb image={p.view} /> : p.error ? <TriangleAlert size={18} className="text-amber-600" aria-hidden="true" /> : <span className="h-12 w-9 animate-pulse rounded-sm bg-black/10 dark:bg-white/10" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block font-semibold tabular-nums">{i + 1}</span>
                      <span className="block truncate text-[11px] text-[var(--text-muted)]">{p.name}</span>
                    </span>
                  </button>
                  <span className="flex flex-col pr-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
                    {(
                      [
                        ["photos.moveUp", ArrowUp, i === 0, () => move(i, -1)],
                        ["photos.remove", X, false, () => remove(i)],
                        ["photos.moveDown", ArrowDown, i === photos.length - 1, () => move(i, 1)],
                      ] as const
                    ).map(([label, Icon, disabled, run]) => (
                      <button key={label} type="button" aria-label={t(label)} title={t(label)} disabled={disabled} onClick={run} className="rounded p-0.5 text-[var(--text-muted)] hover:bg-black/10 disabled:opacity-25 dark:hover:bg-white/10">
                        <Icon size={13} aria-hidden="true" />
                      </button>
                    ))}
                  </span>
                </li>
              ))}
            </ol>
            <Button className="mt-2" onClick={() => void pick()}>
              <ImagePlus size={14} aria-hidden="true" /> {t("photos.add")}
            </Button>
          </div>

          {photo?.view ? (
            <>
              <section aria-label={t("photos.original")} className="flex min-w-0 flex-1 flex-col">
                <CornerEditor key={photo.id} photo={photo} onChange={(quad) => patch(photo.id, { quad })} />
                <div className="mt-2 flex items-center gap-1">
                  <Button onClick={() => patch(photo.id, { quad: photo.found ?? FULL_QUAD })} disabled={!photo.found || photo.quad === photo.found}>
                    <ScanLine size={14} aria-hidden="true" /> {t("photos.detect")}
                  </Button>
                  <Button onClick={() => patch(photo.id, { quad: FULL_QUAD })} disabled={photo.quad === FULL_QUAD}>
                    <Maximize size={14} aria-hidden="true" /> {t("photos.whole")}
                  </Button>
                </div>
                <p className="mt-1.5 min-h-9 text-[12px] leading-snug text-[var(--text-muted)]">{t(photo.found ? "photos.corners" : "photos.notFound")}</p>
              </section>
              <section aria-label={t("photos.result")} className="flex min-w-0 flex-1 flex-col">
                <ResultView photo={photo} mode={mode} />
                <div className="mt-2 flex items-center gap-1">
                  <IconButton label={t("photos.turnLeft")} onClick={() => patch(photo.id, { turns: (photo.turns + 3) % 4 })}>
                    <RotateCcw size={16} />
                  </IconButton>
                  <IconButton label={t("photos.turnRight")} onClick={() => patch(photo.id, { turns: (photo.turns + 1) % 4 })}>
                    <RotateCw size={16} />
                  </IconButton>
                  <select
                    aria-label={t("photos.mode")}
                    value={mode}
                    onChange={(e) => setMode(e.target.value as ScanMode)}
                    className="ml-auto h-8 rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-2"
                  >
                    {MODES.map((m) => (
                      <option key={m} value={m}>
                        {t(`photos.mode.${m}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="mt-1.5 min-h-9" />
              </section>
            </>
          ) : (
            <p className="flex flex-1 items-center justify-center px-10 text-center leading-relaxed text-[var(--text-muted)]">{photo?.error ?? t("common.loading")}</p>
          )}
        </div>
      )}
    </Dialog>
  );
}
