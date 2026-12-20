/** Cartes de révision : paquets, écriture des cartes, séance de révision et impression. */
import { ArrowLeft, Check, FileDown, FileUp, Layers, Pencil, Play, Plus, Printer, RotateCcw, Sparkles, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { basename, stripPdfExtension } from "../../lib/bytes";
import { uid } from "../../lib/id";
import { activeTab, toast, useApp } from "../../state/store";
import { Button, cx, Dialog, IconButton, inputClass } from "../../components/ui";
import { cardsDocument } from "../export/client";
import { fontFiles } from "../export/fontFiles";
import { collectPassages, type Passage } from "../revision/collect";
import { can } from "../security/access";
import { backend } from "../system/backend";
import { addGeneratedPdf } from "../system/documents";
import { answered, cardFrom, dueCards, isReady, mergeCards, newCard, nextDay, nextQueue, shuffled, today, type Deck } from "./cards";
import { parseCards, toAnki } from "./exchange";
import { loadDecks, patchDeck, removeDeck, saveDeck, useDecks } from "./store";

interface Study {
  deckId: string;
  queue: string[];
  total: number;
  flipped: boolean;
  /** Cartes ratées au moins une fois. */
  missed: number;
}

/** Séance : une carte à la fois. */
function StudyView({ study, deck, onChange, onEnd }: { study: Study; deck: Deck; onChange: (s: Study) => void; onEnd: () => void }) {
  const t = useT();
  const card = deck.cards.find((c) => c.id === study.queue[0]);
  const ref = useRef<HTMLButtonElement>(null);
  const answer = useCallback(
    (known: boolean) => {
      if (!card) return;
      patchDeck(deck.id, (d) => ({
        ...d,
        cards: d.cards.map((c) => (c.id !== card.id ? c : answered(c, known))),
      }));
      onChange({ ...study, queue: nextQueue(study.queue, known), flipped: false, missed: study.missed + (known ? 0 : 1) });
      ref.current?.focus();
    },
    [card, deck.id, onChange, study],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !card) return;
      const known = { "1": false, ArrowLeft: false, "2": true, ArrowRight: true }[e.key];
      if (known === undefined || !study.flipped) return;
      e.preventDefault();
      e.stopPropagation();
      answer(known);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [answer, card, study.flipped]);

  if (!card) {
    const wait = nextDay(deck);
    return (
      <div className="py-10 text-center">
        <Sparkles size={40} className="mx-auto mb-3 text-accent-600" aria-hidden="true" />
        <p className="mb-1 text-[17px] font-semibold">{t("cards.finished")}</p>
        <p className="mb-5 text-[var(--text-muted)]">
          {t("cards.reviewed", { n: study.total })}
          {wait !== null && wait > 0 && ` ${t(wait === 1 ? "cards.tomorrow" : "cards.inDays", { n: wait })}`}
        </p>
        <Button variant="primary" data-autofocus onClick={onEnd}>
          {t("cards.back")}
        </Button>
      </div>
    );
  }
  const left = new Set(study.queue).size;
  return (
    <div>
      <div className="mb-3 flex items-center gap-3 text-[12.5px] text-[var(--text-muted)]">
        <Button variant="ghost" onClick={onEnd}>
          <ArrowLeft size={15} aria-hidden="true" /> {t("cards.stop")}
        </Button>
        <div className="h-1.5 flex-1 overflow-hidden rounded bg-[var(--app-bg)]">
          <div className="h-full bg-accent-600 transition-[width]" style={{ width: `${((study.total - left) / study.total) * 100}%` }} />
        </div>
        <span aria-live="polite" className="tabular-nums">
          {t("cards.left", { n: left })}
        </span>
      </div>
      <button
        ref={ref}
        type="button"
        data-autofocus
        autoFocus
        aria-live="polite"
        onClick={() => onChange({ ...study, flipped: !study.flipped })}
        className="flex min-h-72 w-full flex-col items-center justify-center gap-5 rounded-xl border border-[var(--panel-border)] bg-[var(--app-bg)] px-10 py-8 text-center shadow-sm"
      >
        <span className={cx("whitespace-pre-wrap", study.flipped ? "text-[15px] text-[var(--text-muted)]" : "text-[21px] leading-snug font-semibold")}>{card.front}</span>
        {study.flipped ? <span className="border-t border-[var(--panel-border)] pt-5 text-[20px] leading-snug whitespace-pre-wrap">{card.back}</span> : <span className="text-[12px] text-[var(--text-muted)]">{t("cards.flip")}</span>}
      </button>
      <div className={cx("mt-4 flex justify-center gap-3", !study.flipped && "invisible")}>
        <Button className="h-11 px-6" onClick={() => answer(false)}>
          <RotateCcw size={16} aria-hidden="true" /> {t("cards.again")} <kbd className="text-[11px] opacity-60">1</kbd>
        </Button>
        <Button variant="primary" className="h-11 px-6" onClick={() => answer(true)}>
          <Check size={16} aria-hidden="true" /> {t("cards.known")} <kbd className="text-[11px] opacity-70">2</kbd>
        </Button>
      </div>
    </div>
  );
}

