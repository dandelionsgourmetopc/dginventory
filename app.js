/* Dandelions Inventory app. Talks to the Dandelions Time Clock Apps Script (same login). Works offline: actions wait in a queue on this phone and send when back online. */
(function () {
  'use strict';
  var API = 'https://script.google.com/macros/s/AKfycbymk5SVGx_7lthOnFsmhyfdXxzcSsZrX1Xc3vqf8aw-4Wx_P4ME5DC7ybSzCZs2YGko/exec';
  var VER = '1.9';
  var LS = { s: 'dginv_s', d: 'dginv_d', q: 'dginv_q', loc: 'dginv_loc', calc: 'dginv_calc', drs: 'dginv_drs', az: 'dginv_az' };
  var S = load(LS.s), D = load(LS.d), Q = load(LS.q) || [], DRS = load(LS.drs) || [], CALC = load(LS.calc) || {};
  var DEEP = '', root = document.getElementById('app'), SPL = (function () { var x = document.querySelector('#app .dgs'); return x ? x.outerHTML : ''; })(), view = 'home', flushing = false, draftDR = null, stockDraft = null, REQ = load('dginv_req') || { pending: [], recent: [] }, INB = load('dginv_inb') || { requests: [], follow: [], incidents: [], types: ['Spoilage', 'Wrong punch', 'Customer complaint', 'Staff fault'] }, askDraft = {}, incDraft = null;

  /* ---------- small helpers ---------- */
  function load(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function keep(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function n3(x) { return Math.round((+x || 0) * 1000) / 1000; }
  function fq(q, u) { q = n3(q); if (u === 'g' && Math.abs(q) >= 1000) return n3(q / 1000) + ' kg'; if (u === 'ml' && Math.abs(q) >= 1000) return n3(q / 1000) + ' L'; return q + ' ' + (u || ''); }
  function fdt(s) { if (!s) return ''; var d = new Date(String(s).length > 10 ? s + '+08:00' : s + 'T12:00:00+08:00'); return d.toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: String(s).length > 10 ? 'numeric' : undefined, minute: String(s).length > 10 ? '2-digit' : undefined }); }
  function cid() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function per(it) { var m = /1\s*(pack|pc|bote|bottle|lata|sachet|batch|order|stick|slice|x)[^=]*=\s*([\d.,]+)/i.exec(it && it.how || ''); return m ? +m[2].replace(/,/g, '') : 0; }
  function toast(m, cls) { var t = document.createElement('div'); t.className = cls || 'ok'; t.setAttribute('role', 'status'); t.style.cssText = 'position:fixed;left:12px;right:12px;bottom:118px;z-index:20'; t.textContent = m; document.body.appendChild(t); setTimeout(function () { t.remove(); }, 3500); }
  function busy(b, txt) { if (!b) return; b.disabled = true; b.dataset.t = b.innerHTML; b.innerHTML = '<span class="spin" aria-hidden="true"></span> ' + (txt || 'Saving…'); }
  function unbusy(b) { if (b && b.dataset.t) { b.disabled = false; b.innerHTML = b.dataset.t; } }
  function item(name) { name = String(name || '').toLowerCase(); return (D && D.items || []).filter(function (x) { return x.item.toLowerCase() === name; })[0]; }
  function stockOf(loc, name) { var k = loc + '|' + name; return D && D.stock && k in D.stock ? D.stock[k] : null; }
  function predict(loc, name) {
    var it = item(name); if (!it) return null;
    var s = stockOf(loc, it.item), p = it.par[loc] || {}, use = D.usage && D.usage[loc + '|' + it.item], cover = D.cover || 2;
    if (s === null) return null;
    var q;
    if (use) q = use * cover + (p.par || 0) - s;
    else if (p.full !== null && p.full !== undefined && p.par !== null && p.par !== undefined && s < p.par) q = p.full - s;
    else return null;
    q = Math.ceil(q * 100) / 100; if (it.uom === 'g' || it.uom === 'ml') q = Math.ceil(q / 10) * 10; else q = Math.ceil(q);
    return q > 0 ? q : null;
  }
  function lastOf(loc, name) { var k = loc + '|' + name; return D && D.lastCount && D.lastCount[k] || null; }
  function lastTxt(loc, it) { var c = lastOf(loc, it.item); return c ? 'last count ' + fq(c.qty, it.uom) + ' · ' + fdt(c.at) + (c.by ? ' · ' + c.by : '') : 'never counted'; }
  var BCOL = { 'Stock Room': '#f0b43c', LP: '#c1121f', Bacoor: '#2b9348', Dasma: '#6a2c91' };
  function bc(loc) { return ' b-' + String(loc || '').replace(/\s+/g, ''); }

  /* Name + signature sheet: every save asks who is doing it and for a drawn signature. Resolves {name, sig} or null. */
  function signSheet(o) {
    return new Promise(function (res) {
      var loc = o.loc || 'Stock Room', key = 'dginv_who_' + loc;
      var names = ((D.names && D.names[loc]) || []).slice(); if (S && S.name && names.indexOf(S.name) < 0) names.unshift(S.name);
      var last = load(key), prev = document.activeElement;
      var w = document.createElement('div'); w.className = 'sheet'; w.setAttribute('role', 'dialog'); w.setAttribute('aria-modal', 'true'); w.setAttribute('aria-labelledby', 'shT');
      w.innerHTML = '<div class="sheetIn"><h2 id="shT" style="margin-top:0">' + esc(o.title || 'Sign to save') + '</h2>' + (o.sub ? '<p class="mut">' + esc(o.sub) + '</p>' : '') +
        '<label for="shN">Your name</label><select id="shN"><option value="">Piliin ang pangalan…</option>' + names.map(function (n) { return '<option' + (n === last ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '<option value="__add">+ Add my name</option></select>' +
        '<div id="shA" hidden><label for="shAN">Your full name</label><input id="shAN" autocomplete="name" placeholder="e.g. Ana Reyes"><p class="mut">It will be added to the list for ' + esc(loc) + '.</p></div>' +
        '<label for="shC">Signature (pirma)</label><canvas class="sig" id="shC" aria-label="Signature pad: sign with your finger"></canvas><p><button class="btn sm" id="shX" type="button">Ulitin ang pirma</button></p>' +
        '<div id="shE" class="err" hidden role="alert"></div><div class="row"><button class="btn" id="shCancel" type="button">Cancel</button><button class="btn p" id="shOk" type="button">' + esc(o.ok || 'Sign & save') + '</button></div></div>';
      document.body.appendChild(w); document.body.style.overflow = 'hidden';
      var sel = $('#shN', w), add = $('#shA', w), c = $('#shC', w), x = c.getContext('2d'), drew = false, down = false;
      function size() { var r = c.getBoundingClientRect(); c.width = Math.round(r.width * 2); c.height = Math.round(r.height * 2); x.lineWidth = 5; x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#000'; drew = false; }
      size();
      function pt(e) { var r = c.getBoundingClientRect(); return [(e.clientX - r.left) * 2, (e.clientY - r.top) * 2]; }
      c.onpointerdown = function (e) { down = true; c.setPointerCapture(e.pointerId); var q = pt(e); x.beginPath(); x.moveTo(q[0], q[1]); };
      c.onpointermove = function (e) { if (!down) return; var q = pt(e); x.lineTo(q[0], q[1]); x.stroke(); drew = true; };
      c.onpointerup = c.onpointercancel = function () { down = false; };
      $('#shX', w).onclick = size;
      sel.onchange = function () { add.hidden = sel.value !== '__add'; if (!add.hidden) $('#shAN', w).focus(); };
      function close(v) { w.remove(); document.body.style.overflow = ''; if (prev && prev.focus) try { prev.focus(); } catch (e) {} res(v); }
      $('#shCancel', w).onclick = function () { close(null); };
      w.onkeydown = function (e) { if (e.key === 'Escape') close(null); };
      $('#shOk', w).onclick = function () {
        var er = $('#shE', w), name = sel.value === '__add' ? $('#shAN', w).value.trim().replace(/\s+/g, ' ') : sel.value; er.hidden = true;
        if (!name || name.length < 2) { er.textContent = 'Piliin o i-type ang pangalan mo.'; er.hidden = false; return; }
        if (!drew) { er.textContent = 'Pumirma muna bago i-save.'; er.hidden = false; return; }
        var o2 = document.createElement('canvas'); o2.width = 360; o2.height = Math.round(360 * c.height / c.width); var g = o2.getContext('2d'); g.drawImage(c, 0, 0, o2.width, o2.height);
        var sig = o2.toDataURL('image/png');
        if (sig.length > 45000) { g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#fff'; g.fillRect(0, 0, o2.width, o2.height); sig = o2.toDataURL('image/jpeg', 0.6); }
        if (sel.value === '__add') {
          D.names = D.names || {}; D.names[loc] = (D.names[loc] || []).concat([name]); keep(LS.d, D);
          try { enqueue('invAddName', [loc, name], 'Add name ' + name); } catch (e2) {}
        }
        keep(key, name); close({ name: name, sig: sig });
      };
      setTimeout(function () { sel.focus(); }, 30);
    });
  }
  function myLocs() { return D && D.me ? D.me.locs : []; }

  /* ---------- server ---------- */
  function call(fn, args) {
    var ctl = window.AbortController ? new AbortController() : null, t = setTimeout(function () { ctl && ctl.abort(); }, 60000);
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ fn: fn, args: args, pid: '', dev: window.CDEV ? CDEV.id() : '' }), signal: ctl ? ctl.signal : undefined })
      .then(function (r) { clearTimeout(t); return r.json(); }, function (e) { clearTimeout(t); var x = new Error(navigator.onLine ? 'No reply from the server. Check your internet.' : 'No internet.'); x.net = true; throw x; })
      .then(function (j) { if (j && j.ok) return j.r; var x = new Error((j && j.e) || 'Server error. Please try again.'); if (/session|log in again|logged out/i.test(x.message)) x.auth = true; throw x; });
  }
  function api(fn) { var a = Array.prototype.slice.call(arguments, 1); return call(fn, [S && S.token].concat(a)).catch(function (e) { if (CDEV.isBlocked(e)) { devBlocked(e); throw new Error(CDEV.blockedText(e)); } if (e.auth) { S = null; keep(LS.s, null); render(); } throw e; }); }

  /* ---------- offline queue ---------- */
  function enqueue(fn, args, label) { Q.push({ id: cid(), fn: fn, args: args, label: label, at: new Date().toISOString(), err: '' }); if (!keep(LS.q, Q)) { Q.pop(); throw new Error('Phone storage is full. Connect to the internet first.'); } netBar(); flush(); }
  function flush() {
    if (flushing || !S || !Q.length || !navigator.onLine) { netBar(); return Promise.resolve(); }
    flushing = true; netBar();
    var next = function () {
      var job = Q.filter(function (j) { return !j.err; })[0]; if (!job) return Promise.resolve();
      return call(job.fn, [S.token].concat(job.args)).then(function (r) {
        Q = Q.filter(function (j) { return j.id !== job.id; }); keep(LS.q, Q);
        if (job.fn === 'invStockIn' && r && r.message) { keep('dginv_lastmsg', r.message); }
        if ((job.fn === 'invStockIn' && r && r.pending) || /^inv(Req|Inc)Submit$|^invDrCreate$/.test(job.fn)) loadReqs().then(function () { if (view === 'stockin' || view === 'home') render(); });
        toast('Sent: ' + job.label); return next();
      }, function (e) {
        if (e.net) throw e;
        if (CDEV.isBlocked(e)) { devBlocked(e); throw e; }
        if (e.auth) { S = null; keep(LS.s, null); throw e; }
        job.err = e.message; keep(LS.q, Q); return next();
      });
    };
    return next().then(function () { return refresh(true); }).catch(function () {}).then(function () { flushing = false; netBar(); if (!S) render(); else if (view === 'home' || view === 'more') render(); });
  }
  function netBar() {
    var b = $('#net'); if (!b) return;
    var wait = Q.filter(function (j) { return !j.err; }).length, bad = Q.length - wait;
    if (!navigator.onLine) { b.className = 'net off'; b.textContent = 'Offline' + (wait ? ': ' + wait + ' waiting to send' : '. You can keep working; it will send later.') ; b.hidden = false; }
    else if (wait || bad) { b.className = 'net q'; b.innerHTML = flushing ? 'Sending ' + wait + '…' : (wait ? wait + ' waiting to send. ' : '') + (bad ? bad + ' not accepted, see More.' : ''); b.hidden = false; }
    else b.hidden = true;
  }
  window.addEventListener('online', function () { netBar(); flush(); });
  window.addEventListener('offline', netBar);

  function refresh(quiet) {
    if (!S) return Promise.resolve();
    return Promise.all([api('invData'), api('invDrList', 21)]).then(function (r) {
      D = r[0]; DRS = r[1]; keep(LS.d, D); keep(LS.drs, DRS);
      return loadReqs().then(function () { if (!quiet) render(); });
    }).catch(function (e) { if (!quiet) toast(e.message, 'err'); });
  }

  function loadReqs() { return api('invInbox').then(function (r) { INB = r; REQ = r.si; keep('dginv_inb', INB); keep('dginv_req', REQ); }, function () {}); }

  /* ---------- shell ---------- */
  function tabs() {
    var t = [['home', 'Home'], ['drs', 'DRs']];
    if (myLocs().indexOf('Stock Room') >= 0) t.push(['newdr', 'New DR']);
    if (myLocs().some(function (l) { return l !== 'Stock Room'; })) t.push(['ask', 'Request']);
    t.push(['count', 'Count'], ['stock', 'Stock']);
    t.push(['stockin', D && D.me && D.me.stockIn && REQ.pending.length ? 'Stock In (' + REQ.pending.length + ')' : 'Stock In']);
    var ip = D && D.me && D.me.mgr ? (INB.incidents || []).filter(function (r) { return r.status === 'Pending'; }).length : 0;
    t.push(['inc', ip ? 'Report IR (' + ip + ')' : 'Report IR']);
    t.push(['more', 'More']);
    return t;
  }
  function shell(body) {
    root.innerHTML = '<header class="top">' + (view !== 'home' ? '<button class="bkb" id="hbk" type="button" aria-label="Back">‹ Back</button>' : '') + '<img src="logo.png" alt="Dandelions Gourmet"><div class="t"><b>Inventory</b><span>' + esc(S ? S.name : '') + (D && D.at ? ' · data ' + esc(fdt(D.at)) : '') + '</span></div></header>' +
      '<div id="net" class="net" hidden role="status"></div><main class="wrap" id="main">' + body + '</main>' +
      '<nav class="tabs" aria-label="Main" style="--n:' + (function (n) { return n > 5 ? Math.ceil(n / 2) : n; })(tabs().length) + '">' + tabs().map(function (t) { return '<button data-v="' + t[0] + '"' + (t[0] === view ? ' aria-current="page"' : '') + '>' + t[1] + '</button>'; }).join('') + '</nav>';
    $$('nav.tabs button').forEach(function (b) { b.onclick = function () { go(b.dataset.v); }; });
    if ($('#hbk')) $('#hbk').onclick = function () { back(); };
    netBar();
  }
  /* ---------- navigation with Back ---------- */
  var HIST = [], curArg;
  function go(v, arg, noPush) {
    if (!noPush && (v !== view || arg !== curArg)) { if (!HIST.length) rootArm(); HIST.push({ v: view, a: curArg }); if (HIST.length > 30) HIST.shift(); try { history.pushState({ dg: HIST.length }, ''); } catch (e) {} }
    view = v; curArg = arg; render(arg); window.scrollTo(0, 0);
  }
  function back(fromBrowser) {
    if (view === 'newdr' && draftDR && draftDR.editNo) draftDR = null;
    if (HIST.length) { history.back(); return; }
    view = 'home'; curArg = undefined; render(); window.scrollTo(0, 0);
  }
  /* Dec 5, 2026 (Jomu): phone Back button never closes the app by surprise.
   * Back closes an open window first, then goes to the previous screen, then Home;
   * on Home it shows "Press Back again to close the app". A root entry sits under the screen history. */
  var ROOTARM = false;
  function rootArm() { if (ROOTARM) return; try { history.pushState({ dgRoot: 1 }, ''); ROOTARM = true; } catch (e) {} }
  window.addEventListener('popstate', function () {
    var sh = document.querySelector('.sheet');
    if (sh) { var x = sh.querySelector('#shCancel,#rvB,[data-close],.x'); if (x) x.click(); else { sh.remove(); document.body.style.overflow = ''; } try { history.pushState(HIST.length ? { dg: HIST.length } : { dgRoot: 1 }, ''); } catch (e) {} if (!HIST.length) ROOTARM = true; return; }
    if (S && HIST.length) { var p = HIST.pop(); if (view === 'newdr' && draftDR && draftDR.editNo) draftDR = null; view = p.v; curArg = p.a; render(p.a); window.scrollTo(0, 0); return; }
    ROOTARM = false;
    if (S && view !== 'home') { if (view === 'newdr' && draftDR && draftDR.editNo) draftDR = null; view = 'home'; curArg = undefined; render(); window.scrollTo(0, 0); rootArm(); return; }
    toast('Press Back again to close the app');
  });
  setTimeout(rootArm, 300);
  function render(arg) {
    if (!S) { if (DEVBLK) return; return vLogin(); }
    if (!D) { root.innerHTML = SPL ? SPL.replace(/(<span class="m">)[^<]*/, '$1Loading items…') : '<main class="wrap"><p><span class="spin"></span> Loading items…</p></main>'; refresh(); return; }
    ({ devices: vDevices, home: vHome, drs: vDrs, newdr: vNewDr, count: vCount, stock: vStock, calc: vCalc, stockin: vStockIn, more: vMore, dr: vDr, req: vReq, print: vPrint, stockpr: vStockPr, hist: vHist, prod: vProd, buy: vBuy, ask: vAsk, inc: vInc, incv: vIncV }[view] || vHome)(arg);
  }

  /* ---------- login ---------- */
  function vLogin(msg) {
    root.innerHTML = '<main class="wrap"><div class="hero"><img src="logo.png" alt="Dandelions Gourmet"><h1>Inventory</h1><p class="mut">Same Staff ID and PIN as the Time Clock</p></div>' +
      '<form class="card" id="lf"><label for="lid">Staff ID</label><input id="lid" autocomplete="username" autocapitalize="characters" placeholder="e.g. DG-012" required>' +
      '<label for="lpin">PIN</label><input id="lpin" type="password" inputmode="numeric" autocomplete="current-password" maxlength="4" required>' +
      '<div id="le" class="err" role="alert"' + (msg ? '' : ' hidden') + '>' + esc(msg || '') + '</div>' +
      '<button class="btn p full" style="margin-top:16px">Log in</button></form>' +
      (Q.length ? '<p class="warn">' + Q.length + ' saved action(s) are waiting on this phone. Log in to send them.</p>' : '') +
      '<p class="mut" style="text-align:center">Office staff cannot use this app.</p></main>';
    $('#lf').onsubmit = function (ev) {
      ev.preventDefault(); var e = $('#le'), b = ev.target.querySelector('button'); e.hidden = true;
      if (!navigator.onLine) { e.textContent = 'Logging in needs internet. Connect once, then the app works offline.'; e.hidden = false; return; }
      busy(b, 'Checking…');
      var id = $('#lid').value.trim().toUpperCase(); if (/^\d{1,4}$/.test(id)) id = 'DG-' + ('00' + id).slice(-3);
      call('login', [id, $('#lpin').value]).then(function (r) {
        if (r.must) throw new Error('Please change your PIN first in the Time Clock app, then come back.');
        S = { token: r.token, name: r.name }; keep(LS.s, S);
        return Promise.all([call('invData', [S.token]), call('invDrList', [S.token, 21])]);
      }).then(function (r) { D = r[0]; DRS = r[1]; keep(LS.d, D); keep(LS.drs, DRS); return loadReqs(); }).then(function () { view = 'home'; render(); flush(); })
        .catch(function (x) { if (CDEV.isBlocked(x)) { devBlocked(x); return; } S = null; keep(LS.s, null); e.textContent = x.message; e.hidden = false; unbusy(b); });
    };
  }

  /* ---------- home ---------- */
  function vHome() {
    var locs = myLocs(), pend = DRS.filter(function (d) { return d.status === 'Pending' && locs.indexOf(d.to) >= 0; }),
      mm = DRS.filter(function (d) { return d.status === 'Mismatch'; }), low = 0;
    locs.forEach(function (l) { D.items.forEach(function (it) { var s = stockOf(l, it.item), p = it.par[l] && it.par[l].par; if (s !== null && p !== null && s < p) low++; }); });
    var h = '<h1>Hi, ' + esc(S.name.split(' ')[0]) + '</h1><p class="mut">Your locations: ' + esc(locs.join(', ')) + '</p>' +
      '<div class="kpi"><div><b>' + pend.length + '</b>DR to receive</div><div><b>' + mm.length + '</b>Mismatch</div><div><b>' + low + '</b>Below par</div></div>';
    var sr = locs.indexOf('Stock Room') >= 0, todo = [];
    var incP = D.me.mgr ? (INB.incidents || []).filter(function (r) { return r.status === 'Pending'; }) : [];
    if (incP.length) todo.push('<button class="todo" data-go="inc"><b>' + incP.length + '</b> IR to approve <span>›</span></button>');
    if (D.me.stockIn && REQ.pending.length) todo.push('<button class="todo" data-go="stockin"><b>' + REQ.pending.length + '</b> Stock In to approve <span>›</span></button>');
    if (sr) { var rq = BR.map(function (b) { var n = openReqs(b).length; return n ? b + ' ' + n : ''; }).filter(String); if (rq.length) todo.push('<button class="todo" data-go="newdr"><b>' + rq.length + '</b> branch(es) requested items: ' + esc(rq.join(' · ')) + ' <span>›</span></button>'); }
    var fo = (INB.follow || []), fdr = []; fo.forEach(function (x) { if (fdr.indexOf(x.drNo) < 0) fdr.push(x.drNo); });
    if (fo.length && (sr || D.me.mgr)) todo.push('<div class="todo"><b>' + fo.length + '</b> item(s) still to follow: ' + fdr.map(function (n) { return '<button class="btn sm" data-dr="' + esc(n) + '">' + esc(n) + '</button>'; }).join(' ') + '</div>');
    if (todo.length) h += '<h2>To do</h2>' + todo.join('');
    if (D.me.stockIn && REQ.pending.length) h += '<h2>Stock In to approve</h2>' + reqItems(REQ.pending);
    if (pend.length) h += '<h2>To receive</h2>' + drItems(pend);
    if (mm.length) h += '<h2>Needs IR</h2>' + drItems(mm);
    h += '<div class="row" style="margin-top:16px">' + (locs.indexOf('Stock Room') >= 0 ? '<button class="btn p" data-go="newdr">New DR</button>' : '') + '<button class="btn" data-go="count">Daily count</button><button class="btn" data-go="stock">Stock</button></div>' +
      (sr ? '<div class="row" style="margin-top:10px"><button class="btn" data-go="prod">🍳 Production</button><button class="btn" data-go="buy">🛒 Buy list / PO</button></div>' : '');
    shell(h); bindDrItems(); bindReqItems(); $$('[data-go]').forEach(function (b) { b.onclick = function () { go(b.dataset.go); }; });
  }
  function reqItems(list) {
    if (!list.length) return '<p class="mut">None.</p>';
    return '<ul class="list">' + list.map(function (r) { return '<li><div class="n"><b>' + esc(r.id) + (r.supplier ? ' · ' + esc(r.supplier) : '') + '</b><small>' + esc(fdt(r.time)) + ' · ' + r.lines.length + ' item(s) · by ' + esc(r.by) + '</small></div><span class="pill st-' + esc(r.status === 'Approved' ? 'Complete' : r.status === 'Rejected' ? 'Mismatch' : 'Pending') + '">' + esc(r.status) + '</span><button class="btn sm" data-rq="' + esc(r.id) + '">Open</button></li>'; }).join('') + '</ul>';
  }
  function bindReqItems() { $$('[data-rq]').forEach(function (b) { b.onclick = function () { go('req', b.dataset.rq); }; }); }
  function findReq(id) { return REQ.pending.concat(REQ.recent).filter(function (r) { return r.id === id; })[0]; }

  /* one stock in request: approvers can change amounts, then approve or reject */
  function vReq(id) {
    var r = findReq(id); if (!r) return go('stockin');
    var can = D.me.stockIn && r.status === 'Pending', L = r.lines.map(function (l) { return { item: l.item, qty: l.qty, price: l.price, from: l.from }; });
    var h = '<h1>' + esc(r.id) + '</h1><p><span class="pill st-' + esc(r.status === 'Approved' ? 'Complete' : r.status === 'Rejected' ? 'Mismatch' : 'Pending') + '">' + esc(r.status) + '</span></p>' +
      '<p class="mut">Sent by <b style="color:#fff">' + esc(r.by) + '</b> · ' + esc(fdt(r.time)) + (r.supplier ? '<br>Supplier: ' + esc(r.supplier) : '') + (r.receiptNo ? ' · Receipt # ' + esc(r.receiptNo) : '') + (r.note ? '<br>Note: ' + esc(r.note) : '') +
      (r.decidedBy ? '<br>' + esc(r.status) + ' by ' + esc(r.decidedBy) + ' · ' + esc(fdt(r.decidedAt)) : '') + '</p>' +
      (r.photo ? '<p><a class="btn sm" href="' + esc(r.photo) + '" target="_blank" rel="noopener">Open receipt photo</a></p>' : '<p class="mut">No receipt photo.</p>') +
      '<div class="card"><h2 style="margin-top:0">Items</h2>' + L.map(function (l, i) { var it = item(l.item) || { uom: '' };
        return '<div class="ln" style="grid-template-columns:1fr 130px"><div><b>' + esc(l.item) + '</b><br><small class="mut">stock room now ' + esc(stockOf('Stock Room', l.item) === null ? '—' : fq(stockOf('Stock Room', l.item), it.uom)) + (l.price ? ' · ₱' + esc(l.price) + ' each' : '') + '</small></div>' +
          (can ? '<label class="sr" for="rq' + i + '">Quantity of ' + esc(l.item) + '</label><input id="rq' + i + '" type="number" inputmode="decimal" step="any" min="0" data-rqi="' + i + '" value="' + esc(l.qty) + '">' : '<b style="text-align:right">' + esc(fq(l.qty, it.uom)) + '</b>') + '</div>'; }).join('') + '</div>' +
      (can ? '<div id="re" class="err" hidden role="alert"></div><button class="btn p full" id="rok">Approve and stock in</button><button class="btn red full" id="rno" style="margin-top:10px">Reject</button><p class="mut">Needs internet. Approving adds the items to the Stock Room and the PO sheet.</p>' : '');
    shell(h);
    if (!can) return;
    $$('[data-rqi]').forEach(function (i) { i.oninput = function () { L[+i.dataset.rqi].qty = i.value; }; });
    function decide(ok) {
      var e = $('#re'); e.hidden = true;
      if (!navigator.onLine) { e.textContent = 'Approving needs internet.'; e.hidden = false; return; }
      var bad = L.filter(function (l) { return !(+l.qty > 0); })[0]; if (ok && bad) { e.textContent = 'Type the quantity for ' + bad.item + '.'; e.hidden = false; return; }
      var note = ''; if (!ok) { note = prompt('Why reject? (the employee will see this)') || ''; if (!note.trim()) return; }
      var b = ok ? $('#rok') : $('#rno');
      signSheet({ title: 'Sign to ' + (ok ? 'approve ' : 'reject ') + r.id, loc: 'Stock Room', ok: ok ? 'Sign & approve' : 'Sign & reject' }).then(function (sg) { if (!sg) return; busy(b, ok ? 'Approving…' : 'Rejecting…');
      api('invStockInDecide', r.id, ok, { sign: sg, lines: ok ? L.map(function (l) { return { item: l.item, qty: +l.qty, price: +l.price || 0, from: l.from || '' }; }) : [], note: note }).then(function (x) {
        if (x.message) keep('dginv_lastmsg', x.message);
        toast(ok ? 'Approved. Stock added.' : 'Request rejected.'); refresh(true).then(function () { go('stockin'); });
      }, function (x) { unbusy(b); e.textContent = x.message; e.hidden = false; }); });
    }
    $('#rok').onclick = function () { decide(true); }; $('#rno').onclick = function () { decide(false); };
  }

  function drItems(list) {
    if (!list.length) return '<p class="mut">None.</p>';
    return '<ul class="list">' + list.map(function (d) { return '<li class="brl' + bc(d.to) + '"><div class="n"><b>' + esc(d.drNo) + ' · ' + esc(d.from) + ' → <span class="brt' + bc(d.to) + '">' + esc(d.to) + '</span></b><small>' + esc(fdt(d.createdAt)) + ' · ' + d.lines.length + ' item(s) · by ' + esc(d.createdBy) + '</small></div><span class="pill st-' + esc(d.status) + '">' + esc(d.status) + '</span><button class="btn sm" data-dr="' + esc(d.drNo) + '">Open</button></li>'; }).join('') + '</ul>';
  }
  function bindDrItems() { $$('[data-dr]').forEach(function (b) { b.onclick = function () { go('dr', b.dataset.dr); }; }); }

  /* ---------- DR list + detail ---------- */
  function vDrs() {
    shell('<div class="row"><h1 style="flex:3">DRs</h1><button class="btn sm" id="rf">Refresh</button></div>' + drItems(DRS));
    bindDrItems(); $('#rf').onclick = function () { var b = this; busy(b, 'Loading…'); refresh().then(function () { unbusy(b); }); };
  }
  function vDr(no) {
    no = no || DEEP; DEEP = ''; if (!no) return go('home');
    var d = DRS.filter(function (x) { return x.drNo === no; })[0];
    if (!d) { shell('<p>Loading ' + esc(no) + '…</p>'); api('invDrGet', no).then(function (x) { DRS.unshift(x); keep(LS.drs, DRS); vDr(no); }, function (e) { shell('<div class="err">' + esc(e.message) + '</div>'); }); return; }
    var sending = /^\(sending\)/.test(d.drNo), canRecv = d.status === 'Pending' && !sending && (myLocs().indexOf(d.to) >= 0), tol = D.tol === undefined ? 20 : D.tol;
    var h = '<h1>' + esc(d.drNo) + '</h1><p><span class="pill st-' + esc(d.status) + '">' + esc(d.status) + '</span> ' + esc(d.from) + ' → <b class="brt' + bc(d.to) + '">' + esc(d.to) + '</b></p>' +
      (sending ? '' : '<p><button class="btn sm" id="prt" type="button">🖨 Print / PDF</button></p>') +
      '<p class="mut">Made ' + esc(fdt(d.createdAt)) + ' by ' + esc(d.createdBy) + (d.receivedBy ? ' · received by ' + esc(d.receivedBy) + ' ' + esc(fdt(d.receivedAt)) : '') + (d.irBy ? ' · IR by ' + esc(d.irBy) : '') + (d.notedBy ? ' · noted by ' + esc(d.notedBy) : '') + '</p>' + (d.note ? '<p>Note: ' + esc(d.note) + '</p>' : '');
    if (canRecv) {
      h += '<div class="card"><h2 style="margin-top:0">Receive</h2><p>Count each item that arrived and type the amount. Type 0 if it did not arrive.</p><p class="mut">Weighed items (g / ml) within ' + tol + ' g/ml of what was sent count as sent. Items in pcs must match exactly.</p>' +
        d.lines.map(function (l, i) { return '<div class="cnt"><label for="rv' + i + '" style="margin:0">' + esc(l.item) + '<br><small class="mut">sent ' + esc(fq(l.sent, l.uom)) + '</small></label><input id="rv' + i + '" type="number" inputmode="decimal" step="any" min="0" data-item="' + esc(l.item) + '" aria-label="Received ' + esc(l.item) + ' in ' + esc(l.uom) + '"></div>'; }).join('') +
        '<div id="re" class="err" hidden role="alert"></div><button class="btn p full" id="rcv" style="margin-top:14px">Save what arrived</button></div>';
    } else {
      h += '<ul class="list">' + d.lines.map(function (l) { return '<li><div class="n"><b>' + esc(l.item) + '</b><small>sent ' + esc(fq(l.sent, l.uom)) + (l.received !== null ? ' · received ' + esc(fq(l.received, l.uom)) : '') + (l.weighed !== null && l.weighed !== undefined ? ' (weighed ' + esc(fq(l.weighed, l.uom)) + ', within ' + tol + ')' : '') + (l.reason ? ' · ' + esc(l.reason) + ': ' + esc(l.explain) : '') + '</small></div>' + (l.diff ? '<span class="q low">' + (l.diff > 0 ? '+' : '') + esc(n3(l.diff)) + '</span>' : (l.received !== null ? '<span class="q good">✓</span>' : '')) + '</li>'; }).join('') + '</ul>';
    }
    if (d.status === 'Mismatch') h = h.replace('<ul class="list">', irForm(d) + '<h2>Items</h2><ul class="list">');
    var fol = d.follow || [], folP = fol.filter(function (x) { return x.status === 'Pending'; });
    if (fol.length) h += '<div class="card"><h2 style="margin-top:0">To follow' + (folP.length ? ' (' + folP.length + ')' : '') + '</h2><p class="mut">Not enough in the stock room when this DR was sent.</p><ul class="list">' + fol.map(function (x) {
      return '<li><div class="n"><b>' + esc(x.item) + '</b><small>' + esc(fq(x.qty, x.uom)) + (x.partDr ? ' · sent in ' + esc(x.partDr) : '') + (x.note ? ' · ' + esc(x.note) : '') + '</small></div><span class="pill st-' + (x.status === 'Pending' ? 'Pending' : x.status === 'Sent' ? 'Complete' : 'Cancelled') + '">' + esc(x.status === 'Pending' ? 'To follow' : x.status) + '</span>' +
        (D.me.mgr && x.status === 'Pending' && x.id ? '<button class="btn sm red" data-fc="' + esc(x.id) + '">Close</button>' : '') + '</li>'; }).join('') + '</ul>' +
      (folP.length && !sending && myLocs().indexOf('Stock Room') >= 0 ? '<button class="btn p full" id="sfu">Send follow-up (part 2)</button>' : '') + '</div>';
    var mgrAct = D.me.mgr && d.status === 'Pending' && !sending;
    var canNote = D.me.mgr && !sending && !d.notedBy && d.status !== 'Cancelled' && d.status !== 'Pending';
    if (canNote) h += '<div class="card"><h2 style="margin-top:0">Manager</h2><button class="btn p" id="nt1">Note &amp; sign this DR</button><p class="mut">Fills “Noted by (manager)” on the printout. Needs internet.</p></div>';
    if (mgrAct) h += '<div class="card"><h2 style="margin-top:0">Manager</h2><div class="row"><button class="btn" id="ed">Edit / add / remove items</button><button class="btn red" id="cx">Cancel DR</button></div><p class="mut">Only while the branch has not received it. Needs internet.</p></div>';
    shell(h);
    if ($('#prt')) $('#prt').onclick = function () { go('print', d.drNo); };
    if ($('#sfu')) $('#sfu').onclick = function () { go('newdr', { parent: d.drNo, to: d.to, note: 'Follow-up of ' + d.drNo, lines: folP.map(function (x) { var st = stockOf('Stock Room', x.item); return { item: x.item, qty: st === null ? x.qty : Math.max(0, Math.min(x.qty, n3(st))) || x.qty }; }) }); };
    $$('[data-fc]').forEach(function (bt) { bt.onclick = function () {
      if (!navigator.onLine) { toast('Needs internet.', 'warn'); return; }
      var why = prompt('Close this follow-up? Reason (required):', ''); if (!why || !why.trim()) return;
      signSheet({ title: 'Sign to close the follow-up', loc: 'Stock Room' }).then(function (sg) { if (!sg) return; busy(bt, '…');
        api('invFollowClose', bt.dataset.fc, why, sg).then(function () { toast('Follow-up closed.'); refresh(true).then(function () { vDr(d.drNo); }); }, function (x) { unbusy(bt); toast(x.message, 'err'); }); });
    }; });
    if (canNote) $('#nt1').onclick = function () {
      var b = this; if (!navigator.onLine) { toast('Needs internet.', 'warn'); return; }
      signSheet({ title: 'Sign as manager (noted by)', sub: d.drNo, loc: d.to }).then(function (sg) { if (!sg) return; busy(b, 'Saving…');
        api('invDrNote', d.drNo, sg).then(function (x) { DRS = DRS.map(function (y) { return y.drNo === x.drNo ? x : y; }); keep(LS.drs, DRS); toast('Noted and signed.'); vDr(d.drNo); }, function (x) { unbusy(b); toast(x.message, 'err'); }); });
    };
    if (mgrAct) {
      $('#ed').onclick = function () { draftDR = { editNo: d.drNo, to: d.to, note: '', lines: d.lines.map(function (l) { return { item: l.item, qty: l.sent }; }) }; go('newdr', draftDR); };
      $('#cx').onclick = function () {
        var why = prompt('Cancel ' + d.drNo + '? The items go back to the stock room count.\nReason (optional):', ''); if (why === null) return;
        var b = this;
        signSheet({ title: 'Sign to cancel ' + d.drNo, loc: 'Stock Room', ok: 'Sign & cancel DR' }).then(function (sg) { if (!sg) return; busy(b, 'Cancelling…');
          api('invDrCancel', d.drNo, why, sg).then(function (x) { DRS = DRS.map(function (y) { return y.drNo === x.drNo ? x : y; }); keep(LS.drs, DRS); toast(d.drNo + ' cancelled.'); refresh(true); vDr(d.drNo); }, function (x) { unbusy(b); toast(x.message, 'err'); }); });
      };
    }
    if (canRecv) $('#rcv').onclick = function () {
      var recv = {}, bad = '';
      $$('[data-item]').forEach(function (i) { if (i.value === '' || +i.value < 0) bad = bad || i.dataset.item; recv[i.dataset.item] = +i.value; });
      if (bad) { $('#re').textContent = 'Type what arrived for ' + bad + ' (0 if none).'; $('#re').hidden = false; return; }
      signSheet({ title: 'Sign to confirm what arrived', sub: d.drNo + ' · received & checked by', loc: d.to }).then(function (sg) {
        if (!sg) return;
        d.lines.forEach(function (l) {
          var q = recv[l.item], df = n3(q - l.sent); l.weighed = null;
          if (df !== 0 && (l.uom === 'g' || l.uom === 'ml') && Math.abs(df) <= tol) { l.weighed = q; q = l.sent; df = 0; }
          l.received = q; l.diff = df;
        });
        var mm = d.lines.some(function (l) { return l.diff !== 0; });
        d.status = mm ? 'Mismatch' : 'Complete'; d.receivedBy = sg.name; d.receivedAt = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 19); keep(LS.drs, DRS);
        enqueue('invDrReceive', [d.drNo, recv, sg], 'Receive ' + d.drNo);
        toast(mm ? 'Saved. Hindi tugma ang ilang item: punan ang IR ngayon.' : 'Saved. Everything matches.', mm ? 'warn' : 'ok'); vDr(no);
        if (mm) setTimeout(function () { var c = $('#irc'); if (c) { c.scrollIntoView({ block: 'start' }); var f = $('[data-ir]'); f && f.focus(); } }, 80);
      });
    };
    if (d.status === 'Mismatch') bindIr(d);
  }
  function irForm(d) {
    var ls = d.lines.filter(function (l) { return l.diff; });
    return '<div class="card irc" id="irc"><h2 style="margin-top:0">Incident Report (IR) · kailangan</h2><p>Hindi tugma ang natanggap sa DR. Pumili ng dahilan at ipaliwanag ang bawat item.</p>' + ls.map(function (l, i) {
      return '<div style="border-top:1px solid #333;padding-top:8px"><h3>' + esc(l.item) + ' <span class="low">(' + (l.diff > 0 ? '+' : '') + esc(fq(l.diff, l.uom)) + ')</span></h3>' +
        '<label for="ir' + i + '">Dahilan</label><select id="ir' + i + '" data-ir="' + esc(l.item) + '"><option value="">Pumili…</option>' + D.reasons.map(function (r) { return '<option>' + esc(r) + '</option>'; }).join('') + '</select>' +
        '<label for="ix' + i + '">Ipaliwanag (kailangan)</label><textarea id="ix' + i + '" data-ix="' + esc(l.item) + '" placeholder="Hal.: 2kg ng repolyo, nalanta sa biyahe, itinapon."></textarea></div>';
    }).join('') + '<div id="ie" class="err" hidden role="alert"></div><button class="btn p full" id="irs">Pumirma at i-submit ang IR</button></div>';
  }
  function bindIr(d) {
    $('#irs').onclick = function () {
      var items = {}, err = '';
      $$('[data-ir]').forEach(function (s) { var it = s.dataset.ir, ex = $('[data-ix="' + CSS.escape(it) + '"]').value.trim(); if (!s.value) err = err || 'Pumili ng dahilan para sa ' + it + '.'; else if (!ex) err = err || 'Kailangang punan ang paliwanag bago i-submit (' + it + ').'; items[it] = { reason: s.value, explain: ex }; });
      if (err) { $('#ie').textContent = err; $('#ie').hidden = false; return; }
      signSheet({ title: 'Pirma para sa IR', sub: d.drNo, loc: d.to, ok: 'Pumirma at i-submit' }).then(function (sg) {
        if (!sg) return;
        d.status = 'Explained'; d.irBy = sg.name; d.lines.forEach(function (l) { if (items[l.item]) { l.reason = items[l.item].reason; l.explain = items[l.item].explain; } }); keep(LS.drs, DRS);
        enqueue('invIrSubmit', [d.drNo, items, sg.sig, { name: sg.name }], 'IR ' + d.drNo); toast('IR saved.'); vDr(d.drNo);
      });
    };
  }

  /* ---------- printable A4 DR (Print / Save as PDF) ---------- */
  var ST_TXT = { Pending: 'PENDING · NOT YET RECEIVED', Complete: 'COMPLETE', Mismatch: 'MISMATCH · IR NEEDED', Explained: 'MISMATCH · IR EXPLAINED', Cancelled: 'CANCELLED' };
  function vPrint(no) {
    var local = DRS.filter(function (x) { return x.drNo === no; })[0];
    root.innerHTML = '<main class="wrap"><p><span class="spin"></span> Preparing ' + esc(no) + '…</p></main>';
    var show = function (d, online) { root.innerHTML = prHtml(d, online); $('#pbk').onclick = function () { back(); }; $('#pp').onclick = $('#pd').onclick = function () { window.print(); }; window.scrollTo(0, 0); };
    if (!navigator.onLine) { if (local) show(local, false); else root.innerHTML = '<main class="wrap"><div class="err">Needs internet.</div></main>'; return; }
    api('invDrPrint', no).then(function (d) { show(d, true); }, function (e) { if (local) show(local, false); else root.innerHTML = '<main class="wrap"><div class="err">' + esc(e.message) + '</div></main>'; });
  }
  function prHtml(d, online) {
    var signs = d.signs || [], lastSig = function (k) { return signs.filter(function (x) { return x.kind === k; }).slice(-1)[0]; };
    var fnum = function (x) { return Number(n3(x)).toLocaleString('en-PH', { maximumFractionDigits: 3 }); };
    // Menu orders are saved in the note ("... · Menu: amakara thin broth ×10, katsudon ×4"): work out the core part of each item.
    var note = String(d.note || ''), mm = /(?:^|\s·\s)Menu:\s*(.+)$/.exec(note), core = {}, menuTxt = '';
    if (mm) { menuTxt = mm[1]; note = note.slice(0, mm.index).trim();
      mm[1].split(/,\s*/).forEach(function (p) { var m = /^(.*)\s×(\d+)$/.exec(p.trim()), r = m && recipe(m[1]); if (r) menuLines(r, +m[2]).forEach(function (x) { if (x.ok) core[x.item] = n3((core[x.item] || 0) + x.qty); }); }); }
    var fol = {}; (d.follow || []).forEach(function (f) { fol[f.item] = f; });
    var cats = {}; d.lines.forEach(function (l) { var c = (item(l.item) || {}).cat || 'Other'; (cats[c] = cats[c] || []).push(l); });
    var order = catOrder().filter(function (c) { return cats[c]; }); Object.keys(cats).forEach(function (c) { if (order.indexOf(c) < 0) order.push(c); });
    var n = 0, short = d.lines.filter(function (l) { return l.diff; }).length, tol = D.tol === undefined ? 20 : D.tol, recd = !!d.receivedAt;
    var rows = order.map(function (c) {
      return '<tr class="cat"><td colspan="8">' + esc(c) + ' · ' + cats[c].length + '</td></tr>' + cats[c].map(function (l) {
        n++; var rec = l.received !== null && l.received !== undefined, f = fol[l.item];
        var rm = (l.reason ? esc(l.reason) : '') + (l.weighed !== null && l.weighed !== undefined ? (l.reason ? '; ' : '') + 'weighed ' + esc(fq(l.weighed, l.uom)) + ' (within ' + tol + ')' : '');
        return '<tr><td>' + n + '</td><td>' + esc(l.item) + '</td><td>' + esc(l.uom || '') + '</td><td class="n cr">' + (core[l.item] ? esc(fnum(core[l.item])) : '—') + '</td><td class="n"><b>' + esc(fnum(l.sent)) + '</b></td>' +
          '<td class="n">' + (rec ? esc(fnum(l.received)) : recd ? '' : '<span class="wb"></span>') + '</td><td class="n ' + (!rec ? '' : l.diff ? 'short' : 'ok') + '">' + (!rec ? '' : l.diff ? (l.diff > 0 ? '+' : '−') + esc(fnum(Math.abs(l.diff))) : '0') + '</td><td>' + rm + '</td></tr>' +
          (f ? '<tr class="fol"><td></td><td colspan="7">↳ ' + esc(fq(f.qty, f.uom || l.uom)) + ' to follow' + (f.status && f.status !== 'Pending' ? ' · ' + esc(f.status) + (f.partDr ? ' (' + esc(f.partDr) + ')' : '') : ' (stock room short)') + '</td></tr>' : '');
      }).join('');
    }).join('');
    // Items that were fully short (nothing sent) only exist as follow-ups.
    var onlyFol = (d.follow || []).filter(function (f) { return !d.lines.some(function (l) { return l.item === f.item; }); });
    if (onlyFol.length) rows += '<tr class="cat"><td colspan="8">To follow (none sent yet) · ' + onlyFol.length + '</td></tr>' + onlyFol.map(function (f) { return '<tr class="fol"><td></td><td colspan="7">' + esc(f.item) + ' · ' + esc(fq(f.qty, f.uom)) + ' to follow</td></tr>'; }).join('');
    function sigBox(label, s, name, when, blank) {
      return '<div class="sig"><small>' + label + '</small><div class="ln">' + (s && s.sig ? '<img src="' + esc(s.sig) + '" alt="Signature of ' + esc(s.name) + '">' : '') + '</div><b>' + esc(name || '') + '</b><span>' + (when ? esc(fdt(when)) : blank ? 'Name · time: ______________' : '') + '</span></div>';
    }
    var sSent = lastSig('DR_SENT'), sRecv = lastSig('DR_RECV'), sNote = lastSig('DR_NOTED'), sIr = lastSig('IR');
    var ir = d.lines.filter(function (l) { return l.diff && l.reason; });
    var now = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 19);
    return '<div class="prbar" role="toolbar" aria-label="DR actions"><button type="button" id="pbk">‹ Back</button><button type="button" id="pp">🖨 Print</button><button type="button" id="pd" class="o">⬇ Download PDF</button><span>PDF: pick “Save as PDF” in the print window · A4</span></div>' +
      (online ? '' : '<p class="prwarn">Offline copy: signatures show after you connect.</p>') +
      '<article class="prt" aria-label="Delivery receipt ' + esc(d.drNo) + '"><header><img src="logo.png" alt="Dandelions Gourmet logo"><div class="co"><b>Dandelions Gourmet</b><span>RYW Ramen · Stock Room (Dasma)</span></div>' +
      '<div class="doc"><h1>DELIVERY RECEIPT</h1><div class="no">' + esc(d.drNo) + '</div><div class="st st-' + esc(d.status) + '">' + esc(ST_TXT[d.status] || d.status) + '</div></div></header>' +
      '<section class="meta"><div><small>Route</small><b class="route">Stock Room → <span style="color:' + (BCOL[d.to] || '#111') + '">' + esc(d.to) + '</span></b></div><div><small>DR date</small><b>' + esc(fdt(d.date || d.createdAt)) + '</b><br><span>Sent ' + esc(fdt(d.createdAt)) + '</span></div>' +
      '<div><small>Received</small><b>' + esc(d.receivedAt ? fdt(d.receivedAt) : '—') + '</b></div><div><small>Note</small><span>' + esc(note || '—') + '</span></div></section>' +
      (menuTxt ? '<p class="menu"><small>Core items (menu orders)</small> ' + esc(menuTxt) + '</p>' : '') +
      '<table><colgroup><col style="width:7mm"><col><col style="width:12mm"><col style="width:17mm"><col style="width:19mm"><col style="width:21mm"><col style="width:16mm"><col style="width:30mm"></colgroup>' +
      '<thead><tr><th>#</th><th>Item</th><th>Unit</th><th class="n">Core</th><th class="n">Sent</th><th class="n">Received</th><th class="n">Diff</th><th>Remarks</th></tr></thead><tbody>' + rows + '</tbody>' +
      '<tfoot><tr><td></td><td colspan="7">' + d.lines.length + ' item' + (d.lines.length === 1 ? '' : 's') + ' sent' + ((d.follow || []).length ? ' · ' + d.follow.length + ' to follow' : '') + (recd ? ' · ' + short + ' not matching' : '') + '</td></tr></tfoot></table>' +
      (ir.length ? '<section class="ir"><h2>INCIDENT REPORT (IR)</h2>' + ir.map(function (l) { return '<p><b>' + esc(l.item) + ' ' + (l.diff > 0 ? '+' : '−') + esc(fq(Math.abs(l.diff), l.uom)) + ' · ' + esc(l.reason) + '.</b> <em>Ipaliwanag:</em> ' + esc(l.explain) + '</p>'; }).join('') +
        '<div class="irs">' + (sIr && sIr.sig ? '<img src="' + esc(sIr.sig) + '" alt="IR signature">' : '') + '<span>Filed by ' + esc(d.irBy || (sIr && sIr.name) || '') + (d.irAt ? ' · ' + esc(fdt(d.irAt)) : '') + '</span></div></section>' : '') +
      '<section class="sigs">' + sigBox('Prepared &amp; released by (stock room)', sSent, d.createdBy, d.createdAt) + sigBox('Delivered by (rider / driver)', null, '', '', true) +
        sigBox('Received &amp; checked by (' + esc(d.to) + ')', sRecv, d.receivedBy, d.receivedAt, !d.receivedAt) + sigBox('Noted by (manager)', sNote, d.notedBy, d.notedAt, !d.notedAt) + '</section>' +
      '<footer><span>Dandelions Inventory app · printed ' + esc(fdt(now)) + ' by ' + esc(S.name) + '</span><span>' + esc(d.drNo) + '</span></footer></article>';
  }

  /* ---------- item picker ---------- */
  function picker(input, onPick) {
    var box = document.createElement('div'); box.className = 'picks'; box.hidden = true; box.setAttribute('role', 'listbox'); input.parentNode.appendChild(box);
    input.setAttribute('autocomplete', 'off'); input.setAttribute('role', 'combobox'); input.setAttribute('aria-expanded', 'false');
    function show() {
      var q = input.value.trim().toLowerCase(), words = q.split(/\s+/).filter(Boolean);
      var hits = D.items.filter(function (it) { var n = (it.item + ' ' + it.cat).toLowerCase(); return words.every(function (w) { return n.indexOf(w) >= 0; }); }).slice(0, 12);
      box.innerHTML = hits.length ? hits.map(function (it) { return '<button type="button" role="option" data-p="' + esc(it.item) + '">' + esc(it.item) + ' <small>· ' + esc(it.cat) + ' · ' + esc(it.uom) + '</small></button>'; }).join('') : '<p class="mut" style="padding:10px">No item found.</p>';
      box.hidden = !q; input.setAttribute('aria-expanded', String(!box.hidden));
      $$('button', box).forEach(function (b) { b.onmousedown = function (e) { e.preventDefault(); }; b.onclick = function () { input.value = b.dataset.p; box.hidden = true; onPick(item(b.dataset.p)); }; });
    }
    input.oninput = show; input.onfocus = show; input.onblur = function () { setTimeout(function () { box.hidden = true; }, 150); };
    input.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); var f = $('button', box); if (f) f.click(); } };
  }

  /* ---------- new DR ---------- */
  /* ---------- core items (menu) and their ingredients ---------- */
  function ingName(n) { return String(n || '').replace(/\?+$/, '').trim(); }
  function menusFor(b) { return (D.recipes || []).filter(function (r) { return r.lines.length && (!/^ktv/i.test(r.cat) || b === 'Dasma'); }); }
  function recipe(name) { return (D.recipes || []).filter(function (r) { return r.menu === name; })[0]; }
  function menuLines(r, n) {
    return r.lines.filter(function (l) { return l.qty > 0; }).map(function (l) { var it = item(ingName(l.item)); return { item: it ? it.item : ingName(l.item), ok: !!it, uom: it ? it.uom : l.uom, qty: n3(n * l.qty), per: l.qty }; });
  }
  function ingText(r) { return r.lines.filter(function (l) { return l.qty > 0; }).map(function (l) { return ingName(l.item) + ' ' + l.qty + (l.uom === 'g' || l.uom === 'ml' ? l.uom : ' ' + l.uom); }).join(' · '); }
  function ingHtml(r, n) {
    return menuLines(r, n > 0 ? n : 1).map(function (x) {
      return '<li><span>' + esc(x.item) + ' <small>' + esc(fq(x.per, x.uom)) + ' / order</small></span>' + (n > 0 ? '<b>' + esc(fq(x.qty, x.uom)) + '</b>' : '<b class="mut">—</b>') + (x.ok ? '' : '<em class="warn">not in the item list: not sent</em>') + '</li>';
    }).join('');
  }

  /* ---------- new DR: one branch at a time, the list is already filled ---------- */
  var BR = ['LP', 'Bacoor', 'Dasma'];
  function openReqs(b) { return (INB.requests || []).filter(function (r) { return r.location === b && r.status === 'Requested'; }); }
  function sortLines(L) { L.sort(function (a, c) { var x = item(a.item) || {}, y = item(c.item) || {}; return String(x.cat || '').localeCompare(String(y.cat || '')) || a.item.localeCompare(c.item); }); }
  /* ---------- new DR: Excel-style sheet per branch (Jomu, Dec 5, 2026) ----------
     One row per item, grouped by category. Send = replenish + core (from menu orders); typing a Send sets the replenish part.
     Packs: items with "1 pack = N" in How to count can be typed in packs. Draft auto-saves on this phone. */
  var SUPPLY = { Packaging: 1, Cleaning: 1, Office: 1 };
  var NDKEY = 'dginv_ndraft';
  function fillBranch(b) {
    var br = { rep: {}, src: {}, by: {}, menus: {}, reqIds: [], unit: {}, closed: {} };
    D.items.forEach(function (it) { var q = predict(b, it.item); if (q) { br.rep[it.item] = q; br.src[it.item] = 'suggested'; } });
    openReqs(b).forEach(function (r) { br.rep[r.item] = Math.max(+br.rep[r.item] || 0, +r.request || 0); br.src[r.item] = 'requested'; br.by[r.item] = r.by; br.reqIds.push(r.id); });
    return br;
  }
  function brFix(br) { // drafts saved by the old form
    if (br && !br.rep) { var o = { rep: {}, src: {}, by: {}, menus: br.menus || {}, reqIds: br.reqIds || [], unit: {}, closed: {} }; (br.lines || []).forEach(function (l) { o.rep[l.item] = +l.qty || 0; o.src[l.item] = l.src || 'added'; if (l.by) o.by[l.item] = l.by; }); return o; }
    br.unit = br.unit || {}; br.closed = br.closed || {}; br.by = br.by || {}; return br;
  }
  function menuTotals(br) {
    var m = {};
    Object.keys(br.menus).forEach(function (k) { var r = recipe(k), n = +br.menus[k]; if (r && n > 0) menuLines(r, n).forEach(function (x) { if (x.ok) m[x.item] = n3((m[x.item] || 0) + x.qty); }); });
    return m;
  }
  function allLines(br) {
    var mt = menuTotals(br), out = [];
    D.items.forEach(function (it) { var q = n3((+br.rep[it.item] || 0) + (mt[it.item] || 0)); if (q > 0) out.push({ item: it.item, qty: q }); });
    return out;
  }
  function catOrder() { var c = []; D.items.forEach(function (it) { if (c.indexOf(it.cat) < 0) c.push(it.cat); }); return c.filter(function (x) { return !SUPPLY[x]; }).concat(c.filter(function (x) { return SUPPLY[x]; })); }
  function saveDraft() { if (draftDR && draftDR.br) keep(NDKEY, draftDR); }
  function undoToast(msg, fn) {
    var t = document.createElement('div'); t.className = 'warn'; t.setAttribute('role', 'status'); t.style.cssText = 'position:fixed;left:12px;right:12px;bottom:118px;z-index:20;display:flex;align-items:center;gap:10px';
    t.innerHTML = '<span style="flex:1">' + esc(msg) + '</span>'; var b = document.createElement('button'); b.className = 'btn sm'; b.type = 'button'; b.textContent = 'Undo'; t.appendChild(b); document.body.appendChild(t);
    var tm = setTimeout(function () { t.remove(); }, 5000); b.onclick = function () { clearTimeout(tm); t.remove(); fn(); };
  }
  function vNewAll(pre) {
    if (pre || !draftDR || !draftDR.br || !draftDR.cur) {
      var saved = !pre ? load(NDKEY) : null;
      draftDR = saved && saved.br && saved.cur ? saved : { br: {}, note: '', cur: (pre && pre.to) || load('dginv_nbr') || 'LP', filter: 'send' };
    }
    var dr = draftDR, b = dr.cur; if (BR.indexOf(b) < 0) b = dr.cur = 'LP';
    dr.filter = dr.filter || 'send'; dr.q = dr.q || '';
    if (!dr.br[b]) dr.br[b] = fillBranch(b); else dr.br[b] = brFix(dr.br[b]);
    var br = dr.br[b];
    if (pre && pre.only) { br.rep = {}; br.src = {}; br.by = {}; br.reqIds = []; } // from the stock split: only the split amounts, no predictions
    if (pre && pre.lines) { pre.lines.forEach(function (l) { br.rep[l.item] = +l.qty || 0; br.src[l.item] = br.src[l.item] || (pre.only ? 'split' : 'calculator'); }); if (pre.note) dr.note = pre.note; }
    saveDraft();
    var mt = menuTotals(br), sug = {}; D.items.forEach(function (it) { var q = predict(b, it.item); if (q) sug[it.item] = q; });
    var menus = menusFor(b), nReq = br.reqIds.length;
    function mult(it) { return br.unit[it.item] === 'pack' && per(it) ? per(it) : 1; }
    function rowState(it) {
      var core = mt[it.item] || 0, tot = n3((+br.rep[it.item] || 0) + core), sr = stockOf('Stock Room', it.item);
      return { core: core, tot: tot, short: tot > 0 && sr !== null && tot > sr, sr: sr, has: stockOf(b, it.item) };
    }
    function show(it, s) {
      var f = dr.filter, q = dr.q.toLowerCase();
      if (q && it.item.toLowerCase().indexOf(q) < 0 && String(it.cat).toLowerCase().indexOf(q) < 0) return false;
      if (q) return true;
      return f === 'all' || (f === 'send' && s.tot > 0) || (f === 'short' && s.short) || (f === 'req' && br.src[it.item] === 'requested');
    }
    function rowHtml(it, s) {
      var src = br.src[it.item], m = mult(it), pk = per(it), cls = s.short ? 'short' : src === 'requested' ? 'req' : src === 'suggested' ? 'sug' : '';
      var val = s.tot > 0 ? n3(s.tot / m) : '';
      var lbl = s.short ? 'short' : src === 'requested' ? 'requested' + (br.by[it.item] ? ' · ' + br.by[it.item] : '') : src === 'suggested' ? 'suggested' : '';
      return '<div class="xr ' + cls + '" data-row="' + esc(it.item) + '"><div class="xn"><b>' + esc(it.item) + '</b>' + (lbl ? ' <span class="xt">' + esc(lbl) + '</span>' : '') +
        '<small>' + esc(b) + ' ' + esc(s.has === null ? '—' : fq(s.has, it.uom)) + ' · SR ' + esc(s.sr === null ? '—' : fq(s.sr, it.uom)) + (s.core ? ' · <span class="xc">+' + esc(fq(s.core, it.uom)) + ' core</span>' : '') + '</small></div>' +
        '<div class="xi"><input type="number" inputmode="decimal" step="any" min="0" data-k="' + esc(it.item) + '" value="' + esc(val) + '" aria-label="Send ' + esc(it.item) + ' in ' + esc(m > 1 ? 'packs' : it.uom) + '">' +
        (pk ? '<button type="button" class="xu" data-u="' + esc(it.item) + '" aria-label="Switch unit for ' + esc(it.item) + '">' + (m > 1 ? 'pack' : esc(it.uom)) + '</button>' : '<span class="xu0">' + esc(it.uom) + '</span>') + '</div>' +
        '<div class="xa">' + (sug[it.item] && Math.abs((+br.rep[it.item] || 0) - sug[it.item]) > 0.001 ? '<button type="button" class="xs" data-sug="' + esc(it.item) + '" aria-label="Use suggested ' + esc(fq(sug[it.item], it.uom)) + ' for ' + esc(it.item) + '" title="Use suggested">↺</button>' : '') +
        (+br.rep[it.item] > 0 ? '<button type="button" class="xx" data-rm="' + esc(it.item) + '" aria-label="Remove ' + esc(it.item) + '">×</button>' : '') + '</div></div>';
    }
    function sheetHtml() {
      var by = {}; D.items.forEach(function (it) { (by[it.cat] = by[it.cat] || []).push(it); });
      var h = '', any = false;
      catOrder().forEach(function (c) {
        var L = by[c] || [], st = L.map(function (it) { return rowState(it); }), n = 0, sh = 0;
        st.forEach(function (s) { if (s.tot > 0) n++; if (s.short) sh++; });
        var vis = L.filter(function (it, i) { return show(it, st[i]); }); if (!vis.length) return; any = true;
        var shut = !dr.q && (br.closed[c] === true || (br.closed[c] === undefined && SUPPLY[c] && !n));
        h += '<button type="button" class="xcat" data-cat="' + esc(c) + '" aria-expanded="' + !shut + '"><span>' + (shut ? '▸ ' : '▾ ') + esc(c) + '</span><span class="mut">' + n + ' to send' + (sh ? ' · <b class="xsh">' + sh + ' short</b>' : '') + '</span></button>';
        if (!shut) h += vis.map(function (it) { return rowHtml(it, st[L.indexOf(it)]); }).join('');
      });
      return any ? h : '<p class="mut" style="padding:10px">' + (dr.filter === 'send' ? 'Nothing to send yet. Tap “All items” or type orders for core items.' : 'No items here.') + '</p>';
    }
    function sumHtml() {
      var L = allLines(br), only = 0, sh = 0;
      L.forEach(function (l) { var it = item(l.item); if (mt[l.item] && !(+br.rep[l.item] > 0)) only++; var s = stockOf('Stock Room', l.item); if (s !== null && l.qty > s) sh++; });
      return '<div><b>' + L.length + ' item' + (L.length === 1 ? '' : 's') + '</b> · ' + only + ' only from core<br>' + (sh ? '<span class="xsh">' + sh + ' short in stock room</span>' : '<span class="mut">Nothing short</span>') + '</div>';
    }
    var ord = Object.keys(br.menus).reduce(function (a, k) { return a + (+br.menus[k] || 0); }, 0);
    var h = '<h1>New DR</h1>' +
      '<div class="xbar"><div class="seg">' + BR.map(function (x) { var rq = openReqs(x).length; return '<button type="button" class="' + bc(x) + '" aria-pressed="' + (x === b) + '" data-nb="' + x + '">' + x + (rq ? ' <span class="badge">' + rq + '</span>' : '') + '</button>'; }).join('') + '</div>' +
      '<input id="xq" type="search" placeholder="Search item, e.g. chasu" aria-label="Search items" value="' + esc(dr.q) + '">' +
      '<div class="xf" role="group" aria-label="Show">' + [['send', 'To send'], ['all', 'All items'], ['short', 'Short'], ['req', 'Requested']].map(function (f) { return '<button type="button" data-f="' + f[0] + '" aria-pressed="' + (dr.filter === f[0]) + '">' + f[1] + '</button>'; }).join('') + '</div></div>' +
      (nReq ? '<p class="okb">' + nReq + ' item(s) requested by ' + esc(b) + ' are on the sheet (marked “requested”).</p>' : '') +
      '<div class="core xcore"><h3>Core items · orders expected' + (ord ? ' <span class="mut">(' + ord + ')</span>' : '') + '</h3><div class="xcg">' +
      menus.map(function (r, mi) { var n = +br.menus[r.menu] || 0; return '<div class="xm' + (n ? ' on' : '') + '"><span>' + esc(r.menu) + '</span><span class="xst"><button type="button" data-mm="' + mi + '" data-d="-1" aria-label="One less ' + esc(r.menu) + '">−</button><input type="number" inputmode="numeric" min="0" step="1" data-mi="' + mi + '" value="' + (n || '') + '" placeholder="0" aria-label="Orders of ' + esc(r.menu) + '"><button type="button" data-mm="' + mi + '" data-d="1" aria-label="One more ' + esc(r.menu) + '">+</button></span></div>'; }).join('') +
      '</div></div>' +
      '<div class="xhead"><span>Item · ' + esc(b) + ' has · stock room</span><span>Send</span></div><div id="xs">' + sheetHtml() + '</div>' +
      '<div class="row" style="margin-top:12px"><button class="btn sm" id="resug" type="button">↻ Re-check suggestions &amp; requests</button><button class="btn sm red" id="clr" type="button">Start over</button></div>' +
      '<label for="nt">Note (optional)</label><input id="nt" value="' + esc(dr.note) + '" placeholder="e.g. via Lalamove, rider name">' +
      '<div class="xfoot"><div id="xsum">' + sumHtml() + '</div><button class="btn p" id="send" type="button">Review &amp; send</button></div>';
    shell(h);
    var hd = $('header.top'); if (hd) document.documentElement.style.setProperty('--hh', hd.offsetHeight + 'px');
    function rerender() { var y = window.scrollY; vNewAll(); window.scrollTo(0, y); }
    function live(inp) {
      var it = item(inp.dataset.k), v = inp.value === '' ? 0 : Math.max(0, +inp.value || 0), core = mt[it.item] || 0;
      br.rep[it.item] = n3(Math.max(0, v * mult(it) - core)); if (!br.src[it.item]) br.src[it.item] = 'added'; saveDraft();
      var s = rowState(it), row = inp.closest('.xr'); row.classList.toggle('short', s.short); $('#xsum').innerHTML = sumHtml();
    }
    $$('[data-nb]').forEach(function (x) { x.onclick = function () { dr.cur = x.dataset.nb; keep('dginv_nbr', dr.cur); vNewAll(); }; });
    $$('[data-f]').forEach(function (x) { x.onclick = function () { dr.filter = x.dataset.f; saveDraft(); rerender(); }; });
    var qt; $('#xq').oninput = function () { var v = this.value; clearTimeout(qt); qt = setTimeout(function () { dr.q = v; $('#xs').innerHTML = sheetHtml(); bindRows(); }, 200); };
    function setMenu(mi, n) { var r = menus[mi]; br.menus[r.menu] = Math.max(0, Math.round(n) || 0); saveDraft(); rerender(); }
    $$('[data-mm]').forEach(function (x) { x.onclick = function () { var r = menus[+x.dataset.mm]; setMenu(+x.dataset.mm, (+br.menus[r.menu] || 0) + (+x.dataset.d)); }; });
    $$('[data-mi]').forEach(function (i) { i.onchange = function () { setMenu(+i.dataset.mi, +i.value); }; });
    function bindRows() {
      $$('#xs [data-cat]').forEach(function (x) { x.onclick = function () { br.closed[x.dataset.cat] = x.getAttribute('aria-expanded') === 'true'; saveDraft(); $('#xs').innerHTML = sheetHtml(); bindRows(); }; });
      $$('#xs [data-k]').forEach(function (i) {
        i.oninput = function () { live(i); };
        i.onchange = function () { var it = item(i.dataset.k), t = rowState(it).tot; i.value = t > 0 ? n3(t / mult(it)) : ''; };
        i.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); var all = $$('#xs [data-k]'), ix = all.indexOf(i); if (all[ix + 1]) { all[ix + 1].focus(); all[ix + 1].select(); } else i.blur(); } };
        i.onfocus = function () { try { i.select(); } catch (e) {} };
      });
      $$('#xs [data-u]').forEach(function (x) { x.onclick = function () { var k = x.dataset.u; br.unit[k] = br.unit[k] === 'pack' ? '' : 'pack'; saveDraft(); $('#xs').innerHTML = sheetHtml(); bindRows(); }; });
      $$('#xs [data-sug]').forEach(function (x) { x.onclick = function () { var k = x.dataset.sug; br.rep[k] = sug[k]; br.src[k] = 'suggested'; saveDraft(); $('#xs').innerHTML = sheetHtml(); bindRows(); $('#xsum').innerHTML = sumHtml(); }; });
      $$('#xs [data-rm]').forEach(function (x) { x.onclick = function () {
        var k = x.dataset.rm, old = { q: br.rep[k], s: br.src[k] }; br.rep[k] = 0; saveDraft(); $('#xs').innerHTML = sheetHtml(); bindRows(); $('#xsum').innerHTML = sumHtml();
        undoToast(k + ' removed.', function () { br.rep[k] = old.q; br.src[k] = old.s; saveDraft(); $('#xs').innerHTML = sheetHtml(); bindRows(); $('#xsum').innerHTML = sumHtml(); });
      }; });
    }
    bindRows();
    $('#nt').oninput = function () { dr.note = this.value; saveDraft(); };
    $('#clr').onclick = function () { var old = JSON.stringify(br); dr.br[b] = fillBranch(b); saveDraft(); rerender(); undoToast('Sheet for ' + b + ' reset.', function () { dr.br[b] = JSON.parse(old); saveDraft(); rerender(); }); };
    $('#resug').onclick = function () {
      var f = fillBranch(b), n = 0;
      Object.keys(f.rep).forEach(function (k) { if (!(+br.rep[k] > 0)) { br.rep[k] = f.rep[k]; br.src[k] = f.src[k]; if (f.by[k]) br.by[k] = f.by[k]; n++; } else if (f.src[k] === 'requested' && br.src[k] !== 'requested') { br.src[k] = 'requested'; br.by[k] = f.by[k]; br.rep[k] = Math.max(+br.rep[k], f.rep[k]); n++; } });
      f.reqIds.forEach(function (id) { if (br.reqIds.indexOf(id) < 0) br.reqIds.push(id); });
      saveDraft(); toast(n ? n + ' item(s) added or updated.' : 'Sheet is already up to date.', n ? 'ok' : 'warn'); rerender();
    };
    $('#send').onclick = function () {
      var L = allLines(br); if (!L.length) { toast('Nothing to send yet: type amounts or orders for core items.', 'warn'); return; }
      var send = [], follow = [];
      L.forEach(function (l) { var st = stockOf('Stock Room', l.item); if (st === null || st >= l.qty) send.push(l); else { var av = Math.max(0, n3(st)); if (av > 0) send.push({ item: l.item, qty: av }); follow.push({ item: l.item, qty: n3(l.qty - av), want: l.qty }); } });
      review(L, send, follow);
    };
    function review(L, send, follow) {
      var by = {}; L.forEach(function (l) { var it = item(l.item) || { cat: 'Other', uom: '' }; (by[it.cat] = by[it.cat] || []).push(l); });
      var fm = {}; follow.forEach(function (x) { fm[x.item] = x; });
      var w = document.createElement('div'); w.className = 'sheet'; w.setAttribute('role', 'dialog'); w.setAttribute('aria-modal', 'true'); w.setAttribute('aria-labelledby', 'rvT');
      w.innerHTML = '<div class="sheetIn"><h2 id="rvT" style="margin-top:0">Review DR to ' + esc(b) + '</h2><p class="mut">' + L.length + ' item(s)' + (follow.length ? ' · <b class="xsh">' + follow.length + ' short</b>: what the stock room has goes now, the rest stays “to follow”.' : '') + '</p>' +
        '<div class="rv">' + catOrder().filter(function (c) { return by[c]; }).map(function (c) { return '<h3>' + esc(c) + '</h3>' + by[c].map(function (l) { var it = item(l.item) || { uom: '' }, f = fm[l.item], oc = mt[l.item] && !(+br.rep[l.item] > 0);
          return '<div class="rvr' + (f ? ' short' : '') + '"><span>' + esc(l.item) + (oc ? ' <span class="xt">core</span>' : '') + (f ? '<br><small class="xsh">short: sends ' + esc(fq(l.qty - f.qty, it.uom)) + ', ' + esc(fq(f.qty, it.uom)) + ' to follow</small>' : '') + '</span><b>' + esc(fq(l.qty, it.uom)) + '</b></div>'; }).join(''); }).join('') + '</div>' +
        (dr.note ? '<p class="mut">Note: ' + esc(dr.note) + '</p>' : '') +
        (send.length ? '' : '<div class="err">Nothing is available in the stock room for this DR yet.</div>') +
        '<div class="row" style="margin-top:12px"><button class="btn" id="rvB" type="button">‹ Back to edit</button><button class="btn p" id="rvG" type="button"' + (send.length ? '' : ' disabled') + '>Sign &amp; send</button></div></div>';
      document.body.appendChild(w); document.body.style.overflow = 'hidden';
      function close() { w.remove(); document.body.style.overflow = ''; }
      $('#rvB', w).onclick = close; $('#rvB', w).focus();
      w.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
      $('#rvG', w).onclick = function () { close(); dupCheck({ to: b, types: ['DR OUT'] }, send).then(function (ok) { if (ok) sign(send, follow); }); };
    }
    function sign(send, follow) {
      var mn = Object.keys(br.menus).filter(function (k) { return +br.menus[k] > 0; }).map(function (k) { return k + ' ×' + br.menus[k]; }).join(', ');
      signSheet({ title: 'Sign to send DR to ' + b, sub: send.length + ' item(s)' + (follow.length ? ' · ' + follow.length + ' to follow' : '') + ' · prepared & released by', loc: 'Stock Room', ok: 'Sign & send' }).then(function (sg) {
        if (!sg) return;
        follow = follow.map(function (x) { return { item: x.item, qty: x.qty }; });
        var f = { to: b, lines: send, follow: follow, reqIds: br.reqIds.slice(), note: (dr.note ? dr.note + (mn ? ' · ' : '') : '') + (mn ? 'Menu: ' + mn : ''), clientId: cid(), sign: sg };
        DRS.unshift({ drNo: '(sending) ' + f.clientId.slice(-5), date: '', createdAt: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 19), from: 'Stock Room', to: b, status: 'Pending', createdBy: sg.name, note: f.note,
          follow: follow.map(function (x) { return { item: x.item, uom: (item(x.item) || {}).uom, qty: x.qty, status: 'Pending' }; }),
          lines: send.map(function (l) { return { item: l.item, uom: (item(l.item) || {}).uom, sent: l.qty, received: null, diff: null }; }) });
        send.forEach(function (l) { var k = 'Stock Room|' + l.item; if (k in D.stock) D.stock[k] = n3(D.stock[k] - l.qty); });
        (INB.requests || []).forEach(function (r) { if (f.reqIds.indexOf(r.id) >= 0) r.status = 'In DR'; });
        keep(LS.drs, DRS); keep(LS.d, D); keep('dginv_inb', INB);
        enqueue('invDrCreate', [f], 'DR to ' + b); delete dr.br[b]; dr.note = ''; saveDraft(); if (!Object.keys(dr.br).length) keep(NDKEY, null);
        toast('DR saved for ' + b + (follow.length ? ' · ' + follow.length + ' item(s) to follow.' : '.')); go('drs');
      });
    }
  }

  function vNewDr(pre) {
    if (myLocs().indexOf('Stock Room') < 0) return go('home');
    if (!(pre ? (pre.editNo || pre.parent) : draftDR && (draftDR.editNo || draftDR.parent))) return vNewAll(pre);
    draftDR = pre || draftDR || { to: '', lines: [], note: '' };
    var dr = draftDR;
    var h = (dr.editNo ? '<p><button class="btn sm" id="ebk" type="button">‹ Cancel edit</button></p><h1>Edit ' + esc(dr.editNo) + '</h1><p class="mut">Change amounts, add or remove items. Saving updates the stock room count.</p><label>Send to</label><p><b>' + esc(dr.to) + '</b></p>' :
      dr.parent ? '<h1>Follow-up for ' + esc(dr.parent) + '</h1><p class="mut">Only the items still owed are listed. It goes out as part 2 of the same DR.</p><label>Send to</label><p><b class="brt' + bc(dr.to) + '">' + esc(dr.to) + '</b></p>' : '<h1>New DR</h1><p class="mut">From the Stock Room (Dasma)</p><label>Send to</label><div class="seg" id="to">' + ['LP', 'Bacoor', 'Dasma'].map(function (b) { return '<button type="button" class="' + bc(b) + '" aria-pressed="' + (dr.to === b) + '" data-to="' + b + '">' + b + '</button>'; }).join('') + '</div>') +
      (dr.to && !dr.parent ? '<p><button class="btn p sm" id="fill" type="button">Predict DR for ' + esc(dr.to) + '</button></p><p class="mut">Prediction = average daily use × ' + (D.cover || 2) + ' days + par − current stock. Items never counted at ' + esc(dr.to) + ' are skipped.</p>' : '') +
      '<div class="card"><label for="pk">Add item</label><div class="pick"><input id="pk" placeholder="Type to search, e.g. cab"></div>' +
      '<div id="lines">' + dr.lines.map(function (l, i) { var it = item(l.item) || { uom: '' }; return '<div class="ln"><div><b>' + esc(l.item) + '</b><br><small class="mut">stock room: ' + esc(stockOf('Stock Room', l.item) === null ? '—' : fq(stockOf('Stock Room', l.item), it.uom)) + (dr.to && stockOf(dr.to, l.item) !== null ? ' · ' + esc(dr.to) + ' has ' + esc(fq(stockOf(dr.to, l.item), it.uom)) : '') + (dr.to && predict(dr.to, l.item) ? ' · <b style="color:var(--gold2)">suggested ' + esc(fq(predict(dr.to, l.item), it.uom)) + '</b>' : '') + '</small></div><label class="sr" for="lq' + i + '">Quantity of ' + esc(l.item) + '</label><input id="lq' + i + '" type="number" inputmode="decimal" step="any" min="0" data-i="' + i + '" value="' + esc(l.qty) + '" placeholder="' + esc(it.uom) + '"><button type="button" class="x" data-del="' + i + '" aria-label="Remove ' + esc(l.item) + '">×</button></div>'; }).join('') + '</div>' +
      (dr.lines.length ? '' : '<p class="mut">No items yet.</p>') + '</div><label for="nt">Note (optional)</label><input id="nt" value="' + esc(dr.note) + '" placeholder="e.g. via Lalamove, rider name">' +
      '<div id="de" class="err" hidden role="alert"></div><button class="btn p full" id="send" style="margin-top:14px">' + (dr.editNo ? 'Save changes' : dr.parent ? 'Send follow-up' : 'Send DR') + '</button>';
    shell(h);
    $$('[data-to]').forEach(function (b) { b.onclick = function () { dr.to = b.dataset.to; vNewDr(); }; });
    picker($('#pk'), function (it) { if (!it) return; if (dr.lines.some(function (l) { return l.item === it.item; })) { toast(it.item + ' is already listed.', 'warn'); return; } dr.lines.push({ item: it.item, qty: '' }); vNewDr(); setTimeout(function () { var q = $('#lq' + (dr.lines.length - 1)); q && q.focus(); }, 50); });
    $$('[data-i]').forEach(function (i) { i.oninput = function () { dr.lines[+i.dataset.i].qty = i.value; }; });
    $$('[data-del]').forEach(function (b) { b.onclick = function () { dr.lines.splice(+b.dataset.del, 1); vNewDr(); }; });
    $('#nt').oninput = function () { dr.note = this.value; };
    if ($('#ebk')) $('#ebk').onclick = function () { var no = dr.editNo; draftDR = null; go('dr', no); };
    if ($('#fill')) $('#fill').onclick = function () {
      var add = 0; D.items.forEach(function (it) { var q = predict(dr.to, it.item); if (q && !dr.lines.some(function (l) { return l.item === it.item; })) { dr.lines.push({ item: it.item, qty: q }); add++; } });
      toast(add ? add + ' item(s) predicted. Check the amounts.' : 'Nothing to predict yet for ' + dr.to + '. Do a daily count there first.', add ? 'ok' : 'warn'); vNewDr();
    };
    $('#send').onclick = function () {
      var e = $('#de'); e.hidden = true;
      if (!dr.to) { e.textContent = 'Pick the branch.'; e.hidden = false; return; }
      var lines = dr.lines.map(function (l) { return { item: l.item, qty: +l.qty }; });
      var bad = lines.filter(function (l) { return !(l.qty > 0); })[0];
      if (!lines.length) { e.textContent = 'Add at least one item.'; e.hidden = false; return; }
      if (bad) { e.textContent = 'Type the quantity for ' + bad.item + '.'; e.hidden = false; return; }
      if (dr.editNo) {
        if (!navigator.onLine) { e.textContent = 'Editing a DR needs internet.'; e.hidden = false; return; }
        var sb = $('#send');
        signSheet({ title: 'Sign to save changes to ' + dr.editNo, loc: 'Stock Room' }).then(function (sg) { if (!sg) return; busy(sb);
        api('invDrEdit', dr.editNo, { lines: lines, note: dr.note, sign: sg }).then(function (x) {
          DRS = DRS.map(function (y) { return y.drNo === x.drNo ? x : y; }); keep(LS.drs, DRS); var no = dr.editNo; draftDR = null; toast(no + ' updated.'); refresh(true); go('dr', no);
        }, function (x) { unbusy(sb); e.textContent = x.message; e.hidden = false; }); });
        return;
      }
      var f = { to: dr.to, lines: lines, note: dr.note, clientId: cid(), parent: dr.parent || '' };
      signSheet({ title: 'Sign to send ' + (dr.parent ? 'follow-up for ' + dr.parent : 'DR to ' + dr.to), loc: 'Stock Room', ok: 'Sign & send' }).then(function (sg) { if (!sg) return; f.sign = sg;
      DRS.unshift({ drNo: '(sending) ' + f.clientId.slice(-5), date: '', createdAt: new Date().toISOString().slice(0, 19), from: 'Stock Room', to: dr.to, status: 'Pending', createdBy: S.name, note: dr.note, lines: lines.map(function (l) { return { item: l.item, uom: (item(l.item) || {}).uom, sent: l.qty, received: null, diff: null }; }) });
      keep(LS.drs, DRS); lines.forEach(function (l) { var k = 'Stock Room|' + l.item; if (k in D.stock) D.stock[k] = n3(D.stock[k] - l.qty); }); keep(LS.d, D);
      enqueue('invDrCreate', [f], (f.parent ? 'Follow-up ' + f.parent : 'DR to ' + dr.to)); draftDR = null; toast((f.parent ? 'Follow-up' : 'DR') + ' saved for ' + f.to + '.'); go('drs'); });
    };
  }

  /* ---------- count ---------- */
  function vCount(loc) {
    var locs = myLocs(); loc = loc || load(LS.loc) || locs[0]; if (locs.indexOf(loc) < 0) loc = locs[0]; keep(LS.loc, loc);
    var h = '<h1>Daily count</h1><p class="mut">Count what is left now. The first count of an item is its beginning stock.</p>' +
      (locs.length > 1 ? '<div class="seg" id="loc">' + locs.map(function (l) { return '<button type="button" class="' + bc(l) + '" aria-pressed="' + (l === loc) + '" data-l="' + esc(l) + '">' + esc(l) + '</button>'; }).join('') + '</div>' : '<p><b class="brt' + bc(loc) + '">' + esc(loc) + '</b></p>') +
      '<label for="cs">Search</label><input id="cs" placeholder="Type to filter items"><div id="cl"></div><div id="ce" class="err" hidden role="alert"></div><button class="btn p full" id="csave" style="margin-top:14px">Save count</button>';
    shell(h);
    var vals = {};
    function draw() {
      var q = $('#cs').value.trim().toLowerCase(), cat = '', out = '';
      D.items.forEach(function (it, i) {
        if (q && (it.item + ' ' + it.cat).toLowerCase().indexOf(q) < 0) return;
        if (it.cat !== cat) { cat = it.cat; out += '<div class="cat">' + esc(cat) + '</div>'; }
        var s = stockOf(loc, it.item), p = per(it);
        out += '<div class="cnt"><label for="c' + i + '" style="margin:0">' + esc(it.item) + '<br><small class="mut">Now (system): <b style="color:#fff">' + esc(s !== null ? fq(s, it.uom) : '—') + '</b><br>' + esc(lastTxt(loc, it)) + '</small></label><input id="c' + i + '" type="number" inputmode="decimal" step="any" min="0" data-c="' + esc(it.item) + '" value="' + esc(vals[it.item] !== undefined ? vals[it.item] : '') + '" aria-label="Count of ' + esc(it.item) + ' in ' + esc(it.uom) + '">' +
          (p ? '<div class="pk"><label for="p' + i + '" style="margin:0;font-weight:400">Packs (1 = ' + p + ' ' + esc(it.uom) + ')</label><input id="p' + i + '" type="number" inputmode="decimal" step="any" min="0" data-pk="' + esc(it.item) + '" data-per="' + p + '"></div>' : '') + '</div>';
      });
      $('#cl').innerHTML = out || '<p class="mut">No items match.</p>';
      $$('[data-c]').forEach(function (i) { i.oninput = function () { vals[i.dataset.c] = i.value; }; });
      $$('[data-pk]').forEach(function (i) { i.oninput = function () { var t = $('[data-c="' + CSS.escape(i.dataset.pk) + '"]'); t.value = i.value === '' ? '' : n3(+i.value * +i.dataset.per); vals[i.dataset.pk] = t.value; }; });
    }
    $('#cs').oninput = draw; draw();
    $$('[data-l]').forEach(function (b) { b.onclick = function () { vCount(b.dataset.l); }; });
    $('#csave').onclick = function () {
      var counts = {}; Object.keys(vals).forEach(function (k) { if (vals[k] !== '' && +vals[k] >= 0) counts[k] = +vals[k]; });
      var n = Object.keys(counts).length; if (!n) { $('#ce').textContent = 'Type at least one count.'; $('#ce').hidden = false; return; }
      signSheet({ title: 'Sign to save ' + n + ' count(s)', sub: loc, loc: loc }).then(function (sg) { if (!sg) return;
      D.lastCount = D.lastCount || {}; var at = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 19); Object.keys(counts).forEach(function (k) { D.stock[loc + '|' + k] = counts[k]; D.lastCount[loc + '|' + k] = { qty: counts[k], at: at, by: S.name }; }); keep(LS.d, D);
      Object.keys(counts).forEach(function (k) { D.lastCount[loc + '|' + k].by = sg.name; }); keep(LS.d, D);
      enqueue('invCount', [{ location: loc, counts: counts, clientId: cid(), sign: sg }], 'Count ' + loc + ' (' + n + ')'); toast('Count saved.'); vCount(loc); });
    };
  }

  /* ---------- stock overview ---------- */
  function vStock(loc) {
    var locs = D.me.mgr ? D.locs : myLocs(); loc = loc || load(LS.loc) || locs[0]; if (locs.indexOf(loc) < 0) loc = locs[0];
    var az = load(LS.az) === true;
    var h = '<div class="row"><h1 style="flex:3">Stock</h1><button class="btn sm" id="spr" aria-label="Print or save this stock list as PDF">🖨 Print / PDF</button><button class="btn sm" id="rf">Refresh</button></div><div class="seg">' + locs.map(function (l) { return '<button type="button" class="' + bc(l) + '" aria-pressed="' + (l === loc) + '" data-l="' + esc(l) + '">' + esc(l) + '</button>'; }).join('') + '</div>' +
      '<div class="seg" id="srt" role="group" aria-label="Sort items" style="margin-top:10px"><button type="button" data-az="0" aria-pressed="' + !az + '">By category</button><button type="button" data-az="1" aria-pressed="' + az + '">A to Z</button></div>' +
      '<div class="row" style="margin-top:10px"><input id="ss" placeholder="Search items" aria-label="Search items"><label style="flex:0 0 auto;display:flex;gap:8px;align-items:center;margin:0"><input type="checkbox" id="lo" style="width:28px;min-height:28px"> Below par only</label></div><div id="sl"></div>';
    shell(h);
    function draw() {
      var q = $('#ss').value.trim().toLowerCase(), lo = $('#lo').checked, cat = '', out = '';
      (az ? azItems() : D.items).forEach(function (it) {
        if (q && (it.item + ' ' + it.cat).toLowerCase().indexOf(q) < 0) return;
        var s = stockOf(loc, it.item), p = it.par[loc] || {}, below = s !== null && p.par !== null && p.par !== undefined && s < p.par;
        if (lo && !below) return;
        var hd = az ? it.item.charAt(0).toUpperCase().replace(/[^A-Z]/, '#') : it.cat;
        if (hd !== cat) { cat = hd; out += '<div class="cat">' + esc(cat) + '</div>'; }
        out += '<ul class="list"><li><div class="n"><button type="button" class="hl" data-h="' + esc(it.item) + '" aria-label="History of ' + esc(it.item) + '"><b>' + esc(it.item) + '</b> <span aria-hidden="true">›</span></button><small>' + (p.par !== null && p.par !== undefined ? 'par ' + esc(fq(p.par, it.uom)) + ' · full ' + esc(fq(p.full, it.uom)) : 'no par set') + (below && p.full ? ' · to DR ' + esc(fq(p.full - s, it.uom)) : '') + '<br>' + esc(lastTxt(loc, it)) + '</small></div><span class="q ' + (below ? 'low' : s !== null ? 'good' : '') + '">' + (s === null ? '—' : (below ? '🔴 ' : '') + esc(fq(s, it.uom))) + '</span></li></ul>';
      });
      $('#sl').innerHTML = out || '<p class="mut">Nothing to show.</p>';
      $$('[data-h]', $('#sl')).forEach(function (b) { b.onclick = function () { go('hist', { loc: loc, item: b.dataset.h }); }; });
    }
    $('#ss').oninput = draw; $('#lo').onchange = draw; draw();
    $$('[data-l]').forEach(function (b) { b.onclick = function () { keep(LS.loc, b.dataset.l); vStock(b.dataset.l); }; });
    $('#rf').onclick = function () { var b = this; busy(b, 'Loading…'); refresh(true).then(function () { vStock(loc); }); };
    $$('[data-az]').forEach(function (b) { b.onclick = function () { keep(LS.az, b.dataset.az === '1'); vStock(loc); }; });
    $('#spr').onclick = function () { go('stockpr', loc); };
  }

  /* ---------- printable stock list + what to send (Dec 8, 2026, Jomu) ----------
   * A to Z running stock for one location, A4, print or "Save as PDF".
   * For the Stock Room it also works out what to send to kitchens below par. If the Stock Room has enough, every kitchen
   * gets all it needs. Only when it is short (Dec 8, Jomu) is it shared LP 50%, Bacoor 30%, Dasma 20%: no kitchen gets more
   * than it needs, a kitchen's unused share goes to the others by the same split, and sends never pass what is on hand. */
  var SPLIT = { LP: 50, Bacoor: 30, Dasma: 20 };
  function azItems() { return D.items.slice().sort(function (a, b) { return a.item.toLowerCase().localeCompare(b.item.toLowerCase()); }); }
  function needOf(b, it) {
    var s = stockOf(b, it.item), p = it.par[b] || {};
    if (s === null || p.par === null || p.par === undefined || !p.full || s >= p.par) return 0;
    return Math.ceil(n3(p.full - s));
  }
  function splitStock(have, need) {
    var give = {}, rem = {}, A = Math.max(0, Math.floor(have));
    Object.keys(need).forEach(function (b) { give[b] = 0; rem[b] = need[b]; });
    while (A > 0) {
      var act = Object.keys(rem).filter(function (b) { return rem[b] > 0; }); if (!act.length) break;
      var tw = act.reduce(function (t, b) { return t + SPLIT[b]; }, 0), pool = A, got = 0;
      act.forEach(function (b) { var g = Math.min(rem[b], Math.floor(pool * SPLIT[b] / tw)); give[b] += g; rem[b] -= g; A -= g; got += g; });
      if (!got) act.sort(function (x, y) { return SPLIT[y] - SPLIT[x]; }).forEach(function (b) { if (A > 0 && rem[b] > 0) { give[b]++; rem[b]--; A--; } });
    }
    return give;
  }
  function sendPlan() {
    var brs = Object.keys(SPLIT), plan = { rows: [], buy: [], by: {} };
    brs.forEach(function (b) { plan.by[b] = []; });
    D.items.forEach(function (it) {
      var need = {}, tot = 0; brs.forEach(function (b) { var q = needOf(b, it); if (q > 0) { need[b] = q; tot += q; } });
      if (!tot) return;
      var have = stockOf('Stock Room', it.item);
      if (have === null || have < 1) { plan.buy.push({ it: it, need: tot, have: have }); return; }
      var g = splitStock(have, need), sent = 0;
      brs.forEach(function (b) { if (g[b] > 0) { plan.by[b].push({ it: it, qty: g[b], need: need[b] }); sent += g[b]; } });
      plan.rows.push({ it: it, have: have, g: g, left: n3(have - sent), short: tot - sent, split: have < tot });
    });
    return plan;
  }
  function vStockPr(loc) {
    var locs = D.me.mgr ? D.locs : myLocs(); if (locs.indexOf(loc) < 0) loc = locs[0];
    var fnum = function (x) { return Number(n3(x)).toLocaleString('en-PH', { maximumFractionDigits: 1 }); };
    var now = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 19), nOk = 0, nLow = 0, nNeg = 0, nNone = 0, n = 0;
    var rows = azItems().map(function (it) {
      var s = stockOf(loc, it.item), p = it.par[loc] || {}, hasPar = p.par !== null && p.par !== undefined, st, cls = '';
      if (s === null) { nNone++; return ''; }
      if (s < 0) { st = 'Below zero'; cls = 'neg'; nNeg++; } else if (hasPar && s < p.par) { st = 'Below par'; cls = 'low'; nLow++; } else { st = hasPar ? 'OK' : 'No par set'; if (hasPar) nOk++; }
      n++;
      var rep = p.full && s < p.full ? Math.ceil(n3(p.full - s)) : 0;
      return '<tr class="' + cls + '"><td>' + n + '</td><td>' + esc(it.item) + '</td><td>' + esc(it.uom) + '</td><td class="n"><b>' + esc(fnum(s)) + '</b></td><td class="n">' + (hasPar ? esc(fnum(p.par)) : '—') + '</td><td class="n">' + (p.full ? esc(fnum(p.full)) : '—') + '</td><td class="n rep">' + (rep ? '<b>' + esc(fnum(rep)) + '</b>' : '–') + '</td><td class="stt">' + st + '</td></tr>';
    }).join('');
    var none = azItems().filter(function (it) { return stockOf(loc, it.item) === null; }).map(function (it) { return it.item; });
    var h = '<div class="prbar" role="toolbar" aria-label="Stock list actions"><button type="button" id="pbk">‹ Back</button><button type="button" id="pp">🖨 Print</button><button type="button" id="pd" class="o">⬇ Download PDF</button><span>PDF: pick “Save as PDF” in the print window · A4</span></div>' +
      '<article class="prt stk" aria-label="Running stock ' + esc(loc) + '"><header><img src="logo.png" alt="Dandelions Gourmet logo"><div class="co"><b>Dandelions Gourmet</b><span>RYW Ramen · ' + esc(loc) + (loc === 'Stock Room' ? ' (Dasma)' : ' kitchen') + '</span></div>' +
      '<div class="doc"><h1>RUNNING STOCK</h1><div class="no">A to Z</div></div></header>' +
      '<section class="meta"><div><small>Location</small><b>' + esc(loc) + '</b></div><div><small>Data as of</small><b>' + esc(fdt(D.at || now)) + '</b></div><div><small>OK · Below par</small><b>' + nOk + ' · ' + nLow + '</b></div><div><small>Below zero · No count</small><b>' + nNeg + ' · ' + nNone + '</b></div></section>' +
      '<p class="hint">Running stock = last count + stock in − DRs out − used − waste. <b>Replenish</b> = how much to add to reach full stock. <b>Below zero</b> means a delivery or count was not recorded: check the shelf.</p>' +
      '<table><colgroup><col style="width:8mm"><col><col style="width:11mm"><col style="width:19mm"><col style="width:15mm"><col style="width:16mm"><col style="width:21mm"><col style="width:21mm"></colgroup>' +
      '<thead><tr><th>#</th><th>Item</th><th>Unit</th><th class="n">In stock</th><th class="n">Par</th><th class="n">Full</th><th class="n">Replenish</th><th>Status</th></tr></thead><tbody>' + (rows || '<tr><td colspan="8">No counted items yet.</td></tr>') + '</tbody></table>' +
      (none.length ? '<p class="hint"><b>No count yet (' + none.length + '):</b> ' + esc(none.join(', ')) + '.</p>' : '');
    if (loc === 'Stock Room') {
      var pl = sendPlan(), brs = Object.keys(SPLIT), cOrd = catOrder();
      var byCat = function (list) { var c = {}; list.forEach(function (x) { (c[x.it.cat] = c[x.it.cat] || []).push(x); }); return cOrd.filter(function (k) { return c[k]; }).map(function (k) { return { cat: k, list: c[k].sort(function (a, b) { return a.it.item.toLowerCase().localeCompare(b.it.item.toLowerCase()); }) }; }); };
      h += '<section class="send"><h2>WHAT TO SEND TO THE KITCHENS</h2>' +
        '<p class="hint">Items below par in a kitchen and on hand in the Stock Room. <b>Enough in stock:</b> each kitchen gets all it needs to be full. <b>Not enough</b> (marked <b>split</b>): shared LP 50% · Bacoor 30% · Dasma 20%, no kitchen gets more than it needs, and sends never add up to more than the Stock Room has.</p>' +
        (pl.rows.length ? '<table><colgroup><col><col style="width:11mm"><col style="width:18mm"><col style="width:15mm"><col style="width:16mm"><col style="width:15mm"><col style="width:15mm"><col style="width:17mm"></colgroup><thead><tr><th>Item</th><th>Unit</th><th class="n">In stock</th><th class="n">LP</th><th class="n">Bacoor</th><th class="n">Dasma</th><th class="n">Left</th><th class="n">Short</th></tr></thead><tbody>' +
          pl.rows.sort(function (a, b) { return a.it.item.toLowerCase().localeCompare(b.it.item.toLowerCase()); }).map(function (r) {
            return '<tr><td>' + esc(r.it.item) + (r.split ? ' <small class="spl">split</small>' : '') + '</td><td>' + esc(r.it.uom) + '</td><td class="n">' + esc(fnum(r.have)) + '</td>' + brs.map(function (b) { return '<td class="n"><b>' + esc(fnum(r.g[b] || 0)) + '</b></td>'; }).join('') + '<td class="n">' + esc(fnum(r.left)) + '</td><td class="n' + (r.short > 0 ? ' shrt' : '') + '">' + (r.short > 0 ? esc(fnum(r.short)) : '–') + '</td></tr>';
          }).join('') + '</tbody></table>' : '<p>Nothing to send: no kitchen is below par for items on hand.</p>') +
        brs.map(function (b) {
          var L = pl.by[b]; if (!L.length) return '';
          return '<div class="br"><h3><span style="color:' + (BCOL[b] || '#111') + '">' + esc(b) + '</span> · ' + SPLIT[b] + '% · ' + L.length + ' item' + (L.length === 1 ? '' : 's') + '</h3>' +
            byCat(L).map(function (g) { return '<h4>' + esc(g.cat) + '</h4><ul>' + g.list.map(function (x) { return '<li>' + esc(x.it.item) + ': <b>' + esc(fq(x.qty, x.it.uom)) + '</b>' + (x.qty < x.need ? ' <small>(needs ' + esc(fq(x.need, x.it.uom)) + ' to be full)</small>' : '') + '</li>'; }).join('') + '</ul>'; }).join('') + '</div>';
        }).join('') +
        (pl.buy.length ? '<div class="br buy"><h3>Buy or produce first · Stock Room has none</h3>' + byCat(pl.buy).map(function (g) { return '<h4>' + esc(g.cat) + '</h4><ul>' + g.list.map(function (x) { return '<li>' + esc(x.it.item) + ': <b>' + esc(fq(x.need, x.it.uom)) + '</b> <small>(all kitchens)</small></li>'; }).join('') + '</ul>'; }).join('') + '</div>' : '') +
        '<p class="hint">Kitchen stock is each kitchen\'s last count plus DRs received, minus sales. Check the kitchen before sending.</p></section>';
      if (myLocs().indexOf('Stock Room') >= 0) h = h.replace('<span>PDF:', brs.map(function (b) { return pl.by[b].length ? '<button type="button" class="o" data-mkdr="' + b + '">Make DR · ' + b + '</button>' : ''; }).join('') + '<span>PDF:');
      root.innerHTML = h + '<footer><span>Dandelions Inventory app · printed ' + esc(fdt(now)) + ' by ' + esc(S.name) + '</span><span>' + esc(loc) + '</span></footer></article>';
      $$('[data-mkdr]').forEach(function (bt) { bt.onclick = function () { var b = bt.dataset.mkdr; go('newdr', { to: b, lines: pl.by[b].map(function (x) { return { item: x.it.item, qty: x.qty }; }), note: 'From stock split (' + SPLIT[b] + '%)', only: true }); }; });
    } else root.innerHTML = h + '<footer><span>Dandelions Inventory app · printed ' + esc(fdt(now)) + ' by ' + esc(S.name) + '</span><span>' + esc(loc) + '</span></footer></article>';
    $('#pbk').onclick = function () { back(); }; $('#pp').onclick = $('#pd').onclick = function () { window.print(); }; window.scrollTo(0, 0);
  }

  /* ---------- duplicate warning (Dec 8, 2026, Jomu): ask before saving the same item and amount again ----------
   * Checks DRs on this phone (works offline) and, when online, the server's records from the last 3 days. */
  function dupCheck(o, lines) {
    var key = function (i, q) { return String(i).toLowerCase() + '|' + n3(q); }, want = {}, hits = [], seen = {};
    lines.forEach(function (l) { want[key(l.item, l.qty)] = 1; });
    var since = new Date(Date.now() + 8 * 3600e3 - 3 * 864e5).toISOString().slice(0, 10);
    var add = function (h) { var k = h.ref + '|' + key(h.item, h.qty); if (!seen[k]) { seen[k] = 1; hits.push(h); } };
    if (o.to) DRS.forEach(function (d) {
      if (d.to !== o.to || d.status === 'Cancelled' || String(d.date || d.createdAt).slice(0, 10) < since) return;
      (d.lines || []).forEach(function (l) { if (want[key(l.item, l.sent)]) add({ item: l.item, qty: l.sent, ref: d.drNo, date: String(d.date || d.createdAt).slice(0, 10) }); });
    });
    var ask = function () {
      if (!hits.length) return true;
      return confirm('Already entered in the last 3 days:\n\n' + hits.slice(0, 12).map(function (h) { var it = item(h.item) || { uom: '' }; return '• ' + h.item + ' ' + fq(h.qty, it.uom) + ' · ' + h.ref + (h.date ? ' · ' + fdt(h.date) : ''); }).join('\n') +
        (hits.length > 12 ? '\n…and ' + (hits.length - 12) + ' more' : '') + '\n\nIs this a NEW delivery? OK = add again. Cancel = go back.');
    };
    if (!navigator.onLine) return Promise.resolve(ask());
    return api('invDupCheck', { location: o.location || 'Stock Room', types: o.types, to: o.to || '', lines: lines }).then(function (r) { (r || []).forEach(add); return ask(); }, function () { return ask(); });
  }

  /* ---------- item history (Dec 8, 2026, Jomu): every movement with the running balance ---------- */
  var HSIGN = { 'BEGIN': 1, 'STOCK IN': 1, 'DR IN': 1, 'RETURN': 1, 'DR OUT': -1, 'USED': -1, 'WASTE': -1 };
  function histLabel(m) {
    var n = String(m.note || ''), r = String(m.ref || '');
    if (m.type === 'DR OUT') return 'DR ' + (n.replace(/^To\s+/i, 'to ') || 'out');
    if (m.type === 'DR IN') return 'DR received';
    if (m.type === 'RETURN') return 'Returned' + (n ? ' (' + n + ')' : '');
    if (m.type === 'BEGIN') return 'Starting count';
    if (m.type === 'WASTE') return 'Waste';
    if (/^Production - made/i.test(n)) return 'Production: made';
    if (/^Production - raw/i.test(n)) return 'Production: used';
    if (m.type === 'STOCK IN') return 'Stock in' + (n ? ' · ' + n : '');
    if (m.type === 'USED') return /^Count/i.test(r) ? 'Used (by count)' : 'Used';
    return m.type;
  }
  /* Dec 8, 2026 (Jomu): managers fix a beginning or actual count. Beginning replaces the starting number;
   * actual sets the stock now and records the difference. The old number is kept in CountFixes. */
  function fixCount(loc, it) {
    var w = document.createElement('div'); w.className = 'sheet'; w.setAttribute('role', 'dialog'); w.setAttribute('aria-modal', 'true'); w.setAttribute('aria-labelledby', 'fxT');
    var now = stockOf(loc, it.item);
    w.innerHTML = '<div class="sheetIn"><h2 id="fxT" style="margin-top:0">Fix count · ' + esc(it.item) + '</h2><p class="mut">' + esc(loc) + ' · stock now ' + esc(now === null ? '—' : fq(now, it.uom)) + '</p>' +
      '<fieldset class="fxk"><legend>Which count?</legend><label><input type="radio" name="fxk" value="begin"> <span><b>Beginning count</b><small>Replaces the starting number, as if it was counted right from the start.</small></span></label>' +
      '<label><input type="radio" name="fxk" value="actual" checked> <span><b>Actual count (today)</b><small>Sets the stock now to this number and records the difference.</small></span></label></fieldset>' +
      '<label for="fxq">Correct count (' + esc(it.uom) + ')</label><input id="fxq" type="number" inputmode="decimal" min="0" step="any">' +
      '<label for="fxr">Reason</label><input id="fxr" placeholder="e.g. recounted the shelf, 4 DRs were doubled">' +
      '<div id="fxe" class="err" hidden role="alert"></div><div class="row" style="margin-top:12px"><button class="btn" id="fxB" type="button">Cancel</button><button class="btn p" id="fxG" type="button">Next: sign</button></div><p class="mut">Needs internet. The old number is kept.</p></div>';
    document.body.appendChild(w); document.body.style.overflow = 'hidden';
    function close() { w.remove(); document.body.style.overflow = ''; }
    $('#fxB', w).onclick = close; w.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); }); setTimeout(function () { $('#fxq', w).focus(); }, 30);
    $('#fxG', w).onclick = function () {
      var e = $('#fxe', w), kind = ($('input[name=fxk]:checked', w) || {}).value, q = $('#fxq', w).value, r = $('#fxr', w).value.trim(); e.hidden = true;
      if (q === '' || !(+q >= 0)) { e.textContent = 'Type the correct count (0 or more).'; e.hidden = false; return; }
      if (r.length < 3) { e.textContent = 'Type the reason for the fix.'; e.hidden = false; return; }
      if (!navigator.onLine) { e.textContent = 'Fixing a count needs internet.'; e.hidden = false; return; }
      close();
      signSheet({ title: 'Sign to fix ' + (kind === 'begin' ? 'beginning' : 'actual') + ' count', sub: loc + ' · ' + it.item + ' → ' + fq(+q, it.uom), loc: loc, ok: 'Sign & fix' }).then(function (sg) { if (!sg) return;
        api('invCountFix', { location: loc, item: it.item, kind: kind, qty: +q, reason: r, sign: sg }).then(function (res) {
          D.stock[loc + '|' + it.item] = res.stock; keep(LS.d, D); toast('Fixed: ' + fq(res.oldQty === '' ? 0 : res.oldQty, it.uom) + ' → ' + fq(res.newQty, it.uom) + '. Stock now ' + fq(res.stock, it.uom) + '.');
          vHist({ loc: loc, item: it.item }); refresh(true);
        }, function (x) { toast(/only available in the back office/i.test(x.message) ? 'The server is not updated yet for count fixes.' : x.message, 'err'); });
      });
    };
  }
  function vHist(a) {
    a = a || {}; var it = item(a.item) || { item: a.item, uom: '' }, loc = a.loc || 'Stock Room';
    shell('<h1>' + esc(it.item) + '</h1><p class="mut">' + esc(loc) + ' · every stock in, DR, count and production, newest first</p>' +
      (D.me.mgr ? '<p><button class="btn sm" id="hfix" type="button">✏️ Fix count (managers)</button></p>' : '') + '<div id="hs"><p><span class="spin"></span> Loading history…</p></div>');
    if ($('#hfix')) $('#hfix').onclick = function () { fixCount(loc, it); };
    if (!navigator.onLine) { $('#hs').innerHTML = '<div class="err">History needs internet.</div>'; return; }
    api('invHistory', loc, it.item).then(function (r) {
      var rows = Array.isArray(r) ? r : r.rows, bal = Array.isArray(r) ? stockOf(loc, it.item) : r.stock;
      rows = rows.slice().sort(function (x, y) { var a1 = String(x.date || x.time).slice(0, 10), b1 = String(y.date || y.time).slice(0, 10); return a1 < b1 ? 1 : a1 > b1 ? -1 : String(x.time) < String(y.time) ? 1 : String(x.time) > String(y.time) ? -1 : 0; }); // newest first by date
      if (!rows.length) { $('#hs').innerHTML = '<p class="mut">No records yet for this item here.</p>'; return; }
      var out = '<div class="kpi"><div><b>' + esc(fq(bal || 0, it.uom)) + '</b>Now</div><div><b>' + (r.total || rows.length) + '</b>Records</div></div>' +
        (r.total > rows.length ? '<p class="mut">Showing the newest ' + rows.length + '.</p>' : '') + '<ul class="list hist">';
      rows.forEach(function (m) {
        var sg = HSIGN[m.type] || 0, q = n3(m.qty), after = n3(bal);
        out += '<li><div class="n"><b>' + esc(histLabel(m)) + '</b><small>' + esc(m.date ? fdt(m.date) : fdt(String(m.time || '').slice(0, 19))) + (m.ref ? ' · ' + esc(m.ref) : '') + (m.by ? ' · ' + esc(m.by) : '') + '</small></div>' +
          '<span class="hq"><b class="' + (sg > 0 ? 'good' : sg < 0 ? 'low' : '') + '">' + (sg > 0 ? '+' : sg < 0 ? '−' : '') + esc(fq(Math.abs(q), it.uom)) + '</b><small' + (after < 0 ? ' class="low"' : '') + '>= ' + esc(fq(after, it.uom)) + '</small></span></li>';
        bal = n3(bal - sg * q);
      });
      $('#hs').innerHTML = out + '</ul><p class="mut">The small number is the stock right after each line. A minus means a delivery or count is missing.</p>';
    }, function (e) { $('#hs').innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }

  /* ---------- production (Dec 8, 2026, Jomu): raw items used → yield made, in the stock room ----------
   * Both sides are required and every line needs an amount, so a production can never be saved without numbers. */
  var prodDraft = null;
  function vProd() {
    if (myLocs().indexOf('Stock Room') < 0) return go('home');
    var pd = prodDraft = prodDraft || { used: [{ item: '', qty: '' }], made: [{ item: '', qty: '' }], note: '', date: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10) };
    function rows(k) {
      return pd[k].map(function (l, i) { var it = item(l.item), st = it ? stockOf('Stock Room', it.item) : null;
        return '<div class="ln"><div class="pick"><label class="sr" for="p' + k + i + '">Item</label><input id="p' + k + i + '" data-pi="' + k + '|' + i + '" value="' + esc(l.item) + '" placeholder="Type to search">' +
          (it ? '<small class="mut">stock room now ' + esc(st === null ? '—' : fq(st, it.uom)) + '</small>' : '') + '</div>' +
          '<label class="sr" for="q' + k + i + '">Amount</label><input id="q' + k + i + '" type="number" inputmode="decimal" step="any" min="0" data-pq="' + k + '|' + i + '" value="' + esc(l.qty) + '" placeholder="' + esc(it ? it.uom : 'amount') + '">' +
          '<button type="button" class="x" data-px="' + k + '|' + i + '" aria-label="Remove line">×</button></div>'; }).join('');
    }
    shell('<h1>Production</h1><p class="mut">Stock Room (Dasma). Record what you cooked: the raw items used and what came out. Both are required.</p>' +
      '<label for="pdt">Date made</label><input id="pdt" type="date" value="' + esc(pd.date) + '">' +
      '<div class="card"><h2 style="margin-top:0">1. Raw items used</h2><p class="mut">Taken out of the stock room. Example: chasu fresh 17470 g</p>' + rows('used') + '<button type="button" class="btn sm" data-pa="used">+ Add raw item</button></div>' +
      '<div class="card"><h2 style="margin-top:0">2. What was made (yield)</h2><p class="mut">Added to the stock room. Example: chasu (Boiled) 5500 g</p>' + rows('made') + '<button type="button" class="btn sm" data-pa="made">+ Add yield</button></div>' +
      '<label for="pnt">Note (optional)</label><input id="pnt" value="' + esc(pd.note) + '" placeholder="e.g. batch 2, cooked by Senpai">' +
      '<div id="pe" class="err" hidden role="alert"></div><button class="btn p full" id="pgo" style="margin-top:14px">Save production</button>' +
      '<p class="mut">Works offline. It sends when the phone is online.</p>');
    $$('[data-pi]').forEach(function (i) { var p = i.dataset.pi.split('|'); picker(i, function (it) { if (it) { pd[p[0]][+p[1]].item = it.item; vProd(); } }); });
    $$('[data-pq]').forEach(function (i) { var p = i.dataset.pq.split('|'); i.oninput = function () { pd[p[0]][+p[1]].qty = i.value; }; });
    $$('[data-px]').forEach(function (b) { var p = b.dataset.px.split('|'); b.onclick = function () { pd[p[0]].splice(+p[1], 1); if (!pd[p[0]].length) pd[p[0]].push({ item: '', qty: '' }); vProd(); }; });
    $$('[data-pa]').forEach(function (b) { b.onclick = function () { pd[b.dataset.pa].push({ item: '', qty: '' }); vProd(); }; });
    $('#pdt').onchange = function () { pd.date = this.value; }; $('#pnt').oninput = function () { pd.note = this.value; };
    $('#pgo').onclick = function () {
      var e = $('#pe'); e.hidden = true;
      var clean = function (k) { return pd[k].filter(function (l) { return String(l.item).trim() || String(l.qty).trim(); }); };
      var used = clean('used'), made = clean('made'), bad = null;
      used.concat(made).forEach(function (l) { if (bad) return; if (!item(l.item)) bad = (l.item || 'An item') + ' is not in the item list. Pick it from the search.'; else if (!(+l.qty > 0)) bad = 'Type the amount for ' + item(l.item).item + '.'; });
      if (!bad && !used.length) bad = 'Add the raw items used.';
      if (!bad && !made.length) bad = 'Add what was made (the yield).';
      if (bad) { e.textContent = bad; e.hidden = false; return; }
      var U = used.map(function (l) { return { item: item(l.item).item, qty: +l.qty }; }), M = made.map(function (l) { return { item: item(l.item).item, qty: +l.qty }; });
      dupCheck({ types: ['STOCK IN'] }, M).then(function (ok) { if (!ok) return;
        signSheet({ title: 'Sign to save production', sub: U.length + ' used · ' + M.length + ' made', loc: 'Stock Room' }).then(function (sg) { if (!sg) return;
          var f = { clientId: cid(), date: pd.date, used: U, made: M, note: pd.note, sign: sg };
          U.forEach(function (l) { var k = 'Stock Room|' + l.item; D.stock[k] = n3((D.stock[k] || 0) - l.qty); });
          M.forEach(function (l) { var k = 'Stock Room|' + l.item; D.stock[k] = n3((D.stock[k] || 0) + l.qty); }); keep(LS.d, D);
          try { enqueue('invProduce', [f], 'Production · ' + M.map(function (l) { return l.item; }).join(', ')); } catch (x) { e.textContent = x.message; e.hidden = false; return; }
          prodDraft = null; toast('Production saved.'); go('home');
        });
      });
    };
  }

  /* ---------- buy list → PO (Dec 8, 2026, Jomu) ----------
   * What the kitchens still need after the Stock Room's 50/30/20 split (and items the Stock Room has none of).
   * Pick a store per item (remembered on this phone), edit amounts, then Create PO: saved, posted to the DR Alerts chat, printable A4. */
  var STORES = ['Waltermart', 'S&R', 'Cartimar', 'Darumaya', 'Shin Mikana', 'Kands', 'Restaurant Depot', 'Kacho', 'Bucho', 'Other'];
  var buyDraft = null;
  function vBuy() {
    if (myLocs().indexOf('Stock Room') < 0 && !D.me.mgr) return go('home');
    var pl = sendPlan(), mem = load('dginv_store') || {};
    if (!buyDraft) {
      buyDraft = { note: '', lines: [] };
      pl.rows.forEach(function (r) { if (r.short > 0) buyDraft.lines.push({ item: r.it.item, qty: Math.ceil(r.short), on: true, why: 'kitchens still short' }); });
      pl.buy.forEach(function (x) { buyDraft.lines.push({ item: x.it.item, qty: Math.ceil(x.need), on: true, why: x.have === null ? 'stock room never counted' : 'stock room has none' }); });
    }
    var bd = buyDraft, cats = {}, ord = catOrder();
    bd.lines.forEach(function (l, i) { var it = item(l.item) || { cat: 'Other', uom: '' }; (cats[it.cat] = cats[it.cat] || []).push(i); });
    var nOn = bd.lines.filter(function (l) { return l.on && +l.qty > 0; }).length;
    var h = '<h1>Buy list</h1><p class="mut">What the kitchens still need after the Stock Room sends what it has (shared LP 50% · Bacoor 30% · Dasma 20% only when it is short). Untick what you won\'t buy, fix amounts, pick a store.</p>' +
      (bd.lines.length ? ord.concat(Object.keys(cats).filter(function (c) { return ord.indexOf(c) < 0; })).filter(function (c) { return cats[c]; }).map(function (c) {
        return '<div class="cat">' + esc(c) + '</div>' + cats[c].map(function (i) { var l = bd.lines[i], it = item(l.item) || { uom: '' }, st = mem[l.item] || '';
          return '<div class="bl' + (l.on ? '' : ' off') + '"><label class="bk"><input type="checkbox" data-bo="' + i + '"' + (l.on ? ' checked' : '') + '><span><b>' + esc(l.item) + '</b><small>' + esc(l.why) + '</small></span></label>' +
            '<div class="row"><div><label for="bq' + i + '">Amount (' + esc(it.uom) + ')</label><input id="bq' + i + '" type="number" inputmode="decimal" min="0" step="any" data-bq="' + i + '" value="' + esc(l.qty) + '"></div>' +
            '<div><label for="bs' + i + '">Store</label><select id="bs' + i + '" data-bs="' + esc(l.item) + '"><option value="">—</option>' + STORES.map(function (x) { return '<option' + (x === st ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select></div></div></div>'; }).join('');
      }).join('') : '<p class="mut">Nothing to buy: the Stock Room can cover every kitchen that is below par.</p>') +
      '<div class="card"><label for="bpick">Add another item</label><div class="pick"><input id="bpick" placeholder="Type to search"></div></div>' +
      '<label for="bnt">Note (optional)</label><input id="bnt" value="' + esc(bd.note) + '" placeholder="e.g. for Friday buying">' +
      '<div id="be" class="err" hidden role="alert"></div><button class="btn p full" id="bgo" style="margin-top:14px"' + (nOn ? '' : ' disabled') + '>Create PO (' + nOn + ' item' + (nOn === 1 ? '' : 's') + ')</button>' +
      '<p class="mut">Needs internet. The PO is saved, posted to the RYW DR Alerts chat, and opens as an A4 page to print or save as PDF.</p><h2>Recent POs</h2><div id="bpl"><p class="mut"><span class="spin"></span> Loading…</p></div>';
    shell(h);
    $$('[data-bo]').forEach(function (c) { c.onchange = function () { bd.lines[+c.dataset.bo].on = c.checked; vBuy(); }; });
    $$('[data-bq]').forEach(function (i) { i.oninput = function () { bd.lines[+i.dataset.bq].qty = i.value; }; });
    $$('[data-bs]').forEach(function (s) { s.onchange = function () { var m = load('dginv_store') || {}; if (s.value) m[s.dataset.bs] = s.value; else delete m[s.dataset.bs]; keep('dginv_store', m); }; });
    $('#bnt').oninput = function () { bd.note = this.value; };
    picker($('#bpick'), function (it) { if (!it) return; if (!bd.lines.some(function (l) { return l.item === it.item; })) bd.lines.push({ item: it.item, qty: '', on: true, why: 'added by hand' }); vBuy(); });
    $('#bgo').onclick = function () {
      var b = this, e = $('#be'), m = load('dginv_store') || {}; e.hidden = true;
      var L = bd.lines.filter(function (l) { return l.on; });
      var bad = L.filter(function (l) { return !(+l.qty > 0); })[0];
      if (bad) { e.textContent = 'Type the amount for ' + bad.item + ', or untick it.'; e.hidden = false; return; }
      if (!navigator.onLine) { e.textContent = 'Creating a PO needs internet.'; e.hidden = false; return; }
      signSheet({ title: 'Sign to create PO', sub: L.length + ' item(s)', loc: 'Stock Room', ok: 'Sign & create PO' }).then(function (sg) { if (!sg) return;
        busy(b, 'Creating PO…');
        api('invPoCreate', { clientId: cid(), lines: L.map(function (l) { return { item: l.item, qty: +l.qty, store: m[l.item] || '' }; }), note: bd.note, sign: sg }).then(function (po) {
          buyDraft = null; toast(po.id + ' created.'); poPrint(po);
        }, function (x) { unbusy(b); e.textContent = /only available in the back office/i.test(x.message) ? 'The server is not updated yet for POs. Ask Jomu to install the latest Inventory.gs.' : x.message; e.hidden = false; });
      });
    };
    if (!navigator.onLine) { $('#bpl').innerHTML = '<p class="mut">Needs internet.</p>'; return; }
    api('invPoList').then(function (list) {
      $('#bpl').innerHTML = list.length ? '<ul class="list">' + list.map(function (p, i) { return '<li><div class="n"><b>' + esc(p.id) + '</b><small>' + esc(fdt(p.time)) + ' · ' + esc(p.by) + ' · ' + p.lines.length + ' item(s)</small></div><button class="btn sm" data-pp="' + i + '">Open</button></li>'; }).join('') + '</ul>' : '<p class="mut">No POs yet.</p>';
      $$('[data-pp]').forEach(function (x) { x.onclick = function () { poPrint(list[+x.dataset.pp]); }; });
    }, function () { $('#bpl').innerHTML = '<p class="mut">Not available yet (server update needed).</p>'; });
  }
  function poPrint(po) {
    var by = {}; po.lines.forEach(function (l) { var k = l.store || 'No store picked'; (by[k] = by[k] || []).push(l); });
    var keys = STORES.filter(function (x) { return by[x]; }).concat(Object.keys(by).filter(function (x) { return STORES.indexOf(x) < 0; }));
    var n = 0, now = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 19);
    var rows = keys.map(function (k) { return '<tr class="cat"><td colspan="6">' + esc(k) + ' · ' + by[k].length + '</td></tr>' + by[k].map(function (l) { n++; return '<tr><td>' + n + '</td><td>' + esc(l.item) + '<br><small>' + esc(l.cat || '') + '</small></td><td class="n"><b>' + esc(Number(l.qty).toLocaleString('en-PH', { maximumFractionDigits: 2 })) + '</b></td><td>' + esc(l.uom) + '</td><td><span class="wb"></span></td><td><span class="wb"></span></td></tr>'; }).join(''); }).join('');
    var txt = fdt(po.date || po.time) + '\n' + po.id + ' · to buy\n\n' + keys.map(function (k) { return k + '\n' + by[k].map(function (l) { return l.item + ': ' + fq(l.qty, l.uom); }).join('\n'); }).join('\n\n');
    root.innerHTML = '<div class="prbar" role="toolbar" aria-label="PO actions"><button type="button" id="pbk">‹ Back</button><button type="button" id="pp">🖨 Print</button><button type="button" id="pd" class="o">⬇ Download PDF</button><button type="button" id="pc" class="o">Copy for GC</button><span>PDF: pick “Save as PDF” in the print window · A4</span></div>' +
      '<article class="prt" aria-label="Purchase order ' + esc(po.id) + '"><header><img src="logo.png" alt="Dandelions Gourmet logo"><div class="co"><b>Dandelions Gourmet</b><span>RYW Ramen · Stock Room (Dasma)</span></div><div class="doc"><h1>PURCHASE ORDER</h1><div class="no">' + esc(po.id) + '</div></div></header>' +
      '<section class="meta"><div><small>Date</small><b>' + esc(fdt(po.date || po.time)) + '</b></div><div><small>Made by</small><b>' + esc(po.by) + '</b></div><div><small>Items</small><b>' + po.lines.length + '</b></div><div><small>Note</small><span>' + esc(po.note || '—') + '</span></div></section>' +
      '<table><colgroup><col style="width:8mm"><col><col style="width:22mm"><col style="width:14mm"><col style="width:26mm"><col style="width:26mm"></colgroup><thead><tr><th>#</th><th>Item</th><th class="n">Qty</th><th>Unit</th><th>Bought qty</th><th>Price</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<p class="hint">After buying, enter the receipt in Stock In. That adds the items to the Stock Room and to PO JOMU REPORTS.</p>' +
      '<footer><span>Dandelions Inventory app · printed ' + esc(fdt(now)) + ' by ' + esc(S.name) + '</span><span>' + esc(po.id) + '</span></footer></article>';
    $('#pbk').onclick = function () { vBuy(); }; $('#pp').onclick = $('#pd').onclick = function () { window.print(); };
    $('#pc').onclick = function () { if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { toast('Copied. Paste it in the GC.'); }); };
    window.scrollTo(0, 0);
  }

  /* ---------- DR calculator ---------- */
  function vCalc() {
    var h = '<h1>DR Calculator</h1><p class="mut">Type how many orders you expect for each menu item. The ingredients to DR are added up below.</p><div id="ml"></div><h2>Ingredients needed</h2><div id="res"></div>' +
      (myLocs().indexOf('Stock Room') >= 0 ? '<label>Make a DR for</label><div class="seg">' + ['LP', 'Bacoor', 'Dasma'].map(function (b) { return '<button type="button" data-mk="' + b + '">' + b + '</button>'; }).join('') + '</div>' : '') +
      '<p><button class="btn red sm" id="clr">Clear all</button></p>';
    shell(h);
    var cat = '', out = '';
    D.recipes.forEach(function (r, i) { if (r.cat !== cat) { cat = r.cat; out += '<div class="cat">' + esc(cat) + '</div>'; } out += '<div class="cnt"><label for="m' + i + '" style="margin:0"><b class="core-n">' + esc(r.menu) + '</b><br><small class="ingt">' + esc(ingText(r)) + '</small></label><input id="m' + i + '" type="number" inputmode="numeric" min="0" step="1" data-m="' + esc(r.menu) + '" value="' + esc(CALC[r.menu] || '') + '"></div>'; });
    $('#ml').innerHTML = out;
    function totals() {
      var t = {}; D.recipes.forEach(function (r) { var n = +CALC[r.menu] || 0; if (!n) return; r.lines.forEach(function (l) { var k = l.item.replace(/\?+$/, '').trim(); t[k] = t[k] || { qty: 0, uom: l.uom }; t[k].qty += n * l.qty; }); });
      return t;
    }
    function draw() {
      var t = totals(), keys = Object.keys(t).sort(function (a, b) { var ia = item(a), ib = item(b); return ((ia && ia.cat) || 'zz').localeCompare((ib && ib.cat) || 'zz') || a.localeCompare(b); }), cat = '', out = '';
      keys.forEach(function (k) { var it = item(k); var c = it ? it.cat : 'Not in item list'; if (c !== cat) { cat = c; out += '<h3>' + esc(c) + '</h3>'; } out += '<p style="margin:4px 0">• ' + esc(it ? it.item : k) + ': <b>' + esc(fq(t[k].qty, t[k].uom)) + '</b></p>'; });
      $('#res').innerHTML = out || '<p class="mut">Nothing yet.</p>';
    }
    $$('[data-m]').forEach(function (i) { i.oninput = function () { CALC[i.dataset.m] = i.value; keep(LS.calc, CALC); draw(); }; });
    draw();
    $('#clr').onclick = function () { if (confirm('Clear all menu quantities?')) { CALC = {}; keep(LS.calc, CALC); vCalc(); } };
    $$('[data-mk]').forEach(function (b) { b.onclick = function () {
      var t = totals(), lines = Object.keys(t).filter(function (k) { return item(k); }).map(function (k) { return { item: item(k).item, qty: Math.ceil(t[k].qty) }; });
      if (!lines.length) { toast('Type some orders first.', 'warn'); return; }
      go('newdr', { to: b.dataset.mk, lines: lines, note: 'From DR Calculator' });
    }; });
  }

  /* ---------- stock in by receipt ---------- */
  function shrink(file, max) {
    return new Promise(function (ok, no) {
      var r = new FileReader(); r.onerror = no; r.onload = function () { var im = new Image(); im.onerror = no; im.onload = function () {
        var s = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); ok(c.toDataURL('image/jpeg', 0.82)); }; im.src = r.result; }; r.readAsDataURL(file);
    });
  }
  function vStockIn() {
    var mgr = D.me.stockIn;
    stockDraft = stockDraft || { photo: '', lines: [], supplier: '', receiptNo: '', total: '' };
    var sd = stockDraft, last = load('dginv_lastmsg');
    var h = '<h1>Stock In</h1>' + (mgr ? (REQ.pending.length ? '<div class="card"><h2 style="margin-top:0">Waiting for your approval (' + REQ.pending.length + ')</h2>' + reqItems(REQ.pending) + '</div>' : '') + '<p class="mut">Adds to the Stock Room, adds rows to PO JOMU REPORTS (APP STOCK IN tab) and saves the receipt photo.</p>'
        : '<p class="warn">Your Stock In goes to Jomu or Kacho for approval. The stock is added only after they approve it.</p>' + (REQ.pending.length || REQ.recent.length ? '<div class="card"><h2 style="margin-top:0">My requests</h2>' + reqItems(REQ.pending.concat(REQ.recent).slice(0, 8)) + '</div>' : '')) +
      '<div class="card"><label for="ph">Receipt photo</label><input id="ph" type="file" accept="image/*" capture="environment" style="min-height:auto">' + (sd.photo ? '<p class="ok">Photo ready.</p><img src="' + sd.photo + '" alt="Receipt photo" style="width:100%;border-radius:10px">' : '') +
      '<p><button class="btn sm" id="rd" type="button"' + (sd.photo ? '' : ' disabled') + '>Read the receipt</button> <span class="mut">needs internet</span></p></div>' +
      '<div class="row"><div><label for="sp">Supplier</label><input id="sp" value="' + esc(sd.supplier) + '" placeholder="e.g. KDR"></div><div><label for="rn">Receipt #</label><input id="rn" value="' + esc(sd.receiptNo) + '"></div></div>' +
      '<div class="card"><h2 style="margin-top:0">Items</h2><p class="mut">Check every line. Fees like parking or gas do not go here.</p>' +
      sd.lines.map(function (l, i) { var it = item(l.item); return '<div style="border-bottom:1px solid #333;padding:8px 0">' + (l.from ? '<small class="mut">Receipt: ' + esc(l.from) + '</small>' : '') +
        '<div class="pick"><label for="si' + i + '" class="sr">Item</label><input id="si' + i + '" data-si="' + i + '" value="' + esc(l.item) + '" placeholder="Item"></div>' + (l.item && !it ? '<p class="warn">Not in the item list. Pick one, or add it in More → Add item.</p>' : '') +
        '<div class="row"><div><label for="sq' + i + '">Qty' + (it ? ' (' + esc(it.uom) + ')' : '') + '</label><input id="sq' + i + '" type="number" inputmode="decimal" step="any" min="0" data-sq="' + i + '" value="' + esc(l.qty) + '"></div><div><label for="sr' + i + '">Unit price ₱</label><input id="sr' + i + '" type="number" inputmode="decimal" step="any" min="0" data-sr="' + i + '" value="' + esc(l.price || '') + '"></div><button type="button" class="x btn red sm" style="flex:0 0 auto;margin-top:34px" data-sx="' + i + '" aria-label="Remove line">×</button></div></div>'; }).join('') +
      '<p><button class="btn sm" id="sadd" type="button">+ Add line</button></p></div>' +
      '<div id="se" class="err" hidden role="alert"></div><button class="btn p full" id="sgo">' + (mgr ? 'Confirm Stock In' : 'Send for approval') + '</button>' +
      (last && mgr ? '<h2>Last Stock In message</h2><div class="copy" id="lm">' + esc(last) + '</div><p><button class="btn sm" id="cp">Copy</button></p>' : '');
    shell(h); bindReqItems();
    $('#ph').onchange = function () { var f = this.files[0]; if (!f) return; shrink(f, 1600).then(function (d) { sd.photo = d; vStockIn(); }, function () { toast('Could not open that photo.', 'err'); }); };
    $('#sp').oninput = function () { sd.supplier = this.value; }; $('#rn').oninput = function () { sd.receiptNo = this.value; };
    $('#rd').onclick = function () {
      var b = this; if (!navigator.onLine) { toast('Reading needs internet. You can type the items yourself.', 'warn'); return; }
      busy(b, 'Reading…');
      api('invReadReceipt', sd.photo).then(function (r) {
        if (!r.read) toast('The photo could not be read. Type the items yourself.', 'warn');
        r.lines.forEach(function (l) { if (!sd.lines.some(function (x) { return x.item === l.item; })) sd.lines.push({ item: l.item, qty: l.qty, price: '', from: l.line }); });
        if (r.read && !r.lines.length) toast('No items matched. Type them yourself.', 'warn'); vStockIn();
      }, function (e) { unbusy(b); toast(e.message, 'err'); });
    };
    $$('[data-si]').forEach(function (i) { picker(i, function (it) { if (it) { sd.lines[+i.dataset.si].item = it.item; vStockIn(); } }); });
    $$('[data-sq]').forEach(function (i) { i.oninput = function () { sd.lines[+i.dataset.sq].qty = i.value; }; });
    $$('[data-sr]').forEach(function (i) { i.oninput = function () { sd.lines[+i.dataset.sr].price = i.value; }; });
    $$('[data-sx]').forEach(function (b) { b.onclick = function () { sd.lines.splice(+b.dataset.sx, 1); vStockIn(); }; });
    $('#sadd').onclick = function () { sd.lines.push({ item: '', qty: '', price: '' }); vStockIn(); };
    if ($('#cp')) $('#cp').onclick = function () { navigator.clipboard && navigator.clipboard.writeText(last).then(function () { toast('Copied.'); }); };
    $('#sgo').onclick = function () {
      var e = $('#se'); e.hidden = true;
      var lines = sd.lines.filter(function (l) { return l.item; }), bad = lines.filter(function (l) { return !item(l.item) || !(+l.qty > 0); })[0];
      if (!lines.length) { e.textContent = 'Add at least one item.'; e.hidden = false; return; }
      if (bad) { e.textContent = item(bad.item) ? 'Type the quantity for ' + bad.item + '.' : bad.item + ' is not in the item list.'; e.hidden = false; return; }
      dupCheck({ types: ['STOCK IN'] }, lines.map(function (l) { return { item: item(l.item).item, qty: +l.qty }; })).then(function (ok) { if (!ok) return;
        signSheet({ title: mgr ? 'Sign to confirm Stock In' : 'Sign to send for approval', loc: 'Stock Room' }).then(function (sg) { if (sg) doSend(sg); }); });
    };
    function doSend(sg) {
      var e = $('#se'), lines = sd.lines.filter(function (l) { return l.item; });
      var f = { sign: sg, supplier: sd.supplier, receiptNo: sd.receiptNo, photo: sd.photo, clientId: cid(), lines: lines.map(function (l) { return { item: item(l.item).item, qty: +l.qty, price: +l.price || 0, from: l.from || '' }; }) };
      var d = new Date(), md = ('0' + (d.getMonth() + 1)).slice(-2) + '/' + ('0' + d.getDate()).slice(-2) + '/' + d.getFullYear();
      var msg = md + '\nStock In\n\n' + f.lines.map(function (l) { var it = item(l.item); return it.item.charAt(0).toUpperCase() + it.item.slice(1) + ' - ' + fq(l.qty, it.uom).replace(' g', 'g').replace(' kg', 'kg').replace(' ml', 'ml').replace(' L', 'L'); }).join('\n');
      if (mgr) {
        keep('dginv_lastmsg', msg);
        f.lines.forEach(function (l) { var k = 'Stock Room|' + l.item; D.stock[k] = n3((D.stock[k] || 0) + l.qty); }); keep(LS.d, D);
      } else {
        REQ.pending.unshift({ id: '(sending) ' + f.clientId.slice(-5), time: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 19), by: sg.name, supplier: f.supplier, receiptNo: f.receiptNo, lines: f.lines, status: 'Pending' }); keep('dginv_req', REQ);
      }
      try { enqueue('invStockIn', [f], (mgr ? 'Stock In ' : 'Stock In request ') + (f.supplier || '')); } catch (x) { e.textContent = x.message; e.hidden = false; return; }
      stockDraft = null; toast(mgr ? 'Stock In saved.' : 'Sent to Jomu / Kacho for approval.'); vStockIn();
    }
  }

  /* ---------- replenish request (all branch staff) ---------- */
  function vAsk(loc) {
    var locs = myLocs().filter(function (l) { return l !== 'Stock Room'; });
    if (!locs.length) { shell('<h1>Request items</h1><p class="mut">Requests are sent by the branches.</p>'); return; }
    loc = loc || load('dginv_askloc') || locs[0]; if (locs.indexOf(loc) < 0) loc = locs[0]; keep('dginv_askloc', loc);
    var dft = askDraft[loc] = askDraft[loc] || {};
    var mine = (INB.requests || []).filter(function (r) { return r.location === loc; }).slice(-15).reverse();
    var h = '<h1>Request items</h1><p class="mut">Type what you have now (current count) and how much you need. The stock room adds it to the next DR for ' + esc(loc) + '.</p>' +
      (locs.length > 1 ? '<div class="seg">' + locs.map(function (l) { return '<button type="button" class="' + bc(l) + '" aria-pressed="' + (l === loc) + '" data-al="' + esc(l) + '">' + esc(l) + '</button>'; }).join('') + '</div>' : '<p><b class="brt' + bc(loc) + '">' + esc(loc) + '</b></p>') +
      '<label for="as">Search</label><input id="as" placeholder="Type to filter items"><div id="al"></div><div id="ae" class="err" hidden role="alert"></div><button class="btn p full" id="asend" style="margin-top:14px">Send request</button>' +
      (mine.length ? '<h2>My branch requests</h2><ul class="list">' + mine.map(function (r) { return '<li><div class="n"><b>' + esc(r.item) + ' · ' + esc(fq(r.request, r.uom)) + '</b><small>' + esc(fdt(r.time)) + ' · has ' + esc(fq(r.current, r.uom)) + ' · by ' + esc(r.by) + (r.drNo ? ' · ' + esc(r.drNo) : '') + '</small></div><span class="pill st-' + (r.status === 'Received' ? 'Complete' : r.status === 'In DR' ? 'Explained' : 'Pending') + '">' + esc(r.status) + '</span></li>'; }).join('') + '</ul>' : '');
    shell(h);
    function sug(it, cur) { var p = it.par[loc] || {}, top = p.full || p.par; if (!top) return ''; var q = top - cur; if (!(q > 0)) return ''; return it.uom === 'g' || it.uom === 'ml' ? Math.ceil(q / 10) * 10 : Math.ceil(q); }
    function count() { var n = Object.keys(dft).filter(function (k) { return +dft[k].request > 0; }).length; $('#asend').textContent = n ? 'Send request (' + n + ')' : 'Send request'; }
    function draw() {
      var q = $('#as').value.trim().toLowerCase(), cat = '', out = '';
      D.items.forEach(function (it, i) {
        if (q && (it.item + ' ' + it.cat).toLowerCase().indexOf(q) < 0) return;
        if (it.cat !== cat) { cat = it.cat; out += '<div class="cat">' + esc(cat) + '</div>'; }
        var s = stockOf(loc, it.item), p = it.par[loc] || {}, v = dft[it.item] || {};
        out += '<div class="ask"><div><b>' + esc(it.item) + '</b><br><small class="mut">system ' + esc(s === null ? '—' : fq(s, it.uom)) + (p.par ? ' · par ' + esc(fq(p.par, it.uom)) : '') + (p.full ? ' · full ' + esc(fq(p.full, it.uom)) : '') + '</small></div>' +
          '<div><label for="ac' + i + '">Current</label><input id="ac' + i + '" type="number" inputmode="decimal" step="any" min="0" data-ac="' + esc(it.item) + '" value="' + esc(v.current !== undefined ? v.current : '') + '" placeholder="' + esc(it.uom) + '"></div>' +
          '<div><label for="ar' + i + '">Request</label><input id="ar' + i + '" type="number" inputmode="decimal" step="any" min="0" data-ar="' + esc(it.item) + '" value="' + esc(v.request !== undefined ? v.request : '') + '" placeholder="' + esc(it.uom) + '"></div></div>';
      });
      $('#al').innerHTML = out || '<p class="mut">No items match.</p>';
      $$('[data-ac]').forEach(function (i) { i.oninput = function () {
        var k = i.dataset.ac, v = dft[k] = dft[k] || {}, it = item(k); v.current = i.value;
        if (!v.typed) { var r = i.value === '' ? '' : sug(it, +i.value); v.request = r; var t = $('[data-ar="' + CSS.escape(k) + '"]'); if (t) t.value = r; }
        if (i.value === '' && !v.typed) delete dft[k]; count();
      }; });
      $$('[data-ar]').forEach(function (i) { i.oninput = function () { var k = i.dataset.ar, v = dft[k] = dft[k] || {}; v.request = i.value; v.typed = i.value !== ''; count(); }; });
      count();
    }
    $('#as').oninput = draw; draw();
    $$('[data-al]').forEach(function (bt) { bt.onclick = function () { vAsk(bt.dataset.al); }; });
    $('#asend').onclick = function () {
      var e = $('#ae'); e.hidden = true;
      var lines = Object.keys(dft).filter(function (k) { return +dft[k].request > 0; }).map(function (k) { return { item: k, current: dft[k].current, request: +dft[k].request }; });
      if (!lines.length) { e.textContent = 'Type the current count and request for at least one item.'; e.hidden = false; return; }
      var bad = lines.filter(function (l) { return l.current === undefined || l.current === '' || +l.current < 0; })[0];
      if (bad) { e.textContent = 'Type the current count for ' + bad.item + '.'; e.hidden = false; return; }
      signSheet({ title: 'Sign to send the request', sub: loc + ' · ' + lines.length + ' item(s)', loc: loc, ok: 'Sign & send' }).then(function (sg) {
        if (!sg) return;
        var f = { location: loc, lines: lines.map(function (l) { return { item: l.item, current: +l.current, request: l.request }; }), clientId: cid(), sign: sg };
        lines.forEach(function (l) { var it = item(l.item) || {}; INB.requests.push({ id: '(sending)', time: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 19), location: loc, item: l.item, uom: it.uom, current: +l.current, request: l.request, by: sg.name, status: 'Requested' }); });
        keep('dginv_inb', INB); enqueue('invReqSubmit', [f], 'Request ' + loc + ' (' + lines.length + ')'); askDraft[loc] = {}; toast('Request sent to the stock room.'); vAsk(loc);
      });
    };
  }

  /* ---------- incident report (IR) with photos ---------- */
  function incPill(st) { return '<span class="pill st-' + (st === 'Approved' ? 'Complete' : st === 'Rejected' ? 'Mismatch' : 'Pending') + '">' + esc(st) + '</span>'; }
  function vInc() {
    var locs = myLocs(), types = INB.types || ['Spoilage', 'Wrong punch', 'Customer complaint', 'Staff fault'];
    var dd = incDraft = incDraft || { location: load('dginv_incloc') || locs[0], type: '', staff: '', lines: [], photos: [], explain: '' };
    if (locs.indexOf(dd.location) < 0) dd.location = locs[0];
    var pend = D.me.mgr ? (INB.incidents || []).filter(function (r) { return r.status === 'Pending'; }) : [];
    var mine = (INB.incidents || []).filter(function (r) { return r.status !== 'Pending' || !D.me.mgr; }).slice(0, 12);
    var list = function (arr) { return '<ul class="list">' + arr.map(function (r) { return '<li class="brl' + bc(r.location) + '"><div class="n"><b>' + esc(r.type) + (r.staff ? ' · ' + esc(r.staff) : '') + '</b><small>' + esc(r.location) + ' · ' + esc(fdt(r.time)) + ' · by ' + esc(r.by) + '</small></div>' + incPill(r.status) + (/^IR-/.test(r.id) ? '<button class="btn sm" data-iv="' + esc(r.id) + '">Open</button>' : '') + '</li>'; }).join('') + '</ul>'; };
    var names = ((D.names && D.names[dd.location]) || []);
    var h = (pend.length ? '<h1>IR to approve</h1>' + list(pend) : '') +
      '<h1>' + (pend.length ? 'New report' : 'Report (IR)') + '</h1><p class="mut">Spoilage, wrong punch, customer complaint or staff fault. A photo is required. Stock changes only after a manager approves.</p>' +
      '<label>Location</label>' + (locs.length > 1 ? '<div class="seg">' + locs.map(function (l) { return '<button type="button" class="' + bc(l) + '" aria-pressed="' + (l === dd.location) + '" data-il="' + esc(l) + '">' + esc(l) + '</button>'; }).join('') + '</div>' : '<p><b class="brt' + bc(dd.location) + '">' + esc(dd.location) + '</b></p>') +
      '<label>Type</label><div class="seg">' + types.map(function (t) { return '<button type="button" aria-pressed="' + (t === dd.type) + '" data-it="' + esc(t) + '">' + esc(t) + '</button>'; }).join('') + '</div>' +
      (dd.type === 'Staff fault' ? '<label for="ist">Staff</label><select id="ist"><option value="">Piliin ang pangalan…</option>' + names.map(function (n) { return '<option' + (n === dd.staff ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select>' : '') +
      '<div class="card"><h2 style="margin-top:0">Items affected</h2><p class="mut">These are removed from ' + esc(dd.location) + ' stock once approved. Leave empty if no stock was used.</p>' +
      dd.lines.map(function (l, i) { var it = item(l.item) || { uom: '' }; return '<div class="ln"><div><b>' + esc(l.item) + '</b><br><small class="mut">' + esc(it.uom) + '</small></div><label class="sr" for="iq' + i + '">Quantity of ' + esc(l.item) + '</label><input id="iq' + i + '" type="number" inputmode="decimal" step="any" min="0" data-iq="' + i + '" value="' + esc(l.qty) + '" placeholder="' + esc(it.uom) + '"><button type="button" class="x" data-ix="' + i + '" aria-label="Remove ' + esc(l.item) + '">×</button></div>'; }).join('') +
      '<label for="ipk">Add item</label><div class="pick"><input id="ipk" placeholder="Type to search, e.g. chashu"></div></div>' +
      '<div class="card"><h2 style="margin-top:0">Photo (kailangan)</h2><div class="row"><label class="btn" for="icam" style="margin:0">📷 Take photo</label><label class="btn" for="iup" style="margin:0">🖼 Upload</label></div>' +
      '<input id="icam" type="file" accept="image/*" capture="environment" class="sr"><input id="iup" type="file" accept="image/*" multiple class="sr">' +
      '<div class="thumbs">' + dd.photos.map(function (ph, i) { return '<div><img src="' + ph + '" alt="Photo ' + (i + 1) + '"><button type="button" class="x" data-ipx="' + i + '" aria-label="Remove photo ' + (i + 1) + '">×</button></div>'; }).join('') + '</div><p class="mut">Up to 4 photos.</p></div>' +
      '<label for="iex">Ipaliwanag (kailangan)</label><textarea id="iex" placeholder="Hal.: 2 orders ng katsudon, mali ang punch, pinalitan ng bago.">' + esc(dd.explain) + '</textarea>' +
      '<div id="ie2" class="err" hidden role="alert"></div><button class="btn p full" id="isend" style="margin-top:14px">Sign &amp; send for approval</button>' +
      (mine.length ? '<h2>' + (D.me.mgr ? 'Recent reports' : 'My reports') + '</h2>' + list(mine) : '');
    shell(h);
    $$('[data-iv]').forEach(function (bt) { bt.onclick = function () { go('incv', bt.dataset.iv); }; });
    $$('[data-il]').forEach(function (bt) { bt.onclick = function () { dd.location = bt.dataset.il; keep('dginv_incloc', dd.location); vInc(); }; });
    $$('[data-it]').forEach(function (bt) { bt.onclick = function () { dd.type = bt.dataset.it; vInc(); }; });
    if ($('#ist')) $('#ist').onchange = function () { dd.staff = this.value; };
    $$('[data-iq]').forEach(function (i) { i.oninput = function () { dd.lines[+i.dataset.iq].qty = i.value; }; });
    $$('[data-ix]').forEach(function (x) { x.onclick = function () { dd.lines.splice(+x.dataset.ix, 1); vInc(); }; });
    picker($('#ipk'), function (it) { if (!it) return; if (dd.lines.some(function (l) { return l.item === it.item; })) return; dd.lines.push({ item: it.item, qty: '' }); vInc(); setTimeout(function () { var q = $('#iq' + (dd.lines.length - 1)); q && q.focus(); }, 50); });
    function addFiles(files) {
      var fs = Array.prototype.slice.call(files || []).slice(0, 4 - dd.photos.length); if (!fs.length) { toast('Up to 4 photos only.', 'warn'); return; }
      Promise.all(fs.map(function (f) { return shrink(f, 1280); })).then(function (arr) { dd.photos = dd.photos.concat(arr).slice(0, 4); vInc(); }, function () { toast('Could not open that photo.', 'err'); });
    }
    $('#icam').onchange = function () { addFiles(this.files); }; $('#iup').onchange = function () { addFiles(this.files); };
    $$('[data-ipx]').forEach(function (x) { x.onclick = function () { dd.photos.splice(+x.dataset.ipx, 1); vInc(); }; });
    $('#iex').oninput = function () { dd.explain = this.value; };
    $('#isend').onclick = function () {
      var e = $('#ie2'), err = ''; e.hidden = true;
      if (!dd.type) err = 'Pick the type of report.'; else if (dd.type === 'Staff fault' && !dd.staff) err = 'Pick the staff name.';
      else if (dd.lines.some(function (l) { return !(+l.qty > 0); })) err = 'Type the quantity for every item, or remove it.';
      else if (!dd.photos.length) err = 'Kailangan ng litrato (photo) bilang patunay.'; else if (!dd.explain.trim()) err = 'Kailangang punan ang paliwanag.';
      if (err) { e.textContent = err; e.hidden = false; return; }
      signSheet({ title: 'Sign the IR', sub: dd.type + ' · ' + dd.location, loc: dd.location, ok: 'Sign & send' }).then(function (sg) {
        if (!sg) return;
        var f = { location: dd.location, type: dd.type, staff: dd.staff, lines: dd.lines.map(function (l) { return { item: l.item, qty: +l.qty }; }), explain: dd.explain.trim(), photos: dd.photos, clientId: cid(), sign: sg };
        try { enqueue('invIncSubmit', [f], 'IR ' + dd.type + ' ' + dd.location); } catch (x) { e.textContent = x.message; e.hidden = false; return; }
        INB.incidents.unshift({ id: '(sending)', time: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 19), location: f.location, type: f.type, staff: f.staff, lines: f.lines, explain: f.explain, photos: [], by: sg.name, status: 'Pending' });
        keep('dginv_inb', INB); incDraft = null; toast('IR sent for approval.'); vInc();
      });
    };
  }
  function vIncV(id) {
    var r = (INB.incidents || []).filter(function (x) { return x.id === id; })[0]; if (!r) return go('inc');
    var can = D.me.mgr && r.status === 'Pending';
    var h = '<h1>' + esc(r.id) + '</h1><p>' + incPill(r.status) + ' <b class="brt' + bc(r.location) + '">' + esc(r.location) + '</b></p>' +
      '<p class="mut"><b style="color:#fff">' + esc(r.type) + (r.staff ? ' · ' + esc(r.staff) : '') + '</b><br>Reported by ' + esc(r.by) + ' · ' + esc(fdt(r.time)) + (r.decidedBy ? '<br>' + esc(r.status) + ' by ' + esc(r.decidedBy) + ' · ' + esc(fdt(r.decidedAt)) : '') + (r.note ? '<br>Note: ' + esc(r.note) : '') + '</p>' +
      '<div class="card"><h2 style="margin-top:0">Paliwanag</h2><p>' + esc(r.explain) + '</p></div>' +
      '<div class="card"><h2 style="margin-top:0">Items</h2>' + (r.lines.length ? '<ul class="list">' + r.lines.map(function (l) { return '<li><div class="n"><b>' + esc(l.item) + '</b><small>stock now ' + esc(stockOf(r.location, l.item) === null ? '—' : fq(stockOf(r.location, l.item), l.uom)) + '</small></div><span class="q low">−' + esc(fq(l.qty, l.uom)) + '</span></li>'; }).join('') + '</ul>' : '<p class="mut">No stock items.</p>') + '</div>' +
      '<div class="card"><h2 style="margin-top:0">Photos</h2><div class="row">' + (r.photos || []).map(function (u, i) { return '<a class="btn sm" href="' + esc(u) + '" target="_blank" rel="noopener">Open photo ' + (i + 1) + '</a>'; }).join('') + '</div></div>' +
      (can ? '<div id="ive" class="err" hidden role="alert"></div><button class="btn p full" id="iok">Approve' + (r.lines.length ? ' and update stock' : '') + '</button><button class="btn red full" id="ino" style="margin-top:10px">Reject</button><p class="mut">Needs internet.</p>' : '');
    shell(h);
    if (!can) return;
    function decide(ok) {
      var e = $('#ive'); e.hidden = true; if (!navigator.onLine) { e.textContent = 'Needs internet.'; e.hidden = false; return; }
      var note = ''; if (!ok) { note = prompt('Why reject? (the employee will see this)') || ''; if (!note.trim()) return; }
      var bt = ok ? $('#iok') : $('#ino');
      signSheet({ title: 'Sign to ' + (ok ? 'approve ' : 'reject ') + r.id, loc: r.location, ok: ok ? 'Sign & approve' : 'Sign & reject' }).then(function (sg) { if (!sg) return; busy(bt, ok ? 'Approving…' : 'Rejecting…');
        api('invIncDecide', r.id, ok, { note: note, sign: sg }).then(function () { toast(ok ? 'IR approved.' + (r.lines.length ? ' Stock updated.' : '') : 'IR rejected.'); refresh(true).then(function () { go('inc'); }); }, function (x) { unbusy(bt); e.textContent = x.message; e.hidden = false; }); });
    }
    $('#iok').onclick = function () { decide(true); }; $('#ino').onclick = function () { decide(false); };
  }

  /* ---------- more ---------- */
  /* ---------- company devices (managers) ---------- */
  function vDevices() { shell('<div id="devbox"></div>'); CDEV.admin($('#devbox'), api, toast); }

  function vMore() {
    var cats = []; D.items.forEach(function (i) { if (cats.indexOf(i.cat) < 0) cats.push(i.cat); });
    var h = '<h1>More</h1><div class="card"><button class="btn full" data-go="calc">DR Calculator (menu → ingredients)</button>' +
      (myLocs().indexOf('Stock Room') >= 0 ? '<button class="btn full" data-go="prod" style="margin-top:10px">🍳 Production (raw used → yield)</button><button class="btn full" data-go="buy" style="margin-top:10px">🛒 Buy list / PO</button>' : '') + '</div>';
    if (D.me.mgr) h += '<div class="card"><button class="btn full" data-go="devices">📱 Company devices (approve / remove phones)</button></div>';
    if (D.me.addItem) h += '<div class="card"><h2 style="margin-top:0">Add item</h2><label for="an">Item name</label><input id="an" placeholder="e.g. Gochujang">' +
      '<label for="ac">Category</label><select id="ac"><option value="">Pick…</option>' + cats.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<div class="row"><div><label for="au">Unit</label><select id="au"><option value="">Pick…</option>' + ['g', 'ml', 'pcs', 'pack', 'bottle', 'can', 'sachet', 'roll', 'ream', 'order', 'batch'].map(function (u) { return '<option>' + u + '</option>'; }).join('') + '</select></div>' +
      '<div><label for="ap">Unit per pack</label><input id="ap" type="number" inputmode="decimal" step="any" min="0" placeholder="e.g. 500"></div></div><p class="mut" id="apx">Example: 1 pack = 500 g</p>' +
      '<div id="ae" class="err" hidden role="alert"></div><button class="btn p full" id="aadd">Add item</button><p class="mut">Needs internet.</p></div>';
    var bad = Q.filter(function (j) { return j.err; });
    h += '<div class="card"><h2 style="margin-top:0">Waiting on this phone</h2>' + (Q.length ? '<ul class="list">' + Q.map(function (j) { return '<li><div class="n"><b>' + esc(j.label) + '</b><small>' + esc(new Date(j.at).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) + (j.err ? ' · <span class="low">Not accepted: ' + esc(j.err) + '</span>' : ' · waiting') + '</small></div>' + (j.err ? '<button class="btn sm red" data-qx="' + j.id + '">Remove</button>' : '') + '</li>'; }).join('') + '</ul>' : '<p class="mut">Nothing waiting. Everything is sent.</p>') +
      (Q.length ? '<button class="btn sm" id="qs">Send now</button>' : '') + '</div>' +
      '<div class="card"><button class="btn full" id="rf">Reload items and stock</button><p class="mut">Data from ' + esc(fdt(D.at)) + ' · app v' + VER + '</p><button class="btn red full" id="lo" style="margin-top:10px">Log out</button></div>';
    shell(h); $$('[data-go]').forEach(function (b) { b.onclick = function () { go(b.dataset.go); }; });
    if ($('#ap')) $('#ap').oninput = $('#au').onchange = function () { $('#apx').textContent = 'Example: 1 pack = ' + ($('#ap').value || 500) + ' ' + ($('#au').value || 'g'); };
    if ($('#aadd')) $('#aadd').onclick = function () {
      var b = this, e = $('#ae'); e.hidden = true;
      var f = { name: $('#an').value.trim(), category: $('#ac').value, uom: $('#au').value, perPack: $('#ap').value };
      if (!f.name || !f.category || !f.uom) { e.textContent = 'Fill in the item name, category and unit.'; e.hidden = false; return; }
      if (item(f.name)) { e.textContent = f.name + ' is already in the list.'; e.hidden = false; return; }
      busy(b, 'Adding…'); api('invAddItem', f).then(function (r) { D.items.push(r.item); keep(LS.d, D); toast(f.name + ' added.'); vMore(); }, function (x) { unbusy(b); e.textContent = x.message; e.hidden = false; });
    };
    $$('[data-qx]').forEach(function (b) { b.onclick = function () { if (confirm('Remove this saved action? It will not be sent.')) { Q = Q.filter(function (j) { return j.id !== b.dataset.qx; }); keep(LS.q, Q); vMore(); } }; });
    if ($('#qs')) $('#qs').onclick = function () { Q.forEach(function (j) { j.err = ''; }); keep(LS.q, Q); flush(); };
    $('#rf').onclick = function () { var b = this; busy(b, 'Loading…'); refresh(); };
    $('#lo').onclick = function () { if (Q.length && !confirm(Q.length + ' action(s) are still waiting on this phone. Log out anyway? They stay saved and send after the next login.')) return; if (S) call('logout', [S.token]).catch(function () {}); S = null; keep(LS.s, null); D = null; keep(LS.d, null); REQ = { pending: [], recent: [] }; keep('dginv_req', null); render(); };
  }

  /* ---------- start ---------- */
  var qp = new URLSearchParams(location.search);
  if (qp.get('dr')) { view = 'dr'; DEEP = qp.get('dr'); history.replaceState(null, '', location.pathname); }
  /* Company phones only (Jomu, Dec 5, 2026): the phone must be approved by a manager before the login screen shows. */
  var DEVBLK = false;
  function startApp() { DEVBLK = false; render(); if (S && navigator.onLine) { flush(); refresh(true).then(function () { if (view === 'home') render(); }); } }
  function devGate(msg) { DEVBLK = true; CDEV.gate({ app: 'DR', root: root, msg: msg || '', call: call, onOk: function () { startApp(); } }); }
  function devBlocked(e) { if (S) call('logout', [S.token]).catch(function () {}); S = null; keep(LS.s, null); devGate(CDEV.blockedText(e)); }
  CDEV.init().then(function () { devGate(''); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
})();
