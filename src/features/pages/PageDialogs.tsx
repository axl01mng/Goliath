/** Nouveau document, fusion de plusieurs PDF, découpage, extraction d'une sélection de pages. */
import { ArrowDown, ArrowUp, FileText, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useT } from "../../i18n";
import { basename, stripPdfExtension } from "../../lib/bytes";
import { uid } from "../../lib/id";
import { resources } from "../../state/registry";
import { activeTab, toast, useApp } from "../../state/store";
import type { Annotation, DocModel, PageModel } from "../../state/types";
import { Button, cx, Dialog, IconButton } from "../../components/ui";
import { exportDocument, paperDocument, splitDocument } from "../export/client";
import { backend } from "../system/backend";
import { loadWithPassword } from "../security/prompt";
import { addGeneratedPdf, createTab, errorFor, importEdits, newDocument, type LoadedSource } from "../system/documents";
import { defaultDir, exportInputFor } from "../system/save";
import {
  clampPageCount,
  DEFAULT_NEW_DOCUMENT,
  MAX_NEW_PAGES,
  PAPER_FORMATS,
  paperSize,
  sizeInMillimetres,
  untitledTitle,
  type NewDocumentOptions,
  type Orientation,
  type PaperFormat,
} from "./newDocument";
import { goToPage } from "../viewer/viewerEvents";
import { insertPages, pagesFromSource, subsetModel } from "./pageOps";
import { MM, RULINGS, rulingLayers, type Ruling } from "./paper";
import { chunkPages, flattenGroups, formatPageRanges, parsePageRanges } from "./pageRanges";

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

// ---------------------------------------------------------------------------------------------
// Fusion
// ---------------------------------------------------------------------------------------------

interface MergeItem {
  id: string;
  path: string;
  name: string;
  loaded: LoadedSource | null;
  error: string | null;
}

