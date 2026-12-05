/* Company phones only (Jomu, December 5, 2026).
 * Used by the KTV Staff app and the DR / inventory app. Not used by the DG Time Clock or the customer booking page.
 * A web app cannot read a phone's real hardware ID, so the first time the app opens on a phone it makes a random
 * device ID and keeps it in localStorage, with IndexedDB as a backup. A manager (Bucho, Kacho or Jomu) approves the
 * device; only then does the login screen appear. The server checks the device on every login, save and sync.
 * If the browser data is cleared or the app is reinstalled, the phone gets a new ID and must be approved again. */
var CDEV = (function () {
  'use strict';
  var KEY = 'dg_company_device_id', DB = 'dg_company_device', ID = '';
  function rnd() {
    var a = new Uint8Array(18), c = window.crypto || window.msCrypto;
    if (c && c.getRandomValues) c.getRandomValues(a); else for (var i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    return 'D' + Array.prototype.map.call(a, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('').toUpperCase();
  }
  function idb(mode, val) {
    return new Promise(function (ok) {
      try {
        var r = indexedDB.open(DB, 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
        r.onerror = function () { ok(''); };
        r.onsuccess = function () {
          try {
            var st = r.result.transaction('kv', mode === 'get' ? 'readonly' : 'readwrite').objectStore('kv');
            var q = mode === 'get' ? st.get('id') : st.put(val, 'id');
            q.onsuccess = function () { ok(mode === 'get' ? (q.result || '') : val); };
            q.onerror = function () { ok(''); };
          } catch (e) { ok(''); }
        };
      } catch (e) { ok(''); }
    });
  }
  function okId(x) { return /^[A-Za-z0-9-]{20,64}$/.test(String(x || '')); }
  /** Loads (or makes) this phone's device ID. Call once before the app starts. */
  function init() {
    var ls = ''; try { ls = localStorage.getItem(KEY) || ''; } catch (e) {}
    return idb('get').then(function (db) {
      ID = okId(ls) ? ls : okId(db) ? db : rnd();
      try { localStorage.setItem(KEY, ID); } catch (e) {}
      if (db !== ID) idb('put', ID);
      return ID;
    });
  }
  function id() { return ID; }
  function short() { return ID.slice(0, 8); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function okKey(app) { return 'dg_cdev_ok_' + app; }
  function cachedOk(app) { try { var o = JSON.parse(localStorage.getItem(okKey(app)) || 'null'); return !!(o && o.id === ID); } catch (e) { return false; } }
  function setOk(app, on) { try { on ? localStorage.setItem(okKey(app), JSON.stringify({ id: ID, at: Date.now() })) : localStorage.removeItem(okKey(app)); } catch (e) {} }
  function isBlocked(e) { return /^DEVICE_BLOCKED\|/.test(String(e && e.message || '')); }
  function blockedText(e) { return String(e && e.message || '').replace(/^DEVICE_BLOCKED\|/, ''); }
  function model() { return String(navigator.userAgent || '').slice(0, 120); }
  var APPNAME = { KTV: 'KTV Staff app', DR: 'DR / Inventory app' };

  /** Shows the "Device not registered" screen until this phone is approved, then calls onOk().
   * opts: { app: 'KTV'|'DR', root: element, call: function (fn, args) -> Promise (no login), msg: optional text, onOk: fn(mgrOnly) } */
  function gate(opts) {
    var app = opts.app, root = opts.root, SOFT = false;
    function skipKey() { return 'dg_cdev_skip_' + app; }
    function skipped() { try { return +(localStorage.getItem(skipKey()) || 0) > Date.now() - 864e5; } catch (e) { return false; } }
    function draw(status, info, err) {
      var pend = status === 'pending', rev = status === 'revoked';
      root.innerHTML = '<main class="wrap" style="max-width:520px;margin:0 auto;padding:16px">' +
        '<section class="card" aria-labelledby="cdT" style="padding:18px">' +
        '<h1 id="cdT" style="margin:0 0 6px;font-size:26px">🔒 Device not registered</h1>' +
        '<p>The ' + esc(APPNAME[app]) + ' works only on <b>company phones</b> that a manager has approved.</p>' +
        (opts.msg ? '<div class="err" role="alert">' + esc(opts.msg) + '</div>' : '') +
        '<p style="margin:12px 0 4px">This device ID</p><div style="font:700 30px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:2px">' + esc(short()) + '</div>' +
        '<div style="font:12px ui-monospace,Menlo,Consolas,monospace;opacity:.7;word-break:break-all">' + esc(ID) + '</div>' +
        (pend ? '<div class="ok warn" role="status" style="margin-top:14px">⏳ <b>Request sent.</b> Waiting for a manager (Bucho, Kacho or Jomu) to approve "' + esc(info && info.name || '') + '".</div>' +
          '<button class="btn p full" id="cdChk" style="margin-top:12px;width:100%">Check again</button>' :
          (rev ? '<div class="err" role="alert" style="margin-top:14px">A manager removed this device. Ask again only if this is still a company phone.</div>' : '') +
          '<form id="cdF" style="margin-top:14px"><label for="cdN">Name this device *</label><input id="cdN" maxlength="40" required placeholder="e.g. DAS Cashier Phone" value="' + esc(info && info.name || '') + '">' +
          '<label for="cdB">Where is it used? *</label><select id="cdB" required><option value="">Choose…</option>' +
          [['DAS', 'Dasma (DAS RYW / KTV / Stock Room)'], ['BAC', 'Bacoor (BAC RYW)'], ['LP', 'Las Piñas (LP RYW)'], ['OFFICE', 'Office']].map(function (b) { return '<option value="' + b[0] + '"' + (info && info.branch === b[0] ? ' selected' : '') + '>' + b[1] + '</option>'; }).join('') + '</select>' +
          '<button class="btn p full" style="margin-top:14px;width:100%">Request access</button></form>') +
        '<div id="cdE" class="err" role="alert" hidden></div>' +
        (err ? '<div class="err" role="alert" style="margin-top:10px">' + esc(err) + '</div>' : '') +
        '<p style="margin-top:16px;font-size:14px;opacity:.8">If this phone\'s browser data is cleared or the app is reinstalled, it gets a new device ID and a manager must approve it again.</p>' +
        (SOFT ? '<div class="warn" style="margin-top:12px">"Company phones only" is not switched on yet. Please send the request now, then you can continue.</div><button class="btn g" id="cdSkip" style="margin-top:8px;width:100%">Continue for now</button>' : '') +
        '<button class="btn ghost" id="cdMgr" style="margin-top:6px">Manager? Log in on this device</button>' +
        '</section></main>';
      var f = root.querySelector('#cdF'), chk = root.querySelector('#cdChk'), e = root.querySelector('#cdE');
      root.querySelector('#cdMgr').onclick = function () { opts.onOk(true); };
      var sk = root.querySelector('#cdSkip'); if (sk) sk.onclick = function () { try { localStorage.setItem(skipKey(), String(Date.now())); } catch (e) {} opts.onOk(false); };
      if (chk) chk.onclick = function () { chk.disabled = true; chk.textContent = 'Checking…'; check(); };
      if (f) f.onsubmit = function (ev) {
        ev.preventDefault(); var b = f.querySelector('button'); e.hidden = true;
        var nm = root.querySelector('#cdN').value.trim(), br = root.querySelector('#cdB').value;
        if (nm.length < 3) { e.textContent = 'Please give this device a name, e.g. "DAS Cashier Phone".'; e.hidden = false; return; }
        if (!br) { e.textContent = 'Please choose where this device is used.'; e.hidden = false; return; }
        b.disabled = true; b.textContent = 'Sending…';
        opts.call('devRequest', [ID, app, nm, br, model()]).then(function (r) {
          if (r && r.status === 'approved') { setOk(app, true); opts.onOk(false); } else if (SOFT) { opts.onOk(false); } else draw('pending', { name: nm, branch: br });
        }).catch(function (x) { b.disabled = false; b.textContent = 'Request access'; e.textContent = x.message; e.hidden = false; });
      };
    }
    function check() {
      opts.call('devStatus', [ID, app]).then(function (r) {
        if (r && r.status === 'approved') { setOk(app, true); opts.onOk(false); return; }
        setOk(app, false); SOFT = !!(r && r.lock === false);
        if (SOFT && !opts.msg && (r.status === 'pending' || skipped())) { opts.onOk(false); return; }
        draw(r && r.status || 'unknown', r);
      }).catch(function (x) {
        if ((cachedOk(app) || skipped()) && !opts.msg) { opts.onOk(false); return; } // offline: approved phones keep working from the saved approval
        draw('unknown', null, navigator.onLine === false ? 'No internet. This phone must be online once to check its approval.' : x.message);
      });
    }
    if (!ID) { root.innerHTML = '<main class="wrap"><p>Loading…</p></main>'; init().then(function () { gate(opts); }); return; }
    if (opts.msg) setOk(app, false);
    if (!opts.msg && cachedOk(app) && navigator.onLine === false) { opts.onOk(false); return; }
    check();
  }

  /** Managers: device list with approve, rename, apps and revoke. api(fn, args...) must add the login token. */
  function admin(box, api, toast) {
    box.innerHTML = '<p>Loading devices…</p>';
    function when(s) { if (!s) return ''; try { return new Date(s).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return s; } }
    function draw(L) {
      var pend = L.filter(function (d) { return d.status === 'pending' || d.wantApps; });
      box.innerHTML = '<h2 style="margin:0 0 4px">📱 Company devices</h2><p style="opacity:.8;margin:0 0 10px">Only approved company phones can open the KTV Staff app and the DR / Inventory app. Managers can use any device.</p>' +
        (pend.length ? '<p><b>' + pend.length + ' waiting for approval</b></p>' : '') +
        (L.length ? L.map(function (d) {
          var col = d.status === 'approved' ? '#2e9e5b' : d.status === 'pending' ? '#c98a00' : '#c0392b';
          return '<div class="card" style="border-left:6px solid ' + col + ';margin:10px 0;padding:12px" data-dev="' + esc(d.id) + '">' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><b style="font-size:18px;flex:1">' + esc(d.name) + '</b><span style="font-weight:700;color:' + col + '">' + esc(d.status) + '</span></div>' +
            '<div style="font-size:14px;opacity:.85">ID ' + esc(d.short) + ' · ' + esc(d.branch) + ' · Apps: ' + esc(d.apps === 'both' ? 'KTV + DR' : d.apps) + (d.wantApps ? ' · <b>asks for ' + esc(d.wantApps === 'both' ? 'KTV + DR' : d.wantApps) + '</b>' : '') + '</div>' +
            '<div style="font-size:13px;opacity:.75">Asked ' + esc(when(d.requestedAt)) + (d.approvedBy ? ' · Approved by ' + esc(d.approvedBy) + ' ' + esc(when(d.approvedAt)) : '') + (d.lastSeen ? ' · Last used ' + esc(when(d.lastSeen)) : '') + '</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">' +
            (d.status !== 'approved' || d.wantApps ? '<button class="btn g p" data-da="approve">✔ Approve</button>' : '') +
            '<button class="btn ghost" data-da="rename">✏️ Rename</button>' +
            '<label style="display:flex;gap:6px;align-items:center">Apps <select data-da="apps" aria-label="Apps for ' + esc(d.name) + '">' + ['KTV', 'DR', 'both'].map(function (a) { return '<option value="' + a + '"' + (d.apps === a ? ' selected' : '') + '>' + (a === 'both' ? 'KTV + DR' : a) + '</option>'; }).join('') + '</select></label>' +
            (d.status !== 'revoked' ? '<button class="btn red" data-da="revoke">Remove (lost / replaced)</button>' : '') +
            '</div></div>';
        }).join('') : '<p>No devices yet. When a phone asks for access, it shows here.</p>') + '<div id="cdAe" class="err" role="alert" hidden></div>';
    }
    function run(p) { p.then(function (L) { draw(L); }).catch(function (x) { var e = box.querySelector('#cdAe'); if (e) { e.textContent = x.message; e.hidden = false; } else box.innerHTML = '<div class="err">' + esc(x.message) + '</div>'; }); }
    box.onclick = function (ev) {
      var b = ev.target.closest('button[data-da]'); if (!b) return;
      var card = b.closest('[data-dev]'), id = card.dataset.dev, a = b.dataset.da, val = '';
      if (a === 'rename') { val = prompt('New name for this device:', card.querySelector('b').textContent); if (!val) return; }
      if (a === 'revoke' && !confirm('Remove this device? It will be blocked on its next login or sync.')) return;
      b.disabled = true;
      run(api('devDecide', id, a, val).then(function (L) { if (toast) toast(a === 'approve' ? 'Device approved' : a === 'revoke' ? 'Device removed' : 'Saved'); return L; }));
    };
    box.onchange = function (ev) {
      var s = ev.target.closest('select[data-da="apps"]'); if (!s) return;
      run(api('devDecide', s.closest('[data-dev]').dataset.dev, 'apps', s.value).then(function (L) { if (toast) toast('Saved'); return L; }));
    };
    run(api('devList'));
  }
  return { init: init, id: id, short: short, gate: gate, admin: admin, isBlocked: isBlocked, blockedText: blockedText, setOk: setOk };
})();
