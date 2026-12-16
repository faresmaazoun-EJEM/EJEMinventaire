# EJEM Inventaire

Appli mobile d'inventaire des palettes (SS1, SS2, SS2 BIS) par scan des étiquettes palettes.

- Page téléphone : racine du dépôt (GitHub Pages).
- Relais Google Apps Script (compte contact@ejem.tn) : dossier `relais/`.
- Installation : `INSTALLATION.md`. Tests : `node --test tests/*.test.js`.

## HACCP dépôt (FOR-LOG-03, PRO-LOG-02)

Campagne photo mensuelle (24 points, 23 pour l'ISO), anomalies signalées et corrigées par toute l'équipe (photo avant / après), économies documentées, rapport du prestataire nuisibles, profil contrôle qualité (validation, refus, malus, photos modèles ; validation automatique après 3 jours). Score de l'équipe sur 100 et prime HACCP (score × 4 jours, arrondie au jour supérieur) révélés seulement à la clôture du mois : PDF + mail récapitulatif. Code : `relais/Haccp.gs`, écrans dans `app.js` (fonction `haccp`), onglet « HACCP dépôt » de `admin.html`. Tests : `tests/haccp.test.js`, parcours écran `tests/haccp-ecran.js` et `tests/haccp-admin.js`.
