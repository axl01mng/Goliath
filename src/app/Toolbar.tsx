import {
  BookOpen,
  BookOpenText,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  CircleDot,
  Cloud,
  Dot,
  DraftingCompass,
  Ellipsis,
  Eraser,
  FolderOpen,
  Hand,
  Highlighter,
  ImagePlus,
  List,
  MessageSquareQuote,
  MessagesSquare,
  MousePointer2,
  MoveUpRight,
  PanelLeft,
  PanelRight,
  Pentagon,
  PenLine,
  Presentation,
  Printer,
  Proportions,
  RectangleEllipsis,
  Redo2,
  Replace,
  Ruler,
  TriangleRight,
  VectorSquare,
  Save,
  Scan,
  ScanSearch,
  ShieldCheck,
  SquaresExclude,
  Search,
  Signature,
  Slash,
  Square,
  SquareCheck,
  SquareChevronDown,
  SquareDashedMousePointer,
  SquareDashedText,
  Stamp,
  StickyNote,
  Strikethrough,
  TextCursorInput,
  Type,
  Underline,
  Undo2,
  Waypoints,
  X,
  ZoomIn,
  ZoomOut,
  ALargeSmall,
  Radical,
  RulerDimensionLine,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useT, type MessageKey } from "../i18n";
import { usePrefs } from "../state/prefs";
import { isDirty, toolStyle, useActiveTab, useApp } from "../state/store";
import type { Tool } from "../state/types";
import { cx, IconButton, Separator } from "../components/ui";
import { MenuButton, ToolGroupButton, type MenuEntry } from "../components/Menu";
import { CUSTOM_STAMP, STAMP_PRESETS, stampPreset } from "../features/annotations/stamps";
import { chooseStamp, runCommand, TOOL_COMMANDS } from "../features/system/commands";
import { shortcutLabel } from "../features/system/shortcuts";
import { useGeometry } from "../features/geometry/store";
import { can } from "../features/security/access";
import { goToPage, onFocusRequest } from "../features/viewer/viewerEvents";
import { ZOOM_STEPS } from "../features/viewer/layout";

interface ToolDef {
  tool: Tool;
  label: MessageKey;
  icon: ReactNode;
}

const COMMAND_OF = Object.fromEntries(Object.entries(TOOL_COMMANDS).map(([command, tool]) => [tool, command])) as Partial<Record<Tool, string>>;

const icon = (node: ReactNode) => node;

interface ToolGroup {
  id: string;
  label: MessageKey;
  tools: ToolDef[];
}

/** Création de formulaires : groupe placé en fin de barre. */
const FORM_GROUP: ToolGroup = {
  id: "form",
  label: "toolbar.group.form",
  tools: [
    { tool: "formText", label: "tool.formText", icon: icon(<RectangleEllipsis size={17} />) },
    { tool: "formCheck", label: "tool.formCheck", icon: icon(<SquareCheck size={17} />) },
    { tool: "formRadio", label: "tool.formRadio", icon: icon(<CircleDot size={17} />) },
    { tool: "formCombo", label: "tool.formCombo", icon: icon(<SquareChevronDown size={17} />) },
    { tool: "formList", label: "tool.formList", icon: icon(<List size={17} />) },
    { tool: "formEdit", label: "tool.formEdit", icon: icon(<SquareDashedMousePointer size={17} />) },
  ],
};

