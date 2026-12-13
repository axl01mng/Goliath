/** Signature : dessinée à la souris, importée depuis une image, ou réutilisée. */
import { Trash } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { imageAssetFromBytes } from "../../lib/image";
import { activeTab, toast, useApp } from "../../state/store";
import { Button, cx, Dialog } from "../../components/ui";
import { backend } from "../system/backend";
import { insertImage } from "./actions";
import { deleteSignature, listSignatures, saveSignature, signatureBytes, type SavedSignature } from "./signatures";

const INKS = ["#111827", "#1d4ed8", "#0f766e"];

/** Rogne les marges transparentes d'un canevas et renvoie un PNG. */
async function trimmedPng(canvas: HTMLCanvasElement): Promise<Uint8Array | null> {
  const ctx = canvas.getContext("2d")!;
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const pad = 6;
  const out = document.createElement("canvas");
  out.width = x1 - x0 + 1 + 2 * pad;
  out.height = y1 - y0 + 1 + 2 * pad;
  out.getContext("2d")!.drawImage(canvas, x0, y0, x1 - x0 + 1, y1 - y0 + 1, pad, pad, x1 - x0 + 1, y1 - y0 + 1);
  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, "image/png"));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}

function DrawPad({ ink, onChange, clearToken }: { ink: string; onChange: (empty: boolean) => void; clearToken: number }) {
  const t = useT();
  const ref = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = canvas.clientWidth * dpr;
    canvas.height = canvas.clientHeight * dpr;
    const ctx = canvas.getContext("2d")!;
    ctx.scale(dpr, dpr);
    onChange(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clearToken]);

  const point = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  return (
    <canvas
      ref={ref}
      id="signature-pad"
      data-signature-pad
      role="img"
      aria-label={t("signature.padLabel")}
      tabIndex={0}
      className="h-44 w-full touch-none rounded-lg border border-dashed border-gray-400 bg-white dark:border-gray-500"
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        last.current = point(e);
      }}
      onPointerMove={(e) => {
        if (!last.current) return;
        const ctx = ref.current!.getContext("2d")!;
        const p = point(e);
        ctx.strokeStyle = ink;
        ctx.lineWidth = Math.max(1.6, 2.6 * (e.pressure || 0.5) * 1.4);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(last.current.x, last.current.y);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        last.current = p;
        onChange(false);
      }}
      onPointerUp={() => (last.current = null)}
    />
  );
}

