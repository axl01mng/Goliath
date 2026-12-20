//! Menu natif de Goliath : Fichier, Édition, Affichage, Outils, Fenêtre, Aide
//! (et menu « Goliath » sur macOS). Les libellés suivent la langue choisie dans les préférences.

use crate::state::AppState;
use serde::Serialize;
use tauri::menu::{Menu, MenuBuilder, MenuItem, MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder};
use tauri::{AppHandle, Manager, Runtime};

const IS_MAC: bool = cfg!(target_os = "macos");

/// Libellés du menu. `key` est aussi l'identifiant de commande transmis à l'interface.
pub fn label(lang: &str, key: &str) -> &'static str {
    let en = lang.starts_with("en");
    macro_rules! tr {
        ($fr:expr, $en:expr) => {
            if en { $en } else { $fr }
        };
    }
    match key {
        "menu_app" => "Goliath",
        "menu_file" => tr!("Fichier", "File"),
        "menu_edit" => tr!("Édition", "Edit"),
        "menu_view" => tr!("Affichage", "View"),
        "menu_tools" => tr!("Outils", "Tools"),
        "menu_annotate" => tr!("Annoter", "Annotate"),
        "menu_pages" => tr!("Pages", "Pages"),
        "menu_window" => tr!("Fenêtre", "Window"),
        "menu_page_display" => tr!("Affichage des pages", "Page Display"),
        "menu_page_colors" => tr!("Couleur des pages", "Page Colors"),
        "menu_navigation" => tr!("Navigation", "Navigation"),
        "menu_read_aloud" => tr!("Lecture à voix haute", "Read Aloud"),
        "menu_draw" => tr!("Dessin et formes", "Drawing and Shapes"),
        "menu_fill_sign" => tr!("Remplir et signer", "Fill and Sign"),
        "menu_measure" => tr!("Mesure", "Measure"),
        "menu_geometry" => tr!("Géométrie", "Geometry"),
        "menu_qcm" => tr!("QCM", "Quiz"),
        "qcm_create" => tr!("Créer un QCM…", "Create a Quiz…"),
        "qcm_grade" => tr!("Corriger des QCM…", "Grade Quizzes…"),
        "menu_form" => tr!("Formulaire", "Form"),
        "menu_redact" => tr!("Caviarder", "Redact"),
        "menu_help" => tr!("Aide", "Help"),
        "menu_recent" => tr!("Ouvrir un fichier récent", "Open Recent"),
        "recent_empty" => tr!("Aucun fichier récent", "No Recent Files"),
        "recent_clear" => tr!("Effacer la liste", "Clear Menu"),
        "about" => tr!("À propos de Goliath", "About Goliath"),
        "preferences" => tr!("Préférences…", "Preferences…"),
        "quit" => tr!("Quitter Goliath", "Quit Goliath"),
        "new_document" => tr!("Nouveau document…", "New Document…"),
        "new_window" => tr!("Nouvelle fenêtre", "New Window"),
        "open" => tr!("Ouvrir…", "Open…"),
        "save" => tr!("Enregistrer", "Save"),
        "save_as" => tr!("Enregistrer sous…", "Save As…"),
        "print" => tr!("Imprimer…", "Print…"),
        "save_text" => tr!("Enregistrer comme texte…", "Save as Text…"),
        "compress" => tr!("Réduire la taille…", "Reduce File Size…"),
        "protect" => tr!("Protéger par mot de passe…", "Protect with Password…"),
        "doc_properties" => tr!("Propriétés du document…", "Document Properties…"),
        "close_tab" => tr!("Fermer l'onglet", "Close Tab"),
        "close_window" => tr!("Fermer la fenêtre", "Close Window"),
        "undo" => tr!("Annuler", "Undo"),
        "redo" => tr!("Rétablir", "Redo"),
        "cut" => tr!("Couper", "Cut"),
        "copy" => tr!("Copier", "Copy"),
        "paste" => tr!("Coller", "Paste"),
        "select_all" => tr!("Tout sélectionner", "Select All"),
        "find" => tr!("Rechercher…", "Find…"),
        "find_next" => tr!("Résultat suivant", "Find Next"),
        "find_prev" => tr!("Résultat précédent", "Find Previous"),
        "delete_selection" => tr!("Supprimer la sélection", "Delete Selection"),
        "zoom_in" => tr!("Zoom avant", "Zoom In"),
        "zoom_out" => tr!("Zoom arrière", "Zoom Out"),
        "zoom_reset" => tr!("Taille réelle", "Actual Size"),
        "fit_width" => tr!("Ajuster à la largeur", "Fit Width"),
        "fit_page" => tr!("Ajuster à la page", "Fit Page"),
        "go_to_page" => tr!("Aller à la page…", "Go to Page…"),
        "toggle_sidebar" => tr!("Afficher/masquer les miniatures", "Toggle Thumbnails"),
        "toggle_outline" => tr!("Afficher le sommaire", "Show Bookmarks"),
        "toggle_properties" => tr!("Afficher/masquer les propriétés", "Toggle Properties"),
        "toggle_comments" => tr!("Afficher/masquer les commentaires", "Toggle Comments"),
        "toggle_grading" => tr!("Correction de copies", "Grading"),
        "presentation" => tr!("Mode présentation", "Presentation Mode"),
        "read_mode" => tr!("Mode lecture", "Reading Mode"),
        "easy_read" => tr!("Lecture facile", "Easy Reading"),
        "reading_ruler" => tr!("Règle de lecture", "Reading Ruler"),
        "auto_scroll" => tr!("Défilement automatique", "Automatic Scrolling"),
        "scroll_continuous" => tr!("Défilement continu", "Continuous Scrolling"),
        "scroll_page" => tr!("Page par page", "Single Page"),
        "spread_none" => tr!("Pages seules", "Single Pages"),
        "spread_pairs" => tr!("Deux pages", "Two Pages"),
        "spread_cover" => tr!("Deux pages, couverture à part", "Two Pages, Separate Cover"),
        "page_theme_normal" => tr!("Couleurs d'origine", "Original Colors"),
        "page_theme_sepia" => tr!("Sépia", "Sepia"),
        "page_theme_night" => tr!("Nuit (couleurs inversées)", "Night (Inverted Colors)"),
        "toggle_grid" => tr!("Afficher/masquer la grille", "Toggle Grid"),
        "first_page" => tr!("Première page", "First Page"),
        "prev_page" => tr!("Page précédente", "Previous Page"),
        "next_page" => tr!("Page suivante", "Next Page"),
        "last_page" => tr!("Dernière page", "Last Page"),
        "nav_back" => tr!("Vue précédente", "Previous View"),
        "nav_forward" => tr!("Vue suivante", "Next View"),
        "read_page" => tr!("Lire cette page", "Read This Page"),
        "read_document" => tr!("Lire jusqu'à la fin du document", "Read to End of Document"),
        "read_pause" => tr!("Pause / reprendre", "Pause / Resume"),
        "read_stop" => tr!("Arrêter la lecture", "Stop Reading"),
        "tool_select" => tr!("Sélection", "Select"),
        "tool_hand" => tr!("Main", "Hand"),
        "tool_zoom_area" => tr!("Zoom sur une zone", "Zoom to Area"),
        "tool_snapshot" => tr!("Capture d'une zone", "Snapshot"),
        "tool_replace" => tr!("Remplacer du texte", "Replace Text"),
        "tool_caret" => tr!("Insérer du texte", "Insert Text"),
        "tool_textbox" => tr!("Zone de texte", "Text Box"),
        "tool_callout" => tr!("Légende", "Callout"),
        "tool_eraser" => tr!("Gomme", "Eraser"),
        "tool_line" => tr!("Ligne", "Line"),
        "tool_polygon" => tr!("Polygone", "Polygon"),
        "tool_polyline" => tr!("Ligne brisée", "Polyline"),
        "tool_cloud" => tr!("Nuage", "Cloud"),
        "tool_stamp" => tr!("Tampon", "Stamp"),
        "tool_fill_blank" => tr!("Compléter un exercice", "Fill In a Worksheet"),
        "tool_check" => tr!("Coche", "Check Mark"),
        "tool_cross" => tr!("Croix", "Cross"),
        "tool_dot" => tr!("Point", "Dot"),
        "tool_measure_distance" => tr!("Distance", "Distance"),
        "tool_measure_perimeter" => tr!("Périmètre", "Perimeter"),
        "tool_measure_area" => tr!("Aire", "Area"),
        "tool_highlight" => tr!("Surligner", "Highlight"),
        "tool_underline" => tr!("Souligner", "Underline"),
        "tool_strikeout" => tr!("Barrer", "Strikethrough"),
        "tool_note" => tr!("Note", "Note"),
        "tool_ink" => tr!("Dessin à main levée", "Freehand"),
        "tool_rect" => tr!("Rectangle", "Rectangle"),
        "tool_ellipse" => tr!("Cercle", "Ellipse"),
        "tool_arrow" => tr!("Flèche", "Arrow"),
        "tool_text" => tr!("Texte libre", "Free Text"),
        "tool_edit_text" => tr!("Modifier du texte existant", "Edit Existing Text"),
        "tool_form_edit" => tr!("Modifier les champs", "Edit Fields"),
        "tool_form_text" => tr!("Champ de texte", "Text Field"),
        "tool_form_check" => tr!("Case à cocher", "Check Box"),
        "tool_form_radio" => tr!("Bouton radio", "Radio Button"),
        "tool_form_combo" => tr!("Liste déroulante", "Drop-Down List"),
        "tool_form_list" => tr!("Liste à choix", "List Box"),
        "tool_redact" => tr!("Marquer des zones à caviarder", "Mark Areas for Redaction"),
        "redact_search" => tr!("Rechercher et marquer…", "Find and Mark…"),
        "redact_apply" => tr!("Appliquer le caviardage…", "Apply Redactions…"),
        "add_image" => tr!("Insérer une image…", "Insert Image…"),
        "add_math" => tr!("Équation…", "Equation…"),
        "photos" => tr!("Photos vers PDF…", "Photos to PDF…"),
        "open_class" => tr!("Corriger une classe…", "Grade a Class…"),
        "split_stack" => tr!("Séparer un paquet de copies…", "Split a Stack of Papers…"),
        "add_signature" => tr!("Signer…", "Sign…"),
        "merge" => tr!("Fusionner des PDF…", "Merge PDFs…"),
        "decor" => tr!("Numéros, en-tête et filigrane…", "Page Numbers, Header and Watermark…"),
        "revision" => tr!("Fiche de révision…", "Revision Sheet…"),
        "cards" => tr!("Cartes de révision…", "Flashcards…"),
        "geo_ruler" => tr!("Règle", "Ruler"),
        "geo_square" => tr!("Équerre", "Set Square"),
        "geo_protractor" => tr!("Rapporteur", "Protractor"),
        "geo_compass" => tr!("Compas", "Compass"),
        "quiz" => tr!("Cacher les mots surlignés (se tester)", "Hide Highlighted Words (Test Yourself)"),
        "ocr" => tr!("Reconnaître le texte (OCR)…", "Recognize Text (OCR)…"),
        "compare" => tr!("Comparer deux documents…", "Compare Two Documents…"),
        "split" => tr!("Découper le PDF…", "Split PDF…"),
        "extract" => tr!("Extraire des pages…", "Extract Pages…"),
        "insert_blank" => tr!("Insérer une page blanche", "Insert Blank Page"),
        "rotate_cw" => tr!("Pivoter à droite", "Rotate Right"),
        "rotate_ccw" => tr!("Pivoter à gauche", "Rotate Left"),
        "duplicate_page" => tr!("Dupliquer la page", "Duplicate Page"),
        "delete_page" => tr!("Supprimer la page", "Delete Page"),
        "add_bookmark" => tr!("Ajouter un signet", "Add Bookmark"),
        "minimize" => tr!("Réduire", "Minimize"),
        "maximize" => tr!("Agrandir", "Zoom"),
        "fullscreen" => tr!("Plein écran", "Enter Full Screen"),
        "next_tab" => tr!("Onglet suivant", "Next Tab"),
        "prev_tab" => tr!("Onglet précédent", "Previous Tab"),
        "detach_tab" => tr!("Détacher l'onglet dans une nouvelle fenêtre", "Move Tab to New Window"),
        "command_palette" => tr!("Rechercher une commande…", "Find a Command…"),
        "shortcuts" => tr!("Raccourcis clavier", "Keyboard Shortcuts"),
        "check_updates" => tr!("Rechercher des mises à jour…", "Check for Updates…"),
        "set_default" => tr!("Définir comme lecteur PDF par défaut…", "Set as Default PDF Reader…"),
        "services" => tr!("Services", "Services"),
        "hide" => tr!("Masquer Goliath", "Hide Goliath"),
        "hide_others" => tr!("Masquer les autres", "Hide Others"),
        "show_all" => tr!("Tout afficher", "Show All"),
        _ => "?",
    }
}

