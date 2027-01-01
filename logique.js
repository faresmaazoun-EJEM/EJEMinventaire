/* EJEM Inventaire – règles du téléphone (sans écran), testées à part avec node. */
(function (racine) {
  const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toUpperCase();

  /** Index des codes : exact d'abord, puis sans casse ni espaces en trop (si ce n'est pas ambigu). */
  function indexCodes(codes) {
    const souple = {}, doublons = {};
    Object.keys(codes || {}).forEach((k) => {
      const n = norm(k);
      if (souple[n] && souple[n].p !== codes[k].p) doublons[n] = true;
      souple[n] = codes[k];
    });
    Object.keys(doublons).forEach((n) => delete souple[n]);
    return (texte) => (codes || {})[texte] || souple[norm(texte)] || null;
  }

  /**
   * Anti double-lecture caméra : un code n'est relu qu'après avoir quitté l'image (absence >= absentMs).
   * Renvoie 'nouveau' (à compter), 'present' (même palette encore visible : ignorer) ou 'rapide'
   * (même code revenu moins de rapideMs après le dernier comptage : demander confirmation).
   */
  function filtreLecture(opts) {
    const absentMs = (opts && opts.absentMs) || 1000, rapideMs = (opts && opts.rapideMs) || 1000;
    let vu = null, vuA = 0, compte = null, compteA = 0;
    return {
      lire(code, t) {
        const encore = code === vu && t - vuA < absentMs;
        vu = code; vuA = t;
        if (encore) return 'present';
        if (code === compte && t - compteA < rapideMs) return 'rapide';
        return 'nouveau';
      },
      compte(code, t) { compte = code; compteA = t; },
      oublier() { compte = null; }
    };
  }

  /** Ajoute (+1) ou retire (-1) une palette d'un article. */
  function bouger(comptes, pid, u, sens) {
    const c = comptes[pid] || { u: 0, n: 0 };
    const n = Math.max(0, c.n + sens), uu = Math.max(0, Math.round((c.u + sens * u) * 1000) / 1000);
    // m = nombre de corrections à la main : gardé même si l'article retombe à 0 (traçabilité dans le récap).
    if (!n && !c.m) delete comptes[pid]; else comptes[pid] = c.m ? { u: n ? uu : 0, n, m: c.m } : { u: n ? uu : 0, n };
    return comptes;
  }

  function totalPalettes(comptes) { return Object.keys(comptes || {}).reduce((s, k) => s + (comptes[k].n || 0), 0); }

  /** Palettes par minute sur les 10 dernières minutes et heure de fin estimée. */
  function cadence(horodatages, reste, maintenant) {
    const recents = (horodatages || []).filter((t) => maintenant - t <= 600000);
    if (recents.length < 5) return null;
    const minutes = Math.max(1, (maintenant - recents[0]) / 60000);
    const parMin = recents.length / minutes;
    return { parMin: Math.round(parMin * 10) / 10, fin: reste > 0 ? new Date(maintenant + reste / parMin * 60000) : null };
  }

  /** Colisage d'une réception : même calcul que colisage_ du relais (Metier.gs). */
  function colisage(qte, pcb, upp) {
    qte = Number(qte) || 0; pcb = Number(pcb) || 0; upp = Number(upp) || 0;
    const r = { qte, pcb, upp, cartons: null, hors: 0, palettes: null, vrac: null, alertes: [] };
    if (pcb > 0) {
      r.cartons = Math.floor(qte / pcb); r.hors = qte - r.cartons * pcb;
      if (r.hors) r.alertes.push('Quantité non multiple du PCB (' + pcb + ') : vérifier le PCB dans Odoo ou la quantité');
    } else r.alertes.push('PCB (unités par carton) manquant dans Odoo');
    if (upp > 0) {
      if (pcb > 0) {
        const cpp = Math.floor(upp / pcb);
        if (upp % pcb) r.alertes.push('Unités par palette (' + upp + ') non multiple du PCB (' + pcb + ') : à vérifier dans Odoo');
        if (cpp > 0) { r.palettes = Math.floor(r.cartons / cpp); r.vrac = r.cartons - r.palettes * cpp; }
      } else r.palettes = Math.floor(qte / upp);
    } else r.alertes.push('Unités par palette manquant dans Odoo');
    return r;
  }
  /** Pourquoi un carton ou une palette n'a pas été bipé : mêmes clés que SANS_BIP du relais. */
  const SANS_BIP = { illisible: 'Étiquette illisible ou abîmée', etiquette: 'Pas d’étiquette EJEM à coller', faux: 'Code différent dans Odoo', camera: 'La caméra ne lit pas' };
  /** Codes-barres à biper pour un produit reçu : même règle que codesAttendus_ du relais. */
  function codesAttendus(c, codes) {
    const r = { att: [], manque: [] };
    (c.cartons === 0 ? [] : ['carton']).concat(c.palettes >= 1 ? ['palette'] : []).forEach((k) => (((codes || {})[k] || []).length ? r.att : r.manque).push(k));
    return r;
  }
  function texteColisage(c) {
    const s = [];
    if (c.cartons !== null) s.push(c.cartons + ' carton' + (c.cartons > 1 ? 's' : '') + (c.hors ? ' + ' + c.hors + ' unité(s) hors carton' : ''));
    if (c.palettes !== null) s.push(c.palettes + ' palette' + (c.palettes > 1 ? 's' : '') + (c.vrac !== null ? ' + ' + c.vrac + ' carton(s) en vrac' : ''));
    return s.join(' · ');
  }

  /**
   * Règles de la fiche de réception v08 (mêmes calculs sur le téléphone, logique.js, et dans le relais, Metier.gs).
   * ctx = { cartons: cartons reçus (tous produits), alim: au moins un article alimentaire }.
   */
  function optsLigne_(l) { return l[3] || {}; }
  /** Réponse effective : N/A d'office si la ligne ne s'applique pas (pas d'article alimentaire, sleeve N/A…). */
  function reponseLigne_(l, rep, ctx) {
    var o = optsLigne_(l), x = (rep || {})[l[0]] || {};
    if (o.alim && ctx && ctx.alim === false) return { v: 'NA', auto: 'alim' };
    if (o.si) { var y = (rep || {})[o.si] || {}; if (y.v !== 'C' && y.v !== 'NC') return { v: 'NA', auto: 'si' }; }
    return x;
  }
  /** Actions cochées d'une NC (liste de codes ; une ancienne fiche n'en a qu'une dans « action »). */
  function actionsNC_(x) { return x && x.actions && x.actions.length ? x.actions : x && x.action ? [x.action] : []; }
  function corrigeSurPlace_(l, x) {
    var a = actionsNC_(x);
    return (optsLigne_(l).fix || []).some(function (f) { return a.indexOf(f[0]) >= 0; });
  }
  /** Points perdus par une NC : au prorata des cartons (lignes « nb »), sinon la moitié si corrigée sur place, sinon tout. */
  function perteLigne_(l, x, ctx) {
    var w = Number(l[2] || 1), o = optsLigne_(l), p = w;
    if (o.nb) {
      var c = Number(ctx && ctx.cartons) || 0, n = Math.max(0, Number(x && x.nb) || 0);
      p = c > 0 ? w * Math.min(n, c) / c : w;
    } else if (corrigeSurPlace_(l, x)) p = w / 2;
    return Math.round(p * 100) / 100;
  }
  /** Score pondéré de la fiche. */
  function scoreFicheV8_(F, rep, ctx) {
    var pts = 0, max = 0;
    F.blocs.forEach(function (b) {
      b.lignes.forEach(function (l) {
        var x = reponseLigne_(l, rep, ctx), w = Number(l[2] || 1);
        if (x.v === 'C') { pts += w; max += w; } else if (x.v === 'NC') { max += w; pts += w - perteLigne_(l, x, ctx); }
      });
    });
    pts = Math.round(pts * 100) / 100;
    return { points: pts, max: max, pct: max ? Math.round(pts / max * 1000) / 10 : null };
  }

  /** Compteur d'échéance d'un travail mensuel : { c: couleur, t: texte court, s: précision }. ideal = date conseillée (facultatif). */
  function compteurMois(d, fini, limite, ideal) {
    const j = d.getDate(), r = limite - j, nom = (x) => x.toLocaleDateString('fr-FR', { month: 'long' }), mois = nom(d);
    if (fini) return { c: 'ok', t: '✓ Terminé', s: 'Prochaine limite : ' + limite + ' ' + nom(new Date(d.getFullYear(), d.getMonth() + 1, 1)) };
    if (r < 0) return { c: 'bad', t: 'Retard de ' + -r + ' j', s: 'Limite dépassée (' + limite + ' ' + mois + ')' };
    if (ideal && j <= ideal) return { c: 'ok', t: j === ideal ? 'Aujourd’hui' : 'J-' + (ideal - j), s: 'Idéal le ' + ideal + ' · limite le ' + limite };
    return { c: r <= 2 ? 'bad' : ideal || r <= 7 ? 'warn' : 'ok', t: r ? 'J-' + r : 'Dernier jour', s: ideal ? 'Idéal du ' + ideal + ' passé · limite le ' + limite : 'Limite le ' + limite + ' ' + mois };
  }

  /** Compteur vers une date précise. reste = jours calendaires donnés par le relais, limite = AAAA-MM-JJ. debut (facultatif) : travail prévu sur quelques jours du même mois, compté jusqu'au premier jour. */
  function compteurJours(reste, fini, limite, debut) {
    const [a, m, j] = limite.split('-').map(Number), nom = j + ' ' + new Date(a, m - 1, j).toLocaleDateString('fr-FR', { month: 'long' });
    if (fini) return { c: 'ok', t: '✓ Terminé', s: 'Limite : ' + nom };
    if (reste < 0) return { c: 'bad', t: 'Retard de ' + -reste + ' j', s: 'Limite dépassée (' + nom + ')' };
    if (debut) {
      const d = Number(debut.slice(8)), r = reste - (j - d);
      return { c: r <= 2 ? 'bad' : r <= 14 ? 'warn' : 'ok', t: r > 0 ? 'J-' + r : reste ? 'Aujourd’hui' : 'Dernier jour', s: (j - d === 1 ? 'Les ' + d + ' et ' : 'Du ' + d + ' au ') + nom };
    }
    return { c: reste <= 2 ? 'bad' : reste <= 14 ? 'warn' : 'ok', t: reste ? 'J-' + reste : 'Dernier jour', s: 'Limite le ' + nom };
  }

  /** Unité de vente écrite dans le nom de l'article : { m: 'sac', pl: 'sacs', n: 100 } ; null si le nom ne la dit pas clairement. */
  function uniteVente(nom) {
    const t = String(nom || ''), mots = { sac: 'sacs', sachet: 'sachets', sleeve: 'sleeves', paquet: 'paquets', lot: 'lots', pack: 'packs', 'boîte': 'boîtes' };
    let x = /unit[ée]s?\s*(?:de\s*)?vente\s*=\s*(?:(sac|sachet|sleeve|paquet)s?\s*(?:de\s*)?)?(\d+)/i.exec(t) || /vente\s*:\s*(sac|sachet|sleeve|paquet)s?\s*(?:de|:\s*environ)\s*(\d+)/i.exec(t);
    let m = x && (x[1] || 'lot').toLowerCase();
    if (!x && (x = /\bpack\s+(?:de\s+)?()(\d+)\b/i.exec(t))) m = 'pack';
    if (!x && (x = /\d+\s+bo[iî]tes\s+de\s+()(\d+)/i.exec(t))) m = 'boîte';
    return x && Number(x[2]) > 1 ? { m, pl: mots[m], n: Number(x[2]) } : null;
  }

  const api = { uniteVente, compteurMois, compteurJours, norm, indexCodes, filtreLecture, bouger, totalPalettes, cadence, colisage, codesAttendus, SANS_BIP, texteColisage,
    reponseLigne: reponseLigne_, actionsNC: actionsNC_, corrigeSurPlace: corrigeSurPlace_, perteLigne: perteLigne_, scoreFiche: scoreFicheV8_ };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else racine.Logique = api;
})(this);
