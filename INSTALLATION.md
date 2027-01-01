# EJEM Inventaire – guide d'installation

L'appli a deux morceaux :
- **la page du téléphone** (dossier `web/`), publiée sur GitHub Pages dans le dépôt public **EJEMinventaire** ;
- **le relais Google** (dossier `apps-script/`), sur le compte **contact@ejem.tn** comme l'appli carburant. Lui seul parle à Odoo, avec la clé API de Riadh. La clé n'est jamais dans le code ni sur GitHub.

Par défaut tout démarre en **MODE ESSAI** : rien n'est envoyé dans Odoo et les PDF sont marqués ESSAI.

## 1. Clé API Odoo du compte magasinier (Riadh, depot.ejem@gmail.com)
1. Se connecter à Odoo **avec le compte de Riadh**. Une clé API se crée seulement depuis le compte lui-même.
2. Ouvrir son profil (avatar en haut à droite), aller dans l'onglet **Sécurité du compte**, puis cliquer **Nouvelle clé API**. La nommer « Inventaire » et copier la clé.
3. Ne jamais coller cette clé dans une conversation. Elle se colle seulement à l'étape 2.4.

## 2. Relais Google (compte contact@ejem.tn)
1. Aller sur script.google.com avec contact@ejem.tn, puis cliquer **Nouveau projet**. Le nommer « EJEM Inventaire – relais ».
2. Créer les fichiers avec le même nom et coller le contenu de chacun : `Code.gs`, `Metier.gs`, `Odoo.gs`, `Pdf.gs`, `Admin.gs` (avec **+ › Script**) et `Admin` (avec **+ › HTML**, Google ajoute `.html`).
3. Dans **Paramètres du projet**, cocher « Afficher le fichier manifeste appsscript.json ». Remplacer ensuite son contenu par celui de `appsscript.json`.
4. Toujours dans **Paramètres du projet**, sous **Propriétés du script**, ajouter :
   - `ODOO_URL` = `https://ejem-tunisie.odoo.com`
   - `ODOO_DB` = `mm82299-ejem-tn-main-29035497`
   - `ODOO_LOGIN` = `depot.ejem@gmail.com`
   - `ODOO_KEY` = la clé de l'étape 1, à coller soi-même
5. Ouvrir l'éditeur, choisir la fonction **installer**, puis cliquer **Exécuter** et autoriser.
   - Le script crée la feuille « EJEM Inventaire – données », le dossier Drive des PDF et le lien admin secret.
   - Il importe aussi les salariés du département « Logistique & Magasinage ». Leur PIN est leur n° de CIN, lu dans la fiche employé Odoo.
   - Si le compte de Riadh n'a pas accès aux fiches employés, les noms sont importés sans PIN. Il faut alors saisir chaque PIN dans la page admin.
6. Cliquer **Déployer › Nouveau déploiement › Application Web**, avec « Exécuter en tant que : moi » et « Qui a accès : Tout le monde ». Copier l'URL qui finit par `/exec`.
7. Choisir la fonction **lienAdmin**, cliquer **Exécuter**, puis copier le lien affiché dans le journal. C'est la page admin sur GitHub (`…/EJEMinventaire/admin.html#k=…`). La clé est après le `#` et n'est jamais envoyée à GitHub. Ce lien est à garder secret.

Pour modifier le relais plus tard : coller le nouveau code, faire Ctrl+S, puis **Déployer › Gérer les déploiements › crayon › Nouvelle version**. L'URL reste la même.

## 3. Page du téléphone (GitHub)
1. Créer le dépôt **public** `EJEMinventaire` sur le compte GitHub d'EJEM.
2. Y déposer **tout le contenu** du dossier `web/` : `index.html`, `app.js`, `logique.js`, `style.css`, `config.js`, `sw.js`, `manifest.json`, les icônes, `logo-ejem.jpg` et le dossier `libs/`.
3. Dans `config.js`, mettre l'URL `/exec` de l'étape 2.6 : `window.RELAY_URL = 'https://script.google.com/macros/s/…/exec';`
4. Aller dans **Settings › Pages**, choisir la branche `main` et le dossier `/ (root)`. L'adresse sera `https://faresmaazoun-ejem.github.io/EJEMinventaire/`.
5. Sur chaque téléphone Android, ouvrir le lien dans Chrome, puis **⋮ › Ajouter à l'écran d'accueil**. Autoriser la caméra.

