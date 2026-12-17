//! Menu natif de Goliath : Fichier, Édition, Affichage, Outils, Fenêtre, Aide
//! (et menu « Goliath » sur macOS). Les libellés suivent la langue choisie dans les préférences.

use crate::state::AppState;
use tauri::menu::{
    IsMenuItem, Menu, MenuBuilder, MenuItem, MenuItemBuilder, PredefinedMenuItem, Submenu,
    SubmenuBuilder,
};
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
        "minimize" => tr!("Réduire", "Minimize"),
        "maximize" => tr!("Agrandir", "Zoom"),
        "fullscreen" => tr!("Plein écran", "Enter Full Screen"),
        "next_tab" => tr!("Onglet suivant", "Next Tab"),
        "prev_tab" => tr!("Onglet précédent", "Previous Tab"),
        "detach_tab" => tr!("Détacher l'onglet dans une nouvelle fenêtre", "Move Tab to New Window"),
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
        _ => return None,
    })
}

fn item<R: Runtime, M: Manager<R>>(app: &M, lang: &str, id: &str) -> tauri::Result<MenuItem<R>> {
    let mut builder = MenuItemBuilder::with_id(id, label(lang, id));
    if let Some(acc) = accelerator(id) {
        builder = builder.accelerator(acc);
    }
    builder.build(app)
}

fn submenu<R: Runtime>(
    app: &AppHandle<R>,
    title: &str,
    items: &[&dyn IsMenuItem<R>],
) -> tauri::Result<Submenu<R>> {
    SubmenuBuilder::new(app, title).items(items).build()
}

