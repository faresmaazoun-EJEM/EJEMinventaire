/**
 * EJEM Inventaire – rappel par mail du renouvellement de la clé API Odoo.
 * Un déclencheur quotidien (créé par activerRappel) vérifie la date ; à 10 jours de l'expiration,
 * un mail complet part à l'administrateur (une seule fois par clé).
 */

var RAPPEL_A = 'contact@ejem.tn';
var RAPPEL_JOURS = 10;

/** À exécuter une fois depuis l'éditeur : crée le contrôle quotidien (8 h, heure de Tunis). */
function activerRappel() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'verifierCle') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('verifierCle').timeBased().atHour(8).everyDays(1).inTimezone(TZ).create();
  Logger.log('Rappel activé : contrôle tous les jours à 8 h.');
}

/** Lancé chaque jour par le déclencheur. */
function verifierCle() {
  var e = etatCle_(), p = PropertiesService.getScriptProperties();
  if (!e.date || e.jours === null || e.jours > RAPPEL_JOURS) return false;
  if (p.getProperty('RAPPEL_FAIT') === e.date) return false;
  MailApp.sendEmail({ to: RAPPEL_A, subject: sujetRappel_(e), htmlBody: mailRappel_(e), name: 'EJEM Inventaire' });
  p.setProperty('RAPPEL_FAIT', e.date);
  return true;
}

function sujetRappel_(e) {
  return 'Appli Inventaire : renouveler la clé API Odoo avant le ' + Utilities.formatDate(new Date(e.expire), TZ, 'dd/MM/yyyy') + ' (' + e.jours + ' jours)';
}

function mailRappel_(e) {
  var lien = PAGE_ADMIN + '#k=' + PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  var exp = Utilities.formatDate(new Date(e.expire), TZ, 'dd/MM/yyyy');
  return '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;max-width:640px">' +
    '<p>Bonjour,</p>' +
    '<p>La clé API Odoo utilisée par l\'<b>application Inventaire des palettes</b> expire le <b>' + exp + '</b>, dans <b>' + e.jours + ' jours</b>. ' +
    'Après cette date, l\'application ne pourra plus lire Odoo et les magasiniers ne pourront plus faire d\'inventaire. Le renouvellement prend 5 minutes.</p>' +

    '<h3 style="color:#714B67">À quoi sert l\'application</h3>' +
    '<p>Les magasiniers comptent les palettes des emplacements SS1, SS2 et SS2 BIS avec leur téléphone : ils scannent l\'étiquette de chaque palette. ' +
    'À la fin, l\'application compare le comptage au stock Odoo, envoie un récap PDF par mail (écarts, articles non trouvés, articles rangés ailleurs) ' +
    'et, en mode réel, remplit la colonne « Compté » d\'Odoo. Le stock ne change qu\'au clic « Appliquer » d\'un administrateur dans ' +
    'Inventaire › Opérations › Ajustements › Inventaire physique.</p>' +
    '<p>Pour lire Odoo, l\'application utilise une clé API créée avec le compte du magasinier <b>' + esc_(e.login) + '</b> (Riadh Sassi). ' +
    'Ce compte ne peut pas appliquer un inventaire : la clé ne permet donc pas de modifier le stock. Odoo limite la durée de ces clés à 90 jours, d\'où ce rappel.</p>' +

    '<h3 style="color:#714B67">Renouveler la clé : 2 étapes</h3>' +
    '<p><b>1. Créer une nouvelle clé dans Odoo</b></p><ol>' +
    '<li>Se connecter à Odoo avec le compte <b>' + esc_(e.login) + '</b>.</li>' +
    '<li>Cliquer sur l\'avatar en haut à droite, ouvrir le profil, puis l\'onglet <b>Sécurité du compte</b>.</li>' +
    '<li>Cliquer <b>Nouvelle clé API</b>, saisir le mot de passe du compte, nommer la clé « Inventaire », choisir la durée la plus longue proposée.</li>' +
    '<li>Copier la clé affichée (elle ne sera plus jamais montrée par Odoo). Ne pas l\'envoyer par mail ni par message.</li></ol>' +
    '<p><b>2. La coller dans l\'application</b></p><ol>' +
    '<li>Ouvrir la page d\'administration : <a href="' + lien + '">page admin Inventaire</a> (ou le bouton « Inventaire » dans Odoo).</li>' +
    '<li>Onglet <b>Réglages</b>, partie « Clé API Odoo ». Vérifier le login (' + esc_(e.login) + '), coller la clé dans « Nouvelle clé API ».</li>' +
    '<li>Cliquer <b>Tester et enregistrer la clé</b>. Le message « Clé valide et enregistrée » confirme. Le compteur en haut de la page repasse à 90 jours.</li></ol>' +
    '<p>L\'ancienne clé peut ensuite être supprimée dans Odoo (même onglet Sécurité du compte).</p>' +

    '<h3 style="color:#714B67">En cas de problème</h3><ul>' +
    '<li>« Odoo refuse cette clé » : la clé a été mal copiée ou le login ne correspond pas au compte qui l\'a créée. Rien n\'est modifié, recommencer.</li>' +
    '<li>Clé déjà expirée : l\'application affiche une erreur aux magasiniers ; faire les 2 étapes ci-dessus, tout repart aussitôt. Aucun comptage déjà fait n\'est perdu.</li></ul>' +
    '<p style="color:#777;font-size:12px">Mail automatique envoyé par le relais « EJEM Inventaire – relais » (Google Apps Script, compte contact@ejem.tn), ' + RAPPEL_JOURS + ' jours avant l\'expiration. ' +
    'Ce mail contient le lien d\'administration : ne pas le transférer.</p></div>';
}
