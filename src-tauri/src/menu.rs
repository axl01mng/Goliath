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
        "presentation" => tr!("Mode présentation", "Presentation Mode"),
        "tool_select" => tr!("Sélection", "Select"),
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
        "add_image" => tr!("Insérer une image…", "Insert Image…"),
        "add_signature" => tr!("Signer…", "Sign…"),
        "merge" => tr!("Fusionner des PDF…", "Merge PDFs…"),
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
        "toggle_sidebar" => "CmdOrCtrl+Alt+1",
        "toggle_properties" => "CmdOrCtrl+Alt+2",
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
            .item(&it("new_window")?)
            .item(&it("open")?)
            .item(&recent_menu)
            .separator()
            .item(&it("save")?)
            .item(&it("save_as")?)
            .separator()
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
            &it("go_to_page")?,
            &sep()?,
            &it("toggle_sidebar")?,
            &it("toggle_properties")?,
            &sep()?,
            &it("presentation")?,
        ],
    )?;

    let annotate_menu = submenu(
        app,
        label(lang, "menu_annotate"),
        &[
            &it("tool_select")?,
            &sep()?,
            &it("tool_highlight")?,
            &it("tool_underline")?,
            &it("tool_strikeout")?,
            &it("tool_note")?,
            &sep()?,
            &it("tool_ink")?,
            &it("tool_rect")?,
            &it("tool_ellipse")?,
            &it("tool_arrow")?,
            &sep()?,
            &it("tool_text")?,
            &it("tool_edit_text")?,
        ],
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
        ],
    )?;

    let tools_menu = submenu(
        app,
        label(lang, "menu_tools"),
        &[
            &annotate_menu,
            &it("add_image")?,
            &it("add_signature")?,
            &sep()?,
            &pages_menu,
            &sep()?,
            &it("merge")?,
            &it("split")?,
            &it("extract")?,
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