/// Raccourcis natifs : Ctrl sur Windows, Cmd sur macOS, avec les conventions de chaque système.
pub fn accelerator(key: &str) -> Option<&'static str> {
    Some(match key {
        "new_document" => "CmdOrCtrl+N",
        "new_window" => "CmdOrCtrl+Shift+N",
        "open" => "CmdOrCtrl+O",
        "save" => "CmdOrCtrl+S",
        "save_as" => "CmdOrCtrl+Shift+S",
        "print" => "CmdOrCtrl+P",
        "close_tab" => "CmdOrCtrl+W",
        "close_window" => "CmdOrCtrl+Shift+W",
        "quit" => "CmdOrCtrl+Q",
        "preferences" => "CmdOrCtrl+,",
        "undo" => "CmdOrCtrl+Z",
        "redo" if IS_MAC => "Cmd+Shift+Z",
        "redo" => "Ctrl+Y",
        "find" => "CmdOrCtrl+F",
        "find_next" if IS_MAC => "Cmd+G",
        "find_next" => "F3",
        "find_prev" if IS_MAC => "Cmd+Shift+G",
        "find_prev" => "Shift+F3",
        "zoom_in" => "CmdOrCtrl+=",
        "zoom_out" => "CmdOrCtrl+-",
        "zoom_reset" => "CmdOrCtrl+0",
        "fit_width" => "CmdOrCtrl+1",
        "fit_page" => "CmdOrCtrl+2",
        "go_to_page" => "CmdOrCtrl+Alt+G",
        // Sous Windows, AltGr équivaut à Ctrl+Alt : Ctrl+Alt+chiffre bloquerait la saisie de
        // « ~ », « # »… (clavier français). L'interface gère ces raccourcis hors des champs.
        "toggle_sidebar" if IS_MAC => "Cmd+Alt+1",
        "toggle_properties" if IS_MAC => "Cmd+Alt+2",
        "toggle_comments" if IS_MAC => "Cmd+Alt+3",
        "toggle_grading" if IS_MAC => "Cmd+Alt+4",
        "easy_read" if IS_MAC => "Cmd+Alt+L",
        "reading_ruler" if IS_MAC => "Cmd+Alt+R",
        "read_mode" if IS_MAC => "Cmd+Ctrl+H",
        "read_mode" => "Ctrl+H",
        "auto_scroll" => "CmdOrCtrl+Shift+H",
        "next_page" => "CmdOrCtrl+PageDown",
        "prev_page" => "CmdOrCtrl+PageUp",
        "nav_back" if IS_MAC => "Cmd+[",
        "nav_forward" if IS_MAC => "Cmd+]",
        "presentation" if IS_MAC => "Cmd+Shift+F",
        "presentation" => "F5",
        "rotate_cw" => "CmdOrCtrl+R",
        "rotate_ccw" => "CmdOrCtrl+L",
        "next_tab" => "Ctrl+Tab",
        "prev_tab" => "Ctrl+Shift+Tab",
        "shortcuts" => "F1",
        "command_palette" => "CmdOrCtrl+K",
        "add_bookmark" => "CmdOrCtrl+B",
        _ => return None,
    })
}