/** Groupes d'outils : le bouton affiche le dernier outil choisi dans le groupe. */
const GROUPS: ToolGroup[] = [
  {
    id: "markup",
    label: "toolbar.group.markup",
    tools: [
      { tool: "highlight", label: "tool.highlight", icon: icon(<Highlighter size={17} />) },
      { tool: "underline", label: "tool.underline", icon: icon(<Underline size={17} />) },
      { tool: "strikeout", label: "tool.strikeout", icon: icon(<Strikethrough size={17} />) },
      { tool: "replace", label: "tool.replace", icon: icon(<Replace size={17} />) },
      { tool: "caret", label: "tool.caret", icon: icon(<ChevronUp size={17} />) },
    ],
  },
  {
    id: "text",
    label: "toolbar.group.text",
    tools: [
      { tool: "text", label: "tool.text", icon: icon(<Type size={17} />) },
      { tool: "textbox", label: "tool.textbox", icon: icon(<SquareDashedText size={17} />) },
      { tool: "callout", label: "tool.callout", icon: icon(<MessageSquareQuote size={17} />) },
    ],
  },
  {
    id: "draw",
    label: "toolbar.group.draw",
    tools: [
      { tool: "ink", label: "tool.ink", icon: icon(<PenLine size={17} />) },
      { tool: "eraser", label: "tool.eraser", icon: icon(<Eraser size={17} />) },
    ],
  },
  {
    id: "shapes",
    label: "toolbar.group.shapes",
    tools: [
      { tool: "rect", label: "tool.rect", icon: icon(<Square size={17} />) },
      { tool: "ellipse", label: "tool.ellipse", icon: icon(<Circle size={17} />) },
      { tool: "line", label: "tool.line", icon: icon(<Slash size={17} />) },
      { tool: "arrow", label: "tool.arrow", icon: icon(<MoveUpRight size={17} />) },
      { tool: "polygon", label: "tool.polygon", icon: icon(<Pentagon size={17} />) },
      { tool: "polyline", label: "tool.polyline", icon: icon(<Waypoints size={17} />) },
      { tool: "cloud", label: "tool.cloud", icon: icon(<Cloud size={17} />) },
    ],
  },
  {
    id: "fill",
    label: "toolbar.group.fill",
    tools: [
      { tool: "check", label: "tool.check", icon: icon(<Check size={17} />) },
      { tool: "cross", label: "tool.cross", icon: icon(<X size={17} />) },
      { tool: "dot", label: "tool.dot", icon: icon(<Dot size={17} strokeWidth={5} />) },
    ],
  },
  {
    id: "measure",
    label: "toolbar.group.measure",
    tools: [
      { tool: "measureDistance", label: "tool.measureDistance", icon: icon(<RulerDimensionLine size={17} />) },
      { tool: "measurePerimeter", label: "tool.measurePerimeter", icon: icon(<VectorSquare size={17} />) },
      { tool: "measureArea", label: "tool.measureArea", icon: icon(<Proportions size={17} />) },
    ],
  },
];

function PageInput({ page, count, tabId }: { page: number; count: number; tabId: string }) {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(String(page + 1));
  useEffect(() => setValue(String(page + 1)), [page]);
  useEffect(
    () =>
      onFocusRequest((id) => {
        if (id === "page-input") {
          ref.current?.focus();
          ref.current?.select();
        }
      }),
    [],
  );
  const submit = () => {
    const n = Number.parseInt(value, 10);
    if (Number.isFinite(n) && n >= 1 && n <= count) goToPage({ tabId, page: n - 1, record: true });
    else setValue(String(page + 1));
  };
  return (
    <div className="flex items-center gap-1 text-[12.5px] text-[var(--text-muted)]">
      <label className="sr-only" htmlFor="goliath-page-input">
        {t("pages.goTo")}
      </label>
      <input
        id="goliath-page-input"
        ref={ref}
        inputMode="numeric"
        value={value}
        title={`${t("pages.goTo")} (${shortcutLabel("go_to_page")})`}
        onChange={(e) => setValue(e.target.value.replace(/[^0-9]/g, ""))}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            submit();
            (e.target as HTMLInputElement).blur();
          } else if (e.key === "Escape") {
            setValue(String(page + 1));
            (e.target as HTMLInputElement).blur();
          }
        }}
        onBlur={submit}
        className="h-7 w-11 rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] text-center text-[var(--text)] tabular-nums"
      />
      <span className="whitespace-nowrap tabular-nums">{t("toolbar.pageOf", { n: count })}</span>
    </div>
  );
}

