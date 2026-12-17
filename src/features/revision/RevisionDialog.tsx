/** Fiche de révision : les passages surlignés du cours, rangés par couleur, dans un PDF d'une ou deux pages. */
import { useEffect, useMemo, useState } from "react";
import { useT } from "../../i18n";
import { stripPdfExtension } from "../../lib/bytes";
import { usePrefs } from "../../state/prefs";
import { activeTab, toast, useApp } from "../../state/store";
import { Button, cx, Dialog, inputClass, Spinner } from "../../components/ui";
import { sheetDocument } from "../export/client";
import { fontFiles } from "../export/fontFiles";
import { addGeneratedPdf } from "../system/documents";
import { defaultDir } from "../system/save";
import { collectPassages, zoneImage, type Passage } from "./collect";
import { colorName, groupKey, groupsOf, sheetSections, type GroupKey } from "./groups";
import { startQuiz } from "./quiz";
import type { SheetItem } from "./sheet";

/** Zones sans texte reprises en image, au plus. */
const MAX_IMAGES = 60;

export function RevisionDialog() {
  const t = useT();
  const close = useApp((s) => s.closeDialog);
  const names = usePrefs((s) => s.highlightNames);
  const [tab] = useState(activeTab);
  const [passages, setPassages] = useState<Passage[] | null>(null);
  const [left, setLeft] = useState<ReadonlySet<GroupKey>>(new Set());
  const [title, setTitle] = useState(() => stripPdfExtension(tab?.title ?? ""));
  const [order, setOrder] = useState<"color" | "page">("color");
  const [columns, setColumns] = useState<1 | 2>(1);
  const [context, setContext] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!tab) return;
    let live = true;
    collectPassages(tab).then(
      (found) => live && setPassages(found),
      (err) => {
        console.warn("Surlignages illisibles", err);
        if (live) setPassages([]);
      },
    );
    return () => {
      live = false;
    };
  }, [tab]);

  const groups = useMemo(() => groupsOf(passages ?? []), [passages]);
  if (!tab) return null;

  const defaultName = (key: GroupKey) => {
    const name = t(colorName(key.replace("_", "")));
    return key.startsWith("_") ? t("revision.underlined", { color: name.toLocaleLowerCase() }) : name;
  };
  const nameOf = (key: GroupKey) => names[key]?.trim() || defaultName(key);
  const kept = groups.filter((g) => !left.has(g.key));
  const chosen = (passages ?? []).filter((p) => !left.has(groupKey(p)));
  const isolated = chosen.some((p) => p.sentence);

  const create = async () => {
    setBusy(true);
    try {
      const images = new Map<string, SheetItem["image"]>();
      for (const p of chosen.filter((x) => !x.text).slice(0, MAX_IMAGES)) {
        const image = await zoneImage(tab, p).catch(() => null);
        if (image) images.set(p.id, image);
      }
      const titles = new Map(kept.map((g) => [g.key, nameOf(g.key)]));
      const sections = sheetSections(chosen, images, { titles, order, context });
      const heading = title.trim() || stripPdfExtension(tab.title);
      const result = await sheetDocument(
        {
          title: heading,
          subtitle: t("revision.subtitle", { n: sections.reduce((sum, s) => sum + s.items.length, 0) }),
          sections,
          legend: order === "page" && kept.length > 1 ? kept.map((g) => ({ color: g.color, name: nameOf(g.key) })) : [],
          columns,
          pageLabel: t("revision.page"),
        },
        await fontFiles(),
      );
      close();
      await addGeneratedPdf(result.bytes, `${t("revision.fileName", { name: heading })}.pdf`, null, { folder: defaultDir(tab) });
      toast("success", t(result.pages > 1 ? "revision.createdMany" : "revision.createdOne", { n: result.pages }));
      if (result.missing) toast("info", t("annot.unsupportedChars"));
    } catch (err) {
      toast("error", t("revision.failed", { message: err instanceof Error ? err.message : String(err) }));
      setBusy(false);
    }
  };

  const cards = () => {
    close();
    useApp.getState().openDialog({ type: "cards", passages: chosen });
  };

  const test = () => {
    close();
    startQuiz(tab.id, chosen);
  };

  const choice = (active: boolean) =>
    cx(
      "flex h-8 cursor-pointer items-center justify-center rounded-md px-3 text-[12.5px] has-focus-visible:ring-2 has-focus-visible:ring-accent-500",
      active ? "bg-[var(--panel-bg)] font-medium shadow-sm" : "text-[var(--text-muted)]",
    );
  const segment = "grid grid-cols-2 gap-0.5 rounded-lg bg-black/5 p-0.5 dark:bg-white/10";

  return (
    <Dialog
      title={t("revision.title")}
      onClose={close}
      width="w-[540px]"
      footer={
        passages?.length ? (
          <>
            <Button disabled={!chosen.length || busy} onClick={test}>
              {t("revision.test")}
            </Button>
            <Button className="mr-auto" disabled={!chosen.length || busy} onClick={cards} title={t("cards.fromRevision")}>
              {t("cards.menu")}
            </Button>
            <Button onClick={close}>{t("common.cancel")}</Button>
            <Button variant="primary" disabled={!chosen.length || busy} onClick={() => void create()}>
              {t("revision.create")}
            </Button>
          </>
        ) : (
          <Button variant="primary" onClick={close}>
            {t("common.close")}
          </Button>
        )
      }
    >
      {!passages ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner label={t("revision.reading")} />
        </div>
      ) : !passages.length ? (
        <p className="leading-relaxed">{t("revision.empty")}</p>
      ) : (
        <>
          <p className="mb-3 text-[var(--text-muted)]">{t("revision.description")}</p>
          <label className="mb-1 block text-[12px] font-medium" htmlFor="revision-title">
            {t("revision.sheetTitle")}
          </label>
          <input id="revision-title" className={cx(inputClass, "mb-4 w-full px-2")} value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} />
          <fieldset>
            <legend className="mb-1 text-[12px] font-medium">{t("revision.colors")}</legend>
            <ul className="max-h-56 space-y-1.5 overflow-y-auto">
              {groups.map((g) => (
                <li key={g.key} className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    className="accent-accent-600"
                    aria-label={t("revision.keep", { name: nameOf(g.key) })}
                    checked={!left.has(g.key)}
                    onChange={(e) => {
                      const next = new Set(left);
                      if (e.target.checked) next.delete(g.key);
                      else next.add(g.key);
                      setLeft(next);
                    }}
                  />
                  <span className="relative block h-5 w-5 shrink-0 rounded ring-1 ring-black/15 dark:ring-white/30" style={g.underline ? undefined : { background: g.color }} aria-hidden="true">
                    {g.underline && <span className="absolute inset-x-0.5 bottom-1 block h-0.5" style={{ background: g.color }} />}
                  </span>
                  <input
                    className={cx(inputClass, "min-w-0 flex-1 px-2")}
                    aria-label={t("revision.nameOf", { color: defaultName(g.key) })}
                    placeholder={t("revision.namePlaceholder", { color: defaultName(g.key) })}
                    value={names[g.key] ?? ""}
                    maxLength={60}
                    disabled={left.has(g.key)}
                    onChange={(e) => {
                      const { [g.key]: _, ...rest } = names;
                      usePrefs.getState().set({ highlightNames: e.target.value ? { ...rest, [g.key]: e.target.value } : rest });
                    }}
                  />
                  <span className="w-10 shrink-0 text-right text-[12px] text-[var(--text-muted)] tabular-nums">{t("revision.count", { n: g.count })}</span>
                </li>
              ))}
            </ul>
          </fieldset>
          <div className="mt-4 grid grid-cols-2 gap-4">
            <div role="radiogroup" aria-label={t("revision.order")}>
              <span className="mb-1 block text-[12px] font-medium">{t("revision.order")}</span>
              <div className={segment}>
                {(["color", "page"] as const).map((id) => (
                  <label key={id} className={choice(order === id)}>
                    <input type="radio" name="revision-order" className="sr-only" checked={order === id} onChange={() => setOrder(id)} />
                    {t(id === "color" ? "revision.byColor" : "revision.byPage")}
                  </label>
                ))}
              </div>
            </div>
            <div role="radiogroup" aria-label={t("revision.columns")}>
              <span className="mb-1 block text-[12px] font-medium">{t("revision.columns")}</span>
              <div className={segment}>
                {([1, 2] as const).map((n) => (
                  <label key={n} className={choice(columns === n)}>
                    <input type="radio" name="revision-columns" className="sr-only" checked={columns === n} onChange={() => setColumns(n)} />
                    {t(n === 1 ? "revision.oneColumn" : "revision.twoColumns")}
                  </label>
                ))}
              </div>
            </div>
          </div>
          {isolated && (
            <label className="mt-4 flex items-start gap-2">
              <input type="checkbox" className="mt-0.5 accent-accent-600" checked={context} onChange={(e) => setContext(e.target.checked)} />
              <span>
                {t("revision.context")}
                <span className="block text-[12px] text-[var(--text-muted)]">{t("revision.contextHint")}</span>
              </span>
            </label>
          )}
        </>
      )}
    </Dialog>
  );
}
