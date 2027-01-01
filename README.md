# EJEM Inventaire

Appli mobile d'inventaire des palettes (SS1, SS2, SS2 BIS) par scan des étiquettes palettes.

- Page téléphone : racine du dépôt (GitHub Pages).
- Relais Google Apps Script (compte contact@ejem.tn) : dossier `relais/`.
- Installation : `INSTALLATION.md`. Tests : `node --test tests/*.test.js`.

## Connexion par visage et inventaire du magasin Lac (v6.0, FOR-LOG-10, PCS-LOG-01)

Connexion (dépôt et Lac) : toucher son visage (photo de la fiche employé Odoo), puis taper seulement son numéro. Un seul lien et un seul écran avec tous les visages ; le code tapé ouvre le dépôt ou le Lac. Blocage de 15 minutes après 5 erreurs, par personne. Les visages ne s'affichent que sur un téléphone activé : lien de l'admin, ouvert ou collé une seule fois dans l'appli. Il n'y a plus de connexion par e-mail.

Magasin Lac : l'équipe du Lac ne voit que l'inventaire du Lac (liste du mois ; en décembre, 5 zones + INSSPA à part) et le vérificateur de code-barres ; le dépôt ne voit pas le Lac. Comptage à l'aveugle en unités Odoo : chaque scan ajoute le contenu du code, boutons −/+, chiffre tapé, recherche sans réseau, notes, code inconnu signalé. Les articles en écart sont recomptés une fois sans montrer l'écart. Un article dans deux zones : les quantités s'additionnent, en tenant compte des ventes entre deux dates. Quand toutes les zones sont comptées : articles introuvables, « Je l'ai trouvé » ou « Confirmer 0 » un par un. PDF de chaque zone à emballages@ejem.tn. Mode essai / réel séparé du dépôt.

Équipe : `relais/Personnel.gs` compare l'appli avec les fiches employé d'Odoo (lecture seule). Départ = accès coupé chaque matin ; arrivée = proposée dans l'admin, ajoutée en un clic ; code = numéro d'identification d'Odoo, ou code personnalisé. Tests : `tests/personnel.test.js`.

Code : `relais/Lac.gs`, `lac.js`, connexion dans `app.js`, onglet « Magasin Lac » de `admin.html`. Tests : `tests/lac.test.js`, parcours `tests/lac-ecran.js`. Après chaque changement du relais : `node relais/assembler.js`.

## HACCP dépôt, prestataires, scores d'équipe (v4, FOR-LOG-03 / 13 / 14, PRO-LOG-02)

Accueil du téléphone : les métiers en haut, puis le compteur ludique de la visite du samedi et la liste « À faire », puis les 4 **scores d'équipe** (Pointage BL, Réception, Inventaire = 45 avancement + 45 exactitude + 10 rapidité ; HACCP = barème du registre photo), avec des conseils pour les améliorer. Les magasiniers ne voient jamais la prime.