/** Écriture des cartes d'un paquet. */
function EditView({ deck, onChange }: { deck: Deck; onChange: (d: Deck) => void }) {
  const t = useT();
  const list = useRef<HTMLUListElement>(null);
  const added = useRef(false);
  useEffect(() => {
    if (!added.current) return;
    added.current = false;
    const fields = list.current?.querySelectorAll<HTMLTextAreaElement>("textarea[data-front]");
    fields?.[fields.length - 1]?.focus();
  }, [deck.cards.length]);
  const patch = (id: string, change: { front?: string; back?: string }) => onChange({ ...deck, cards: deck.cards.map((c) => (c.id === id ? { ...c, ...change } : c)) });
  const area = "scroll-thin min-h-14 w-full resize-y rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-2 py-1.5 text-[13px] leading-snug";
  return (
    <>
      <label className="mb-4 flex items-center gap-3">
        <span className="shrink-0 font-semibold">{t("cards.title")}</span>
        <input value={deck.title} maxLength={120} onChange={(e) => onChange({ ...deck, title: e.target.value })} className={cx(inputClass, "min-w-0 flex-1 px-2")} />
      </label>
      {deck.cards.length === 0 && <p className="mb-3 rounded-md bg-[var(--app-bg)] px-3 py-3 leading-relaxed text-[var(--text-muted)]">{t("cards.noPassage")}</p>}
      <ul ref={list} className="mb-3 space-y-2">
        {deck.cards.map((c, i) => (
          <li key={c.id} className="flex items-start gap-2">
            <span className="w-6 pt-2 text-right text-[12px] text-[var(--text-muted)] tabular-nums">{i + 1}</span>
            <textarea data-front rows={2} maxLength={600} value={c.front} placeholder={t("cards.front")} aria-label={`${t("cards.front")} ${i + 1}`} onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()} onChange={(e) => patch(c.id, { front: e.target.value })} className={area} />
            <textarea
              rows={2}
              maxLength={600}
              value={c.back}
              placeholder={t("cards.backPlaceholder")}
              aria-label={`${t("cards.answer")} ${i + 1}`}
              onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}
              onChange={(e) => patch(c.id, { back: e.target.value })}
              className={cx(area, c.front.trim() && !c.back.trim() && "border-amber-500")}
            />
            <IconButton label={t("cards.removeCard")} onClick={() => onChange({ ...deck, cards: deck.cards.filter((x) => x.id !== c.id) })}>
              <Trash2 size={15} />
            </IconButton>
          </li>
        ))}
      </ul>
      <Button
        onClick={() => {
          added.current = true;
          onChange({ ...deck, cards: [...deck.cards, newCard()] });
        }}
      >
        <Plus size={15} aria-hidden="true" /> {t("cards.add")}
      </Button>
    </>
  );
}