/// Élément prédéfini par le système (presse-papiers, fenêtre, menu de l'application sur macOS).
#[derive(Clone, Copy, Debug)]
pub enum Predefined {
    Cut,
    Copy,
    Paste,
    SelectAll,
    Minimize,
    Maximize,
    Fullscreen,
    Services,
    Hide,
    HideOthers,
    ShowAll,
}

/// Description du menu, indépendante de Tauri : elle sert à construire le menu natif et la liste
/// des commandes de la palette (Ctrl+K), qui restent ainsi identiques.
#[derive(Debug)]
pub enum Node {
    /// Commande : son identifiant est aussi la clé de son libellé.
    Item(&'static str),
    Separator,
    /// Sous-menu : clé de son titre et contenu.
    Sub(&'static str, Vec<Node>),
    Predefined(Predefined),
    /// Fichiers récents (contenu variable).
    Recent,
}

use Node::{Item, Separator as Sep, Sub};

fn sub(title: &'static str, ids: &[&'static str]) -> Node {
    Sub(title, ids.iter().map(|id| if *id == "-" { Sep } else { Item(id) }).collect())
}

/// Menus de la barre, dans l'ordre (le menu « Goliath » en tête sur macOS).
pub fn menu_tree() -> Vec<Node> {
    let mut tree = Vec::new();
    if IS_MAC {
        tree.push(Sub(
            "menu_app",
            vec![
                Item("about"),
                Sep,
                Item("preferences"),
                Sep,
                Node::Predefined(Predefined::Services),
                Sep,
                Node::Predefined(Predefined::Hide),
                Node::Predefined(Predefined::HideOthers),
                Node::Predefined(Predefined::ShowAll),
                Sep,
                Item("quit"),
            ],
        ));
    }

    let mut file = vec![
        Item("new_document"),
        Item("photos"),
        Item("open_class"),
        Item("split_stack"),
        Item("new_window"),
        Item("open"),
        Node::Recent,
        Sep,
        Item("save"),
        Item("save_as"),
        Item("save_text"),
        Item("compress"),
        Sep,
        Item("protect"),
        Item("doc_properties"),
        Item("print"),
        Sep,
        Item("close_tab"),
        Item("close_window"),
    ];
    if !IS_MAC {
        file.extend([Sep, Item("quit")]);
    }
    tree.push(Sub("menu_file", file));

    let mut edit = vec![
        Item("undo"),
        Item("redo"),
        Sep,
        Node::Predefined(Predefined::Cut),
        Node::Predefined(Predefined::Copy),
        Node::Predefined(Predefined::Paste),
        Node::Predefined(Predefined::SelectAll),
        Sep,
        Item("find"),
        Item("find_next"),
        Item("find_prev"),
        Sep,
        Item("delete_selection"),
    ];
    if !IS_MAC {
        edit.extend([Sep, Item("preferences")]);
    }
    tree.push(Sub("menu_edit", edit));

    tree.push(Sub(
        "menu_view",
        vec![
            Item("zoom_in"),
            Item("zoom_out"),
            Item("zoom_reset"),
            Item("fit_width"),
            Item("fit_page"),
            Sep,
            sub("menu_page_display", &["scroll_continuous", "scroll_page", "-", "spread_none", "spread_pairs", "spread_cover"]),
            sub("menu_page_colors", &["page_theme_normal", "page_theme_sepia", "page_theme_night"]),
            Item("toggle_grid"),
            sub("menu_navigation", &["first_page", "prev_page", "next_page", "last_page", "go_to_page", "-", "nav_back", "nav_forward"]),
            Sep,
            Item("toggle_sidebar"),
            Item("toggle_outline"),
            Item("toggle_properties"),
            Item("toggle_comments"),
            Item("toggle_grading"),
            Sep,
            Item("easy_read"),
            Item("reading_ruler"),
            Sep,
            Item("read_mode"),
            Item("auto_scroll"),
            sub("menu_read_aloud", &["read_page", "read_document", "read_pause", "read_stop"]),
            Item("presentation"),
        ],
    ));

    tree.push(Sub(
        "menu_tools",
        vec![
            sub(
                "menu_annotate",
                &[
                    "tool_select", "tool_hand", "tool_zoom_area", "tool_snapshot", "-", "tool_highlight", "tool_underline", "tool_strikeout",
                    "tool_replace", "tool_caret", "tool_note", "-", "tool_text", "tool_textbox", "tool_callout", "add_math", "tool_edit_text", "-",
                    "tool_stamp",
                ],
            ),
            sub("menu_draw", &["tool_ink", "tool_eraser", "-", "tool_rect", "tool_ellipse", "tool_line", "tool_arrow", "tool_polygon", "tool_polyline", "tool_cloud"]),
            sub("menu_fill_sign", &["tool_fill_blank", "-", "tool_check", "tool_cross", "tool_dot", "-", "add_signature", "add_image"]),
            sub("menu_measure", &["tool_measure_distance", "tool_measure_perimeter", "tool_measure_area"]),
            sub("menu_geometry", &["geo_ruler", "geo_square", "geo_protractor", "geo_compass"]),
            sub("menu_qcm", &["qcm_create", "qcm_grade"]),
            sub("menu_form", &["tool_form_edit", "-", "tool_form_text", "tool_form_check", "tool_form_radio", "tool_form_combo", "tool_form_list"]),
            sub("menu_redact", &["tool_redact", "redact_search", "-", "redact_apply"]),
            Sep,
            Item("ocr"),
            Sep,
            Item("revision"),
            Item("cards"),
            Item("quiz"),
            Sep,
            sub("menu_pages", &["rotate_cw", "rotate_ccw", "duplicate_page", "delete_page", "insert_blank", "-", "decor", "add_bookmark"]),
            Sep,
            Item("merge"),
            Item("split"),
            Item("extract"),
            Sep,
            Item("compare"),
        ],
    ));

    let mut window = vec![Node::Predefined(Predefined::Minimize), Node::Predefined(Predefined::Maximize)];
    if IS_MAC {
        window.push(Node::Predefined(Predefined::Fullscreen));
    }
    window.extend([Sep, Item("next_tab"), Item("prev_tab"), Item("detach_tab")]);
    tree.push(Sub("menu_window", window));

    let mut help = vec![Item("command_palette"), Item("shortcuts"), Item("check_updates")];
    if cfg!(windows) {
        help.push(Item("set_default"));
    }
    if !IS_MAC {
        help.extend([Sep, Item("about")]);
    }
    tree.push(Sub("menu_help", help));
    tree
}

/// Commande de la palette : identifiant, libellé, chemin dans le menu et raccourci natif.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CatalogEntry {
    pub id: &'static str,
    pub label: &'static str,
    pub path: Vec<&'static str>,
    pub accelerator: Option<&'static str>,
}