HACCP : campagne photo mensuelle (24 points, 23 pour l'ISO), anomalies signalées et corrigées par toute l'équipe (photo avant / après), économies (mail immédiat). Aucune validation : tout compte dès l'enregistrement. Le samedi, le profil contrôle qualité ajoute des anomalies et des « choses à faire » et peut donner un malus. Chaque photo s'affiche avant l'envoi (garder, reprendre, galerie, supprimer).

Fiche de nettoyage (FOR-LOG-16, v6.5) : dès que les 23 endroits du périmètre ISO sont en photo (sans le showroom), l'écran HACCP › Fiche de nettoyage donne un PDF d'une page. Premier mois : janvier 2027 (`FICHE_DEBUT`). Celle du mois en cours est refaite à chaque ouverture ; celle d'un mois clôturé est figée dans Drive (`HaccpRapports.nettoyage_id`). Même PDF dans admin › HACCP dépôt.

Prestataires (nuisibles, extincteurs) : le magasinier photographie la fiche de passage signée, saisit la date, le technicien et sa note (5 questions Oui/Non) ; mail immédiat avec la fiche de passage FOR-LOG-13 en PDF ; passage et contrat (une bande, tacite reconduction) verrouillés, seule l'admin supprime ou remplace (motif tracé, registre FOR-LOG-14).

Journal de bord du dépôt (FOR-LOG-03) le 1er du mois : scores d'équipe, comment améliorer, pointage BL, réceptions, inventaire, HACCP, prestataires, KPI EN-QUA-05. Sans prime. Primes (admin › Scores et primes) : prime stock = inventaire + réception + pointage BL (poids réglables) × 4 jours ; prime HACCP = score × 4 jours ; arrondies au jour supérieur.

### Scores à partir de janvier 2027 (v6.7, `relais/Scores.gs`)

Décembre 2026 et avant gardent l'ancien calcul. Ensuite chaque score part de 0 et se gagne, barèmes réglables (admin › Scores et primes, réglage `bareme_scores`) :

- **Inventaire** : 100 × zones justes / zones du dépôt. Zone juste = comptée dans l'appli (un comptage à la main saisi dans Odoo ne compte pas), sans écart avec Odoo. Un écart met la zone à 0, quelle que soit la cause, jusqu'à un recomptage juste : bouton « À recompter » de l'accueil, même calcul et même mail que le comptage ciblé (`recomptages_`, `ccRecompter_`). Après le 27 : −15 par zone pas comptée ou avec écart. Si le stock d'Odoo est faux, la direction clique « Appliquer » avant le recomptage.
- **Pointage BL**, trois tiers : BL clients pointés (−5 par oubli ; BL internes et BL revenus sous 2 jours exclus ; compte à partir du lendemain), erreurs chez le client (−15 par ticket Assistance d'origine Préparation ou Chargement, ou confirmé dans l'admin), part des quantités scannées.
- **Réception** : −10 par réception fournisseur sans fiche à la fin du lendemain ouvré. Signaler un défaut ne coûte rien.
- **HACCP** : inchangé.
- **Prime stock** (admin seulement) : même calcul, limitée à 2 jours si le score d'inventaire est sous 50.

La cause d'un écart sert au suivi, pas au score. L'appli ne choisit jamais d'article à compter : un comptage ciblé se fait seulement à la demande de la direction. Onglet `EcartsCauses`. Tests : `tests/scores.test.js`, parcours `tests/scores-ecran.js`.

Code : `relais/Haccp.gs`, `relais/Equipe.gs`, écrans dans `app.js`, onglets « Scores et primes » et « HACCP dépôt » de `admin.html`. Tests : `tests/haccp.test.js`, parcours `tests/haccp-ecran.js` et `tests/haccp-admin.js`.

Commande Odoo de la réception (22/12/2026) : la réception trouvée est toujours montrée au magasinier, même s'il n'y en a qu'une ; une panne affiche « Réessayer » au lieu de continuer sans rien dire ; les articles de la commande sont proposés avec la quantité commandée.

Réception fournisseur : fiche **FOR-LOG-02 v08** (20/12/2026) : fournisseur → produits → contrôles → documents → vérification. Bloc transport (camion conforme par défaut), actions sur place à choix multiples (l'acheteur est toujours informé par le mail), NC corrigée sur place = moitié des points, état du carton et PCB au prorata des cartons, cartons du BL saisis par produit, attestation N/A d'office sans article alimentaire (n° attendu lu dans la description de vente Odoo), code-barres sleeve masqué si sleeve N/A. Pas de refus de marchandise : l'acheteuse évalue dans Odoo.

## Pointage BL : un scan puis le total, en cartons et en unités (v6.3, FOR-LOG-11, PRO-LOG-03)

Même compteur qu'au SS3 : deux cases liées, « Total cartons » et « Total unités », qui montrent ce qui est déjà compté, et les boutons ±1, ±5, ±10 cartons. Le nombre tapé devient le total de l'article ; les unités à part (carton entamé) restent quand on change les cartons. Sans taille de carton dans Odoo : une seule case en unités et ±1, ±10, ±25, ±50, ±100. Au BL, tout ce qui dépasse est refusé (scan, nombre, bouton) et la caméra ne compte pas pendant la frappe. « À la main » (réglage admin) ouvre le même compteur ; tout ce qui est ajouté à un article jamais scanné est noté « sans scan ». Au SS3, aucune quantité Odoo n'est montrée.

Un BL se termine seulement à 100 % (le relais le vérifie aussi). « Terminer » sur un BL incomplet montre ce qui manque et l'inscrit dans l'onglet `BlocagesBL` : le bilan du soir liste les BL bloqués (7 jours au plus). BL corrigé dans Odoo : le rescanner, les lignes au-dessus du nouveau BL sont à recompter. Les contrôles « non conforme » d'avant la 6.3 restent lisibles.

Ce qui est ajouté après un scan, tapé ou au bouton (`tape` au téléphone, `tapU` dans la feuille Controles) compte comme scanné dans le score et la prime, et s'affiche à part dans le bilan, le PDF et l'admin. PDF d'un contrôle : fait à la demande dans l'admin. Parcours : `tests/bl-quantite-ecran.js`, `tests/ss3-ecran.js`.

## Bilan du pointage BL (mail de 16 h 55, FOR-LOG-12)

Code : `relais/Bilan.gs` (chiffres et mise en page), envoi dans `relais/Controle.gs` (`bilanSoir`). Alertes, indicateurs et graphiques en haut, détail en bas. Graphiques en tableaux HTML : Gmail n'affiche ni SVG ni script. Tests : `tests/relais.test.js`.

Le taux de BL pointés (k1 : bilan, admin, scores, prime stock) ne compte que les BL validés depuis le tout premier jour de pointage (`kpi_` dans `relais/Kpi.gs`).

## Vitesse du relais

- `odooLot_` (`relais/Odoo.gs`) : plusieurs LECTURES Odoo en même temps, à ouvrir avec `lu_()`. Une lecture qui n'a pas besoin de la réponse d'une autre va dans le même lot. Les écritures restent une par une avec `odoo_`.
- Mail du 27 (`relais/Mensuel.gs`, FOR-LOG-17) : situation du dépôt, anomalies et choses à faire, au dépôt et à emballages@. Part seul par `bilanSecours` (17 h 30) à partir du 27, une fois par mois, à partir de janvier 2027 (réglage « mensuel_debut » pour changer le premier mois, « mensuel_dernier » = dernier mois envoyé) ; rattrapé par `haccpQuotidien` si l'envoi a échoué. Tests : `tests/mensuel.test.js`.
- `garde_` (`relais/Code.gs`) : la connexion du téléphone et l'onglet « Reglages » sont gardés 10 min d'un appel à l'autre. Toute écriture faite par le relais les périme aussitôt. Une cellule changée à la main dans la feuille peut attendre 10 min.
- `verrou_` : compté. Une section verrouillée peut appeler `ajouter_` ou `majLigne_` sans rendre le verrou trop tôt.

Tests : `tests/vitesse.test.js` (dont le nombre d'attentes d'Odoo par action).

## Fiabilité (version 7.4)

Code : `relais/Fiabilite.gs`, `api()` dans `app.js`. Tests : `tests/fiabilite.test.js`, parcours `tests/fiabilite-ecran.js`.

- Envois : 75 s au plus (180 s pour un envoi final). Un envoi porte un numéro (`envoi_id`) : refait, il n'est fait qu'une fois. La liste `ENVOIS` est la même dans `app.js` et `Fiabilite.gs`.
- Fin d'inventaire (dépôt, SS3, Lac) : la réponse part dès que le comptage et la colonne « Compté » d'Odoo sont faits. Le PDF et le mail sont notés dans l'onglet « Suites » et faits une minute après par le déclencheur `suitesEnvois` ; refaits à 10 min puis 1 h en cas d'échec, puis le matin. Écritures Odoo : créations en un seul appel, quantités 5 à la fois. Tests : `tests/apres-reponse.test.js`.
- `index.html` limite les adresses que la page peut charger ou appeler (Content-Security-Policy) : toute nouvelle adresse s'y ajoute.
- Onglet `Journal` : pannes, envois Odoo en échec, appels de plus de 15 s, appels restés sans réponse (vus par le téléphone). Mail si c'est grave, un par heure et par action au plus (réglage « journal_mail », sinon emballages@ejem.tn). À lire dans l'admin, Réglages.
- « Renvoyer » (admin, Inventaires) : recalcule à partir du comptage gardé ; n'écrit que la colonne « Compté ».
- Pointage BL en cours : gardé 6 h dans la mémoire de Google (CacheService), pas dans le classeur.
- Chaque matin : copie du classeur dans le dossier Drive « EJEM Inventaire – copies » (14 jours, et le 1er du mois pendant 12 mois).
- `haccpQuotidien` travaille par étapes (propriété `MATIN`) ; la suite part par le déclencheur `haccpSuite`, créé et retiré tout seul.
