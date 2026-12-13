/**
 * Panneaux de la barre latérale : pièces jointes du document et calques (contenu facultatif).
 */
import { ChevronRight, Download, FileText, Paperclip } from "lucide-react";
import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import { formatBytes } from "../../lib/format";
import { usePrefs } from "../../state/prefs";
import { allSources, layerConfig, resources } from "../../state/registry";
import { toast, useApp } from "../../state/store";
import type { Tab } from "../../state/types";
import { cx, IconButton } from "../../components/ui";
import { GOLIATH_ATTACHMENT } from "../export/goliathData";
import { backend } from "../system/backend";
import { openBytes } from "../system/documents";
import type { OptionalContentConfig } from "../viewer/pdfjs";

interface AttachmentInfo {
  id: string;
  filename: string;
  description: string;
  content: Uint8Array | null;
}

const isPdfName = (name: string) => /\.pdf$/i.test(name);

/** Pièces jointes du document d'origine (sans le calque d'édition de Goliath). */
export function AttachmentsPanel({ tab }: { tab: Tab }) {
  const t = useT();
  const lang = usePrefs((s) => s.language);
  const [items, setItems] = useState<AttachmentInfo[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    const res = resources(tab.id);
    const pdf = res.baseKey ? res.sources.get(res.baseKey)?.pdf : undefined;
    if (!pdf) {
      setItems([]);
      return;
    }
    void pdf
      .getAttachments()
      .then((map) => {
        if (cancelled) return;
        const list = [...(map?.entries() ?? [])]
          .filter(([, a]) => a.filename !== GOLIATH_ATTACHMENT)
          .map(([id, a]) => ({ id, filename: a.filename || id, description: a.description ?? "", content: a.content ?? null }));
        setItems(list);
      })
      .catch(() => !cancelled && setItems([]));
    return () => {
      cancelled = true;
    };
  }, [tab.id]);

  const contentOf = async (item: AttachmentInfo): Promise<Uint8Array | null> => {
    if (item.content) return item.content;
    const res = resources(tab.id);
    const pdf = res.baseKey ? res.sources.get(res.baseKey)?.pdf : undefined;
    return pdf ? pdf.getAttachmentContent(item.id) : null;
  };

  const save = async (item: AttachmentInfo) => {
    try {
      const bytes = await contentOf(item);
      if (!bytes) throw new Error("empty");
      const path = await backend.exportFile(item.filename, bytes);
      if (path) toast("success", t("attachments.saved", { name: item.filename }));
    } catch (err) {
      console.warn(err);
      toast("error", t("attachments.failed"));
    }
  };

  const open = async (item: AttachmentInfo) => {
    try {
      const bytes = await contentOf(item);
      if (!bytes) throw new Error("empty");
      await openBytes(bytes.slice(), item.filename);
    } catch (err) {
      console.warn(err);
      toast("error", t("attachments.failed"));
    }
  };

  if (items === null) return null;
  if (items.length === 0) return <p className="p-4 text-[var(--text-muted)]">{t("attachments.none")}</p>;
  return (
    <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-1.5">
      <p className="px-1.5 pb-1.5 text-[11.5px] leading-snug text-[var(--text-muted)]">{t("attachments.note")}</p>
      <ul className="space-y-0.5">
        {items.map((item) => {
          const pdf = isPdfName(item.filename);
          return (
            <li key={item.id} className="group flex items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-black/5 dark:hover:bg-white/5">
              {pdf ? <FileText size={15} className="shrink-0 text-red-600" aria-hidden="true" /> : <Paperclip size={15} className="shrink-0 text-[var(--text-muted)]" aria-hidden="true" />}
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                title={[item.filename, item.description].filter(Boolean).join("\n")}
                onDoubleClick={() => void (pdf ? open(item) : save(item))}
                onKeyDown={(e) => e.key === "Enter" && void (pdf ? open(item) : save(item))}
              >
                <span className="block truncate text-[12.5px]">{item.filename}</span>
                {item.content && <span className="block text-[11px] text-[var(--text-muted)]">{formatBytes(item.content.length, lang)}</span>}
              </button>
              {pdf && (
                <IconButton label={t("attachments.open")} onClick={() => void open(item)} className="h-7 w-7">
                  <FileText size={14} />
                </IconButton>
              )}
              <IconButton label={t("attachments.save")} onClick={() => void save(item)} className="h-7 w-7">
                <Download size={14} />
              </IconButton>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

type OrderItem = string | { name: string | null; order: OrderItem[] };

interface LayerSource {
  key: string;
  name: string;
  config: OptionalContentConfig;
}

function LayerList({ source, items, depth, onToggle }: { source: LayerSource; items: OrderItem[]; depth: number; onToggle: () => void }) {
  return (
    <ul role={depth === 0 ? "tree" : "group"}>
      {items.map((item, i) => {
        if (typeof item === "object" && item) return <LayerGroup key={i} source={source} item={item} depth={depth} onToggle={onToggle} />;
        const group = source.config.getGroup(item) as { name?: string | null; visible: boolean } | null;
        if (!group) return null;
        return (
          <li key={item} role="treeitem" aria-selected={false} style={{ paddingLeft: 6 + depth * 14 }}>
            <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-black/5 dark:hover:bg-white/5">
              <input
                type="checkbox"
                checked={group.visible}
                onChange={(e) => {
                  source.config.setVisibility(item, e.target.checked);
                  onToggle();
                }}
                className="accent-accent-600"
              />
              <span className="min-w-0 flex-1 truncate text-[12.5px]" title={group.name ?? ""}>
                {group.name || "—"}
              </span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}

function LayerGroup({ source, item, depth, onToggle }: { source: LayerSource; item: { name: string | null; order: OrderItem[] }; depth: number; onToggle: () => void }) {
  const [open, setOpen] = useState(true);
  if (!item.name) return <LayerList source={source} items={item.order} depth={depth} onToggle={onToggle} />;
  return (
    <li role="treeitem" aria-expanded={open} aria-selected={false}>
      <button type="button" className="flex w-full items-center gap-1 px-1.5 py-1 text-left text-[12.5px] font-medium" style={{ paddingLeft: 6 + depth * 14 }} onClick={() => setOpen((v) => !v)}>
        <ChevronRight size={13} className={cx("transition-transform", open && "rotate-90")} aria-hidden="true" />
        {item.name}
      </button>
      {open && <LayerList source={source} items={item.order} depth={depth + 1} onToggle={onToggle} />}
    </li>
  );
}

/** Calques du document : afficher ou masquer des parties de la page (plans, cartes). */
export function LayersPanel({ tab }: { tab: Tab }) {
  const t = useT();
  const [sources, setSources] = useState<LayerSource[] | null>(null);
  const [, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      allSources(tab.id).map(async (s) => {
        try {
          const config = await layerConfig(tab.id, s.key);
          return config && config.getOrder()?.length ? { key: s.key, name: s.name, config } : null;
        } catch {
          return null;
        }
      }),
    ).then((list) => !cancelled && setSources(list.filter((x): x is LayerSource => x !== null)));
    return () => {
      cancelled = true;
    };
  }, [tab.id]);

  const onToggle = () => {
    setVersion((v) => v + 1);
    useApp.setState((s) => ({ layersVersion: s.layersVersion + 1 }));
  };

  if (sources === null) return null;
  if (sources.length === 0) return <p className="p-4 text-[var(--text-muted)]">{t("layers.none")}</p>;
  return (
    <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-1.5">
      <p className="px-1.5 pb-1.5 text-[11.5px] leading-snug text-[var(--text-muted)]">{t("layers.note")}</p>
      {sources.map((source) => (
        <section key={source.key} aria-label={source.name}>
          {sources.length > 1 && <h4 className="truncate px-1.5 pt-1.5 pb-0.5 text-[11px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">{source.name}</h4>}
          <LayerList source={source} items={source.config.getOrder() as OrderItem[]} depth={0} onToggle={onToggle} />
        </section>
      ))}
    </div>
  );
}