/// Toutes les commandes du menu, avec le chemin pour y accéder, dans l'ordre du menu.
pub fn catalog(lang: &str) -> Vec<CatalogEntry> {
    fn walk(lang: &str, nodes: &[Node], path: &mut Vec<&'static str>, out: &mut Vec<CatalogEntry>) {
        for node in nodes {
            match node {
                Item(id) => out.push(CatalogEntry { id, label: label(lang, id), path: path.clone(), accelerator: accelerator(id) }),
                Sub(title, children) => {
                    path.push(label(lang, title));
                    walk(lang, children, path, out);
                    path.pop();
                }
                _ => {}
            }
        }
    }
    let mut out = Vec::new();
    walk(lang, &menu_tree(), &mut Vec::new(), &mut out);
    out
}

fn item<R: Runtime, M: Manager<R>>(app: &M, lang: &str, id: &str) -> tauri::Result<MenuItem<R>> {
    let mut builder = MenuItemBuilder::with_id(id, label(lang, id));
    if let Some(acc) = accelerator(id) {
        builder = builder.accelerator(acc);
    }
    builder.build(app)
}

fn predefined<R: Runtime>(app: &AppHandle<R>, lang: &str, kind: Predefined) -> tauri::Result<PredefinedMenuItem<R>> {
    let text = |key| Some(label(lang, key));
    match kind {
        Predefined::Cut => PredefinedMenuItem::cut(app, text("cut")),
        Predefined::Copy => PredefinedMenuItem::copy(app, text("copy")),
        Predefined::Paste => PredefinedMenuItem::paste(app, text("paste")),
        Predefined::SelectAll => PredefinedMenuItem::select_all(app, text("select_all")),
        Predefined::Minimize => PredefinedMenuItem::minimize(app, text("minimize")),
        Predefined::Maximize => PredefinedMenuItem::maximize(app, text("maximize")),
        Predefined::Fullscreen => PredefinedMenuItem::fullscreen(app, text("fullscreen")),
        Predefined::Services => PredefinedMenuItem::services(app, text("services")),
        Predefined::Hide => PredefinedMenuItem::hide(app, text("hide")),
        Predefined::HideOthers => PredefinedMenuItem::hide_others(app, text("hide_others")),
        Predefined::ShowAll => PredefinedMenuItem::show_all(app, text("show_all")),
    }
}