## 4. Bouton « Inventaire » dans Odoo (page admin)
Ajouter une rubrique qui ouvre le lien admin de l'étape 2.7, visible seulement du groupe **Inventaire / Administrateur**. C'est la même méthode que la rubrique Primes (action URL, nouvelle fenêtre). Il faut la mettre sous la racine de l'appli Inventaire, et non sous Configuration.

## 5. Avant de passer en MODE RÉEL
1. Faire les étiquettes palettes manquantes (voir `Articles-sans-etiquette-palette-2026-12-11.xlsx`).
2. Faire des inventaires d'essai et vérifier les PDF reçus par mail.
3. **Test des droits en production**, avec l'accord de Fares au moment du test : un inventaire réel sur un petit emplacement. On vérifie que la colonne « Compté » est remplie dans *Inventaire › Opérations › Ajustements › Inventaire physique*, et que le compte de Riadh ne peut PAS cliquer « Appliquer ».
4. Dans la page admin, ouvrir **Réglages**, choisir **RÉEL** et enregistrer.

## 6. HACCP, prestataires, scores d'équipe et journal de bord (v4)

1. Coller `relais/projet-google/Code.gs` dans l'éditeur Apps Script (il contient `Haccp.gs` et `Equipe.gs`), puis **Déployer › Gérer les déploiements › Nouvelle version** (même lien /exec).
2. Exécuter une fois **`activerHaccp`** dans l'éditeur (Autoriser) : tous les jours vers 7 h, rappel de la campagne photo 7 jours avant sa limite (le 18, limite le 25), alerte si un passage prestataire est en retard, et le 1er du mois le **journal de bord du dépôt** (FOR-LOG-03, PDF) envoyé aux deux adresses du dépôt.
3. Admin › Magasiniers › Ajouter (ou Modifier) : profil **Contrôle qualité** pour la personne qui passe le samedi (choses à faire, malus, photos modèles). Rien à valider.
4. Les ajouts (HACCP, prestataires) démarrent en mode ESSAI (admin › HACCP dépôt › Réglages). Pointage BL, réception et inventaire restent dans leur mode actuel. Aucune écriture Odoo ici : photos dans Drive (dossier « HACCP »), données dans la feuille (onglets Haccp…).
5. Admin › **Scores et primes** : scores d'équipe du mois, primes (stock et HACCP, admin seulement) et poids réglables.

## 7. Notifications et page Notifications (v5.0)

