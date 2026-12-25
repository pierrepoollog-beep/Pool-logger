/* Voice command parser for the pool visit logger (English + French).
 * parse(text, lang, products) -> { actions: [...], unknown: [...] }
 * Works in the browser (window.PoolParser) and in Node (module.exports) for tests. */
(function (root) {
  'use strict';

  const WORDNUM = {
    zero: 0, 'zéro': 0, one: 1, un: 1, une: 1, two: 2, deux: 2, three: 3, trois: 3, four: 4, quatre: 4,
    five: 5, cinq: 5, six: 6, seven: 7, sept: 7, eight: 8, huit: 8, nine: 9, neuf: 9, ten: 10, dix: 10,
    eleven: 11, onze: 11, twelve: 12, douze: 12, fifteen: 15, quinze: 15, twenty: 20, vingt: 20,
    thirty: 30, trente: 30, forty: 40, quarante: 40, fifty: 50, cinquante: 50, sixty: 60, soixante: 60,
    hundred: 100, cent: 100, half: 0.5, demi: 0.5
  };

  // Accepted ranges = Scuba II measuring ranges (+ optional readings)
  const RANGES = {
    pH: [6.5, 8.4], FreeCl: [0.1, 6.0], TC: [0.1, 6.0], CYA: [1, 160], TA: [0, 300], Salt_gL: [0, 10], Temp_C: [0, 40]
  };

  const READING_WORDS = [
    ['TC', /\b(total chlorine|chlore total|chlore totale|tc)\b/],
    ['FreeCl', /\b(free chlorine|chlore libre|chlorine|chlore|clore|cl|fc)\b/],
    ['CYA', /\b(stabili[sz]er|stabilisant|stabilisateur|stab|cya|cyanuric acid|acide cyanurique|cyanurique)\b/],
    ['TA', /\b(total alkalinity|alkalinity|alcalinit[ée]|tac|t a c|ta)\b/],
    ['Salt_gL', /\b(salt|sel|salinit[ée])\b/],
    ['Temp_C', /\b(water temperature|temp[ée]rature de l'eau|temp[ée]rature|temperature|temp)\b/],
    ['pH', /\b(p ?h|p[ée]age|pas h)\b/]
  ];

  // Built-in product synonyms (matched before readings so "pH minus" / "liquid chlorine" are doses)
  const PRODUCT_WORDS = [
    ['Liquid chlorine', /\b(liquid chlorine|chlore liquide|eau de javel|javel|liquid)\b/],
    ['Cal hypo granules', /\b(cal hypo granules?|calcium hypochlorite granules?|hypochlorite (de calcium )?(en )?granul[ée]s?|granul[ée]s?|granules?)\b/],
    ['Cal hypo sticks', /\b(cal hypo sticks?|sticks?|b[âa]tonnets?|bâton|baton)\b/],
    ['Stabilised chlorine shock', /\b(stabili[sz]ed (chlorine )?shock|chlore choc( stabilis[ée])?|choc stabilis[ée])\b/],
    ['Stabilised chlorine pucks', /\b(stabili[sz]ed (chlorine )?pucks?|pucks?|tablets?|galets?|pastilles?)\b/],
    ['pH minus powder', /\b(p ?h ?(minus|moins|-)|ph-|ph moins)\b/],
    ['pH plus powder', /\b(p ?h ?(plus|\+)|ph\+)\b/]
  ];

  const UNITS = [
    ['L', /^(l|litres?|liters?|litre)\b/], ['g', /^(g|grams?|grammes?|gr)\b/], ['kg', /^(kg|kilos?|kilogrammes?|kilograms?)\b/],
    ['mL', /^(ml|millilitres?|milliliters?)\b/], ['count', /^(pucks?|galets?|sticks?|b[âa]tonnets?|tablets?|pastilles?)\b/]
  ];

  const TASKS = [
    [/\b(skimmers?|baskets?|paniers?|pr[ée]filtre|prefilter|pump basket)\b.*\b(emptied|empty|cleaned|vid[ée]s?|nettoy[ée]s?)\b|\b(emptied|vid[ée]s?) (the )?(skimmers?|baskets?|paniers?)\b/, { EN: 'Skimmer baskets emptied', FR: 'Paniers de skimmers vidés' }],
    [/\b(walls?|floor|parois|fond)\b.*\b(brushed|bross)\b|\bbrush(ed)?\b|\bbross/, { EN: 'Walls and floor brushed', FR: 'Parois et fond brossés' }],
    [/\bvacuum|\baspir/, { EN: 'Pool vacuumed', FR: 'Aspiration du bassin' }],
    [/\bwater ?line|ligne d'eau/, { EN: 'Waterline cleaned', FR: 'Ligne d\'eau nettoyée' }],
    [/\b(leaves|surface skimmed|skimmed|feuilles|[ée]puisette)\b/, { EN: 'Surface skimmed', FR: 'Surface nettoyée à l\'épuisette' }],
    [/\b(robot)\b/, { EN: 'Robot cleaned and run', FR: 'Robot nettoyé et lancé' }],
    [/\b(cover|b[âa]che|volet)\b/, { EN: 'Cover removed and refitted', FR: 'Bâche retirée et remise' }]
  ];

  function norm(text) {
    let t = ' ' + String(text || '').toLowerCase().replace(/[’`]/g, "'").normalize('NFD').replace(/[\u0300-\u036f]/g, '') + ' ';
    // "7 virgule 4", "7 point 4", "7,4" -> 7.4
    t = t.replace(/(\d+)\s*(?:virgule|point|,|\.)\s*(\d+)/g, '$1.$2');
    // word numbers -> digits (only standalone words)
    t = t.replace(/[a-zàâçéèêëîïôûùüÿœ]+/g, w => (w in WORDNUM ? String(WORDNUM[w]) : w));
    t = t.replace(/(\d+)\s*(?:virgule|point)\s*(\d+)/g, '$1.$2');
    return t.replace(/\s+/g, ' ');
  }

  function firstNumber(s) {
    const m = s.match(/(\d+(?:\.\d+)?)/);
    return m ? { value: parseFloat(m[1]), index: m.index, end: m.index + m[1].length } : null;
  }

  function langWord(t) {
    if (/^\s*(english|anglais|in english)\s*$/.test(t)) return 'EN';
    if (/^\s*(fran[cç]ais|french|en fran[cç]ais)\s*$/.test(t)) return 'FR';
    return null;
  }

  /** Main entry */
  function parse(text, lang, products) {
    const raw = String(text || '').trim();
    const t = norm(raw);
    const actions = [];
    const unknown = [];
    const L = lang === 'EN' ? 'EN' : 'FR';

    // ---- whole-utterance commands ----
    const lw = langWord(t);
    if (lw) return { actions: [{ type: 'language', lang: lw }], unknown };

    if (/\b(close|end|finish)( the)? visit\b|\b(fermer|terminer|cl[ôo]turer|finir)( la)? visite\b|\bfin de (la )?visite\b/.test(t))
      return { actions: [{ type: 'close' }], unknown };

    if (/\b(set|save|record) (the )?location\b|\benregistrer (la )?position\b|\bposition ici\b/.test(t))
      return { actions: [{ type: 'setLocation' }], unknown };

    let m = raw.match(/^\s*(customer note|client note|note for (the )?customer|note client|message client|message pour le client)\s*[:,]?\s*(.+)$/i);
    if (m) return { actions: [{ type: 'customerNote', text: cap(m[3]) }], unknown };
    m = raw.match(/^\s*(note|internal note|note interne)\s*[:,]?\s*(.+)$/i);
    if (m) return { actions: [{ type: 'note', text: cap(m[2]) }], unknown };

    m = raw.match(/^\s*(override|d[ée]rogation|forcer)\s+(the\s+)?(valve|vanne)\s*[:,]?\s*(.*)$/i);
    if (m) return { actions: [{ type: 'overrideValve', reason: cap(m[4] || '') }], unknown };
    m = raw.match(/^\s*(override|d[ée]rogation|forcer)\s+(the\s+)?(hose|tuyau)\s*[:,]?\s*(.*)$/i);
    if (m) return { actions: [{ type: 'overrideHose', reason: cap(m[4] || '') }], unknown };

    // Skimmer chlorine left (summer)
    if (/\bskimmer\b/.test(t) && /\b(left|remaining|reste|restant|restants|empty|vide|no pucks|plus de)\b|\b(pucks?|galets?|sticks?|b[âa]tonnets?)\b/.test(t)
        && !/\b(emptied|vid[ée]s|baskets?|paniers?)\b/.test(t)) {
      const n = firstNumber(t);
      const empty = /\b(empty|vide|no pucks|plus de|aucun)\b/.test(t);
      const kind = /\b(sticks?|b[âa]tonnets?)\b/.test(t) ? (L === 'FR' ? 'bâtonnet(s)' : 'stick(s)') : (L === 'FR' ? 'galet(s)' : 'puck(s)');
      const count = empty ? 0 : (n ? n.value : null);
      if (count !== null) return { actions: [{ type: 'skimmer', text: count + ' ' + kind }], unknown };
    }

    // ---- multi-item utterances: doses first, then readings, then tasks ----
    let rest = t;
    const stageDep = /\b(departure|d[ée]part|after|retest|apr[eè]s|sortie|apres)\b/.test(rest);
    const stageArr = /\b(arrival|arriv[ée]e)\b/.test(rest);

    // Doses
    const prodList = PRODUCT_WORDS.slice();
    (products || []).forEach(p => {
      [p.Name_EN, p.Name_FR, p.Product].filter(Boolean).forEach(n => {
        const esc = String(n).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        prodList.unshift([p.Product, new RegExp('\\b' + esc + '\\b')]);
      });
    });
    let progress = true;
    while (progress) {
      progress = false;
      let best = null;
      for (const [product, re] of prodList) {
        const mm = re.exec(rest);
        if (mm && (!best || mm.index < best.index || (mm.index === best.index && mm[0].length > best.len))) best = { product, index: mm.index, len: mm[0].length };
      }
      if (!best) break;
      const after = rest.slice(best.index + best.len, best.index + best.len + 40);
      const before = rest.slice(Math.max(0, best.index - 20), best.index);
      let n = firstNumber(after), qty = null, unitRaw = null, consumedEnd = best.index + best.len;
      if (n && n.index < 15) {
        qty = n.value;
        const tail = after.slice(n.end).trim();
        for (const [u, ure] of UNITS) if (ure.test(tail)) { unitRaw = u; break; }
        consumedEnd = best.index + best.len + n.end + (unitRaw ? (tail.match(/^\S+/) || [''])[0].length + 1 : 0);
      } else {
        // "5 litres of liquid chlorine", "deux galets"
        const nb = before.match(/(\d+(?:\.\d+)?)\s*([a-zéèàûâ]*)\s*(?:of |de |d')?\s*$/);
        if (nb) {
          qty = parseFloat(nb[1]);
          for (const [u, ure] of UNITS) if (nb[2] && ure.test(nb[2])) { unitRaw = u; break; }
        }
      }
      const prod = (products || []).find(p => p.Product === best.product);
      let unit = prod && prod.Unit ? String(prod.Unit) : defaultUnit(best.product);
      if (qty !== null) {
        if (unitRaw === 'kg' && unit === 'g') qty = qty * 1000;
        if (unitRaw === 'mL' && unit === 'L') qty = qty / 1000;
        actions.push({ type: 'dose', product: best.product, qty: round(qty), unit });
      } else {
        unknown.push({ product: best.product, reason: 'quantity' });
      }
      rest = rest.slice(0, best.index) + ' ' + rest.slice(consumedEnd);
      progress = true;
    }

    // Readings
    const found = [];
    READING_WORDS.forEach(([key, re]) => {
      const g = new RegExp(re.source, 'g');
      let mm;
      while ((mm = g.exec(rest))) found.push({ key, index: mm.index, end: mm.index + mm[0].length });
    });
    found.sort((a, b) => a.index - b.index);
    // drop overlaps (e.g. "free chlorine" vs "chlorine")
    const kw = found.filter((f, i) => !found.some((o, j) => j !== i && o.index <= f.index && o.end >= f.end && (o.end - o.index) > (f.end - f.index)));
    const readings = {};
    kw.forEach((k, i) => {
      const seg = rest.slice(k.end, i + 1 < kw.length ? kw[i + 1].index : rest.length);
      if (/\b(high|haut|[ée]lev[ée]|over|hi|au-dessus|max)\b/.test(seg) && !firstNumber(seg)) { readings[k.key] = '>' + RANGES[k.key][1]; return; }
      if (/\b(low|bas|faible|under|lo|en dessous|min)\b/.test(seg) && !firstNumber(seg)) { readings[k.key] = '<' + RANGES[k.key][0]; return; }
      const n = firstNumber(seg);
      if (!n) { unknown.push({ reading: k.key, reason: 'value' }); return; }
      let v = n.value;
      // "pH 74" heard instead of 7.4 -> reject (out of range) rather than guess
      const [lo, hi] = RANGES[k.key];
      if (v < lo || v > hi) { unknown.push({ reading: k.key, value: v, reason: 'range' }); return; }
      readings[k.key] = v;
    });
    if (Object.keys(readings).length) actions.push({ type: 'readings', values: readings, stage: stageDep ? 'Departure' : (stageArr ? 'Arrival' : null) });
    kw.forEach(k => { rest = rest.slice(0, k.index) + ' '.repeat(k.end - k.index) + rest.slice(k.end); });

    // Tasks
    TASKS.forEach(([re, label]) => { if (re.test(rest)) actions.push({ type: 'task', text: label[L] }); });

    if (!actions.length && !unknown.length) unknown.push({ reason: 'notUnderstood', text: raw });
    return { actions, unknown };
  }

  function defaultUnit(product) {
    return { 'Liquid chlorine': 'L', 'Cal hypo granules': 'g', 'Cal hypo sticks': 'sticks', 'Stabilised chlorine pucks': 'pucks',
      'Stabilised chlorine shock': 'g', 'pH minus powder': 'g', 'pH plus powder': 'g' }[product] || '';
  }
  function round(x) { return Math.round(x * 100) / 100; }
  function cap(s) { s = String(s || '').trim(); return s.charAt(0).toUpperCase() + s.slice(1); }

  // ---- Read-back text ----
  const LABEL = {
    EN: { pH: 'pH', FreeCl: 'chlorine', TC: 'total chlorine', CYA: 'stabiliser', TA: 'alkalinity', Salt_gL: 'salt', Temp_C: 'temperature',
      high: 'above range', low: 'below range', confirm: 'Confirm?', notUnderstood: 'Not understood, please repeat.',
      range: 'out of range', quantity: 'no quantity heard', value: 'no value heard', arrival: 'arrival', departure: 'after cleaning',
      close: 'Close the visit?', setLocation: 'Save this location for the client?', note: 'Internal note', customerNote: 'Customer note',
      overrideValve: 'Override valve check', overrideHose: 'Override hose check', skimmer: 'Skimmer', language: 'Switch to English' },
    FR: { pH: 'pH', FreeCl: 'chlore', TC: 'chlore total', CYA: 'stabilisant', TA: 'alcalinité', Salt_gL: 'sel', Temp_C: 'température',
      high: 'au-dessus de la plage', low: 'en dessous de la plage', confirm: 'Confirmer ?', notUnderstood: 'Pas compris, répétez.',
      range: 'hors plage', quantity: 'pas de quantité', value: 'pas de valeur', arrival: 'arrivée', departure: 'après nettoyage',
      close: 'Fermer la visite ?', setLocation: 'Enregistrer cette position pour le client ?', note: 'Note interne', customerNote: 'Message client',
      overrideValve: 'Dérogation vanne', overrideHose: 'Dérogation tuyau', skimmer: 'Skimmer', language: 'Passer en français' }
  };

  function fmtNum(v, L) {
    if (typeof v === 'string') return v.startsWith('>') ? LABEL[L].high : LABEL[L].low;
    const s = String(v);
    return L === 'FR' ? s.replace('.', ',') : s;
  }

  function readBack(result, L, names) {
    const T = LABEL[L === 'EN' ? 'EN' : 'FR'];
    const parts = [];
    result.actions.forEach(a => {
      if (a.type === 'readings') {
        const s = Object.keys(a.values).map(k => T[k] + ' ' + fmtNum(a.values[k], L)).join(', ');
        parts.push((a.stage ? (a.stage === 'Departure' ? T.departure : T.arrival) + ': ' : '') + s);
      } else if (a.type === 'dose') parts.push(((names && names[a.product]) || a.product) + ' ' + fmtNum(a.qty, L) + ' ' + a.unit);
      else if (a.type === 'task') parts.push(a.text);
      else if (a.type === 'note' || a.type === 'customerNote') parts.push(T[a.type] + ': ' + a.text);
      else if (a.type === 'overrideValve' || a.type === 'overrideHose') parts.push(T[a.type] + (a.reason ? ': ' + a.reason : ''));
      else if (a.type === 'skimmer') parts.push(T.skimmer + ': ' + a.text);
      else if (a.type === 'close') parts.push(T.close);
      else if (a.type === 'setLocation') parts.push(T.setLocation);
      else if (a.type === 'language') parts.push(LABEL[a.lang].language);
    });
    const problems = result.unknown.map(u => u.reason === 'notUnderstood' ? T.notUnderstood
      : (u.reading ? T[u.reading] + ' ' + T[u.reason] : ((names && names[u.product]) || u.product) + ' ' + T[u.reason]));
    return { text: parts.join('. '), problems: problems.join('. '), confirm: T.confirm };
  }

  const api = { parse, readBack, norm, RANGES, LABEL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PoolParser = api;
})(typeof window !== 'undefined' ? window : this);