function ZoomSelect({ zoom, fit }: { zoom: number; fit: "width" | "page" | null }) {
  const t = useT();
  const value = fit ?? "custom";
  // En lecture facile, la taille du texte remplace le zoom des pages.
  const easyRead = useApp((s) => s.easyRead);
  return (
    <select
      disabled={easyRead}
      aria-label={t("toolbar.zoom")}
      title={t("toolbar.zoom")}
      value={value}
      onChange={(e) => {
        const v = e.target.value;
        if (v === "width") runCommand("fit_width");
        else if (v === "page") runCommand("fit_page");
        else if (v !== "custom") {
          const tab = useApp.getState().tabs.find((x) => x.id === useApp.getState().activeTabId);
          if (tab) useApp.getState().updateTab(tab.id, (x) => ({ view: { ...x.view, zoom: Number(v), fit: null } }));
        }
      }}
      className="h-7 w-[112px] rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-1 text-[12.5px] tabular-nums disabled:opacity-40"
    >
      <option value="custom">{Math.round(zoom * 100)} %</option>
      <option value="width">{t("toolbar.fitWidth")}</option>
      <option value="page">{t("toolbar.fitPage")}</option>
      {ZOOM_STEPS.map((z) => (
        <option key={z} value={z}>
          {Math.round(z * 100)} %
        </option>
      ))}
    </select>
  );
}

/** Entrée de menu qui exécute une commande (raccourci affiché). */
function commandEntry(command: string, label: string, extra: Partial<MenuEntry> = {}): MenuEntry {
  return { id: command, label, shortcut: shortcutLabel(command) || undefined, onSelect: () => runCommand(command), ...extra };
}

function MoreMenu({ ready, locked }: { ready: boolean; locked: boolean }) {
  const t = useT();
  const reading = useApp((s) => s.reading);
  const items: MenuEntry[] = [
    commandEntry("new_document", t("newDoc.menu")),
    commandEntry("photos", t("photos.menu")),
    commandEntry("open_class", t("class.menu")),
    commandEntry("ocr", t("ocr.menu"), { separator: true, disabled: !ready }),
    commandEntry("toggle_grading", t("grading.menu"), { disabled: !ready }),
    commandEntry("revision", t("revision.menu"), { disabled: !ready }),
    commandEntry("quiz", t("quiz.menu"), { disabled: !ready }),
    commandEntry("protect", t("security.protect"), { disabled: !ready, separator: true }),
    commandEntry("compress", t("compress.menu"), { disabled: !ready }),
    commandEntry("doc_properties", t("docProps.title"), { disabled: !ready }),
    commandEntry("save_text", t("menu.saveText"), { disabled: !ready }),
    reading
      ? commandEntry("read_stop", t("speech.stop"))
      : commandEntry("read_page", t("speech.readPage"), { disabled: !ready }),
    ...(reading ? [] : [commandEntry("read_document", t("speech.readDocument"), { disabled: !ready })]),
    commandEntry("rotate_ccw", t("sidebar.rotateLeft"), { separator: true, disabled: locked }),
    commandEntry("rotate_cw", t("sidebar.rotateRight"), { disabled: locked }),
    commandEntry("decor", t("decor.menu"), { disabled: locked }),
    commandEntry("insert_blank", t("sidebar.insertBlank"), { disabled: locked }),
    commandEntry("duplicate_page", t("sidebar.duplicate"), { disabled: locked }),
    commandEntry("delete_page", t("sidebar.delete"), { disabled: locked }),
    commandEntry("merge", t("merge.title"), { separator: true }),
    commandEntry("split", t("split.title"), { disabled: !ready }),
    commandEntry("extract", t("extract.title"), { disabled: !ready }),
    commandEntry("compare", t("compare.menu")),
    commandEntry("save_as", t("toolbar.saveAs"), { separator: true, disabled: !ready }),
    commandEntry("detach_tab", t("tabs.detach"), { disabled: !ready }),
    commandEntry("shortcuts", t("shortcuts.title")),
    commandEntry("preferences", t("prefs.title")),
    commandEntry("about", t("about.title")),
  ];
  return <MenuButton label={t("toolbar.more")} icon={<Ellipsis size={17} />} items={items} width="w-64" />;
}