pub fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let state = app.state::<AppState>();
    let lang = state.language();
    let lang = lang.as_str();
    let recents = state.recent.lock().unwrap().entries.clone();
    let sep = || PredefinedMenuItem::separator(app);
    let it = |id: &str| item(app, lang, id);

    // --- Fichiers récents ---
    let recent_menu = {
        let mut b = SubmenuBuilder::with_id(app, "menu_recent", label(lang, "menu_recent"));
        if recents.is_empty() {
            b = b.item(
                &MenuItemBuilder::with_id("recent_none", label(lang, "recent_empty"))
                    .enabled(false)
                    .build(app)?,
            );
        } else {
            for (i, entry) in recents.iter().enumerate() {
                b = b.item(&MenuItemBuilder::with_id(format!("recent:{i}"), &entry.name).build(app)?);
            }
            b = b.separator().item(&it("recent_clear")?);
        }
        b.build()?
    };

    let file_menu = {
        let mut b = SubmenuBuilder::new(app, label(lang, "menu_file"))
            .item(&it("new_document")?)
            .item(&it("photos")?)
            .item(&it("open_class")?)
            .item(&it("split_stack")?)
            .item(&it("new_window")?)
            .item(&it("open")?)
            .item(&recent_menu)
            .separator()
            .item(&it("save")?)
            .item(&it("save_as")?)
            .item(&it("save_text")?)
            .item(&it("compress")?)
            .separator()
            .item(&it("protect")?)
            .item(&it("doc_properties")?)
            .item(&it("print")?)
            .separator()
            .item(&it("close_tab")?)
            .item(&it("close_window")?);
        if !IS_MAC {
            b = b.separator().item(&it("quit")?);
        }
        b.build()?
    };

    let edit_menu = {
        let mut b = SubmenuBuilder::new(app, label(lang, "menu_edit"))
            .item(&it("undo")?)
            .item(&it("redo")?)
            .separator()
            .item(&PredefinedMenuItem::cut(app, Some(label(lang, "cut")))?)
            .item(&PredefinedMenuItem::copy(app, Some(label(lang, "copy")))?)
            .item(&PredefinedMenuItem::paste(app, Some(label(lang, "paste")))?)
            .item(&PredefinedMenuItem::select_all(app, Some(label(lang, "select_all")))?)
            .separator()
            .item(&it("find")?)
            .item(&it("find_next")?)
            .item(&it("find_prev")?)
            .separator()
            .item(&it("delete_selection")?);
        if !IS_MAC {
            b = b.separator().item(&it("preferences")?);
        }
        b.build()?
    };

    let page_display_menu = submenu(
        app,
        label(lang, "menu_page_display"),
        &[
            &it("scroll_continuous")?,
            &it("scroll_page")?,
            &sep()?,
            &it("spread_none")?,
            &it("spread_pairs")?,
            &it("spread_cover")?,
        ],
    )?;

    let page_colors_menu = submenu(
        app,
        label(lang, "menu_page_colors"),
        &[&it("page_theme_normal")?, &it("page_theme_sepia")?, &it("page_theme_night")?],
    )?;

    let navigation_menu = submenu(
        app,
        label(lang, "menu_navigation"),
        &[
            &it("first_page")?,
            &it("prev_page")?,
            &it("next_page")?,
            &it("last_page")?,
            &it("go_to_page")?,
            &sep()?,
            &it("nav_back")?,
            &it("nav_forward")?,
        ],
    )?;

    let read_aloud_menu = submenu(
        app,
        label(lang, "menu_read_aloud"),
        &[&it("read_page")?, &it("read_document")?, &it("read_pause")?, &it("read_stop")?],
    )?;

    let view_menu = submenu(
        app,
        label(lang, "menu_view"),
        &[
            &it("zoom_in")?,
            &it("zoom_out")?,
            &it("zoom_reset")?,
            &it("fit_width")?,
            &it("fit_page")?,
            &sep()?,
            &page_display_menu,
            &page_colors_menu,
            &it("toggle_grid")?,
            &navigation_menu,
            &sep()?,
            &it("toggle_sidebar")?,
            &it("toggle_properties")?,
            &it("toggle_comments")?,
            &it("toggle_grading")?,
            &sep()?,
            &it("easy_read")?,
            &it("reading_ruler")?,
            &sep()?,
            &it("read_mode")?,
            &it("auto_scroll")?,
            &read_aloud_menu,
            &it("presentation")?,
        ],
    )?;

    let annotate_menu = submenu(
        app,
        label(lang, "menu_annotate"),
        &[
            &it("tool_select")?,
            &it("tool_hand")?,
            &it("tool_zoom_area")?,
            &it("tool_snapshot")?,
            &sep()?,
            &it("tool_highlight")?,
            &it("tool_underline")?,
            &it("tool_strikeout")?,
            &it("tool_replace")?,
            &it("tool_caret")?,
            &it("tool_note")?,
            &sep()?,
            &it("tool_text")?,
            &it("tool_textbox")?,
            &it("tool_callout")?,
            &it("add_math")?,
            &it("tool_edit_text")?,
            &sep()?,
            &it("tool_stamp")?,
        ],
    )?;

    let draw_menu = submenu(
        app,
        label(lang, "menu_draw"),
        &[
            &it("tool_ink")?,
            &it("tool_eraser")?,
            &sep()?,
            &it("tool_rect")?,
            &it("tool_ellipse")?,
            &it("tool_line")?,
            &it("tool_arrow")?,
            &it("tool_polygon")?,
            &it("tool_polyline")?,
            &it("tool_cloud")?,
        ],
    )?;

    let fill_sign_menu = submenu(
        app,
        label(lang, "menu_fill_sign"),
        &[&it("tool_fill_blank")?, &sep()?, &it("tool_check")?, &it("tool_cross")?, &it("tool_dot")?, &sep()?, &it("add_signature")?, &it("add_image")?],
    )?;

    let measure_menu = submenu(
        app,
        label(lang, "menu_measure"),
        &[&it("tool_measure_distance")?, &it("tool_measure_perimeter")?, &it("tool_measure_area")?],
    )?;

    let geometry_menu = submenu(
        app,
        label(lang, "menu_geometry"),
        &[&it("geo_ruler")?, &it("geo_square")?, &it("geo_protractor")?, &it("geo_compass")?],
    )?;

    let qcm_menu = submenu(app, label(lang, "menu_qcm"), &[&it("qcm_create")?, &it("qcm_grade")?])?;

    let form_menu = submenu(
        app,
        label(lang, "menu_form"),
        &[
            &it("tool_form_edit")?,
            &sep()?,
            &it("tool_form_text")?,
            &it("tool_form_check")?,
            &it("tool_form_radio")?,
            &it("tool_form_combo")?,
            &it("tool_form_list")?,
        ],
    )?;

    let redact_menu = submenu(
        app,
        label(lang, "menu_redact"),
        &[&it("tool_redact")?, &it("redact_search")?, &sep()?, &it("redact_apply")?],
    )?;

    let pages_menu = submenu(
        app,
        label(lang, "menu_pages"),
        &[
            &it("rotate_cw")?,
            &it("rotate_ccw")?,
            &it("duplicate_page")?,
            &it("delete_page")?,
            &it("insert_blank")?,
            &sep()?,
            &it("decor")?,
        ],
    )?;

    let tools_menu = submenu(
        app,
        label(lang, "menu_tools"),
        &[
            &annotate_menu,
            &draw_menu,
            &fill_sign_menu,
            &measure_menu,
            &geometry_menu,
            &qcm_menu,
            &form_menu,
            &redact_menu,
            &sep()?,
            &it("ocr")?,
            &sep()?,
            &it("revision")?,
            &it("cards")?,
            &it("quiz")?,
            &sep()?,
            &pages_menu,
            &sep()?,
            &it("merge")?,
            &it("split")?,
            &it("extract")?,
            &sep()?,
            &it("compare")?,
        ],
    )?;

    let window_menu = {
        let mut b = SubmenuBuilder::new(app, label(lang, "menu_window"))
            .item(&PredefinedMenuItem::minimize(app, Some(label(lang, "minimize")))?)
            .item(&PredefinedMenuItem::maximize(app, Some(label(lang, "maximize")))?);
        if IS_MAC {
            b = b.item(&PredefinedMenuItem::fullscreen(app, Some(label(lang, "fullscreen")))?);
        }
        b.separator()
            .item(&it("next_tab")?)
            .item(&it("prev_tab")?)
            .item(&it("detach_tab")?)
            .build()?
    };

    let help_menu = {
        let mut b = SubmenuBuilder::new(app, label(lang, "menu_help"))
            .item(&it("shortcuts")?)
            .item(&it("check_updates")?);
        if cfg!(windows) {
            b = b.item(&it("set_default")?);
        }
        if !IS_MAC {
            b = b.separator().item(&it("about")?);
        }
        b.build()?
    };

    let mut menu = MenuBuilder::new(app);
    if IS_MAC {
        let app_menu = SubmenuBuilder::new(app, label(lang, "menu_app"))
            .item(&it("about")?)
            .separator()
            .item(&it("preferences")?)
            .separator()
            .item(&PredefinedMenuItem::services(app, Some(label(lang, "services")))?)
            .separator()
            .item(&PredefinedMenuItem::hide(app, Some(label(lang, "hide")))?)
            .item(&PredefinedMenuItem::hide_others(app, Some(label(lang, "hide_others")))?)
            .item(&PredefinedMenuItem::show_all(app, Some(label(lang, "show_all")))?)
            .separator()
            .item(&it("quit")?)
            .build()?;
        menu = menu.item(&app_menu);
    }
    menu.items(&[&file_menu, &edit_menu, &view_menu, &tools_menu, &window_menu, &help_menu])
        .build()
}