export function CardsDialog({ passages }: { passages?: Passage[] }) {
  const t = useT();
  const close = useApp((s) => s.closeDialog);
  const { decks, loaded } = useDecks();
  const [tab] = useState(activeTab);
  const source = tab?.status === "ready" && can(tab, "copy") ? tab : null;
  const [edited, setEdited] = useState<Deck | null>(null);
  const [study, setStudy] = useState<Study | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void loadDecks();
  }, []);

  /** Cartes du document ouvert ; un paquet du même nom est complété, pas remplacé. */
  const fromDocument = async (found?: Passage[]) => {
    if (!source) return;
    setBusy(true);
    const title = stripPdfExtension(source.title).slice(0, 120);
    const made = (found ?? (await collectPassages(source))).flatMap((p) => cardFrom(p) ?? []);
    const old = useDecks.getState().decks.find((d) => d.title === title);
    setEdited({ id: old?.id ?? uid("d"), title, cards: mergeCards(old?.cards ?? [], made) });
    setBusy(false);
  };
  const started = useRef(false);
  useEffect(() => {
    if (!loaded || !passages || started.current) return;
    started.current = true;
    void fromDocument(passages);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  const begin = (deck: Deck, all = false) => {
    const list = all ? deck.cards.filter(isReady) : dueCards(deck);
    setStudy({ deckId: deck.id, queue: shuffled(list.map((c) => c.id), Date.now()), total: list.length, flipped: false, missed: 0 });
  };

  const print = async (deck: Deck) => {
    setBusy(true);
    try {
      const bytes = await cardsDocument(deck.title, deck.cards.filter(isReady).map(({ front, back }) => ({ front, back })), await fontFiles());
      await addGeneratedPdf(bytes, `${t("cards.fileName", { name: deck.title || t("cards.heading") })}.pdf`, null);
      close();
      toast("info", t("cards.printNote"), { timeout: 12000 });
    } catch (err) {
      toast("error", t("error.generic", { message: err instanceof Error ? err.message : String(err) }));
      setBusy(false);
    }
  };

  /** Paquet pour Anki : un fichier texte qu'Anki importe tel quel. */
  const exportAnki = async (deck: Deck) => {
    try {
      const text = toAnki(deck.title, deck.cards.filter(isReady));
      const path = await backend.exportFile(`${t("cards.ankiFileName", { name: deck.title || t("cards.heading") })}.txt`, new TextEncoder().encode(text), "text/plain");
      if (path) toast("success", t("cards.ankiDone", { name: basename(path) }), { timeout: 12000 });
    } catch (err) {
      toast("error", t("error.generic", { message: err instanceof Error ? err.message : String(err) }));
    }
  };

  /** Cartes d'Anki ou d'un tableur : relues avant d'être gardées, un paquet du même nom est complété. */
  const importCards = async () => {
    try {
      const file = await backend.importTextFile(["txt", "csv", "tsv"], t("cards.importFilter"), t("cards.importTitle"));
      if (!file) return;
      const { title, cards } = parseCards(file.text);
      if (!cards.length) {
        toast("error", t("cards.importEmpty", { name: file.name }), { timeout: 12000 });
        return;
      }
      const name = (title ?? file.name).trim().slice(0, 120) || t("cards.heading");
      const old = useDecks.getState().decks.find((d) => d.title === name);
      setEdited({ id: old?.id ?? uid("d"), title: name, cards: mergeCards(old?.cards ?? [], cards) });
    } catch (err) {
      toast("error", t("error.generic", { message: err instanceof Error ? err.message : String(err) }));
    }
  };

  const studied = study && decks.find((d) => d.id === study.deckId);
  const ready = edited?.cards.filter(isReady).length ?? 0;
  const keep = () => {
    if (!edited) return;
    const deck = { ...edited, title: edited.title.trim() || t("cards.heading"), cards: edited.cards.filter((c) => c.front.trim() || c.back.trim()) };
    saveDeck(deck);
    return deck;
  };

  return (
    <Dialog
      title={studied ? studied.title : edited ? t("cards.editTitle") : t("cards.heading")}
      onClose={close}
      width="w-[780px]"
      footer={
        study ? undefined : edited ? (
          <>
            <span className="mr-auto self-center text-[12.5px] text-[var(--text-muted)]">{t("cards.readyCount", { n: ready })}</span>
            <Button onClick={() => setEdited(null)}>{t("common.cancel")}</Button>
            <Button
              disabled={!ready}
              onClick={() => {
                keep();
                setEdited(null);
              }}
            >
              {t("cards.save")}
            </Button>
            <Button
              variant="primary"
              disabled={!ready}
              onClick={() => {
                const deck = keep();
                setEdited(null);
                if (deck) begin(deck, !dueCards(deck).length);
              }}
            >
              <Play size={14} aria-hidden="true" /> {t("cards.saveAndStudy")}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setEdited({ id: uid("d"), title: "", cards: [newCard()] })}>
              <Plus size={15} aria-hidden="true" /> {t("cards.newDeck")}
            </Button>
            <Button variant="ghost" title={t("cards.importHint")} onClick={() => void importCards()}>
              <FileUp size={15} aria-hidden="true" /> {t("cards.import")}
            </Button>
            <span className="mr-auto" />
            {source && (
              <Button variant="primary" disabled={busy || !loaded} onClick={() => void fromDocument()}>
                <Layers size={15} aria-hidden="true" /> <span className="max-w-72 truncate">{t("cards.fromDocument", { name: source.title })}</span>
              </Button>
            )}
          </>
        )
      }
    >
      {study && studied ? (
        <StudyView study={study} deck={studied} onChange={setStudy} onEnd={() => setStudy(null)} />
      ) : edited ? (
        <EditView deck={edited} onChange={setEdited} />
      ) : decks.length === 0 ? (
        <p className="py-6 text-center leading-relaxed text-[var(--text-muted)]">{t(source ? "cards.empty" : "cards.emptyNoDocument")}</p>
      ) : (
        <ul className="divide-y divide-[var(--panel-border)]">
          {decks.map((deck) => {
            const due = dueCards(deck).length;
            const wait = nextDay(deck, today());
            return (
              <li key={deck.id} className="flex items-center gap-2 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{deck.title}</p>
                  <p className={cx("text-[12px]", due ? "font-medium text-accent-700 dark:text-accent-300" : "text-[var(--text-muted)]")}>
                    {t("cards.count", { n: deck.cards.filter(isReady).length })} · {due ? t("cards.due", { n: due }) : wait === null ? "" : t(wait === 1 ? "cards.nextTomorrow" : "cards.nextInDays", { n: wait })}
                  </p>
                </div>
                <Button variant={due ? "primary" : "secondary"} disabled={!deck.cards.some(isReady)} onClick={() => begin(deck, !due)}>
                  <Play size={14} aria-hidden="true" /> {t(due ? "cards.study" : "cards.studyAll")}
                </Button>
                <IconButton label={t("cards.edit")} onClick={() => setEdited(deck)}>
                  <Pencil size={15} />
                </IconButton>
                <IconButton label={t("cards.print")} disabled={busy || !deck.cards.some(isReady)} onClick={() => void print(deck)}>
                  <Printer size={15} />
                </IconButton>
                <IconButton label={t("cards.exportAnki")} disabled={!deck.cards.some(isReady)} onClick={() => void exportAnki(deck)}>
                  <FileDown size={15} />
                </IconButton>
                <IconButton
                  label={t("cards.remove")}
                  onClick={() => {
                    removeDeck(deck.id);
                    toast("info", t("cards.removed", { name: deck.title }), { timeout: 9000, action: { label: t("toolbar.undo"), run: () => saveDeck(deck) } });
                  }}
                >
                  <X size={16} />
                </IconButton>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
