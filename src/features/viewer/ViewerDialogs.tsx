/**
 * Boîtes de dialogue de consultation : confirmation d'ouverture d'un lien externe et
 * propriétés du document.
 */
import { ExternalLink } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { formatDate, useT } from "../../i18n";
import { basename } from "../../lib/bytes";
import { usePrefs } from "../../state/prefs";
import { resources } from "../../state/registry";
import { useActiveTab, useApp } from "../../state/store";
import { Button, Dialog } from "../../components/ui";
import { allows, cipherName, isUnrestricted, type Permission } from "../security/security";
import { backend } from "../system/backend";
import { runCommand } from "../system/commands";
import { displaySize } from "../pages/pageOps";
import { launchUrl, linkHost } from "./links";
import { PDFDateString, PermissionFlag } from "./pdfjs";

const close = () => useApp.getState().closeDialog();

// ---------------------------------------------------------------------------------------------
// Lien externe
// ---------------------------------------------------------------------------------------------

export function OpenLinkDialog({ url }: { url: string }) {
  const t = useT();
  const [remember, setRemember] = useState(false);
  const host = linkHost(url);
  const mail = host === "mailto:";
  const open = () => {
    if (remember && host) {
      const prefs = usePrefs.getState();
      if (!prefs.trustedLinkHosts.includes(host)) prefs.set({ trustedLinkHosts: [...prefs.trustedLinkHosts, host] });
    }
    close();
    void launchUrl(url);
  };
  return (
    <Dialog
      title={t(mail ? "link.mailTitle" : "link.title")}
      onClose={close}
      width="w-[480px]"
      describedBy="open-link-desc"
      footer={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant="primary" autoFocus onClick={open}>
            <ExternalLink size={14} aria-hidden="true" /> {t(mail ? "link.openMail" : "link.open")}
          </Button>
        </>
      }
    >
      <p id="open-link-desc" className="mb-3 leading-relaxed">
        {t(mail ? "link.mailMessage" : "link.message")}
      </p>
      <p className="mb-3 rounded-md bg-[var(--app-bg)] px-2.5 py-2 font-mono text-[12px] break-all select-text">{url}</p>
      {host && (
        <label className="flex items-center gap-2 text-[12.5px]">
          <input type="checkbox" className="accent-accent-600" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          {mail ? t("link.rememberMail") : t("link.remember", { host })}
        </label>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------
// Propriétés du document
// ---------------------------------------------------------------------------------------------

interface Info {
  Title?: string;
  Author?: string;
  Subject?: string;
  Keywords?: string;
  Creator?: string;
  Producer?: string;
  CreationDate?: string;
  ModDate?: string;
  PDFFormatVersion?: string;
  IsLinearized?: boolean;
  IsAcroFormPresent?: boolean;
  IsXFAPresent?: boolean;
  IsSignaturesPresent?: boolean;
  Language?: string | null;
  EncryptFilterName?: string | null;
}

interface Details {
  info: Info;
  dcTitle: string | null;
  permissions: number[] | null;
  tagged: boolean;
  fileSize: number | null;
  attachments: number;
  labels: boolean;
}

function pdfDate(value: string | undefined, lang: "fr" | "en"): string {
  if (!value) return "—";
  const date = PDFDateString.toDateObject(value);
  return date ? formatDate(date.getTime(), lang) : value;
}

function formatSize(bytes: number, lang: "fr" | "en"): string {
  const nf = new Intl.NumberFormat(lang === "fr" ? "fr-FR" : "en-US", { maximumFractionDigits: 1 });
  if (bytes < 1024) return `${bytes} o`.replace(" o", lang === "fr" ? " o" : " B");
  const units = lang === "fr" ? ["Ko", "Mo", "Go"] : ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${nf.format(v)} ${units[u]} (${new Intl.NumberFormat(lang === "fr" ? "fr-FR" : "en-US").format(bytes)} ${lang === "fr" ? "octets" : "bytes"})`;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-[var(--text-muted)]">{label}</dt>
      <dd className="min-w-0 break-words select-text">{children || "—"}</dd>
    </>
  );
}

export function DocPropertiesDialog() {
  const t = useT();
  const lang = usePrefs((s) => s.language);
  const tab = useActiveTab();
  const [details, setDetails] = useState<Details | null>(null);

  useEffect(() => {
    if (!tab) return;
    const res = resources(tab.id);
    const source = res.baseKey ? res.sources.get(res.baseKey) : undefined;
    let cancelled = false;
    void (async () => {
      const empty: Details = { info: {}, dcTitle: null, permissions: null, tagged: false, fileSize: null, attachments: 0, labels: false };
      if (!source) {
        setDetails(empty);
        return;
      }
      const pdf = source.pdf;
      const [meta, permissions, markInfo, attachments, labels] = await Promise.all([
        pdf.getMetadata().catch(() => null),
        pdf.getPermissions().catch(() => null),
        pdf.getMarkInfo().catch(() => null),
        pdf.getAttachments().catch(() => null),
        pdf.getPageLabels().catch(() => null),
      ]);
      let fileSize: number | null = null;
      if (tab.filePath) fileSize = await backend.fileInfo(tab.filePath).then((i) => i.size, () => null);
      if (cancelled) return;
      const attachmentCount = attachments ? [...(attachments as Map<string, { filename: string }>).values()].filter((a) => a.filename !== "goliath-edits.json").length : 0;
      setDetails({
        info: (meta?.info ?? {}) as Info,
        dcTitle: meta?.metadata?.get("dc:title") ?? null,
        permissions: permissions as number[] | null,
        tagged: !!markInfo?.Marked,
        fileSize: fileSize ?? source.bytes.length,
        attachments: attachmentCount,
        labels: !!labels?.some((l: string, i: number) => l !== String(i + 1)),
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [tab]);

  if (!tab) return null;
  const page = tab.model.pages[tab.view.page];
  const size = page ? displaySize(page) : null;
  const mm = (pt: number) => Math.round((pt * 25.4) / 72);
  const inch = (pt: number) => Math.round((pt / 72) * 100) / 100;
  const info = details?.info ?? {};
  const yes = t("docProps.yes");
  const no = t("docProps.no");
  // Protection appliquée au prochain enregistrement, ou protection inconnue lue par PDF.js.
  const { security } = tab.model;
  const unsupported = tab.locked && tab.restrictions === null;
  const granted = (flag: number, permission: Permission) =>
    (security ? allows(security.p, permission) : !details?.permissions || details.permissions.includes(flag)) ? t("docProps.allowed") : t("docProps.denied");

  return (
    <Dialog title={t("docProps.title")} onClose={close} width="w-[580px]" footer={<Button variant="primary" autoFocus onClick={close}>{t("about.close")}</Button>}>
      {!details ? (
        <p className="text-[var(--text-muted)]">{t("common.loading")}</p>
      ) : (
        <div className="space-y-5 text-[13px]">
          <section>
            <h3 className="mb-2 text-[12px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">{t("docProps.description")}</h3>
            <dl className="grid grid-cols-[150px_1fr] gap-x-4 gap-y-1.5">
              <Field label={t("docProps.file")}>{tab.filePath ? basename(tab.filePath) : tab.title}</Field>
              {tab.filePath && <Field label={t("docProps.location")}>{tab.filePath.replace(/[\\/][^\\/]*$/, "")}</Field>}
              <Field label={t("docProps.docTitle")}>{info.Title || details.dcTitle}</Field>
              <Field label={t("docProps.author")}>{info.Author}</Field>
              <Field label={t("docProps.subject")}>{info.Subject}</Field>
              <Field label={t("docProps.keywords")}>{info.Keywords}</Field>
              <Field label={t("docProps.created")}>{pdfDate(info.CreationDate, lang)}</Field>
              <Field label={t("docProps.modified")}>{pdfDate(info.ModDate, lang)}</Field>
              <Field label={t("docProps.creator")}>{info.Creator}</Field>
              <Field label={t("docProps.producer")}>{info.Producer}</Field>
            </dl>
          </section>
          <section>
            <h3 className="mb-2 text-[12px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">{t("docProps.advanced")}</h3>
            <dl className="grid grid-cols-[150px_1fr] gap-x-4 gap-y-1.5">
              <Field label={t("docProps.version")}>{info.PDFFormatVersion ? `PDF ${info.PDFFormatVersion}` : null}</Field>
              <Field label={t("docProps.fileSize")}>{details.fileSize !== null ? formatSize(details.fileSize, lang) : null}</Field>
              <Field label={t("docProps.pages")}>{String(tab.model.pages.length)}</Field>
              <Field label={t("docProps.pageSize")}>
                {size ? `${mm(size.w)} × ${mm(size.h)} mm (${inch(size.w)} × ${inch(size.h)} in)` : null}
              </Field>
              <Field label={t("docProps.fastWeb")}>{info.IsLinearized ? yes : no}</Field>
              <Field label={t("docProps.tagged")}>{details.tagged ? yes : no}</Field>
              <Field label={t("docProps.forms")}>{info.IsXFAPresent ? "XFA" : info.IsAcroFormPresent ? yes : no}</Field>
              <Field label={t("docProps.signatures")}>{info.IsSignaturesPresent ? yes : no}</Field>
              <Field label={t("docProps.attachments")}>{String(details.attachments)}</Field>
              <Field label={t("docProps.pageLabels")}>{details.labels ? yes : no}</Field>
              {info.Language && <Field label={t("docProps.language")}>{info.Language}</Field>}
            </dl>
          </section>
          <section>
            <h3 className="mb-2 text-[12px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">{t("docProps.security")}</h3>
            <dl className="grid grid-cols-[150px_1fr] gap-x-4 gap-y-1.5">
              <Field label={t("docProps.security.method")}>
                {security ? `${t("docProps.security.protected")} (${cipherName(security)})` : t(unsupported ? "docProps.security.protected" : "docProps.security.none")}
              </Field>
              {(security || unsupported) && (
                <>
                  <Field label={t("docProps.perm.print")}>{granted(PermissionFlag.PRINT, "print")}</Field>
                  <Field label={t("docProps.perm.copy")}>{granted(PermissionFlag.COPY, "copy")}</Field>
                  <Field label={t("docProps.perm.modify")}>{granted(PermissionFlag.MODIFY_CONTENTS, "modify")}</Field>
                  <Field label={t("docProps.perm.annotate")}>{granted(PermissionFlag.MODIFY_ANNOTATIONS, "annotate")}</Field>
                  <Field label={t("docProps.perm.fill")}>{granted(PermissionFlag.FILL_INTERACTIVE_FORMS, "fill")}</Field>
                </>
              )}
            </dl>
            {security && tab.restrictions === null && !isUnrestricted(security.p) && (
              <p className="mt-2 text-[12px] text-[var(--text-muted)]">{t("docProps.ownerNote")}</p>
            )}
            {unsupported && <p className="mt-2 text-[12px] text-[var(--text-muted)]">{t("docProps.encryptedNote")}</p>}
            {!unsupported && (
              <Button className="mt-3" onClick={() => runCommand("protect")}>
                {t(tab.restrictions !== null ? "security.unlock" : security ? "security.change" : "security.protect")}
              </Button>
            )}
          </section>
        </div>
      )}
    </Dialog>
  );
}
