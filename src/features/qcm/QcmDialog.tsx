/** Création d'un QCM : feuille de réponses à imprimer, corrigé et points. */
import { useState } from "react";
import { useT } from "../../i18n";
import { usePrefs } from "../../state/prefs";
import { activeTab, toast, useApp } from "../../state/store";
import { Button, cx, Dialog, inputClass } from "../../components/ui";
import { mcqDocument } from "../export/client";
import { fontFiles } from "../export/fontFiles";
import { addGeneratedPdf } from "../system/documents";
import { KeyGrid } from "./KeyGrid";
import { freeId, resizeKey, sameSheet, type Mcq } from "./score";
import { CHOICES, MAX_QUESTIONS } from "./sheet";

const MAX_SAVED = 60;

/** Garde un QCM en tête de liste. */
export function saveMcq(mcq: Mcq) {
  const { mcqs, set } = usePrefs.getState();
  set({ mcqs: [mcq, ...mcqs.filter((m) => !sameSheet(m, mcq))].slice(0, MAX_SAVED) });
}

/** Points d'une bonne et d'une mauvaise réponse, note finale. */
export function ScoreFields({ mcq, onChange }: { mcq: Mcq; onChange: (patch: Partial<Mcq>) => void }) {
  const t = useT();
  const field = cx(inputClass, "h-7 w-full text-center");
  const several = mcq.key.some((k) => k.length > 1);
  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        <label className="text-[11.5px] text-[var(--text-muted)]">
          {t("qcm.good")}
          <input type="number" min={0.25} max={100} step={0.25} value={mcq.good} onChange={(e) => Number(e.target.value) > 0 && onChange({ good: Number(e.target.value) })} className={field} />
        </label>
        <label className="text-[11.5px] text-[var(--text-muted)]">
          {t("qcm.bad")}
          <input type="number" min={-100} max={0} step={0.25} value={mcq.bad} onChange={(e) => Number(e.target.value) <= 0 && onChange({ bad: Number(e.target.value) })} className={field} />
        </label>
        <label className="text-[11.5px] text-[var(--text-muted)]">
          {t("qcm.outOf")}
          <input type="number" min={1} max={1000} value={mcq.outOf ?? ""} placeholder="—" onChange={(e) => onChange({ outOf: Number(e.target.value) > 0 ? Number(e.target.value) : null })} className={field} />
        </label>
      </div>
      {several && (
        <label className="mt-2 flex items-start gap-2 text-[12.5px]">
          <input type="checkbox" checked={mcq.partial} onChange={(e) => onChange({ partial: e.target.checked })} className="mt-0.5 accent-accent-600" />
          {t("qcm.partial")}
        </label>
      )}
    </>
  );
}

