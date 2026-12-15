/** Boîtes de dialogue de la protection : ajout et retrait, déverrouillage, mot de passe d'un autre fichier. */
import { Eye, EyeOff, Info, Lock, ShieldCheck } from "lucide-react";
import { useId, useState } from "react";
import { useT } from "../../i18n";
import { getTab, useActiveTab, useApp, type PasswordRequest } from "../../state/store";
import { Button, cx, Dialog, IconButton } from "../../components/ui";
import { setProtection, unlock } from "./access";
import { allows, cipherName, isUnrestricted, type Permission } from "./security";

const close = () => useApp.getState().closeDialog();

interface PasswordFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Message d'erreur affiché sous le champ. */
  error?: string | null;
  hint?: string | null;
  autoFocus?: boolean;
  /** « new-password » : création d'un mot de passe. */
  fresh?: boolean;
}

/** Saisie d'un mot de passe, avec affichage à la demande. */
export function PasswordField({ label, value, onChange, error, hint, autoFocus, fresh }: PasswordFieldProps) {
  const t = useT();
  const id = useId();
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <label className="mb-1 block font-medium" htmlFor={id}>
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={visible ? "text" : "password"}
          autoFocus={autoFocus}
          autoComplete={fresh ? "new-password" : "off"}
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? `${id}-note` : undefined}
          className="h-9 w-full rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] pr-10 pl-2.5"
        />
        <IconButton label={t(visible ? "security.hide" : "security.show")} onClick={() => setVisible(!visible)} className="absolute top-0.5 right-0.5">
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </IconButton>
      </div>
      {(error || hint) && (
        <p id={`${id}-note`} role={error ? "alert" : undefined} className={cx("mt-1 text-[12px]", error ? "text-red-600 dark:text-red-400" : "text-[var(--text-muted)]")}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}

/** Longueur conseillée : un mot de passe court se devine, quel que soit le chiffrement. */
const GOOD_LENGTH = 12;

const CHOICES = ["print", "copy", "fill", "annotate", "modify"] as const;
type Choice = (typeof CHOICES)[number];
const GRANTS: Record<Choice, Permission[]> = {
  print: ["print", "printHigh"],
  copy: ["copy"],
  fill: ["fill"],
  annotate: ["annotate"],
  modify: ["modify", "assemble"],
};

export function ProtectDialog() {
  const t = useT();
  const tab = useActiveTab();
  const current = tab?.model.security ?? null;
  const limited = !!current && !isUnrestricted(current.p);
  const [askOpen, setAskOpen] = useState(true);
  const [limit, setLimit] = useState(limited);
  const [open, setOpen] = useState({ first: "", second: "" });
  const [owner, setOwner] = useState({ first: "", second: "" });
  const [allowed, setAllowed] = useState<Record<Choice, boolean>>(() => {
    const p = limited ? current.p : null;
    const initial = (x: Choice, fallback: boolean) => (p === null ? fallback : allows(p, x));
    return { print: initial("print", true), copy: initial("copy", false), fill: initial("fill", true), annotate: initial("annotate", false), modify: initial("modify", false) };
  });
  if (!tab) return null;

  const mismatch = (x: typeof open) => (x.second && x.first !== x.second ? t("security.mismatch") : null);
  const short = (x: typeof open) => (x.first && x.first.length < GOOD_LENGTH ? t("security.short", { n: GOOD_LENGTH }) : null);
  const same = askOpen && limit && owner.first && owner.first === open.first ? t("security.same") : null;
  const ready = (x: typeof open) => !!x.first && x.first === x.second;
  const valid = (askOpen || limit) && (!askOpen || ready(open)) && (!limit || (ready(owner) && !same));

  const submit = () => {
    if (!valid) return;
    close();
    setProtection(tab.id, {
      userPassword: askOpen ? open.first : "",
      ownerPassword: limit ? owner.first : "",
      allowed: limit ? CHOICES.filter((x) => allowed[x]).flatMap((x) => GRANTS[x]) : CHOICES.flatMap((x) => GRANTS[x]),
    });
  };

  return (
    <Dialog
      title={t("security.protectTitle")}
      onClose={close}
      width="w-[520px]"
      footer={
        <>
          {current && (
            <Button
              variant="danger"
              className="mr-auto"
              onClick={() => {
                close();
                setProtection(tab.id, null);
              }}
            >
              {t("security.remove")}
            </Button>
          )}
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant="primary" type="submit" form="protect-form" disabled={!valid}>
            {t("security.apply")}
          </Button>
        </>
      }
    >
      <form
        id="protect-form"
        className="space-y-4 text-[13px]"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {current && (
          <p className="flex items-center gap-2 rounded-md bg-[var(--app-bg)] px-3 py-2">
            <ShieldCheck size={16} className="shrink-0 text-accent-600" aria-hidden="true" />
            {t("security.current", { cipher: cipherName(current) })}
          </p>
        )}
        <label className="flex items-center gap-2 font-medium">
          <input type="checkbox" className="accent-accent-600" checked={askOpen} onChange={(e) => setAskOpen(e.target.checked)} />
          {t("security.askOpen")}
        </label>
        {askOpen && (
          <div className="ml-6 grid grid-cols-2 items-start gap-3">
            <PasswordField label={t("security.openPassword")} value={open.first} onChange={(first) => setOpen({ ...open, first })} hint={short(open)} autoFocus fresh />
            <PasswordField label={t("security.confirm")} value={open.second} onChange={(second) => setOpen({ ...open, second })} error={mismatch(open)} fresh />
          </div>
        )}
        <label className="flex items-center gap-2 font-medium">
          <input type="checkbox" className="accent-accent-600" checked={limit} onChange={(e) => setLimit(e.target.checked)} />
          {t("security.limit")}
        </label>
        {limit && (
          <div className="ml-6 space-y-3">
            <fieldset>
              <legend className="mb-1.5 text-[var(--text-muted)]">{t("security.allow")}</legend>
              <div className="grid grid-cols-2 gap-1.5">
                {CHOICES.map((x) => (
                  <label key={x} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="accent-accent-600"
                      checked={allowed[x] || (x === "fill" && allowed.annotate)}
                      disabled={x === "fill" && allowed.annotate}
                      onChange={(e) => setAllowed({ ...allowed, [x]: e.target.checked })}
                    />
                    {t(`security.perm.${x}`)}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid grid-cols-2 items-start gap-3">
              <PasswordField label={t("security.ownerPassword")} value={owner.first} onChange={(first) => setOwner({ ...owner, first })} error={same} hint={short(owner) ?? t("security.ownerHelp")} fresh />
              <PasswordField label={t("security.confirm")} value={owner.second} onChange={(second) => setOwner({ ...owner, second })} error={mismatch(owner)} fresh />
            </div>
            <p className="text-[12px] text-[var(--text-muted)]">{t("security.limitNote")}</p>
          </div>
        )}
        <div className="flex gap-2 rounded-md bg-[var(--app-bg)] px-3 py-2 text-[12px] text-[var(--text-muted)]">
          <Info size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p>{t("security.lost")}</p>
            {!current && tab.filePath && <p>{t("security.backupNote")}</p>}
          </div>
        </div>
      </form>
    </Dialog>
  );
}

export function UnlockDialog({ tabId }: { tabId: string }) {
  const t = useT();
  const [password, setPassword] = useState("");
  const [wrong, setWrong] = useState(false);
  return (
    <Dialog
      title={t("security.unlockTitle")}
      onClose={close}
      width="w-[400px]"
      footer={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant="primary" type="submit" form="unlock-form" disabled={!password}>
            {t("security.unlockConfirm")}
          </Button>
        </>
      }
    >
      <form
        id="unlock-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!password) return;
          if (unlock(tabId, password)) close();
          else setWrong(true);
        }}
      >
        <p className="mb-4 text-[var(--text-muted)]">{t("security.unlockMessage", { name: getTab(tabId)?.title ?? "" })}</p>
        <PasswordField
          label={t("security.ownerPassword")}
          value={password}
          onChange={(v) => {
            setPassword(v);
            setWrong(false);
          }}
          error={wrong ? t("password.wrong") : null}
          autoFocus
        />
      </form>
    </Dialog>
  );
}

function RequestDialog({ request }: { request: PasswordRequest }) {
  const t = useT();
  const [password, setPassword] = useState("");
  const cancel = () => request.answer(null);
  return (
    <Dialog
      title={t("password.title")}
      onClose={cancel}
      width="w-[400px]"
      footer={
        <>
          <Button onClick={cancel}>{t("common.cancel")}</Button>
          <Button variant="primary" type="submit" form="request-form" disabled={!password}>
            {t("password.open")}
          </Button>
        </>
      }
    >
      <form
        id="request-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (password) request.answer(password);
        }}
      >
        <p className="mb-4 flex gap-2 text-[var(--text-muted)]">
          <Lock size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          {t(request.owner ? "security.reuseMessage" : "password.message", { name: request.name })}
        </p>
        <PasswordField
          label={t(request.owner ? "security.ownerPassword" : "password.label")}
          value={password}
          onChange={setPassword}
          error={request.retry && !password ? t("password.wrong") : null}
          autoFocus
        />
      </form>
    </Dialog>
  );
}

/** Affichée par-dessus la boîte de dialogue en cours, sans la fermer. */
export function PasswordRequestHost() {
  const request = useApp((s) => s.passwordRequest);
  const [serial, setSerial] = useState({ request, n: 0 });
  // Nouvelle demande (nouvel essai, autre fichier) : le champ repart vide.
  if (serial.request !== request) setSerial({ request, n: serial.n + 1 });
  return request ? <RequestDialog key={serial.n} request={request} /> : null;
}
