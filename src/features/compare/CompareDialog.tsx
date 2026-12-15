/** Choix des deux documents à comparer. */
import { ArrowUpDown, FolderOpen, GitCompareArrows } from "lucide-react";
import { useState } from "react";
import { useT } from "../../i18n";
import { basename } from "../../lib/bytes";
import { toast, useApp } from "../../state/store";
import { Button, Dialog, IconButton } from "../../components/ui";
import { backend } from "../system/backend";
import { startCompare, type ComparePick } from "./session";

const keyOf = (p: ComparePick | null) => (!p ? "" : p.kind === "tab" ? `tab:${p.tabId}` : `file:${p.path}`);

export function CompareDialog() {
  const t = useT();
  const tabs = useApp((s) => s.tabs);
  const active = useApp((s) => s.activeTabId);
  const ready = tabs.filter((tab) => tab.status === "ready");
  const [files, setFiles] = useState<{ path: string; name: string }[]>([]);
  // Le document affiché est proposé comme nouvelle version.
  const other = ready.find((tab) => tab.id !== active);
  const [left, setLeft] = useState<ComparePick | null>(other ? { kind: "tab", tabId: other.id } : null);
  const [right, setRight] = useState<ComparePick | null>(ready.some((tab) => tab.id === active) ? { kind: "tab", tabId: active! } : null);
  const [busy, setBusy] = useState(false);
  const close = () => useApp.getState().closeDialog();
  const valid = !!left && !!right && keyOf(left) !== keyOf(right);

  const browse = async (set: (p: ComparePick) => void) => {
    const [path] = await backend.openPdfDialog(false, t("compare.choose"));
    if (!path) return;
    const file = { path, name: basename(path) };
    setFiles((list) => (list.some((f) => f.path === path) ? list : [...list, file]));
    set({ kind: "file", ...file });
  };

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      await startCompare(left, right);
      close();
    } catch (err) {
      console.error(err);
      toast("error", t("compare.failed", { message: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(false);
    }
  };

  const choose = (value: string): ComparePick | null => {
    if (value.startsWith("tab:")) return { kind: "tab", tabId: value.slice(4) };
    if (value.startsWith("file:")) return { kind: "file", path: value.slice(5), name: basename(value.slice(5)) };
    return null;
  };

  const picker = (id: string, label: string, value: ComparePick | null, set: (p: ComparePick | null) => void) => (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-semibold">
        {label}
      </label>
      <div className="flex gap-2">
        <select
          id={id}
          value={keyOf(value)}
          onChange={(e) => set(choose(e.target.value))}
          className="h-8 min-w-0 flex-1 rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-2"
        >
          <option value="">{t("compare.none")}</option>
          {ready.length > 0 && (
            <optgroup label={t("compare.openTabs")}>
              {ready.map((tab) => (
                <option key={tab.id} value={`tab:${tab.id}`}>
                  {tab.title}
                </option>
              ))}
            </optgroup>
          )}
          {files.length > 0 && (
            <optgroup label={t("compare.files")}>
              {files.map((f) => (
                <option key={f.path} value={`file:${f.path}`}>
                  {f.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <Button onClick={() => void browse(set)}>
          <FolderOpen size={14} aria-hidden="true" /> {t("compare.browse")}
        </Button>
      </div>
    </div>
  );

  return (
    <Dialog
      title={t("compare.title")}
      onClose={close}
      width="w-[520px]"
      dismissable={!busy}
      footer={
        <>
          <Button onClick={close} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={!valid || busy}>
            <GitCompareArrows size={14} aria-hidden="true" /> {busy ? t("compare.working") : t("compare.start")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {picker("compare-left", t("compare.left"), left, setLeft)}
        <div className="flex justify-center">
          <IconButton
            label={t("compare.swap")}
            onClick={() => {
              setLeft(right);
              setRight(left);
            }}
          >
            <ArrowUpDown size={16} />
          </IconButton>
        </div>
        {picker("compare-right", t("compare.right"), right, setRight)}
        <p className="pt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">{t("compare.note")}</p>
      </div>
    </Dialog>
  );
}
