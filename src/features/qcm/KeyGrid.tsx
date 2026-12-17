/** Corrigé d'un QCM, à cliquer ou à taper. */
import { useState } from "react";
import { useT } from "../../i18n";
import { cx, inputClass } from "../../components/ui";
import { lettersOf, parseKey, type Mcq } from "./score";
import { letterOf } from "./sheet";

export function KeyGrid({ mcq, onChange }: { mcq: Pick<Mcq, "questions" | "choices" | "key">; onChange: (key: number[][]) => void }) {
  const t = useT();
  const [typed, setTyped] = useState("");
  const toggle = (q: number, c: number) => onChange(mcq.key.map((k, i) => (i !== q ? k : k.includes(c) ? k.filter((x) => x !== c) : [...k, c].sort((a, b) => a - b))));
  const parsed = typed.trim() ? parseKey(typed, mcq.questions, mcq.choices) : null;
  const bad = typed.trim() !== "" && !parsed;
  return (
    <div>
      <input
        value={typed}
        spellCheck={false}
        aria-label={t("qcm.typeKey")}
        aria-invalid={bad}
        placeholder={t("qcm.typeKeyHint")}
        onKeyDown={(e) => e.stopPropagation()}
        onChange={(e) => {
          setTyped(e.target.value);
          const key = parseKey(e.target.value, mcq.questions, mcq.choices);
          if (key) onChange(key);
        }}
        className={cx(inputClass, "mb-2 w-full px-2", bad && "border-amber-500")}
      />
      <ol className="grid grid-flow-col gap-x-6 gap-y-1" style={{ gridTemplateRows: `repeat(${Math.ceil(mcq.questions / Math.max(1, Math.ceil(mcq.questions / 15)))}, auto)` }}>
        {mcq.key.map((k, q) => (
          <li key={q} className="flex items-center gap-1">
            <span className={cx("w-6 text-right text-[12px] tabular-nums", k.length ? "font-semibold" : "text-[var(--text-muted)]")}>{q + 1}</span>
            {Array.from({ length: mcq.choices }, (_, c) => (
              <button
                key={c}
                type="button"
                aria-pressed={k.includes(c)}
                aria-label={t("qcm.keyOf", { q: q + 1, letter: letterOf(c) })}
                title={lettersOf(k)}
                onClick={() => toggle(q, c)}
                className={cx("h-6 w-6 rounded border text-[11.5px] font-medium", k.includes(c) ? "border-green-700 bg-green-700 text-white" : "border-[var(--panel-border)] text-[var(--text-muted)] hover:border-green-700")}
              >
                {letterOf(c)}
              </button>
            ))}
          </li>
        ))}
      </ol>
    </div>
  );
}
