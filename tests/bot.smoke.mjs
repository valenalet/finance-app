// node tests/bot.smoke.mjs — прогон сценариев бота на заглушках сервисов Google (таблица в памяти)
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

const noop = () => new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : noop()), apply: () => noop() });
function makeSheet() {
  const rows = [];
  return {
    rows,
    getDataRange: () => ({ getValues: () => rows.map(r => r.slice()) }),
    getLastRow: () => rows.length,
    appendRow: r => rows.push(r.slice()),
    deleteRow: r => rows.splice(r - 1, 1),
    getLastColumn: () => Math.max(0, ...rows.map(r => r.length)),
    getRange: (row, col, nr = 1, nc = 1) => typeof row === 'string' ? noop() : {
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (rows[row - 1 + i] || [])[col - 1 + j] ?? '')),
      setValue: x => { rows[row - 1] = rows[row - 1] || []; rows[row - 1][col - 1] = x; return noop(); },
      setValues: v => { v.forEach((r, i) => { rows[row - 1 + i] = rows[row - 1 + i] || []; r.forEach((x, j) => { rows[row - 1 + i][col - 1 + j] = x; }); }); return noop(); },
    },
    setFrozenRows: () => {},
  };
}
const sheets = {};
const serial = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) / 864e5 + 25569;
const apiValues = rows => {
  const out = rows.map(r => {
    const a = Array.from(r, v => (Object.prototype.toString.call(v) === '[object Date]' ? serial(v) : v ?? ''));
    while (a.length && a[a.length - 1] === '') a.pop();
    return a;
  });
  while (out.length && !out[out.length - 1].length) out.pop();
  return out.length ? out : undefined;
};
// Запись через API: 'Вкладка'!R5C2:R5C16; USER_ENTERED превращает «2026-11-15 17:57:13» в дату.
// append пишет в указанную строку и падает, если там уже есть данные — значит, номер строки посчитан неверно
const apiWrite = (range, values, append) => {
  const [, name, row, col] = range.match(/^'(.+)'!R(\d+)C(\d+):/);
  const rows = sheets[name].rows;
  const parse = v => { const m = typeof v === 'string' && v.match(/^(\d{4})-(\d\d)-(\d\d)(?: (\d\d):(\d\d):(\d\d))?$/); return m ? new Date(m[1], m[2] - 1, m[3], m[4] || 0, m[5] || 0, m[6] || 0) : v; };
  values.forEach((vals, i) => {
    const r = Number(row) - 1 + i;
    if (append && (rows[r] || []).some(v => v !== '' && v != null)) throw new Error('append перезаписал бы строку ' + (r + 1));
    while (rows.length <= r) rows.push([]);
    vals.forEach((v, j) => { rows[r][Number(col) - 1 + j] = parse(v); });
  });
};
const book = {
  getSheetByName: n => sheets[n] || null,
  insertSheet: n => (sheets[n] = makeSheet()),
  setSpreadsheetTimeZone: () => {},
  deleteSheet: () => {},
  getId: () => 'SHEET',
};
const props = { TELEGRAM_TOKEN: 'T', ALLOWED_USER_ID: '1', SPREADSHEET_ID: 'SHEET', WEBAPP_URL: 'https://example.test/exec' };
const cache = {};
const sent = [];
const alerts = [];
const ui = {
  ButtonSet: { YES_NO: 'yn', OK_CANCEL: 'oc' }, Button: { YES: 'yes', NO: 'no', OK: 'ok' }, uiAnswer: 'yes', prompts: [],
  alert(...a) { alerts.push(a.join(' | ')); return this.uiAnswer; },
  prompt() { const t = this.prompts.shift() || ''; return { getSelectedButton: () => 'ok', getResponseText: () => t }; },
};
let msgSeq = 100, card = null, lockHook = null;
const pad = n => String(n).padStart(2, '0');
const ctx = vm.createContext({
  console,
  PropertiesService: { getScriptProperties: () => ({ getProperties: () => ({ ...props }), getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; } }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] ?? null, put: (k, v) => { cache[k] = v; } }) },
  // lockHook — что сделал другой запрос, пока этот ждал очереди
  LockService: { getScriptLock: () => ({ waitLock() { if (lockHook) lockHook(); }, releaseLock() {} }) },
  Utilities: {
    DigestAlgorithm: { SHA_256: 'sha256' },
    computeDigest: (alg, s) => [...crypto.createHash(alg).update(s).digest()].map(b => (b > 127 ? b - 256 : b)),
    formatDate: (d, tz, p) => p.replace('yyyy', d.getFullYear()).replace('MM', pad(d.getMonth() + 1)).replace('dd', pad(d.getDate())),
  },
  // sendMessage получает новый id; card — последнее отправленное или отредактированное сообщение, на него жмёт tap()
  UrlFetchApp: { fetchAll: reqs => reqs.map(r => ctx.UrlFetchApp.fetch(r.url, r)), fetch: (url, o) => {
    const m = { method: url.split('/').pop(), ...JSON.parse(o.payload) };
    sent.push(m);
    if (m.method === 'sendMessage') card = ++msgSeq;
    if (m.method === 'editMessageText') card = m.message_id;
    return { getContentText: () => JSON.stringify({ ok: true, result: m.method === 'sendMessage' ? { message_id: msgSeq } : {} }) };
  } },
  SpreadsheetApp: { openById: () => book, getActive: () => book, newDataValidation: noop, getUi: () => ui },
  // Sheets API отдаёт даты числом дней с 30.12.1899 (в поясе таблицы) и не отдаёт пустые хвосты строк и пустые строки в конце
  Sheets: { Spreadsheets: {
    Values: {
      batchGet: (id, o) => ({ valueRanges: o.ranges.map(r => ({ values: apiValues(sheets[r.slice(1, -1)].rows) })) }),
      batchUpdate: body => body.data.forEach(d => apiWrite(d.range, d.values, false)),
      append: (body, id, range) => apiWrite(range, body.values, true),
    },
    get: () => ({ sheets: Object.keys(sheets).map((title, sheetId) => ({ properties: { sheetId, title } })) }),
    batchUpdate: body => body.requests.forEach(({ deleteDimension: { range: r } }) => sheets[Object.keys(sheets)[r.sheetId]].rows.splice(r.startIndex, r.endIndex - r.startIndex)),
  } },
  HtmlService: { createHtmlOutput: s => s },
});
for (const f of ['Logic', 'Main', 'Telegram', 'Sheets', 'Bot', 'Api']) vm.runInContext(fs.readFileSync(new URL(`../apps-script/${f}.js`, import.meta.url), 'utf8'), ctx, { filename: f });

