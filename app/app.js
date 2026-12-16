// Страница «Финансы» в Telegram: главная с разделами, форма записи, история, статистика.
// Таблицу читает и пишет Apps Script (apps-script/Api.js); курсы и комиссии для подсказок считает apps-script/Logic.js.
// Без ?api= страница работает на подделках из mock.js
(() => {
  'use strict';
  const tg = window.Telegram && Telegram.WebApp && Telegram.WebApp.initData ? Telegram.WebApp : null;
  const API = new URLSearchParams(location.search).get('api') || '';
  const V = 3; // API_VERSION в Api.js
  const DEPOSIT = 'Залог'; // в форме — четвёртый тип записи; на сервере это вкладка «Залоги», а не операция
  // [тип, подпись, значок]; типы операций — как TYPE в Sheets.js
  const KINDS = [['Расход', 'Расход', '💸'], ['Перевод', 'Пополнение', '🔄'], ['Снятие', 'Снятие', '🏧'], [DEPOSIT, 'Залог', '🔒']];
  const NUMS = ['amount', 'charged', 'rub', 'usd', 'fee', 'thb', 'atm', 'markup', 'op'];
  // Списки формы — вкладки таблицы (LISTS в Api.js): поле формы, подсказка в названии, слова для сообщения внизу
  const LISTS = {
    cats: { k: 'cat', ph: 'Название категории', what: ['Категория', 'а'] },
    curs: { k: 'cur', ph: 'Например, EUR', what: ['Валюта', 'а'] },
    sources: { k: 'source', ph: 'Например, Карта EUR', what: ['Способ оплаты', ''] },
  };
  // kind — раздел (тип из KINDS), пустой — главная; d — ответ load; f — поля формы (ключи как data в formData_); edit — ID исправляемой записи;
  // reg — расход «Регулярный», pick — выбранный в нём платёж: ID или 'new' (заводим новый);
  // fix — список в режиме «Изменить» (ключ LISTS или 'regular'); ed — открытый редактор пункта { key, old, name, emoji }, old пустой — новый
  // stale — на экране данные прошлого запуска, свежие ещё идут с сервера (start)
  const S = { tab: 'add', d: null, kind: '', f: {}, edit: 0, ed: null, fix: '', reg: false, pick: 0, month: '', stats: null, busy: false, stale: false };
  const $app = document.getElementById('app');
  const BOOT = $app.innerHTML; // экран загрузки из index.html — он же в статистике, пока считается месяц

  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  // «1 234,5» → 1234.5; пусто → 0; не число → NaN
  const num = v => Number(String(v == null ? '' : v).replace(/\s/g, '').replace(',', '.'));
  const money = (v, cur) => fmt_(v) + ' ' + cur;
  const rank = c => (S.d.curs.findIndex(x => x.name === c) + 1) || 99;
  const sums = m => Object.keys(m).sort((a, b) => rank(a) - rank(b)).map(c => money(m[c], c));
  const emoji = name => { const c = S.d.cats.find(x => x.name === name); return c && c.emoji ? c.emoji + ' ' : ''; };
  const day = iso => (!/^\d{4}-\d\d-\d\d$/.test(iso || '') ? iso || '' : iso.slice(0, 4) === S.d.today.slice(0, 4) ? dmy_(iso).slice(0, 5) : dmy_(iso));
  const loadScript = src => new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = ok;
    s.onerror = () => fail(new Error('Нет ' + src));
    document.head.append(s);
  });

  /* ---------- сервер ---------- */

  // Последний ответ load на этом телефоне — с ним приложение открывается сразу. Только с настоящим сервером; в ключе версия API и Telegram ID
  const CACHE = API ? 'finance-' + V + '-' + (tg?.initDataUnsafe?.user?.id ?? '') : '';
  const cached = () => { try { return CACHE && JSON.parse(localStorage.getItem(CACHE)); } catch (e) { return null; } };
  const keep = d => { try { if (CACHE) d ? localStorage.setItem(CACHE, JSON.stringify(d)) : localStorage.removeItem(CACHE); } catch (e) { /* хранилище закрыто или полно — без кэша */ } };
  // Пока данные прошлого запуска: дата и всё, что пишет в таблицу, неактивны — их «Сегодня» могло быть вчерашним
  const STALE = '[data-k=date], #save, [data-act=unreg], [data-act=saveItem], [data-act=delItem], [data-act=cancelOp], [data-act=del], [data-act=returned]';

  async function api(action, data) {
    const req = Object.assign({ action, v: V }, data);
    if (!API) return window.MockApi(req);
    // тело — строка: браузер шлёт её как text/plain без предварительного запроса, на который Apps Script не отвечает
    const body = JSON.stringify(Object.assign(req, { initData: tg ? tg.initData : '' }));
    const read = action === 'load' || action === 'stats';
    for (let i = 0; ; i++) {
      let j;
      try {
        j = await (await fetch(API, { method: 'POST', body })).json();
      } catch (e) {
        // нет сети или Google отдал страницу ошибки вместо JSON. Чтение повторяем, запись нет: она могла пройти, вышел бы дубль
        if (read && i < 2) { await new Promise(ok => setTimeout(ok, 1000 * 2 ** i)); continue; }
        throw new Error(read ? 'Сервер Google не ответил' : 'Сервер Google не ответил. Проверь «Историю», прежде чем повторять');
      }
      if (!j.ok) throw Object.assign(new Error(j.error), { server: true });
      return j.result;
    }
  }

  function setData(d) { S.d = d; S.stats = null; keep(d); } // после записи статистика устарела

  let toastTimer;
  function toast(msg, err) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.className = err ? 'err' : '';
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), err ? 6000 : 2500);
  }

  const ask = text => new Promise(ok => (tg && tg.isVersionAtLeast('6.2') ? tg.showConfirm(text, ok) : ok(confirm(text))));

  // Запрос с записью: кнопки гаснут до ответа, ошибка видна внизу. fn возвращает текст подсказки
  async function run(fn) {
    if (S.busy) return;
    S.busy = true;
    render();
    try {
      const msg = await fn();
      if (msg) toast(msg);
    } catch (e) {
      toast(e.message || String(e), true);
    }
    S.busy = false;
    render();
  }

  /* ---------- форма ---------- */

  // Чистая форма; keep — оставить дату и валюту (смена типа записи или режима)
  function blank(keep) {
    if (S.edit) S.kind = ''; // после исправления «Запись» открывает главную, а не раздел исправленной записи
    S.f = { date: (keep && S.f.date) || S.d.today, cur: (keep && S.f.cur) || (S.d.curs[0] || {}).name, comment: '' };
    Object.assign(S, { edit: 0, ed: null, fix: '', pick: 0 });
  }
  const regMode = () => S.kind === 'Расход' && !S.edit && S.reg;
  const has = (key, v) => S.d[key].some(x => x.name === v);

  // Обязательное заполнено, необязательные суммы пустые или числа. Окончательно форму проверяет сервер
  function complete() {
    const f = S.f, pos = k => num(f[k]) > 0, opt = (...ks) => ks.every(k => num(f[k]) >= 0), named = () => !!String(f.name || '').trim();
    if (S.fix === 'regular') return named() && opt('amount') && has('curs', f.cur) && has('cats', f.cat); // правка самого платежа
    if (!f.date || (regMode() && S.pick === 'new' && !named())) return false; // новый платёж — с названием
    if (S.kind === 'Расход') return pos('amount') && opt('charged') && has('curs', f.cur) && has('sources', f.source) && has('cats', f.cat);
    if (S.kind === 'Перевод') return pos('rub') && pos('usd') && opt('fee');
    if (S.kind === 'Снятие') return pos('thb') && pos('usd') && opt('atm', 'markup', 'op');
    return pos('amount') && named() && has('curs', f.cur);
  }

  function payload() {
    const d = {};
    Object.keys(S.f).forEach(k => { d[k] = NUMS.includes(k) && S.f[k] !== '' ? num(S.f[k]) : S.f[k]; });
    return d;
  }

  // Подсказка под формой: курс, комиссии, потери — по мере ввода
  function calcText() {
    const f = S.f, n = k => num(f[k]) || 0;
    if (S.kind === 'Расход') {
      const card = convCur_(f), r = card && n('amount') && n('charged') ? pairRate_(n('amount'), f.cur, n('charged'), card) : null;
      return r ? 'Курс ' + fmt_(r.rate) + ' ' + r.label : '';
    }
    if (S.kind === 'Перевод') {
      const c = calcTransfer_([n('rub'), n('usd')], { fee: n('fee') }), m = (f.date || S.d.today).slice(0, 7);
      return [c ? 'Курс ' + fmt_(c.rate) + ' RUB/USD' : '',
        S.edit ? '' : 'За ' + monthTitle_(m).toLowerCase() + ' уже переведено ' + money(S.d.transferred[m] || 0, 'RUB')].filter(Boolean).join('<br>');
    }
    if (S.kind === 'Снятие') {
      const c = calcWithdrawal_({ thb: n('thb'), usd: n('usd'), atm: n('atm'), markup: n('markup'), op: n('op') });
      if (!c) return '';
      const fees = [['access fee', c.atm, 'THB'], ['наценка курса', c.markupFee, 'USD'], ['банк', c.bank, 'USD']]
        .filter(x => x[1] > 0).map(x => x[0] + ' ' + money(x[1], x[2]));
      const clean = cleanRate_(c.thb, c.usd, c.atm, c.markupFee + c.bank), loss = c.usd - c.thb / clean;
      return ['Эффективный курс ' + fmt_(c.rate) + ' THB/USD', fees.length ? 'Комиссии: ' + fees.join(' · ') : '',
        loss > 0.005 ? 'Без комиссий и наценки ' + fmt_(clean) + ' — потери ' + money(loss, 'USD') + ' (' + fmt_(loss / c.usd * 100) + '%)' : '',
      ].filter(Boolean).join('<br>');
    }
    return '';
  }

  const chip = (act, v, label, on, k, aria) => `<button class="chip${on ? ' on' : ''}" data-act="${act}" data-v="${esc(v)}"${k ? ` data-k="${k}"` : ''}${aria ? ` aria-label="${aria}"` : ''}>${label}</button>`;
  const shown = v => (v === 0 || v == null ? '' : String(v)); // 0 в необязательном поле — пустое поле
  // ✓ справа в поле: прячет клавиатуру, у цифровой клавиатуры iPhone своей «Готово» нет. В неактивном поле ничего не делает
  const done = input => `<span class="inp">${input}<button class="done" data-act="done" tabindex="-1" aria-label="Готово">✓</button></span>`;
  const field = (k, label, ph) => `<div><label>${label}</label>${done(`<input data-k="${k}" inputmode="decimal" autocomplete="off" enterkeyhint="done" value="${esc(shown(S.f[k]))}" placeholder="${ph || ''}">`)}</div>`;
  const text = (k, label, ph, max) => `<label>${label}</label>` + done(`<input data-k="${k}" autocomplete="off" enterkeyhint="done" value="${esc(S.f[k])}" placeholder="${ph || ''}"${max ? ` maxlength="${max}"` : ''}>`);
  // кнопки списка — одни значки. Режим «Изменить» выключается повторным нажатием на ✎, нажатием на ＋ или сам после «Сохранить»/«Удалить»
  const tools = (key, add) => '<span class="tools">' + add + chip('fix', key, '✎', S.fix === key, '', 'Изменить') + '</span>';

  // Список из таблицы с «＋» и «✎»: в режиме «Изменить» нажатие открывает пункт в редакторе. bare — без кнопок
  function list(key, bare) {
    const L = LISTS[key], fix = S.fix === key, ed = !bare && S.ed && S.ed.key === key ? S.ed : null;
    let h = `<div class="chips${fix ? ' fixing' : ''}">` + S.d[key].map(x => chip(fix ? 'item' : 'set', x.name, esc((x.emoji ? x.emoji + ' ' : '') + x.name),
      fix ? !!ed && ed.old === x.name : S.f[L.k] === x.name, fix ? key : L.k)).join('');
    if (!bare) h += tools(key, chip('add', key, '＋', !!ed && !ed.old, '', 'Добавить'));
    h += '</div>';
    if (ed) {
      h += `<div class="row" style="margin-top:8px"><input class="emoji" data-e="emoji" autocomplete="off" enterkeyhint="done" maxlength="16" value="${esc(ed.emoji)}" placeholder="😀" aria-label="Эмодзи">` +
        done(`<input id="ed-name" data-e="name" autocomplete="off" enterkeyhint="done" value="${esc(ed.name)}" placeholder="${L.ph}">`) + '</div>' +
        `<div class="row" style="margin-top:8px"><button class="btn small" data-act="saveItem">${ed.old ? 'Сохранить' : 'Добавить'}</button>` +
        (ed.old ? '<button class="btn small danger" data-act="delItem">Удалить</button>' : '') + '</div>';
    }
    return h;
  }

  // «Сегодня», «Вчера», позавчера и 📅 — прозрачное поле даты поверх кнопки. В поле день перед позавчера: нажатие выбирает его
  // и пишет на кнопке (focusin ниже), а открывшийся календарь — любую другую дату
  function dateRow(label) {
    const t = S.d.today, days = [t, shiftIso_(t, -1), shiftIso_(t, -2)], own = !days.includes(S.f.date), v = own ? S.f.date : shiftIso_(t, -3);
    return `<label>${label}</label><div class="row dates">` + days.map((d, i) => chip('set', d, i < 2 ? ['Сегодня', 'Вчера'][i] : dmy_(d), S.f.date === d, 'date')).join('') +
      `<div class="chip datepick${own ? ' on' : ''}">${own ? dmy_(v) : '📅'}<input type="date" data-k="date" value="${esc(v)}" aria-label="Календарь"></div></div>`;
  }

  function formHtml() {
    const f = S.f, k = S.kind, d = S.d;
    if (!k) return '<div class="kinds">' + KINDS.map(([v, label, icon]) => `<button data-act="kind" data-v="${v}"><span>${icon}</span>${label}</button>`).join('') + '</div>';
    const [, title, icon] = KINDS.find(x => x[0] === k);
    let h = S.edit
      ? `<div class="row month"><h2 class="grow">Исправить #${S.edit}</h2><button class="btn small ghost" data-act="closeEdit">Закрыть</button></div>`
      : `<div class="row month"><button data-act="kind" data-v="" aria-label="На главную">◀</button><h2 class="grow">${icon} ${title}</h2></div>`;

    if (k === 'Расход' && !S.edit) h += '<div class="chips seg">' + chip('mode', '', 'Разовый', !S.reg) + chip('mode', '1', 'Регулярный', S.reg) + '</div>';
    if (regMode()) {
      const fix = S.fix === 'regular';
      h += `<div class="card"><h3>Регулярные платежи</h3><div class="chips${fix ? ' fixing' : ''}">` + d.regular.map(p => chip('reg', p.id,
        esc(emoji(p.cat) + p.name) + (p.plan ? ' <b>' + esc(money(p.plan, p.cur)) + '</b>' : ''), S.pick === p.id)).join('') +
        tools('regular', chip('reg', 'new', '＋', S.pick === 'new', '', 'Добавить')) + '</div></div>';
      if (fix && !S.pick) return h + '<div class="card hint">Нажми на платёж, чтобы изменить его</div>';
      if (fix) {
        return h + '<div class="card">' + text('name', 'Название', '', 60) + field('amount', 'Сумма') + '<div style="margin-top:8px">' + list('curs', true) + '</div>' +
          '<label>Категория</label>' + list('cats', true) + '</div>' +
          `<button id="save" class="btn" data-act="saveReg"${S.busy || !complete() ? ' disabled' : ''}>Сохранить</button>` +
          '<button class="btn danger" data-act="unreg">Удалить</button>';
      }
    }
    if (k === 'Расход') {
      const card = convCur_(f);
      // платёж из списка подставляет категорию, валюту, сумму и своё название в комментарий; «＋» — с полем названия
      h += '<div class="card">' + (S.pick === 'new' ? text('name', 'Название платежа', 'например, Интернет', 60) : '') + dateRow('Дата') + field('amount', 'Сумма') +
        '<div style="margin-top:8px">' + list('curs') + '</div>' +
        '<label>Чем платил</label>' + list('sources') +
        (card ? field('charged', 'Списано с карты, ' + card) : '') +
        '<label>Категория</label>' + list('cats') +
        text('comment', 'Комментарий', 'Необязательно') + '</div>';
    }
    if (k === 'Перевод') {
      h += '<div class="card">' + dateRow('Дата') + '<div class="grid2">' + field('rub', 'Перевёл, RUB') + field('usd', 'Пришло, USD') + '</div>' +
        field('fee', 'Комиссия, RUB', '0') + text('comment', 'Комментарий', 'Необязательно') + '</div>';
    }
    if (k === 'Снятие') {
      h += '<div class="card">' + dateRow('Дата') + '<div class="grid2">' + field('thb', 'Выдано, THB') + field('atm', 'Access fee, THB', '0') +
        field('markup', 'Mark-up, %', 'нет') + field('op', 'Total amount, USD', 'нет') + '</div>' +
        '<div class="hint" style="margin-top:6px">Mark-up и total amount — с чека, если банкомат сам перевёл в USD</div>' +
        field('usd', 'Списано с карты всего, USD') + text('comment', 'Комментарий', 'Необязательно') + '</div>';
    }
    if (k === DEPOSIT) {
      const held = d.deposits.filter(x => x.status === 'Внесён');
      if (held.length) {
        h += '<div class="card"><h3>Внесённые залоги</h3>' + held.map(x => `<div class="item"><div class="grow">${esc(x.name)}` +
          `<div class="hint">${esc(money(x.amount, x.cur) + (x.date ? ' · с ' + day(x.date) : ''))}</div></div>` +
          `<button class="btn small ghost" data-act="returned" data-v="${x.id}">Вернули</button></div>`).join('') + '</div>';
      }
      h += '<div class="card"><h3>Новый залог</h3>' + text('name', 'За что', 'аренда квартиры') + field('amount', 'Сумма') +
        '<div style="margin-top:8px">' + list('curs') + '</div>' + dateRow('Когда внёс') + '</div>';
    }
    h += `<div id="calc" class="calc hint">${calcText()}</div>`;
    h += `<button id="save" class="btn" data-act="save"${S.busy || !complete() ? ' disabled' : ''}>Сохранить</button>`;
    if (S.edit) h += '<button class="btn danger" data-act="cancelOp">Отменить запись</button>';
    return h;
  }

  // Ввод в поле не перерисовывает форму (иначе слетит курсор) — только подсказку и кнопку
  function refresh() {
    const calc = document.getElementById('calc'), save = document.getElementById('save');
    if (calc) calc.innerHTML = calcText();
    if (save) save.disabled = S.busy || S.stale || !complete();
  }

  async function save() {
    if (S.kind === DEPOSIT) {
      const name = S.f.name.trim();
      setData(await api('addDeposit', { data: payload() }));
      blank();
      return 'Залог «' + name + '» записан';
    }
    const was = S.edit, fresh = regMode() && S.pick === 'new', name = String(S.f.name || '').trim();
    const r = await api('saveOp', { type: S.kind, id: was || undefined, data: payload(), newRegular: fresh ? name : undefined });
    setData(r);
    blank();
    if (was) S.tab = 'hist';
    scrollTo(0, 0);
    const listed = fresh && (r.regular.find(p => norm_(p.name) === norm_(name)) || { name }).name; // как записан во вкладке
    return (was ? 'Исправлено #' : 'Записано #') + r.id + (fresh ? ' · «' + listed + '» в регулярных' : '');
  }

  /* ---------- история ---------- */

  function histHtml() {
    const list = S.d.recent;
    if (!list.length) return '<div class="card hint">Записей пока нет</div>';
    return '<div class="card">' + list.map(o => {
      const kind = KINDS.find(x => x[0] === o.type && x[0] !== DEPOSIT), exp = o.type === 'Расход';
      const can = !!(o.data && kind); // исправлять можно активную запись известного типа
      const title = exp ? emoji(o.cat) + o.cat : kind ? kind[2] + ' ' + kind[1] : o.type;
      const second = exp ? (o.charged ? money(o.charged, cardCur_(o.source) || '') : '') : '→ ' + money(o.got, o.gotCur);
      const sub = ['#' + o.id, day(o.date), exp ? o.source : 'курс ' + fmt_(o.rate), o.comment, o.data ? '' : 'отменена'].filter(Boolean).join(' · ');
      return `<div class="item${can ? ' tap' : ''}${o.data ? '' : ' off'}"${can ? ` data-act="open" data-v="${o.id}"` : ''}>` +
        `<div class="grow"><div class="t">${esc(title)}</div><div class="hint">${esc(sub)}</div></div>` +
        `<div class="sum">${esc(money(o.amount, o.cur))}${second ? `<div class="hint">${esc(second)}</div>` : ''}</div>` +
        (o.data ? '' : `<button class="btn small danger" data-act="del" data-v="${o.id}">Удалить</button>`) + '</div>';
    }).join('') + '</div>';
  }

  /* ---------- статистика ---------- */

  async function loadStats() {
    const m = S.month;
    if (S.stats && S.stats.month === m) return;
    try {
      const s = await api('stats', { month: m });
      if (S.month === m) { S.stats = s; if (S.tab === 'stats') render(); }
    } catch (e) {
      toast(e.message || String(e), true);
    }
  }

  function statsHtml() {
    const m = S.month, s = S.stats && S.stats.month === m ? S.stats : null;
    let h = `<div class="row month"><button data-act="month" data-v="${shiftMonth_(m, -1)}" aria-label="Предыдущий месяц">◀</button>` +
      `<h2 class="grow">${monthTitle_(m)}</h2><button data-act="month" data-v="${shiftMonth_(m, 1)}" aria-label="Следующий месяц"` +
      `${m < S.d.today.slice(0, 7) ? '' : ' disabled'}>▶</button></div>`;
    if (!s) return h + BOOT;
    const line = (a, b) => `<div class="item"><div class="grow">${a}</div><div class="sum">${b}</div></div>`;
    const many = mp => sums(mp).map(esc).join('<br>');
    h += '<div class="card"><h3>Расходы</h3>' + (s.cats.length
      ? s.cats.map(c => line(esc(emoji(c.cat) + c.cat), many(c.sums))).join('') + line('<b>Итого</b>', '<b>' + many(s.total) + '</b>')
      : '<div class="hint">Расходов нет</div>') + '</div>';
    const moves = [], t = s.transfers, w = s.withdrawals;
    if (Object.keys(s.back).length) moves.push(line('↩️ Вернулись залоги', many(s.back)));
    if (t) moves.push(line(`🔄 Пополнения (${t.count})<div class="hint">курс ${fmt_(t.rub / t.usd)} RUB/USD</div>`, money(t.rub, 'RUB') + `<div class="hint">→ ${money(t.usd, 'USD')}</div>`));
    if (w) {
      const fees = [['access fee', w.atm, 'THB'], ['наценка курса', w.markup, 'USD'], ['банк', w.bank, 'USD']].filter(x => x[1]).map(x => x[0] + ' ' + money(x[1], x[2]));
      moves.push(line(`🏧 Снятия (${w.count})<div class="hint">курс ${fmt_(w.thb / w.usd)} THB/USD${fees.length ? '<br>' + fees.join(' · ') : ''}</div>`,
        money(w.usd, 'USD') + `<div class="hint">→ ${money(w.thb, 'THB')}</div>`));
    }
    if (moves.length) h += '<div class="card"><h3>Обмен и возвраты</h3>' + moves.join('') + '</div>';
    return h;
  }

  /* ---------- действия и запуск ---------- */

  const ACT = {
    // «Запись» из другой вкладки возвращает к начатой форме, повторное нажатие — на главную (во время записи — нет: при ошибке ввод должен остаться)
    tab: t => { if (t === 'add' && S.tab === t && !S.busy) return ACT.kind(''); S.tab = t; render(); scrollTo(0, 0); if (t === 'stats') loadStats(); },
    kind: v => { S.kind = v; blank(true); render(); },
    mode: v => { S.reg = !!v; blank(true); render(); },
    // сменили валюту или карту — прежнее «Списано с карты» было в другой валюте
    set: (v, k) => { if ((k === 'cur' || k === 'source') && S.f[k] !== v) S.f.charged = ''; S.f[k] = v; render(); },
    // платёж подставляет категорию, валюту, плановую сумму и название в комментарий; дата и «Чем платил» остаются.
    // В режиме «Изменить» — поля самого платежа
    reg: id => {
      const p = id === 'new' ? null : S.d.regular.find(x => x.id === Number(id));
      if (!p && S.fix) blank(true); // ＋ из режима «Изменить» — выйти из него к чистой форме
      S.pick = p ? p.id : 'new';
      S.ed = null;
      S.f = S.fix === 'regular' ? { name: p.name, amount: p.plan || '', cur: p.cur, cat: p.cat }
        : p ? { date: S.f.date, source: S.f.source, cat: p.cat, cur: p.cur, comment: p.name, amount: p.plan || '' }
        : { date: S.f.date, source: S.f.source, cur: S.f.cur, comment: '', name: '' };
      render();
      if (!p) document.querySelector('input[data-k="name"]').focus();
    },
    saveReg: () => run(async () => {
      const id = S.pick, r = await api('saveRegular', { id, data: payload() });
      setData(r);
      blank(true);
      return 'Платёж «' + r.regular.find(p => p.id === id).name + '» сохранён';
    }),
    unreg: () => {
      const p = S.d.regular.find(x => x.id === S.pick);
      ask('Удалить «' + p.name + '» из регулярных платежей? Записанные расходы останутся.').then(yes => yes && run(async () => {
        setData(await api('removeRegular', { id: p.id }));
        blank(true);
        return '«' + p.name + '» удалён из регулярных';
      }));
    },
    // «＋» у списка: открыть или закрыть редактор нового пункта
    add: key => {
      S.ed = S.ed && S.ed.key === key && !S.ed.old ? null : { key, name: '', emoji: '' };
      S.fix = '';
      render();
      if (S.ed) document.getElementById('ed-name').focus();
    },
    fix: key => {
      const on = S.fix !== key;
      if (key === 'regular') blank(true); // из правки платежа — обратно к чистой форме расхода
      S.fix = on ? key : '';
      S.ed = null;
      render();
    },
    item: (name, key) => { const x = S.d[key].find(y => y.name === name); S.ed = { key, old: x.name, name: x.name, emoji: x.emoji }; render(); },
    saveItem: () => {
      const ed = S.ed, L = LISTS[ed.key];
      run(async () => {
        const r = await api('saveItem', { list: ed.key, old: ed.old, name: ed.name, emoji: ed.emoji });
        setData(r);
        if (!ed.old || S.f[L.k] === ed.old) S.f[L.k] = r.name; // новый — сразу выбран, переименованный остаётся выбранным
        Object.assign(S, { ed: null, fix: '' });
        return L.what[0] + ' «' + r.name + '» ' + (ed.old ? 'сохранен' : 'добавлен') + L.what[1];
      });
    },
    delItem: () => {
      const ed = S.ed, L = LISTS[ed.key];
      ask('Удалить «' + ed.old + '» из списка? Старые записи останутся как есть.').then(yes => yes && run(async () => {
        setData(await api('removeItem', { list: ed.key, name: ed.old }));
        if (S.f[L.k] === ed.old) S.f[L.k] = '';
        Object.assign(S, { ed: null, fix: '' });
        return L.what[0] + ' «' + ed.old + '» удален' + L.what[1];
      }));
    },
    save: () => run(save),
    open: id => {
      const o = S.d.recent.find(x => x.id === Number(id));
      Object.assign(S, { tab: 'add', kind: o.type, f: Object.assign({}, o.data), edit: o.id, ed: null, fix: '', pick: 0 });
      render();
      scrollTo(0, 0);
    },
    closeEdit: () => { blank(); S.tab = 'hist'; render(); },
    cancelOp: () => ask('Отменить запись #' + S.edit + '? Её комиссии тоже отменятся.').then(yes => yes && run(async () => {
      const id = S.edit;
      setData(await api('cancelOp', { id }));
      blank();
      S.tab = 'hist';
      return 'Запись #' + id + ' отменена';
    })),
    del: id => ask('Удалить запись #' + id + ' из таблицы совсем?').then(yes => yes && run(async () => {
      setData(await api('deleteOp', { id: Number(id) }));
      return 'Запись #' + id + ' удалена';
    })),
    returned: id => {
      const x = S.d.deposits.find(y => y.id === Number(id));
      ask('Залог «' + x.name + '» вернули?').then(yes => yes && run(async () => {
        setData(await api('returnDeposit', { id: x.id }));
        return 'Залог «' + x.name + '» возвращён';
      }));
    },
    month: m => { S.month = m; render(); loadStats(); },
    reload: () => location.reload(),
    done: () => document.activeElement.blur(),
  };

  function render() {
    document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === S.tab));
    $app.innerHTML = S.tab === 'add' ? formHtml() : S.tab === 'hist' ? histHtml() : statsHtml();
    if (S.busy) $app.querySelectorAll('button').forEach(b => (b.disabled = true));
    else if (S.stale) $app.querySelectorAll(STALE).forEach(b => (b.disabled = true));
  }

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled || (S.busy && b.dataset.act !== 'tab')) return;
    ACT[b.dataset.act](b.dataset.v, b.dataset.k);
  });
  document.addEventListener('input', e => {
    if (e.target.dataset.e) { S.ed[e.target.dataset.e] = e.target.value; return; } // редактор пункта списка
    const k = e.target.dataset.k;
    if (!k || e.target.type === 'date') return;
    // в суммах — только цифры, пробел и разделитель: буквы и прочее стираются сразу
    if (NUMS.includes(k) && /[^\d\s.,]/.test(e.target.value)) e.target.value = e.target.value.replace(/[^\d\s.,]/g, '');
    S.f[k] = e.target.value;
    refresh();
  });
  // У цифровой клавиатуры iPhone нет «Готово», а Telegram не показывает над клавиатурой полосу с ним: клавиатура прячется
  // нажатием мимо полей и кнопок (кнопки и так перерисовывают форму, поле пропадает) и клавишей ввода на текстовой
  document.addEventListener('pointerdown', e => {
    const a = document.activeElement;
    if (a && a.tagName === 'INPUT' && !e.target.closest('input, button')) a.blur();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.target.blur(); });
  // клавиатура открылась — Telegram сделал окно приложения ниже: поле, где печатаешь, — на середину экрана, а не к самой клавиатуре
  addEventListener('resize', () => {
    const a = document.activeElement;
    if (a.tagName === 'INPUT' && a.type !== 'date') a.scrollIntoView({ block: 'center' });
  });
  document.addEventListener('change', e => {
    if (e.target.type === 'date') { S.f.date = e.target.value || S.f.date; render(); } // «Очистить» в календаре iPhone — дата прежняя
  });
  // нажатие на календарь выбирает его дату без перерисовки: она закрыла бы календарь, который открылся этим же нажатием
  document.addEventListener('focusin', e => {
    const el = e.target;
    if (el.type !== 'date' || S.f.date === el.value) return;
    S.f.date = el.value;
    el.closest('.row').querySelectorAll('.chip.on').forEach(c => c.classList.remove('on'));
    el.parentNode.classList.add('on');
    el.parentNode.firstChild.nodeValue = dmy_(el.value); // вместо 📅
    refresh();
  });

  async function start() {
    if (tg) {
      tg.ready();
      tg.expand();
      if (tg.isVersionAtLeast('6.1')) { tg.setHeaderColor('secondary_bg_color'); tg.setBackgroundColor('secondary_bg_color'); }
      // календарь и поля ввода — в теме Telegram, даже если у телефона другая
      const scheme = () => (document.documentElement.style.colorScheme = tg.colorScheme);
      scheme();
      tg.onEvent('themeChanged', scheme);
    }
    if (!API) await loadScript('mock.js');
    const fresh = api('load'), old = cached();
    if (old) {
      S.stale = true;
      document.body.classList.add('stale'); // полоска сверху, пока идут свежие
      show(old);
    }
    let d;
    try {
      d = await fresh;
    } catch (e) {
      if (!old || e.server) { keep(null); throw e; } // сервер отказал (нет доступа, приложение обновилось) — прошлые данные не показываем
      return toast('Нет связи: на экране данные прошлого запуска, записать пока нельзя. Открой приложение заново', true);
    } finally {
      document.body.classList.remove('stale');
    }
    if (!old) return show(d);
    const was = S.d.today;
    Object.assign(S, { d, stale: false });
    keep(d);
    if (!S.edit && S.f.date === was) S.f.date = d.today; // дату за это время поменять не могли: ставим настоящее «Сегодня»
    if (S.month === was.slice(0, 7)) S.month = d.today.slice(0, 7);
    // печатают в поле — не перерисовываем, иначе закроется клавиатура: оживляем кнопки, свежие списки покажет следующее нажатие
    if (d.today === was && document.activeElement.tagName === 'INPUT') { $app.querySelectorAll(STALE).forEach(b => (b.disabled = false)); refresh(); }
    else render();
    if (S.tab === 'stats') loadStats();
  }

  function show(d) {
    setData(d);
    S.month = d.today.slice(0, 7);
    blank();
    document.querySelector('nav').hidden = false;
    render();
  }

  start().catch(e => {
    document.querySelector('nav').hidden = true; // могла быть видна с данными прошлого запуска
    $app.innerHTML = `<div class="card">Не загрузилось: ${esc(e.message || e)}<br><br><button class="btn" data-act="reload">Повторить</button></div>`;
  });
})();
