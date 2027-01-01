// Entrer dans l'appli comme un magasinier : activer le téléphone s'il ne l'est pas, toucher son visage, taper son code.
module.exports = async (p, g, pin) => {
  await p.waitForSelector('#lienTel, [data-v]');
  if (await p.locator('#lienTel').count()) { await p.fill('#lienTel', 'https://app.test/#tel=' + g.cleTel_()); await p.click('#lienOk'); await p.waitForSelector('[data-v]'); }
  const l = g.lire_('Magasiniers').filter((m) => m.actif !== 'non'), moi = l.find((m) => m.pin_hash && g.hash_(m.sel, pin) === m.pin_hash);
  await p.click(l.filter((m) => g.memePersonne_(m, moi)).map((m) => `[data-v="${m.id}"]`).join(', '));
  for (const k of pin) await p.click(`[data-k="${k}"]`);
  if (pin.length < 8) await p.click('[data-k="OK"]');
};
