/* Pool Logger – hands-free visit logger (web app for Chrome on Android) */
'use strict';
(function () {
  const VERSION = '0.1.0';
  const P = window.PoolParser;
  const $ = s => document.querySelector(s);
  const nowIso = () => new Date().toISOString();
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const num = v => (v === '' || v == null || isNaN(Number(v))) ? null : Number(v);

  // ---------- Storage ----------
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('Storage full'); } }
  };
  const DEFAULT_KEYS = {
    primary: ['Enter', ' ', 'ArrowRight', 'ArrowDown', 'PageDown', 'MediaPlayPause', 'MediaTrackNext'],
    secondary: ['ArrowLeft', 'ArrowUp', 'PageUp', 'Escape', 'Backspace', 'MediaTrackPrevious']
  };
  let cfg = Object.assign({ url: '', key: '' }, DEFAULT_KEYS, LS.get('cfg', {}));
  let clients = LS.get('clients', []);
  let products = LS.get('products', []);
  let visit = LS.get('visit', null);
  let today = LS.get('today', { date: '', visits: [] });
  if (today.date !== new Date().toDateString()) today = { date: new Date().toDateString(), visits: [] };
  const saveVisit = () => LS.set('visit', visit);

  const idb = (() => {
    let dbp;
    const db = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('poollogger', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('photos'); r.result.createObjectStore('outbox'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    }));
    const op = (store, mode, fn) => db().then(d => new Promise((res, rej) => {
      const tx = d.transaction(store, mode); const req = fn(tx.objectStore(store));
      tx.oncomplete = () => res(req ? req.result : undefined); tx.onerror = () => rej(tx.error);
    }));
    return {
      put: (s, k, v) => op(s, 'readwrite', st => st.put(v, k)), get: (s, k) => op(s, 'readonly', st => st.get(k)),
      del: (s, k) => op(s, 'readwrite', st => st.delete(k)), keys: s => op(s, 'readonly', st => st.getAllKeys())
    };
  })();

  // ---------- Spoken messages ----------
  const M = {
    EN: {
      arrived: n => 'Arrived at ' + n + '?', started: n => 'Visit started. ' + n + '.', closed: 'Visit closed. Report will be sent.',
      missing: 'Still to do: ', readings: 'arrival readings', photo: 'a photo', valve: 'valve check', hose: 'hose is still on',
      departure: 'departure readings', backwash: 'Backwash started. Valve check open.', rinse: 'Rinse now. Press to confirm.',
      rinsing: 'Rinse started.', toFilter: 'Valve to filter, system to auto. Then tap the Valve OK tag.',
      photoController: 'Now photograph the controller on auto.', valveCleared: 'Valve check cleared.',
      noBackwash: 'No backwash logged. Valve noted.', hoseOn: 'Hose on.', hoseOff: 'Hose off.', pad: 'Equipment pad.',
      unknownTag: 'Unknown tag.', otherTag: n => 'This tag belongs to ' + n + '.', photoSaved: 'Photo saved.',
      leftZone: 'You are leaving with open items. ', backAtPool: 'Back at the pool.', hoseReminder: 'Hose has been on a while. Check the level.',
      backwashLong: 'Backwash over five minutes!', notHeard: 'Nothing heard.', saved: 'Saved.', cancelled: 'Cancelled.',
      lang: 'English.', locationSaved: 'Location saved.', noGps: 'No GPS position yet.',
      tagSetup: r => 'Tap the ' + r + ' tag.', tagSaved: r => r + ' tag saved.', setupDone: 'All tags saved.',
      overridden: 'Override recorded.', closeQ: 'Close the visit?', bigQty: 'Check: quantity above usual maximum.'
    },
    FR: {
      arrived: n => 'Arrivé chez ' + n + ' ?', started: n => 'Visite commencée. ' + n + '.', closed: 'Visite fermée. Le rapport va partir.',
      missing: 'Reste à faire : ', readings: 'analyse d\'arrivée', photo: 'une photo', valve: 'contrôle de la vanne', hose: 'le tuyau est encore ouvert',
      departure: 'analyse de départ', backwash: 'Contre-lavage commencé. Contrôle vanne ouvert.', rinse: 'Rinçage maintenant. Appuyez pour confirmer.',
      rinsing: 'Rinçage commencé.', toFilter: 'Vanne sur filtration, système en automatique. Puis touchez le tag Vanne OK.',
      photoController: 'Photographiez le coffret en automatique.', valveCleared: 'Contrôle vanne validé.',
      noBackwash: 'Pas de contre-lavage noté. Vanne notée.', hoseOn: 'Tuyau ouvert.', hoseOff: 'Tuyau fermé.', pad: 'Local technique.',
      unknownTag: 'Tag inconnu.', otherTag: n => 'Ce tag appartient à ' + n + '.', photoSaved: 'Photo enregistrée.',
      leftZone: 'Vous partez avec des points ouverts. ', backAtPool: 'De retour à la piscine.', hoseReminder: 'Le tuyau est ouvert depuis un moment. Vérifiez le niveau.',
      backwashLong: 'Contre-lavage de plus de cinq minutes !', notHeard: 'Rien entendu.', saved: 'Enregistré.', cancelled: 'Annulé.',
      lang: 'Français.', locationSaved: 'Position enregistrée.', noGps: 'Pas encore de position GPS.',
      tagSetup: r => 'Touchez le tag ' + r + '.', tagSaved: r => 'Tag ' + r + ' enregistré.', setupDone: 'Tous les tags sont enregistrés.',
      overridden: 'Dérogation enregistrée.', closeQ: 'Fermer la visite ?', bigQty: 'Attention : quantité au-dessus du maximum habituel.'
    }
  };
  const L = () => (visit && visit.lang) || 'EN';
  const m = k => M[L()][k];

  // ---------- Sound, speech, vibration ----------
  let audio;
  function unlockAudio() {
    try { if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch (e) { /* no audio */ }
  }
  function beep(freq, ms, vol) {
    if (!audio) return;
    try {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = freq || 880; g.gain.value = vol || 0.2; o.connect(g); g.connect(audio.destination);
      o.start(); o.stop(audio.currentTime + (ms || 120) / 1000);
    } catch (e) { /* ignore */ }
  }
  function say(text, lang) {
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = (lang || L()) === 'FR' ? 'fr-FR' : 'en-GB'; u.rate = 1.05;
      speechSynthesis.speak(u);
    } catch (e) { /* no tts */ }
  }
  const vibrate = p => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) { /* ignore */ } };
  let toastTimer;
  function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add('hidden'), 3500); }

  // ---------- Alarm ----------
  const alarms = {}; let alarmLoop = null, silencedUntil = 0;
  function startAlarm(kind, text) {
    alarms[kind] = text; showAlarm();
    if (!alarmLoop) alarmLoop = setInterval(() => {
      if (Date.now() < silencedUntil) return;
      beep(1200, 250, 0.5); setTimeout(() => beep(900, 250, 0.5), 300); vibrate([400, 150, 400]);
    }, 1200);
  }
  function stopAlarm(kind) {
    delete alarms[kind];
    if (!Object.keys(alarms).length) { clearInterval(alarmLoop); alarmLoop = null; $('#alarm').classList.add('hidden'); } else showAlarm();
  }
  function showAlarm() { $('#alarmText').textContent = Object.values(alarms).join(' · '); $('#alarm').classList.remove('hidden'); }
  function silenceAlarm() { silencedUntil = Date.now() + 60000; $('#alarm').classList.add('hidden'); setTimeout(() => { if (Object.keys(alarms).length) showAlarm(); }, 60000); }
  $('#alarmSilence').onclick = () => { silenceAlarm(); sayMissing(); };

  // ---------- Modal ----------
  let modal = null;
  function ask(o) {
    modal = o;
    $('#modalTitle').textContent = o.title || ''; $('#modalText').textContent = o.text || ''; $('#modalExtra').textContent = o.extra || '';
    $('#modalYes').textContent = o.yesLabel || 'Yes'; $('#modalNo').textContent = o.noLabel || 'No';
    $('#modal').classList.remove('hidden');
    if (o.speak) say(o.speak, o.lang);
  }
  function closeModal(yes, long) {
    const o = modal; modal = null; $('#modal').classList.add('hidden');
    if (!o) return;
    if (long && o.long) o.long(); else if (yes) o.yes && o.yes(); else o.no && o.no();
  }
  $('#modalYes').onclick = () => closeModal(true);
  $('#modalNo').onclick = () => closeModal(false);

  // ---------- Buttons (Bluetooth remote / keyboard) ----------
  let learning = null; const press = { role: null, timer: null, long: false };
  function keyRole(k) { if (cfg.primary.includes(k)) return 'primary'; if (cfg.secondary.includes(k)) return 'secondary'; return null; }
  document.addEventListener('keydown', e => {
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    unlockAudio(); startNfc();
    if (learning) { e.preventDefault(); cfg[learning] = [e.key]; LS.set('cfg', cfg); toast(learning + ' button = "' + e.key + '"'); learning = null; render(); return; }
    const role = keyRole(e.key); if (!role) return;
    e.preventDefault(); if (e.repeat) return;
    press.role = role; press.long = false; clearTimeout(press.timer);
    press.timer = setTimeout(() => { press.long = true; onButton(role, true); }, 800);
  });
  document.addEventListener('keyup', e => {
    const role = keyRole(e.key); if (!role || press.role !== role) return;
    e.preventDefault(); clearTimeout(press.timer);
    if (!press.long) onButton(role, false);
    press.role = null;
  });
  document.addEventListener('pointerdown', () => { unlockAudio(); startNfc(); }, { passive: true });

  let pendingAck = null, chooser = null;
  function onButton(role, long) {
    vibrate(30);
    if (modal) { closeModal(role === 'primary', long); return; }
    if (!$('#camera').classList.contains('hidden')) { role === 'primary' ? snap() : closeCamera(); return; }
    if (Object.keys(alarms).length && !$('#alarm').classList.contains('hidden')) {
      if (pendingAck && alarms.backwash) { const f = pendingAck; pendingAck = null; f(); return; }
      silenceAlarm(); sayMissing(); return;
    }
    if (chooser) { role === 'primary' ? chooser.pick() : chooser.next(); return; }
    if (!visit) {
      if (role === 'primary' && candidate.client) askStart(candidate.client);
      else if (role === 'primary' || long) openChooser();
      return;
    }
    if (pendingAck) { const f = pendingAck; pendingAck = null; f(); return; }
    if (role === 'primary') long ? tryClose(false) : listen();
    else long ? openSetup() : openCamera();
  }

  // ---------- Clients ----------
  const clientById = id => clients.find(c => String(c.ClientID) === String(id));
  const vClient = () => visit ? (clientById(visit.clientId) || { ClientID: visit.clientId, Name: visit.name }) : null;
  const ROLES = [['Tag_Pad', 'Pad'], ['Tag_Backwash', 'Backwash'], ['Tag_ValveOK', 'Valve OK'], ['Tag_Hose', 'Hose']];
  const productNames = () => { const o = {}; products.forEach(p => { o[p.Product] = (L() === 'FR' ? p.Name_FR : p.Name_EN) || p.Product; }); return o; };

  async function loadClients() {
    if (!cfg.url || !cfg.key) { toast('Enter the web app URL and key in Settings'); return false; }
    try {
      const r = await fetch(cfg.url + (cfg.url.includes('?') ? '&' : '?') + 'api=clients&key=' + encodeURIComponent(cfg.key)).then(x => x.json());
      if (!r.ok) throw new Error(r.error || 'error');
      clients = r.clients; products = r.products; LS.set('clients', clients); LS.set('products', products); LS.set('clientsAt', nowIso());
      toast(clients.length + ' clients loaded'); render(); return true;
    } catch (e) { toast('Could not load clients: ' + e.message); return false; }
  }

  // ---------- GPS ----------
  let pos = null; const candidate = { client: null, since: 0 }; const snooze = {};
  function dist(a, b, c, d) {
    const R = 6371000, toR = x => x * Math.PI / 180, dLat = toR(c - a), dLng = toR(d - b);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a)) * Math.cos(toR(c)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function nearest(limit) {
    if (!pos) return clients.slice().sort((a, b) => String(a.Name).localeCompare(String(b.Name))).slice(0, limit || 99).map(c => ({ c, d: null }));
    return clients.map(c => ({ c, d: (num(c.Lat) !== null && num(c.Lng) !== null) ? dist(pos.lat, pos.lng, num(c.Lat), num(c.Lng)) : null }))
      .sort((a, b) => (a.d === null) - (b.d === null) || (a.d || 0) - (b.d || 0) || String(a.c.Name).localeCompare(String(b.c.Name)))
      .slice(0, limit || 99);
  }
  function onPos(p) {
    pos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, speed: p.coords.speed, t: Date.now() };
    evaluateZone(); renderStatus();
  }
  // Runs on every GPS fix and every 3 s (a parked phone may get few fixes)
  function evaluateZone() {
    if (!pos) return;
    const slack = Math.min(pos.acc || 0, 50);
    if (!visit) {
      const n = nearest(1)[0];
      const inZone = n && n.d !== null && n.d <= (num(n.c.ZoneRadius_m) || 75) + slack;
      if (inZone && !(snooze[n.c.ClientID] > Date.now()) && !(pos.speed > 3)) {
        if (candidate.client !== n.c) { candidate.client = n.c; candidate.since = Date.now(); }
        else if (Date.now() - candidate.since > 15000 && !modal && !chooser) { candidate.since = Date.now() + 600000; askStart(n.c); }
      } else { candidate.client = null; }
    } else {
      const c = vClient();
      if (c && num(c.Lat) !== null) {
        const d = dist(pos.lat, pos.lng, num(c.Lat), num(c.Lng));
        if (d > (num(c.ZoneRadius_m) || 75) + 40 + slack) {
          if (!visit.outsideSince) visit.outsideSince = Date.now();
          if (Date.now() - visit.outsideSince >= 8000) onLeftZone();
        } else {
          if (alarms.leave) { stopAlarm('leave'); say(m('backAtPool')); }
          visit.outsideSince = 0; visit.leftHandled = false;
        }
      }
    }
  }
  setInterval(evaluateZone, 3000);
  function startGps() {
    if (!navigator.geolocation) return;
    navigator.geolocation.watchPosition(onPos, e => { pos = null; renderStatus(); console.warn(e.message); }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  }

  // ---------- Visit ----------
  function askStart(c) {
    ask({
      title: 'New visit', text: M.EN.arrived(c.Name), speak: M[c.Language === 'EN' ? 'EN' : 'FR'].arrived(c.Name), lang: c.Language === 'EN' ? 'EN' : 'FR',
      yesLabel: 'Yes, start', noLabel: 'Not now',
      yes: () => startVisit(c), no: () => { snooze[c.ClientID] = Date.now() + 30 * 60000; candidate.client = null; }, long: () => openChooser()
    });
  }
  function startVisit(c) {
    const t = new Date();
    const id = 'V' + t.getFullYear() + String(t.getMonth() + 1).padStart(2, '0') + String(t.getDate()).padStart(2, '0') +
      String(t.getHours()).padStart(2, '0') + String(t.getMinutes()).padStart(2, '0') + '-' + c.ClientID;
    visit = {
      id, clientId: c.ClientID, name: c.Name, lang: String(c.Language).toUpperCase() === 'EN' ? 'EN' : 'FR', arrival: nowIso(),
      readings: {}, doses: [], tasks: [], internalNote: '', customerNote: '', skimmerLeft: '', photos: [],
      filterWashed: false, valve: 'none', valveReason: '', backwashAt: null, rinseAckAt: null, prompted: {}, lastBuzz: 0,
      hose: 'none', hoseOn: null, hoseOff: null, hoseReason: '', outsideSince: 0, setup: null
    };
    chooser = null; saveVisit(); say(m('started')(c.Name)); render(); requestWake();
  }
  function missing() {
    if (!visit) return [];
    const out = [];
    if (!visit.readings.Arrival) out.push('readings');
    if (!visit.photos.length) out.push('photo');
    if (visit.valve === 'armed' || visit.valve === 'needPhoto') out.push('valve');
    if (visit.hose === 'on') out.push('hose');
    if (visit.doses.length && !visit.readings.Departure) out.push('departure');
    return out;
  }
  function sayMissing() { const mi = missing(); if (mi.length) say(m('missing') + mi.map(k => m(k)).join(', ') + '.'); }
  function tryClose(auto) {
    const mi = missing();
    if (mi.length) { sayMissing(); toast('Still to do: ' + mi.map(k => M.EN[k]).join(', ')); return; }
    if (auto) { closeVisit(); return; }
    ask({ title: 'Close visit', text: M.EN.closeQ, speak: m('closeQ'), yes: closeVisit, no: () => { } });
  }
  function onLeftZone() {
    if (!visit || visit.leftHandled) return;
    visit.leftHandled = true;
    const mi = missing();
    if (!mi.length) { closeVisit(); return; }
    startAlarm('leave', 'You are leaving ' + visit.name + ' with: ' + mi.map(k => M.EN[k]).join(', '));
    say(m('leftZone') + m('missing') + mi.map(k => m(k)).join(', '));
  }
  async function closeVisit() {
    const v = visit; if (!v) return;
    v.departure = nowIso();
    const readings = [];
    ['Arrival', 'Departure'].forEach(st => { if (v.readings[st]) readings.push(Object.assign({ Stage: st, Source: 'voice' }, v.readings[st])); });
    const job = {
      visit: {
        VisitID: v.id, ClientID: v.clientId, Arrival: v.arrival, Departure: v.departure, FilterWashed: v.filterWashed,
        ValveCheck: v.valve === 'cleared' ? 'Cleared' : (v.valve === 'override' ? 'Override' : 'Not needed'), ValveOverrideReason: v.valveReason,
        HoseCheck: v.hose === 'off' ? 'Off' : (v.hose === 'override' ? 'Override' : 'Not needed'), HoseOn: v.hoseOn, HoseOff: v.hoseOff,
        Tasks: v.tasks, CustomerNote: v.customerNote, InternalNote: (v.internalNote + (v.hoseReason ? ' [Hose override: ' + v.hoseReason + ']' : '')).trim(),
        SkimmerLeft: v.skimmerLeft, Readings: readings, Doses: v.doses
      },
      photos: v.photos.map(p => ({ id: p.id, type: p.type, time: p.time }))
    };
    await idb.put('outbox', v.id, job);
    today.visits.push({ id: v.id, name: v.name, arrival: v.arrival, departure: v.departure }); LS.set('today', today);
    visit = null; saveVisit(); stopAlarm('leave'); stopAlarm('backwash'); pendingAck = null;
    say(M[v.lang].closed, v.lang); render(); sync();
  }

  // ---------- Voice input ----------
  let rec = null;
  function listen() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('Voice input not available in this browser'); return; }
    if (rec) { try { rec.abort(); } catch (e) { /* ignore */ } }
    speechSynthesis.cancel();
    rec = new SR(); rec.lang = L() === 'FR' ? 'fr-FR' : 'en-GB'; rec.interimResults = false; rec.maxAlternatives = 5; rec.continuous = false;
    let got = false;
    rec.onresult = e => { got = true; handleUtterance(Array.from(e.results[0]).map(a => a.transcript)); };
    rec.onerror = e => { if (e.error !== 'aborted') toast('Voice: ' + e.error); };
    rec.onend = () => { $('#listening').classList.add('hidden'); if (!got) say(m('notHeard')); rec = null; };
    beep(880, 90); $('#listening').classList.remove('hidden');
    setTimeout(() => { try { rec && rec.start(); } catch (e) { /* ignore */ } }, 150);
  }
  function handleUtterance(alts) {
    if (!visit) return;
    let best = null;
    for (const a of alts) {
      const r = P.parse(a, L(), products);
      if (!best || (r.actions.length && !r.unknown.length) || (!best.r.actions.length && r.actions.length)) best = { a, r };
      if (r.actions.length && !r.unknown.length) break;
    }
    const r = best.r;
    const langAct = r.actions.find(x => x.type === 'language');
    if (langAct) { visit.lang = langAct.lang; saveVisit(); say(M[visit.lang].lang, visit.lang); render(); return; }
    const rb = P.readBack(r, L(), productNames());
    if (!r.actions.length) { say(rb.problems || P.LABEL[L()].notUnderstood); toast('Heard: "' + best.a + '"'); return; }
    if (r.actions.length === 1 && r.actions[0].type === 'close') { tryClose(false); return; }
    let warn = '';
    r.actions.filter(x => x.type === 'dose').forEach(d => {
      const p = products.find(pp => pp.Product === d.product); const mx = p && num(p.MaxPerVisit);
      if (mx !== null && mx !== undefined && d.qty > mx) warn = m('bigQty');
    });
    const spoken = [rb.text, rb.problems, warn, rb.confirm].filter(Boolean).join('. ');
    ask({
      title: 'Heard', text: rb.text, extra: [rb.problems, warn].filter(Boolean).join(' · ') + (best.a ? '  ("' + best.a + '")' : ''),
      speak: spoken, yesLabel: 'Confirm', noLabel: 'Cancel',
      yes: () => { applyActions(r.actions); beep(1320, 80); say(m('saved')); }, no: () => say(m('cancelled'))
    });
  }
  function applyActions(acts) {
    acts.forEach(a => {
      if (a.type === 'readings') {
        const st = a.stage || (visit.doses.length ? 'Departure' : 'Arrival');
        visit.readings[st] = Object.assign(visit.readings[st] || {}, a.values, { Time: nowIso() });
      } else if (a.type === 'dose') visit.doses.push({ Product: a.product, Quantity: a.qty, Unit: a.unit, Time: nowIso() });
      else if (a.type === 'task') { if (!visit.tasks.includes(a.text)) visit.tasks.push(a.text); }
      else if (a.type === 'note') visit.internalNote = (visit.internalNote ? visit.internalNote + ' | ' : '') + a.text;
      else if (a.type === 'customerNote') visit.customerNote = (visit.customerNote ? visit.customerNote + ' ' : '') + a.text;
      else if (a.type === 'skimmer') visit.skimmerLeft = a.text;
      else if (a.type === 'overrideValve') { if (visit.valve === 'armed' || visit.valve === 'needPhoto') { visit.valve = 'override'; visit.valveReason = a.reason || '(no reason given)'; stopAlarm('backwash'); pendingAck = null; say(m('overridden')); } }
      else if (a.type === 'overrideHose') { if (visit.hose === 'on') { visit.hose = 'override'; visit.hoseReason = a.reason || '(no reason given)'; say(m('overridden')); } }
      else if (a.type === 'setLocation') saveLocation();
      else if (a.type === 'close') tryClose(false);
    });
    saveVisit(); render();
  }

  // ---------- NFC ----------
  let nfcState = 'NDEFReader' in window ? 'off' : 'unsupported';
  async function startNfc() {
    if (nfcState !== 'off') return;
    nfcState = 'starting';
    try {
      const r = new NDEFReader(); await r.scan(); nfcState = 'on';
      r.onreading = ev => onTag(ev.serialNumber || '');
      r.onreadingerror = () => toast('Tag not read – hold the phone still on the tag');
    } catch (e) { nfcState = 'off'; console.warn('NFC', e); }
    renderStatus();
  }
  function onTag(serial) {
    if (!serial) { toast('Tag has no ID'); return; }
    beep(1500, 60); vibrate(80);
    if (visit && visit.setup) { setupTag(serial); return; }
    if (!visit) {
      const c = clients.find(cc => ROLES.some(([f]) => String(cc[f] || '') === serial));
      if (c) askStart(c); else say(M.EN.unknownTag, 'EN');
      return;
    }
    const c = vClient();
    const roleEntry = ROLES.find(([f]) => String(c[f] || '') === serial);
    if (!roleEntry) {
      const other = clients.find(cc => ROLES.some(([f]) => String(cc[f] || '') === serial));
      say(other ? m('otherTag')(other.Name) : m('unknownTag')); return;
    }
    const role = roleEntry[1];
    if (role === 'Pad') { visit.padAt = nowIso(); say(m('pad')); }
    else if (role === 'Backwash') {
      visit.filterWashed = true;
      if (visit.valve !== 'armed') { visit.valve = 'armed'; visit.backwashAt = nowIso(); visit.rinseAckAt = null; visit.prompted = {}; }
      say(m('backwash'));
    } else if (role === 'Valve OK') {
      if (visit.valve === 'armed') { visit.valve = 'needPhoto'; stopAlarm('backwash'); pendingAck = null; say(m('photoController')); setTimeout(openCamera, 1500); }
      else if (visit.valve === 'needPhoto') say(m('photoController'));
      else say(m('noBackwash'));
    } else if (role === 'Hose') {
      if (visit.hose !== 'on') { visit.hose = 'on'; visit.hoseOn = nowIso(); visit.hoseOff = null; visit.prompted.hose = false; say(m('hoseOn')); }
      else { visit.hose = 'off'; visit.hoseOff = nowIso(); say(m('hoseOff')); }
    }
    saveVisit(); render();
  }

  // ---------- Pool setup (location + tags) ----------
  function openSetup() {
    if (!visit) return;
    ask({
      title: 'Set up ' + visit.name, text: 'Register the 4 NFC tags now? (Location is saved first.)', yesLabel: 'Start setup', noLabel: 'Cancel',
      yes: () => { saveLocation(); visit.setup = { step: 0 }; saveVisit(); say(m('tagSetup')(ROLES[0][1])); render(); }
    });
  }
  function setupTag(serial) {
    const c = vClient(); const [field, role] = ROLES[visit.setup.step];
    const dupe = ROLES.find(([f]) => f !== field && String(c[f] || '') === serial);
    if (dupe) { toast('That tag is already the ' + dupe[1] + ' tag'); return; }
    c[field] = serial; LS.set('clients', clients);
    post({ action: 'setClient', clientId: c.ClientID, fields: { [field]: serial } }).catch(() => queueClientUpdate(c.ClientID, field, serial));
    say(m('tagSaved')(role));
    visit.setup.step++;
    if (visit.setup.step >= ROLES.length) { visit.setup = null; setTimeout(() => say(m('setupDone')), 1200); }
    else { const nextRole = ROLES[visit.setup.step][1]; setTimeout(() => say(m('tagSetup')(nextRole)), 1200); }
    saveVisit(); render();
  }
  function saveLocation() {
    if (!visit || !pos) { say(m('noGps')); return; }
    const c = vClient(); c.Lat = Number(pos.lat.toFixed(6)); c.Lng = Number(pos.lng.toFixed(6)); LS.set('clients', clients);
    post({ action: 'setClient', clientId: c.ClientID, fields: { Lat: c.Lat, Lng: c.Lng } }).catch(() => { queueClientUpdate(c.ClientID, 'Lat', c.Lat); queueClientUpdate(c.ClientID, 'Lng', c.Lng); });
    say(m('locationSaved'));
  }
  function queueClientUpdate(id, field, value) { const q = LS.get('clientQueue', []); q.push({ id, field, value }); LS.set('clientQueue', q); }

  // ---------- Camera ----------
  let stream = null;
  function photoType() {
    if (visit.valve === 'needPhoto') return 'Controller';
    if (!visit.photos.some(p => p.type === 'Arrival')) return 'Arrival';
    return 'PoolClean';
  }
  const TYPE_LABEL = { Arrival: 'Arrival photo', PoolClean: 'Pool clean photo', Controller: 'Controller on AUTO' };
  async function openCamera() {
    if (!visit) return;
    $('#camLabel').textContent = TYPE_LABEL[photoType()] + ' – press button to take';
    $('#camera').classList.remove('hidden');
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      $('#video').srcObject = stream;
    } catch (e) {
      $('#camera').classList.add('hidden'); toast('Camera not available – using phone camera');
      $('#fileFallback').click();
    }
  }
  function closeCamera() {
    $('#camera').classList.add('hidden');
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  }
  async function storePhoto(source, w, h) {
    const scale = Math.min(1, 1280 / Math.max(w, h));
    const cv = document.createElement('canvas'); cv.width = Math.round(w * scale); cv.height = Math.round(h * scale);
    cv.getContext('2d').drawImage(source, 0, 0, cv.width, cv.height);
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.75));
    const type = photoType(); const id = visit.id + '_' + Date.now();
    await idb.put('photos', id, blob);
    visit.photos.push({ id, type, time: nowIso() });
    if (type === 'Controller') { visit.valve = 'cleared'; say(m('valveCleared')); } else say(m('photoSaved'));
    saveVisit(); render();
  }
  async function snap() {
    const v = $('#video');
    if (!v.videoWidth) return;
    beep(2000, 40); $('#camera').classList.add('flash'); setTimeout(() => $('#camera').classList.remove('flash'), 300);
    await storePhoto(v, v.videoWidth, v.videoHeight);
    closeCamera();
  }
  $('#camSnap').onclick = snap; $('#camClose').onclick = closeCamera;
  $('#fileFallback').onchange = async e => {
    const f = e.target.files[0]; if (!f || !visit) return;
    const img = await createImageBitmap(f); await storePhoto(img, img.width, img.height); e.target.value = '';
  };

  // ---------- Timers ----------
  setInterval(() => {
    if (!visit) return;
    const c = vClient() || {};
    if (visit.valve === 'armed' && visit.backwashAt) {
      const el = (Date.now() - Date.parse(visit.backwashAt)) / 60000;
      const bw = num(c.BackwashMin) || 3, rinse = num(c.RinseMin) || 1;
      if (!visit.rinseAckAt) {
        if (el >= bw && !visit.prompted.rinse) { visit.prompted.rinse = true; pendingAck = ackRinse; say(m('rinse')); saveVisit(); }
        if (el >= 5 && !alarms.backwash) { pendingAck = ackRinse; startAlarm('backwash', 'Backwash running over 5 minutes – press the button when rinsing'); say(m('backwashLong')); }
      } else {
        const el2 = (Date.now() - Date.parse(visit.rinseAckAt)) / 60000;
        if (el2 >= rinse && !visit.prompted.filter) { visit.prompted.filter = true; say(m('toFilter')); saveVisit(); }
      }
      if (Date.now() - (visit.lastBuzz || 0) > 120000) { vibrate([300, 100, 300]); visit.lastBuzz = Date.now(); }
    }
    if (visit.hose === 'on' && visit.hoseOn && num(c.HoseReminderMin) && !visit.prompted.hose &&
        (Date.now() - Date.parse(visit.hoseOn)) / 60000 >= num(c.HoseReminderMin)) { visit.prompted.hose = true; say(m('hoseReminder')); saveVisit(); }
    const t = $('#timer'); if (t) t.textContent = mins(visit.arrival);
  }, 1000);
  function ackRinse() { if (!visit) return; visit.rinseAckAt = nowIso(); stopAlarm('backwash'); say(m('rinsing')); saveVisit(); render(); }
  const mins = iso => { const s = Math.floor((Date.now() - Date.parse(iso)) / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

  // ---------- Sync ----------
  let syncing = false, syncErr = '', pendingCount = 0;
  const post = body => fetch(cfg.url, { method: 'POST', body: JSON.stringify(Object.assign({ key: cfg.key }, body)) }).then(r => r.json());
  const blobToB64 = b => new Promise(res => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(b); });
  async function sync() {
    const keys = await idb.keys('outbox'); pendingCount = keys.length; renderStatus();
    if (syncing || !cfg.url || !navigator.onLine) return;
    syncing = true; syncErr = '';
    try {
      const q = LS.get('clientQueue', []);
      while (q.length) { const u = q[0]; const r = await post({ action: 'setClient', clientId: u.id, fields: { [u.field]: u.value } }); if (!r.ok) throw new Error(r.error); q.shift(); LS.set('clientQueue', q); }
      for (const k of keys) {
        const job = await idb.get('outbox', k);
        for (const ph of job.photos) {
          if (ph.fileId || ph.missing) continue;
          const blob = await idb.get('photos', ph.id);
          if (!blob) { ph.missing = true; continue; }
          const r = await post({ action: 'savePhoto', visitId: job.visit.VisitID, clientId: job.visit.ClientID, type: ph.type, name: job.visit.VisitID + '_' + ph.type + '_' + ph.id.split('_').pop() + '.jpg', data: await blobToB64(blob) });
          if (!r.ok) throw new Error(r.error);
          ph.fileId = r.fileId; await idb.put('outbox', k, job);
        }
        job.visit.Photos = job.photos.filter(p => p.fileId).map(p => ({ Type: p.type, DriveFileId: p.fileId, Time: p.time }));
        const r = await post({ action: 'saveVisit', visit: job.visit });
        if (!r.ok) throw new Error(r.error);
        for (const ph of job.photos) await idb.del('photos', ph.id);
        await idb.del('outbox', k);
      }
      LS.set('lastSync', nowIso());
    } catch (e) { syncErr = e.message; console.warn('sync', e); }
    finally { syncing = false; pendingCount = (await idb.keys('outbox')).length; render(); }
  }
  window.addEventListener('online', sync);
  setInterval(sync, 60000);

  // ---------- Wake lock ----------
  let wake = null;
  async function requestWake() { try { if ('wakeLock' in navigator && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch (e) { /* ignore */ } }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { requestWake(); sync(); } });

  // ---------- Chooser ----------
  function openChooser() {
    const list = nearest(8).map(x => x.c);
    if (!list.length) { toast('No clients loaded – open Settings'); return; }
    chooser = {
      list, i: 0,
      next() { this.i = (this.i + 1) % this.list.length; render(); say(this.list[this.i].Name, 'EN'); },
      pick() { const c = this.list[this.i]; chooser = null; startVisit(c); }
    };
    render(); say('Choose client. ' + list[0].Name, 'EN');
  }

  // ---------- Rendering ----------
  let screen = 'main';
  function renderStatus() {
    const gps = pos ? 'GPS ±' + Math.round(pos.acc) + 'm' : 'GPS –';
    const nfc = nfcState === 'on' ? 'NFC ✓' : (nfcState === 'unsupported' ? 'NFC ✗' : 'NFC (tap screen)');
    const sy = pendingCount ? '⟳ ' + pendingCount + ' to send' : (syncErr ? '⚠ sync' : '✓ synced');
    $('#barStatus').innerHTML = '<span>' + gps + '</span><span>' + nfc + '</span><span>' + sy + '</span>';
  }
  function fmtVal(v) { return v == null ? '–' : (typeof v === 'string' ? v : String(v)); }
  function render() {
    renderStatus();
    const view = $('#view'), act = $('#actions');
    if (screen === 'settings') return renderSettings(view, act);
    if (chooser) {
      $('#barTitle').textContent = 'Choose client';
      view.innerHTML = '<div class="list">' + chooser.list.map((c, i) =>
        '<button class="item' + (i === chooser.i ? ' sel' : '') + '" data-i="' + i + '">' + esc(c.Name) + '<div class="quiet">' + esc(c.Address || '') + '</div></button>').join('') + '</div>';
      view.querySelectorAll('button.item').forEach(b => b.onclick = () => { chooser.i = Number(b.dataset.i); chooser.pick(); });
      act.innerHTML = '<button class="btn secondary" id="chNext">Next</button><button class="btn primary" id="chPick">Start visit</button>';
      $('#chNext').onclick = () => chooser.next(); $('#chPick').onclick = () => chooser.pick();
      return;
    }
    if (!visit) return renderHome(view, act);
    renderVisit(view, act);
  }
  function renderHome(view, act) {
    $('#barTitle').textContent = 'Pool Logger';
    const near = nearest(5);
    view.innerHTML =
      '<div class="card"><div class="big">Waiting for the next pool</div><div class="quiet">The app asks when you stop at a client. Or press the button to choose.</div></div>' +
      (!cfg.url ? '<div class="card"><b>First time?</b> Open Settings and enter the web app URL and key from the sheet.</div>' : '') +
      '<div class="card"><h2>Nearby clients</h2><div class="list">' + (near.length ? near.map(x =>
        '<button class="item" data-id="' + esc(x.c.ClientID) + '">' + esc(x.c.Name) + '<div class="quiet">' +
        (x.d !== null ? Math.round(x.d) + ' m' : (num(x.c.Lat) === null ? 'location not set yet' : '')) + '</div></button>').join('') : '<div class="quiet">No clients loaded.</div>') + '</div></div>' +
      '<div class="card"><h2>Today</h2>' + (today.visits.length ? today.visits.map(v => '<div class="row"><span>' + esc(v.name) + '</span><span class="quiet">' +
        new Date(v.arrival).toTimeString().slice(0, 5) + '–' + new Date(v.departure).toTimeString().slice(0, 5) + '</span></div>').join('') : '<div class="quiet">No visits yet.</div>') +
      (pendingCount ? '<div class="quiet">' + pendingCount + ' visit(s) waiting to upload' + (syncErr ? ' – ' + esc(syncErr) : '') + '</div>' : '') + '</div>';
    view.querySelectorAll('button.item').forEach(b => b.onclick = () => { const c = clientById(b.dataset.id); if (c) askStart(c); });
    act.innerHTML = '<button class="btn secondary" id="goSettings">Settings</button><button class="btn primary" id="goChoose">Choose client</button>';
    $('#goSettings').onclick = () => { screen = 'settings'; render(); };
    $('#goChoose').onclick = openChooser;
  }
  function chk(state, label, sub) { return '<div class="chk ' + state + '">' + label + (sub ? '<small>' + sub + '</small>' : '') + '</div>'; }
  function renderVisit(view, act) {
    const v = visit, c = vClient() || {};
    $('#barTitle').innerHTML = esc(v.name) + ' · <span id="timer">' + mins(v.arrival) + '</span>';
    const valveState = { none: ['na', 'Valve', 'no backwash'], armed: ['bad', 'Valve OPEN', 'tap Valve OK tag'], needPhoto: ['bad', 'Valve', 'photo of controller'], cleared: ['ok', 'Valve ✓', 'on filter, auto'], override: ['ok', 'Valve (override)', esc(v.valveReason)] }[v.valve];
    const hoseState = { none: ['na', 'Hose', 'not used'], on: ['bad', 'Hose ON', 'tap Hose tag to close'], off: ['ok', 'Hose ✓', 'off'], override: ['ok', 'Hose (override)', esc(v.hoseReason)] }[v.hose];
    const params = ['pH', 'FreeCl', 'CYA', 'TA', 'Salt_gL', 'Temp_C'];
    const names = { pH: 'pH', FreeCl: 'Free Cl', CYA: 'CYA', TA: 'TA', Salt_gL: 'Salt g/L', Temp_C: 'Temp °C' };
    const A = v.readings.Arrival || {}, D = v.readings.Departure || {};
    const rows = params.filter(p => A[p] != null || D[p] != null).map(p => '<tr><td>' + names[p] + '</td><td>' + fmtVal(A[p]) + '</td><td>' + fmtVal(D[p]) + '</td></tr>').join('');
    const pn = productNames();
    view.innerHTML =
      (v.setup ? '<div class="card" style="border:3px solid var(--blue)"><div class="big">Setup: tap the ' + ROLES[v.setup.step][1] + ' tag</div><div class="quiet">Tag ' + (v.setup.step + 1) + ' of 4</div></div>' : '') +
      (c.GateCode ? '<div class="card"><span class="tag">Gate code ' + esc(c.GateCode) + '</span> <span class="tag">' + v.lang + '</span></div>' : '') +
      '<div class="card"><h2>Before leaving</h2><div class="checks">' +
        chk(v.readings.Arrival ? 'ok' : 'todo', 'Readings', v.readings.Arrival ? 'arrival ✓' : 'say them') +
        chk(v.photos.length ? 'ok' : 'todo', 'Photo', v.photos.length + ' taken') +
        chk(valveState[0], valveState[1], valveState[2]) + chk(hoseState[0], hoseState[1], hoseState[2]) +
        (v.doses.length ? chk(v.readings.Departure ? 'ok' : 'todo', 'Departure readings', 'chemicals added') : '') +
      '</div></div>' +
      '<div class="card"><h2>Water</h2>' + (rows ? '<table class="rd"><tr><th></th><th>Arrival</th><th>Departure</th></tr>' + rows + '</table>' : '<div class="quiet">Press the button and say e.g. "pH 7.4, chlorine 1.5, stabiliser 40"</div>') + '</div>' +
      (v.doses.length ? '<div class="card"><h2>Products</h2>' + v.doses.map(d => '<div class="row"><span>' + esc(pn[d.Product] || d.Product) + '</span><b>' + d.Quantity + ' ' + esc(d.Unit) + '</b></div>').join('') + '</div>' : '') +
      ((v.tasks.length || v.filterWashed || v.skimmerLeft) ? '<div class="card"><h2>Work</h2>' + (v.filterWashed ? '<div class="row">Filter washed</div>' : '') + v.tasks.map(t => '<div class="row">' + esc(t) + '</div>').join('') + (v.skimmerLeft ? '<div class="row">Skimmer: ' + esc(v.skimmerLeft) + '</div>' : '') + '</div>' : '') +
      ((v.customerNote || v.internalNote) ? '<div class="card"><h2>Notes</h2>' + (v.customerNote ? '<div class="row">Customer: ' + esc(v.customerNote) + '</div>' : '') + (v.internalNote ? '<div class="row">Internal: ' + esc(v.internalNote) + '</div>' : '') + '</div>' : '') +
      '<div class="card"><button class="btn small secondary" id="langBtn">Voice: ' + (v.lang === 'FR' ? 'Français' : 'English') + '</button> ' +
      '<button class="btn small secondary" id="setupBtn">Set up pool</button> <button class="btn small secondary" id="closeBtn">Close visit</button></div>';
    $('#langBtn').onclick = () => { v.lang = v.lang === 'FR' ? 'EN' : 'FR'; saveVisit(); say(M[v.lang].lang, v.lang); render(); };
    $('#setupBtn').onclick = openSetup;
    $('#closeBtn').onclick = () => tryClose(false);
    act.innerHTML = '<button class="btn secondary" id="photoBtn">📷 Photo</button><button class="btn primary" id="speakBtn">🎤 Speak</button>';
    $('#photoBtn').onclick = openCamera; $('#speakBtn').onclick = listen;
  }
  function renderSettings(view, act) {
    $('#barTitle').textContent = 'Settings';
    view.innerHTML =
      '<div class="card"><h2>Connection to your sheet</h2>' +
      '<label>Web app URL</label><input type="url" id="sUrl" value="' + esc(cfg.url) + '" placeholder="https://script.google.com/macros/s/…/exec">' +
      '<label>App key</label><input type="text" id="sKey" value="' + esc(cfg.key) + '" autocomplete="off">' +
      '<p><button class="btn small primary" id="sSave">Save and load clients</button></p>' +
      '<div class="quiet">' + clients.length + ' clients loaded' + (LS.get('clientsAt', '') ? ' (' + new Date(LS.get('clientsAt')).toLocaleString() + ')' : '') + '</div></div>' +
      '<div class="card"><h2>Bluetooth button</h2><div class="quiet">Main button: ' + esc(cfg.primary.join(', ')) + '<br>Second button: ' + esc(cfg.secondary.join(', ')) + '</div>' +
      '<p><button class="btn small secondary" id="lP">Learn main button</button> <button class="btn small secondary" id="lS">Learn second button</button> <button class="btn small secondary" id="lR">Reset</button></p>' +
      '<div class="quiet">' + (learning ? '<b>Press the ' + (learning === 'primary' ? 'main' : 'second') + ' button now…</b>' : 'Main: speak / confirm / take photo. Second: photo / cancel. Long press main: close visit. Long press second: set up pool.') + '</div></div>' +
      '<div class="card"><h2>Tests</h2><p><button class="btn small secondary" id="tVoice">Test speech</button> <button class="btn small secondary" id="tNfc">Start NFC</button> <button class="btn small secondary" id="tSync">Upload now</button></p>' +
      '<div class="quiet">NFC: ' + nfcState + ' · Voice input: ' + ((window.SpeechRecognition || window.webkitSpeechRecognition) ? 'yes' : 'no') + ' · Version ' + VERSION + '</div></div>';
    $('#sSave').onclick = async () => { cfg.url = $('#sUrl').value.trim(); cfg.key = $('#sKey').value.trim(); LS.set('cfg', cfg); await loadClients(); sync(); };
    $('#lP').onclick = () => { learning = 'primary'; render(); };
    $('#lS').onclick = () => { learning = 'secondary'; render(); };
    $('#lR').onclick = () => { Object.assign(cfg, DEFAULT_KEYS); LS.set('cfg', cfg); render(); };
    $('#tVoice').onclick = () => { unlockAudio(); say('Pool logger ready.', 'EN'); setTimeout(() => say('Prêt.', 'FR'), 1800); };
    $('#tNfc').onclick = () => { nfcState = nfcState === 'unsupported' ? 'unsupported' : 'off'; startNfc().then(render); };
    $('#tSync').onclick = sync;
    act.innerHTML = '<button class="btn primary" id="sBack">Back</button>';
    $('#sBack').onclick = () => { screen = 'main'; learning = null; render(); };
  }

  // ---------- Start ----------
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
  startGps(); requestWake(); render(); sync();
  if (cfg.url && cfg.key && (!clients.length || Date.now() - Date.parse(LS.get('clientsAt', 0) || 0) > 6 * 3600000)) loadClients();
  window.PoolApp = { onTag, onButton, handleUtterance, onPos, get visit() { return visit; }, get syncState() { return { syncing, syncErr, pendingCount }; }, missing, sync, VERSION };
})();
