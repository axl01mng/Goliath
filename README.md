# Goliath

**Goliath — vos PDF, sans limites.**

Goliath est un lecteur et éditeur de PDF de bureau pour Windows et macOS. Il fonctionne
entièrement hors ligne : on ouvre un PDF depuis l'ordinateur, on le lit, on le modifie et on
l'enregistre. **Aucun fichier n'est envoyé sur Internet.**

## Sommaire

- [Fonctionnalités](#fonctionnalités)
- [Confidentialité et sécurité](#confidentialité-et-sécurité)
- [Prérequis](#prérequis)
- [Installation](#installation)
- [Développement](#développement)
- [Tests](#tests)
- [Construire les installateurs](#construire-les-installateurs)
- [Icônes](#icônes)
- [Mises à jour automatiques](#mises-à-jour-automatiques)
- [Intégration continue et publication](#intégration-continue-et-publication)
- [Signature du code](#signature-du-code)
- [Goliath comme application PDF par défaut](#goliath-comme-application-pdf-par-défaut)
- [Données de l'application](#données-de-lapplication)
- [Organisation du code](#organisation-du-code)
- [Limites connues](#limites-connues)
- [Composants tiers](#composants-tiers)

## Fonctionnalités

**Lecture**
- Défilement continu ou page par page, pages seules ou deux pages côte à côte (avec ou sans
  couverture à part). Le rendu se fait progressivement dans un Web Worker et les pages hors de
  l'écran sont libérées : la lecture reste fluide sur des documents de plusieurs centaines de
  pages.
- Panneau latéral : miniatures, sommaire (signets du PDF), pièces jointes (un PDF joint s'ouvre
  dans un onglet, les autres fichiers s'enregistrent sur l'ordinateur) et calques (on masque ou
  affiche des parties des pages sans modifier le document ; les miniatures suivent).
- **Sommaire modifiable** : Ctrl+B (Cmd+B sur macOS) ajoute un signet pour l'endroit affiché ; on
  le renomme (F2), le déplace, le décale pour en faire un sous-signet, change sa destination ou le
  supprime. Les signets sont enregistrés dans le PDF et lus par tous les lecteurs.
- **Palette de commandes** (Ctrl+K, ou Cmd+K sur macOS) : on tape quelques lettres pour retrouver
  une commande des menus, un onglet ouvert ou un fichier récent, avec son raccourci.
- Zoom : ajuster à la largeur ou à la page, de 25 à 600 %, Ctrl + molette, zoom sur une zone ;
  outil Main pour déplacer la page ; aller à une page, première et dernière page.
- Liens du PDF : un lien interne mène à sa destination, un lien externe demande une confirmation
  avant d'ouvrir le navigateur. Vue précédente et vue suivante (Alt + ← / Alt + →, ou Cmd+[ /
  Cmd+] sur macOS).
- Recherche plein texte (insensible aux accents), en option sensible à la casse ou limitée aux
  mots entiers, avec surlignage et liste des résultats accompagnés de leur contexte.
- Sélection et copie du texte ; capture d'une zone comme image ; enregistrement de tout le texte
  du document dans un fichier `.txt`.
- Couleurs de page (sépia, nuit), grille, mode lecture (Ctrl+H, ou Cmd+Ctrl+H sur macOS : seul
  le document reste affiché), défilement automatique, mode présentation plein écran (F5).
- **Écrire pendant une présentation** : stylo, surligneur, gomme, pointeur lumineux, instruments de
  géométrie et page blanche ajoutée à la volée. En quittant, on garde ce qui a été écrit, ou on
  retire tout d'un clic.
- Lecture à voix haute de la page ou du document, avec pause et arrêt.
- **Lecture facile** (Affichage > Lecture facile) : le texte de la page est remis en paragraphes et
  affiché dans une police choisie (Lexend, OpenDyslexic ou une police simple), avec la taille,
  l'espacement et la couleur de papier voulus. Pendant la lecture à voix haute, la phrase est
  surlignée et le mot prononcé mis en valeur. Le document n'est pas modifié.
- **Règle de lecture** : une bande claire suit la souris, le reste de la page est assombri. Elle
  fonctionne sur les pages comme en lecture facile ; Alt + ↑ / ↓ la déplace au clavier.
- Propriétés du document : titre, auteur, dates, application d'origine, format des pages,
  version PDF, balisage, formulaires, pièces jointes…

**Création**
- Nouveau document (Ctrl+N, Fichier > Nouveau document… ou bouton de l'écran d'accueil) : pages
  vierges au format A4, A5, A3, Lettre US ou Légal US, en portrait ou en paysage, de 1 à
  500 pages. On y ajoute ensuite du texte, des images, des formes ou une signature avec les outils
  d'édition, puis on l'enregistre ; le premier enregistrement demande où écrire le fichier.
- **Papier d'école** : grands carreaux (Seyès), Seyès agrandi, petits carreaux, lignes, papier
  millimétré, pointé ou portées de musique, dans un nouveau document ou à la suite de la page
  affichée.
- Un document neuf qui n'a pas été modifié se ferme sans confirmation.
- **Photos vers PDF** (écran d'accueil, Fichier > Photos vers PDF… ou glisser-déposer d'images) :
  Goliath trouve la feuille sur chaque photo, la redresse et blanchit le papier. On corrige les
  coins à la souris, on tourne et on réordonne les pages, puis on crée un PDF ou on les ajoute au
  document ouvert.

**Commentaires et révision**
- Annotations de texte : surlignage, soulignement, barré, insertion de texte (signe ^) et
  remplacement de texte (texte barré plus texte proposé).
- Notes, texte libre, zones de texte encadrées et légendes avec flèche de rappel.
- Dessin à main levée à la souris, au doigt ou au stylet : l'épaisseur suit la pression, la paume
  posée sur l'écran est ignorée et le bout gomme du stylet efface. Gomme (elle efface une partie
  d'un tracé), rectangle, cercle, ligne,
  flèche, polygone, ligne brisée et nuage. Maj contraint les angles à 45° ; les sommets se
  déplacent un à un.
- Tampons : APPROUVÉ, REFUSÉ, BROUILLON, CONFIDENTIEL, REÇU, PAYÉ…, des versions datées et des
  tampons personnalisés.
- **Correction de copies** (panneau Correction) : barème par question, points saisis au clavier,
  total calculé et arrondi, note et points posés sur la copie et mis à jour tout seuls,
  commentaires réutilisables d'une copie à l'autre, barèmes gardés pour toute la classe. Des
  tampons d'école (Vu, Très bien, À revoir…) complètent les autres.
- **Évaluation par compétences** (panneau Correction) : à la place des points ou en plus, une liste
  de compétences évaluées sur quatre niveaux (maîtrise insuffisante, fragile, satisfaisante, très
  bonne), comme dans le livret scolaire. Le niveau se pose sur la copie, en couleur, et se met à
  jour tout seul.
- **Partager ses barèmes** : les barèmes (avec leurs compétences) et les commentaires réutilisables
  s'enregistrent dans un fichier à donner à un collègue, qui l'importe sans perdre les siens. Une
  simple liste de commentaires en texte s'importe aussi.
- **Corriger une classe** (écran d'accueil, ou Fichier > Corriger une classe…) : on choisit le dossier
  des copies, un PDF par élève, et on passe de l'une à l'autre avec le même barème ; la copie
  quittée est enregistrée. Le tableau de la classe montre l'avancement, la moyenne, la médiane,
  les questions les moins réussies et la part de la classe qui a acquis chaque compétence. Les
  notes et niveaux s'enregistrent dans un fichier pour Excel, et les copies à rendre dans un autre
  dossier.
- **Séparer un paquet de copies** (Fichier > Séparer un paquet de copies…) : toutes les copies ont été
  numérisées dans un seul PDF. Goliath le découpe, par nombre de pages ou aux feuilles blanches,
  montre le haut de chaque copie et propose les noms d'après la liste de la classe ; corriger un
  absent recale la suite. Chaque élève a son fichier, et la correction de la classe s'ouvre.
- **QCM corrigés automatiquement** (Outils > QCM) : Goliath crée une feuille de réponses à imprimer
  (jusqu'à 60 questions). Une fois les feuilles numérisées ou photographiées, il lit les cases,
  signale celles qui sont douteuses, compte les points et crée une copie corrigée par élève.
  L'élève coche aussi son numéro dans la liste de la classe (dizaine et unité) : chaque copie est
  rattachée à son nom sans rien saisir.
- **Instruments de géométrie** (barre d'outils, ou Outils > Géométrie) : règle, équerre, rapporteur
  et compas à l'échelle de la feuille (1 cm à l'écran vaut 1 cm une fois la page imprimée en taille
  réelle). On les déplace et on les tourne à la souris, au doigt ou à deux doigts. Un trait commencé
  près d'un bord le suit exactement, et la longueur ou l'angle s'affiche. L'équerre glisse contre la
  règle ; la pointe du compas et le zéro de la règle se posent sur les points déjà tracés et sur les
  croisements d'arcs. Seuls les tracés sont enregistrés et imprimés, pas les instruments.
- Mesures : distance, périmètre et aire, avec une échelle réglable (par exemple 1 cm = 2 m).
- Panneau Commentaires : liste par page, recherche, filtres par statut et par auteur, réponses,
  statut de révision (accepté, refusé, annulé, terminé). Un clic sur un commentaire l'affiche dans
  la page.
- Les annotations sont enregistrées comme annotations PDF standard : les autres lecteurs PDF les
  affichent, avec les réponses, les statuts et les étiquettes de mesure.

**Édition**
- Texte libre (police, taille, couleur), déplaçable et redimensionnable.
- **Équations** (outil Texte > Équation…, ou touche Q) : la formule se tape comme au clavier (1/2
  donne une fraction, « racine » une racine), avec une palette de signes du collège au lycée, ou en
  LaTeX. Elle est dessinée en tracés : elle reste nette à toute taille et s'affiche partout. Un
  double-clic la rouvre pour la modifier. Son texte (« α² ≤ 1/2 ») est trouvé par la recherche,
  dans Goliath comme dans les autres lecteurs, et se copie avec le reste de la page.
- Images et signatures (dessinées ou importées), avec signatures enregistrées pour les réutiliser.
- « Modifier le texte existant » : à l'enregistrement, le texte d'origine situé sous la boîte est
  **réellement retiré** du contenu de la page : il n'est plus affiché, sélectionnable ni trouvable,
  et l'ancien contenu n'est pas conservé dans le fichier. Le nouveau texte est écrit à sa place,
  sur la même ligne de base et à la même taille, dans la police d'origine quand elle contient les
  caractères voulus (sinon, caractère par caractère, dans la police standard choisie). Le reste de
  la ligne ne bouge pas. Si aucun texte ne peut être retiré (page numérisée, police non prise en
  charge), le nouveau texte est posé sur un cache de la couleur du fond, et un message le signale.
  Un clic dans un paragraphe le reprend en entier : le texte modifié se réorganise dans la largeur
  du paragraphe, à son interligne, aligné à gauche ou justifié comme l'original (Alt + clic : seul
  le morceau de ligne cliqué).
- Marques pour les formulaires papier (coche, croix, point).
- **Numéros de page, en-tête, pied de page et filigrane** (Outils > Pages) : les numéros suivent
  quand on ajoute, retire ou déplace des pages, et tout reste modifiable à la réouverture.
- Pages : réordonner (glisser-déposer), pivoter, supprimer, dupliquer, insérer une page blanche.
- Fusion de plusieurs PDF, découpage, extraction de pages.
- Annuler / rétablir : Ctrl+Z / Ctrl+Y (Cmd+Z / Cmd+Maj+Z sur macOS).

**Compléter un exercice**
- L'outil « Compléter un exercice » (Outils > Remplir et signer) trouve les pointillés, les lignes, les
  cases et les cellules vides d'une fiche, même numérisée. On clique et on écrit : le texte se pose
  sur la ligne et rapetisse s'il le faut. Tab passe à la réponse suivante.

**Réviser un cours**
- **Fiche de révision** (Outils > Fiche de révision…) : Goliath rassemble les passages surlignés,
  par couleur (définitions, dates, formules…) ou dans l'ordre du cours, avec la phrase autour des
  mots isolés et les schémas surlignés. La fiche est mise en page pour tenir sur une ou deux
  feuilles A4 quand c'est possible. Les surlignages faits dans un autre logiciel sont repris aussi.
- **Cartes de révision** (Outils > Cartes de révision…, ou écran d'accueil) : les passages surlignés
  deviennent des cartes question et réponse, que l'on corrige avant de les garder. Goliath les
  représente au bon moment : une carte sue revient après 1, 3, 7, 14, 30 puis 60 jours, une carte
  ratée revient tout de suite. Elles s'impriment aussi en recto verso, à découper. Un paquet
  s'exporte pour Anki, et des cartes s'importent depuis Anki, Quizlet ou un tableur (CSV).
- **Se tester** : les mots surlignés sont cachés dans le document, et on les découvre un par un
  (Espace : suivant, Maj+Espace : revenir). Le document n'est pas modifié.

**Documents numérisés (OCR)**
- Outils > Reconnaître le texte (OCR)… rend le texte d'une numérisation sélectionnable, copiable
  et trouvable par la recherche, dans Goliath comme dans les autres lecteurs. L'aspect des pages
  ne change pas : le texte reconnu est ajouté au fichier en texte invisible, par-dessus l'image.
- Français, anglais, espagnol et allemand, seuls ou ensemble. Les pages couchées, à l'envers ou légèrement de travers sont
  lues aussi.
- Goliath repère lui-même les pages sans texte ; on peut aussi choisir les pages à traiter. Sur
  une page qui contient déjà du texte, celui-ci n'est pas doublé.
- La reconnaissance se fait sur l'ordinateur, avec le moteur Tesseract et des données de langue
  fournis dans l'application. Aucune page n'est envoyée sur Internet.

**Formulaires**
- Remplissage des formulaires PDF (AcroForm).
- Création et modification des champs : texte, case à cocher, bouton radio, liste déroulante,
  liste à choix. Pour chacun : nom, description, caractère obligatoire ou en lecture seule, choix
  proposés… Les champs d'un formulaire existant se modifient de la même façon.

**Caviardage**
- On marque des zones à la main, ou Goliath les trouve : mots ou expressions, adresses e-mail,
  numéros de téléphone, IBAN, cartes bancaires, numéros de sécurité sociale, dates.
- Le texte, les images et les dessins des zones marquées sont **réellement supprimés**, pas
  seulement recouverts. Goliath travaille sur une copie : l'original n'est pas modifié.
- Un bilan signale les endroits du document où un texte caviardé apparaît encore.

**Comparaison de deux documents**
- Les deux versions s'affichent côte à côte. Le texte est comparé mot à mot (ajouts,
  suppressions, modifications, déplacements), puis l'image des pages.
- On passe d'une différence à l'autre, on filtre par type, et la liste s'enregistre dans un
  fichier texte.

**Protection par mot de passe**
- Mot de passe d'ouverture, et mot de passe des autorisations pour limiter l'impression, la copie
  ou la modification. Chiffrement AES 256 bits.
- Les documents déjà protégés s'ouvrent avec leur mot de passe, se modifient si l'auteur le
  permet, et gardent leur protection à l'enregistrement. La protection peut être changée ou
  retirée.

**Enregistrement**
- Ctrl+S remplace le fichier d'origine ; une copie de secours de l'original est faite avant la
  première modification enregistrée.
- Enregistrer sous.
- **Réduire la taille** (Fichier > Réduire la taille…) : les images trop fines pour la page sont
  allégées, avec trois niveaux et un aperçu avant et après ; le texte et les tracés ne changent pas.
  Goliath écrit une copie, l'original reste tel quel.
- Les modifications forment un calque séparé, fusionné au moment de l'enregistrement avec
  pdf-lib. Au choix (Préférences) : annotations aplaties ou laissées modifiables ; dans ce
  second cas, Goliath les retrouve telles quelles à la réouverture.
- Indicateur de modifications non enregistrées (onglet et titre de la fenêtre), confirmation à
  la fermeture.
- Sauvegarde automatique et récupération après un plantage.

**Intégration au système**
- Association des fichiers `.pdf`, ouverture par double-clic, glisser-déposer ou
  Fichier > Ouvrir.
- Menu natif (Fichier, Édition, Affichage, Outils, Fenêtre, Aide, et le menu « Goliath » sur macOS).
- Fichiers récents ; onglets, qu'on peut détacher dans une nouvelle fenêtre.
- Impression : toutes les pages, la page actuelle ou une sélection (ex. 1-3, 5), avec ou sans les
  annotations, ajustée à la feuille ou en taille réelle, puis boîte de dialogue du système. On peut
  aussi mettre 2 ou 4 pages par feuille, imprimer un livret à plier, ou agrandir une page en affiche
  sur 2, 4 ou 9 feuilles à coller.
- Taille et position de la fenêtre restaurées ; thème clair ou sombre qui suit le système.
- Interface en français ou en anglais ; navigation au clavier et attributs ARIA ; aide des
  raccourcis (F1).
- Messages d'erreur explicites pour les fichiers protégés par mot de passe, corrompus ou en
  lecture seule.

## Confidentialité et sécurité

- Goliath ne fait aucune requête réseau pour lire ou modifier un document. La seule connexion
  possible est la vérification des mises à jour, qui ne transmet aucun fichier et qu'on peut
  désactiver dans les Préférences.
- Toute lecture et toute écriture de fichier passe par des commandes Rust. L'interface web n'a
  **aucune** permission d'accès direct au système de fichiers.
- Les commandes Rust n'acceptent que les fichiers choisis par l'utilisateur : boîte de dialogue,
  glisser-déposer, double-clic, fichier passé au lancement ou fichier récent. Chaque chemin choisi
  est ajouté au périmètre du plugin `fs` de Tauri (`src-tauri/src/scope.rs`) ; tout autre chemin
  est refusé.
- La politique de sécurité du contenu (CSP) de `src-tauri/tauri.conf.json` interdit tout
  chargement externe.
- Un lien externe contenu dans un PDF ne s'ouvre qu'après confirmation, dans le navigateur du
  système (seules les adresses `http`, `https` et `mailto` sont acceptées). Goliath lui-même ne
  se connecte pas à cette adresse.
- La lecture à voix haute n'utilise que les voix installées sur l'ordinateur ; le texte n'est
  envoyé à aucun service de synthèse vocale.
- La reconnaissance de texte n'utilise que des fichiers fournis avec l'application. Par défaut, le
  moteur télécharge les siens : `scripts/copy-assets.mjs` retire ces adresses de la copie intégrée
  à Goliath, et la construction échoue s'il en reste une.
- La sauvegarde automatique d'un document protégé est elle aussi chiffrée, avec la clé du
  document. Les mots de passe ne sont jamais écrits sur le disque.
- La **copie de secours** de l'original, faite avant la première modification, reste telle que
  l'original : si l'on protège ou caviarde un document, cette copie ne l'est pas. Elle est
  supprimée au bout de 30 jours (voir [Données de l'application](#données-de-lapplication)).

## Prérequis

| Outil | Version | Remarque |
| --- | --- | --- |
| [Node.js](https://nodejs.org/) | 22 ou plus récent (CI : 24) | npm est fourni avec Node.js |
| [Rust](https://rustup.rs/) | stable récent | installé avec `rustup` |
| WebView2 (Windows) | à jour | déjà présent sur Windows 10 et 11 ; sinon [l'installer](https://developer.microsoft.com/microsoft-edge/webview2/) |
| Xcode Command Line Tools (macOS) | — | `xcode-select --install` |

### Windows : compilateur C/C++

Rust a besoin d'un éditeur de liens. Deux possibilités :

1. **Recommandé : Visual Studio Build Tools** avec la charge de travail « Développement Desktop
   en C++ » (MSVC et SDK Windows). C'est la configuration standard de Rust et celle de la CI.
2. **Alternative légère : MinGW-w64** (par exemple WinLibs, installable avec
   `winget install BrechtSanders.WinLibs.POSIX.UCRT`). Utiliser alors la chaîne GNU de Rust :

   ```sh
   rustup toolchain install stable-x86_64-pc-windows-gnu
   rustup default stable-x86_64-pc-windows-gnu
   ```

   Le dossier `bin` de MinGW doit être dans le `PATH`.

> **Chemin du projet contenant des crochets ou des espaces** (par exemple `[ Goliath ]`) :
> certains outils de compilation s'y perdent. Il suffit de placer le dossier de compilation
> ailleurs, par exemple :
>
> ```sh
> # Git Bash
> export CARGO_TARGET_DIR="$HOME/.cargo-targets/goliath"
> # PowerShell
> $env:CARGO_TARGET_DIR = "$HOME\.cargo-targets\goliath"
> ```
>
> Le script `scripts/collect-installers.mjs` tient compte de cette variable.

### macOS : cibles Intel et Apple Silicon

Pour produire un `.dmg` universel (Intel et Apple Silicon) :

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
```

## Installation

```sh
git clone <url-du-dépôt> goliath
cd goliath
npm install
```

`npm install` installe aussi la CLI Tauri (`@tauri-apps/cli`) : aucune installation globale
n'est nécessaire.

## Développement

```sh
npm run tauri dev
```

Cette commande lance Vite (port 1420), compile la partie Rust et ouvre la fenêtre Goliath. Les
modifications de l'interface sont rechargées à chaud ; celles du code Rust recompilent et
relancent l'application.

Pour ouvrir directement un fichier au lancement :

```sh
npm run tauri dev -- -- "C:\chemin\vers\document.pdf"
```

**Interface seule dans un navigateur** : `npm run dev`, puis ouvrir <http://localhost:1420>.
Un repli minimal remplace les commandes Rust : ouverture par sélecteur de fichier, enregistrement
par téléchargement, sans fichiers récents ni sauvegarde automatique. C'est utile pour travailler
sur l'interface, pas pour tester l'intégration au système.

Commandes utiles :

| Commande | Rôle |
| --- | --- |
| `npm run typecheck` | vérification TypeScript |
| `npm test` | tests Vitest (interface, export, gestion des pages) |
| `npm run test:rust` | tests Rust (commandes de fichiers, sauvegarde automatique, fichiers récents) |
| `npm run build` | construction de l'interface dans `dist/` |
| `npm run icon` | régénération des icônes |
| `npm run dist` | construction des installateurs, copiés dans `dist-installers/` |

## Tests

```sh
npm test            # Vitest
npm run test:rust   # cargo test sur l'espace de travail Rust

# Test de bout en bout sur la vraie application (Windows) :
npx tauri build --debug --no-bundle
npm run test:e2e -- src-tauri/target/debug/Goliath.exe
```

- **Vitest** couvre notamment l'export (fusion du calque d'édition avec pdf-lib, aplatissement,
  formulaires, aller-retour des annotations modifiables) et la gestion des pages (réordonner,
  pivoter, dupliquer, supprimer, insérer, fusionner, découper, extraire, intervalles de pages),
  le caviardage (le contenu supprimé ne doit plus se trouver nulle part dans le fichier), la
  comparaison, la création de champs, le chiffrement et le placement du texte reconnu.
- **Le test de bout en bout** (`scripts/e2e-smoke.mjs`) lance l'application compilée, avec un PDF
  créé pour l'occasion, et la pilote au clavier et à la souris par le débogage de WebView2 :
  affichage, recherche, palette de commandes, rotation et annulation, modification d'un
  paragraphe, enregistrement, puis fermeture de la fenêtre. Le fichier enregistré est relu pour
  vérifier ce qui a été écrit. Des captures d'écran et le journal de la console vont dans
  `e2e-output/`. Goliath doit être fermé avant (une seule instance à la fois) ; le test ne laisse
  pas de trace dans les fichiers récents ni dans les copies de secours.
- **Les tests Rust** se trouvent principalement dans `src-tauri/crates/goliath-core` : lecture
  et validation des PDF, écriture atomique, refus des fichiers en lecture seule, copies de
  secours, sauvegarde automatique (dont le refus des chemins qui sortent du dossier), fichiers
  récents.

## Construire les installateurs

### Windows : Goliath.msi et Goliath.exe

```sh
npm run dist
```

Cela revient à `npm run tauri build` (installateur MSI avec WiX et installateur NSIS ; Tauri
télécharge ces outils au premier lancement), suivi de `node scripts/collect-installers.mjs`, qui
copie les fichiers sous des noms stables :

```
dist-installers/
├── Goliath.msi   installation pour tous les utilisateurs (droits administrateur)
└── Goliath.exe   installation pour l'utilisateur courant (NSIS, français ou anglais)
```

Si WiX échoue sous Windows 11, activer la fonctionnalité facultative **VBScript**
(Paramètres > Système > Fonctionnalités facultatives) : WiX 3 en a besoin pour créer le MSI.

### macOS : Goliath.dmg (Intel et Apple Silicon)

```sh
npm run tauri build -- --target universal-apple-darwin --bundles app,dmg
node scripts/collect-installers.mjs universal-apple-darwin
```

Le fichier `dist-installers/Goliath.dmg` contient une application universelle qui fonctionne
sur les Mac Intel et Apple Silicon (macOS 11 ou plus récent).

## Icônes

La source est `app-icon.svg` : un G massif aux coins arrondis sur une feuille au coin plié, en
style plat. Elle reste lisible de 16 à 512 px.

```sh
npm run icon
```

Le script produit `app-icon.png` (1024 × 1024), puis `tauri icon` génère toutes les déclinaisons
dans `src-tauri/icons/` : `.ico`, `.icns`, PNG et logos du Microsoft Store.

## Mises à jour automatiques

Goliath utilise le plugin de mise à jour de Tauri. Chaque mise à jour est signée : l'application
refuse toute mise à jour dont la signature ne correspond pas à sa clé publique.

Tant que `src-tauri/tauri.conf.json` contient les valeurs d'exemple (`REMPLACEZ_PAR_…` et
`OWNER`), la vérification des mises à jour est désactivée et masquée dans l'interface.

1. **Générer la paire de clés** (une seule fois, et la conserver précieusement) :

   ```sh
   npx tauri signer generate -w ~/.tauri/goliath.key
   ```

   La commande affiche la clé publique et écrit la clé privée dans `~/.tauri/goliath.key`.

2. **Configurer le dépôt GitHub** (Settings > Secrets and variables > Actions) :

   | Type | Nom | Valeur |
   | --- | --- | --- |
   | Secret | `TAURI_SIGNING_PRIVATE_KEY` | contenu de `~/.tauri/goliath.key` |
   | Secret | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | mot de passe choisi (vide sinon) |
   | Variable | `TAURI_UPDATER_PUBKEY` | clé publique affichée à l'étape 1 |

   Lors de la publication, le workflow injecte la clé publique et l'adresse
   `https://github.com/<propriétaire>/<dépôt>/releases/latest/download/latest.json` dans la
   configuration, puis produit les fichiers de mise à jour signés et `latest.json`.

3. **Pour une construction locale avec mises à jour** : renseigner `plugins.updater.pubkey` et
   `plugins.updater.endpoints` dans `src-tauri/tauri.conf.json`, mettre
   `bundle.createUpdaterArtifacts` à `true` et définir les variables d'environnement
   `TAURI_SIGNING_PRIVATE_KEY` et `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` avant `npm run dist`.

Côté utilisateur, Goliath vérifie les mises à jour au démarrage (option des Préférences) ou à la
demande (Aide > Rechercher des mises à jour). Il demande toujours confirmation avant d'installer.

## Intégration continue et publication

Deux workflows GitHub Actions sont fournis dans `.github/workflows/`.

- **`ci.yml`** : à chaque push sur `main` et à chaque pull request, sur Windows et macOS. Il lance `npm ci`, la
  vérification TypeScript, Vitest, la construction de l'interface et `cargo test`. Un second job,
  sous Windows, compile l'application et lance le test de bout en bout ; ses captures d'écran sont
  jointes au résultat.
- **`release.yml`** : à chaque tag `v*`. Il produit les installateurs de chaque version.

Pour publier une version :

1. Mettre à jour le numéro de version dans `package.json`, `src-tauri/tauri.conf.json` et
   `src-tauri/Cargo.toml`.
2. Créer et pousser le tag :

   ```sh
   git tag v1.0.1
   git push origin v1.0.1
   ```

3. Le workflow crée une **release brouillon** et y joint :
   - `Goliath.msi` et `Goliath.exe` ;
   - `Goliath.dmg` (universel) ;
   - les fichiers natifs de Tauri, et `latest.json` si les clés de mise à jour sont configurées.
4. Vérifier la release, puis la publier. Les applications installées la verront alors comme
   mise à jour disponible.

Un tag contenant un tiret (par exemple `v1.1.0-beta.1`) est publié comme pré-version.

## Signature du code

Sans signature, les installateurs fonctionnent, mais Windows SmartScreen et macOS Gatekeeper
affichent un avertissement. La signature est facultative et s'active simplement en ajoutant les
secrets ci-dessous.

Ce que voit l'utilisateur d'une version non signée :

- **Windows** : SmartScreen affiche « Windows a protégé votre ordinateur » ; cliquer sur
  « Informations complémentaires », puis « Exécuter quand même ».
- **macOS** : sans certificat, l'application reçoit une signature *ad hoc*
  (`signingIdentity: "-"` dans `src-tauri/tauri.macos.conf.json`). Sans elle, macOS déclarerait
  l'application « endommagée » sur les Mac Apple Silicon. Au premier lancement, macOS refuse de
  l'ouvrir : aller dans Réglages Système > Confidentialité et sécurité, puis cliquer sur
  « Ouvrir quand même ». Ce n'est demandé qu'une fois.

### Windows (certificat de signature de code)

Il faut un certificat de signature de code (OV ou EV) délivré par une autorité reconnue. Pour la
CI, avec un certificat exportable au format `.pfx` :

| Secret | Valeur |
| --- | --- |
| `WINDOWS_CERTIFICATE` | le fichier `.pfx` encodé en base64 |
| `WINDOWS_CERTIFICATE_PASSWORD` | mot de passe du `.pfx` |

Pour encoder le fichier en PowerShell :

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("goliath.pfx")) | Set-Clipboard
```

Le workflow importe le certificat et signe `Goliath.exe`, l'installateur MSI et l'installateur
NSIS, avec un horodatage (SHA-256, serveur DigiCert).

En local, on peut indiquer l'empreinte d'un certificat déjà installé dans le magasin Windows, dans
`src-tauri/tauri.conf.json` :

```json
"bundle": {
  "windows": {
    "certificateThumbprint": "EMPREINTE_DU_CERTIFICAT",
    "digestAlgorithm": "sha256",
    "timestampUrl": "http://timestamp.digicert.com"
  }
}
```

Les certificats EV, et depuis 2023 la plupart des certificats OV, sont conservés sur un module
matériel (clé USB ou HSM dans le cloud) et ne sont pas exportables en `.pfx`. Dans ce cas, ou avec
**Azure Trusted Signing**, on utilise `bundle.windows.signCommand` de Tauri pour appeler l'outil
de signature du fournisseur (voir la documentation Tauri « Windows Code Signing »).

### macOS (Developer ID et notarisation)

Il faut un compte Apple Developer et un certificat **Developer ID Application**, exporté depuis
le Trousseau d'accès au format `.p12`.

| Secret | Valeur |
| --- | --- |
| `APPLE_CERTIFICATE` | le fichier `.p12` encodé en base64 (`base64 -i goliath.p12`) |
| `APPLE_CERTIFICATE_PASSWORD` | mot de passe du `.p12` |
| `APPLE_SIGNING_IDENTITY` | par exemple `Developer ID Application: Nom (TEAMID)` |
| `APPLE_ID` | adresse du compte Apple Developer |
| `APPLE_PASSWORD` | mot de passe d'application (appleid.apple.com > Mots de passe pour app) |
| `APPLE_TEAM_ID` | identifiant d'équipe à 10 caractères |

Avec ces secrets, la CI signe l'application, l'envoie au service de notarisation d'Apple, puis
agrafe le ticket au `.dmg`. Gatekeeper l'ouvre alors sans avertissement.

En local, il suffit de définir les mêmes variables d'environnement avant
`npm run tauri build`.

## Goliath comme application PDF par défaut

L'installateur propose Goliath pour les fichiers `.pdf` sans remplacer le lecteur PDF déjà en
place : c'est à l'utilisateur de le choisir comme application par défaut.

- **Windows** : Goliath apparaît dans « Ouvrir avec » et dans Paramètres > Applications >
  Applications par défaut. Le bouton « Définir Goliath comme lecteur PDF par défaut… » des
  Préférences (ou l'entrée du même nom dans le menu Aide) ouvre directement la page de Goliath ;
  y choisir Goliath pour `.pdf`.

  L'enregistrement suit les recommandations de Windows : type de document `Goliath.pdf`, entrée
  dans `OpenWithProgids` et déclaration dans `RegisteredApplications`. La valeur par défaut de
  `.pdf` n'est jamais modifiée. L'installateur MSI l'écrit pour tous les utilisateurs
  (`src-tauri/windows/file-association.wxs`), l'installateur NSIS pour l'utilisateur courant
  (`src-tauri/windows/installer-hooks.nsh`), et la désinstallation retire ces clés.
- **macOS** : l'association est déclarée dans `src-tauri/tauri.macos.conf.json` avec le rang
  « Alternate », qui ne remplace pas l'application par défaut. Pour choisir Goliath : dans le
  Finder, Lire les informations d'un PDF > Ouvrir avec : Goliath > « Tout modifier… ».

## Données de l'application

| Système | Dossier |
| --- | --- |
| Windows | `%APPDATA%\com.goliath.pdf\` |
| macOS | `~/Library/Application Support/com.goliath.pdf/` |

Contenu du dossier :

- `settings.json` : préférences (thème, langue, zoom par défaut, dossier d'enregistrement,
  aplatissement, auteur des annotations, lecture facile, mises à jour), barèmes et commentaires de
  correction gardés, dernière liste d'élèves saisie, QCM et leurs corrigés ;
- `cards.json` : cartes de révision et leur progression ;
- `signatures.json` : signatures enregistrées ;
- `recent.json` : fichiers récents ;
- `autosave/` : sauvegardes automatiques des documents ouverts, supprimées après
  enregistrement ou fermeture ; c'est là que Goliath récupère le travail après un plantage ;
- `backups/` : copies de l'original faites avant la première modification enregistrée,
  conservées 30 jours ;
- la taille et la position des fenêtres.

## Organisation du code

```
├── app-icon.svg                 source de l'icône
├── scripts/                     icônes, ressources PDF.js et OCR, collecte des installateurs
├── src/                         interface (React + TypeScript)
│   ├── app/                     structure : onglets, barre d'outils, panneaux, dialogues
│   ├── components/              composants d'interface communs (boutons, dialogues, menus)
│   ├── features/
│   │   ├── viewer/              rendu PDF.js, défilement virtualisé, zoom, recherche, liens, lecture, présentation
│   │   ├── annotations/         outils d'annotation, formes, tampons, mesures, images, signatures, surimpression
│   │   ├── grading/             correction de copies : barème, total, commentaires réutilisables, mode classe
│   │   ├── qcm/                 QCM : feuille de réponses, lecture des cases, correction
│   │   ├── fill/                compléter un exercice : recherche des pointillés et des cases
│   │   ├── cards/               cartes de révision, répétition espacée
│   │   ├── geometry/            instruments de géométrie : règle, équerre, rapporteur, compas
│   │   ├── revision/            fiche de révision, « Se tester »
│   │   ├── math/                éditeur d'équations, conversion en tracés
│   │   ├── easyread/            lecture facile, règle de lecture
│   │   ├── photos/              photos vers PDF : recherche de la feuille, redressement (Web Worker)
│   │   ├── comments/            panneau Commentaires : liste, filtres, réponses, statuts
│   │   ├── pages/               miniatures, pièces jointes, calques, opérations sur les pages, fusion, découpage
│   │   ├── decor/               numéros de page, en-tête, pied de page, filigrane
│   │   ├── compress/            réduction de la taille : images, aperçu
│   │   ├── forms/               formulaires AcroForm : remplissage, création et modification des champs
│   │   ├── ocr/                 reconnaissance de texte (Tesseract, dans un Web Worker)
│   │   ├── redact/              caviardage : zones, recherche, bilan
│   │   ├── compare/             comparaison de deux documents
│   │   ├── security/            mots de passe, chiffrement et autorisations
│   │   ├── export/              fusion du calque d'édition avec pdf-lib (Web Worker), impression
│   │   └── system/              fichiers, menus, raccourcis, sauvegarde automatique, mises à jour
│   ├── i18n/                    textes français et anglais
│   ├── state/                   état global (Zustand) : documents, historique annuler/rétablir, préférences
│   └── lib/                     utilitaires
└── src-tauri/                   partie native (Rust, Tauri 2)
    ├── src/
    │   ├── commands/            commandes appelées par l'interface (fichiers, autosave, récents, app)
    │   ├── menu.rs              menu natif localisé
    │   ├── windows.rs           fenêtres, onglets détachés, fichiers passés au lancement
    │   └── scope.rs             périmètre des fichiers autorisés
    ├── crates/goliath-core/     logique de fichiers testable sans Tauri (et ses tests)
    ├── capabilities/            permissions accordées à l'interface
    ├── windows/                 association des PDF pour les installateurs MSI et NSIS
    ├── tauri.conf.json          configuration de l'application et des installateurs
    └── tauri.macos.conf.json    ajouts propres à macOS (association des PDF)
```

Le document ouvert n'est jamais modifié en mémoire. Chaque onglet conserve un **modèle** :
liste des pages, avec leur source, leur rotation et leur texte reconnu, plus les annotations et les
valeurs de formulaire. Les actions produisent un nouveau modèle, ce qui donne l'historique
annuler/rétablir. À l'enregistrement, un Web Worker reconstruit le PDF avec pdf-lib à partir des
documents sources et de ce modèle. Le résultat est écrit par Rust de façon atomique : fichier
temporaire, puis remplacement.

## Limites connues

- **Modifier le texte existant** réorganise le paragraphe dans sa largeur, mais pas le reste de la
  page : un texte plus long agrandit la boîte vers le bas, qui recouvre alors ce qui suit (le
  texte caché ainsi est retiré à l'enregistrement, comme dans l'aperçu). Le paragraphe est deviné
  d'après la position des lignes : une mise en page inhabituelle peut le couper trop tôt (Alt +
  clic, ou une zone tracée, permet alors de choisir soi-même). La police d'origine peut couper les
  lignes un peu autrement que l'aperçu. Le texte d'une image (page numérisée) ne peut pas être retiré : il est masqué par un
  cache. Les polices verticales, les polices asiatiques à encodage prédéfini et le texte servant
  de masque de découpe ne sont pas modifiés de cette façon (même repli). Le nouveau texte est
  ajouté à la fin du contenu de la page, ce qui peut changer l'ordre de lecture pour les
  lecteurs d'écran. La copie de secours faite au premier enregistrement contient toujours
  l'original.
- **Reconnaissance de texte** : elle vise les textes imprimés, pas l'écriture manuscrite, et une
  erreur de lecture reste possible, surtout sur une numérisation floue. Seuls le français,
  l'anglais, l'espagnol et l'allemand sont fournis. « Modifier le texte existant » sur une page numérisée masque l'ancien
  texte de l'image, sans l'effacer ; pour le supprimer, il faut le caviarder.
- **Lecture facile** : l'ordre et le découpage du texte sont déduits de la page. Une mise en page
  complexe (encadrés, colonnes imbriquées, grands tableaux) peut être mal ordonnée. Les images, les
  équations et les réponses saisies dans un formulaire n'y figurent pas. Le suivi mot à mot dépend
  de la voix installée.
- **Corriger une classe** : il faut un PDF par élève ; « Séparer un paquet de copies » les crée à partir
  d'un seul fichier. Les copies protégées par mot de passe s'ouvrent une par une.
- **Paquet de copies** : Goliath ne lit pas les noms écrits à la main. Il les propose dans l'ordre de la
  liste, ou on les choisit en regardant le haut de chaque copie.
- **QCM** : seules les feuilles créées par Goliath sont lues, entières, avec leurs quatre carrés noirs
  visibles. Une coche très pâle ou une case corrigée au blanc peut être mal lue : ces cas sont
  signalés, mais un coup d'œil reste utile avant de rendre les notes.
- **Compléter un exercice** : un trait très penché, ou un pointillé collé au texte du dessus, peut ne pas
  être trouvé ; un clic ailleurs sur la page pose alors un texte libre.
- **Impression en livret et en affiche** : sur macOS, il faut parfois choisir soi-même l'orientation
  paysage dans la fenêtre d'impression.
- **Fiche de révision** : sur une page numérisée, il faut d'abord reconnaître le texte ; sinon, le
  passage surligné est repris sous forme d'image.
- **Numéros, en-tête et filigrane** : Goliath ne retire que les siens, pas ceux qu'un autre logiciel a
  écrits dans les pages.
- **Réduction de la taille** : elle n'agit que sur les images ; un document fait seulement de texte
  ne s'allège presque pas.
- **Photos vers PDF** : une feuille dont un bord sort de la photo, ou posée sur un fond de la même
  couleur, n'est pas trouvée ; ses coins se placent alors à la main. Les photos HEIC des iPhone ne
  peuvent pas être lues sous Windows : il faut les convertir en JPEG.
- **Équations** : leur texte est une transcription simplifiée (« (a+b)/2 », « x² »), pas la mise en
  page exacte : c'est ce que la recherche trouve, ce qui se copie et ce que la lecture à voix
  haute prononce.
- **Caviardage** : la recherche automatique peut manquer des informations, il faut relire le
  document. Une page dont un élément ne peut pas être nettoyé avec certitude est convertie en
  image.
- **Mots de passe** : les autorisations (impression, copie…) sont respectées par la plupart des
  lecteurs, mais rien ne les y oblige ; seul le mot de passe d'ouverture rend le contenu
  illisible. Les protections par certificat ne sont pas prises en charge. Les fichiers protégés par Goliath demandent un lecteur qui connaît
  l'AES 256 bits de PDF 2.0 ; le composant PDF intégré à Windows (utilisé par quelques
  applications d'aperçu) ne sait pas les ouvrir.
- **Comparaison** : sur les pages sans texte, seule l'image est comparée, à moins d'avoir d'abord
  reconnu leur texte.
- **Formulaires** : les champs d'un PDF inséré dans un autre document s'affichent, mais les valeurs
  qu'on y saisit ne sont pas enregistrées. Les calculs et scripts des formulaires ne sont pas
  exécutés.
- **Les formulaires XFA** (formulaires dynamiques d'Adobe LiveCycle) ne sont pas pris en
  charge ; seuls les formulaires AcroForm le sont.
- Les annotations d'autres logiciels sont affichées et conservées, mais seules celles créées
  par Goliath sont modifiables.
- Les miniatures montrent toujours tous les calques, même ceux masqués dans la page.
- **Fonctions volontairement absentes.** Goliath fonctionne hors ligne : il n'offre ni partage en
  ligne, ni demande de signature électronique à distance, ni stockage dans le cloud, ni
  conversion en ligne, ni assistant d'intelligence artificielle.

## Composants tiers

Goliath repose notamment sur ces logiciels libres :

| Composant | Rôle | Licence |
| --- | --- | --- |
| [Tauri](https://tauri.app) | application de bureau | MIT ou Apache 2.0 |
| [React](https://react.dev) | interface | MIT |
| [PDF.js](https://mozilla.github.io/pdf.js/) | affichage des PDF | Apache 2.0 |
| [pdf-lib](https://pdf-lib.js.org) | écriture des PDF | MIT |
| [Tesseract](https://github.com/tesseract-ocr/tesseract), par [tesseract.js](https://github.com/naptha/tesseract.js) | reconnaissance de texte | Apache 2.0 |
| [tessdata](https://github.com/naptha/tessdata) | données de langue (français, anglais, espagnol, allemand) | MIT (paquet), Apache 2.0 (données d'origine) |
| [MathLive](https://mathlive.io) | saisie des équations | MIT |
| [MathJax](https://www.mathjax.org) | dessin des équations | Apache 2.0 |
| [Lexend](https://www.lexend.com) et [OpenDyslexic](https://opendyslexic.org) | polices de la lecture facile | SIL OFL 1.1 |
| [Liberation Sans](https://github.com/liberationfonts/liberation-fonts), fournie avec PDF.js | texte des fiches, des cartes et des QCM | SIL OFL 1.1 |
| [noble-ciphers](https://github.com/paulmillr/noble-ciphers) et [noble-hashes](https://github.com/paulmillr/noble-hashes) | chiffrement | MIT |
