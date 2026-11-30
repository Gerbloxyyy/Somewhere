(() => {
  'use strict';

  // ---------- tiny helpers ----------
  const $ = (s, el = document) => el.querySelector(s);
  const h = (tag, props = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null) el.append(kid);
    return el;
  };
  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : 'p' + Date.now() + Math.random().toString(16).slice(2));
  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const parseDate = s => new Date((s || today()) + 'T12:00:00');
  const fmtDate = s => parseDate(s).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  const fmtMonth = s => parseDate(s).toLocaleDateString(undefined, { year: 'numeric', month: 'long' });
  const fmtCoords = (lat, lng) => `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  const urlCache = new WeakMap();
  const blobUrl = blob => {
    if (!urlCache.has(blob)) urlCache.set(blob, URL.createObjectURL(blob));
    return urlCache.get(blob);
  };

  let toastTimer;
  const toast = msg => {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
  };

  // ---------- storage (IndexedDB; photos are stored as Blobs) ----------
  const DB = {
    db: null,
    open() {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open('somewhere', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('places', { keyPath: 'id' });
        req.onsuccess = () => { this.db = req.result; resolve(); };
        req.onerror = () => reject(req.error);
      });
    },
    run(mode, fn) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('places', mode);
        const req = fn(tx.objectStore('places'));
        tx.oncomplete = () => resolve(req && req.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    },
    all() { return this.run('readonly', s => s.getAll()); },
    put(p) { return this.run('readwrite', s => s.put(p)); },
    del(id) { return this.run('readwrite', s => s.delete(id)); },
  };

  // ---------- location ----------
  async function getPosition() {
    const cap = window.Capacitor;
    const native = cap && cap.isNativePlatform && cap.isNativePlatform() && cap.Plugins && cap.Plugins.Geolocation;
    if (native) {
      try { await cap.Plugins.Geolocation.requestPermissions(); } catch (e) { /* fall through */ }
      const p = await cap.Plugins.Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 15000 });
      return { lat: p.coords.latitude, lng: p.coords.longitude };
    }
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('Location is not available on this device.'));
      navigator.geolocation.getCurrentPosition(
        p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
        err => reject(new Error(err.code === 1 ? 'Location permission was denied.' : "Couldn't find your location.")),
        { enableHighAccuracy: true, timeout: 15000 });
    });
  }

  // ---------- photos: shrink so the journal stays light ----------
  async function shrink(file, max = 1600) {
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const w = Math.round(bmp.width * scale), ht = Math.round(bmp.height * scale);
      const c = document.createElement('canvas');
      c.width = w; c.height = ht;
      c.getContext('2d').drawImage(bmp, 0, 0, w, ht);
      if (bmp.close) bmp.close();
      return await new Promise(res => c.toBlob(b => res(b || file), 'image/jpeg', 0.86));
    } catch (e) {
      return file;
    }
  }

  // ---------- state ----------
  let places = [];
  let map = null, userMarker = null, draftMarker = null;
  const markers = new Map();
  let draft = null;           // {lat,lng} dropped by tapping the map
  let pickMode = false;       // choosing a location for the open form
  let form = null;            // place being created/edited
  let query = '';

  const pinIcon = cls => L.divIcon({ className: '', html: `<div class="pin ${cls || ''}"></div>`, iconSize: [26, 26], iconAnchor: [13, 31] });

  // ---------- bottom sheet (with Android back-button support) ----------
  const sheet = $('#sheet'), sheetBody = $('#sheetBody'), backdrop = $('#backdrop');
  let sheetOpen = false;
  function showSheet(content) {
    sheetBody.replaceChildren(content);
    sheetBody.scrollTop = 0;
    sheet.classList.add('open');
    backdrop.classList.add('open');
    if (!sheetOpen) { sheetOpen = true; history.pushState({ sheet: 1 }, ''); }
  }
  function hideSheet() {
    if (!sheetOpen) return;
    sheetOpen = false;
    sheet.classList.remove('open');
    backdrop.classList.remove('open');
    if (history.state && history.state.sheet) history.back();
  }
  window.addEventListener('popstate', () => {
    if (sheetOpen) { sheetOpen = false; sheet.classList.remove('open'); backdrop.classList.remove('open'); }
  });
  backdrop.addEventListener('click', hideSheet);

  const lightbox = $('#lightbox');
  lightbox.addEventListener('click', () => { lightbox.hidden = true; });
  const openPhoto = blob => { $('img', lightbox).src = blobUrl(blob); lightbox.hidden = false; };

  // ---------- map ----------
  function initMap() {
    if (typeof L === 'undefined') {
      $('#mapFallback').hidden = false;
      return;
    }
    map = L.map('map', { zoomControl: false, attributionControl: true }).setView([20, 10], 2);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    map.on('click', e => dropDraft(e.latlng.lat, e.latlng.lng));
  }

  function dropDraft(lat, lng) {
    draft = { lat, lng };
    if (draftMarker) draftMarker.remove();
    draftMarker = L.marker([lat, lng], { icon: pinIcon('draft') }).addTo(map);
    if (pickMode && form) {
      pickMode = false;
      form.lat = lat; form.lng = lng;
      clearDraft();
      renderEditor();
      return;
    }
    const hint = $('#mapHint');
    hint.textContent = 'Pin dropped. Press “Mark place” to add details.';
    hint.hidden = false;
    refreshHints();
  }

  function clearDraft() {
    draft = null;
    if (draftMarker) { draftMarker.remove(); draftMarker = null; }
    $('#mapHint').hidden = true;
    refreshHints();
  }

  function refreshMarkers() {
    if (!map) return;
    markers.forEach(m => m.remove());
    markers.clear();
    for (const p of places) {
      const m = L.marker([p.lat, p.lng], { icon: pinIcon(), title: p.title }).addTo(map);
      m.on('click', () => openDetail(p.id));
      markers.set(p.id, m);
    }
  }

  function fitAll() {
    if (!map || !places.length) return;
    if (places.length === 1) return map.setView([places[0].lat, places[0].lng], 14);
    map.fitBounds(L.latLngBounds(places.map(p => [p.lat, p.lng])), { padding: [60, 60], maxZoom: 15 });
  }

  function refreshHints() {
    $('#mapEmpty').hidden = !(map && places.length === 0 && !draft && !pickMode);
    $('#subtitle').textContent = places.length
      ? `${places.length} place${places.length === 1 ? '' : 's'} remembered`
      : 'A personal location journal';
  }

  async function locateMe() {
    try {
      const pos = await getPosition();
      if (!map) return;
      if (userMarker) userMarker.remove();
      userMarker = L.marker([pos.lat, pos.lng], { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }), interactive: false }).addTo(map);
      map.flyTo([pos.lat, pos.lng], 16);
      switchTab('map');
    } catch (e) { toast(e.message || "Couldn't find your location."); }
  }

  // ---------- tabs ----------
  function switchTab(tab) {
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    $('#mapView').classList.toggle('active', tab === 'map');
    $('#listView').classList.toggle('active', tab === 'list');
    if (tab === 'map' && map) setTimeout(() => map.invalidateSize(), 30);
    if (tab === 'list') renderList();
  }
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  // ---------- journal list ----------
  function renderList() {
    const q = query.trim().toLowerCase();
    const items = places
      .filter(p => !q || (p.title + ' ' + p.note).toLowerCase().includes(q))
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt);
    const list = $('#list');
    list.replaceChildren();
    if (!items.length) {
      list.append(h('div', { class: 'list-empty' }, places.length ? 'No places match your search.' : h('span', {}, 'No places yet.', h('br'), 'Mark your first one with the + button.')));
      return;
    }
    let lastMonth = '';
    for (const p of items) {
      const month = fmtMonth(p.date);
      if (month !== lastMonth) { list.append(h('div', { class: 'month', text: month })); lastMonth = month; }
      const thumb = p.photos && p.photos.length
        ? h('img', { class: 'thumb', src: blobUrl(p.photos[0]), alt: '', loading: 'lazy' })
        : h('div', { class: 'thumb', text: '📍' });
      list.append(h('button', { class: 'card', onclick: () => openDetail(p.id) },
        thumb,
        h('div', { class: 'meta' },
          h('h3', { text: p.title }),
          h('div', { class: 'date', text: fmtDate(p.date) }),
          p.note ? h('p', { text: p.note }) : null)));
    }
  }
  $('#search').addEventListener('input', e => { query = e.target.value; renderList(); });

  // ---------- place detail ----------
  function openDetail(id) {
    const p = places.find(x => x.id === id);
    if (!p) return;
    const gallery = p.photos && p.photos.length
      ? h('div', { class: 'gallery' }, p.photos.map(b => h('img', { src: blobUrl(b), alt: '', onclick: () => openPhoto(b) })))
      : null;
    const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
    showSheet(h('div', { class: 'sheet' },
      gallery,
      h('h2', { text: p.title }),
      h('div', { class: 'when', text: fmtDate(p.date) }),
      p.note ? h('div', { class: 'note', text: p.note }) : null,
      h('div', { class: 'coords', text: '📍 ' + fmtCoords(p.lat, p.lng) }),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', text: 'Show on map', onclick: () => { hideSheet(); switchTab('map'); if (map) map.flyTo([p.lat, p.lng], 16); } }),
        h('a', { class: 'btn', href: mapsUrl, target: '_blank', rel: 'noopener', text: 'Open in Maps' }),
        h('button', { class: 'btn', text: 'Edit', onclick: () => openEditor(p) }),
        h('button', { class: 'btn danger', text: 'Delete', onclick: () => removePlace(p) }))));
  }

  async function removePlace(p) {
    if (!confirm(`Delete “${p.title}”? This can't be undone.`)) return;
    await DB.del(p.id);
    places = places.filter(x => x.id !== p.id);
    hideSheet();
    refreshAll();
    toast('Place deleted');
  }

  // ---------- editor ----------
  function openEditor(place, coords) {
    if (place) {
      form = { ...place, photos: [...(place.photos || [])], _new: false };
    } else {
      form = { id: newId(), title: '', note: '', date: today(), lat: null, lng: null, photos: [], createdAt: Date.now(), _new: true };
      if (coords) { form.lat = coords.lat; form.lng = coords.lng; }
    }
    renderEditor();
    if (form._new && form.lat == null) useMyLocation(true);
  }

  async function useMyLocation(quiet) {
    const target = form;
    const status = $('#locText');
    if (status) status.textContent = 'Finding you…';
    try {
      const pos = await getPosition();
      if (form !== target) return;
      form.lat = pos.lat; form.lng = pos.lng;
    } catch (e) {
      if (!quiet) toast(e.message);
    }
    if (form === target) updateLocRow();
  }

  function updateLocRow() {
    const t = $('#locText');
    if (!t || !form) return;
    t.textContent = form.lat == null ? 'No location yet. Use GPS or pick on the map.' : '📍 ' + fmtCoords(form.lat, form.lng);
  }

  function renderEditor() {
    const f = form;
    const photosEl = h('div', { class: 'photos' });
    const drawPhotos = () => {
      photosEl.replaceChildren();
      f.photos.forEach((b, i) => photosEl.append(h('div', { class: 'ph' },
        h('img', { src: blobUrl(b), alt: '' }),
        h('button', { class: 'x', type: 'button', 'aria-label': 'Remove photo', text: '×', onclick: () => { f.photos.splice(i, 1); drawPhotos(); } }))));
      const input = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
      input.addEventListener('change', async () => {
        const files = [...input.files];
        if (!files.length) return;
        toast('Adding photos…');
        for (const file of files) f.photos.push(await shrink(file));
        drawPhotos();
      });
      photosEl.append(h('button', { class: 'ph add', type: 'button', onclick: () => input.click() },
        h('b', { text: '+' }), 'Add photos'), input);
    };
    drawPhotos();

    const title = h('input', { type: 'text', placeholder: 'Where was this?', value: f.title, maxlength: 120 });
    title.addEventListener('input', () => { f.title = title.value; });
    const date = h('input', { type: 'date', value: f.date });
    date.addEventListener('input', () => { f.date = date.value || today(); });
    const note = h('textarea', { placeholder: 'What happened here? Who were you with? What did it smell like?' });
    note.value = f.note;
    note.addEventListener('input', () => { f.note = note.value; });

    const locText = h('div', { id: 'locText' });
    const save = h('button', { class: 'btn primary', type: 'button', text: f._new ? 'Save place' : 'Save changes', onclick: savePlace });

    showSheet(h('div', { class: 'sheet' },
      h('h2', { text: f._new ? 'New place' : 'Edit place' }),
      h('label', { class: 'field' }, 'Name', title),
      h('label', { class: 'field' }, 'Date visited', date),
      h('div', { class: 'field' }, 'Photos', photosEl),
      h('label', { class: 'field' }, 'What happened', note),
      h('div', { class: 'field' }, 'Location',
        h('div', { class: 'locrow' }, locText,
          h('div', { class: 'row' },
            h('button', { class: 'btn', type: 'button', text: 'Use my location', onclick: () => useMyLocation(false) }),
            h('button', { class: 'btn', type: 'button', text: 'Pick on map', onclick: pickOnMap })))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: () => { form = null; clearDraft(); hideSheet(); } }),
        save)));
    updateLocRow();
  }

  function pickOnMap() {
    if (!map) return toast('The map is not available.');
    pickMode = true;
    hideSheet();
    switchTab('map');
    const hint = $('#mapHint');
    hint.textContent = 'Tap the map where this place is.';
    hint.hidden = false;
    $('#mapEmpty').hidden = true;
    if (form && form.lat != null) map.setView([form.lat, form.lng], Math.max(map.getZoom(), 15));
  }

  async function savePlace() {
    const f = form;
    if (!f) return;
    if (f.lat == null) return toast('Add a location first: use GPS or pick on the map.');
    const record = {
      id: f.id, title: f.title.trim() || 'Somewhere', note: f.note.trim(), date: f.date || today(),
      lat: f.lat, lng: f.lng, photos: f.photos, createdAt: f.createdAt, updatedAt: Date.now(),
    };
    try {
      await DB.put(record);
    } catch (e) {
      return toast("Couldn't save. Your device may be out of storage.");
    }
    const i = places.findIndex(p => p.id === record.id);
    if (i >= 0) places[i] = record; else places.push(record);
    const wasNew = f._new;
    form = null;
    clearDraft();
    hideSheet();
    refreshAll();
    if (map) { switchTab('map'); map.flyTo([record.lat, record.lng], Math.max(map.getZoom(), 15)); }
    toast(wasNew ? 'Place saved' : 'Changes saved');
  }

  function refreshAll() {
    refreshMarkers();
    refreshHints();
    if ($('#listView').classList.contains('active')) renderList();
  }

  // ---------- wiring ----------
  $('#fab').addEventListener('click', () => {
    if (pickMode) { pickMode = false; $('#mapHint').hidden = true; if (form) return renderEditor(); }
    openEditor(null, draft);
  });
  $('#locateBtn').addEventListener('click', locateMe);

  (async function init() {
    try {
      await DB.open();
      places = await DB.all();
    } catch (e) {
      toast("Couldn't open your journal storage.");
    }
    initMap();
    refreshMarkers();
    fitAll();
    refreshHints();
  })();
})();
