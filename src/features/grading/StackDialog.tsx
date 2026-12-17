/**
 * Paquet de copies numérisé en un seul PDF : on voit le haut de chaque copie, avec le nom écrit par
 * l'élève ; Goliath découpe, nomme les fichiers et ouvre la classe.
 */
import { Minus, Plus, Users } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useT } from "../../i18n";
import { stripPdfExtension } from "../../lib/bytes";
import { usePrefs } from "../../state/prefs";
import { activeTab, toast, useApp } from "../../state/store";
import { Button, cx, Dialog, IconButton, inputClass } from "../../components/ui";
import { splitDocument } from "../export/client";
import { backend } from "../system/backend";
import { defaultDir, exportInputFor } from "../system/save";
import { loadClass } from "./classActions";
import { copyFiles, cutStack, guessEvery, missingNames, nameCopies, parseNames, sameName } from "./stack";
import { readStackPage, releaseStackPage, type StackPage } from "./stackPages";

export function StackDialog() {
  const t = useT();
  const ids = useId();
  const close = useApp((s) => s.closeDialog);
  const [tab] = useState(activeTab);
  const pages = tab?.model.pages ?? [];
  const count = pages.length;
  const saved = usePrefs((s) => s.classList);

  const [read, setRead] = useState<StackPage[]>([]);
  const [title, setTitle] = useState(() => stripPdfExtension(tab?.title ?? ""));
  const [listText, setListText] = useState(() => saved.join("\n"));
  const list = useMemo(() => parseNames(listText), [listText]);
  const [inOrder, setInOrder] = useState(true);
  const [mode, setMode] = useState<"every" | "blank">("every");
  const [everyText, setEveryText] = useState<string | null>(null);
  const [dropBlank, setDropBlank] = useState(true);
  const [sizes, setSizes] = useState<Record<number, number>>({});
  const [chosen, setChosen] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const rows = useRef<HTMLOListElement>(null);

  // Les pages sont lues une à une ; on peut déjà régler le découpage pendant ce temps.
  useEffect(() => {
    if (!tab) return;
    let alive = true;
    const made: StackPage[] = [];
    void (async () => {
      for (const page of tab.model.pages) {
        const info = await readStackPage(tab.id, page).catch((err): StackPage => {
          console.warn("Page illisible", err);
          return { strip: "", thumb: "", blank: false };
        });
        if (!alive) return releaseStackPage(info);
        made.push(info);
        setRead([...made]);
      }
    })();
    return () => {
      alive = false;
      made.forEach(releaseStackPage);
    };
  }, [tab]);

  const every = Math.min(count || 1, Math.max(1, Math.round(Number(everyText)) || (everyText === null ? guessEvery(count, list.length) : 1)));
  const blanks = useMemo(() => Array.from({ length: count }, (_, i) => read[i]?.blank ?? false), [read, count]);
  const copies = useMemo(() => cutStack(blanks, { mode, every, sizes, dropBlank }), [blanks, mode, every, sizes, dropBlank]);
  const names = useMemo(() => nameCopies(copies, list, chosen, inOrder), [copies, list, chosen, inOrder]);
  if (!tab) return null;

  const reading = read.length < count;
  const missing = list.length ? missingNames(list, names) : [];
  const unnamed = names.filter((n) => !n).length;
  const twice = new Set(names.filter((n, i) => n && names.some((x, k) => k !== i && sameName(x, n))));
  const blankCount = blanks.filter(Boolean).length;

  const recut = (change: () => void) => {
    setSizes({});
    change();
  };
  const resize = (first: number, size: number) => setSizes((s) => ({ ...s, [first]: size }));

  const create = async () => {
    const heading = title.trim() || t("stack.title");
    const parent = await backend.pickFolderDialog(t("stack.choose"), defaultDir(tab));
    if (!parent) return;
    setBusy({ done: 0, total: copies.length });
    usePrefs.getState().set({ classList: list });
    try {
      const { files } = await splitDocument(exportInputFor(tab, tab.model, { plain: true }), copies.map((c) => c.pages));
      // Un dossier à part : le paquet d'origine n'est pas pris pour une copie.
      const folder = await backend.createFolder(parent, heading);
      const fileNames = copyFiles(heading, names, (n) => t("stack.unnamed", { n }).toLowerCase());
      for (const [i, bytes] of files.entries()) {
        await backend.writePdfInFolder(folder, fileNames[i], bytes);
        setBusy({ done: i + 1, total: copies.length });
      }
      close();
      toast("success", t("stack.done", { n: files.length }));
      await loadClass(folder);
    } catch (err) {
      toast("error", t("save.failed", { message: err instanceof Error ? err.message : String(err) }));
      setBusy(null);
    }
  };

  const nextField = (from: HTMLInputElement) => {
    const all = [...(rows.current?.querySelectorAll<HTMLInputElement>("[data-name]") ?? [])];
    all[all.indexOf(from) + 1]?.focus();
  };
  const heading = "mb-1.5 block text-[12px] font-semibold";

  return (
    <Dialog
      title={t("stack.title")}
      onClose={close}
      dismissable={!busy}
      width="w-[1040px]"
      footer={
        <>
          <p aria-live="polite" className="mr-auto self-center text-[12.5px] text-[var(--text-muted)]">
            {busy ? (
              t("stack.working", { n: busy.done, total: busy.total })
            ) : reading ? (
              t("stack.reading", { n: read.length, total: count })
            ) : (
              <>
                {t("stack.count", { n: copies.length })}
                {list.length > 0 && missing.length > 0 && ` · ${t("stack.missing", { n: missing.length, names: missing.slice(0, 4).join(", ") + (missing.length > 4 ? "…" : "") })}`}
                {list.length > 0 && unnamed > 0 && ` · ${t("stack.unnamedCount", { n: unnamed })}`}
              </>
            )}
          </p>
          <Button disabled={!!busy} onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" disabled={!!busy || reading || copies.length === 0} onClick={() => void create()}>
            <Users size={15} aria-hidden="true" /> {t("stack.create")}
          </Button>
        </>
      }
    >
      <div className="flex gap-5">
        <div className="w-64 shrink-0">
          <label className={heading} htmlFor={`${ids}-title`}>
            {t("stack.name")}
          </label>
          <input id={`${ids}-title`} value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} className={cx(inputClass, "mb-4 w-full")} />

          <fieldset className="mb-4">
            <legend className={heading}>{t("stack.cut")}</legend>
            <label className="mb-1.5 flex items-center gap-2">
              <input type="radio" name={`${ids}-mode`} checked={mode === "every"} onChange={() => recut(() => setMode("every"))} className="accent-accent-600" />
              <span>{t("stack.every")}</span>
              <input
                type="number"
                min={1}
                max={count}
                aria-label={t("stack.everyLabel")}
                value={everyText ?? every}
                onFocus={(e) => e.target.select()}
                onChange={(e) => recut(() => (setMode("every"), setEveryText(e.target.value)))}
                className={cx(inputClass, "h-7 w-14 text-center")}
              />
            </label>
            <label className="mb-1.5 flex items-center gap-2">
              <input type="radio" name={`${ids}-mode`} checked={mode === "blank"} onChange={() => recut(() => setMode("blank"))} className="accent-accent-600" />
              {t("stack.blank")}
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={dropBlank} onChange={(e) => setDropBlank(e.target.checked)} className="accent-accent-600" />
              {t("stack.drop", { n: blankCount })}
            </label>
          </fieldset>

          <label className={heading} htmlFor={`${ids}-list`}>
            {t("stack.list")}
          </label>
          <textarea
            id={`${ids}-list`}
            value={listText}
            rows={9}
            spellCheck={false}
            placeholder={t("stack.listPlaceholder")}
            aria-describedby={`${ids}-hint`}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => {
              setListText(e.target.value);
              setChosen({});
            }}
            className="scroll-thin w-full resize-y rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-2 py-1.5 text-[12.5px] leading-snug"
          />
          <p id={`${ids}-hint`} className="mb-2 text-[11.5px] leading-snug text-[var(--text-muted)]">
            {list.length ? t("stack.listCount", { n: list.length }) : t("stack.listHint")}
          </p>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={inOrder} onChange={(e) => setInOrder(e.target.checked)} className="mt-0.5 accent-accent-600" />
            {t("stack.inOrder")}
          </label>
        </div>

        <ol ref={rows} className="min-w-0 flex-1 space-y-2.5">
          {copies.map((copy, i) => {
            const front = read[copy.pages[0]];
            return (
              <li key={copy.first} className="flex gap-3 rounded-lg border border-[var(--panel-border)] p-2">
                <div className="aspect-[2.95] w-[380px] shrink-0 overflow-hidden rounded bg-white ring-1 ring-black/10">
                  {front?.strip && <img src={front.strip} alt={t("stack.stripAlt", { n: i + 1 })} className="w-full" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="mb-2 flex items-center gap-2">
                    <span className="w-6 shrink-0 text-right text-[12px] text-[var(--text-muted)] tabular-nums">{i + 1}</span>
                    <input
                      data-name
                      list={`${ids}-names`}
                      aria-label={t("stack.student", { n: i + 1 })}
                      value={names[i]}
                      placeholder={t("stack.unnamed", { n: i + 1 })}
                      maxLength={80}
                      aria-invalid={twice.has(names[i])}
                      title={twice.has(names[i]) ? t("stack.twice") : undefined}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => setChosen((c) => ({ ...c, [copy.first]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter") return;
                        e.preventDefault();
                        nextField(e.currentTarget);
                      }}
                      className={cx(inputClass, "min-w-0 flex-1 px-2 font-medium", twice.has(names[i]) && "border-amber-500")}
                    />
                  </div>
                  <div className="flex items-end gap-2 pl-8">
                    <div className="flex items-center rounded-md border border-[var(--panel-border)]">
                      <IconButton label={t("stack.shorter")} className="h-7 min-w-7" disabled={copy.scanned.length < 2} onClick={() => resize(copy.first, copy.scanned.length - 1)}>
                        <Minus size={13} />
                      </IconButton>
                      <span className="min-w-14 text-center text-[12px] tabular-nums">{t(copy.scanned.length > 1 ? "stack.pages" : "stack.page1", { n: copy.scanned.length })}</span>
                      <IconButton
                        label={t("stack.longer")}
                        className="h-7 min-w-7"
                        disabled={copy.first + copy.scanned.length >= count}
                        onClick={() => resize(copy.first, copy.scanned.length + 1)}
                      >
                        <Plus size={13} />
                      </IconButton>
                    </div>
                    <div className="flex min-w-0 flex-wrap gap-1" aria-hidden="true">
                      {copy.scanned.map((p) => (
                        <span
                          key={p}
                          title={`${p + 1}${blanks[p] ? ` · ${t("stack.blankPage")}` : ""}`}
                          className={cx("block h-[52px] w-[37px] overflow-hidden rounded-[2px] bg-white ring-1 ring-black/15", !copy.pages.includes(p) && "opacity-35")}
                        >
                          {read[p]?.thumb && <img src={read[p].thumb} alt="" className="w-full" />}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
        <datalist id={`${ids}-names`}>
          {missing.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
      </div>
    </Dialog>
  );
}
