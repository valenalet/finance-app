// API для приложения (Mini App) и общая с чат-ботом запись операций.
// Страница шлёт POST без ?s= с JSON {action, v, initData, ...}; doPost (Main.js) передаёт его в apiPost_.
// Отвечаем JSON {ok: true, result} или {ok: false, error}. Ответ ContentService уходит редиректом 302 — браузер проходит его сам.

const API_VERSION = 3; // страница шлёт свой номер; другой — «обнови приложение», чтобы старая страница не записала по-старому
// Комментарии строк-комиссий: по ним комиссия находится при исправлении операции
const FEE = { transfer: 'Комиссия за перевод', atm: 'Access fee банкомата', markup: 'Наценка курса банкомата', bank: 'Комиссия банка' };
const DEPOSIT_CAT = '🔒 Залоги'; // псевдокатегория статистики: залог — расход месяца внесения
const RECENT = 30; // сколько последних записей отдаёт load

const API = {
  load: () => apiLoad_(),
  stats: req => statsData_(/^\d{4}-\d\d$/.test(req.month) ? req.month : today_().slice(0, 7)),
  // newRegular: название нового регулярного платежа — он заводится вместе с расходом; без комментария расход подписан названием
  saveOp: req => {
    const d = formData_(req.type, req.data);
    if (req.newRegular && !req.id) { const name = ensureRegular_(req.type, d, req.newRegular); d.comment = d.comment || name; }
    const op = storeOp_(req.type, d, req.id ? Number(req.id) : null);
    if (!op) throw new Error('Эту запись уже нельзя исправить: она отменена или удалена');
    return Object.assign({ id: op.id }, apiLoad_());
  },
  cancelOp: req => { const op = findOp_(Number(req.id)); if (op && op.status !== CANCELLED) markCancelled_(op.id); return apiLoad_(); },
  deleteOp: req => {
    const op = findOp_(Number(req.id));
    if (op && op.status !== CANCELLED) throw new Error('Удалить можно только отменённую запись');
    if (op) eraseOp_(op.id);
    return apiLoad_();
  },
  // Пункт списка формы (LISTS): новый или правка пункта old — название и эмодзи
  saveItem: req => Object.assign({ name: saveItem_(req.list, req.old, req.name, req.emoji) }, apiLoad_()),
  removeItem: req => { removeItem_(req.list, req.name); return apiLoad_(); },
  addDeposit: req => { const x = addDeposit_(depositData_(req.data)); return Object.assign({ id: x.id }, apiLoad_()); },
  returnDeposit: req => { returnDepositRow_(Number(req.id)); return apiLoad_(); },
  saveRegular: req => {
    const p = readRegular_().find(x => Number(x.id) === Number(req.id)), d = req.data || {};
    if (!p) throw new Error('Этого платежа уже нет');
    writeRegular_(Object.assign(p, { name: regularName_(d.name, p.id), cat: inList_('cats', d.cat, 'Категория'),
      cur: inList_('curs', d.cur, 'Валюта'), plan: amount_(d, 'amount', 'Сумма', true) || '' }));
    return apiLoad_();
  },
  // Строка платежа стирается; расходы, записанные по нему, остаются
  removeRegular: req => { const p = readRegular_().find(x => Number(x.id) === Number(req.id)); if (p) deleteRows_('regular', [p.row]); return apiLoad_(); },
};

