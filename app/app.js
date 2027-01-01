// Страница «Финансы» в Telegram: разделы с формой записи и своей историей, статистика.
// Таблицу читает и пишет Apps Script (apps-script/Api.js); курсы и комиссии для подсказок считает apps-script/Logic.js.
// Без ?api= страница работает на подделках из mock.js
(() => {
  'use strict';
  const tg = window.Telegram && Telegram.WebApp && Telegram.WebApp.initData ? Telegram.WebApp : null;
  const API = new URLSearchParams(location.search).get('api') || '';
  const V = 3; // API_VERSION в Api.js
  const BB = tg && tg.isVersionAtLeast('6.1') ? tg.BackButton : null; // нет её — «назад» стрелкой в шапке (BACK)
  const DEPOSIT = 'Залог'; // в меню — четвёртый раздел; на сервере это вкладка «Залоги», а не операция
  // Кнопки меню: [раздел, подпись, контур значка, линии на нём]; у открытого раздела контур с заливкой. Типы операций — как TYPE в Sheets.js
  const TABS = [
    ['Расход', 'Расход', 'M6 3.5h12v17l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5z', 'M9 8.5h6M9 12.5h6'], // чек
    ['Перевод', 'Пополнение', 'M3 6h18v12.5H3z', 'M3 10h18M15 14.3h3M16.5 12.8v3'], // карта с плюсом
    ['Снятие', 'Снятие', 'M6.5 9.5h11v11h-11z', 'M3.5 12V4.5h17V12M12 12.5v5M9.8 15.4l2.2 2.2 2.2-2.2'], // банкомат
    [DEPOSIT, 'Залог', 'M5.5 11h13v9.5h-13z', 'M8.5 11V7.5a3.5 3.5 0 0 1 7 0V11M12 14.8v2'], // замок
    ['stats', 'Статистика', 'M4 13h4v7.5H4zM10 4h4v16.5h-4zM16 9h4v11.5h-4z', ''],
  ];
  const icon = v => { const [, , shape, lines] = TABS.find(x => x[0] === v); return `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path class="fill" d="${shape}"/><path d="${lines}"/></svg>`; };
  const PEN_D = 'M4.5 19.5l1-4.5L15.8 4.7a2 2 0 0 1 2.9 0l.6.6a2 2 0 0 1 0 2.9L9 18.5zM14 6.5l3.5 3.5';
  const BIN_D = 'M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10 10.5v6M14 10.5v6';
  const svg = d => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const CAL = svg('M4.5 6.5h15v13h-15zM4.5 10.5h15M8.5 4v4M15.5 4v4');
  const DOWN = svg('M6 9.5l6 6 6-6');
  // «Вид»: единица в круге и повтор
  const ONCE = svg('M12 4a8 8 0 1 1 0 16a8 8 0 0 1 0-16M10 9.8l2.3-1.6v7.6');
  const REPEAT = svg('M5 11a7 7 0 0 1 12.2-4L19.5 9.2M19.5 4.8v4.4h-4.4M19 13a7 7 0 0 1-12.2 4L4.5 14.8M4.5 19.2v-4.4h4.4');
  // Валюта на картах и монетах: цвет и знак вокруг точки 10,10. Знаки частых валют — линиями: букву iPhone сдвигает с центра на целый пиксель.
  // Остальные знает браузер, из нескольких букв («CHF») — мельче; не код валюты (пусто, опечатка в таблице) — без знака
  const CUR = {
    USD: ['#2f9e6e', 'M12.8 7.9c-.3-1.2-1.4-1.9-2.9-1.9-1.6 0-2.8.8-2.8 2.1 0 1.2.9 1.6 2.8 2 2 .4 3 .8 3 2 0 1.2-1.2 2-3 2-1.6 0-2.8-.7-3.1-2M9.9 4v2M9.9 14.1V16'],
    RUB: ['#3b7dd8', 'M8 15V5.6h2.8a2.7 2.7 0 0 1 0 5.4H6.1M6.1 13h4.8'],
    THB: ['#ef8f1f', 'M7.25 6h3.2a2 2 0 0 1 0 4h-3.2zM7.25 10h3.6a2.05 2.05 0 0 1 0 4.1h-3.6zM9.85 4v2M9.85 14.1V16'],
  };
  const curLook = code => {
    if (CUR[code]) return [CUR[code][0], `<path class="sign" d="${CUR[code][1]}"/>`];
    let sign = '';
    try { sign = new Intl.NumberFormat('en', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find(p => p.type === 'currency').value; } catch (e) { /* не код */ }
    const size = Math.min(12, 20 / sign.length);
    return ['#7a8594', `<text x="10" y="${10 + size * .36}" font-size="${size}">${sign}</text>`];
  };
  // «Чем платил»: 💳 и 💵 из таблицы рисуем сами, валюта карты — из названия. Другой эмодзи показываем как есть
  const payIcon = x => {
    if (x.emoji !== '💳' && x.emoji !== '💵') return '';
    const [color, sign] = curLook(x.emoji === '💳' ? cardCur_(x.name) : '');
    return `<svg class="bank" viewBox="0 0 28 20" aria-hidden="true"><rect x="1" y="1" width="26" height="18" rx="4" fill="${color}"/>` + (x.emoji === '💳'
      ? `<path d="M1 6h26"/><g transform="translate(5.5 4.4) scale(.85)">${sign}</g>` : '<circle cx="14" cy="10" r="4"/>') + '</svg>';
  };
  // Валюта: монета вместо флага и пустого эмодзи. Другой эмодзи показываем как есть
  const coin = x => {
    if (x.emoji && !/\p{RI}/u.test(x.emoji)) return '';
    const [color, sign] = curLook(x.name);
    return `<svg class="coin" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="${color}"/>${sign}</svg>`;
  };
  const NUMS = ['amount', 'charged', 'rub', 'usd', 'fee', 'thb', 'atm', 'markup', 'op'];
  // Списки формы — вкладки таблицы (LISTS в Api.js): поле формы, подсказка в названии, слова для сообщения внизу
  const LISTS = {
    cats: { k: 'cat', ph: 'Название категории', what: ['Категория', 'а'] },
    curs: { k: 'cur', ph: 'Например, EUR', what: ['Валюта', 'а'] },
    sources: { k: 'source', ph: 'Например, Карта EUR', what: ['Способ оплаты', ''] },
  };
  // tab — 'add' (раздел kind) или 'stats'; hist — «История» под формой раскрыта, y — где на экране была кнопка «История», когда открыли запись; d — ответ load; f — поля формы (ключи как data в formData_); edit — ID исправляемой записи;
  // view — ID расхода, открытого карточкой (под формой исправления она остаётся: «Назад» и «Отмена» ведут в неё);
  // mode — кнопка «Вида»: 'once', 'reg' или '' — ни одна; pick — выбранный платёж: ID или 'new' (заводим новый), own и put — форма до и после него (pay), draft — форма расхода, пока правят сам платёж;
  // open — какие списки открыты, хотя пункт в них выбран: ключ LISTS или 'regular' (fold);
  // cal — месяц в открытом календаре, пусто — закрыт; pair — валюта и карта, к которым относится «Списано с карты»;
  // fix — список в режиме «Изменить» (ключ LISTS или 'regular'); ed — открытый редактор пункта { key, old, name, emoji }, old пустой — новый
  // stale — на экране данные прошлого запуска, свежие ещё идут с сервера (start)
  const S = { tab: 'add', kind: 'Расход', hist: false, y: null, d: null, f: {}, view: 0, edit: 0, ed: null, fix: '', mode: 'once', cal: '', pair: '', pick: 0, own: null, put: null, draft: null, open: {}, month: '', stats: null, busy: false, stale: false };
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
        throw new Error(read ? 'Сервер Google не ответил' : 'Сервер Google не ответил. Открой приложение заново и проверь в «Истории», записалось ли');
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

  let asking = false; // вопрос на экране
  const ask = text => {
    asking = true;
    return new Promise(ok => (tg && tg.isVersionAtLeast('6.2') ? tg.showConfirm(text, ok) : ok(confirm(text)))).finally(() => (asking = false));
  };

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
    if (S.tab === 'stats') loadStats(); // ушли в статистику, пока шла запись: прежние цифры устарели
  }

  /* ---------- форма ---------- */

  // Чистая форма; keep — оставить дату и валюту (другой раздел)
  function blank(keep) {
    S.f = { date: (keep && S.f.date) || S.d.today, cur: (keep && S.f.cur) || (S.d.curs[0] || {}).name, comment: '' };
    Object.assign(S, { edit: 0, ed: null, fix: '', mode: S.mode || 'once', cal: '', pick: 0, put: null, draft: null, open: {} });
  }
  const regMode = () => S.kind === 'Расход' && !S.edit && S.mode === 'reg';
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

  // В форме правки что-то изменили: поля не те, что в записи. «350» и 350, пусто и 0 — одно и то же
  const plain = (k, v) => (NUMS.includes(k) ? num(v) : v || '');
  function changed() {
    const was = S.edit && (S.d.recent.find(o => o.id === S.edit) || {}).data;
    return !!S.edit && Object.keys(S.f).some(k => !was || plain(k, S.f[k]) !== plain(k, was[k]));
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

  const chip = (act, v, label, on, k, aria, open, now) => `<button class="chip${on ? ' on" aria-pressed="true' : ''}" data-act="${act}" data-v="${esc(v)}"${k ? ` data-k="${k}"` : ''}${aria ? ` aria-label="${aria}"` : ''}${open == null ? '' : ` aria-expanded="${open}"`}${now ? ' aria-current="date"' : ''}>${label}</button>`;
  const shown = v => (v === 0 || v == null ? '' : String(v)); // 0 в необязательном поле — пустое поле
  // ✓ справа в поле: прячет клавиатуру, у цифровой клавиатуры iPhone своей «Готово» нет. В неактивном поле ничего не делает
  const done = input => `<span class="inp">${input}<button class="done" data-act="done" tabindex="-1" aria-label="Готово">✓</button></span>`;
  const field = (k, label, ph) => `<div><label>${label}</label>${done(`<input data-k="${k}" inputmode="decimal" autocomplete="off" enterkeyhint="done" value="${esc(shown(S.f[k]))}" placeholder="${ph || ''}">`)}</div>`;
  const text = (k, label, ph, max) => `<label>${label}</label>` + done(`<input data-k="${k}" autocomplete="off" enterkeyhint="done" value="${esc(S.f[k])}" placeholder="${ph || ''}"${max ? ` maxlength="${max}"` : ''}>`);
  // кнопки списка — одни значки. Режим «Изменить» выключается повторным нажатием на ✎, нажатием на ＋ или сам после «Сохранить»/«Удалить»
  const tools = (key, add) => '<span class="tools">' + add + chip('fix', key, svg(PEN_D), S.fix === key, '', 'Изменить') + '</span>';

  // Списки, кроме валют, сворачиваются: выбрали пункт — остаётся одна его плитка и стрелка рядом, она открывает список.
  // У платежей видно три ряда, остальное прокруткой. Пункты списка — { v, label, on }, btns — его кнопки в конце. Стрелка — отдельной кнопкой: нажатие на саму плитку сбрасывает выбор
  function chips(key, items, act, k, btns) {
    const fix = S.fix === key, one = key !== 'curs' && !fix && !S.open[key] && items.find(x => x.on);
    return `<div class="chips${key === 'regular' && !one ? ' roll' : ''}${fix ? ' fixing' : ''}" data-list="${key}">` +
      (one ? [one] : items).map(x => chip(act, x.v, x.label, x.on, k)).join('') + (one ? chip('unfold', key, DOWN, false, '', 'Показать список') : btns) + '</div>';
  }

  // Список из таблицы с «＋» и «✎»: в режиме «Изменить» нажатие открывает пункт в редакторе. bare — без кнопок
  function list(key, bare) {
    const L = LISTS[key], fix = S.fix === key, ed = !bare && S.ed && S.ed.key === key ? S.ed : null;
    const face = x => `<span>${(key === 'sources' && payIcon(x)) || (key === 'curs' && coin(x)) || esc(x.emoji ? x.emoji + ' ' : '')}${esc(x.name)}</span>`;
    let h = chips(key, S.d[key].map(x => ({ v: x.name, label: face(x), on: fix ? !!ed && ed.old === x.name : S.f[L.k] === x.name })),
      fix ? 'item' : 'set', fix ? key : L.k, bare ? '' : tools(key, chip('add', key, '＋', !!ed && !ed.old, '', 'Добавить')));
    if (ed) {
      h += `<div class="row" style="margin-top:8px"><input class="emoji" data-e="emoji" autocomplete="off" enterkeyhint="done" maxlength="16" value="${esc(ed.emoji)}" placeholder="😀" aria-label="Эмодзи">` +
        done(`<input id="ed-name" data-e="name" autocomplete="off" enterkeyhint="done" value="${esc(ed.name)}" placeholder="${L.ph}">`) + '</div>' +
        `<div class="row" style="margin-top:8px"><button class="btn small" data-act="saveItem">${ed.old ? 'Сохранить' : 'Добавить'}</button>` +
        (ed.old ? '<button class="btn small danger" data-act="delItem">Удалить</button>' : '') + '</div>';
    }
    return h;
  }

  const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  const wday = iso => (/^\d{4}-\d\d-\d\d$/.test(iso || '') ? new Date(iso).getUTCDay() : NaN); // NaN — в таблицу вписали не дату
  const ru = (iso, opts) => new Date(iso).toLocaleDateString('ru', Object.assign({ timeZone: 'UTC' }, opts));

  // Месяц и год выбранного дня, справа «сегодня» или «вчера», под ними календарь и шесть дней, сегодня справа; выбранный не из них — на месте самого старого.
  // Полная дата — в подписях кнопок для экранного диктора
  function dateRow() {
    const t = S.d.today, v = S.f.date, days = [5, 4, 3, 2, 1, 0].map(n => shiftIso_(t, -n)), far = !days.includes(v), ok = wday(v) >= 0;
    const near = d => (d === t ? 'сегодня' : d === days[4] ? 'вчера' : '');
    const title = (d, year) => cap_(near(d) || ru(d, { weekday: 'long' })) + ', ' + ru(d, { day: 'numeric', month: 'long' }) +
      (year && d.slice(0, 4) !== t.slice(0, 4) ? ' ' + d.slice(0, 4) : ''); // у шести дней года нет и 1 января: «Вчера, 31 декабря»
    const pick = (d, label, year) => chip('set', d, label + Number(d.slice(8)), d === v, 'date', title(d, year), null, d === t);
    const month = iso => monthTitle_(iso).replace(/\d+/, '<span>$&</span>');
    if (far && ok) days[0] = v;
    let cal = '';
    if (S.cal) {
      const first = S.cal + '-01', all = Array.from({ length: 31 }, (_, i) => shiftIso_(first, i)).filter(d => d.startsWith(S.cal));
      // .veil — прозрачная, на весь экран: нажатие мимо календаря закрывает его и не попадает в форму
      cal = `<i class="veil" data-act="cal"></i><div class="cal"><div><div class="lab"><b>${month(first)}</b>` +
        chip('turn', -1, svg('M14.5 6l-6 6 6 6'), false, '', 'Предыдущий месяц') + chip('turn', 1, svg('M9.5 6l6 6-6 6'), false, '', 'Следующий месяц') + '</div>' +
        '<div class="days">' + [...WD.slice(1), WD[0]].map(x => `<small>${x}</small>`).join('') + '<i></i>'.repeat((wday(first) + 6) % 7) +
        all.map(d => pick(d, '', true)).join('') + '</div></div></div>';
    }
    return `<div class="lab"><b>${ok ? month(v) : esc(v) || 'Без даты'}</b><em>${near(v)}</em></div><div class="week">` +
      chip('cal', '', CAL, !!S.cal, 'date', 'Выбрать дату в календаре', !!S.cal) + cal +
      days.map(d => pick(d, `<small>${WD[wday(d)]}</small>`, d === v && far)).join('') + '</div>';
  }

  const BACK = BB ? '' : '<button class="back" data-act="back" aria-label="Назад">‹</button>';
  const head = (title, tools = '') => `<div class="row head">${BACK}<h2 class="grow">${title}</h2>${tools}</div>`;

  // «Вид»: у регулярного — блок с платежами, выбрали — в нём одна плитка. Ни одна кнопка не нажата — обычный расход
  function kindHtml() {
    const items = S.d.regular.map(p => ({ v: p.id, label: `<span>${esc(emoji(p.cat) + p.name)}</span>` + (p.plan ? '<b>' + esc(money(p.plan, p.cur)) + '</b>' : ''), on: S.pick === p.id }));
    return '<label>Вид</label><div class="chips">' + chip('mode', 'once', ONCE + '<span>Разовый</span>', S.mode === 'once') +
      chip('mode', 'reg', REPEAT + '<span>Регулярный</span>', S.mode === 'reg', '', '', S.mode === 'reg') + '</div>' +
      (S.mode === 'reg' ? '<div class="panel">' + chips('regular', items, 'reg', '', tools('regular', chip('reg', 'new', '＋', S.pick === 'new', '', 'Добавить'))) + '</div>' : '');
  }

  // Платёж p подставляет категорию, сумму с валютой и название в комментарий; null — платежа больше нет. Вписанное до платежа остаётся:
  // комментарий и сумма, а с ней и валюта, если она выбрана и не первая в списке — ту могли просто не менять.
  // own — форма без платежа, put — сразу после подстановки: по ней видно, что потом поправили руками
  function pay(p) {
    const f = S.f, sum = () => [num(f.amount), f.cur, f.source].join(); // к чему относится «Списано с карты»
    if (S.put) {
      const was = sum(), same = k => (k === 'cur' && !f.cur) || plain(k, f[k]) === plain(k, S.put[k]), own = S.own; // сброшенная валюта — не исправленная
      // другой платёж: поправленное под прежний ему не подходит, а вписанное ещё до прежнего — подходит
      if (p) {
        ['amount', 'comment'].forEach(k => (f[k] = same(k) ? own[k] : own[k] && f[k]));
        Object.assign(f, { cur: own.cur, cat: own.cat });
      } else [['amount', 'cur'], ['cat'], ['comment']].forEach(ks => ks.every(same) && ks.forEach(k => (f[k] = own[k])));
      if (sum() !== was) f.charged = sum() === S.own.sum ? S.own.charged : '';
    }
    S.put = null;
    if (!p) return;
    S.own = Object.assign({ sum: sum() }, f);
    if (!f.amount) Object.assign(f, { amount: p.plan || '', cur: p.cur });
    else if (!f.cur || f.cur === S.d.curs[0].name) f.cur = p.cur;
    Object.assign(f, { cat: p.cat, comment: f.comment || p.name });
    if (sum() !== S.own.sum) f.charged = '';
    S.put = Object.assign({}, f);
  }

  // Правка самого платежа занимает те же поля: форма расхода ждёт в draft
  function endFix() { const f = S.draft; blank(); S.f = f; }

  function formHtml() {
    const f = S.f, k = S.kind, d = S.d;
    if (S.view && !S.edit && !one()) S.view = 0; // открытую запись удалили здесь или в таблице
    if (S.view && !S.edit) return viewHtml(one());
    let h = k === 'Расход' ? (S.edit ? head('Изменить #' + S.edit) : '') : S.edit
      ? `<div class="row month"><h2 class="grow">Исправить #${S.edit}</h2><button class="btn small ghost" data-act="closeEdit">Закрыть</button></div>`
      : `<div class="month"><h2>${icon(k)}${TABS.find(x => x[0] === k)[1]}</h2></div>`;

    if (k === 'Расход') {
      const card = convCur_(f);
      h += '<div class="card">';
      if (S.fix === 'regular') h += kindHtml(); // правят сам платёж — полей расхода нет
      if (S.fix === 'regular' && !S.pick) return h + '<div class="hint">Нажми на платёж, чтобы изменить его</div></div>';
      if (S.fix === 'regular') {
        return h + text('name', 'Название', '', 60) + field('amount', 'Сумма') + '<div style="margin-top:8px">' + list('curs', true) + '</div>' +
          '<label>Категория</label>' + list('cats', true) + '</div>' +
          `<button id="save" class="btn" data-act="saveReg"${S.busy || !complete() ? ' disabled' : ''}>Сохранить</button>` +
          '<button class="btn danger" data-act="unreg">Удалить</button>';
      }
      // «Вид» раньше суммы: платёж её заполняет
      h += dateRow() + (S.edit ? '' : kindHtml()) + (S.pick === 'new' ? text('name', 'Название платежа', 'например, Интернет', 60) : '') +
        field('amount', 'Сумма') + '<div style="margin-top:8px">' + list('curs') + '</div>' +
        '<label>Чем платил</label>' + list('sources') +
        (card ? field('charged', 'Списано с карты, ' + card) : '') +
        '<label>Категория</label>' + list('cats') +
        text('comment', 'Комментарий', 'Необязательно') + '</div>';
    }
    if (k === 'Перевод') {
      h += '<div class="card">' + dateRow() + '<div class="grid2">' + field('rub', 'Перевёл, RUB') + field('usd', 'Пришло, USD') + '</div>' +
        field('fee', 'Комиссия, RUB', '0') + text('comment', 'Комментарий', 'Необязательно') + '</div>';
    }
    if (k === 'Снятие') {
      h += '<div class="card">' + dateRow() + '<div class="grid2">' + field('thb', 'Выдано, THB') + field('atm', 'Access fee, THB', '0') +
        field('markup', 'Mark-up, %', 'нет') + field('op', 'Total amount, USD', 'нет') + '</div>' +
        '<div class="hint" style="margin-top:6px">Mark-up и total amount — с чека, если банкомат сам перевёл в USD</div>' +
        field('usd', 'Списано с карты всего, USD') + text('comment', 'Комментарий', 'Необязательно') + '</div>';
    }
    if (k === DEPOSIT) {
      const held = d.deposits.filter(x => x.status !== 'Возвращён');
      if (held.length) {
        h += '<div class="card"><h3>Внесённые залоги</h3>' + held.map(x => `<div class="item"><div class="grow">${esc(x.name)}` +
          `<div class="hint">${esc(money(x.amount, x.cur) + (x.date ? ' · с ' + day(x.date) : ''))}</div></div>` +
          `<button class="btn small ghost" data-act="returned" data-v="${x.id}">Вернули</button></div>`).join('') + '</div>';
      }
      h += '<div class="card"><h3>Новый залог</h3>' + text('name', 'За что', 'аренда квартиры') + field('amount', 'Сумма') +
        '<div style="margin-top:8px">' + list('curs') + '</div>' + '<label>Когда внёс</label>' + dateRow() + '</div>';
    }
    h += `<div id="calc" class="calc hint">${calcText()}</div>`;
    h += `<button id="save" class="btn" data-act="save"${S.busy || !complete() ? ' disabled' : ''}>Сохранить</button>`;
    if (S.edit) return h + (k === 'Расход' ? '<button class="btn ghost" data-act="closeEdit">Отмена</button>'
      : `<button class="btn danger" data-act="cancelOp" data-v="${S.edit}">Отменить запись</button>`);
    const past = histHtml(k);
    if (past) h += `<button class="btn ghost more" data-act="hist" aria-expanded="${S.hist}">${S.hist ? 'Скрыть историю' : 'История'}</button>` + (S.hist ? past : '');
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
    scrollTo(0, 0);
    const listed = fresh && (r.regular.find(p => norm_(p.name) === norm_(name)) || { name }).name; // как записан во вкладке
    return (was ? 'Исправлено #' : 'Записано #') + r.id + (fresh ? ' · «' + listed + '» в регулярных' : '');
  }

  /* ---------- история ---------- */

  const dayTitle = iso => (wday(iso) >= 0 ? (iso === S.d.today ? 'Сегодня' : WD[wday(iso)]) + ', ' + dmy_(iso) : esc(iso) || 'Без даты');
  const odd = o => !TABS.some(x => x[0] === o.type); // тип в таблице вписан с ошибкой: запись видна в «Расходе», исправить её можно только в таблице

  // История раздела по дням, новые сверху; пусто — записей нет. У «Залога» — возвращённые, по дню возврата: внесённые — над формой
  function histHtml(kind) {
    const list = kind === DEPOSIT ? S.d.deposits.filter(x => x.status === 'Возвращён').map(x => Object.assign({}, x, { from: x.date, date: x.returnedAt })) : S.d.recent.filter(o => o.type === kind || (kind === 'Расход' && odd(o)));
    let h = '', last = null;
    list.sort((a, b) => String(b.date).localeCompare(a.date) || b.id - a.id).forEach(o => {
      if (o.date !== last) h += (last === null ? '' : '</div>') + `<h3 class="day">${dayTitle(o.date)}</h3><div class="card">`;
      last = o.date;
      h += kind === DEPOSIT ? itemHtml(o.name, o.from ? 'внесён ' + day(o.from) : '', esc(money(o.amount, o.cur))) : opHtml(o);
    });
    return last === null ? '' : h + '</div>';
  }

  const itemHtml = (title, sub, sum, more = '', attrs = 'class="item"', em = '') => `<div ${attrs}>${em}<div class="grow"><div class="t">${esc(title)}</div><div class="hint">${esc(sub)}</div></div>` +
    (sum ? `<div class="sum">${sum}</div>` : '') + more + '</div>';

  // Пополнение и снятие: нажатие на активную запись открывает её в форме, у отменённой — «Удалить»
  function opHtml(o) {
    if (o.type === 'Расход' || odd(o)) return expHtml(o);
    return itemHtml(money(o.amount, o.cur) + ' → ' + money(o.got, o.gotCur),
      ['#' + o.id, 'курс ' + fmt_(o.rate), o.comment, o.data ? '' : 'отменена'].filter(Boolean).join(' · '), '',
      o.data ? '' : `<button class="btn small danger" data-act="del" data-v="${o.id}">Удалить</button>`,
      o.data ? `class="item tap" data-act="open" data-v="${o.id}"` : 'class="item off"');
  }

  const typeOf = o => o.type || 'Без типа';
  const charged = o => (o.charged ? esc(money(o.charged, cardCur_(o.source) || '')) : '');
  // Нажатие на расход открывает карточку. С опечаткой в типе — только отменённый: его там можно удалить, активный исправляют в таблице
  const opens = o => o.type === 'Расход' || (odd(o) && !o.data);
  const one = () => S.d.recent.find(o => o.id === S.view && opens(o));

  // Расход: главное — комментарий, нет его — категория. С опечаткой в типе — ещё тип и номер, чтобы найти в таблице
  function expHtml(o) {
    return itemHtml(o.comment || o.cat || typeOf(o),
      [odd(o) ? typeOf(o) + ' #' + o.id : '', o.comment ? o.cat : '', o.source, o.data ? '' : 'отменён'].filter(Boolean).join(' · '),
      esc(money(o.amount, o.cur)) + (o.charged ? `<div class="hint">${charged(o)}</div>` : ''), '',
      (opens(o) ? `data-act="open" data-v="${o.id}" ` : '') + `class="item${opens(o) ? ' tap' : ''}${o.data ? '' : ' off'}"`, `<span class="em">${esc(emoji(o.cat).trim())}</span>`);
  }

  // Карточка расхода: карандаш — форма, корзина отменяет, у отменённого — удаляет из таблицы
  function viewHtml(o) {
    const off = !o.data, title = esc(emoji(o.cat) + (o.cat || typeOf(o)));
    const tool = (act, label, d) => `<button class="tool ${act}" data-act="${act}" data-v="${o.id}" aria-label="${label}">${svg(d)}</button>`;
    const row = (label, v, cls = '') => (v ? `<div class="${cls}"><label>${label}</label><div class="val">${v}</div></div>` : '');
    return (off ? head(`<s>${title}</s>`, tool('del', 'Удалить запись', BIN_D))
      : head(title, tool('edit', 'Изменить', PEN_D) + tool('cancelOp', 'Отменить запись', BIN_D))) +
      `<div class="hint stamp">${esc(typeOf(o))} #${o.id}${off ? ', отменён' : ''}</div><div class="card two">` +
      row('Дата', dayTitle(o.date)) + row('Сумма', esc(money(o.amount, o.cur))) + row('Чем платил', esc(o.source)) +
      row('Списано с карты', charged(o) + (o.charged && o.rate ? `<div class="hint">курс ${fmt_(o.rate)} ${esc(o.pair)}</div>` : '')) +
      row('Комментарий', esc(o.comment), 'wide') + '</div>';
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
    if (Object.keys(s.back).length) moves.push(line(icon(DEPOSIT) + 'Вернулись залоги', many(s.back)));
    if (t) moves.push(line(`${icon('Перевод')}Пополнения (${t.count})<div class="hint">курс ${fmt_(t.rub / t.usd)} RUB/USD</div>`, money(t.rub, 'RUB') + `<div class="hint">→ ${money(t.usd, 'USD')}</div>`));
    if (w) {
      const fees = [['access fee', w.atm, 'THB'], ['наценка курса', w.markup, 'USD'], ['банк', w.bank, 'USD']].filter(x => x[1]).map(x => x[0] + ' ' + money(x[1], x[2]));
      moves.push(line(`${icon('Снятие')}Снятия (${w.count})<div class="hint">курс ${fmt_(w.thb / w.usd)} THB/USD${fees.length ? '<br>' + fees.join(' · ') : ''}</div>`,
        money(w.usd, 'USD') + `<div class="hint">→ ${money(w.thb, 'THB')}</div>`));
    }
    if (moves.length) h += '<div class="card"><h3>Обмен и возвраты</h3>' + moves.join('') + '</div>';
    return h;
  }

  /* ---------- действия и запуск ---------- */

  const ACT = {
    // из статистики в тот же раздел — к начатой форме, в другой раздел — к чистой; повторное нажатие закрывает исправление и карточку без вопроса
    tab: v => {
      const stats = v === 'stats';
      if (v === S.kind && S.tab === 'add' && (S.edit || S.view) && !S.busy) { S.view = 0; return S.edit ? ACT.closeEdit() : render(); }
      if (!stats && v !== S.kind) { Object.assign(S, { kind: v, hist: false, view: 0, y: null }); blank(!S.edit); } // дата исправляемой записи новой не нужна
      S.tab = stats ? v : 'add';
      scrollTo(0, 0); // до render: он вернёт на место в истории, если запись закрылась, пока смотрели статистику
      render();
      if (stats) loadStats();
    },
    hist: () => { S.hist = !S.hist; render(); },
    mode: v => {
      if (S.fix === 'regular') endFix();
      pay(null);
      Object.assign(S, { mode: S.mode === v ? '' : v, pick: 0 });
      render();
      reveal('regular');
    },
    // нажали на выбранное — сбросить (дату — нет). Валюта или карта стала другой — прежнее «Списано с карты» не подходит; сбросили и выбрали ту же — подходит
    set: (v, k) => {
      const f = S.f, pair = () => f.cur && f.source && f.cur + ' ' + f.source;
      if (k === 'date') { f.date = v; return calendar('', `.week > [data-v="${v}"]`); }
      S.pair = pair() || S.pair;
      f[k] = f[k] === v ? '' : v;
      if (pair() && pair() !== S.pair) f.charged = '';
      const key = { cat: 'cats', source: 'sources' }[k];
      if (key && S.ed && S.ed.key === key) S.ed = null; // список свернётся, редактор нового пункта остался бы без «＋»
      key && f[k] ? fold(key, false) : render();
    },
    unfold: key => fold(key, true),
    cal: () => calendar(S.cal ? '' : (wday(S.f.date) >= 0 ? S.f.date : S.d.today).slice(0, 7)),
    turn: n => calendar(shiftMonth_(S.cal, n), `[data-act=turn][data-v="${n}"]`),
    // нажали на платёж (на выбранный — сбросить) или «＋» (new). В режиме «Изменить» — поля самого платежа
    reg: id => {
      const p = id === 'new' ? null : S.d.regular.find(x => x.id === Number(id));
      if (p && S.fix === 'regular') {
        Object.assign(S, { pick: p.id, ed: null, f: { name: p.name, amount: p.plan || '', cur: p.cur, cat: p.cat } });
        render();
        return toView($app.querySelector('[data-k=name]'));
      }
      if (S.fix === 'regular') endFix(); // ＋ из режима «Изменить» — выйти из него
      if (p && p.id === S.pick) { pay(null); S.pick = 0; return render(); }
      pay(p);
      Object.assign(S, { pick: p ? p.id : 'new', ed: null, open: {} });
      fold('regular', false);
      if (!p) document.querySelector('input[data-k="name"]').focus();
    },
    saveReg: () => run(async () => {
      const id = S.pick, r = await api('saveRegular', { id, data: payload() });
      setData(r);
      endFix();
      return 'Платёж «' + r.regular.find(p => p.id === id).name + '» сохранён';
    }),
    unreg: () => {
      const p = S.d.regular.find(x => x.id === S.pick);
      ask('Удалить «' + p.name + '» из регулярных платежей? Записанные расходы останутся.').then(yes => yes && run(async () => {
        setData(await api('removeRegular', { id: p.id }));
        endFix();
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
      if (S.fix === 'regular') endFix();
      else if (key === 'regular') { pay(null); const f = S.f; blank(); S.draft = f; }
      S.fix = on ? key : '';
      S.ed = null;
      render();
      reveal(key); // у платежей дата над списком пропадает и возвращается
    },
    item: (name, key) => { const x = S.d[key].find(y => y.name === name); S.ed = { key, old: x.name, name: x.name, emoji: x.emoji }; render(); toView(document.getElementById('ed-name')); },
    saveItem: () => {
      const ed = S.ed, L = LISTS[ed.key];
      run(async () => {
        const r = await api('saveItem', { list: ed.key, old: ed.old, name: ed.name, emoji: ed.emoji });
        setData(r);
        if (!ed.old) S.f[L.k] = r.name; // новый — сразу выбран, переименованный остаётся выбранным
        else [S.f, S.own, S.put].forEach(f => { if (f && f[L.k] === ed.old) f[L.k] = r.name; });
        Object.assign(S, { ed: null, fix: '', open: {} });
        return L.what[0] + ' «' + r.name + '» ' + (ed.old ? 'сохранен' : 'добавлен') + L.what[1];
      }).then(() => reveal(ed.key));
    },
    delItem: () => {
      const ed = S.ed, L = LISTS[ed.key];
      ask('Удалить «' + ed.old + '» из списка? Старые записи останутся как есть.').then(yes => yes && run(async () => {
        setData(await api('removeItem', { list: ed.key, name: ed.old }));
        if (S.f[L.k] === ed.old) S.f[L.k] = '';
        Object.assign(S, { ed: null, fix: '', open: {} });
        return L.what[0] + ' «' + ed.old + '» удален' + L.what[1];
      }).then(() => reveal(ed.key)));
    },
    save: () => run(save),
    open: id => {
      const o = S.d.recent.find(x => x.id === Number(id)), exp = S.kind === 'Расход';
      if (!o || !(exp ? opens(o) : o.data)) return render(); // отменили или удалили в другом месте, а строка на экране старая
      S.y = $app.querySelector('[data-act=hist]').getBoundingClientRect().top;
      if (!exp) return ACT.edit(id);
      S.view = o.id;
      render();
      scrollTo(0, 0);
    },
    edit: id => {
      const o = S.d.recent.find(x => x.id === Number(id));
      Object.assign(S, { f: Object.assign({}, o.data), edit: o.id, ed: null, fix: '', pick: 0, open: {} });
      render();
      scrollTo(0, 0);
    },
    closeEdit: () => { blank(); scrollTo(0, 0); render(); },
    // кнопка «Назад» и смахивание. «Отмена» и «Закрыть» — closeEdit, без вопроса
    back: () => {
      if (changed()) return ask('Закрыть без сохранения? Изменения пропадут.').then(yes => yes && ACT.closeEdit());
      if (S.edit) return ACT.closeEdit();
      S.view = 0;
      render();
    },
    cancelOp: id => ask('Отменить запись #' + id + '? Её комиссии тоже отменятся.').then(yes => yes && run(async () => {
      setData(await api('cancelOp', { id: Number(id) }));
      if (S.edit) blank(); // из карточки расхода — начатая новая запись остаётся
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

  // Если el и так на экране, страница стоит на месте
  const toView = el => el?.scrollIntoView({ block: 'nearest' });
  // Список открылся или свернулся: на экране выбранный пункт, а если его нет — начало списка. Конец длинного списка листают.
  // У платежей вместо начала — сам список: он невысокий, а место внутри него остаётся прежним
  function reveal(key) {
    const el = $app.querySelector(`[data-list=${key}]`);
    toView(el?.querySelector('.on') || (el?.matches('.roll') ? el : el?.firstElementChild));
  }
  function fold(key, open) { S.open[key] = open; render(); reveal(key); }
  // Открыть календарь на месяце m, пусто — закрыть. at — на какую кнопку вернуть фокус, если нажали с клавиатуры: render создаёт их заново
  function calendar(m, at = '[data-act=cal]') {
    const kb = document.activeElement.matches('main button');
    S.cal = m;
    render();
    if (kb) $app.querySelector(at)?.focus();
    toView($app.querySelector('.cal'));
  }

  // Список платежей прокручен не до конца — у этого края он тает
  const fade = el => { el.classList.toggle('up', el.scrollTop > 0); el.classList.toggle('down', el.scrollTop + el.clientHeight < el.scrollHeight - 1); };
  document.addEventListener('scroll', e => e.target.classList?.contains('roll') && fade(e.target), true);

  // Экран по состоянию S — в el: это $app или предыдущий экран под смахиванием. scroller — что прокручивать
  function draw(el, scroller) {
    const y = el.querySelector('.roll')?.scrollTop || 0;
    el.innerHTML = S.tab === 'stats' ? statsHtml() : formHtml();
    const roll = el.querySelector('.roll');
    if (roll) { roll.scrollTop = y; fade(roll); }
    if (S.busy) el.querySelectorAll('button').forEach(b => (b.disabled = true));
    else if (S.stale) el.querySelectorAll(STALE).forEach(b => (b.disabled = true));
    if (S.y == null || S.edit || S.view || S.tab !== 'add') return;
    // запись закрыли — на то же место в истории. Считаем от кнопки «История»: форма над ней могла стать короче или длиннее
    const more = el.querySelector('[data-act=hist]');
    if (more) scroller.scrollTop += more.getBoundingClientRect().top - S.y;
    S.y = null;
  }

  function render() {
    drop();
    document.querySelectorAll('nav button').forEach(b => {
      const v = b.dataset.v;
      const on = v === (S.tab === 'stats' ? S.tab : S.kind);
      b.classList.toggle('on', on);
      b.setAttribute('aria-current', on);
      b.disabled = S.busy && v !== 'stats' && v !== S.kind; // идёт запись: другой раздел стёр бы форму, а при ошибке ввод должен остаться
    });
    draw($app, document.scrollingElement);
    if (BB) BB[S.view && S.tab === 'add' ? 'show' : 'hide']();
    // где есть смахивание, Telegram не тянет окно вниз за пальцем, который пошёл наискось
    if (tg && tg.isVersionAtLeast('7.7')) tg[S.tab === 'add' && (S.edit || S.view) ? 'disableVerticalSwipes' : 'enableVerticalSwipes']();
  }

  /* ---------- смахивание назад ---------- */

  // Касание, которое может стать смахиванием: x, y, t — где и когда началось; dx — на сколько уехал экран; under — предыдущий экран под ним;
  // free — палец убрали, экран доезжает сам
  let drag = null;

  // Под экраном — то, что покажет «Назад»
  function lift() {
    const was = Object.assign({}, S), under = drag.under = document.createElement('main');
    under.className = 'under';
    under.inert = true;
    document.body.append(under);
    if (S.edit) blank(); else S.view = 0;
    draw(under, under);
    Object.assign(S, was);
    document.body.classList.add('swipe');
  }

  function drop() {
    if (drag?.under) {
      drag.under.remove();
      document.body.classList.remove('swipe');
      $app.style.transform = '';
    }
    drag = null;
  }

  const move = x => ($app.style.transform = `translateX(${x}px)`);

  // Палец убрали. back — хватило, чтобы вернуться; изменённая форма сначала встаёт на место, потом ACT.back спрашивает
  async function release(back) {
    if (!drag || drag.free) return;
    if (!drag.under) { drag = null; return; }
    drag.free = true;
    const away = back && !changed(), from = $app.style.transform;
    if (away) S.busy = true; // ещё одно «Назад», пока экран уезжает, закрыло бы и следующий
    await $app.animate({ transform: [from, move(away ? innerWidth : 0)] }, { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200, easing: 'ease-out' }).finished;
    if (away) S.busy = false;
    drop();
    if (back && !asking) ACT.back();
  }

  document.addEventListener('touchstart', e => {
    if (e.touches.length > 1) return release(false);
    if (e.target.matches('input:focus')) return; // в поле, где печатают, палец листает текст и двигает курсор
    if (!S.busy && !asking && !S.cal && !drag?.under && S.tab === 'add' && (S.edit || S.view)) drag = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp, dx: 0 };
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (!drag || drag.free) return;
    const dx = e.touches[0].clientX - drag.x, dy = Math.abs(e.touches[0].clientY - drag.y);
    if (!drag.under) {
      if (Math.hypot(dx, dy) < 6) return; // решаем раньше, чем iPhone начнёт прокрутку (около 10px): потом её не остановить
      if (dx <= dy || !e.cancelable) { drag = null; return; }
      lift();
    }
    e.preventDefault();
    drag.dx = Math.max(0, dx);
    move(drag.dx);
  }, { passive: false });
  // дальше трети экрана или быстрым коротким движением
  document.addEventListener('touchend', e => release(!!drag && (drag.dx > innerWidth / 3 || (drag.dx > 40 && drag.dx / (e.timeStamp - drag.t) > .4))));
  document.addEventListener('touchcancel', () => release(false));

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled || (S.busy && b.dataset.act !== 'tab')) return;
    if (S.cal && !b.closest('.week')) calendar(''); // нижнее меню, а с клавиатуры — любая кнопка формы
    ACT[b.dataset.act](b.dataset.v, b.dataset.k);
  });
  document.addEventListener('input', e => {
    if (e.target.dataset.e) { S.ed[e.target.dataset.e] = e.target.value; return; } // редактор пункта списка
    const k = e.target.dataset.k;
    if (!k) return;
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
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.target.blur();
    if (e.key === 'Escape' && S.cal) calendar('');
  });
  // клавиатура открылась — Telegram сделал окно приложения ниже: поле, где печатаешь, — на середину экрана, а не к самой клавиатуре
  addEventListener('resize', () => {
    const a = document.activeElement;
    if (a.tagName === 'INPUT') a.scrollIntoView({ block: 'center' });
  });

  async function start() {
    document.querySelector('nav').innerHTML = TABS.map(([v, label]) => `<button data-act="tab" data-v="${v}">${icon(v)}${label}</button>`).join('');
    if (tg) {
      tg.ready();
      tg.expand();
      if (tg.isVersionAtLeast('6.1')) { tg.setHeaderColor('secondary_bg_color'); tg.setBackgroundColor('secondary_bg_color'); }
      // поля ввода — в теме Telegram, даже если у телефона другая
      const scheme = () => (document.documentElement.style.colorScheme = tg.colorScheme);
      scheme();
      tg.onEvent('themeChanged', scheme);
      if (BB) BB.onClick(() => { if (!S.busy && !asking) ACT.back(); });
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
    if (!S.edit) [S.f, S.draft].forEach(f => { if (f && f.date === was) f.date = d.today; }); // дату за это время поменять не могли: ставим настоящее «Сегодня»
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
    drop();
    S.edit = S.view = 0; // смахивать с экрана ошибки некуда
    document.querySelector('nav').hidden = true; // могла быть видна с данными прошлого запуска
    if (BB) BB.hide();
    $app.innerHTML = `<div class="card">Не загрузилось: ${esc(e.message || e)}<br><br><button class="btn" data-act="reload">Повторить</button></div>`;
  });
})();