function DisplayMenu({ ready, tabId }: { ready: boolean; tabId: string }) {
  const t = useT();
  const tool = useApp((s) => s.tool);
  const scrollMode = usePrefs((s) => s.scrollMode);
  const spreadMode = usePrefs((s) => s.spreadMode);
  const pageTheme = usePrefs((s) => s.pageTheme);
  const showGrid = usePrefs((s) => s.showGrid);
  const autoScroll = useApp((s) => s.autoScroll);
  const easyRead = useApp((s) => s.easyRead);
  const readingRuler = usePrefs((s) => s.readingRuler);
  const items: MenuEntry[] = [
    commandEntry("scroll_continuous", t("view.scrollContinuous"), { checked: scrollMode === "continuous", heading: t("prefs.scrollMode") }),
    commandEntry("scroll_page", t("view.scrollPage"), { checked: scrollMode === "page" }),
    commandEntry("spread_none", t("view.spreadNone"), { checked: spreadMode === "none", separator: true, heading: t("prefs.spreadMode") }),
    commandEntry("spread_pairs", t("view.spreadPairs"), { checked: spreadMode === "pairs" }),
    commandEntry("spread_cover", t("view.spreadCover"), { checked: spreadMode === "cover" }),
    commandEntry("page_theme_normal", t("view.pageTheme.normal"), { checked: pageTheme === "normal", separator: true, heading: t("prefs.pageTheme") }),
    commandEntry("page_theme_sepia", t("view.pageTheme.sepia"), { checked: pageTheme === "sepia" }),
    commandEntry("page_theme_night", t("view.pageTheme.night"), { checked: pageTheme === "night" }),
    commandEntry("toggle_grid", t("view.grid"), { checked: showGrid, separator: true }),
    commandEntry("tool_zoom_area", t("tool.zoomArea"), { checked: tool === "zoomArea", separator: true, icon: <Scan size={15} /> }),
    commandEntry("tool_snapshot", t("tool.snapshot"), { checked: tool === "snapshot", icon: <Camera size={15} /> }),
    commandEntry("easy_read", t("easy.title"), { checked: easyRead, separator: true, icon: <ALargeSmall size={15} /> }),
    commandEntry("reading_ruler", t("ruler.title"), { checked: readingRuler, icon: <RulerDimensionLine size={15} /> }),
    commandEntry("read_mode", t("view.readMode"), { checked: false, separator: true, icon: <BookOpenText size={15} /> }),
    commandEntry("presentation", t("toolbar.presentation"), { checked: false, icon: <Presentation size={15} /> }),
    commandEntry("auto_scroll", t("view.autoScroll"), { checked: autoScroll === tabId }),
    commandEntry("nav_back", t("view.navBack"), { separator: true }),
    commandEntry("nav_forward", t("view.navForward")),
  ];
  return <MenuButton label={t("toolbar.display")} icon={<BookOpen size={17} />} items={items} width="w-72" disabled={!ready} />;
}

function StampButton({ active, disabled }: { active: boolean; disabled: boolean }) {
  const t = useT();
  usePrefs((s) => s.toolStyles.stamp); // rafraîchit le libellé du modèle choisi
  const current = toolStyle("stamp").stampPreset ?? "";
  const preset = stampPreset(current);
  const name = preset ? t(preset.label) : t("stamp.custom");
  const items: MenuEntry[] = [
    ...STAMP_PRESETS.map((p, i) => ({
      id: p.id,
      label: p.dated ? t("stamp.datedName", { name: t(p.label) }) : t(p.label),
      checked: current === p.id,
      separator: i > 0 && (!!p.dated !== !!STAMP_PRESETS[i - 1].dated || !!p.school !== !!STAMP_PRESETS[i - 1].school),
      heading: p.school && !STAMP_PRESETS[i - 1].school ? t("stamp.group.school") : undefined,
      icon: <span className="block h-2.5 w-2.5 rounded-sm" style={{ background: p.color }} />,
      onSelect: () => chooseStamp(p.id),
    })),
    {
      id: CUSTOM_STAMP,
      label: t("stamp.custom"),
      checked: !preset,
      separator: true,
      icon: <span className="block h-2.5 w-2.5 rounded-sm border border-current" />,
      onSelect: () => chooseStamp(CUSTOM_STAMP),
    },
  ];
  return (
    <ToolGroupButton
      label={`${t("tool.stamp")} — ${name}`}
      groupLabel={t("toolbar.group.stamps")}
      shortcut={shortcutLabel("tool_stamp")}
      icon={<Stamp size={17} />}
      active={active}
      disabled={disabled}
      onClick={() => runCommand("tool_stamp")}
      items={items}
    />
  );
}