function apiPost_(e) {
  let out;
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const user = checkInit_(req.initData);
    if (String(user.id) !== prop_('ALLOWED_USER_ID')) throw new Error('Нет доступа');
    out = { ok: true, result: apiRun_(req) };
  } catch (err) {
    console.error(err && err.stack || err);
    out = { ok: false, error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// Действие под тем же локом, что и webhook: addOp_ выдаёт ID под ним, а readOps_ может дописать курс даже при чтении.
// Тестовый режим страницы вызывает его напрямую, без подписи.
function apiRun_(req) {
  if (Number(req.v) !== API_VERSION) throw new Error('Приложение обновилось: закрой его и открой заново');
  const action = own_(API, req.action) ? API[req.action] : null;
  if (!action) throw new Error('Неизвестное действие: ' + req.action);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  props_ = null; // пока ждали очередь, другой запрос мог выдать ID — перечитываем LAST_OP_ID
  try {
    return action(req);
  } finally {
    try { flushWrites_(); } finally { lock.releaseLock(); }
  }
}

// Подпись Telegram Mini App: HMAC-SHA256 всех полей initData, кроме hash, ключом HMAC('WebAppData', токен бота).
// Подделать без токена нельзя; подпись старше суток не принимаем.
function checkInit_(initData) {
  if (!initData) throw new Error('Открой приложение кнопкой в боте');
  const params = {};
  String(initData).split('&').forEach(kv => {
    const i = kv.indexOf('=');
    const dec = s => decodeURIComponent(s.replace(/\+/g, ' '));
    params[dec(kv.slice(0, i))] = dec(kv.slice(i + 1));
  });
  const hash = params.hash;
  delete params.hash;
  const check = Object.keys(params).sort().map(k => k + '=' + params[k]).join('\n');
  const secret = Utilities.computeHmacSha256Signature(prop_('TELEGRAM_TOKEN'), 'WebAppData');
  const sign = Utilities.computeHmacSha256Signature(Utilities.newBlob(check).getBytes(), secret);
  const hex = sign.map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
  if (!hash || hex !== hash) throw new Error('Подпись Telegram не сошлась');
  if (Date.now() / 1000 - Number(params.auth_date) > 86400) throw new Error('Сессия устарела: закрой приложение и открой заново');
  return JSON.parse(params.user);
}

// ---------- Что отдаём странице ----------

function apiLoad_() {
  const today = today_(), ops = readOps_(), list = key => items_(key).map(x => ({ name: x.name, emoji: x.emoji }));
  const transferred = {}; // { 'yyyy-MM': RUB } — подсказка «уже переведено за месяц» для даты из формы
  ops.filter(o => o.type === TYPE.transfer && o.status === ACTIVE).forEach(o => {
    const m = o.date.slice(0, 7);
    transferred[m] = (transferred[m] || 0) + Number(o.amount);
  });
  return {
    today,
    cats: list('cats'), curs: list('curs'), sources: list('sources'),
    regular: regularStates_(today.slice(0, 7)).map(p => ({ id: p.id, name: p.name, cat: p.cat || 'Прочее', cur: p.cur, plan: Number(p.plan) || 0 })),
    deposits: readDeposits_().map(x => ({ id: x.id, name: x.name, amount: Number(x.amount), cur: x.cur, status: x.status, date: x.date, returnedAt: x.returnedAt })),
    transferred,
    recent: ops.filter(o => !o.parent).sort((a, b) => b.id - a.id).slice(0, RECENT).map(opView_),
  };
}

// Строка «Истории»: поля операции и data — данные для формы «Исправить» (только у активной)
function opView_(op) {
  const n = v => Number(v) || 0;
  return {
    id: op.id, type: op.type, status: op.status, date: op.date, cat: op.cat, source: op.source, comment: op.comment,
    amount: n(op.amount), cur: op.cur, charged: n(op.charged), got: n(op.got), gotCur: op.gotCur, rate: n(op.rate), pair: op.pair,
    data: op.status === ACTIVE ? dataFromOp_(op) : null,
  };
}

// Суммы месяца по валютам без пересчёта. Залог — расход месяца внесения, возврат — только справка (back).
function statsData_(month) {
  const ops = readOps_().filter(o => o.status === ACTIVE);
  const inMonth = ops.filter(o => o.date.slice(0, 7) === month);
  const deposits = readDeposits_();
  const add = (m, cur, v) => { m[cur] = (m[cur] || 0) + Number(v); return m; };
  const spent = inMonth.filter(o => o.type === TYPE.expense)
    .concat(deposits.filter(x => String(x.date).slice(0, 7) === month).map(x => ({ cat: DEPOSIT_CAT, amount: x.amount, cur: x.cur })));
  const byCat = {};
  spent.forEach(o => add(byCat[o.cat] = byCat[o.cat] || {}, o.cur, o.amount));
  const order = categories_(), rank = c => (order.indexOf(c) + 1) || 999; // как во вкладке «Категории», прочее — в конце
  const sum = (list, f) => list.reduce((s, o) => s + f(o), 0);
  const tr = inMonth.filter(o => o.type === TYPE.transfer), wd = inMonth.filter(o => o.type === TYPE.withdraw);
  const wdIds = wd.map(o => o.id);
  const fee = comment => sum(ops.filter(o => wdIds.indexOf(o.parent) >= 0 && o.comment === comment), o => Number(o.amount));
  return {
    month,
    cats: Object.keys(byCat).sort((a, b) => rank(a) - rank(b)).map(cat => ({ cat, sums: byCat[cat] })),
    total: spent.reduce((m, o) => add(m, o.cur, o.amount), {}),
    back: deposits.filter(x => String(x.returnedAt).slice(0, 7) === month).reduce((m, x) => add(m, x.cur, x.amount), {}),
    transfers: tr.length ? { count: tr.length, rub: sum(tr, o => Number(o.amount)), usd: sum(tr, o => Number(o.got)) } : null,
    withdrawals: wd.length ? {
      count: wd.length, usd: sum(wd, o => Number(o.amount)), thb: sum(wd, o => Number(o.got)),
      atm: fee(FEE.atm), markup: fee(FEE.markup), bank: fee(FEE.bank),
    } : null,
  };
}

// ---------- Проверка того, что пришло со страницы ----------
// Таблицу пишет только этот код, поэтому всё из формы проверяем здесь, а не верим странице.

function bad_(field) { throw new Error('Проверь поле «' + field + '»'); }

function isoDate_(v) {
  const s = String(v || ''), d = new Date(s + 'T00:00:00Z');
  return /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(d) && d.toISOString().slice(0, 10) === s ? s : bad_('Дата'); // 31.02 и подобное — нет
}

function amount_(d, key, field, optional) {
  const v = d[key] === '' || d[key] == null ? 0 : Number(d[key]);
  return isFinite(v) && v >= 0 && (optional || v > 0) ? v : bad_(field);
}

function inList_(key, v, field) { return names_(key).indexOf(v) >= 0 ? v : bad_(field); }

// Данные формы → те же поля, что собирает диалог чат-бота (flow_)
function formData_(type, d) {
  d = d || {};
  const base = { date: isoDate_(d.date), comment: String(d.comment || '').trim().slice(0, 300) };
  if (type === TYPE.expense) {
    const o = Object.assign(base, {
      amount: amount_(d, 'amount', 'Сумма'), cur: inList_('curs', d.cur, 'Валюта'),
      source: inList_('sources', d.source, 'Чем платил'), cat: inList_('cats', d.cat, 'Категория'),
    });
    o.charged = convCur_(o) ? amount_(d, 'charged', 'Списано с карты', true) : 0;
    return o;
  }
  if (type === TYPE.transfer) {
    return Object.assign(base, { rub: amount_(d, 'rub', 'Переведено RUB'), usd: amount_(d, 'usd', 'Получено USD'), fee: amount_(d, 'fee', 'Комиссия', true) });
  }
  if (type === TYPE.withdraw) {
    return Object.assign(base, {
      thb: amount_(d, 'thb', 'Выдано THB'), usd: amount_(d, 'usd', 'Списано USD'), atm: amount_(d, 'atm', 'Access fee', true),
      markup: amount_(d, 'markup', 'Наценка курса', true), op: amount_(d, 'op', 'Сумма операции', true),
    });
  }
  throw new Error('Неизвестный тип записи: ' + type);
}

function depositData_(d) {
  d = d || {};
  const name = cap_(String(d.name || '').trim());
  if (!name || name.length > 60) bad_('За что залог');
  return { name, amount: amount_(d, 'amount', 'Сумма'), cur: inList_('curs', d.cur, 'Валюта'), date: isoDate_(d.date) };
}

// ---------- Запись операций: общая для приложения и чат-бота ----------

function findOp_(id) { return readOps_().find(o => o.id === id); }

// Новая операция (id нет) или исправление той же строки с тем же ID. null — исправлять нечего (отменена или удалена).
function storeOp_(type, d, id) {
  const op = id ? findOp_(id) : { type };
  if (id && (!op || op.status === CANCELLED || op.type !== type)) return null;
  if (type === TYPE.expense) {
    Object.assign(op, expenseFields_(d));
    if (id) writeOp_(op); else addOp_(op);
    return op;
  }
  const c = calcFromData_(type, d);
  Object.assign(op, exchangeFields_(type, c), { date: d.date, comment: d.comment });
  if (id) writeOp_(op); else addOp_(op);
  syncFees_(op, c);
  return op;
}

// Отмена: статус «Отменена» у операции и её активных комиссий, строки остаются
function markCancelled_(id) {
  readOps_().filter(o => o.id === id || (o.parent === id && o.status === ACTIVE)).forEach(o => { o.status = CANCELLED; writeOp_(o); });
}

// Физически стирает операцию и все её строки-комиссии
function eraseOp_(id) {
  deleteRows_('ops', readOps_().filter(o => o.id === id || o.parent === id).map(o => o.row));
}

// Списки формы: проверка названия и где оно записано — при переименовании старые записи переходят на новое название
const LISTS = {
  cats: { field: 'Название категории', ok: s => s.length <= 40 && !s.startsWith('/'), refs: { ops: ['cat'], regular: ['cat'] } },
  curs: { field: 'Валюта', ok: s => /^[A-Z]{3}$/.test(s), refs: { ops: ['cur'], regular: ['cur'], deposits: ['cur'] } },
  sources: { field: 'Чем платил', ok: s => s.length <= 30, refs: { ops: ['source'] } },
};
function list_(key) { return own_(LISTS, key) ? LISTS[key] : bad_('Список'); }
// На них держатся пополнения, снятия и строки комиссий: эмодзи поменять можно, название и удаление — нет
function keep_(key, name) {
  const keep = { cats: [FEE_CATEGORY], curs: CURRENCIES }[key] || [];
  if (keep.indexOf(name) >= 0) throw new Error('Без «' + name + '» не работают пополнения, снятия и комиссии: её можно только поменять эмодзи');
}

// Новый пункт (old пустой) или правка пункта old. Возвращает название, как оно записано во вкладке: такой уже есть — второй не заводим
function saveItem_(key, old, name, emoji) {
  const L = list_(key);
  name = String(name || '').trim();
  name = key === 'curs' ? name.toUpperCase() : cap_(name);
  emoji = String(emoji || '').trim();
  if (!name || !L.ok(name)) bad_(L.field);
  if (emoji.length > 16) bad_('Эмодзи');
  const all = items_(key), same = all.find(x => norm_(x.name) === norm_(name));
  if (!old) {
    if (!same) writeRow_(key, LIST_KEYS, { name, emoji });
    return same ? same.name : name;
  }
  const it = all.find(x => x.name === old);
  if (!it) throw new Error('«' + old + '» уже нет в списке');
  if (same && same !== it) throw new Error('«' + same.name + '» уже есть в списке');
  if (name !== old) {
    keep_(key, old);
    const stores = { ops: [readOps_, writeOp_], regular: [readRegular_, writeRegular_], deposits: [readDeposits_, writeDeposit_] };
    Object.keys(L.refs).forEach(t => stores[t][0]().forEach(o => {
      const ks = L.refs[t].filter(k => o[k] === old);
      if (ks.length) { ks.forEach(k => { o[k] = name; }); stores[t][1](o); }
    }));
  }
  writeRow_(key, LIST_KEYS, { row: it.row, name, emoji });
  return name;
}

// Старые записи с этим названием остаются как есть
function removeItem_(key, name) {
  list_(key);
  keep_(key, name);
  const it = items_(key).find(x => x.name === name);
  if (it) deleteRows_(key, [it.row]);
}

// Чат-бот: новая категория из диалога → как она записана во вкладке; null — название не годится
function ensureCategory_(name) {
  try { return saveItem_('cats', '', name, ''); } catch (e) { return null; }
}

// Название платежа: с большой буквы, до 60 символов, без повтора другого платежа (регистр не важен); id — сам правимый платёж
function regularName_(v, id) {
  const name = cap_(String(v || '').trim());
  if (!name || name.length > 60) bad_('Название платежа');
  const same = readRegular_().find(p => Number(p.id) !== Number(id) && norm_(p.name) === norm_(name));
  if (same) throw new Error('Платёж «' + same.name + '» уже есть');
  return name;
}

// Новый регулярный платёж из расхода → название, как оно записано во вкладке; такой уже есть — второй не заводим.
// Плановая сумма — сумма этого расхода, периодичность — ежемесячно (поменять можно в таблице)
function ensureRegular_(type, d, v) {
  if (type !== TYPE.expense) bad_('Название платежа');
  const name = cap_(String(v || '').trim()), existing = readRegular_().find(p => norm_(p.name) === norm_(name));
  if (existing) return existing.name;
  addRegular_({ name: regularName_(name, 0), cat: d.cat, plan: d.amount, cur: d.cur, period: 'Ежемесячно', day: '' });
  return name;
}

// Залог вернули: статус и дата возврата (сегодня). null — такого залога нет
function returnDepositRow_(id) {
  const x = readDeposits_().find(y => y.id === id);
  if (x && x.status !== DEPOSIT.returned) { Object.assign(x, { status: DEPOSIT.returned, returnedAt: today_() }); writeDeposit_(x); }
  return x || null;
}

function calcFromData_(type, d) {
  return type === TYPE.transfer ? calcTransfer_([d.rub, d.usd], { fee: d.fee || 0 }) : calcWithdrawal_(d);
}

function transferredInMonth_(month) {
  return readOps_().filter(o => o.type === TYPE.transfer && o.status === ACTIVE && o.date.slice(0, 7) === month)
    .reduce((s, o) => s + Number(o.amount), 0);
}

function exchangeFields_(type, c) {
  return type === TYPE.transfer
    ? { amount: c.rub, cur: 'RUB', got: c.usd, gotCur: 'USD', rate: c.rate, pair: 'RUB/USD' }
    : { amount: c.usd, cur: 'USD', got: c.thb, gotCur: 'THB', rate: c.rate, pair: 'THB/USD' };
}

// Комиссии — отдельные строки-расходы, связанные с операцией через колонку «Комиссия к операции». При исправлении обновляются на месте.
function syncFees_(op, c) {
  const specs = op.type === TYPE.transfer
    ? [[c.fee, 'RUB', FEE.transfer]]
    : [[c.atm, 'THB', FEE.atm], [c.markupFee, 'USD', FEE.markup], [c.bank, 'USD', FEE.bank]];
  const children = readOps_().filter(o => o.parent === op.id && o.status === ACTIVE);
  specs.forEach(([amount, cur, comment]) => {
    const old = children.find(o => o.comment === comment);
    if (old && amount > 0) { Object.assign(old, { amount, date: op.date }); writeOp_(old); }
    else if (old) { old.status = CANCELLED; writeOp_(old); }
    else if (amount > 0) addOp_({ date: op.date, type: TYPE.expense, cat: FEE_CATEGORY, amount, cur, comment, parent: op.id });
  });
}

// Поля расхода для таблицы. «Списано с карты» и «Курс» — только при оплате картой в другой валюте и известном списании.
function expenseFields_(d) {
  const c = convCur_(d), charged = c && Number(d.charged) > 0 ? Number(d.charged) : '';
  const r = charged ? pairRate_(Number(d.amount), d.cur, charged, c) : { rate: '', label: '' };
  return { date: d.date, cat: d.cat, amount: d.amount, cur: d.cur, comment: d.comment, source: d.source, charged, rate: r.rate, pair: r.label };
}

// Операция → данные формы/диалога (обратно из строк таблицы)
function dataFromOp_(op) {
  const base = { date: op.date, comment: op.comment };
  // source: '' у старых записей — шаг «Способ оплаты» пропускается, поменять можно через «Исправить»
  if (op.type === TYPE.expense) return Object.assign(base, { amount: op.amount, cur: op.cur, cat: op.cat, source: op.source || '', charged: Number(op.charged) || 0 });
  const children = readOps_().filter(o => o.parent === op.id && o.status === ACTIVE);
  const fee = comment => children.filter(o => o.comment === comment).reduce((s, o) => s + Number(o.amount), 0);
  if (op.type === TYPE.transfer) return Object.assign(base, { rub: op.amount, usd: op.got, fee: fee(FEE.transfer) });
  const bank = fee(FEE.bank), markupFee = fee(FEE.markup), opUsd = round_(op.amount - bank, 2);
  return Object.assign(base, {
    thb: op.got, usd: op.amount, atm: fee(FEE.atm), op: bank ? opUsd : 0,
    markup: markupFee ? round_(100 * markupFee / (opUsd - markupFee), 2) : 0, // восстанавливаем % из суммы наценки
  });
}

// Все регулярные платежи по плановому дню и их состояние в месяце (regularState_): due — пора платить, paid — оплачен в этом месяце,
// later — оплачен раньше, а следующая оплата позже (неежемесячный). Оплата — активный расход с названием платежа в комментарии.
function regularStates_(month) {
  const ops = readOps_().filter(o => o.type === TYPE.expense && o.status === ACTIVE && o.comment);
  return readRegular_().map(p => {
    const last = ops.filter(o => norm_(o.comment) === norm_(p.name))
      .reduce((m, o) => (o.date.slice(0, 7) <= month && o.date.slice(0, 7) > m ? o.date.slice(0, 7) : m), '');
    return Object.assign(p, { state: regularState_(p.period, last, month) });
  }).sort((a, b) => (Number(a.day) || 99) - (Number(b.day) || 99));
}

// Список чат-бота: неежемесячный платёж появляется, когда с прошлой оплаты прошёл его период (никогда не оплачивался — сразу)
function regularList_(month) { return regularStates_(month).filter(p => p.state !== 'later'); }
