/* Little Wins – front end. Talks to the Apps Script web app behind your Google Sheet. */
(function () {
  'use strict';

  /* ---------- Storage ---------- */
  var LS = {
    get: function (k, d) { try { var v = localStorage.getItem('lw.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('lw.' + k, JSON.stringify(v)); } catch (e) {} }
  };
  var config = LS.get('config', { url: '', key: '' });
  var data = LS.get('data', null);
  var queue = LS.get('queue', []);
  var ui = { money: false, big: false, bigCat: 'Family', prompt: Math.floor(Math.random() * 8), filter: 'All', lookback: 0, draft: null, jdraft: null, busy: false };

  /* ---------- Dates ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function dnum(s) { var p = String(s).split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000; }
  function fromNum(n) { var d = new Date(n * 86400000); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function nice(s) { var p = s.split('-'); var d = new Date(+p[0], +p[1] - 1, +p[2]); return DAY[d.getDay()] + ' ' + (+p[2]) + ' ' + MON[+p[1] - 1]; }
  function today() { return ymd(new Date()); }

  /* ---------- Helpers ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function fmt(n) { return Math.round(n).toLocaleString('en-GB'); }
  function k(n) { n = Math.abs(n); return n >= 1000000 ? (n / 1000000).toFixed(1).replace(/\.0$/, '') + 'M' : n >= 1000 ? Math.round(n / 1000) + 'k' : String(Math.round(n)); }
  function gbp(n) { return '£' + fmt(n); }
  function yes(v) { return v === true || v === 'TRUE' || v === 'true'; }
  function pct(a, b) { return b > 0 ? Math.max(0, Math.min(100, Math.round(a / b * 100))) : 0; }
  function $(sel) { return document.querySelector(sel); }
  function toast(msg) {
    var t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, 2600);
  }

  /* ---------- API ---------- */
  function call(action, payload) {
    return fetch(config.url, { method: 'POST', body: JSON.stringify({ key: config.key, action: action, payload: payload || {} }) })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (!j.ok) throw new Error(j.error || 'Something went wrong'); return j; });
  }
  function load() {
    if (!config.url) return Promise.resolve();
    return call('get').then(function (j) { data = j.data; LS.set('data', data); });
  }
  function write(action, payload) {
    if (!navigator.onLine) { queue.push([action, payload]); LS.set('queue', queue); return Promise.resolve('queued'); }
    return call(action, payload).then(function (j) { data = j.data; LS.set('data', data); return 'ok'; })
      .catch(function (e) {
        if (/key|API_KEY|Unknown|Bad|Missing|Not found/.test(e.message)) throw e;
        queue.push([action, payload]); LS.set('queue', queue); return 'queued';
      });
  }
  function flush() {
    if (!queue.length || !navigator.onLine || !config.url) return Promise.resolve();
    var item = queue[0];
    return call(item[0], item[1]).then(function (j) {
      queue.shift(); LS.set('queue', queue); data = j.data; LS.set('data', data); return flush();
    }).catch(function () {});
  }
  window.addEventListener('online', function () { flush().then(render); });

  /* ---------- Derived numbers ---------- */
  function S(key, d) { return data && data.Settings && data.Settings[key] !== undefined && data.Settings[key] !== '' ? data.Settings[key] : d; }
  function calc() {
    var t = today();
    var year = +S('year', new Date().getFullYear());
    var yStart = year + '-01-01', yEnd = year + '-12-31';
    var daysInYear = dnum(yEnd) - dnum(yStart) + 1;
    var dayIdx = Math.max(0, Math.min(daysInYear, dnum(t) - dnum(yStart) + 1));
    var frac = dayIdx / daysInYear;
    var checks = (data && data.Checkins || []).slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var byDate = {}; checks.forEach(function (c) { byDate[c.date] = c; });
    var inYear = checks.filter(function (c) { return c.date >= yStart && c.date <= yEnd; });

    var steps = inYear.reduce(function (s, c) { return s + num(c.steps); }, 0);
    var gym = inYear.filter(function (c) { return yes(c.gym); }).length;
    var socialDays = inYear.filter(function (c) { return c.socialMin !== ''; });
    var socialAvg = socialDays.length ? socialDays.reduce(function (s, c) { return s + num(c.socialMin); }, 0) / socialDays.length : 0;
    var limit = +S('socialLimit', 20);
    var socialOk = socialDays.filter(function (c) { return num(c.socialMin) <= limit; }).length;

    function streak(field, startKey) {
      var start = S(startKey, yStart);
      var slips = checks.filter(function (c) { return c.date >= start && !yes(c[field]); });
      var restarted = null;
      if (slips.length) { restarted = fromNum(dnum(slips[slips.length - 1].date) + 1); start = restarted; }
      return { days: Math.max(0, dnum(t) - dnum(start) + 1), restarted: restarted, start: start };
    }
    var nic = streak('nicotineFree', 'nicotineStart');
    var alc = streak('alcoholFree', 'alcoholStart');

    // Check-in streak: consecutive days with a check-in, ending today (or yesterday if today not done yet)
    var cs = 0, cur = dnum(t);
    if (!byDate[t]) cur -= 1;
    while (byDate[fromNum(cur)]) { cs++; cur--; }

    var books = (data && data.Books || []).slice().sort(function (a, b) { return num(a.order) - num(b.order); });
    var booksDone = books.filter(function (b) { return yes(b.done); }).length;
    var reading = books.filter(function (b) { return !yes(b.done); })[0];

    var dn = (data && data.DateNights || []).slice().sort(function (a, b) { return num(a.month) - num(b.month); });
    var thisMonth = +t.slice(5, 7), thisYear = +t.slice(0, 4);
    var monthsGone = thisYear < year ? 0 : thisYear > year ? 12 : thisMonth;
    var dnDone = dn.filter(function (d) { return yes(d.done); }).length;
    var dnMissed = dn.filter(function (d) { return num(d.month) < monthsGone && !yes(d.done); }).length;

    var money = (data && data.Money || []).slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var lastMoney = money[money.length - 1] || null;
    var monthsLeft = Math.max(1, 12 - (thisYear === year ? thisMonth - 1 : thisYear < year ? 0 : 12));

    return {
      t: t, year: year, yStart: yStart, daysInYear: daysInYear, dayIdx: dayIdx, frac: frac, started: t >= yStart,
      byDate: byDate, inYear: inYear, steps: steps, gym: gym, socialAvg: socialAvg, socialDays: socialDays.length, socialOk: socialOk, limit: limit,
      nic: nic, alc: alc, checkStreak: cs, books: books, booksDone: booksDone, reading: reading,
      dn: dn, dnDone: dnDone, dnMissed: dnMissed, monthsGone: monthsGone, money: money, lastMoney: lastMoney, monthsLeft: monthsLeft,
      stepsTarget: +S('stepsTarget', 5000000), gymTarget: +S('gymTarget', 230), booksTarget: +S('booksTarget', 10),
      nicTarget: +S('nicotineTarget', 460), alcTarget: +S('alcoholTarget', 580), savingsTarget: +S('savingsTarget', 3000)
    };
  }

  /* ---------- Views ---------- */
  var PROMPTS = ['Someone who helped you today', 'Something the kids said or did', 'A small win at work', 'A moment with Sav',
    'Something you usually take for granted', 'Something your body did well', 'Something that made you laugh', 'A bit of progress you made'];

  function header(eyebrow, title, right) {
    return '<header class="top"><div><div class="eyebrow">' + eyebrow + '</div><h1>' + title + '</h1></div>' + (right || '') + '</header>';
  }

  function viewSetup() {
    return header('Setup', 'Connect your Sheet') +
      '<main><div class="card"><p class="sub" style="margin-top:0">Paste the web app URL from Apps Script (Deploy → Manage deployments) and the secret key you set as the API_KEY script property. They are stored only on this device.</p>' +
      '<label class="mini-label">Apps Script web app URL<input class="field" id="cfg-url" type="url" autocomplete="off" placeholder="https://script.google.com/macros/s/…/exec" value="' + esc(config.url) + '"></label>' +
      '<label class="mini-label" style="margin-top:12px">Secret key<input class="field" id="cfg-key" type="password" autocomplete="off" value="' + esc(config.key) + '"></label>' +
      '<p id="cfg-msg" class="sub" role="status"></p></div>' +
      '<button class="cta" data-act="save-config">Connect</button>' +
      (data ? '<a class="link-btn" href="#today" style="align-self:center">Cancel</a>' : '') + '</main>';
  }

  function viewToday(c) {
    var d = ui.draft || (function () {
      var e = c.byDate[c.t];
      return e ? { steps: e.steps, gym: yes(e.gym), nicotineFree: yes(e.nicotineFree), alcoholFree: yes(e.alcoholFree), socialMin: num(e.socialMin), pages: num(e.pages), existing: true }
        : { steps: '', gym: false, nicotineFree: true, alcoholFree: true, socialMin: 0, pages: 0, existing: false };
    })();
    ui.draft = d;
    var eyebrow = c.started ? nice(c.t) + ' · Day ' + c.dayIdx + ' of ' + c.daysInYear : nice(c.t) + ' · ' + (dnum(c.yStart) - dnum(c.t)) + ' days to ' + c.year;
    var chip = '<div class="chip"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#FFB547" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5 .3 2 1.5 3 2.5 3 0-3-1-5 0-8z"/></svg>' + c.checkStreak + '-day streak</div>';
    var dailyPace = Math.round(c.stepsTarget / c.daysInYear);
    var stepsToday = num(d.steps);
    var toggles = [['gym', 'Gym session', c.gym + ' of ' + c.gymTarget + ' this year'],
      ['nicotineFree', 'Nicotine-free', 'Day ' + c.nic.days + ' of ' + c.nicTarget],
      ['alcoholFree', 'Alcohol-free', 'Day ' + c.alc.days + ' of ' + c.alcTarget]];
    var lm = c.lastMoney;
    var moneyOpen = ui.money ? '<div class="open grid3">' +
      ['savings:Savings', 'creditCard:Credit card', 'flex:Flex'].map(function (p) {
        var kk = p.split(':');
        return '<label class="mini-label">' + kk[1] + '<input class="field" type="number" inputmode="decimal" min="0" step="0.01" id="m-' + kk[0] + '" placeholder="' + (lm && lm[kk[0]] !== '' ? gbp(num(lm[kk[0]])) : '£') + '"></label>';
      }).join('') + '</div><div class="sub" style="margin-top:8px">Leave any blank to keep the last figure.</div>' : '';

    return header(eyebrow, 'Today’s check-in', chip) +
      '<main class="split"><div class="col">' +
      (queue.length ? '<div class="banner">' + queue.length + ' change' + (queue.length > 1 ? 's' : '') + ' waiting to sync – they will send when you are back online.</div>' : '') +
      '<section class="card"><label class="row"><span class="label">Steps today</span><input class="field steps-input" id="steps" type="number" inputmode="numeric" min="0" placeholder="0" value="' + esc(d.steps) + '"></label>' +
      '<div class="bar" style="margin-top:12px"><div id="steps-bar" style="width:' + pct(stepsToday, dailyPace) + '%"></div></div>' +
      '<div class="sub" style="margin-top:8px">Daily pace ' + fmt(dailyPace) + ' · year total ' + fmt(c.steps) + ' of ' + fmt(c.stepsTarget) + '</div></section>' +
      '<section class="card tight">' + toggles.map(function (tg) {
        var on = d[tg[0]];
        return '<div class="toggle-row"><div><div style="font-size:15px;font-weight:600">' + tg[1] + '</div><div class="sub" style="margin-top:2px">' + tg[2] + '</div></div>' +
          '<button class="pill' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="flip" data-f="' + tg[0] + '">' + (on ? 'Yes' : 'Not yet') + '</button></div>';
      }).join('') + '</section></div><div class="col">' +
      '<div class="grid2"><section class="card" style="padding:14px"><label class="label" for="socialMin">Social media (min)</label>' +
      '<input class="field num-input' + (d.socialMin > c.limit ? ' over' : '') + '" id="socialMin" data-d="socialMin" type="number" inputmode="numeric" min="0" placeholder="0" value="' + (d.socialMin || '') + '">' +
      '<div class="sub" id="social-sub">Limit ' + c.limit + ' min</div></section>' +
      '<section class="card" style="padding:14px"><label class="label" for="pages">Pages read</label>' +
      '<input class="field num-input" id="pages" data-d="pages" type="number" inputmode="numeric" min="0" placeholder="0" value="' + (d.pages || '') + '">' +
      '<div class="sub" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(c.reading ? c.reading.title : 'All books read!') + '</div></section></div>' +
      '<section class="opt money"><div class="head"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#7FC8FF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h3"/></svg>' +
      '<div style="flex:1"><div class="title">Update balances?</div><div class="sub">' + (lm ? 'Last updated ' + nice(lm.date) : 'Not set yet') + '</div></div>' +
      '<button class="small-btn' + (ui.money ? ' on' : '') + '" aria-expanded="' + ui.money + '" data-act="money">' + (ui.money ? 'Close' : 'Update') + '</button></div>' + moneyOpen + '</section>' +
      '<button class="cta" data-act="save-today"' + (ui.busy ? ' disabled' : '') + '>' + (ui.busy ? 'Saving…' : d.existing ? 'Update · then three good things' : 'Save · then three good things') + '</button>' +
      '</div></main>';
  }

  function viewJournal(c) {
    var j = ui.jdraft || (function () {
      var e = (data.Journal || []).filter(function (x) { return x.date === c.t; })[0] || {};
      return { good1: e.good1 || '', why1: e.why1 || '', good2: e.good2 || '', why2: e.why2 || '', good3: e.good3 || '', why3: e.why3 || '', bigTitle: '' };
    })();
    ui.jdraft = j;
    var hints = [['e.g. Sav made me a coffee', 'e.g. she noticed I was stressed'], ['One moment, not “my family”', 'What or who made it happen?'], ['Small counts', 'Because…']];
    var entries = [1, 2, 3].map(function (i) {
      return '<section class="card entry" style="padding:12px 14px"><div class="n" aria-hidden="true">' + i + '</div><div class="fields">' +
        '<label>What went well?<input class="field" data-j="good' + i + '" maxlength="300" placeholder="' + esc(hints[i - 1][0]) + '" value="' + esc(j['good' + i]) + '"></label>' +
        '<label>Why did it happen?<input class="field" data-j="why' + i + '" maxlength="300" placeholder="' + esc(hints[i - 1][1]) + '" value="' + esc(j['why' + i]) + '"></label></div></section>';
    }).join('');
    var big = '<section class="opt big"><div class="head"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFB547" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>' +
      '<span class="title">Anything big happen today?</span><button class="small-btn' + (ui.big ? ' on' : '') + '" aria-pressed="' + ui.big + '" data-act="big">' + (ui.big ? 'Marked' : 'Mark it') + '</button></div>' +
      (ui.big ? '<div class="open"><input class="field" data-j="bigTitle" maxlength="200" aria-label="What happened?" placeholder="e.g. Inertia 2: DE V1.0 went live" value="' + esc(j.bigTitle) + '">' +
        '<div class="cats" role="group" aria-label="Category">' + ['Family', 'Goals', 'Work', 'Other'].map(function (ct) {
          return '<button class="cat' + (ui.bigCat === ct ? ' on' : '') + '" aria-pressed="' + (ui.bigCat === ct) + '" data-act="cat" data-c="' + ct + '">' + ct + '</button>';
        }).join('') + '</div></div>' : '') + '</section>';
    return header(nice(c.t) + ' · Optional', 'Three good things', '<a class="link-btn" href="#today">Skip</a>') +
      '<main><div class="prompt"><div style="flex:1"><div class="k">Tonight’s prompt</div><div style="font-size:15px;font-weight:600;margin-top:2px">' + esc(PROMPTS[ui.prompt % PROMPTS.length]) + '</div></div>' +
      '<button class="icon-btn" aria-label="Show a different prompt" data-act="shuffle"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg></button></div>' +
      entries + big + '<button class="cta" data-act="save-journal"' + (ui.busy ? ' disabled' : '') + '>' + (ui.busy ? 'Saving…' : 'Save journal') + '</button></main>';
  }

  function viewProgress(c) {
    var rows = [];
    function pace(name, have, target, unit) {
      var expected = target * c.frac, diff = have - expected;
      var st = !c.started ? 'Starts 1 Jan' : Math.abs(diff) < Math.max(1, target * 0.005) ? 'On track' : diff > 0 ? 'Ahead by ' + k(diff) : 'Behind by ' + k(diff);
      rows.push({ name: name, val: (unit === 'big' ? fmt(have) + ' / ' + k(target) : fmt(have) + ' / ' + fmt(target)), pct: pct(have, target), st: st, warn: c.started && diff < 0 && st.indexOf('Behind') === 0 });
    }
    pace('Steps', c.steps, c.stepsTarget, 'big');
    pace('Gym sessions', c.gym, c.gymTarget);
    rows.push({ name: 'No nicotine', val: c.nic.days + ' / ' + c.nicTarget + ' days', pct: pct(c.nic.days, c.nicTarget), st: c.nic.restarted ? 'Restarted ' + nice(c.nic.restarted).slice(4) : 'Unbroken', warn: !!c.nic.restarted });
    rows.push({ name: 'No alcohol', val: c.alc.days + ' / ' + c.alcTarget + ' days', pct: pct(c.alc.days, c.alcTarget), st: c.alc.restarted ? 'Restarted ' + nice(c.alc.restarted).slice(4) : 'Unbroken', warn: !!c.alc.restarted });
    rows.push({ name: 'Social media', val: c.socialDays ? 'Avg ' + Math.round(c.socialAvg) + ' min/day' : 'No days logged', pct: pct(c.socialOk, c.socialDays), st: !c.socialDays ? '–' : c.socialAvg <= c.limit ? 'Under limit' : 'Over limit', warn: c.socialAvg > c.limit });
    pace('Books', c.booksDone, c.booksTarget);
    rows.push({ name: 'Date nights', val: c.dnDone + ' / 12 months', pct: pct(c.dnDone, 12), st: c.dnMissed ? 'Missed ' + c.dnMissed : c.started ? 'Every month' : 'Starts Jan', warn: c.dnMissed > 0 });

    var isSunday = new Date().getDay() === 0;
    var top;
    var goodies = [];
    (data.Journal || []).forEach(function (j) { [1, 2, 3].forEach(function (i) { if (j['good' + i]) goodies.push({ date: j.date, what: j['good' + i], why: j['why' + i] }); }); });
    if (isSunday && goodies.length) {
      var picks = [], n = goodies.length;
      for (var i = 0; i < Math.min(2, n); i++) picks.push(goodies[(ui.lookback * 2 + i) * 7919 % n]);
      top = '<section class="lookback"><div class="row"><span style="font-size:13px;color:var(--lime);font-weight:600">Sunday look-back</span>' +
        (n > 2 ? '<button class="small-btn" style="background:#2A3320;color:var(--lime)" data-act="lookback">Show others</button>' : '') + '</div>' +
        picks.map(function (p) {
          return '<div class="item"><div style="font-size:11px;color:var(--muted);font-weight:600;letter-spacing:.04em">' + esc(nice(p.date).toUpperCase()) + '</div>' +
            '<div style="font-size:14px;font-weight:600;margin-top:2px">' + esc(p.what) + '</div>' + (p.why ? '<div class="sub" style="margin-top:1px">Because ' + esc(p.why) + '</div>' : '') + '</div>';
        }).join('') + '</section>';
    } else {
      var cells = '', start = dnum(c.t) - 62, done = 0;
      for (var d = start; d <= dnum(c.t); d++) {
        var s = fromNum(d), has = !!c.byDate[s];
        if (has) done++;
        cells += '<div class="' + (has ? 'y' : s < c.yStart ? '' : 'p') + (s === c.t ? ' t' : '') + '" title="' + s + '"></div>';
      }
      top = '<section class="card" style="padding:14px 16px"><div class="row label"><span>Last 9 weeks</span><span>' + done + ' of 63 days checked in</span></div><div class="heat" aria-hidden="true">' + cells + '</div></section>';
    }
    var onTrack = rows.filter(function (r) { return !r.warn; }).length;
    var lm = c.lastMoney || {};
    function mcard(label, key, target) {
      var v = lm[key] !== undefined && lm[key] !== '' ? num(lm[key]) : null;
      var sub;
      if (v === null) sub = 'not set';
      else if (key === 'savings') { var need = Math.max(0, target - v); sub = need ? 'of ' + gbp(target) + ' · ' + gbp(need / c.monthsLeft) + '/mo' : 'Target hit!'; }
      else sub = v > 0 ? gbp(v / c.monthsLeft) + '/mo to £0' : 'Cleared!';
      return '<div class="mcard"><div class="sub">' + label + '</div><div class="v">' + (v === null ? '–' : gbp(v)) + '</div><div class="s">' + sub + '</div></div>';
    }
    return header(c.year + ' · ' + Math.round(c.frac * 100) + '% of the year gone', 'On track for ' + onTrack + ' of ' + rows.length,
      '<a href="#review" style="font-size:13px;font-weight:600;color:var(--amber);text-decoration:none;padding:6px 0">Year in review ›</a>') +
      '<main class="split"><div class="col">' + top +
      '<section class="grid3" aria-label="Money">' + mcard('Savings', 'savings', c.savingsTarget) + mcard('Credit card', 'creditCard') + mcard('Flex', 'flex') + '</section></div>' +
      '<div class="col"><section class="card tight">' + rows.map(function (r) {
        return '<div class="prow"><div class="top"><span class="name">' + r.name + '</span><span class="st' + (r.warn ? ' warn' : '') + '">' + esc(r.st) + '</span></div>' +
          '<div class="bot"><div class="bar thin' + (r.warn ? ' warn' : '') + '"><div style="width:' + r.pct + '%"></div></div><span class="val">' + r.val + '</span></div></div>';
      }).join('') + '</section></div></main>';
  }

  function viewGoals(c) {
    var ms = (data.Milestones || []);
    var mHtml = ms.map(function (m) {
      var on = yes(m.done);
      return '<button class="check' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="milestone" data-id="' + esc(m.id) + '"><span class="box" aria-hidden="true">' + (on ? '✓' : '') + '</span><span class="t">' + esc(m.title) + '</span><span class="tag">' + esc(m.tag) + '</span></button>';
    }).join('');
    var months = c.dn.map(function (d) {
      var on = yes(d.done), m = num(d.month);
      return '<button class="month' + (on ? ' on' : '') + (m < c.monthsGone ? ' past' : '') + '" aria-pressed="' + on + '" data-act="datenight" data-m="' + m + '">' + MON[m - 1] + '</button>';
    }).join('');
    var bHtml = c.books.map(function (b) {
      var on = yes(b.done), isReading = c.reading && c.reading.order === b.order;
      return '<button class="check book' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="book" data-id="' + esc(b.order) + '"><span class="box" aria-hidden="true">' + (on ? '✓' : '') + '</span>' +
        '<span class="t"><b>' + esc(b.title) + '</b> · ' + esc(b.author) + '</span><span class="tag" style="' + (isReading ? 'color:var(--lime)' : '') + '">' + esc(isReading ? 'Reading' : b.note ? b.note.split(',')[0] : '') + '</span></button>';
    }).join('');
    return header('Tap to tick off', 'Goals', '<a class="link-btn" href="#setup" aria-label="Settings">Settings</a>') +
      '<main class="split"><div class="col"><section class="card tight" style="padding:4px 8px">' + mHtml + '</section>' +
      '<div class="row" style="margin-top:6px"><h2>Date nights</h2><span class="sub">' + c.dnDone + ' of 12</span></div>' +
      '<section class="card" style="padding:12px"><div class="months">' + months + '</div></section></div>' +
      '<div class="col"><div class="row" style="margin-top:6px"><h2>Reading list</h2><span class="sub">' + c.booksDone + ' of ' + c.books.length + ' read</span></div>' +
      '<section class="card tight" style="padding:2px 8px">' + bHtml + '</section></div></main>';
  }

  function viewReview(c) {
    var moments = (data.Moments || []).slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var shown = moments.filter(function (m) { return ui.filter === 'All' || m.category === ui.filter; });
    var good = 0;
    (data.Journal || []).forEach(function (j) { [1, 2, 3].forEach(function (i) { if (j['good' + i] && j.date >= c.yStart) good++; }); });
    var stat = function (v, l, col) { return '<div class="mcard"><div class="v" style="font-size:22px' + (col ? ';color:' + col : '') + '">' + v + '</div><div class="sub">' + l + '</div></div>'; };
    return '<header class="top"><div><a href="#progress" class="link-btn" style="padding:4px 0;color:var(--muted)">‹ Progress</a><h1 style="margin-top:4px">' + c.year + ' in review</h1></div></header>' +
      '<main><section class="grid3" aria-label="Year totals">' + stat(fmt(c.inYear.length), 'check-ins') + stat(fmt(good), 'good things') + stat(moments.length, 'big moments', 'var(--amber)') + '</section>' +
      '<div class="filters" role="group" aria-label="Filter moments">' + ['All', 'Family', 'Goals', 'Work', 'Other'].map(function (f) {
        return '<button class="filter' + (ui.filter === f ? ' on' : '') + '" aria-pressed="' + (ui.filter === f) + '" data-act="filter" data-f="' + f + '">' + f + '</button>';
      }).join('') + '</div>' +
      '<section class="card tight">' + (shown.length ? shown.map(function (m) {
        var p = m.date.split('-');
        return '<div class="event"><div class="d"><div class="dd">' + (+p[2]) + '</div><div class="mm">' + MON[+p[1] - 1].toUpperCase() + '</div></div>' +
          '<div style="flex:1;min-width:0"><div style="font-size:15px;font-weight:600">' + esc(m.title) + '</div><div class="cat-' + esc(m.category) + '" style="font-size:12px;font-weight:600;margin-top:3px">' + esc(m.category) + '</div></div></div>';
      }).join('') : '<p class="empty">No big moments yet. Mark one from the journal’s “Anything big happen today?”.</p>') + '</section></main>';
  }

  /* ---------- Router ---------- */
  function route() { return (location.hash || '#today').slice(1); }
  function render() {
    var r = route();
    if (!config.url || !config.key) r = 'setup';
    var v = $('#view');
    if (r !== 'setup' && !data) { v.innerHTML = '<div class="spinner" role="status" aria-label="Loading"></div>'; return; }
    var c = data ? calc() : null;
    var html = r === 'setup' ? viewSetup() : r === 'journal' ? viewJournal(c) : r === 'progress' ? viewProgress(c) : r === 'goals' ? viewGoals(c) : r === 'review' ? viewReview(c) : viewToday(c);
    v.innerHTML = html;
    var tab = r === 'review' ? 'progress' : r === 'journal' ? 'today' : r;
    document.querySelectorAll('nav.tabs a').forEach(function (a) {
      var on = a.getAttribute('data-tab') === tab;
      a.classList.toggle('on', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    document.querySelector('nav.tabs').style.display = r === 'setup' ? 'none' : '';
  }
  window.addEventListener('hashchange', function () { window.scrollTo(0, 0); render(); });

  /* ---------- Events ---------- */
  document.addEventListener('input', function (e) {
    var el = e.target;
    if (el.id === 'steps' && ui.draft) {
      ui.draft.steps = el.value;
      var c = calc(), b = $('#steps-bar');
      if (b) b.style.width = pct(num(el.value), Math.round(c.stepsTarget / c.daysInYear)) + '%';
    }
    if (el.getAttribute && el.getAttribute('data-d') && ui.draft) {
      ui.draft[el.getAttribute('data-d')] = Math.max(0, parseInt(el.value, 10) || 0);
      if (el.id === 'socialMin') el.classList.toggle('over', ui.draft.socialMin > calc().limit);
    }
    if (el.getAttribute && el.getAttribute('data-j') && ui.jdraft) ui.jdraft[el.getAttribute('data-j')] = el.value;
  });

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (!b) return;
    var act = b.getAttribute('data-act');
    var c = data ? calc() : null;
    if (act === 'flip') { ui.draft[b.getAttribute('data-f')] = !ui.draft[b.getAttribute('data-f')]; render(); }
    else if (act === 'bump') { var f = b.getAttribute('data-f'); ui.draft[f] = Math.max(0, num(ui.draft[f]) + num(b.getAttribute('data-by'))); render(); }
    else if (act === 'money') { ui.money = !ui.money; render(); }
    else if (act === 'big') { ui.big = !ui.big; render(); }
    else if (act === 'cat') { ui.bigCat = b.getAttribute('data-c'); render(); }
    else if (act === 'shuffle') { ui.prompt++; render(); }
    else if (act === 'filter') { ui.filter = b.getAttribute('data-f'); render(); }
    else if (act === 'lookback') { ui.lookback++; render(); }
    else if (act === 'save-config') saveConfig();
    else if (act === 'save-today') saveToday(c);
    else if (act === 'save-journal') saveJournal(c);
    else if (act === 'milestone' || act === 'book') {
      var id = b.getAttribute('data-id');
      var list = act === 'book' ? data.Books : data.Milestones;
      var item = list.filter(function (x) { return String(act === 'book' ? x.order : x.id) === id; })[0];
      var done = !yes(item.done);
      item.done = done ? 'TRUE' : 'FALSE'; LS.set('data', data); render();
      write(act === 'book' ? 'setBook' : 'setMilestone', act === 'book' ? { order: id, done: done } : { id: id, done: done }).then(afterWrite, fail);
    } else if (act === 'datenight') {
      var m = b.getAttribute('data-m');
      var dn = data.DateNights.filter(function (x) { return String(x.month) === m; })[0];
      var on = !yes(dn.done);
      dn.done = on ? 'TRUE' : 'FALSE'; LS.set('data', data); render();
      write('setDateNight', { month: m, done: on, what: dn.what || '' }).then(afterWrite, fail);
    }
  });

  function afterWrite(res) { if (res === 'queued') toast('Saved offline – will sync later'); render(); }
  function fail(err) { ui.busy = false; toast(err.message || 'Could not save'); render(); }

  function saveConfig() {
    var url = $('#cfg-url').value.trim(), key = $('#cfg-key').value;
    var msg = $('#cfg-msg');
    if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) { msg.textContent = 'That doesn’t look like an Apps Script web app URL.'; return; }
    msg.textContent = 'Connecting…';
    var prev = config; config = { url: url, key: key };
    call('get').then(function (j) {
      data = j.data; LS.set('data', data); LS.set('config', config); location.hash = '#today'; render(); toast('Connected');
    }).catch(function (err) { config = prev; msg.textContent = 'Couldn’t connect: ' + err.message; });
  }

  function saveToday(c) {
    var d = ui.draft;
    var payload = { date: c.t, steps: num(d.steps), gym: d.gym, nicotineFree: d.nicotineFree, alcoholFree: d.alcoholFree, socialMin: d.socialMin, pages: d.pages };
    var money = null;
    if (ui.money) {
      var vals = ['savings', 'creditCard', 'flex'].map(function (kk) { var el = $('#m-' + kk); return el ? el.value : ''; });
      if (vals.join('') !== '') money = { date: c.t, savings: vals[0], creditCard: vals[1], flex: vals[2] };
    }
    ui.busy = true; render();
    write('saveCheckin', payload).then(function (res) {
      return money ? write('saveMoney', money).then(function (r2) { return res === 'queued' || r2 === 'queued' ? 'queued' : 'ok'; }) : res;
    }).then(function (res) {
      ui.busy = false; ui.draft = null; ui.money = false;
      toast(res === 'queued' ? 'Saved offline – will sync later' : 'Check-in saved');
      location.hash = '#journal';
    }, fail);
  }

  function saveJournal(c) {
    var j = ui.jdraft;
    var hasAny = [1, 2, 3].some(function (i) { return (j['good' + i] || '').trim(); });
    var bigTitle = ui.big ? (j.bigTitle || '').trim() : '';
    if (!hasAny && !bigTitle) { location.hash = '#today'; return; }
    ui.busy = true; render();
    var p = Promise.resolve('ok');
    if (hasAny) p = write('saveJournal', { date: c.t, prompt: PROMPTS[ui.prompt % PROMPTS.length], good1: j.good1, why1: j.why1, good2: j.good2, why2: j.why2, good3: j.good3, why3: j.why3 });
    if (bigTitle) p = p.then(function (r) { return write('saveMoment', { date: c.t, title: bigTitle, category: ui.bigCat }).then(function (r2) { return r === 'queued' || r2 === 'queued' ? 'queued' : 'ok'; }); });
    p.then(function (res) {
      ui.busy = false; ui.jdraft = null; ui.big = false;
      toast(res === 'queued' ? 'Saved offline – will sync later' : 'Journal saved');
      location.hash = '#today';
    }, fail);
  }

  /* ---------- Start ---------- */
  render();
  if (config.url) {
    flush().then(load).then(function () { ui.draft = null; ui.jdraft = null; render(); })
      .catch(function (err) { if (!data) { location.hash = '#setup'; } toast('Couldn’t refresh: ' + err.message); render(); });
  }
  // Refresh when coming back to the app after a while (e.g. next day)
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && config.url && !ui.busy) flush().then(load).then(function () { ui.draft = null; ui.jdraft = null; render(); }).catch(function () {});
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
})();
