; Association des fichiers PDF pour l'installateur NSIS (installation pour l'utilisateur courant).
;
; Goliath est proposé dans « Ouvrir avec » et déclaré dans Paramètres > Applications par défaut,
; sans remplacer le lecteur PDF existant : sous Windows, ce choix revient à l'utilisateur.
; On n'écrit donc jamais la valeur par défaut de Software\Classes\.pdf.
; SHCTX désigne HKCU (installation pour l'utilisateur) ou HKLM (pour tous les utilisateurs).

!macro NSIS_HOOK_POSTINSTALL
  ; Type de document « Goliath.pdf » : icône et commande d'ouverture.
  WriteRegStr SHCTX "Software\Classes\Goliath.pdf" "" "Document PDF"
  WriteRegStr SHCTX "Software\Classes\Goliath.pdf" "FriendlyTypeName" "Document PDF"
  WriteRegStr SHCTX "Software\Classes\Goliath.pdf\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Classes\Goliath.pdf\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""

  ; Proposé dans « Ouvrir avec » pour les fichiers .pdf.
  WriteRegStr SHCTX "Software\Classes\.pdf\OpenWithProgids" "Goliath.pdf" ""

  ; Nom affiché et types pris en charge par l'exécutable.
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "Goliath"
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".pdf" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""

  ; Déclaration dans Paramètres > Applications par défaut.
  WriteRegStr SHCTX "Software\Goliath\Capabilities" "ApplicationName" "Goliath"
  WriteRegStr SHCTX "Software\Goliath\Capabilities" "ApplicationDescription" "Goliath — vos PDF, sans limites."
  WriteRegStr SHCTX "Software\Goliath\Capabilities" "ApplicationIcon" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Goliath\Capabilities\FileAssociations" ".pdf" "Goliath.pdf"
  WriteRegStr SHCTX "Software\RegisteredApplications" "Goliath" "Software\Goliath\Capabilities"

  ; Prévient l'Explorateur que les associations ont changé (SHCNE_ASSOCCHANGED).
  System::Call "shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Lors d'une mise à jour, la nouvelle version réécrit ces clés : on les laisse en place.
  ${If} $UpdateMode <> 1
    DeleteRegValue SHCTX "Software\RegisteredApplications" "Goliath"
    DeleteRegKey SHCTX "Software\Goliath\Capabilities"
    DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe"
    DeleteRegValue SHCTX "Software\Classes\.pdf\OpenWithProgids" "Goliath.pdf"
    DeleteRegKey SHCTX "Software\Classes\Goliath.pdf"
    System::Call "shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)"
  ${EndIf}
!macroend
