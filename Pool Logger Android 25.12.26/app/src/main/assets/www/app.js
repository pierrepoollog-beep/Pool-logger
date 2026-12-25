/* Pool Logger 1.0 – hands-free pool visit logger (web app, also runs inside the Android app) */
'use strict';
(function () {
  const VERSION = '1.0.0';
  const P = window.PoolParser;
  const NATIVE = window.AndroidBridge || null;
  const $ = s => document.querySelector(s);
  const nowIso = () => new Date().toISOString();
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => (v === '' || v == null || isNaN(Number(String(v).replace(',', '.')))) ? null : Number(String(v).replace(',', '.'));
  const uid = p => (p || '') + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // ---------- Storage ----------
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('Storage full'); } }
  };
  const DEFAULT_KEYS = {
    primary: ['Enter', ' ', 'ArrowRight', 'ArrowDown', 'PageDown', 'MediaPlayPause', 'MediaTrackNext'],
    secondary: ['ArrowLeft', 'ArrowUp', 'PageUp', 'Escape', 'Backspace', 'MediaTrackPrevious']
  };
  let cfg = Object.assign({ url: '', key: '', photo: [], autoPhoto: true }, DEFAULT_KEYS, LS.get('cfg', {}));
  let clients = LS.get('clients', []);
  let products = LS.get('products', []);
  let bring = LS.get('bring', []);          // [{id,item,clientId,clientName,addedAt,done,visitId,dirty}]
  let ops = LS.get('ops', []);              // queued sheet updates (customers, bring list)
  let visit = LS.get('visit', null);
  let today = LS.get('today', { date: '', visits: [] });
  if (today.date !== new Date().toDateString()) today = { date: new Date().toDateString(), visits: [] };
  const saveVisit = () => { LS.set('visit', visit); pushNative(); };
  const saveClients = () => { LS.set('clients', clients); pushClients(); };
  const saveBring = () => LS.set('bring', bring);
  const queue = op => { ops.push(op); LS.set('ops', ops); setTimeout(sync, 300); };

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
      areYouAt: n => 'Are you at ' + n + '?', started: n => 'Timer started. ' + n + '.', closed: 'Visit ended. Report will be sent.',
      closedOther: 'Job ended.', blockers: 'Before you leave: ', hose: 'turn off the tap', filter: 'check the valves and touch the filter tag',
      filterOpen: 'Filter check open. Touch the filter tag again when the valves are back to filtration.',
      rinse: 'Rinse now. Press to confirm.', rinsing: 'Rinse started.', toFilter: 'Valve to filter, system to auto. Then touch the filter tag again.',
      filterClosed: 'Valves confirmed.', hoseOn: 'Pool filling. Timer started.', hoseOff: m => 'Tap off. Filled for ' + m + ' minutes.',
      unknownTag: 'Unknown tag.', otherTag: n => 'This tag belongs to ' + n + '.', photoSaved: 'Photo saved.',
      leftZone: 'You are leaving with open items. ', backAtPool: 'Back at the pool.', hoseReminder: 'The pool has been filling a while. Check the level.',
      backwashLong: 'Backwash over five minutes!', notHeard: 'Nothing heard.', saved: 'Saved.', cancelled: 'Cancelled.',
      lang: 'English.', locationSaved: 'Location saved.', noGps: 'No GPS position yet.', tagLinked: r => r + ' tag linked.',
      overridden: 'Override recorded.', endQ: 'End the visit?', bigQty: 'Check: quantity above usual maximum.',
      bringAdded: i => i + ' added to the bring list.', memoSaved: 'Memo saved.'
    },
    FR: {
      areYouAt: n => 'Êtes-vous chez ' + n + ' ?', started: n => 'Minuteur lancé. ' + n + '.', closed: 'Visite terminée. Le rapport va partir.',
      closedOther: 'Travail terminé.', blockers: 'Avant de partir : ', hose: 'fermez le robinet', filter: 'vérifiez les vannes et touchez le tag filtre',
      filterOpen: 'Contrôle filtre ouvert. Touchez le tag filtre quand les vannes sont en filtration.',
      rinse: 'Rinçage maintenant. Appuyez pour confirmer.', rinsing: 'Rinçage commencé.', toFilter: 'Vanne sur filtration, système en automatique. Puis touchez le tag filtre.',
      filterClosed: 'Vannes confirmées.', hoseOn: 'Remplissage en cours. Minuteur lancé.', hoseOff: m => 'Robinet fermé. Remplissage de ' + m + ' minutes.',
      unknownTag: 'Tag inconnu.', otherTag: n => 'Ce tag appartient à ' + n + '.', photoSaved: 'Photo enregistrée.',
      leftZone: 'Vous partez avec des points ouverts. ', backAtPool: 'De retour à la piscine.', hoseReminder: 'Le remplissage dure depuis un moment. Vérifiez le niveau.',
      backwashLong: 'Contre-lavage de plus de cinq minutes !', notHeard: 'Rien entendu.', saved: 'Enregistré.', cancelled: 'Annulé.',
      lang: 'Français.', locationSaved: 'Position enregistrée.', noGps: 'Pas encore de position GPS.', tagLinked: r => 'Tag ' + r + ' associé.',
      overridden: 'Dérogation enregistrée.', endQ: 'Terminer la visite ?', bigQty: 'Attention : quantité au-dessus du maximum habituel.',
      bringAdded: i => i + ' ajouté à la liste à apporter.', memoSaved: 'Mémo enregistré.'
    }
  };
  const L = () => (visit && visit.lang) || 'EN';
  const m = k => M[L()][k];

  // ---------- Sound, speech, vibration ----------
  let audio;
  function unlockAudio() { try { if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch (e) { /* none */ } }
  function beep(freq, ms, vol) {
    if (!audio) return;
    try {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = freq || 880; g.gain.value = vol || 0.2; o.connect(g); g.connect(audio.destination);
      o.start(); o.stop(audio.currentTime + (ms || 120) / 1000);
    } catch (e) { /* ignore */ }
  }
  function say(text, lang) {
    if (NATIVE) { try { NATIVE.speak(String(text), lang || L()); } catch (e) { /* ignore */ } return; }
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = (lang || L()) === 'FR' ? 'fr-FR' : 'en-GB'; u.rate = 1.05; speechSynthesis.speak(u);
    } catch (e) { /* no tts */ }
  }
  const vibrate = p => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) { /* ignore */ } };
  let toastTimer;
  function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add('hidden'), 3500); }

  // ---------- Alarm ----------
  const alarms = {}; let alarmLoop = null, silencedUntil = 0;
  function startAlarm(kind, text) {
    alarms[kind] = text; showAlarm();
    if (NATIVE) { if (Date.now() >= silencedUntil) NATIVE.alarm(true, Object.values(alarms).join(' · ')); return; }
    if (!alarmLoop) alarmLoop = setInterval(() => {
      if (Date.now() < silencedUntil) return;
      beep(1200, 250, 0.5); setTimeout(() => beep(900, 250, 0.5), 300); vibrate([400, 150, 400]);
    }, 1200);
  }
  function stopAlarm(kind) {
    delete alarms[kind];
    if (!Object.keys(alarms).length) {
      if (NATIVE) NATIVE.alarm(false, '');
      clearInterval(alarmLoop); alarmLoop = null; $('#alarm').classList.add('hidden');
    } else showAlarm();
  }
  function showAlarm() { $('#alarmText').textContent = Object.values(alarms).join(' · '); $('#alarm').classList.remove('hidden'); }
  function silenceAlarm() {
    silencedUntil = Date.now() + 60000; $('#alarm').classList.add('hidden');
    if (NATIVE) NATIVE.alarm(false, '');
    setTimeout(() => { if (Object.keys(alarms).length) { showAlarm(); if (NATIVE) NATIVE.alarm(true, Object.values(alarms).join(' · ')); } }, 60000);
  }
  $('#alarmSilence').onclick = () => { silenceAlarm(); sayBlockers(); };

  // ---------- Modal ----------
  let modal = null;
  function ask(o) {
    modal = o;
    $('#modalTitle').textContent = o.title || ''; $('#modalText').textContent = o.text || ''; $('#modalExtra').textContent = o.extra || '';
    $('#modalYes').textContent = o.yesLabel || 'Yes'; $('#modalNo').textContent = o.noLabel || 'No';
    $('#modal').classList.remove('hidden');
    if (o.speak) say(o.speak, o.lang);
  }
  function closeModal(yes) {
    const o = modal; modal = null; $('#modal').classList.add('hidden');
    if (!o) return;
    if (yes) o.yes && o.yes(); else o.no && o.no();
  }
  $('#modalYes').onclick = () => closeModal(true);
  $('#modalNo').onclick = () => closeModal(false);

  // ---------- Navigation ----------
  let screen = 'home', screenData = {};
  function go(s, data) { screen = s; screenData = data || {}; $('#view').scrollTop = 0; render(); }

  // ---------- Buttons (Bluetooth remote / keyboard) ----------
  let learning = null; const press = { role: null, timer: null, long: false };
  function keyRole(k) {
    if ((cfg.photo || []).includes(k)) return 'photo';
    if (cfg.primary.includes(k)) return 'primary'; if (cfg.secondary.includes(k)) return 'secondary'; return null;
  }
  const isTextField = el => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|number|email|tel|url|search|password|)$/.test(el.type || '')));
  document.addEventListener('keydown', e => {
    if (isTextField(e.target) && !learning) {
      // typing in a field: Enter closes the field; remote keys that are not letters (arrows, page, media) still work
      if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); return; }
      if (e.key.length === 1 || e.key === 'Backspace' || !keyRole(e.key)) return;
      e.target.blur();
    }
    unlockAudio(); startNfc();
    if (learning) {
      e.preventDefault();
      ['primary', 'secondary', 'photo'].forEach(r => { if (r !== learning) cfg[r] = (cfg[r] || []).filter(x => x !== e.key); });
      cfg[learning] = [e.key]; LS.set('cfg', cfg); toast(learning + ' button = "' + e.key + '"'); learning = null; render(); return;
    }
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

  let pendingAck = null, listSel = 0;
  function onButton(role, long) {
    vibrate(30);
    if (modal) { closeModal(role === 'primary' || role === 'photo'); return; }
    if (!$('#camera').classList.contains('hidden')) { (role === 'primary' || role === 'photo') ? snap() : closeCamera(); return; }
    if (Object.keys(alarms).length && !$('#alarm').classList.contains('hidden')) {
      if (pendingAck && alarms.backwash) { const f = pendingAck; pendingAck = null; f(); return; }
      silenceAlarm(); sayBlockers(); return;
    }
    if (role === 'photo') { if (visit) openCamera(autoType(), true); return; }
    if (screen === 'list') {
      const list = listClients(screenData.q);
      if (!list.length) return;
      if (role === 'primary') pickClient(list[Math.min(listSel, list.length - 1)].c);
      else { listSel = (listSel + 1) % list.length; render(); say(list[listSel].c.Name, 'EN'); }
      return;
    }
    if (!visit) {
      if (screen !== 'home') { if (role === 'secondary') go('home'); return; }
      const c = candidate.client;
      if (role === 'primary') c ? startVisit(c) : go('list');
      else long ? startOther(c) : go('find');
      return;
    }
    if (pendingAck) { const f = pendingAck; pendingAck = null; f(); return; }
    if (screen === 'arrive' && role === 'primary' && !long) { go('tasks'); return; }
    if (role === 'primary') long ? goLeave() : listen();
    else long ? go('notes') : openCamera(autoType(), cfg.autoPhoto);
  }

  // ---------- Customers ----------
  const clientById = id => clients.find(c => String(c.ClientID) === String(id));
  const vClient = () => visit && visit.clientId ? (clientById(visit.clientId) || { ClientID: visit.clientId, Name: visit.name }) : null;
  // Tag roles: field in the sheet, label, kind
  const TAGS = [
    ['Tag_Hose', 'Tap', 'tap'], ['Tag_Filter', 'Filter / valve', 'filter'],
    ['Tag_pHMinus', 'pH minus tank', 'chem'], ['Tag_Chlorine', 'Chlorine tank', 'chem'], ['Tag_Peroxide', 'Peroxide tank', 'chem'], ['Tag_Other', 'Other', 'other']
  ];
  const CHEM_ITEM = { Tag_pHMinus: 'pH minus', Tag_Chlorine: 'Chlorine', Tag_Peroxide: 'Peroxide' };
  const tagOf = (c, f) => f === 'Tag_Filter' ? (c.Tag_Filter || c.Tag_ValveOK || c.Tag_Backwash || '') : (c[f] || '');
  const sameTag = (a, b) => !!a && String(a).toLowerCase() === String(b || '').toLowerCase();
  const productNames = () => { const o = {}; products.forEach(p => { o[p.Product] = (L() === 'FR' ? p.Name_FR : p.Name_EN) || p.Product; }); return o; };
  const langOf = c => String((c && c.Language) || 'FR').toUpperCase() === 'EN' ? 'EN' : 'FR';
  const poolLine = c => [num(c.Volume_m3) !== null ? num(c.Volume_m3) + ' m³' : '', c.Filtration || '', c.Treatment || ''].filter(Boolean).join(' · ');

  async function loadClients(quiet) {
    if (!cfg.url || !cfg.key) { if (!quiet) toast('Enter the web app URL and key in Settings'); return false; }
    try {
      await sync();
      const r = await fetch(cfg.url + (cfg.url.includes('?') ? '&' : '?') + 'api=clients&key=' + encodeURIComponent(cfg.key)).then(x => x.json());
      if (!r.ok) throw new Error(r.error || 'error');
      // keep customers created or edited on the phone that have not reached the sheet yet
      const pendingIds = new Set(ops.filter(o => o.action === 'saveClient').map(o => String(o.client.ClientID)));
      const local = clients.filter(c => pendingIds.has(String(c.ClientID)));
      clients = r.clients.filter(c => !pendingIds.has(String(c.ClientID))).concat(local);
      products = r.products || [];
      if (r.bring) {
        const dirty = bring.filter(b => b.dirty);
        const dirtyIds = new Set(dirty.map(b => b.id));
        bring = r.bring.filter(b => !dirtyIds.has(b.id)).concat(dirty);
        saveBring();
      }
      LS.set('products', products); LS.set('clientsAt', nowIso()); saveClients();
      if (!quiet) toast(clients.length + ' customers loaded');
      render(); return true;
    } catch (e) { if (!quiet) toast('Could not load customers: ' + e.message); return false; }
  }

  function saveClientFields(c, fields) {
    Object.assign(c, fields);
    if (!clientById(c.ClientID)) clients.push(c);
    saveClients();
    queue({ action: 'saveClient', client: Object.assign({ ClientID: c.ClientID }, fields) });
  }

  // ---------- GPS ----------
  let pos = null; const candidate = { client: null, since: 0 }; const announced = {};
  function dist(a, b, c, d) {
    const R = 6371000, toR = x => x * Math.PI / 180, dLat = toR(c - a), dLng = toR(d - b);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a)) * Math.cos(toR(c)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const hasLoc = c => num(c.Lat) !== null && num(c.Lng) !== null;
  const radiusOf = c => num(c.ZoneRadius_m) || 50;
  function listClients(filter) {
    const f = String(filter || '').toLowerCase();
    return clients.filter(c => !f || String(c.Name).toLowerCase().includes(f))
      .map(c => ({ c, d: pos && hasLoc(c) ? dist(pos.lat, pos.lng, num(c.Lat), num(c.Lng)) : null }))
      .sort((a, b) => (a.d === null) - (b.d === null) || (a.d || 0) - (b.d || 0) || String(a.c.Name).localeCompare(String(b.c.Name)));
  }
  function onPos(p) {
    pos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, speed: p.coords.speed, t: Date.now() };
    evaluateZone(); renderStatus();
  }
  function evaluateZone() {
    if (!pos) return;
    const slack = Math.min(pos.acc || 0, 50);
    if (!visit) {
      const n = listClients()[0];
      const inZone = n && n.d !== null && n.d <= radiusOf(n.c) + slack && !(pos.speed > 3);
      const c = inZone ? n.c : null;
      if (c !== candidate.client) {
        if (c && candidate.pending !== c) { candidate.pending = c; candidate.since = Date.now(); return; }
        if (c && Date.now() - candidate.since < 10000) return;
        candidate.client = c; candidate.pending = null;
        if (screen === 'home') render();
        if (c && !(announced[c.ClientID] > Date.now())) { announced[c.ClientID] = Date.now() + 30 * 60000; say(M[langOf(c)].areYouAt(c.Name), langOf(c)); }
      }
    } else {
      const c = vClient();
      if (c && hasLoc(c)) {
        const d = dist(pos.lat, pos.lng, num(c.Lat), num(c.Lng));
        if (d > radiusOf(c) + 40 + slack) {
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
    if (NATIVE || !navigator.geolocation) return;
    navigator.geolocation.watchPosition(onPos, () => { pos = null; renderStatus(); }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  }

  // ---------- Visits ----------
  function newVisitBase(kind, c) {
    const t = new Date(); const pad = x => String(x).padStart(2, '0');
    return {
      id: 'V' + t.getFullYear() + pad(t.getMonth() + 1) + pad(t.getDate()) + pad(t.getHours()) + pad(t.getMinutes()) + '-' + (c ? c.ClientID : 'X' + Math.random().toString(36).slice(2, 6)),
      kind, clientId: c ? c.ClientID : '', name: c ? c.Name : (kind === 'oneTime' ? 'One-time customer' : 'Other job'),
      lang: c ? langOf(c) : 'EN', arrival: nowIso(), jobName: '',
      readings: { Arrival: {}, Departure: {} }, doses: [], tasks: [], filterWashed: false, pumpBasket: false,
      notes: [], ask: [], bringAdded: [], photos: [], customerNote: '', skimmerLeft: '',
      filter: 'none', filterAt: null, rinseAckAt: null, prompted: {}, lastBuzz: 0, valveReason: '',
      hose: 'none', hoseOn: null, hoseOff: null, hoseReason: '', outsideSince: 0, leftHandled: false
    };
  }
  function startVisit(c) {
    visit = newVisitBase('client', c);
    candidate.client = null; saveVisit(); say(M[visit.lang].started(c.Name), visit.lang); requestWake(); go('arrive');
  }
  function startOther(c, oneTime) {
    visit = newVisitBase(oneTime ? 'oneTime' : 'other', oneTime ? null : c);
    if (!oneTime && c) visit.name = c.Name;
    saveVisit(); say(oneTime ? 'Timer started.' : 'Job timer started.', 'EN'); requestWake(); go('other');
  }
  function pickClient(c) {
    if (screenData.purpose === 'edit') { go('editCustomer', { id: c.ClientID }); return; }
    startVisit(c);
  }
  function blockers() {
    if (!visit) return [];
    const out = [];
    if (visit.hose === 'on') out.push('hose');
    if (visit.filter === 'open') out.push('filter');
    return out;
  }
  function sayBlockers() { const b = blockers(); if (b.length) say(m('blockers') + b.map(k => m(k)).join(', ') + '.'); }
  function goLeave() {
    if (!visit) return;
    if (visit.kind !== 'client') { ask({ title: 'End job', text: 'End this job and stop the timer?', yes: closeVisit }); return; }
    go('leave');
    if (blockers().length) sayBlockers();
  }
  function onLeftZone() {
    if (!visit || visit.leftHandled) return;
    visit.leftHandled = true;
    const b = blockers();
    if (!b.length) { closeVisit(); return; }
    startAlarm('leave', 'You are leaving ' + visit.name + ': ' + b.map(k => M.EN[k]).join(', '));
    say(m('leftZone') + b.map(k => m(k)).join(', '));
  }
  const CC = r => { const f = num(r.FreeCl), t = num(r.TC); return f !== null && t !== null ? Math.max(0, Math.round((t - f) * 100) / 100) : null; };

  async function closeVisit() {
    const v = visit; if (!v) return;
    if (blockers().length) { go('leave'); sayBlockers(); return; }
    v.departure = nowIso();
    const readings = [];
    ['Arrival', 'Departure'].forEach(st => {
      const r = Object.assign({}, v.readings[st] || {});
      const keys = Object.keys(r).filter(k => k !== 'Time' && r[k] !== '' && r[k] != null);
      if (!keys.length) return;
      const cc = CC(r); if (cc !== null) r.CC = cc;
      readings.push(Object.assign({ Stage: st, Source: 'app', Time: r.Time || v.arrival }, r));
    });
    const memoText = v.notes.filter(n => n.text).map(n => (n.type === 'memo' ? '[memo] ' : '') + n.text).join(' | ');
    const job = {
      visit: {
        VisitID: v.id, ClientID: v.clientId, Arrival: v.arrival, Departure: v.departure, FilterWashed: v.filterWashed, PumpBasket: v.pumpBasket,
        ValveCheck: v.filter === 'closed' ? 'Cleared' : (v.filter === 'override' ? 'Override' : 'Not needed'), ValveOverrideReason: v.valveReason,
        HoseCheck: v.hose === 'off' ? 'Off' : (v.hose === 'override' ? 'Override' : 'Not needed'), HoseOn: v.hoseOn, HoseOff: v.hoseOff,
        Tasks: v.tasks, CustomerNote: v.customerNote, InternalNote: (memoText + (v.hoseReason ? ' [Tap override: ' + v.hoseReason + ']' : '')).trim(),
        SkimmerLeft: v.skimmerLeft, Readings: readings, Doses: v.doses, AskCustomer: v.ask,
        JobName: v.kind === 'client' ? '' : (v.jobName || v.name), Status: v.kind === 'client' ? 'Closed' : 'Internal'
      },
      photos: v.photos.map(p => ({ id: p.id, type: p.type, time: p.time, mime: p.mime || 'image/jpeg' }))
    };
    await idb.put('outbox', v.id, job);
    // update the customer's history straight away for the next visit
    const c = vClient();
    if (c && v.kind === 'client') {
      const h = c.History || {};
      h.lastVisit = v.arrival;
      if (v.filterWashed) h.lastFilter = v.arrival;
      if (v.pumpBasket) h.lastPump = v.arrival;
      const merged = Object.assign({}, v.readings.Arrival, v.readings.Departure); delete merged.Time;
      const cc = CC(merged); if (cc !== null) merged.CC = cc;
      if (Object.keys(merged).length) { h.readings = merged; h.readingsDate = v.arrival; }
      h.ask = v.ask.join('; ');
      c.History = h; saveClients();
    }
    today.visits.push({ id: v.id, name: v.name, arrival: v.arrival, departure: v.departure }); LS.set('today', today);
    visit = null; saveVisit(); stopAlarm('leave'); stopAlarm('backwash'); pendingAck = null;
    say(v.kind === 'client' ? M[v.lang].closed : M.EN.closedOther, v.kind === 'client' ? v.lang : 'EN');
    go('home'); sync();
  }

  // ---------- Bring list ----------
  function addBring(item, c) {
    item = String(item || '').trim(); if (!item) return;
    const clientId = c ? String(c.ClientID) : '';
    if (bring.some(b => !b.done && b.item.toLowerCase() === item.toLowerCase() && b.clientId === clientId)) { toast(item + ' is already on the list'); return; }
    const b = { id: uid('B'), item, clientId, clientName: c ? c.Name : '', addedAt: nowIso(), done: false, visitId: visit ? visit.id : '', dirty: true };
    bring.push(b); saveBring();
    if (visit) { visit.bringAdded.push(b.id); saveVisit(); }
    queue({ action: 'bringAdd', items: [b] });
  }
  function toggleBring(id) {
    const b = bring.find(x => x.id === id); if (!b) return;
    b.done = !b.done; b.dirty = true; saveBring();
    queue({ action: 'bringDone', ids: [id], done: b.done });
    render();
  }
  const bringFor = c => bring.filter(b => !b.done && c && b.clientId === String(c.ClientID));

  // ---------- Voice input ----------
  let rec = null, voiceTarget = 'command';
  function listen(target) {
    voiceTarget = target || 'command';
    if (NATIVE) {
      NATIVE.stopSpeaking(); beep(880, 90); $('#listening').classList.remove('hidden');
      setTimeout(() => NATIVE.listen(L()), 150); return;
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('Voice input not available in this browser'); return; }
    if (rec) { try { rec.abort(); } catch (e) { /* ignore */ } }
    try { speechSynthesis.cancel(); } catch (e) { /* ignore */ }
    rec = new SR(); rec.lang = L() === 'FR' ? 'fr-FR' : 'en-GB'; rec.interimResults = false; rec.maxAlternatives = 5; rec.continuous = false;
    let got = false;
    rec.onresult = e => { got = true; onSpeech(Array.from(e.results[0]).map(a => a.transcript)); };
    rec.onerror = e => { if (e.error !== 'aborted') toast('Voice: ' + e.error); };
    rec.onend = () => { $('#listening').classList.add('hidden'); if (!got) say(m('notHeard')); rec = null; };
    beep(880, 90); $('#listening').classList.remove('hidden');
    setTimeout(() => { try { rec && rec.start(); } catch (e) { /* ignore */ } }, 150);
  }
  function onSpeech(alts) {
    $('#listening').classList.add('hidden');
    if (!alts || !alts.length) { say(m('notHeard')); return; }
    if (voiceTarget === 'note') { addNote('text', alts[0]); return; }
    if (voiceTarget === 'ask') { addAsk(alts[0]); return; }
    if (voiceTarget === 'bring') { addBring(alts[0], vClient()); say(m('bringAdded')(alts[0])); render(); return; }
    handleUtterance(alts);
  }
  function handleUtterance(alts) {
    if (!visit || !alts || !alts.length) return;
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
    if (r.actions.length === 1 && r.actions[0].type === 'close') { goLeave(); return; }
    let warn = '';
    r.actions.filter(x => x.type === 'dose').forEach(d => {
      const p = products.find(pp => pp.Product === d.product); const mx = p && num(p.MaxPerVisit);
      if (mx !== null && mx !== undefined && d.qty > mx) warn = m('bigQty');
    });
    ask({
      title: 'Heard', text: rb.text, extra: [rb.problems, warn].filter(Boolean).join(' · ') + '  ("' + best.a + '")',
      speak: [rb.text, rb.problems, warn, rb.confirm].filter(Boolean).join('. '), yesLabel: 'Confirm', noLabel: 'Cancel',
      yes: () => { applyActions(r.actions); beep(1320, 80); say(m('saved')); }, no: () => say(m('cancelled'))
    });
  }
  function readingStage() {
    const a = visit.readings.Arrival || {};
    return (num(a.pH) !== null || num(a.FreeCl) !== null) && (visit.photos.some(p => p.type === 'PoolClean') || visit.doses.length || visit.filterWashed || visit.pumpBasket) ? 'Departure'
      : (num(a.pH) !== null && num(a.FreeCl) !== null ? 'Departure' : 'Arrival');
  }
  function applyActions(acts) {
    acts.forEach(a => {
      if (a.type === 'readings') {
        const st = a.stage || readingStage();
        visit.readings[st] = Object.assign(visit.readings[st] || {}, a.values, { Time: nowIso() });
      } else if (a.type === 'dose') visit.doses.push({ Product: a.product, Quantity: a.qty, Unit: a.unit, Time: nowIso() });
      else if (a.type === 'task') {
        if (/filter|filtre/i.test(a.text) && /clean|nettoy|lav/i.test(a.text)) visit.filterWashed = true;
        else if (!visit.tasks.includes(a.text)) visit.tasks.push(a.text);
      }
      else if (a.type === 'note') addNote('text', a.text, true);
      else if (a.type === 'customerNote') visit.customerNote = (visit.customerNote ? visit.customerNote + ' ' : '') + a.text;
      else if (a.type === 'skimmer') visit.skimmerLeft = a.text;
      else if (a.type === 'overrideValve') { if (visit.filter === 'open') { visit.filter = 'override'; visit.valveReason = a.reason || '(no reason given)'; stopAlarm('backwash'); pendingAck = null; say(m('overridden')); } }
      else if (a.type === 'overrideHose') { if (visit.hose === 'on') { visit.hose = 'override'; visit.hoseReason = a.reason || '(no reason given)'; say(m('overridden')); } }
      else if (a.type === 'setLocation') recordLocation(vClient());
    });
    saveVisit(); render();
  }

  // ---------- Notes, memos, things to ask ----------
  function addNote(type, text, quiet, extra) {
    if (!visit || !String(text || '').trim()) return;
    visit.notes.push(Object.assign({ id: uid('N'), type, text: String(text).trim(), time: nowIso() }, extra || {}));
    saveVisit(); if (!quiet) say(type === 'memo' ? m('memoSaved') : m('saved')); render();
  }
  function addAsk(text) {
    if (!visit || !String(text || '').trim()) return;
    visit.ask.push(String(text).trim()); saveVisit(); say(m('saved')); render();
  }
  // Voice memo: dictated to text; the Android app also keeps the audio recording
  function recordMemo() {
    if (!visit) return;
    if (NATIVE && NATIVE.recordMemo) { NATIVE.stopSpeaking(); NATIVE.recordMemo(L()); return; }
    listen('note');
  }
  async function onMemo(text, audioB64, mime) {
    if (!visit) return;
    let audioId = null;
    if (audioB64) {
      const bin = atob(audioB64); const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      audioId = visit.id + '_memo_' + Date.now();
      await idb.put('photos', audioId, new Blob([bytes], { type: mime || 'audio/amr' }));
      visit.photos.push({ id: audioId, type: 'VoiceMemo', time: nowIso(), mime: mime || 'audio/amr' });
    }
    if (text || audioId) addNote('memo', text || '(audio only)', false, { audioId });
  }

  // ---------- NFC ----------
  let nfcState = NATIVE ? 'on' : ('NDEFReader' in window ? 'off' : 'unsupported');
  let linking = null; // { client, field } while linking a tag on the customer form
  async function startNfc() {
    if (NATIVE || nfcState !== 'off') return;
    nfcState = 'starting';
    try {
      const r = new NDEFReader(); await r.scan(); nfcState = 'on';
      r.onreading = ev => onTag(ev.serialNumber || '');
      r.onreadingerror = () => toast('Tag not read – hold the phone still on the tag');
    } catch (e) { nfcState = 'off'; }
    renderStatus();
  }
  function findTagOwner(serial) {
    for (const c of clients) for (const [f] of TAGS) if (sameTag(tagOf(c, f), serial)) return { c, f };
    return null;
  }
  function onTag(serial) {
    if (!serial) { toast('Tag has no ID'); return; }
    serial = String(serial).toLowerCase();
    beep(1500, 60); vibrate(80);
    if (linking) {
      const owner = findTagOwner(serial);
      if (owner && !(String(owner.c.ClientID) === String(linking.client.ClientID) && owner.f === linking.field)) {
        toast('That tag is already the ' + TAGS.find(t => t[0] === owner.f)[1] + ' tag of ' + owner.c.Name); return;
      }
      const label = TAGS.find(t => t[0] === linking.field)[1];
      linking.form[linking.field] = serial; linking = null;
      say(M.EN.tagLinked(label), 'EN'); render(); return;
    }
    if (!visit) {
      const owner = findTagOwner(serial);
      if (owner) ask({ title: 'Start visit', text: M.EN.areYouAt(owner.c.Name), speak: M[langOf(owner.c)].areYouAt(owner.c.Name), lang: langOf(owner.c), yesLabel: 'Yes, start timer', yes: () => startVisit(owner.c) });
      else say(M.EN.unknownTag, 'EN');
      return;
    }
    const c = vClient();
    const entry = c && TAGS.find(([f]) => sameTag(tagOf(c, f), serial));
    if (!entry) { const o = findTagOwner(serial); say(o ? m('otherTag')(o.c.Name) : m('unknownTag')); return; }
    const [field, , kind] = entry;
    if (kind === 'tap') {
      if (visit.hose !== 'on') { visit.hose = 'on'; visit.hoseOn = nowIso(); visit.hoseOff = null; visit.prompted.hose = false; say(m('hoseOn')); }
      else { visit.hose = 'off'; visit.hoseOff = nowIso(); say(m('hoseOff')(Math.round((Date.parse(visit.hoseOff) - Date.parse(visit.hoseOn)) / 60000))); }
    } else if (kind === 'filter') {
      if (visit.filter !== 'open') {
        visit.filter = 'open'; visit.filterAt = nowIso(); visit.rinseAckAt = null; visit.prompted = Object.assign(visit.prompted, { rinse: false, filter: false });
        visit.filterWashed = true; say(m('filterOpen'));
      } else { visit.filter = 'closed'; stopAlarm('backwash'); pendingAck = null; say(m('filterClosed')); }
    } else if (kind === 'chem') {
      addBring(CHEM_ITEM[field], c); say(m('bringAdded')(CHEM_ITEM[field]));
    } else say('Other tag.', 'EN');
    saveVisit(); render();
  }

  // ---------- Camera ----------
  let stream = null, camType = 'Arrival', autoSnapTimer = null, snapping = false;
  const TYPE_LABEL = { Arrival: 'Photo on arrival', PoolClean: 'Photo after clean', Departure: 'Photo on departure', Other: 'Photo' };
  function autoType() {
    if (!visit.photos.some(p => p.type === 'Arrival')) return 'Arrival';
    return visit.kind === 'client' ? 'PoolClean' : 'Departure';
  }
  async function openCamera(type, auto) {
    if (!visit) return;
    camType = type || autoType(); clearTimeout(autoSnapTimer);
    $('#camLabel').textContent = TYPE_LABEL[camType] + (auto ? ' – hold still…' : ' – press button to take');
    $('#camera').classList.remove('hidden');
    try {
      if (!stream) stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      const v = $('#video'); v.srcObject = stream;
      if (auto) {
        beep(1000, 60); const started = Date.now();
        const waitReady = () => {
          if ($('#camera').classList.contains('hidden')) return;
          if (v.videoWidth && Date.now() - started >= 1200) snap();
          else if (Date.now() - started > 6000) $('#camLabel').textContent = 'Camera slow – press button to take';
          else autoSnapTimer = setTimeout(waitReady, 100);
        };
        autoSnapTimer = setTimeout(waitReady, 100);
      }
    } catch (e) {
      $('#camera').classList.add('hidden'); toast('Camera not available – using phone camera'); $('#fileFallback').click();
    }
  }
  function closeCamera() {
    clearTimeout(autoSnapTimer); $('#camera').classList.add('hidden');
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  }
  async function storePhoto(source, w, h) {
    const scale = Math.min(1, 1280 / Math.max(w, h));
    const cv = document.createElement('canvas'); cv.width = Math.round(w * scale); cv.height = Math.round(h * scale);
    cv.getContext('2d').drawImage(source, 0, 0, cv.width, cv.height);
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.75));
    const id = visit.id + '_' + Date.now();
    await idb.put('photos', id, blob);
    visit.photos.push({ id, type: camType, time: nowIso() });
    say(m('photoSaved')); saveVisit(); render();
  }
  async function snap() {
    const v = $('#video');
    if (!v.videoWidth || snapping) return;
    snapping = true; clearTimeout(autoSnapTimer);
    try {
      beep(2000, 40); $('#camera').classList.add('flash'); setTimeout(() => $('#camera').classList.remove('flash'), 300);
      await storePhoto(v, v.videoWidth, v.videoHeight);
    } finally { snapping = false; closeCamera(); }
  }
  $('#camSnap').onclick = snap; $('#camClose').onclick = closeCamera;
  $('#fileFallback').onchange = async e => {
    const f = e.target.files[0]; if (!f || !visit) return;
    const img = await createImageBitmap(f); await storePhoto(img, img.width, img.height); e.target.value = '';
  };

  // ---------- Timers ----------
  function tick() {
    if (!visit) return;
    const c = vClient() || {};
    if (visit.filter === 'open' && visit.filterAt) {
      const el = (Date.now() - Date.parse(visit.filterAt)) / 60000;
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
    document.querySelectorAll('[data-clock]').forEach(el => { el.textContent = mins(el.dataset.clock); });
  }
  setInterval(tick, 1000);
  function ackRinse() { if (!visit) return; visit.rinseAckAt = nowIso(); stopAlarm('backwash'); say(m('rinsing')); saveVisit(); render(); }
  const mins = iso => { const s = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000)); const h = Math.floor(s / 3600); return (h ? h + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0') : Math.floor(s / 60)) + ':' + String(s % 60).padStart(2, '0'); };
  const daysAgo = iso => { if (!iso) return null; const d = Math.floor((Date.now() - Date.parse(iso)) / 86400000); return d <= 0 ? 'today' : d === 1 ? '1 day ago' : d + ' days ago'; };
  const fmtDate = iso => iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) : '–';

  // ---------- Sync ----------
  let syncing = false, syncErr = '', pendingCount = 0;
  const post = body => fetch(cfg.url, { method: 'POST', body: JSON.stringify(Object.assign({ key: cfg.key }, body)) }).then(r => r.json());
  const blobToB64 = b => new Promise(res => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(b); });
  const EXT = { 'image/jpeg': 'jpg', 'audio/amr': 'amr', 'audio/3gpp': '3gp', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a' };
  async function sync() {
    const keys = await idb.keys('outbox'); pendingCount = keys.length + ops.length; renderStatus();
    if (syncing || !cfg.url || !navigator.onLine) return;
    syncing = true; syncErr = '';
    try {
      while (ops.length) {
        const r = await post(ops[0]);
        if (!r.ok) throw new Error(r.error);
        const done = ops.shift(); LS.set('ops', ops);
        if (done.action === 'bringAdd' || done.action === 'bringDone') {
          (done.items || []).map(it => it.id).concat(done.ids || []).forEach(id => { const b = bring.find(x => x.id === id); if (b) b.dirty = false; });
          saveBring();
        }
      }
      for (const k of keys) {
        const job = await idb.get('outbox', k);
        for (const ph of job.photos) {
          if (ph.fileId || ph.missing) continue;
          const blob = await idb.get('photos', ph.id);
          if (!blob) { ph.missing = true; continue; }
          const mime = ph.mime || blob.type || 'image/jpeg';
          const r = await post({ action: 'savePhoto', visitId: job.visit.VisitID, clientId: job.visit.ClientID, type: ph.type, mime,
            name: job.visit.VisitID + '_' + ph.type + '_' + ph.id.split('_').pop() + '.' + (EXT[mime] || 'bin'), data: await blobToB64(blob) });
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
    } catch (e) { syncErr = e.message; }
    finally { syncing = false; pendingCount = (await idb.keys('outbox')).length + ops.length; renderStatus(); }
  }
  window.addEventListener('online', sync);
  setInterval(sync, 60000);

  // ---------- Wake lock ----------
  let wake = null;
  async function requestWake() { if (NATIVE) return; try { if ('wakeLock' in navigator && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch (e) { /* ignore */ } }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { requestWake(); sync(); } });

  // ---------- Native bridge ----------
  function pushNative() {
    if (!NATIVE) return;
    try {
      const c = vClient() || {};
      NATIVE.setVisit(JSON.stringify(visit && visit.kind === 'client' ? {
        open: true, name: visit.name, lang: visit.lang, lat: num(c.Lat), lng: num(c.Lng), radius: radiusOf(c),
        missing: blockers().map(k => M.EN[k])
      } : { open: false }));
    } catch (e) { /* ignore */ }
  }
  function pushClients() {
    if (!NATIVE) return;
    try { NATIVE.setClients(JSON.stringify(clients.filter(hasLoc).map(c => ({ id: String(c.ClientID), name: String(c.Name), lat: num(c.Lat), lng: num(c.Lng), r: radiusOf(c) })))); } catch (e) { /* ignore */ }
  }

  // ---------- Location and map check ----------
  function recordLocation(c, form) {
    if (!pos) { say(M.EN.noGps, 'EN'); toast('No GPS position yet – wait a moment and try again'); return; }
    const loc = { Lat: Number(pos.lat.toFixed(6)), Lng: Number(pos.lng.toFixed(6)), acc: Math.round(pos.acc || 0) };
    go('mapCheck', { loc, back: screen, backData: screenData, form, client: c });
  }
  function mapHtml(lat, lng, radiusM) {
    const z = 18, n = 2 ** z;
    const xf = (lng + 180) / 360 * n;
    const latR = lat * Math.PI / 180;
    const yf = (1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2 * n;
    const tx = Math.floor(xf), ty = Math.floor(yf);
    const px = (xf - tx) * 256, py = (yf - ty) * 256;   // point inside its tile
    const size = 340, half = size / 2;
    let tiles = '';
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const left = half - px + dx * 256, top = half - py + dy * 256;
      tiles += '<img alt="" src="https://tile.openstreetmap.org/' + z + '/' + (tx + dx) + '/' + (ty + dy) + '.png" style="position:absolute;left:' + left + 'px;top:' + top + 'px;width:256px;height:256px">';
    }
    const mPerPx = 156543.03392 * Math.cos(latR) / n;
    const r = Math.round(radiusM / mPerPx);
    return '<div class="map" style="width:' + size + 'px;height:' + size + 'px">' + tiles +
      '<div class="zone" style="left:' + (half - r) + 'px;top:' + (half - r) + 'px;width:' + (2 * r) + 'px;height:' + (2 * r) + 'px"></div>' +
      '<div class="pin" style="left:' + (half - 8) + 'px;top:' + (half - 8) + 'px"></div>' +
      '<div class="osm">© OpenStreetMap</div></div>';
  }

  // ---------- Rendering ----------
  function renderStatus() {
    const gps = pos ? 'GPS ±' + Math.round(pos.acc) + 'm' : 'GPS –';
    const nfc = nfcState === 'on' ? 'NFC ✓' : (nfcState === 'unsupported' ? 'NFC ✗' : 'NFC (tap screen)');
    const sy = pendingCount ? '⟳ ' + pendingCount : (syncErr ? '⚠ sync' : '✓');
    $('#barStatus').innerHTML = '<span>' + gps + '</span><span>' + nfc + '</span><span>' + sy + '</span>';
  }
  const bar = (title, backLabel, right) => {
    $('#barTitle').innerHTML = (backLabel ? '<button class="back" id="barBack">‹ ' + esc(backLabel) + '</button>' : '') + '<span>' + esc(title) + '</span>';
    $('#barRight').innerHTML = right || '';
  };
  const timerChip = () => visit ? '<span class="chip timer" data-clock="' + visit.arrival + '">' + mins(visit.arrival) + '</span>' : '';
  const card = (inner, cls) => '<div class="card' + (cls ? ' ' + cls : '') + '">' + inner + '</div>';
  const optBtn = (id, title, sub, cls) => '<button class="opt' + (cls ? ' ' + cls : '') + '" id="' + id + '"><b>' + esc(title) + '</b>' + (sub ? '<span>' + esc(sub) + '</span>' : '') + '</button>';
  function wire(map) { Object.keys(map).forEach(id => { const el = document.getElementById(id); if (el) el.onclick = map[id]; }); }

  function render() {
    renderStatus();
    const view = $('#view'), act = $('#actions');
    act.innerHTML = '';
    const fn = SCREENS[screen] || SCREENS.home;
    fn(view, act);
    const b = $('#barBack'); if (b) b.onclick = () => (SCREENS[screen].back || (() => go(visit ? (visit.kind === 'client' ? 'tasks' : 'other') : 'home')))();
  }
  function visitBar(act) {
    act.innerHTML = '<button class="btn secondary" id="aPhoto">📷 Photo</button><button class="btn primary" id="aSpeak">🎤 Speak</button>';
    wire({ aPhoto: () => openCamera(autoType(), cfg.autoPhoto), aSpeak: () => listen() });
  }
  const now = () => new Date();
  const dateLine = () => now().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

  const SCREENS = {
    home(view) {
      if (visit) { go(visit.kind === 'client' ? 'tasks' : 'other'); return; }
      const c = candidate.client;
      bar(c ? 'Ready to start?' : 'No customer nearby', '', '<span class="chip">' + now().toTimeString().slice(0, 5) + '</span>');
      const setupHint = !cfg.url ? card('<b>First time?</b> Open Settings › App connection and enter the web app URL and key from the sheet.') : '';
      const bringOpen = bring.filter(b => !b.done).length;
      const tools = '<div class="grid2">' + optBtn('hBring', 'Bring next time list', bringOpen ? bringOpen + ' to load' : 'Supplies for all customers') + optBtn('hSettings', 'Settings', 'Edit customer info') + '</div>';
      if (c) {
        view.innerHTML = setupHint + '<div class="quiet">' + esc(dateLine()) + '</div>' +
          card('<div class="quiet">Are you at</div><div class="big">' + esc(c.Name) + '?</div>' +
            '<button class="btn primary wide" id="hYes">Yes, start timer</button>', 'hero') +
          optBtn('hWrong', 'Wrong customer', 'Choose or set up another') +
          optBtn('hOther', 'Timer for other jobs', 'At ' + c.Name) + tools +
          '<div class="hint">Remote: main = Yes · second = Wrong customer · hold second = other job</div>';
        wire({ hYes: () => startVisit(c), hWrong: () => go('find'), hOther: () => startOther(c), hBring: () => go('bring'), hSettings: () => go('settings') });
      } else {
        view.innerHTML = setupHint + '<div class="quiet">' + esc(dateLine()) + '</div>' +
          '<h2 class="h">Who is this visit for?</h2>' +
          optBtn('hList', 'Select from list', 'Closest customers first') +
          optBtn('hNew', 'Set up new customer', 'Save location, pool and tags') +
          optBtn('hOne', 'One-time customer', 'Start a visit without setup') +
          '<div class="greyed">' + optBtn('hYesX', 'Are you at…? Start timer', 'No saved customer nearby', 'disabled') + optBtn('hOtherX', 'Timer for other jobs', 'Not at a customer', '') + '</div>' + tools +
          (today.visits.length ? card('<h2>Today</h2>' + today.visits.map(v => '<div class="row"><span>' + esc(v.name) + '</span><span class="quiet">' +
            new Date(v.arrival).toTimeString().slice(0, 5) + '–' + new Date(v.departure).toTimeString().slice(0, 5) + '</span></div>').join('')) : '');
        wire({ hList: () => go('list'), hNew: () => go('newCustomer'), hOne: () => startOther(null, true), hOtherX: () => startOther(null), hBring: () => go('bring'), hSettings: () => go('settings') });
      }
    },
    find(view) {
      bar('Who is this visit for?', 'Back');
      view.innerHTML = '<div class="quiet">Choose, set up or start a one-time visit</div>' +
        optBtn('fList', 'Select from list', 'Closest customers first') +
        optBtn('fNew', 'Set up new customer', 'Save location, pool and tags') +
        optBtn('fOne', 'One-time customer', 'Start a visit without setup');
      wire({ fList: () => go('list'), fNew: () => go('newCustomer'), fOne: () => startOther(null, true) });
    },
    list(view) {
      const edit = screenData.purpose === 'edit';
      bar(edit ? 'Choose a customer to edit' : 'Customers', 'Back');
      const q = screenData.q || '';
      const list = listClients(q);
      if (listSel >= list.length) listSel = 0;
      view.innerHTML = '<input type="text" id="lSearch" placeholder="Search by name" value="' + esc(q) + '">' +
        '<div class="quiet">Closest first</div><div class="list">' + (list.length ? list.map((x, i) =>
          '<button class="item' + (i === listSel ? ' sel' : '') + '" data-id="' + esc(x.c.ClientID) + '"><span><b>' + esc(x.c.Name) + '</b><span class="quiet">' + esc(poolLine(x.c)) + '</span></span>' +
          '<span class="quiet">' + (x.d !== null ? (x.d < 1000 ? Math.round(x.d) + ' m' : (x.d / 1000).toFixed(1) + ' km') : (hasLoc(x.c) ? '' : 'no location')) + '</span></button>').join('')
          : '<div class="quiet">No customers' + (clients.length ? ' match' : ' loaded – open Settings') + '.</div>') + '</div>';
      const s = $('#lSearch');
      s.oninput = () => { screenData.q = s.value; listSel = 0; const pos0 = s.selectionStart; render(); const s2 = $('#lSearch'); s2.focus(); s2.setSelectionRange(pos0, pos0); };
      view.querySelectorAll('button.item').forEach(b => b.onclick = () => { const c = clientById(b.dataset.id); if (c) pickClient(c); });
    },
    newCustomer(view, act) { customerForm(view, act, null); },
    editCustomer(view, act) { customerForm(view, act, clientById(screenData.id)); },
    mapCheck(view, act) {
      const d = screenData;
      bar('Check the location', 'Back');
      view.innerHTML = '<h2 class="h">Is this the right place?</h2><div class="quiet">Location saved from where you stand (±' + d.loc.acc + ' m). The circle is the customer zone (100 m across).</div>' +
        mapHtml(d.loc.Lat, d.loc.Lng, 50);
      act.innerHTML = '<button class="btn secondary" id="mAgain">Record again</button><button class="btn primary" id="mYes">Yes, use this location</button>';
      wire({
        mAgain: () => { if (!pos) { toast('No GPS position yet'); return; } d.loc = { Lat: Number(pos.lat.toFixed(6)), Lng: Number(pos.lng.toFixed(6)), acc: Math.round(pos.acc || 0) }; render(); },
        mYes: () => {
          if (d.form) { d.form.Lat = d.loc.Lat; d.form.Lng = d.loc.Lng; }
          else if (d.client) { saveClientFields(d.client, { Lat: d.loc.Lat, Lng: d.loc.Lng, ZoneRadius_m: radiusOf(d.client) }); }
          say(M.EN.locationSaved, 'EN');
          go(d.back, d.backData);
        }
      });
      SCREENS.mapCheck.back = () => go(d.back, d.backData);
    },
    arrive(view, act) {
      const c = vClient() || {}; const h = c.History || {};
      bar(c.Name || visit.name, '', timerChip());
      const r = h.readings || {};
      const rd = [['pH', 'pH'], ['FreeCl', 'FC'], ['CC', 'CC'], ['CYA', 'Stabiliser'], ['Salt_gL', 'Salt'], ['TA', 'Alkalinity']]
        .map(([k, l]) => '<div class="stat"><span>' + l + '</span><b>' + (r[k] != null && r[k] !== '' ? esc(r[k]) : '–') + '</b></div>').join('');
      const bl = bringFor(c);
      view.innerHTML = (c.GateCode ? '<div class="chip gate">Gate ' + esc(c.GateCode) + '</div>' : '') +
        card('<div class="big">' + esc(c.Name) + '</div><div class="quiet">' + esc(poolLine(c) || 'Pool details not set') + '</div>') +
        card('<div class="row"><span>Last visit</span><span>' + fmtDate(h.lastVisit) + ' <span class="quiet">' + (daysAgo(h.lastVisit) || 'first visit') + '</span></span></div>' +
          '<div class="row"><span>Filter cleaned</span><span>' + fmtDate(h.lastFilter) + ' <span class="quiet">' + (daysAgo(h.lastFilter) || '') + '</span></span></div>' +
          '<div class="row"><span>Pump basket cleaned</span><span>' + fmtDate(h.lastPump) + ' <span class="quiet">' + (daysAgo(h.lastPump) || '') + '</span></span></div>') +
        card('<h2>Last known readings</h2><div class="stats">' + rd + '</div><div class="quiet">' + (h.readingsDate ? 'From ' + fmtDate(h.readingsDate) : 'No readings yet') + '</div>') +
        ((bl.length || h.ask) ? card('<h2>From last visit</h2>' + (bl.length ? '<div class="row"><b>Bring:</b><span>' + esc(bl.map(b => b.item).join(', ')) + '</span></div>' : '') +
          (h.ask ? '<div class="row"><b>Ask:</b><span>' + esc(h.ask) + '</span></div>' : ''), 'note') : '') +
        '<button class="btn primary wide" id="aStart">Start tasks</button>';
      wire({ aStart: () => go('tasks') });
      visitBar(act);
    },
    tasks(view, act) {
      const c = vClient() || {}; const h = c.History || {};
      bar(visit.name, '', timerChip() + '<button class="chip end" id="tEnd">End visit</button>');
      const field = (st, k, label) => {
        const v = (visit.readings[st] || {})[k];
        return '<label class="rd"><span>' + label + '</span><input inputmode="decimal" data-st="' + st + '" data-k="' + k + '" value="' + (v != null ? esc(v) : '') + '" placeholder="–"></label>';
      };
      const ccOf = st => { const x = CC(visit.readings[st] || {}); return '<label class="rd"><span>CC</span><input value="' + (x !== null ? x : '') + '" placeholder="auto" disabled data-cc="' + st + '"></label>'; };
      const readingsBlock = st => '<div class="rdgrid">' + field(st, 'pH', 'pH') + field(st, 'FreeCl', 'FC') + field(st, 'TC', 'TC') + ccOf(st) +
        field(st, 'CYA', 'Stabiliser') + field(st, 'Salt_gL', 'Salt') + field(st, 'TA', 'Alkalinity') + '</div>';
      const photoBtn = (type, label) => { const has = visit.photos.some(p => p.type === type); return '<button class="photo' + (has ? ' done' : '') + '" data-type="' + type + '">' + (has ? '✓ ' : '📷 ') + label + '</button>'; };
      const rem = [];
      if (visit.hose === 'on') rem.push('<div class="rem bad"><b>Pool is topping up</b><span>Filling time <span data-clock="' + visit.hoseOn + '">' + mins(visit.hoseOn) + '</span></span><span class="quiet">Touch the tap tag again when it is off</span></div>');
      if (visit.filter === 'open') rem.push('<div class="rem bad"><b>Check valve positions</b><span>Filter tag touched <span data-clock="' + visit.filterAt + '">' + mins(visit.filterAt) + '</span> ago</span><span class="quiet">Touch the filter tag again when checked</span></div>');
      visit.bringAdded.map(id => bring.find(b => b.id === id)).filter(Boolean).forEach(b => rem.push('<div class="rem"><b>Bring ' + esc(b.item) + '</b><span class="quiet">Added to the bring next time list</span></div>'));
      const pn = productNames();
      view.innerHTML = (rem.length ? card('<h2>Open reminders</h2>' + rem.join(''), 'rems') : '') +
        card('<h2>On arrival</h2>' + photoBtn('Arrival', 'Photo on arrival') + readingsBlock('Arrival')) +
        card('<h2>After cleaning</h2>' + photoBtn('PoolClean', 'Photo after clean') + readingsBlock('Departure')) +
        (visit.doses.length ? card('<h2>Products added</h2>' + visit.doses.map(d => '<div class="row"><span>' + esc(pn[d.Product] || d.Product) + '</span><b>' + d.Quantity + ' ' + esc(d.Unit) + '</b></div>').join('')) : '') +
        card('<h2>Equipment</h2>' +
          '<label class="tick"><input type="checkbox" id="tFilter"' + (visit.filterWashed ? ' checked' : '') + '><span><b>Filters cleaned</b><span class="quiet">' + (h.lastFilter ? 'Last done ' + daysAgo(h.lastFilter) : 'Not recorded yet') + '</span></span></label>' +
          '<label class="tick"><input type="checkbox" id="tPump"' + (visit.pumpBasket ? ' checked' : '') + '><span><b>Pump basket cleaned</b><span class="quiet">' + (h.lastPump ? 'Last done ' + daysAgo(h.lastPump) : 'Not recorded yet') + '</span></span></label>' +
          (visit.tasks.length ? visit.tasks.map(t => '<div class="row">✓ ' + esc(t) + '</div>').join('') : '')) +
        optBtn('tNotes', 'Take notes', (visit.notes.length + visit.ask.length) ? (visit.notes.length + visit.ask.length) + ' saved this visit' : 'Anything else to record');
      view.querySelectorAll('input[data-st]').forEach(inp => {
        inp.onchange = inp.oninput = () => {
          const st = inp.dataset.st, k = inp.dataset.k;
          visit.readings[st] = visit.readings[st] || {};
          const v = num(inp.value);
          if (inp.value.trim() === '') delete visit.readings[st][k]; else visit.readings[st][k] = v !== null ? v : inp.value.trim();
          visit.readings[st].Time = nowIso();
          const x = CC(visit.readings[st]); const ccEl = view.querySelector('[data-cc="' + st + '"]'); if (ccEl) ccEl.value = x !== null ? x : '';
          saveVisit();
        };
      });
      view.querySelectorAll('button.photo').forEach(b => b.onclick = () => openCamera(b.dataset.type, false));
      $('#tFilter').onchange = e => { visit.filterWashed = e.target.checked; saveVisit(); };
      $('#tPump').onchange = e => { visit.pumpBasket = e.target.checked; saveVisit(); };
      wire({ tNotes: () => go('notes'), tEnd: goLeave });
      visitBar(act);
    },
    notes(view, act) {
      bar('Take notes', 'Visit', timerChip());
      SCREENS.notes.back = () => go(visit.kind === 'client' ? 'tasks' : 'other');
      const c = vClient();
      const saved = visit.notes.map(n => '<div class="row"><span>' + (n.type === 'memo' ? '🎙 ' : '📝 ') + esc(n.text) + '</span><span class="quiet">' + (n.audioId ? 'audio kept' : '') + '</span></div>')
        .concat(visit.ask.map(a => '<div class="row"><span>❓ ' + esc(a) + '</span><span class="quiet">To ask customer</span></div>'))
        .concat(visit.bringAdded.map(id => bring.find(b => b.id === id)).filter(Boolean).map(b => '<div class="row"><span>🧺 ' + esc(b.item) + '</span><span class="quiet">Bring next time</span></div>'));
      view.innerHTML = '<div class="quiet">' + esc(visit.name) + '</div>' +
        card('<h2>Write note</h2><textarea id="nText" rows="3" placeholder="Note for this visit"></textarea><button class="btn small primary" id="nSave">Save note</button>') +
        optBtn('nMemo', 'Record voice memo', NATIVE ? 'Dictated to text, recording kept' : 'Dictated to text') +
        card('<h2>Things to ask customer</h2><div class="inline"><input type="text" id="nAsk" placeholder="e.g. trim hedge by pump house?"><button class="btn small secondary" id="nAskAdd">Add</button><button class="btn small secondary" id="nAskSpeak">🎤</button></div>') +
        (visit.kind === 'client' ? card('<h2>Add to bring next time</h2><div class="chips">' + ['pH minus', 'pH plus', 'Chlorine', 'Peroxide', 'Salt', 'Cartridge filter'].map(x => '<button class="chipbtn" data-bring="' + esc(x) + '">' + esc(x) + '</button>').join('') + '</div>' +
          '<div class="inline"><input type="text" id="nBring" placeholder="Other item"><button class="btn small secondary" id="nBringAdd">Add</button><button class="btn small secondary" id="nBringSpeak">🎤</button></div>') : '') +
        card('<h2>Saved this visit</h2>' + (saved.length ? saved.join('') : '<div class="quiet">Nothing yet.</div>'));
      wire({
        nSave: () => { addNote('text', $('#nText').value, true); toast('Note saved'); },
        nMemo: recordMemo,
        nAskAdd: () => { addAsk($('#nAsk').value); },
        nAskSpeak: () => listen('ask'),
        nBringAdd: () => { addBring($('#nBring').value, c); render(); },
        nBringSpeak: () => listen('bring')
      });
      view.querySelectorAll('[data-bring]').forEach(b => b.onclick = () => { addBring(b.dataset.bring, c); toast(b.dataset.bring + ' added to the bring list'); render(); });
      act.innerHTML = '<button class="btn secondary" id="nPhoto">📷 Photo</button><button class="btn primary" id="nBack">Back to tasks</button>';
      wire({ nPhoto: () => openCamera(autoType(), cfg.autoPhoto), nBack: SCREENS.notes.back });
    },
    leave(view, act) {
      bar('Before you leave', 'Back to visit', timerChip());
      SCREENS.leave.back = () => go('tasks');
      const b = blockers();
      const has = t => visit.photos.some(p => p.type === t);
      const A = visit.readings.Arrival || {}, D = visit.readings.Departure || {};
      const done = [];
      const line = (ok, title, sub) => '<div class="rem' + (ok ? ' ok' : ' warn') + '"><b>' + (ok ? '✓ ' : '! ') + esc(title) + '</b><span class="quiet">' + esc(sub) + '</span></div>';
      done.push(line(has('Arrival') && has('PoolClean'), 'Arrival and after-clean photos', (has('Arrival') ? 1 : 0) + (has('PoolClean') ? 1 : 0) + ' of 2 saved'));
      done.push(line(num(A.pH) !== null, 'Readings', (num(A.pH) !== null ? 'arrival ✓' : 'arrival missing') + ' · ' + (num(D.pH) !== null ? 'after clean ✓' : 'after clean missing')));
      done.push(line(visit.filterWashed || visit.pumpBasket, 'Filters and pump basket', [visit.filterWashed ? 'filters cleaned' : '', visit.pumpBasket ? 'pump basket cleaned' : ''].filter(Boolean).join(', ') || 'not done today'));
      visit.bringAdded.map(id => bring.find(x => x.id === id)).filter(Boolean).forEach(x => done.push(line(true, 'Bring next time: ' + x.item, 'Saved for the next visit')));
      const block = [];
      if (visit.hose === 'on') block.push('<div class="rem bad"><b>Turn off the tap</b><span>Pool has been filling for <span data-clock="' + visit.hoseOn + '">' + mins(visit.hoseOn) + '</span></span><span class="quiet">Touch the tap tag to stop the timer</span></div>');
      if (visit.filter === 'open') block.push('<div class="rem bad"><b>Check the valves</b><span>Back to normal filtration?</span><span class="quiet">Touch the filter tag to confirm</span></div>');
      view.innerHTML = (b.length ? card('<div class="big red">You can’t leave yet</div><div class="quiet">' + (b.length === 2 ? 'Two tags still need a second touch' : 'One tag still needs a second touch') + '</div>' + block.join(''), 'blocked')
        : card('<div class="big">Ready to leave</div><div class="quiet">All tags are closed.</div>', 'ready')) +
        card('<h2>Done</h2>' + done.join(''));
      act.innerHTML = '<button class="btn primary' + (b.length ? ' off' : '') + '" id="lEnd">' + (b.length ? 'End visit after ' + (b.length === 2 ? 'both tags' : 'the tag') : 'End visit') + '</button>';
      wire({ lEnd: () => { if (blockers().length) { sayBlockers(); return; } ask({ title: 'End visit', text: M.EN.endQ, speak: m('endQ'), yes: closeVisit }); } });
    },
    other(view, act) {
      bar(visit.kind === 'oneTime' ? 'One-time visit' : 'Other job', '', timerChip() + '<button class="chip end" id="oEnd">End visit</button>');
      const has = t => visit.photos.some(p => p.type === t);
      view.innerHTML = card('<div class="big">' + esc(visit.kind === 'oneTime' ? 'One-time customer' : 'Other job') + '</div><div class="quiet">' + esc(visit.kind === 'oneTime' ? 'One-time customer or extra work' : 'At ' + visit.name) + '</div>' +
          '<label>Name or job (optional)</label><input type="text" id="oName" value="' + esc(visit.jobName) + '" placeholder="e.g. Mr Durand, pump repair">') +
        '<button class="photo' + (has('Arrival') ? ' done' : '') + '" id="oP1">' + (has('Arrival') ? '✓ ' : '📷 ') + 'Photo on arrival</button>' +
        '<button class="photo' + (has('Departure') ? ' done' : '') + '" id="oP2">' + (has('Departure') ? '✓ ' : '📷 ') + 'Photo on departure</button>' +
        optBtn('oNotes', 'Take notes', visit.notes.length ? visit.notes.length + ' saved' : 'Write a note') +
        optBtn('oMemo', 'Record voice memo', NATIVE ? 'Dictated to text, recording kept' : 'Dictated to text');
      $('#oName').oninput = e => { visit.jobName = e.target.value; saveVisit(); };
      wire({ oP1: () => openCamera('Arrival', false), oP2: () => openCamera('Departure', false), oNotes: () => go('notes'), oMemo: recordMemo, oEnd: goLeave });
      act.innerHTML = '<button class="btn secondary" id="oPhoto">📷 Photo</button><button class="btn primary" id="oSpeak">🎙 Memo</button>';
      wire({ oPhoto: () => openCamera(autoType(), cfg.autoPhoto), oSpeak: recordMemo });
    },
    bring(view) {
      bar('Bring next time', 'Back');
      const open = bring.filter(b => !b.done), done = bring.filter(b => b.done);
      const groups = {};
      open.forEach(b => { (groups[b.item.toLowerCase()] = groups[b.item.toLowerCase()] || []).push(b); });
      view.innerHTML = '<div class="quiet">Supplies for all customers · tick off as you load the van</div>' +
        (open.length ? Object.keys(groups).map(k => {
          const g = groups[k];
          return '<label class="tick big"><input type="checkbox" data-ids="' + g.map(b => b.id).join(',') + '"><span><b>' + esc(g[0].item) + '</b><span class="quiet">' + esc(g.map(b => b.clientName || 'No customer').join(', ')) + '</span></span></label>';
        }).join('') : card('<div class="quiet">Nothing to bring. Items appear here when you touch a chemical tank tag or add them in notes.</div>')) +
        card('<h2>Add item</h2><div class="inline"><input type="text" id="bItem" placeholder="Item"><button class="btn small secondary" id="bAdd">Add</button></div>') +
        (done.length ? card('<h2>Loaded</h2>' + done.map(b => '<label class="tick"><input type="checkbox" checked data-ids="' + b.id + '"><span><s>' + esc(b.item) + '</s><span class="quiet">' + esc(b.clientName || '') + '</span></span></label>').join('')) : '');
      view.querySelectorAll('input[data-ids]').forEach(cb => cb.onchange = () => { cb.dataset.ids.split(',').forEach(id => toggleBring(id)); });
      wire({ bAdd: () => { addBring($('#bItem').value, null); render(); } });
    },
    settings(view, act) {
      bar('Settings', 'Back');
      view.innerHTML = '<h2 class="h">Edit customer info</h2>' + optBtn('sEdit', 'Choose a customer to edit', clients.length + ' customers') +
        '<details class="card"><summary><b>App connection</b></summary>' +
        '<label>Web app URL</label><input type="url" id="sUrl" value="' + esc(cfg.url) + '" placeholder="https://script.google.com/macros/s/…/exec">' +
        '<label>App key</label><input type="text" id="sKey" value="' + esc(cfg.key) + '" autocomplete="off">' +
        '<p><button class="btn small primary" id="sSave">Save and load customers</button> <button class="btn small secondary" id="tSync">Upload now</button></p>' +
        '<div class="quiet">' + clients.length + ' customers' + (LS.get('clientsAt', '') ? ' · loaded ' + new Date(LS.get('clientsAt')).toLocaleString() : '') + (syncErr ? ' · sync error: ' + esc(syncErr) : '') + '</div></details>' +
        '<details class="card"><summary><b>Bluetooth remote</b></summary><div class="quiet">Main: ' + esc(cfg.primary.join(', ')) + '<br>Second: ' + esc(cfg.secondary.join(', ')) + '<br>Photo: ' + esc((cfg.photo || []).join(', ') || 'not set') + '</div>' +
        '<p><button class="btn small secondary" id="lP">Learn main</button> <button class="btn small secondary" id="lS">Learn second</button> <button class="btn small secondary" id="lF">Learn photo</button> <button class="btn small secondary" id="lR">Reset</button></p>' +
        '<p><button class="btn small ' + (cfg.autoPhoto ? 'primary' : 'secondary') + '" id="lA">One-press photo: ' + (cfg.autoPhoto ? 'ON' : 'OFF') + '</button></p>' +
        '<div class="quiet">' + (learning ? '<b>Press the ' + ({ primary: 'main', secondary: 'second', photo: 'photo' }[learning]) + ' button now…</b>' : 'Main: yes / speak / confirm. Second: wrong customer / photo / cancel. Hold main: end visit. Hold second: notes.') + '</div></details>' +
        '<details class="card"><summary><b>Phone</b></summary><p><button class="btn small secondary" id="tVoice">Test speech</button> <button class="btn small secondary" id="tNfc">Start NFC</button></p>' +
        (NATIVE ? '<p><button class="btn small secondary" id="nBattery">Battery: don\'t restrict</button> <button class="btn small secondary" id="nFull">Allow alarm pop-ups</button> <button class="btn small secondary" id="nApp">App permissions</button></p>' : '') +
        '<div class="quiet">NFC: ' + nfcState + ' · Version ' + VERSION + (NATIVE ? ' (Android app ' + esc(NATIVE.version()) + ')' : '') + '</div></details>';
      wire({
        sEdit: () => go('list', { purpose: 'edit' }),
        sSave: async () => { cfg.url = $('#sUrl').value.trim(); cfg.key = $('#sKey').value.trim(); LS.set('cfg', cfg); await loadClients(); },
        tSync: sync,
        lP: () => { learning = 'primary'; render(); }, lS: () => { learning = 'secondary'; render(); }, lF: () => { learning = 'photo'; render(); },
        lR: () => { Object.assign(cfg, DEFAULT_KEYS, { photo: [] }); LS.set('cfg', cfg); render(); },
        lA: () => { cfg.autoPhoto = !cfg.autoPhoto; LS.set('cfg', cfg); render(); },
        tVoice: () => { unlockAudio(); say('Pool logger ready.', 'EN'); setTimeout(() => say('Prêt.', 'FR'), 1800); },
        tNfc: () => { if (nfcState !== 'unsupported') nfcState = NATIVE ? 'on' : 'off'; startNfc().then(render); },
        nBattery: () => NATIVE.openSettings('battery'), nFull: () => NATIVE.openSettings('fullscreen'), nApp: () => NATIVE.openSettings('app')
      });
      view.querySelectorAll('details').forEach((d, i) => { if (screenData.open === i) d.open = true; d.ontoggle = () => { if (d.open) screenData.open = i; }; });
    }
  };

  // New / edit customer form (same fields)
  const FILTRATION = ['Sand', 'DE', 'Cartridge', 'Bag'];
  const TREATMENT = ['Auto dosing', 'Salt cell', 'Peroxide'];
  function customerForm(view, act, existing) {
    const isNew = !existing;
    if (!screenData.form) {
      const c = existing || {};
      screenData.form = { Name: c.Name || '', Email: c.Email || '', Language: langOf(c.Name ? c : { Language: 'FR' }), Contact: c.Contact || '', GateCode: c.GateCode || '',
        Volume_m3: c.Volume_m3 || '', Filtration: c.Filtration || '', Treatment: c.Treatment || '', Lat: c.Lat, Lng: c.Lng };
      TAGS.forEach(([f]) => { screenData.form[f] = tagOf(c, f); });
    }
    const f = screenData.form;
    bar(isNew ? 'Set up new customer' : 'Edit customer', isNew ? 'Back' : 'Settings');
    if (!isNew) SCREENS.editCustomer.back = () => go('list', { purpose: 'edit' });
    const treat = String(f.Treatment || '').split(',').map(x => x.trim()).filter(Boolean);
    const inp = (k, label, type, ph) => '<label>' + label + '</label><input type="' + (type || 'text') + '" data-f="' + k + '" value="' + esc(f[k]) + '" placeholder="' + esc(ph || '') + '"' + (type === 'number' ? ' inputmode="decimal"' : '') + '>';
    view.innerHTML = (isNew ? '<div class="quiet">Location, pool and tags</div>' : '<div class="big">' + esc(existing.Name) + '</div>') +
      '<button class="opt loc' + (num(f.Lat) !== null ? ' done' : '') + '" id="cLoc"><b>' + (num(f.Lat) !== null ? (isNew ? '✓ Location saved – record again' : 'Change location') : 'Walk to the centre of the property, then press here') + '</b><span>' + (num(f.Lat) !== null ? f.Lat + ', ' + f.Lng : 'Creates a zone 100 m across') + '</span></button>' +
      card('<h2>Customer</h2>' + inp('Name', 'Name') + inp('Contact', 'Contact', 'tel', 'Phone number') + inp('Email', 'Email for reports', 'email') +
        '<label>Report language</label><div class="seg">' + ['FR', 'EN'].map(l => '<button class="segbtn' + (f.Language === l ? ' on' : '') + '" data-lang="' + l + '">' + (l === 'FR' ? 'Français' : 'English') + '</button>').join('') + '</div>' +
        inp('GateCode', 'Gate code')) +
      card('<h2>Pool</h2>' + inp('Volume_m3', 'Pool volume (m³)', 'number') +
        '<label>Filtration</label><div class="seg">' + FILTRATION.map(x => '<button class="segbtn' + (f.Filtration === x ? ' on' : '') + '" data-filt="' + x + '">' + x + '</button>').join('') + '</div>' +
        '<label>Treatment</label><div class="seg">' + TREATMENT.map(x => '<button class="segbtn' + (treat.includes(x) ? ' on' : '') + '" data-treat="' + x + '">' + x + '</button>').join('') + '</div>') +
      card('<h2>' + (isNew ? 'Link NFC tags' : 'NFC tags') + '</h2><div class="quiet">Press Link, then touch the tag with the phone.</div>' +
        TAGS.map(([k, label]) => {
          const on = linking && linking.field === k;
          return '<div class="row"><span><b>' + label + '</b><span class="quiet"> ' + (on ? 'touch the tag now…' : (f[k] ? 'Linked' : 'Not linked')) + '</span></span>' +
            '<span>' + (f[k] && !on ? '<button class="btn small secondary" data-unlink="' + k + '">Remove</button> ' : '') + '<button class="btn small ' + (on ? 'primary' : 'secondary') + '" data-link="' + k + '">' + (on ? 'Cancel' : (f[k] ? 'Re-link' : 'Link')) + '</button></span></div>';
        }).join(''));
    view.querySelectorAll('input[data-f]').forEach(i => { i.oninput = () => { f[i.dataset.f] = i.value; }; });
    view.querySelectorAll('[data-lang]').forEach(b => b.onclick = () => { f.Language = b.dataset.lang; render(); });
    view.querySelectorAll('[data-filt]').forEach(b => b.onclick = () => { f.Filtration = f.Filtration === b.dataset.filt ? '' : b.dataset.filt; render(); });
    view.querySelectorAll('[data-treat]').forEach(b => b.onclick = () => {
      const t = treat.includes(b.dataset.treat) ? treat.filter(x => x !== b.dataset.treat) : treat.concat(b.dataset.treat);
      f.Treatment = t.join(', '); render();
    });
    view.querySelectorAll('[data-link]').forEach(b => b.onclick = () => {
      if (linking && linking.field === b.dataset.link) linking = null;
      else { linking = { client: existing || { ClientID: '__new__' }, field: b.dataset.link, form: f }; startNfc(); say('Touch the tag.', 'EN'); }
      render();
    });
    view.querySelectorAll('[data-unlink]').forEach(b => b.onclick = () => { f[b.dataset.unlink] = ''; render(); });
    $('#cLoc').onclick = () => recordLocation(existing, f);
    act.innerHTML = '<button class="btn primary" id="cSave">' + (isNew ? 'Save customer' : 'Save changes') + '</button>';
    $('#cSave').onclick = () => {
      if (!String(f.Name).trim()) { toast('Enter a name'); return; }
      const fields = { Name: String(f.Name).trim(), Email: f.Email, Language: f.Language, Contact: f.Contact, GateCode: f.GateCode,
        Volume_m3: num(f.Volume_m3) !== null ? num(f.Volume_m3) : '', Filtration: f.Filtration, Treatment: f.Treatment };
      if (num(f.Lat) !== null) { fields.Lat = num(f.Lat); fields.Lng = num(f.Lng); }
      TAGS.forEach(([k]) => { fields[k] = f[k] || ''; });
      linking = null;
      if (isNew) {
        const c = { ClientID: 'C' + Date.now().toString(36).toUpperCase() };
        fields.ZoneRadius_m = 50;
        saveClientFields(c, fields);
        toast('Customer saved');
        ask({ title: 'Customer saved', text: 'Start a visit at ' + fields.Name + ' now?', yesLabel: 'Yes, start timer', noLabel: 'Not now', yes: () => startVisit(c), no: () => go('home') });
      } else {
        saveClientFields(existing, fields); toast('Changes saved'); go('list', { purpose: 'edit' });
      }
    };
  }

  // ---------- Start ----------
  if (!NATIVE && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
  if (visit && (!visit.readings || !Array.isArray(visit.notes))) visit = null; // a visit saved by an older version
  startGps(); requestWake(); render(); sync(); pushClients(); pushNative();
  if (cfg.url && cfg.key && (!clients.length || Date.now() - Date.parse(LS.get('clientsAt', 0) || 0) > 3 * 3600000)) loadClients(true);

  // Called by the Android layer
  window.PoolNative = {
    onLocation(lat, lng, acc, speed) { onPos({ coords: { latitude: lat, longitude: lng, accuracy: acc, speed: speed < 0 ? null : speed } }); },
    onSpeech(alts) { onSpeech(alts); },
    onSpeechError(code) { $('#listening').classList.add('hidden'); say(m('notHeard')); if (code !== '7' && code !== 'memo') toast('Voice error ' + code); },
    onMemo(text, audioB64, mime) { onMemo(text, audioB64, mime); },
    onMemoUnavailable() { listen('note'); },
    onResume() { sync(); render(); },
    tick() { tick(); evaluateZone(); }
  };
  window.PoolApp = {
    onTag, onButton, handleUtterance, onPos, onMemo, go, get visit() { return visit; }, get screen() { return screen; },
    get clients() { return clients; }, get bring() { return bring; }, blockers, sync, VERSION,
    get syncState() { return { syncing, syncErr, pendingCount, ops: ops.length }; },
    get debug() { return { cand: candidate.client && candidate.client.Name, pend: candidate.pending && candidate.pending.Name, since: candidate.since, pos }; }
  };
})();