fn recent_menu<R: Runtime>(app: &AppHandle<R>, lang: &str) -> tauri::Result<Submenu<R>> {
    let recents = app.state::<AppState>().recent.lock().unwrap().entries.clone();
    let mut b = SubmenuBuilder::with_id(app, "menu_recent", label(lang, "menu_recent"));
    if recents.is_empty() {
        b = b.item(&MenuItemBuilder::with_id("recent_none", label(lang, "recent_empty")).enabled(false).build(app)?);
    } else {
        for (i, entry) in recents.iter().enumerate() {
            b = b.item(&MenuItemBuilder::with_id(format!("recent:{i}"), &entry.name).build(app)?);
        }
        b = b.separator().item(&item(app, lang, "recent_clear")?);
    }
    b.build()
}

fn build_submenu<R: Runtime>(app: &AppHandle<R>, lang: &str, title: &str, children: &[Node]) -> tauri::Result<Submenu<R>> {
    let mut b = SubmenuBuilder::new(app, label(lang, title));
    for child in children {
        b = match child {
            Item(id) => b.item(&item(app, lang, id)?),
            Sep => b.separator(),
            Sub(title, nested) => b.item(&build_submenu(app, lang, title, nested)?),
            Node::Predefined(kind) => b.item(&predefined(app, lang, *kind)?),
            Node::Recent => b.item(&recent_menu(app, lang)?),
        };
    }
    b.build()
}

