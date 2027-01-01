// Assemble relais/*.gs dans relais/projet-google/Code.gs (le fichier à coller dans l'éditeur Apps Script) : node relais/assembler.js
const fs = require('fs'), path = require('path');
const ORDRE = ['Code', 'Metier', 'Odoo', 'Pdf', 'Admin', 'Controle', 'Bilan', 'Reception', 'Kpi', 'Verif', 'Haccp', 'Equipe', 'Scores', 'Push', 'Fournisseurs', 'AlerteQualite', 'Lac', 'Ss3', 'Personnel', 'Qualite', 'ComptageCible', 'Mensuel', 'Fiabilite'];
const texte = () => ORDRE.map((n) => `/* ===== ${n}.gs ===== */\n` + fs.readFileSync(path.join(__dirname, n + '.gs'), 'utf8')).join('\n');
if (require.main === module) fs.writeFileSync(path.join(__dirname, 'projet-google', 'Code.gs'), texte());
module.exports = texte;