/** Rapporteur : demi-disque gradué. */
function ProtractorIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 18a10 10 0 0 1 20 0Z" />
      <path d="M12 8v2.5M6.3 12.3l1.6 1.6M17.7 12.3l-1.6 1.6M9.5 18a2.5 2.5 0 0 1 5 0" />
    </svg>
  );
}

/** Instruments de géométrie : chacun se sort et se range depuis le menu. */
function GeometryButton({ tabId, disabled }: { tabId: string; disabled: boolean }) {
  const t = useT();
  const list = useGeometry((s) => s.list);
  const open = (kind: string) => list.some((i) => i.tabId === tabId && i.kind === kind);
  return (
    <MenuButton
      label={t("geo.title")}
      icon={<DraftingCompass size={17} />}
      active={list.some((i) => i.tabId === tabId)}
      disabled={disabled}
      width="w-52"
      align="left"
      items={[
        commandEntry("geo_ruler", t("geo.ruler"), { icon: <Ruler size={17} />, checked: open("ruler") }),
        commandEntry("geo_square", t("geo.square"), { icon: <TriangleRight size={17} />, checked: open("square") }),
        commandEntry("geo_protractor", t("geo.protractor"), { icon: <ProtractorIcon size={17} />, checked: open("protractor") }),
        commandEntry("geo_compass", t("geo.compass"), { icon: <DraftingCompass size={17} />, checked: open("compass") }),
      ]}
    />
  );
}

function RedactButton({ active, disabled }: { active: boolean; disabled: boolean }) {
  const t = useT();
  return (
    <ToolGroupButton
      label={t("tool.redact")}
      groupLabel={t("toolbar.group.redact")}
      shortcut={shortcutLabel("tool_redact")}
      icon={<SquaresExclude size={17} />}
      active={active}
      disabled={disabled}
      onClick={() => runCommand("tool_redact")}
      items={[
        { id: "tool_redact", label: t("tool.redact"), icon: <SquaresExclude size={17} />, checked: active, onSelect: () => runCommand("tool_redact") },
        { id: "redact_search", label: t("redact.searchTitle"), icon: <ScanSearch size={17} />, checked: false, onSelect: () => runCommand("redact_search") },
        { id: "redact_apply", label: t("redact.applyMenu"), icon: <ShieldCheck size={17} />, checked: false, separator: true, onSelect: () => runCommand("redact_apply") },
      ]}
    />
  );
}