export function SignatureDialog() {
  const t = useT();
  const close = useApp((s) => s.closeDialog);
  const [mode, setMode] = useState<"draw" | "import" | "saved">("draw");
  const [ink, setInk] = useState(INKS[0]);
  const [empty, setEmpty] = useState(true);
  const [clearToken, setClearToken] = useState(0);
  const [imported, setImported] = useState<{ bytes: Uint8Array; url: string } | null>(null);
  const [remember, setRemember] = useState(true);
  const [saved, setSaved] = useState<SavedSignature[]>([]);

  useEffect(() => {
    void listSignatures().then((list) => {
      setSaved(list);
      if (list.length) setMode("saved");
    });
  }, []);

  useEffect(() => () => {
    if (imported) URL.revokeObjectURL(imported.url);
  }, [imported]);

  const insert = async (bytes: Uint8Array, store: boolean) => {
    const tab = activeTab();
    if (!tab) return;
    try {
      const asset = await imageAssetFromBytes(bytes);
      if (store) await saveSignature(asset.mime === "image/png" ? asset.bytes : bytes);
      insertImage(tab.id, asset, true);
      close();
      toast("info", t("signature.inserted"));
    } catch {
      toast("error", t("image.failed"));
    }
  };

  const onInsert = async () => {
    if (mode === "draw") {
      const canvas = document.querySelector<HTMLCanvasElement>("[data-signature-pad]");
      const png = canvas ? await trimmedPng(canvas) : null;
      if (png) await insert(png, remember);
    } else if (mode === "import" && imported) {
      await insert(imported.bytes, remember);
    }
  };

  const tabs = [
    ["saved", t("signature.saved")],
    ["draw", t("signature.draw")],
    ["import", t("signature.import")],
  ] as const;

  return (
    <Dialog
      title={t("signature.title")}
      onClose={close}
      width="w-[560px]"
      footer={
        mode !== "saved" && (
          <>
            <label className="mr-auto flex items-center gap-2">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="accent-accent-600" />
              {t("signature.save")}
            </label>
            <Button onClick={close}>{t("common.cancel")}</Button>
            <Button variant="primary" disabled={mode === "draw" ? empty : !imported} onClick={() => void onInsert()}>
              {t("signature.insert")}
            </Button>
          </>
        )
      }
    >
      <div role="tablist" className="mb-4 flex gap-1 rounded-lg bg-[var(--app-bg)] p-1">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={mode === id}
            onClick={() => setMode(id)}
            className={cx("flex-1 rounded-md py-1.5 font-medium", mode === id ? "bg-[var(--panel-bg)] shadow-sm" : "text-[var(--text-muted)]")}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "draw" && (
        <div>
          <DrawPad ink={ink} onChange={setEmpty} clearToken={clearToken} />
          <div className="mt-2 flex items-center gap-2">
            {INKS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={c}
                aria-pressed={ink === c}
                onClick={() => setInk(c)}
                className={cx("h-6 w-6 rounded-full border border-black/10", ink === c && "ring-2 ring-accent-500 ring-offset-1")}
                style={{ background: c }}
              />
            ))}
            <div className="flex-1" />
            <Button variant="ghost" onClick={() => setClearToken((n) => n + 1)}>
              {t("signature.clear")}
            </Button>
          </div>
        </div>
      )}

      {mode === "import" && (
        <div className="flex flex-col items-center gap-3">
          <Button
            onClick={async () => {
              const path = await backend.pickImageDialog(t("signature.import"));
              if (!path) return;
              try {
                const bytes = await backend.readImage(path);
                const asset = await imageAssetFromBytes(bytes);
                setImported({ bytes: asset.bytes, url: URL.createObjectURL(new Blob([asset.bytes as BlobPart], { type: asset.mime })) });
              } catch {
                toast("error", t("image.failed"));
              }
            }}
          >
            {t("signature.importButton")}
          </Button>
          {imported && <img src={imported.url} alt="" className="max-h-40 max-w-full rounded border border-[var(--panel-border)] bg-white p-2" />}
        </div>
      )}

      {mode === "saved" &&
        (saved.length === 0 ? (
          <p className="py-6 text-center text-[var(--text-muted)]">{t("signature.noSaved")}</p>
        ) : (
          <ul className="grid grid-cols-2 gap-2">
            {saved.map((sig) => (
              <li key={sig.id} className="group relative">
                <button
                  type="button"
                  onClick={() => void insert(signatureBytes(sig), false)}
                  aria-label={t("signature.useSaved")}
                  title={t("signature.useSaved")}
                  className="flex h-24 w-full items-center justify-center rounded-lg border border-[var(--panel-border)] bg-white p-2 hover:border-accent-500"
                >
                  <img src={sig.dataUrl} alt="" className="max-h-full max-w-full" />
                </button>
                <button
                  type="button"
                  aria-label={t("signature.delete")}
                  title={t("signature.delete")}
                  onClick={async () => {
                    await deleteSignature(sig.id);
                    setSaved(await listSignatures());
                  }}
                  className="absolute top-1 right-1 rounded bg-white/90 p-1 text-gray-600 opacity-0 shadow group-hover:opacity-100 hover:text-red-600 focus:opacity-100"
                >
                  <Trash size={13} />
                </button>
              </li>
            ))}
          </ul>
        ))}
    </Dialog>
  );
}