export function QcmDialog() {
  const t = useT();
  const close = useApp((s) => s.closeDialog);
  const saved = usePrefs((s) => s.mcqs);
  const fresh = (): Mcq => ({ id: freeId(saved), title: "", questions: 20, choices: 4, key: resizeKey([], 20, 4), good: 1, bad: 0, partial: false, outOf: 20 });
  const [mcq, setMcq] = useState<Mcq>(fresh);
  const [open] = useState(activeTab);
  const canInsert = open?.status === "ready" && !open.locked;
  const [insert, setInsert] = useState(false);
  const [busy, setBusy] = useState(false);
  const patch = (p: Partial<Mcq>) => setMcq((m) => ({ ...m, ...p }));
  // Une feuille d'une autre taille est un autre QCM : celles déjà imprimées gardent leur corrigé.
  const resize = (questions: number, choices: number) => patch({ questions, choices, key: resizeKey(mcq.key, questions, choices), ...(saved.some((m) => sameSheet(m, mcq)) ? { id: freeId(saved) } : {}) });
  const current = saved.findIndex((m) => sameSheet(m, mcq));
  const answered = mcq.key.filter((k) => k.length).length;

  const create = async () => {
    setBusy(true);
    try {
      const title = mcq.title.trim() || t("qcm.untitled");
      saveMcq({ ...mcq, title });
      const bytes = await mcqDocument(mcq, { title, name: t("qcm.sheetName"), group: t("qcm.sheetGroup"), how: t("qcm.sheetHow"), number: t("qcm.sheetNumber"), tens: t("qcm.sheetTens"), units: t("qcm.sheetUnits") }, await fontFiles());
      await addGeneratedPdf(bytes, `${title}.pdf`, insert && open ? open.id : null);
      close();
      toast("success", t("qcm.created"), { timeout: 9000 });
    } catch (err) {
      toast("error", t("error.generic", { message: err instanceof Error ? err.message : String(err) }));
      setBusy(false);
    }
  };

  const heading = "mb-1.5 block font-semibold";
  return (
    <Dialog
      title={t("qcm.createTitle")}
      onClose={close}
      width="w-[860px]"
      footer={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button
            disabled={busy || !answered}
            onClick={() => {
              saveMcq({ ...mcq, title: mcq.title.trim() || t("qcm.untitled") });
              close();
              toast("success", t("qcm.keySaved"));
            }}
          >
            {t("qcm.saveKey")}
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void create()}>
            {t("qcm.create")}
          </Button>
        </>
      }
    >
      <div className="flex gap-6">
        <div className="w-64 shrink-0 space-y-4">
          {saved.length > 0 && (
            <div>
              <label className={heading} htmlFor="qcm-saved">
                {t("qcm.saved")}
              </label>
              <select id="qcm-saved" className={cx(inputClass, "w-full")} value={current < 0 ? "" : current} onChange={(e) => setMcq(e.target.value === "" ? fresh() : saved[Number(e.target.value)])}>
                <option value="">{t("qcm.new")}</option>
                {saved.map((m, i) => (
                  <option key={i} value={i}>
                    {m.title || t("qcm.untitled")} ({m.questions})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className={heading} htmlFor="qcm-title">
              {t("stack.name")}
            </label>
            <input id="qcm-title" data-autofocus value={mcq.title} maxLength={120} placeholder={t("qcm.untitled")} onChange={(e) => patch({ title: e.target.value })} className={cx(inputClass, "w-full px-2")} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="font-semibold">
              {t("qcm.questions")}
              <input type="number" min={1} max={MAX_QUESTIONS} value={mcq.questions} onChange={(e) => resize(Math.min(MAX_QUESTIONS, Math.max(1, Math.round(Number(e.target.value)) || 1)), mcq.choices)} className={cx(inputClass, "mt-1.5 w-full text-center font-normal")} />
            </label>
            <label className="font-semibold">
              {t("qcm.choices")}
              <select value={mcq.choices} onChange={(e) => resize(mcq.questions, Number(e.target.value))} className={cx(inputClass, "mt-1.5 w-full font-normal")}>
                {Array.from({ length: CHOICES.max - CHOICES.min + 1 }, (_, i) => CHOICES.min + i).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset>
            <legend className={heading}>{t("qcm.points")}</legend>
            <ScoreFields mcq={mcq} onChange={patch} />
          </fieldset>
          {canInsert && (
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={insert} onChange={(e) => setInsert(e.target.checked)} className="mt-0.5 accent-accent-600" />
              {t("qcm.insert", { name: open.title })}
            </label>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className={heading}>
            {t("qcm.key")} <span className="font-normal text-[var(--text-muted)]">· {t("qcm.keyCount", { n: answered, total: mcq.questions })}</span>
          </p>
          <KeyGrid key={mcq.id} mcq={mcq} onChange={(key) => patch({ key })} />
          <p className="mt-3 text-[12px] leading-snug text-[var(--text-muted)]">{t("qcm.keyLater")}</p>
        </div>
      </div>
    </Dialog>
  );
}