export function Toolbar() {
  const t = useT();
  const tab = useActiveTab();
  const tool = useApp((s) => s.tool);
  const searchOpen = useApp((s) => s.search.open);
  const sidebarOpen = usePrefs((s) => s.sidebarOpen);
  const propertiesOpen = usePrefs((s) => s.propertiesOpen);
  const rightPanel = usePrefs((s) => s.rightPanel);
  // Dernier outil choisi dans chaque groupe.
  const [lastInGroup, setLastInGroup] = useState<Record<string, Tool>>({});
  useEffect(() => {
    const group = [...GROUPS, FORM_GROUP].find((g) => g.tools.some((d) => d.tool === tool));
    if (group && lastInGroup[group.id] !== tool) setLastInGroup((m) => ({ ...m, [group.id]: tool }));
  }, [tool, lastInGroup]);
  if (!tab) return null;
  const ready = tab.status === "ready";
  const locked = !ready || tab.locked;
  // Un document verrouillé peut rester remplissable : on enregistre alors les champs saisis.
  const readOnly = !ready || !can(tab, "fill");
  const count = tab.model.pages.length;

  const plainTool = (id: Tool, label: MessageKey, node: ReactNode, viewTool = false) => (
    <IconButton
      key={id}
      label={t(label)}
      shortcut={shortcutLabel(COMMAND_OF[id] ?? "")}
      active={tool === id}
      disabled={viewTool ? !ready && id !== "select" : locked}
      onClick={() => runCommand(COMMAND_OF[id]!)}
    >
      {node}
    </IconButton>
  );

  return (
    <div role="toolbar" aria-label={t("toolbar.label")} className="flex h-11 shrink-0 items-center gap-0.5 border-b border-[var(--panel-border)] bg-[var(--panel-bg)] px-2">
      <IconButton label={t("toolbar.sidebar")} shortcut={shortcutLabel("toggle_sidebar")} active={sidebarOpen} onClick={() => runCommand("toggle_sidebar")} disabled={!ready}>
        <PanelLeft size={17} />
      </IconButton>
      <Separator />
      <IconButton label={t("toolbar.open")} shortcut={shortcutLabel("open")} onClick={() => runCommand("open")}>
        <FolderOpen size={17} />
      </IconButton>
      <IconButton label={t("toolbar.save")} shortcut={shortcutLabel("save")} onClick={() => runCommand("save")} disabled={readOnly} className={cx(ready && isDirty(tab) && "text-accent-700 dark:text-accent-300")}>
        <Save size={17} />
      </IconButton>
      <IconButton label={t("toolbar.print")} shortcut={shortcutLabel("print")} onClick={() => runCommand("print")} disabled={!ready}>
        <Printer size={17} />
      </IconButton>
      <Separator />
      <IconButton label={t("toolbar.undo")} shortcut={shortcutLabel("undo")} onClick={() => runCommand("undo")} disabled={readOnly || tab.past.length === 0}>
        <Undo2 size={17} />
      </IconButton>
      <IconButton label={t("toolbar.redo")} shortcut={shortcutLabel("redo")} onClick={() => runCommand("redo")} disabled={readOnly || tab.future.length === 0}>
        <Redo2 size={17} />
      </IconButton>
      <Separator />

      <div role="group" aria-label={t("toolbar.tools")} className="scroll-thin flex min-w-0 shrink items-center gap-0.5 overflow-x-auto">
        {plainTool("select", "tool.select", <MousePointer2 size={17} />, true)}
        {plainTool("hand", "tool.hand", <Hand size={17} />, true)}
        <Separator />
        {plainTool("note", "tool.note", <StickyNote size={17} />)}
        {[...GROUPS, FORM_GROUP].map((group) => {
          const shown = group.tools.find((d) => d.tool === tool) ?? group.tools.find((d) => d.tool === lastInGroup[group.id]) ?? group.tools[0];
          const command = COMMAND_OF[shown.tool]!;
          const button = (
            <ToolGroupButton
              key={group.id}
              label={t(shown.label)}
              groupLabel={t(group.label)}
              shortcut={shortcutLabel(command)}
              icon={shown.icon}
              active={group.tools.some((d) => d.tool === tool)}
              disabled={locked}
              onClick={() => runCommand(command)}
              items={[
                ...group.tools.map((d) => ({
                  id: d.tool,
                  label: t(d.label),
                  icon: d.icon,
                  checked: tool === d.tool,
                  shortcut: shortcutLabel(COMMAND_OF[d.tool]!) || undefined,
                  onSelect: () => runCommand(COMMAND_OF[d.tool]!),
                })),
                ...(group.id === "form"
                  ? [
                      {
                        id: "form_fill",
                        label: t("form.fill"),
                        icon: <MousePointer2 size={17} />,
                        checked: tool === "select",
                        separator: true,
                        onSelect: () => runCommand("tool_select"),
                      },
                    ]
                  : []),
                ...(group.id === "text" ? [commandEntry("add_math", t("math.menu"), { icon: <Radical size={17} />, checked: false, separator: true })] : []),
                ...(group.id === "fill"
                  ? [
                      { id: "add_signature", label: t("tool.signature"), icon: <Signature size={17} />, checked: false, separator: true, onSelect: () => runCommand("add_signature") },
                      { id: "add_image", label: t("tool.image"), icon: <ImagePlus size={17} />, checked: false, onSelect: () => runCommand("add_image") },
                    ]
                  : []),
              ]}
            />
          );
          // Le tampon se place après les formes, la signature et l'image après les marques.
          if (group.id === "shapes") return [button, <StampButton key="stamp" active={tool === "stamp"} disabled={locked} />];
          if (group.id === "fill")
            return [
              button,
              <IconButton key="signature" label={t("tool.signature")} onClick={() => runCommand("add_signature")} disabled={locked}>
                <Signature size={17} />
              </IconButton>,
            ];
          if (group.id === "measure") return [button, <GeometryButton key="geometry" tabId={tab.id} disabled={locked} />];
          if (group.id === "form")
            return [
              plainTool("editText", "tool.editText", <TextCursorInput size={17} />),
              <RedactButton key="redact" active={tool === "redact"} disabled={locked} />,
              button,
            ];
          return button;
        })}
      </div>

      <div className="flex-1" />

      {ready && count > 0 && (
        <>
          <IconButton label={t("toolbar.prevPage")} shortcut={shortcutLabel("prev_page")} onClick={() => runCommand("prev_page")} disabled={tab.view.page <= 0}>
            <ChevronUp size={17} />
          </IconButton>
          <PageInput page={Math.min(tab.view.page, count - 1)} count={count} tabId={tab.id} />
          <IconButton label={t("toolbar.nextPage")} shortcut={shortcutLabel("next_page")} onClick={() => runCommand("next_page")} disabled={tab.view.page >= count - 1}>
            <ChevronDown size={17} />
          </IconButton>
          <Separator />
          {/* Boutons − / + masqués sur les fenêtres étroites : la liste, Ctrl + molette et Ctrl ± suffisent. */}
          <IconButton className="max-[1399px]:hidden" label={t("toolbar.zoomOut")} shortcut={shortcutLabel("zoom_out")} onClick={() => runCommand("zoom_out")}>
            <ZoomOut size={17} />
          </IconButton>
          <ZoomSelect zoom={tab.view.zoom} fit={tab.view.fit} />
          <IconButton className="max-[1399px]:hidden" label={t("toolbar.zoomIn")} shortcut={shortcutLabel("zoom_in")} onClick={() => runCommand("zoom_in")}>
            <ZoomIn size={17} />
          </IconButton>
          <Separator />
        </>
      )}
      <IconButton label={t("toolbar.search")} shortcut={shortcutLabel("find")} active={searchOpen} onClick={() => (searchOpen ? useApp.getState().setSearch({ open: false }) : runCommand("find"))} disabled={!ready}>
        <Search size={17} />
      </IconButton>
      <DisplayMenu ready={ready} tabId={tab.id} />
      <Separator />
      <IconButton label={t("toolbar.comments")} shortcut={shortcutLabel("toggle_comments")} active={propertiesOpen && rightPanel === "comments"} onClick={() => runCommand("toggle_comments")} disabled={!ready}>
        <MessagesSquare size={17} />
      </IconButton>
      <IconButton label={t("toolbar.properties")} shortcut={shortcutLabel("toggle_properties")} active={propertiesOpen && rightPanel === "properties"} onClick={() => runCommand("toggle_properties")} disabled={!ready}>
        <PanelRight size={17} />
      </IconButton>
      <MoreMenu ready={ready} locked={locked} />
    </div>
  );
}
