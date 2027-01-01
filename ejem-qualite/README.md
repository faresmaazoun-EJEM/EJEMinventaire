# EJEM Qualité

Appli de pilotage ISO 9001 / HACCP de la direction d'EJEM : menu par processus (indicateurs, documents, enregistrements), cloche de notifications, approbation des documents, bilan mensuel par e-mail.

- `apps-script/` : projet Google Apps Script (compte contact@ejem.tn). Appli web « Exécuter en tant que : moi », accès « Moi uniquement » : la connexion Google sert de porte.
- Aucune clé Odoo ici. Les indicateurs sont demandés au relais EJEM Stock (action `kpi_qualite`), avec la clé `QUALITE_KEY`.
- `tests/` : `node --test tests/logique.test.js tests/bilan.test.js` `node tests/ecran.js` (écrans de gestion) et `node tests/auditeur.js` (parcours de l'auditeur, trois tailles d'écran).

## Mise en place (une fois)

1. Créer un projet Apps Script « EJEM Qualité » avec le compte contact@ejem.tn ; y coller `Code.gs`, `Logique.gs`, `Index.html`, `Auditeur.html`, `PdfLib.html` (bibliothèque pdf-lib 1.17.1, licence MIT, qui écrit la mention d'approbation dans le PDF), `appsscript.json`.
2. Exécuter `installer()` : crée le classeur « EJEM Qualité – registre », le dossier Drive « EJEM Qualité – documents » (non partagé) avec son sous-dossier « À déposer », et les déclencheurs (bilan le 1er du mois à 8 h, ramassage des dépôts chaque heure, rappels des échéances chaque jour à 8 h).
   Le travail de 8 h fait aussi la copie du registre et des réglages (dossier « EJEM Qualité – copies », 14 jours, et celle du 1er du mois 12 mois). Un travail automatique qui échoue envoie un e-mail. `HISTORIQUE_JOURNAL` (facultatif) : classeur du journal de l'historique, copié et relu en même temps.
3. Propriétés du script : `STOCK_URL` (adresse /exec du relais EJEM Stock), `QUALITE_KEY` (la même valeur dans les deux projets, jamais dans le code), `APP_URL` (adresse de l'appli, pour les e-mails), `EMAILS` (facultatif, défaut contact@ejem.tn).
4. Déployer › Nouveau déploiement › Application Web.

## À faire

Premier écran de Gérer : tout ce qui reste à faire, une seule fois, par échéance, avec un filtre par personne. `taches_()` (Logique.gs) réunit documents en attente, échéances, plan d'actions, formations, indicateurs sous la cible, et alertes et réclamations encore ouvertes dans Odoo (lues par le relais EJEM Stock, `ouvertes_()`).

L'onglet `Taches` du classeur, créé par `installer()`, donne le détail. Colonnes : k, titre, qui, date, source, pourquoi, etapes (séparées par ` | `), preuve, ou, des (pas avant le), attend (cachée tant que ces k ne sont pas faits), couvre (indicateurs déjà traités par cette tâche).

- k d'une échéance ou d'une action existante : la ligne complète son texte, case vide = texte d'origine.
- k `tq-…` : tâche libre écrite dans le classeur. k `ta-…` : tâche ajoutée depuis l'écran, la seule qui s'y retire.
- Une tâche libre ne va jamais dans l'onglet Actions : elle changerait l'indicateur « Plan d'actions tenu ».
- Les lignes avec un point (documents, Odoo, indicateurs) disparaissent seules une fois le travail fait.

## Vue de l'auditeur

L'appli s'ouvre sur `Auditeur.html` : un plan (activité, puis la règle, le résultat, la preuve). Chaque chiffre s'ouvre sur son calcul, puis sur les fiches qui le composent, puis sur le document. « Gérer » ouvre les écrans d'approbation et de saisie d'`Index.html`.

- Les listes viennent de l'action `preuves_qualite` du relais (`preuves_` dans `relais/Qualite.gs`), lue après le premier affichage et gardée 30 minutes. Une lecture en erreur donne « pas lisible », jamais une liste vide.
- « Mon dossier » assemble un PDF dans le navigateur (documents, calculs, preuves, pièces jointes). Rien n'est enregistré.
- Les textes des calculs (`KPI`, `QUES`) suivent EN-QUA-05 : à corriger ensemble. Le relais doit être mis en ligne avant EJEM Qualité.

## Le circuit de chaque activité

En haut de chaque activité : les étapes, qui agit, avec quelle appli, puis la règle, le résultat et la preuve en liens. Données : `CIRCUITS` dans `Auditeur.html`, une ligne par étape, tirées des fiches PCS.

- Noms, liens et versions viennent des données de l'appli. Si la version approuvée d'une fiche n'est pas dans `v`, l'écran affiche « Circuit à revoir » : relire la fiche, corriger les étapes, puis ajouter la version à `v`.
- Le circuit Achats (version 6 de la fiche) suit PRO-ACH-02 : à mettre en ligne après l’approbation de PCS-ACH-01 v06, PRO-ACH-02, FOR-ACH-01 et FOR-ACH-07.
- Applis montrées : seulement celles que citent les documents ISO (décision du 27/12/2026).
- `tests/auditeur.js` refuse une règle, un résultat ou une preuve rattachés à aucune étape.

## Déposer un document

Un PDF nommé `CODE_vNN_Titre.pdf` (ex. `PRO-ACH-01_v01_Selection des fournisseurs.pdf`), soit dans le dossier Drive « À déposer », soit par le bouton de la rubrique Approbations. Un nouveau dépôt du même code remplace la version en attente. À l'approbation, l'ancienne version approuvée est retirée.

## KPI par mois

Onglet de chaque processus : 12 mois, la cible en tête, un bouton par année. Les valeurs viennent de l'onglet `Historique` du classeur, rempli par `bilanMensuel()` le 1er de chaque mois ; le mois en cours montre la valeur du jour.

## Indicateurs Logistique

Six indicateurs d'EN-QUA-05, calculés par `kpiLogistique_` du relais EJEM Stock (`relais/Qualite.gs`). Contrôles et hygiène = photos HACCP du mois ; les quatre autres comptent depuis le 1er janvier. `max: true` = valeur à ne pas dépasser, `u: ''` = nombre sans %. Le relais doit être mis en ligne avant EJEM Qualité.

## Indicateurs Ressources humaines

`FORMATIONS` (`Logique.gs`) = le plan de formation, affiché dans l'onglet Formations. Une ligne avec `k` reprend l'échéance du même `k` (date limite, rappels, bouton « Faite ») ; « Efficace ? » est gardé dans la propriété `FORMATIONS_EFFICACES`. Une formation pas encore faite ne compte qu'une fois sa date passée. Taux d'encadrement = employés actifs qui pilotent un processus (prénoms donnés par `kpiRh_` du relais, comparés aux pilotes de `PROCESSUS`). Le relais doit être mis en ligne avant EJEM Qualité.

## Indicateurs Direction

Cinq indicateurs calculés ici, sans changement du relais. Objectifs = indicateurs à la cible ÷ indicateurs mesurés. Revue et audits = échéances du menu Direction (`g` dans `ECHEANCES`). Personnel formé = « Présents » de l'onglet Formations ÷ `n` de la formation (propriété `FORMATIONS_PRESENTS`). Plan d'actions = onglet `Actions` du classeur, colonnes `k, action, responsable, date` (date en texte « aaaa-MM-jj ») : son contenu reste hors du dépôt, qui est public. Une action avec le `k` d'une échéance HACCP partage son bouton « Fait » et n'est rappelée qu'une fois.