1. Même compte OneSignal que Carburant (contact@ejem.tn, appli « EJEM Applis », Site URL `https://faresmaazoun-ejem.github.io`).
2. Relais › **Paramètres du projet › Propriétés du script** : ajouter `ONESIGNAL_APP_ID` (le même que Carburant) et `ONESIGNAL_KEY` (clé API OneSignal, à coller soi-même, jamais dans une conversation).
3. Coller `relais/projet-google/Code.gs` (il contient `Push.gs`), puis **Nouvelle version** du déploiement (même lien /exec).
4. Chaque personne ouvre l'appli, touche la cloche 🔔 en haut de l'accueil et appuie sur **Activer** dans le bandeau de la page Notifications. Même sans activer, tout est dans la cloche 🔔 en haut de l'accueil (3 mois, pastille rouge de non lus).
5. Admin › **Messages** : message à toute l'équipe, nouvelle version à annoncer, ✓/✗ par personne, « reçu par X sur Y ».
6. À chaque mise en ligne, mettre à jour `VERSION_APPLI` et `VERSION_NOTES` en haut de `Push.gs` (2-3 lignes, 300 caractères au plus). Rien ne part tout seul.
7. Rappels automatiques (par `haccpQuotidien`, 7 h) : HACCP au profil Contrôle qualité (campagne photo 7 jours avant sa limite (le 18, limite le 25), passage prestataire 7 jours avant l'échéance et le jour du retard) ; zones d'inventaire pas encore comptées le 18 et le 24 à tous (date limite le 27). Le score de rapidité garde le 20.

## 8. Bouton rouge « Alerte qualité » (v5.2)

1. **Dans Odoo d'abord** (avec l'accord de Fares, base de test puis production) : étape d'alerte qualité **« Signalée par le dépôt »** (Qualité › Configuration › Étapes d'alerte qualité) et les 9 étiquettes de défaut (Qualité › Configuration › Étiquettes de qualité) aux noms exacts de `AQ_DEFAUTS` dans `AlerteQualite.gs`. Sans elles, l'alerte est créée quand même, à la première étape et sans étiquette.
2. Le compte Odoo du relais (`ODOO_LOGIN`) doit avoir le droit **Qualité : utilisateur** (création d'alerte).
3. Coller `relais/projet-google/Code.gs` (il contient `AlerteQualite.gs`), puis **Nouvelle version** du déploiement (même lien /exec).
4. Admin › **Magasiniers** : créer le profil de Fares et de Jamel et cocher **« Reçoit les alertes qualité »** ; chacun active les notifications dans l'appli (cloche 🔔).
5. Admin › **Réglages** › « Destinataires des alertes qualité » : direction et acheteuses (Mariem, Houda).
6. Admin › **Alertes qualité** : la liste, avec le n° Odoo (QA…) de chaque alerte. En mode ESSAI rien n'est créé dans Odoo.

### Version 6.4 : alerte conforme ISO 9001 (§ 8.7, § 10.2)

1. **Dans Odoo d'abord** (avec l'accord de Fares) : champ `x_studio_gravite` « Gravité » sur l'alerte qualité (sélection `Majeure`, `Mineure`), affiché dans « Suivi de la non-conformité » et sur la fiche FOR-MAN-01. Sans ce champ, l'alerte est créée quand même : la gravité reste dans la description et le mail.
2. Coller `relais/projet-google/Code.gs`, puis **Nouvelle version** du déploiement, AVANT de publier la page. Une page d'avant la 6.4 encore ouverte continue d'envoyer ses alertes.
3. Les précisions et les emplacements sont dans `AQ_PRECISIONS` et `AQ_EMPLACEMENTS`, à changer dans `AlerteQualite.gs` ET `app.js` (un test vérifie qu'ils sont identiques).

### Depuis le 01/01/2027 : plus de gravité

Toutes les alertes ont 15 jours (`AQ_DELAI`). Le relais n'écrit plus `x_studio_gravite` ; le champ est masqué dans Odoo et la colonne `gravite` du classeur reste vide pour les nouvelles alertes. Coller `relais/projet-google/Code.gs`, puis **Nouvelle version** ; rien à publier côté téléphone.

## 9. Magasin Lac et connexion par visage (v6.0)

1. Coller `relais/projet-google/Code.gs` (il contient `Lac.gs`), puis **Nouvelle version** du déploiement (même lien /exec).
2. Admin › **Magasin Lac** › Zones et accès › **Importer l'équipe depuis Odoo**. Une personne « Aucun » code : remplir le numéro d'identification sur sa fiche employé puis réimporter, ou saisir le code avec Modifier. Une même personne peut avoir un accès au dépôt et un accès au Lac : deux fiches dans l'admin, un seul visage, et le code tapé choisit l'interface. Sans code, le visage ne s'affiche pas.
3. Même page, **Activer un téléphone** : envoyer le lien à l'équipe (le même pour le dépôt et le Lac). Sur iPhone : installer l'appli, puis « J'ai reçu un lien pour ce téléphone » et coller le lien. Les téléphones du dépôt s'activent tout seuls à la prochaine ouverture.
4. Arrivées et départs : admin › **Magasiniers** › **Comparer avec Odoo**. Fiche employé archivée dans Odoo : l'accès est coupé tout seul (au plus tard le lendemain matin, par `haccpQuotidien`). Nouvel employé : choisir l'équipe et cliquer Ajouter ; son code est le numéro d'identification de sa fiche. Numéro corrigé dans Odoo : repris tout seul, sauf code personnalisé. La clé Odoo doit pouvoir lire les fiches employé.
5. Le Lac démarre en **ESSAI**. Compter une zone, vérifier le PDF, puis passer le Lac en RÉEL (le mode du dépôt ne change pas). Avant le réel : traiter dans Odoo les comptages du Lac pas encore appliqués.
6. **Produits à compter** (v7.2) : une liste par mois, créée le 1er et à finir le 28. Ordre : articles en retard, en écart le mois d'avant, ceux qui sortent souvent (12 lignes de BL ou plus en 3 mois), puis une part des autres, pour que tout le showroom soit compté une fois par trimestre (28 mars, juin, septembre, décembre). En janvier : articles en écart dans Odoo ou pas comptés depuis le 30 décembre. Quantité 5 fois plus grande ou plus petite que le stock : l'appli demande « sacs ou pièces ? » sans montrer le stock. Mails à emballages@ejem.tn : rappels le 21 et le 26 si la liste n'est pas finie, bilan le lendemain du 28 avec le rapport FOR-LOG-10 (aussi gardé dans Drive). La liste suit le mode ESSAI ou RÉEL du Lac. Le comptage par zone (A, B1, B2, C1, C2 et INSSPA) n'apparaît qu'en décembre, pour l'inventaire total des 30 et 31. APP1 n'est jamais dans l'appli. Chaque article affiche « Code-barres disponible » ou « Code-barres à faire » (code de l'article ou d'un emballage dans Odoo). Admin › Magasin Lac › Zones et accès : « Scan obligatoire avant de compter » (éteint au départ, à cocher quand tous les articles ont un code) et « Mail « comptage terminé » envoyé à » (boîte de la direction, jamais écrite dans le code) : un mail avec le rapport dès que la liste est finie, sinon avec le bilan.

## 10. SS3 compté en cartons et en unités (v6.1)

1. Coller le nouveau `relais/projet-google/Code.gs` et déployer une nouvelle version du relais AVANT de publier la page. À faire quand aucun inventaire n'est ouvert : une ancienne page ouverte devra être fermée puis rouverte pour compter le SS3.
2. Le SS3 démarre en ESSAI, même si le dépôt est en réel : rien ne part dans Odoo. Le passage en réel se fait dans la page admin, onglet « SS3 ». SS1, SS2 et SS2 BIS gardent leur mode.
3. La quantité par carton vient du conditionnement Odoo qui porte le code-barres, jamais du PCB. Sans conditionnement carton, le comptage se fait en unités.
4. Page admin → « SS3 » → « À regarder » : articles dont le PCB diffère du carton. Corriger la fiche dans Odoo ; la ligne disparaît ensuite.
5. Le stock Odoo n'est jamais envoyé au téléphone pour le SS3. Il reste dans la page admin, le PDF et l'e-mail.

## Sécurité
- Les prénoms et les photos ne sont donnés qu'à un téléphone activé. Le lien peut être changé dans l'admin.
- Le relais n'écrit dans Odoo que la quantité comptée des lignes de stock, les pièces jointes des fiches et la création d'une alerte qualité (photos dans ses champs Photo 1/2/3), avec une liste blanche vérifiée dans `Odoo.gs`. Toute autre écriture (modification, suppression, ticket…) est refusée.
- Le stock ne change qu'au clic **Appliquer** d'un administrateur dans Odoo.
- Les PIN sont stockés hachés, jamais en clair. Après 5 essais faux, l'accès est bloqué 15 min. Un téléphone resté 8 h sans activité redemande le code (`INACTIF_MS` dans `app.js`). Une zone sans activité depuis 15 min peut toujours être reprise par un collègue.
- Changer un PIN dans la page admin déconnecte les téléphones de la personne.

## Tests (développeur)
`node --test tests/*.test.js` lance tous les tests, avec Google et Odoo simulés.
`node tests/ecran.js <dossier>` lance le parcours complet dans Chromium et prend des captures.
