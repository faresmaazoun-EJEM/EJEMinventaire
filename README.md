# EJEM Inventaire

Appli mobile d'inventaire des palettes (SS1, SS2, SS2 BIS) par scan des étiquettes palettes.

- Page téléphone : racine du dépôt (GitHub Pages).
- Relais Google Apps Script (compte contact@ejem.tn) : dossier `relais/`.
- Installation : `INSTALLATION.md`. Tests : `node --test tests/*.test.js`.

## HACCP dépôt, prestataires, scores d'équipe (v4, FOR-LOG-03 / 13 / 14, PRO-LOG-02)

Accueil du téléphone : les métiers en haut, puis le compteur ludique de la visite du samedi et la liste « À faire », puis les 4 **scores d'équipe** (Pointage BL, Réception, Inventaire = 45 avancement + 45 exactitude + 10 rapidité ; HACCP = barème du registre photo), avec des conseils pour les améliorer. Les magasiniers ne voient jamais la prime.

HACCP : campagne photo mensuelle (24 points, 23 pour l'ISO), anomalies signalées et corrigées par toute l'équipe (photo avant / après), économies (mail immédiat). Aucune validation : tout compte dès l'enregistrement. Le samedi, le profil contrôle qualité ajoute des anomalies et des « choses à faire » et peut donner un malus. Chaque photo s'affiche avant l'envoi (garder, reprendre, galerie, supprimer).

Prestataires (nuisibles, extincteurs) : le magasinier photographie la fiche de passage signée, saisit la date, le technicien et sa note (5 questions Oui/Non) ; mail immédiat avec la fiche de passage FOR-LOG-13 en PDF ; passage et contrat (une bande, tacite reconduction) verrouillés, seule l'admin supprime ou remplace (motif tracé, registre FOR-LOG-14).

Journal de bord du dépôt (FOR-LOG-03) le 1er du mois : scores d'équipe, comment améliorer, pointage BL, réceptions, inventaire, HACCP, prestataires, KPI EN-QUA-05. Sans prime. Primes (admin › Scores et primes) : prime stock = inventaire + réception + pointage BL (poids réglables) × 4 jours ; prime HACCP = score × 4 jours ; arrondies au jour supérieur.

Code : `relais/Haccp.gs`, `relais/Equipe.gs`, écrans dans `app.js`, onglets « Scores et primes » et « HACCP dépôt » de `admin.html`. Tests : `tests/haccp.test.js`, parcours `tests/haccp-ecran.js` et `tests/haccp-admin.js`.

Réception fournisseur : fiche **FOR-LOG-02 v08** (20/12/2026) : fournisseur → produits → contrôles → documents → vérification. Bloc transport (camion conforme par défaut), actions sur place à choix multiples (l'acheteur est toujours informé par le mail), NC corrigée sur place = moitié des points, état du carton et PCB au prorata des cartons, cartons du BL saisis par produit, attestation N/A d'office sans article alimentaire (n° attendu lu dans la description de vente Odoo), code-barres sleeve masqué si sleeve N/A. Pas de refus de marchandise : l'acheteuse évalue dans Odoo.