export function MergeDialog() {
  const t = useT();
  const close = useApp((s) => s.closeDialog);
  const tab = activeTab();
  const canAppend = !!tab && tab.status === "ready" && !tab.locked;
  const [items, setItems] = useState<MergeItem[]>([]);
  const [target, setTarget] = useState<"append" | "new">(canAppend ? "append" : "new");
  const [busy, setBusy] = useState(false);
  const used = useRef(new Set<string>());
  const itemsRef = useRef(items);
  itemsRef.current = items;

  // Les documents chargés mais non utilisés sont libérés à la fermeture.
  useEffect(
    () => () => {
      for (const item of itemsRef.current) {
        if (item.loaded && !used.current.has(item.id)) void item.loaded.pdf.loadingTask.destroy();
      }
    },
    [],
  );

  const add = async () => {
    const paths = await backend.openPdfDialog(true, t("merge.add"));
    for (const path of paths) {
      const item: MergeItem = { id: uid("m"), path, name: basename(path), loaded: null, error: null };
      setItems((list) => [...list, item]);
      try {
        const loaded = await loadWithPassword(await backend.readPdf(path, false), item.name, true);
        setItems((list) => list.map((x) => (x.id === item.id ? { ...x, loaded } : x)));
      } catch (err) {
        setItems((list) => list.map((x) => (x.id === item.id ? { ...x, error: errorFor(err, item.name).message } : x)));
      }
    }
  };

  const move = (index: number, delta: number) =>
    setItems((list) => {
      const next = list.slice();
      const [it] = next.splice(index, 1);
      next.splice(Math.max(0, Math.min(next.length, index + delta)), 0, it);
      return next;
    });

  const valid = items.filter((x) => x.loaded && !x.error);

  const confirm = async () => {
    if (valid.length === 0) return;
    setBusy(true);
    try {
      const into = target === "append" && canAppend ? tab! : null;
      const newTab = into ? null : createTab({ title: `${stripPdfExtension(valid[0].name)} (fusion).pdf` });
      const tabId = into?.id ?? newTab!.id;
      const res = resources(tabId);
      const pages: PageModel[] = [];
      const annotations: Annotation[] = [];
      for (const item of valid) {
        const key = `src-${uid()}`;
        res.sources.set(key, { key, name: item.name, bytes: item.loaded!.bytes, pdf: item.loaded!.pdf });
        used.current.add(item.id);
        // Pages d'un document protégé : la sauvegarde automatique doit être chiffrée elle aussi.
        if (item.loaded!.security) res.vault ??= item.loaded!.security;
        const itemPages = pagesFromSource(key, item.loaded!.pages);
        pages.push(...itemPages);
        if (item.loaded!.edits) annotations.push(...importEdits(tabId, { ...item.loaded!.edits, grading: undefined }, itemPages));
      }
      if (into) {
        useApp.getState().edit(into.id, (m) => ({ ...insertPages(m, pages), annotations: [...m.annotations, ...annotations] }));
      } else {
        res.baseKey = pages[0]?.source ?? null;
        const model: DocModel = { pages, annotations, formValues: {} };
        useApp.getState().addTab({ ...newTab!, status: "ready", model, savedModel: null });
      }
      close();
      toast("success", t("merge.done", { n: pages.length }));
      if (valid.some((item) => item.loaded!.security) && !into?.model.security) {
        toast("info", t("security.mergedPlain"), {
          timeout: 12000,
          action: { label: t("security.protectShort"), run: () => useApp.getState().openDialog({ type: "protect" }) },
        });
      }
    } catch (err) {
      toast("error", t("error.generic", { message: message(err) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={t("merge.title")}
      onClose={close}
      width="w-[560px]"
      footer={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={busy || valid.length === 0 || items.some((x) => !x.loaded && !x.error)} onClick={() => void confirm()}>
            {t("merge.confirm")}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-[var(--text-muted)]">{t("merge.description")}</p>
      <ul className="mb-3 overflow-hidden rounded-lg border border-[var(--panel-border)]">
        {items.length === 0 && <li className="px-3 py-5 text-center text-[var(--text-muted)]">{t("merge.empty")}</li>}
        {items.map((item, i) => (
          <li key={item.id} className="flex items-center gap-2 border-b border-[var(--panel-border)] px-3 py-2 last:border-b-0">
            <FileText size={16} className="shrink-0 text-accent-600" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium" title={item.path}>
                {item.name}
              </div>
              <div className={cx("text-[11.5px]", item.error ? "text-red-600" : "text-[var(--text-muted)]")}>
                {item.error ?? (item.loaded ? t("merge.pages", { n: item.loaded.pages.length }) : t("common.loading"))}
              </div>
            </div>
            <IconButton label={t("merge.moveUp")} disabled={i === 0} onClick={() => move(i, -1)}>
              <ArrowUp size={15} />
            </IconButton>
            <IconButton label={t("merge.moveDown")} disabled={i === items.length - 1} onClick={() => move(i, 1)}>
              <ArrowDown size={15} />
            </IconButton>
            <IconButton
              label={t("merge.remove")}
              onClick={() => {
                if (item.loaded) void item.loaded.pdf.loadingTask.destroy();
                setItems((list) => list.filter((x) => x.id !== item.id));
              }}
            >
              <X size={15} />
            </IconButton>
          </li>
        ))}
      </ul>
      <Button onClick={() => void add()} autoFocus>
        <Plus size={15} aria-hidden="true" /> {t("merge.add")}
      </Button>
      <fieldset className="mt-5">
        <legend className="mb-2 font-semibold">{t("merge.target")}</legend>
        {canAppend && (
          <label className="mb-1.5 flex items-center gap-2">
            <input type="radio" name="merge-target" checked={target === "append"} onChange={() => setTarget("append")} className="accent-accent-600" />
            {t("merge.appendCurrent", { name: tab!.title })}
          </label>
        )}
        <label className="flex items-center gap-2">
          <input type="radio" name="merge-target" checked={target === "new"} onChange={() => setTarget("new")} className="accent-accent-600" />
          {t("merge.newDocument")}
        </label>
      </fieldset>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------
// Découpage
// ---------------------------------------------------------------------------------------------

export function SplitDialog() {
  const t = useT();
  const close = useApp((s) => s.closeDialog);
  const tab = activeTab();
  const count = tab?.model.pages.length ?? 0;
  const [mode, setMode] = useState<"every" | "ranges" | "single">("every");
  const [every, setEvery] = useState(Math.max(1, Math.ceil(count / 2)));
  const [ranges, setRanges] = useState("");
  const [busy, setBusy] = useState(false);

  const groups = useMemo(() => {
    if (mode === "single") return chunkPages(count, 1);
    if (mode === "every") return chunkPages(count, every);
    const r = parsePageRanges(ranges, count);
    return r.ok ? r.groups : null;
  }, [mode, every, ranges, count]);

  if (!tab) return null;

  const confirm = async () => {
    if (!groups?.length) return;
    const folder = await backend.pickFolderDialog(t("split.choose"));
    if (!folder) return;
    setBusy(true);
    try {
      const { files, warnings } = await splitDocument(exportInputFor(tab), groups);
      const base = stripPdfExtension(tab.filePath ? basename(tab.filePath) : tab.title);
      for (let i = 0; i < files.length; i++) {
        const g = groups[i];
        const label = g.length === 1 ? `p${g[0] + 1}` : `p${g[0] + 1}-${g[g.length - 1] + 1}`;
        await backend.writePdfInFolder(folder, `${base} (${label}).pdf`, files[i]);
      }
      close();
      toast("success", t("split.done", { n: files.length, folder }));
      if (warnings.includes("chars")) toast("info", t("annot.unsupportedChars"));
    } catch (err) {
      toast("error", t("save.failed", { message: message(err) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={t("split.title")}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={busy || !groups?.length} onClick={() => void confirm()}>
            {t("split.choose")}
          </Button>
        </>
      }
    >
      <fieldset>
        <legend className="mb-2 font-semibold">{t("split.mode")}</legend>
        <label className="mb-2 flex items-center gap-2">
          <input type="radio" name="split-mode" checked={mode === "every"} onChange={() => setMode("every")} className="accent-accent-600" />
          {t("split.every")}
        </label>
        {mode === "every" && (
          <div className="mb-3 ml-6 flex items-center gap-2">
            <label htmlFor="split-every" className="text-[var(--text-muted)]">
              {t("split.everyN")}
            </label>
            <input
              id="split-every"
              type="number"
              min={1}
              max={count}
              value={every}
              onChange={(e) => setEvery(Math.max(1, Math.min(count, Number(e.target.value) || 1)))}
              className="h-8 w-20 rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-2"
            />
          </div>
        )}
        <label className="mb-2 flex items-center gap-2">
          <input type="radio" name="split-mode" checked={mode === "ranges"} onChange={() => setMode("ranges")} className="accent-accent-600" />
          {t("split.ranges")}
        </label>
        {mode === "ranges" && (
          <div className="mb-3 ml-6">
            <input
              autoFocus
              aria-label={t("split.ranges")}
              aria-invalid={!!ranges && !groups}
              aria-describedby="split-help"
              value={ranges}
              placeholder="1-3, 4-10, 11"
              onChange={(e) => setRanges(e.target.value)}
              className="h-8 w-full rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-2"
            />
            <p id="split-help" className={cx("mt-1 text-[12px]", ranges && !groups ? "text-red-600" : "text-[var(--text-muted)]")}>
              {ranges && !groups ? t("split.invalidRanges", { n: count }) : t("split.rangesHelp")}
            </p>
          </div>
        )}
        <label className="flex items-center gap-2">
          <input type="radio" name="split-mode" checked={mode === "single"} onChange={() => setMode("single")} className="accent-accent-600" />
          {t("split.single")}
        </label>
      </fieldset>
      {groups && <p className="mt-4 rounded-md bg-[var(--app-bg)] px-3 py-2 text-[var(--text-muted)]">{t("split.preview", { n: groups.length })}</p>}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------------------------

export function ExtractDialog() {
  const t = useT();
  const close = useApp((s) => s.closeDialog);
  const tab = activeTab();
  const count = tab?.model.pages.length ?? 0;
  const selectedIndices = useMemo(
    () => (tab ? tab.model.pages.map((p, i) => (tab.selectedPages.includes(p.id) ? i : -1)).filter((i) => i >= 0) : []),
    [tab],
  );
  const [text, setText] = useState(formatPageRanges(selectedIndices.length ? selectedIndices : [tab?.view.page ?? 0]));
  const [busy, setBusy] = useState(false);
  const parsed = parsePageRanges(text, count);

  if (!tab) return null;

  const confirm = async () => {
    if (!parsed.ok) return;
    const indices = flattenGroups(parsed.groups);
    const base = stripPdfExtension(tab.filePath ? basename(tab.filePath) : tab.title);
    const path = await backend.savePdfDialog(`${base} (extrait).pdf`, defaultDir(tab), t("extract.title"));
    if (!path) return;
    setBusy(true);
    try {
      const { bytes } = await exportDocument(exportInputFor(tab, subsetModel(tab.model, indices)));
      const info = await backend.savePdf(path, bytes);
      close();
      toast("success", t("extract.done", { name: info.name }));
    } catch (err) {
      toast("error", t("save.failed", { message: message(err) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={t("extract.title")}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={busy || !parsed.ok} onClick={() => void confirm()}>
            {t("extract.confirm")}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-[var(--text-muted)]">{t("extract.description")}</p>
      <label htmlFor="extract-pages" className="mb-1 block font-semibold">
        {t("extract.pages")}
      </label>
      <input
        id="extract-pages"
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-invalid={!parsed.ok}
        aria-describedby="extract-help"
        className="h-8 w-full rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-2"
      />
      <p id="extract-help" className={cx("mt-1 text-[12px]", !parsed.ok && text ? "text-red-600" : "text-[var(--text-muted)]")}>
        {!parsed.ok && text ? t("split.invalidRanges", { n: count }) : t("extract.help")}
      </p>
      {selectedIndices.length > 0 && (
        <Button variant="ghost" className="mt-2 px-0 text-accent-700 dark:text-accent-300" onClick={() => setText(formatPageRanges(selectedIndices))}>
          {t("extract.useSelection", { n: selectedIndices.length })}
        </Button>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------
// Nouveau document
// ---------------------------------------------------------------------------------------------

/** Coin d'une feuille réglée, à l'échelle. */
function RulingPreview({ kind }: { kind: Ruling }) {
  const { w, h } = paperSize("a4", "portrait");
  // Les réglures à marge se reconnaissent à leur marge ; la portée, à ses cinq lignes.
  const view = kind === "music" ? [20, 12, 62, 46] : [22, 14, 42, 31];
  return (
    <svg viewBox={view.map((v) => v * MM).join(" ")} className="mb-1 block w-full rounded-[3px] bg-white ring-1 ring-black/10" aria-hidden="true">
      {rulingLayers(kind, w, h).map((layer, i) => (
        <path key={i} d={layer.lines.map(([x1, y1, x2, y2]) => `M${x1} ${y1}L${layer.dot ? x2 + 0.01 : x2} ${y2}`).join("")} stroke={layer.color} strokeWidth={Math.max(layer.width, 0.3)} strokeLinecap={layer.dot ? "round" : "butt"} fill="none" />
      ))}
    </svg>
  );
}

/** Derniers réglages utilisés, repris à la prochaine ouverture du dialogue. */
let lastNewDocument: NewDocumentOptions = DEFAULT_NEW_DOCUMENT;

export function NewDocumentDialog() {
  const t = useT();
  const close = useApp((s) => s.closeDialog);
  const [format, setFormat] = useState<PaperFormat>(lastNewDocument.format);
  const [orientation, setOrientation] = useState<Orientation>(lastNewDocument.orientation);
  const [pagesText, setPagesText] = useState(String(lastNewDocument.pages));
  const [ruling, setRuling] = useState<Ruling>(lastNewDocument.ruling);
  const [open] = useState(activeTab);
  const canInsert = open?.status === "ready" && !open.locked;
  const [insert, setInsert] = useState(false);
  const [busy, setBusy] = useState(false);
  const pages = clampPageCount(Number(pagesText));
  const valid = /^\s*\d+\s*$/.test(pagesText) && Number(pagesText) >= 1 && Number(pagesText) <= MAX_NEW_PAGES;
  const paper = paperSize(format, orientation);
  const size = sizeInMillimetres(paper);

  const create = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!valid || busy) return;
    lastNewDocument = { format, orientation, pages, ruling };
    if (ruling === "blank" && !insert) {
      close();
      newDocument(lastNewDocument);
      return;
    }
    setBusy(true);
    try {
      const bytes = await paperDocument(ruling, paper.w, paper.h, pages);
      const app = useApp.getState();
      if (insert && open) {
        const at = open.view.page + 1;
        await addGeneratedPdf(bytes, t(`paper.${ruling}`), open.id, { at });
        setTimeout(() => goToPage({ tabId: open.id, page: at }), 30);
        toast("success", t("newDoc.inserted", { n: pages }));
      } else {
        const title = untitledTitle(t("save.untitled"), app.tabs.map((tab) => tab.title));
        const { tabId } = await addGeneratedPdf(bytes, title, null);
        // Tant qu'on n'y a rien écrit, il se ferme sans question, comme un document vierge.
        app.updateTab(tabId, (tab) => ({ savedModel: tab.model }));
      }
      close();
    } catch (err) {
      toast("error", t("error.generic", { message: message(err) }));
      setBusy(false);
    }
  };

  const field = "h-8 rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-2 text-[13px]";
  return (
    <Dialog
      title={t("newDoc.title")}
      onClose={close}
      width="w-[560px]"
      footer={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant="primary" type="submit" form="new-document-form" disabled={!valid || busy}>
            {t(insert ? "newDoc.insert" : "newDoc.create")}
          </Button>
        </>
      }
    >
      <form id="new-document-form" onSubmit={(e) => void create(e)} className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <label htmlFor="new-doc-format" className="font-medium">
            {t("newDoc.format")}
          </label>
          <select id="new-doc-format" autoFocus className={cx(field, "w-56")} value={format} onChange={(e) => setFormat(e.target.value as PaperFormat)}>
            {PAPER_FORMATS.map((f) => (
              <option key={f} value={f}>
                {t(`newDoc.format.${f}`)}
              </option>
            ))}
          </select>
        </div>

        <fieldset className="flex items-center justify-between gap-4">
          <legend className="float-left font-medium">{t("newDoc.orientation")}</legend>
          <div className="flex gap-2">
            {(["portrait", "landscape"] as const).map((o) => (
              <label
                key={o}
                className={cx(
                  "flex h-14 w-[6.75rem] cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border text-[12px] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent-500",
                  orientation === o ? "border-accent-600 bg-accent-600/10 text-accent-700 dark:text-accent-300" : "border-[var(--panel-border)]",
                )}
              >
                <input type="radio" name="new-doc-orientation" value={o} checked={orientation === o} onChange={() => setOrientation(o)} className="sr-only" />
                <span aria-hidden="true" className={cx("rounded-[2px] border-[1.5px] border-current", o === "portrait" ? "h-5 w-3.5" : "h-3.5 w-5")} />
                {t(`newDoc.${o}`)}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-2 font-medium">{t("newDoc.ruling")}</legend>
          <div className="grid grid-cols-4 gap-2">
            {RULINGS.map((kind) => (
              <label
                key={kind}
                className={cx(
                  "cursor-pointer rounded-lg border p-1.5 text-center text-[11.5px] leading-tight has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent-500",
                  ruling === kind ? "border-accent-600 bg-accent-600/10 text-accent-700 dark:text-accent-300" : "border-[var(--panel-border)]",
                )}
              >
                <input type="radio" name="new-doc-ruling" value={kind} checked={ruling === kind} onChange={() => setRuling(kind)} className="sr-only" />
                <RulingPreview kind={kind} />
                {t(`paper.${kind}`)}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex items-center justify-between gap-4">
          <label htmlFor="new-doc-pages" className="font-medium">
            {t("newDoc.pages")}
          </label>
          <input
            id="new-doc-pages"
            type="number"
            min={1}
            max={MAX_NEW_PAGES}
            value={pagesText}
            aria-invalid={!valid}
            aria-describedby="new-doc-summary"
            onChange={(e) => setPagesText(e.target.value)}
            className={cx(field, "w-24 text-right")}
          />
        </div>

        {canInsert && (
          <fieldset>
            <legend className="sr-only">{t("merge.target")}</legend>
            {([false, true] as const).map((value) => (
              <label key={String(value)} className="mb-1 flex items-center gap-2">
                <input type="radio" name="new-doc-target" checked={insert === value} onChange={() => setInsert(value)} className="accent-accent-600" />
                <span className="min-w-0 truncate">{value ? t("newDoc.targetInsert", { name: open.title }) : t("merge.newDocument")}</span>
              </label>
            ))}
          </fieldset>
        )}

        <p id="new-doc-summary" className={cx("text-[12.5px]", valid ? "text-[var(--text-muted)]" : "text-red-600")}>
          {valid
            ? t("newDoc.summary", { n: pages, w: size.w, h: size.h })
            : t("newDoc.invalidPages", { max: MAX_NEW_PAGES })}
        </p>
        {!insert && <p className="rounded-md bg-[var(--app-bg)] px-3 py-2 text-[12.5px] text-[var(--text-muted)]">{t("newDoc.hint")}</p>}
      </form>
    </Dialog>
  );
}