pub fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let lang = app.state::<AppState>().language();
    let mut menu = MenuBuilder::new(app);
    for node in menu_tree() {
        if let Sub(title, children) = node {
            menu = menu.item(&build_submenu(app, &lang, title, &children)?);
        }
    }
    menu.build()
}


/// Reconstruit le menu (changement de langue ou de la liste des fichiers récents).
pub fn refresh_menu<R: Runtime>(app: &AppHandle<R>) {
    match build_menu(app) {
        Ok(menu) => {
            if let Err(err) = app.set_menu(menu) {
                log::warn!("Impossible d'appliquer le menu : {err}");
            }
        }
        Err(err) => log::warn!("Impossible de construire le menu : {err}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    /// Identifiants de toutes les commandes du menu, titres des sous-menus compris.
    fn all_keys(nodes: &[Node], out: &mut Vec<&'static str>) {
        for node in nodes {
            match node {
                Node::Item(id) => out.push(id),
                Node::Sub(title, children) => {
                    out.push(title);
                    all_keys(children, out);
                }
                _ => {}
            }
        }
    }

    #[test]
    fn chaque_commande_a_un_libelle_dans_les_deux_langues() {
        let mut keys = vec!["menu_recent", "recent_empty", "recent_clear", "cut", "copy", "paste", "select_all", "minimize", "maximize"];
        all_keys(&menu_tree(), &mut keys);
        for id in keys {
            assert_ne!(label("fr", id), "?", "libellé français manquant : {id}");
            assert_ne!(label("en", id), "?", "libellé anglais manquant : {id}");
        }
    }

    #[test]
    fn chaque_commande_n_apparait_qu_une_fois() {
        let mut seen = HashSet::new();
        for entry in catalog("fr") {
            assert!(seen.insert(entry.id), "commande en double dans le menu : {}", entry.id);
        }
    }

    #[test]
    fn la_palette_reprend_le_menu_avec_son_chemin() {
        let fr = catalog("fr");
        let qcm = fr.iter().find(|e| e.id == "qcm_create").unwrap();
        assert_eq!(qcm.label, "Créer un QCM…");
        assert_eq!(qcm.path, vec!["Outils", "QCM"]);
        let save = fr.iter().find(|e| e.id == "save").unwrap();
        assert_eq!(save.accelerator, Some("CmdOrCtrl+S"));
        let en = catalog("en");
        assert_eq!(en.len(), fr.len());
        assert_eq!(en.iter().find(|e| e.id == "qcm_create").unwrap().path, vec!["Tools", "Quiz"]);
        // Ni éléments prédéfinis ni fichiers récents : ils n'ont pas de commande à exécuter.
        assert!(fr.iter().all(|e| !e.id.starts_with("recent") && e.label != "?"));
    }

    #[test]
    fn aucun_raccourci_natif_ne_bloque_altgr_sous_windows() {
        if IS_MAC {
            return;
        }
        for entry in catalog("fr") {
            if let Some(acc) = entry.accelerator {
                let digit = acc.chars().last().is_some_and(|c| c.is_ascii_digit());
                assert!(!(acc.contains("Alt") && acc.contains("Ctrl") && digit), "{} : {acc}", entry.id);
            }
        }
    }

    #[test]
    fn deux_commandes_n_ont_jamais_le_meme_raccourci() {
        let mut seen = std::collections::HashMap::new();
        for entry in catalog("fr") {
            if let Some(acc) = entry.accelerator {
                if let Some(other) = seen.insert(acc, entry.id) {
                    panic!("{acc} : {other} et {}", entry.id);
                }
            }
        }
    }
}