ctx.setupSheets_();
const secret = crypto.createHash('sha256').update('T').digest('hex').slice(0, 32);
let uid = 0;
// в Apps Script каждый запрос — новый запуск: кэши на уровне файла начинаются пустыми
const freshRun = () => vm.runInContext('ops_ = null; tabs_ = null; props_ = null; ss_ = null; later_.length = 0; for (const o of [cols_, sheets_]) for (const k in o) delete o[k]', ctx);
const post = (update, s = secret) => (freshRun(), ctx.doPost({ parameter: { s }, postData: { contents: JSON.stringify({ update_id: ++uid, ...update }) } }));
let expectError = false;
const show = () => {
  const out = sent.filter(m => m.method === 'sendMessage' || m.method === 'editMessageText').map(m => m.text + (m.reply_markup ? '\n' + JSON.stringify(m.reply_markup) : '')).join('\n---\n');
  if (!expectError && out.includes('⚠️ Ошибка')) throw new Error('Бот ответил ошибкой:\n' + out);
  return out;
};
const say = text => { sent.length = 0; post({ message: { message_id: ++msgSeq, from: { id: 1 }, text } }); return show(); };
// tap('a:THB') — ответ на текущий вопрос: дописываем ключ шага, как в настоящих кнопках (a:<шаг>:<значение>)
const tap = (data, messageId = card) => {
  if (/^a:[^:]*$/.test(data)) data = 'a:' + (JSON.parse(props.STATE || '{}').step || '') + ':' + data.slice(2);
  sent.length = 0; post({ callback_query: { id: 'q', from: { id: 1 }, data, message: { message_id: messageId } } }); return show(); };