/// Identifiants des commandes du menu (hors fichiers récents et éléments prédéfinis).
#[cfg(test)]
const MENU_COMMANDS: &[&str] = &[
    "about", "preferences", "quit", "new_document", "photos", "open_class", "split_stack", "qcm_create", "qcm_grade", "new_window", "open", "save", "save_as", "save_text", "compress",
    "protect", "doc_properties", "print", "close_tab", "close_window", "undo", "redo", "find", "find_next", "find_prev",
    "delete_selection", "zoom_in", "zoom_out", "zoom_reset", "fit_width", "fit_page", "go_to_page",
    "toggle_sidebar", "toggle_properties", "toggle_comments", "toggle_grading", "presentation", "read_mode", "easy_read", "reading_ruler", "auto_scroll",
    "scroll_continuous", "scroll_page", "spread_none", "spread_pairs", "spread_cover", "page_theme_normal",
    "page_theme_sepia", "page_theme_night", "toggle_grid", "first_page", "prev_page", "next_page", "last_page",
    "nav_back", "nav_forward", "read_page", "read_document", "read_pause", "read_stop", "tool_select",
    "tool_hand", "tool_zoom_area", "tool_snapshot", "tool_highlight", "tool_underline", "tool_strikeout",
    "tool_replace", "tool_caret", "tool_note", "tool_text", "tool_textbox", "tool_callout", "tool_edit_text",
    "tool_stamp", "tool_ink", "tool_eraser", "tool_rect", "tool_ellipse", "tool_line", "tool_arrow",
    "tool_polygon", "tool_polyline", "tool_cloud", "tool_fill_blank", "tool_check", "tool_cross", "tool_dot",
    "tool_measure_distance", "tool_measure_perimeter", "tool_measure_area", "tool_form_edit", "tool_form_text",
    "tool_form_check", "tool_form_radio", "tool_form_combo", "tool_form_list", "tool_redact", "redact_search",
    "redact_apply", "ocr", "decor", "revision", "cards", "quiz", "geo_ruler", "geo_square", "geo_protractor", "geo_compass", "compare", "add_image", "add_math", "add_signature",
    "merge", "split", "extract", "insert_blank", "rotate_cw", "rotate_ccw", "duplicate_page", "delete_page",
    "next_tab", "prev_tab", "detach_tab", "shortcuts", "check_updates", "set_default", "recent_clear",
];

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

    #[test]
    fn chaque_commande_a_un_libelle_dans_les_deux_langues() {
        for id in MENU_COMMANDS {
            assert_ne!(label("fr", id), "?", "libellé français manquant : {id}");
            assert_ne!(label("en", id), "?", "libellé anglais manquant : {id}");
        }
    }

    #[test]
    fn aucun_raccourci_natif_ne_bloque_altgr_sous_windows() {
        if IS_MAC {
            return;
        }
        for id in MENU_COMMANDS {
            if let Some(acc) = accelerator(id) {
                let digit = acc.chars().last().is_some_and(|c| c.is_ascii_digit());
                assert!(!(acc.contains("Alt") && acc.contains("Ctrl") && digit), "{id} : {acc}");
            }
        }
    }
}