const deleted = () => sent.filter(m => m.method === 'deleteMessage').length;
const edited = () => sent.length > 0 && sent.filter(m => m.method === 'sendMessage').length === 0;
const idOf = text => Number(text.match(/#(\d+)/)[1]);
const ops = () => sheets['Операции'].rows.slice(1);
const reg = () => sheets['Регулярные платежи'].rows.slice(1);
// номер колонки по заголовку: тесты не зависят от порядка колонок
const O = h => sheets['Операции'].rows[0].indexOf(h);
const R = h => sheets['Регулярные платежи'].rows[0].indexOf(h);
const month = new Date().getFullYear() + '-' + pad(new Date().getMonth() + 1);
const ownDm = '01.' + pad(new Date().getMonth() + 1); // «своя дата» в текущем месяце: запись должна попасть в статистику месяца

assert.match(say('/start'), /^Записи, история и статистика — в приложении: кнопка «Финансы» внизу слева\.\n\{"remove_keyboard":true\}/, 'старое меню-клавиатура убирается');
const help = say('/help');
assert.match(help, /<\/pre>\n\n🔄 Пополнение карты\n<pre><code class="language-скопируй">перевод 50000 580 ком 300<\/code><\/pre>\n\n🏧/, 'пустая строка между примерами');
assert.doesNotMatch(help, /отмена/i, 'прерывание — кнопкой, а не словом');
assert.match(say('привет'), /Не понял/);

// безопасность
post({ message: { from: { id: 1 }, text: '350 бат рест' } }, 'wrong');
post({ message: { from: { id: 2 }, text: '350 бат рест' } });
assert.equal(ops().length, 0, 'чужие запросы игнорируются');

// расход: строка без валюты — бот спрашивает валюту
assert.match(say('350 рест обед'), /В какой валюте/);
say('отмена');
// строка целиком — сохраняется сразу
assert.match(say('350 thb рест обед'), /Чем платил\?[\s\S]*💳 Карта[\s\S]*💵 Наличные/, 'без источника — отдельный вопрос');
say('отмена');
assert.match(say('350 thb рест обед нал'), /Записать\?\n💸 350 THB · 🍽️ Рестораны · 💵 Наличные · \d\d\.\d\d\.\d{4}\nОбед/);
assert.equal(ops().length, 0, 'до подтверждения ничего не записано');
const saved = tap('ok');
assert.match(saved, /✅ Записано в таблицу · #1 .*\n💸 350 THB · 🍽️ Рестораны · 💵 Наличные\nОбед/);
assert.doesNotMatch(saved, /cur:/, 'под записью нет кнопок валют');
assert.match(saved, /"📅 Изменить дату","callback_data":"ef:1:date"/);
assert.equal(ops()[0][O('Способ оплаты')], 'Наличные');
assert.match(tap('ok'), /устарела/, 'повторное нажатие не создаёт дубль');
// второе нажатие ждало в очереди, пока первое сохраняло запись: состояние диалога читается уже после ожидания
say('💸 Добавить расход');
lockHook = () => { props.STATE = '{}'; };
assert.match(tap('a:сегодня'), /устарела/, 'состояние — после очереди, иначе второе нажатие записало бы дубль');
lockHook = null;
assert.equal(ops().length, 1);
// строка без категории — один вопрос с кнопками
assert.match(say('12 usd обед'), /Чем платил\?/);
assert.match(tap('a:карта USD'), /Категория\?/, 'карта в валюте покупки — без вопроса о списании');
const usdDraft = tap('a:0');
assert.match(usdDraft, /Записать\?\n💸 12 USD · 🛒 Продукты · 💳 Карта USD/);
assert.doesNotMatch(usdDraft, /списано/);
assert.match(tap('ok'), /✅ Записано в таблицу · #2/);
// оплата картой в другой валюте: списание и курс
assert.match(say('266 бат продукты карта usd 7.99'), /Записать\?\n💸 266 THB · 🛒 Продукты · 💳 Карта USD · .*\nсписано 7,99 USD · курс 33,29 THB\/USD/);
const conv = tap('ok');
assert.match(conv, /266 THB · 🛒 Продукты · 💳 Карта USD\nсписано 7,99 USD · курс 33,29 THB\/USD/);
const convRow = ops().find(r => r[0] === idOf(conv));
assert.deepEqual([convRow[O('Способ оплаты')], convRow[O('Списано с карты')], convRow[O('Курс')], convRow[O('Пара валют')]], ['Карта USD', 7.99, 33.2916, 'THB/USD']);
assert.deepEqual([convRow[O('Тип')], convRow[O('Статус')]], ['Расход', 'Активна'], 'значения в таблице — с большой буквы');
// пошагово: «Карта USD» для покупки в THB — вопрос о списании; «Не знаю» — без курса
assert.match(say('💸 Добавить расход'), /^Какая дата\?/, 'из меню первым вопросом — дата');
tap('a:сегодня');
assert.match(say('100 бат'), /Чем платил/);
assert.match(tap('a:карта USD'), /Сколько списано с карты в USD\?[\s\S]*Пропустить/);
assert.match(tap('back'), /Чем платил/, 'назад со списания — к выбору карты');
assert.match(tap('a:карта THB'), /Категория\?/);
assert.match(tap('back'), /Чем платил/, 'назад с категории — к карте, неприменимый шаг пропущен');
tap('a:карта USD');
assert.match(tap('a:'), /Категория\?/);
assert.match(tap('a:0'), /Комментарий\?/, 'после категории — комментарий');
const unknown = tap('a:');
assert.match(unknown, /100 THB · 🛒 Продукты · 💳 Карта USD/);
assert.doesNotMatch(unknown, /списано/);
const unknownRow = ops().find(r => r[0] === idOf(unknown));
assert.equal(unknownRow[O('Списано с карты')], '');
// списание вписали в таблицу вручную, тип и статус — строчными (как в старых строках): бот досчитает курс и пару
Object.assign(unknownRow, { [O('Списано с карты')]: 3, [O('Тип')]: 'расход', [O('Статус')]: 'активна' });
say('📊 Статистика'); // любое чтение «Операций» досчитывает
assert.deepEqual([unknownRow[O('Курс')], unknownRow[O('Пара валют')], unknownRow[O('Тип')]], [33.3333, 'THB/USD', 'Расход']);
// пошагово: дата → сумма → валюта → источник → категория → комментарий
assert.match(say('💸 Добавить расход'), /^Какая дата\?[\s\S]*"a:date:сегодня"[\s\S]*"a:date:вчера"[\s\S]*"Своя дата","callback_data":"own"/);
assert.doesNotMatch(show(), /◀️ Назад/, 'на первом шаге назад некуда');
const flowCard = card;
// «Своя дата»: подсказка, как написать; «Назад» — снова кнопки; написанная дата принимается
assert.match(tap('own'), /^Напиши дату, например:\n\n<pre><code class="language-скопируй">\d\d\.\d\d\.\d{4}<\/code><\/pre>\n\{.*"reask"/, 'один пример, с годом');
assert.match(tap('reask'), /Какая дата\?[\s\S]*"own"/);
tap('own');
assert.match(say(ownDm), /Сколько потратил\? Можно с валютой: rub, usd, thb\. Например:\n\n<pre><code class="language-скопируй">12 usd<\/code><\/pre>/);
assert.match(tap('back'), /Какая дата/, 'назад с суммы — к дате');
assert.match(say(ownDm), /Сколько потратил/);
assert.match(say('1 500'), /В какой валюте[\s\S]*◀️ Назад/);
assert.ok(edited() && deleted() === 1 && card === flowCard, 'ответ текстом удалён, вопрос — в той же карточке');
assert.match(tap('a:RUB'), /Чем платил\?/);
assert.ok(edited());
assert.match(tap('back'), /В какой валюте[\s\S]*"✖️ Отмена","callback_data":"abort"/, 'назад — к предыдущему вопросу, в вопросе есть «Отмена»');
assert.match(tap('a:RUB'), /Чем платил\?/);
assert.match(say('непонятное'), /Не понял\. Чем платил/);
assert.match(tap('a:наличные'), /Категория\?/);
assert.match(say('непонятное'), /Не понял\. Категория/);
assert.match(say('рестораны'), /Комментарий\?[\s\S]*Без/);
assert.match(tap('back'), /Категория/, 'назад с комментария — к категории');
assert.match(say('рестораны'), /Комментарий\?/);
assert.match(tap('a:'), new RegExp('Записано в таблицу · #\\d+ · ' + ownDm.replace('.', '\\.') + '\\.\\d{4}\n💸 1 500 RUB · 🍽️ Рестораны · 💵 Наличные'));
assert.equal(card, flowCard, 'итог — в той же карточке');
// «✖️ Отмена» в вопросе: карточка «Прервано», диалог сброшен, ничего не записано
say('💸 Добавить расход');
const abortCard = card, rowsBeforeAbort = ops().length;
assert.match(show(), /abort/);
assert.equal(tap('abort'), '✖️ Прервано');
assert.match(tap('a:THB', abortCard), /устарела/);
assert.equal(ops().length, rowsBeforeAbort);
// двойное нажатие: второй тап по «Продукты» (a:cat:0) пришёл, когда уже спрашивается комментарий, — не становится комментарием «0»
say('💸 Добавить расход'); tap('a:сегодня'); say('266 бат'); tap('a:Карта USD'); say('7.99');
assert.match(show(), /"a:cat:0"/, 'в кнопке ответа — ключ шага');
const catTap = 'a:cat:0';
assert.match(tap(catTap), /Комментарий\?[\s\S]*"a:comment:"/);
assert.equal(tap(catTap), '', 'запоздавшее нажатие с прошлого вопроса молча пропущено');
const dbl = tap('a:');
assert.match(dbl, /266 THB · 🛒 Продукты/);
assert.equal(ops().find(r => r[0] === idOf(dbl))[O('Комментарий')], '');
tap('undo:' + idOf(dbl)); tap('del:' + idOf(dbl)); // убрать, чтобы не влиять на статистику ниже
// на шаге суммы можно прислать целую строку
say('💸 Добавить расход'); tap('a:вчера');
assert.match(say('350 рестораны'), /В какой валюте/);
const lineCard = card;
assert.match(tap('a:THB', 1), /устарела/, 'кнопка из другого сообщения не трогает текущий диалог');
assert.match(tap('a:THB', lineCard), /Чем платил/);
assert.match(say('нал'), /Комментарий/);
assert.match(say('ужин'), /350 THB · 🍽️ Рестораны · 💵 Наличные\nУжин/);
// новая категория — с большой буквы
assert.match(say('99 бат подарки'), /Чем платил/);
assert.match(tap('a:карта THB'), /Категория/);
assert.match(tap('newcat'), /Как назвать/);
assert.match(say('подарки'), /Записать\?\n💸 99 THB · Подарки/);
tap('ok');
assert.ok(sheets['Категории'].rows.some(r => r[0] === 'Подарки'));
assert.match(say('отмена'), /прервал/);
// черновик: «Поправить» поле, новая строка вместо черновика, «Отмена»
say('200 бат рест карта thb');
assert.match(tap('dfix'), /Что поправить/);
assert.match(tap('df:cat'), /Категория\?/);
assert.match(tap('a:0'), /Записать\?\n💸 200 THB · 🛒 Продукты/);
assert.match(say('300 бат рест нал'), /Записать\?\n💸 300 THB · 🍽️ Рестораны · 💵 Наличные/);
const n = ops().length;
assert.match(tap('no'), /Не записал/);
assert.equal(ops().length, n, 'отмена черновика ничего не пишет');

// валюта кнопкой, исправление по полям, отмена
assert.match(tap('edit:1'), /Что исправить в #1[\s\S]*op:1/);
assert.match(tap('ef:1:cur'), /В какой валюте[\s\S]*edit:1/);
assert.match(tap('edit:1'), /Что исправить в #1/, 'назад из вопроса — к списку полей');
assert.match(tap('op:1'), /✅ Записано в таблицу · #1/, 'назад из списка — к записи');
tap('edit:1');
tap('ef:1:cur');
assert.match(tap('a:RUB'), /350 RUB/);
tap('edit:1');
assert.match(tap('ef:1:amount'), /Сколько потратил/);
assert.match(say('400'), /400 RUB · 🍽️ Рестораны/);
assert.match(tap('ef:1:date'), /Какая дата[\s\S]*Своя дата[\s\S]*edit:1/, 'кнопка «Изменить дату» — сразу вопрос о дате');
const now0 = new Date(), yesterday = new Date(Date.now() - 864e5);
assert.match(tap('a:вчера'), new RegExp('#1 · ' + pad(yesterday.getDate()) + '\\.' + pad(yesterday.getMonth() + 1)));
tap('edit:1');
assert.match(tap('ef:1:source'), /Чем платил/);
assert.match(tap('a:карта USD'), /Сколько списано с карты в USD\?[\s\S]*edit:1/);
assert.match(say('4.6'), /400 RUB · 🍽️ Рестораны · 💳 Карта USD\nсписано 4,6 USD · курс 86,96 RUB\/USD/);
assert.equal(ops()[0][O('Сумма')], 400);
assert.deepEqual([ops()[0][O('Способ оплаты')], ops()[0][O('Списано с карты')]], ['Карта USD', 4.6]);
tap('edit:1');
tap('ef:1:source');
assert.doesNotMatch(tap('a:карта RUB'), /списано/, 'карта в валюте покупки — списание и курс стёрты');
assert.deepEqual([ops()[0][O('Способ оплаты')], ops()[0][O('Списано с карты')], ops()[0][O('Курс')]], ['Карта RUB', '', '']);
assert.equal(ops().filter(r => r[0] === 1).length, 1, 'исправление не создаёт новую строку');
assert.match(tap('undo:1'), /↩️ Отменено #1/);
assert.equal(ops()[0][O('Статус')], 'Отменена');
assert.match(tap('undo:1'), /уже отменена/);

// повторная доставка того же update_id не создаёт дубль
const before = ops().length;
ctx.doPost({ parameter: { s: secret }, postData: { contents: JSON.stringify({ update_id: uid, message: { from: { id: 1 }, text: '1 бат рест' } }) } });
assert.equal(ops().length, before);

// перевод RUB → USD по шагам; комиссия — отдельной строкой
assert.match(say('🔄 Пополнить карту'), /^Какая дата\?/);
assert.match(tap('a:сегодня'), /Сколько RUB перевёл/);
assert.match(say('50 000'), /Сколько USD/);
assert.match(say('580'), /Комиссия за перевод, RUB\? За .+ уже переведено 0 RUB[\s\S]*Нет/);
assert.match(say('300'), /Комментарий/);
const t = tap('a:');
assert.match(t, /50 000 RUB → 580 USD\nКурс: 86,21 RUB\/USD\n\+ Комиссия за перевод: 300 RUB/);
const trId = idOf(t);
assert.equal(ops().find(r => r[0] === trId)[O('Пара валют')], 'RUB/USD');
assert.equal(ops().filter(r => r[O('Комиссия к операции')] === trId).length, 1, 'комиссия — отдельная связанная строка');
tap('ef:' + trId + ':usd');
assert.match(say('590'), /590 USD\nКурс: 84,75[\s\S]*Комиссия за перевод: 300 RUB/);
tap('ef:' + trId + ':fee');
assert.doesNotMatch(say('нет'), /комиссия/);
assert.equal(ops().filter(r => r[O('Комиссия к операции')] === trId).length, 1, 'комиссия правится на месте, без новых строк');
assert.equal(ops().filter(r => r[O('Комиссия к операции')] === trId && r[O('Статус')] === 'Активна').length, 0);
// одной строкой — сохраняется сразу
assert.match(say('перевод 50000 580 ком 300'), /Записать\?\n🔄 50 000 RUB → 580 USD[\s\S]*Курс: 86,21[\s\S]*комиссия 300 RUB/);
assert.match(tap('ok'), /✅ Записано в таблицу · #\d+[\s\S]*86,21[\s\S]*300 RUB/);
say('🔄 Пополнить карту'); tap('a:сегодня'); say('1000');
assert.match(say('12'), /уже переведено 100 000 RUB/);
say('отмена');

// снятие USD → THB по чеку банкомата (пример Krungsri)
assert.match(say('🏧 Снять наличные'), /^Какая дата\?/);
assert.match(tap('a:сегодня'), /Сколько THB выдал/);
assert.match(say('30 000'), /Access fee/);
assert.match(say('250'), /mark-up/);
assert.match(say('5,5%'), /сумма транзакции/);
assert.match(say('966.38'), /Сумма операции/);
assert.match(say('956.81'), /Комментарий/);
const w = tap('a:');
assert.match(w, /966,38 USD → 30 000 THB\nЭффективный курс: 31,04 THB\/USD\nБез комиссий и наценки: 33,35 — потери 66,95 USD \(6,93%\)/);
assert.match(w, /Access fee банкомата: 250 THB[\s\S]*Наценка курса банкомата: 49,88 USD[\s\S]*Комиссия банка: 9,57 USD/);
const wdId = idOf(w);
assert.equal(ops().find(r => r[0] === wdId)[O('Пара валют')], 'THB/USD');
assert.equal(ops().filter(r => r[O('Комиссия к операции')] === wdId).length, 3, 'три комиссии — три связанные строки');
// исправление access fee: наценка восстанавливается из таблицы и не теряется
tap('ef:' + wdId + ':atm');
assert.match(say('300'), /Access fee банкомата: 300 THB[\s\S]*Наценка курса банкомата: 49,88 USD[\s\S]*Комиссия банка: 9,57 USD/);
assert.equal(ops().filter(r => r[O('Комиссия к операции')] === wdId).length, 3, 'комиссии правятся на месте');
// одной строкой: недостающее бот спрашивает
assert.match(say('снял 30000 966.38 атм 250'), /mark-up/);
assert.match(say('нет'), /Сумма операции/);
assert.match(tap('a:'), /Комментарий/);
assert.match(tap('a:'), /Записать\?\n🏧 966,38 USD → 30 000 THB[\s\S]*Эффективный курс: 31,04[\s\S]*access fee 250 THB/);
assert.match(tap('ok'), /✅ Записано в таблицу · #\d+[\s\S]*Access fee банкомата: 250 THB/);

// постоянные платежи — заготовки: оплата = обычный расход; оплачен ли в месяце — по «Операциям»
assert.deepEqual(sheets['Регулярные платежи'].rows[0], ['ID', 'Название', 'Категория', 'Плановая сумма', 'Валюта', 'Периодичность', 'Плановый день оплаты'], 'без «Статус», «Оплачено за», «Операция ID», «Фактическая сумма»');
reg()[0][R('Плановая сумма')] = 12500; reg()[0][R('Плановый день оплаты')] = 5;
const regList = say('📅 Постоянные расходы');
assert.match(regList, /^🏠 1\. Дача — 12 500 THB\n🛵 2\. Парковка\n/, 'эмодзи категории, номер, план; с плановым днём — выше; без месяца');
assert.doesNotMatch(regList, /✅|⏳|Осталось|\?/, 'без статусов и итогов');
const regRows = JSON.parse(regList.slice(regList.indexOf('{"inline_keyboard"'))).inline_keyboard;
assert.deepEqual(regRows.map(r => r.map(b => b.text)), [['1', '2', '3', '4', '5'], ['6', '7', '8'], ['✖️ Отмена']], 'кнопки-номера по 5 в ряд и отмена');
assert.equal(regRows[0][0].callback_data, 'pay:1');
assert.match(tap('abort'), /✖️ Прервано/, 'список закрывается отменой');
reg()[1][R('Категория')] = 'Без эмодзи';
assert.match(say('📅 Постоянные расходы'), /\n❓ 2\. Парковка\n/, 'категория без эмодзи — ❓, чтобы не выбиваться из столбика');
reg()[1][R('Категория')] = 'Транспорт';
assert.match(tap('pay:1'), /^Какая дата\?[\s\S]*"◀️ Назад","callback_data":"reg"/, 'платёж — тоже с даты; назад — к списку');
assert.match(tap('a:сегодня'), /^Дача: по плану 12 500 THB\. Менять сумму для этой операции\?[\s\S]*"Не менять","callback_data":"a:amount:12500"[\s\S]*"Изменить","callback_data":"own"/);
assert.match(tap('own'), /^Сколько заплатил за «Дача»\? Можно с валютой[\s\S]*>12500 thb<[\s\S]*"reask"/, 'пример — плановая сумма');
assert.match(tap('reask'), /Менять сумму/);
tap('own');
assert.match(say('14 000'), /Чем платил/, 'своя сумма после «Изменить»');
assert.match(tap('back'), /Менять сумму/, 'назад — к сумме, подставленная валюта не спрашивается');
assert.match(tap('a:12500'), /Чем платил/, '«Не менять» — плановая сумма');
assert.match(tap('back'), /Менять сумму/);
assert.match(tap('back'), /Какая дата/);
assert.match(tap('reg'), /^🏠 1\. Дача/, 'с первого вопроса назад — к списку');
tap('pay:1'); tap('a:вчера'); tap('a:12500');
const paid = tap('a:карта THB');
assert.match(paid, /12 500 THB · 🏠 Жильё · 💳 Карта THB\nДача/);
assert.match(paid, new RegExp('#\\d+ · ' + pad(yesterday.getDate()) + '\\.' + pad(yesterday.getMonth() + 1)), 'выбранная дата');
// без плана — своя сумма; оплаченной заготовкой можно платить снова, суммы за месяц складываются
tap('pay:5');
const noPlan = tap('a:сегодня');
assert.match(noPlan, /^Сколько заплатил за «Вывоз мусора»\? Можно с валютой[\s\S]*>3900 rub</, 'без плана — сразу своя сумма');
assert.doesNotMatch(noPlan, /Не менять/);
const zhku1 = say('3 900 руб нал');
assert.match(zhku1, /3 900 RUB · 💡 ЖКХ · 💵 Наличные/);
let list = say('📅 Постоянные расходы');
assert.match(list, /💡 \d+\. Вывоз мусора\n/, 'оплаченный — в списке как был');
assert.match(list, /"callback_data":"pay:5"/, 'заготовкой можно платить снова');
tap('pay:5'); tap('a:сегодня');
const zhku2 = say('200 rub нал');
tap('ef:' + idOf(zhku1) + ':amount');
say('5100');
tap('undo:' + idOf(zhku1)); tap('undo:' + idOf(zhku2));
// ежеквартальный платёж, оплаченный в прошлом месяце, в этом месяце не показывается
reg()[1][R('Периодичность')] = 'Ежеквартально';
const lastMonthDay = new Date(now0.getFullYear(), now0.getMonth(), 0);
say('100 thb транспорт Парковка нал ' + pad(lastMonthDay.getDate()) + '.' + pad(lastMonthDay.getMonth() + 1) + '.' + lastMonthDay.getFullYear());
tap('ok');
list = say('📅 Постоянные расходы');
assert.match(list, /Отопление/);
assert.doesNotMatch(list, /Парковка/, 'ежеквартальный — оплачен в прошлом месяце');

// статистика и /undo
const st = say('📊 Статистика');
assert.match(st, /Итого:/);
assert.match(st, /🏦 Комиссии: /, 'эмодзи категории в статистике'); // аренда записана «вчера» — 1-го числа уйдёт в прошлый месяц
assert.match(st, /🏧 Снятия \(2\): 1 932,76 USD → 60 000 THB, курс 31,04\n   access fee 550 THB · наценка курса 49,88 USD · банк 9,57 USD/);
assert.match(st, /🛒 Продукты[^]*🍽️ Рестораны[^]*🏦 Комиссии[^]*Подарки[^]*\n\nИтого: /, 'категории — в порядке вкладки «Категории»');
assert.doesNotMatch(st, /≈|Последние курсы|Картой|Карта USD|Наличные|Способ/, 'без пересчёта в одну валюту и без способа оплаты');
assert.match(say('/undo'), /↩️ Отменено[\s\S]*🗑 Удалить"/);

// после отмены строку можно стереть вместе с комиссиями; ID удалённой не переиспользуется
say('перевод 1000 12 ком 5');
const tr2 = idOf(tap('ok'));
const rowsBefore = ops().length;
assert.match(tap('undo:' + tr2), /↩️ Отменено #\d+[\s\S]*del:/);
assert.match(tap('del:' + tr2), /🗑 Удалено из таблицы: #\d+ · 1 000 RUB/);
assert.equal(ops().length, rowsBefore - 2, 'удалены перевод и его комиссия');
assert.equal(ops().filter(r => r[0] === tr2 || r[O('Комиссия к операции')] === tr2).length, 0);
assert.match(tap('del:' + tr2), /уже удалена/);
say('8 бат рест нал');
const fresh = idOf(tap('ok'));
assert.equal(fresh, tr2 + 2, 'новая запись не получает ID удалённых перевода и комиссии');
assert.match(tap('del:' + fresh), /только отменённую/);

// залоги: отдельная вкладка, в расходы не входят
const D = h => sheets['Залоги'].rows[0].indexOf(h);
const deps = () => sheets['Залоги'].rows.slice(1);
const depFirst = say('🔒 Залоги');
assert.match(depFirst, /^Когда внёс залог\?[\s\S]*"a:date:сегодня"[\s\S]*"own"/, 'залогов нет — сразу создание, первым — дата');
assert.doesNotMatch(depFirst, /◀️ Назад/, 'списка не было — назад некуда');
const now = new Date(), todayDm = pad(now.getDate()) + '.' + pad(now.getMonth() + 1);
assert.match(say(todayDm), /За что залог\?/); // своя дата, написанная текстом (сегодняшняя — чтобы залог попал в статистику месяца)
assert.match(say('аренда квартиры'), /Какая сумма\?[\s\S]*◀️ Назад/);
const depSaved = say('10 000 thb');
const nov1 = todayDm.replace('.', '\\.') + '\\.\\d{4}';
assert.match(depSaved, new RegExp('✅ Записано в таблицу «Залоги»: Аренда квартиры — 10 000 THB · ' + nov1 + '[\\s\\S]*⏳ Аренда квартиры — 10 000 THB · с ' + nov1 + '[\\s\\S]*Внесено сейчас: 10 000 THB[\\s\\S]*depret:1'));
assert.deepEqual([deps()[0][D('Название')], deps()[0][D('Сумма')], deps()[0][D('Валюта')], deps()[0][D('Статус')]], ['Аренда квартиры', 10000, 'THB', 'Внесён']);
assert.equal(Object.prototype.toString.call(deps()[0][D('Дата внесения')]), '[object Date]', 'дата внесения — датой, не текстом');
assert.equal(deps()[0][D('Дата возврата')], '');
assert.match(tap('depnew'), /Когда внёс[\s\S]*"◀️ Назад","callback_data":"deps"/, 'из списка — назад к списку');
assert.match(tap('deps'), /⏳ Аренда квартиры[\s\S]*"➕ Новый залог","callback_data":"depnew"\},\{"text":"✖️ Отмена","callback_data":"abort"/, 'в списке залогов есть отмена');
tap('depnew'); tap('a:сегодня'); say('мотоцикл');
assert.match(say('3000'), /В какой валюте/);
assert.match(tap('a:THB'), /Внесено сейчас: 13 000 THB/);
const ret = tap('depret:1');
assert.match(ret, /✅ Аренда квартиры — 10 000 THB · возвращён \d\d\.\d\d\.\d{4}[\s\S]*Внесено сейчас: 3 000 THB/);
assert.doesNotMatch(ret, /depret:1/, 'у возвращённого залога нет кнопки');
assert.equal(deps()[0][D('Статус')], 'Возвращён');
assert.equal(Object.prototype.toString.call(deps()[0][D('Дата возврата')]), '[object Date]', 'дата возврата ставится сама');
const depStats = say('📊 Статистика');
assert.match(depStats, /🔒 Залоги: 13 000 THB/, 'внесённые залоги — расход месяца внесения');
assert.match(depStats, /Итого: 26 873 THB \+ 71,45 USD \+ 1 800 RUB/, 'валюты всегда в порядке THB, USD, RUB');
assert.match(depStats, /↩️ Вернулись залоги: 10 000 THB/, 'возврат — справкой');
assert.doesNotMatch(depStats, /Залоги: 3 000/, 'возврат из расходов не вычитается');

// колонки ищутся по заголовку: перестановка в таблице не ломает запись, пропавшая колонка дописывается справа
const head = sheets['Операции'].rows;
const [ia, ib] = [O('Сумма'), O('Дата')];
head.forEach(r => { [r[ia], r[ib]] = [r[ib], r[ia]]; });
head[0][O('Списано с карты')] = 'старая колонка';
say('266 бат продукты карта usd 7.99');
const movedId = idOf(tap('ok'));
const moved = ops().find(r => r[0] === movedId);
assert.equal(moved[O('Сумма')], 266);
assert.equal(O('Списано с карты'), head[0].length - 1, 'пропавшая колонка дописана справа');
assert.equal(moved[O('Списано с карты')], 7.99);
// своя колонка посреди колонок бота: запись идёт только в свои колонки (двумя кусками), чужая остаётся как была
const mine = head[0].indexOf('старая колонка');
moved[mine] = 'моё';
tap('undo:' + movedId);
assert.deepEqual([moved[mine], moved[O('Статус')], moved[O('Сумма')], moved[O('Списано с карты')]], ['моё', 'Отменена', 266, 7.99]);
assert.match(say('📊 Статистика'), /🏦 Комиссии: 550 THB \+ 59,45 USD \+ 300 RUB/, 'старые строки читаются после перестановки');

// меню таблицы «Сбросить нумерацию ID»: «Нет» ничего не меняет, «Да» — следующий ID = наибольший в таблице + 1
const maxId = Math.max(...ops().map(r => r[0]));
props.LAST_OP_ID = String(maxId + 50);
ui.uiAnswer = 'no'; freshRun(); ctx.resetIds();
assert.equal(props.LAST_OP_ID, String(maxId + 50));
ui.uiAnswer = 'yes'; freshRun(); ctx.resetIds();
assert.equal(props.LAST_OP_ID, undefined);
assert.match(alerts.join('\n'), new RegExp('получит #' + (maxId + 1)));
say('1 бат рест нал');
assert.equal(idOf(tap('ok')), maxId + 1);

// «Настроить» с новым токеном (сменили бота): webhook нового бота с секретом от его токена, команды, ID не меняется
freshRun();
ui.prompts = ['NEW', '', ''];
sent.length = 0;
ctx.setup();
const hook = sent.find(m => m.method === 'setWebhook');
assert.equal(hook.url, 'https://example.test/exec?s=' + crypto.createHash('sha256').update('NEW').digest('hex').slice(0, 32));
assert.deepEqual(hook.allowed_updates, ['message', 'callback_query']);
assert.deepEqual(sent.find(m => m.method === 'setMyCommands').commands.map(c => c.command), ['start', 'undo', 'help']);
const menu = sent.find(m => m.method === 'setChatMenuButton');
assert.deepEqual([menu.chat_id, menu.menu_button.type, menu.menu_button.web_app.url], [1, 'web_app', 'https://valenalet.github.io/finance-app/app/?api=https%3A%2F%2Fexample.test%2Fexec'], 'кнопка приложения — в чате владельца, адрес API в ?api=');
assert.deepEqual([props.TELEGRAM_TOKEN, props.ALLOWED_USER_ID, props.WEBAPP_URL], ['NEW', '1', 'https://example.test/exec']);
assert.match(alerts.pop(), /бот подключён/);
props.TELEGRAM_TOKEN = 'T';

// ошибка внутри обработчика сообщает пользователю, а не падает
expectError = true;
vm.runInContext('readOps_ = () => { throw new Error("boom") }', ctx);
assert.match(say('/undo'), /⚠️ Ошибка: boom/);

console.log('bot smoke: all scenarios passed (' + month + ')');
console.log('\nПример статистики:\n' + st);
