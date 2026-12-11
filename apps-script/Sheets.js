// Хранение в Google Sheets: структура вкладок, чтение и запись строк.

// Ключ поля ↔ заголовок колонки (по одному индексу). Колонки в таблице ищутся по заголовку, порядок здесь — только для новой таблицы.
const OP_KEYS = ['id', 'date', 'type', 'cat', 'amount', 'cur', 'source', 'charged', 'got', 'gotCur', 'rate', 'pair', 'comment', 'status', 'parent', 'created'];
// Регулярные платежи — заготовки; оплачен ли платёж в месяце, видно по «Операциям» (regularStates_)
const REG_KEYS = ['id', 'name', 'cat', 'plan', 'cur', 'period', 'day'];
const DEP_KEYS = ['id', 'name', 'amount', 'cur', 'status', 'date', 'returnedAt'];
// Списки формы — вкладки «название | эмодзи»: категории, валюты, чем платил (items_)
const LIST_KEYS = ['name', 'emoji'];
const SHEETS = {
  ops: { name: 'Операции', header: ['ID', 'Дата', 'Тип', 'Категория', 'Сумма', 'Валюта', 'Способ оплаты', 'Списано с карты', 'Получено', 'Валюта получения', 'Курс', 'Пара валют', 'Комментарий', 'Статус', 'Комиссия к операции', 'Создано'] },
  regular: { name: 'Регулярные платежи', header: ['ID', 'Название', 'Категория', 'Плановая сумма', 'Валюта', 'Периодичность', 'Плановый день оплаты'] },
  deposits: { name: 'Залоги', header: ['ID', 'Название', 'Сумма', 'Валюта', 'Статус', 'Дата внесения', 'Дата возврата'] },
  cats: { name: 'Категории', header: ['Категория', 'Эмодзи'] },
  curs: { name: 'Валюты', header: ['Валюта', 'Эмодзи'] },
  sources: { name: 'Чем платил', header: ['Способ оплаты', 'Эмодзи'] },
};
// Значения в таблице пишутся с большой буквы, читаются без учёта регистра (canon_ в readOps_/readRegular_)
const TYPE = { expense: 'Расход', transfer: 'Перевод', withdraw: 'Снятие' };
const ACTIVE = 'Активна';
const CANCELLED = 'Отменена';
const DEPOSIT = { held: 'Внесён', returned: 'Возвращён' };
const FEE_CATEGORY = 'Комиссии';

// SpreadsheetApp (~0,3 с на открытие) нужен только «Настроить» и для дописывания пропавшего заголовка
let ss_;
function ss() { return ss_ || (ss_ = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'))); }
const sheets_ = {};
function sheet_(key) { return sheets_[key] || (sheets_[key] = ss().getSheetByName(SHEETS[key].name)); }

// Читаем все вкладки одним запросом Sheets API (~0,2 с вместо 1,5–2 с через SpreadsheetApp) и держим до конца запуска.
// Даты приходят числом дней с 30.12.1899 (isoOf_). Записи (writeRow_, deleteRows_) сразу правят и этот кэш.
let tabs_;
function tab_(key) {
  if (!tabs_) {
    const keys = Object.keys(SHEETS);
    const res = Sheets.Spreadsheets.Values.batchGet(prop_('SPREADSHEET_ID'), {
      ranges: keys.map(k => "'" + SHEETS[k].name + "'"), valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER' });
    tabs_ = {};
    keys.forEach((k, i) => { tabs_[k] = res.valueRanges[i].values || []; });
  }
  return tabs_[key];
}

// Номера колонок (с 0) для заголовков SHEETS[key].header: колонки можно переставлять. Недостающая дописывается справа.
const cols_ = {};
function colsOf_(key) {
  if (cols_[key]) return cols_[key];
  const rows = tab_(key), head = (rows[0] = rows[0] || []).map(h => String(h).trim());
  return (cols_[key] = SHEETS[key].header.map(h => {
    let i = head.indexOf(h);
    if (i < 0) { i = head.length; head.push(h); rows[0][i] = h; sheet_(key).getRange(1, i + 1).setValue(h).setFontWeight('bold'); }
    return i;
  }));
}

function readRows_(key, keys, requiredKey) {
  const cols = colsOf_(key);
  return tab_(key).slice(1)
    .map((r, i) => { const o = { row: i + 2 }; keys.forEach((k, j) => { o[k] = r[cols[j]] === undefined ? '' : r[cols[j]]; }); return o; })
    .filter(o => o[requiredKey] !== '');
}

// Записи за запуск копятся в pending_ и уходят в таблицу в flushWrites_ — перед любым ответом в Telegram (tg_)
// и в конце doPost: так «Записано» появляется только после записи. Новая строка — под последней с данными,
// её номер — длина кэша вкладки после записи.
const pending_ = [];
function writeRow_(key, keys, o) {
  const cols = colsOf_(key), rows = tab_(key);
  const cells = keys.map((k, j) => [cols[j], o[k] == null ? '' : o[k]]).sort((a, b) => a[0] - b[0]);
  if (!o.row) {
    const values = new Array(cells[cells.length - 1][0] + 1).fill('');
    cells.forEach(([c, v]) => { values[c] = v; });
    rows.push(values);
    pending_.push({ key, row: rows.length, col: 0, values, append: true });
    return;
  }
  // Только свои колонки, соседние — одним куском: чужие колонки (и формулы в них) остаются как есть
  const raw = rows[o.row - 1] = rows[o.row - 1] || [];
  let start = 0;
  cells.forEach(([c, v], i) => {
    raw[c] = v;
    if (i + 1 < cells.length && cells[i + 1][0] === c + 1) return; // кусок продолжается
    pending_.push({ key, row: o.row, col: cells[start][0], values: cells.slice(start, i + 1).map(x => x[1]) });
    start = i + 1;
  });
}

// Изменения строк — одним запросом, новые строки — одним запросом на вкладку (append ровно под последней строкой с данными,
// поэтому ничего не перезаписывает и при нехватке строк таблица растёт сама). USER_ENTERED — как ввод руками:
// дата текстом «2026-11-15» становится датой, как раньше при записи через SpreadsheetApp.
function flushWrites_() {
  if (!pending_.length) return;
  const writes = pending_.splice(0), id = prop_('SPREADSHEET_ID');
  const range = w => "'" + SHEETS[w.key].name + "'!R" + w.row + 'C' + (w.col + 1) + ':R' + w.row + 'C' + (w.col + w.values.length);
  const cells = w => w.values.map(v => (v instanceof Date ? dateText_(v) : v));
  const data = writes.filter(w => !w.append).map(w => ({ range: range(w), values: [cells(w)] }));
  if (data.length) Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: 'USER_ENTERED', data }, id);
  Object.keys(SHEETS).forEach(key => {
    const added = writes.filter(w => w.append && w.key === key);
    if (added.length) Sheets.Spreadsheets.Values.append({ values: added.map(cells) }, id, range(added[0]), { valueInputOption: 'USER_ENTERED' });
  });
}
// Date (toDate_, new Date()) → «2026-11-15» или «2026-11-15 17:57:13» в поясе скрипта = поясе таблицы
function dateText_(d) {
  const t = [d.getHours(), d.getMinutes(), d.getSeconds()];
  return isoOf_(d) + (t.some(Boolean) ? ' ' + t.map(pad2_).join(':') : '');
}

// Дата → 'yyyy-MM-dd'. Из Sheets API она приходит числом дней с 30.12.1899 в поясе таблицы — считаем без часовых поясов.
// Date — значение, записанное в этом же запуске (toDate_, локальная полночь в поясе скрипта).
function isoOf_(v) {
  if (typeof v === 'number') return new Date((Math.floor(v) - 25569) * 864e5).toISOString().slice(0, 10);
  return v instanceof Date ? v.getFullYear() + '-' + pad2_(v.getMonth() + 1) + '-' + pad2_(v.getDate()) : String(v);
}
function toDate_(iso) { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); }

// Один запрос Telegram = одно выполнение скрипта: «Операции» читаются один раз, addOp_ дописывает в этот список
let ops_;
function readOps_() {
  if (ops_) return ops_;
  const ops = readRows_('ops', OP_KEYS, 'id').map(o => Object.assign(o, {
    date: isoOf_(o.date),
    type: canon_(o.type, Object.values(TYPE)),
    status: canon_(o.status, [ACTIVE, CANCELLED]),
    source: canon_(o.source, names_('sources')),
    comment: o.parent ? canon_(o.comment, Object.values(FEE)) : o.comment, // по тексту находится комиссия
  }));
  // «Списано с карты» вписали в таблицу вручную — досчитываем курс и пару валют
  ops.filter(o => o.type === TYPE.expense && Number(o.charged) > 0 && o.rate === '' && convCur_(o)).forEach(o => {
    const r = pairRate_(Number(o.amount), o.cur, Number(o.charged), convCur_(o));
    Object.assign(o, { rate: r.rate, pair: r.label });
    writeOp_(o);
  });
  return (ops_ = ops);
}
function writeOp_(o) {
  o.comment = cap_(o.comment);
  writeRow_('ops', OP_KEYS, Object.assign({}, o, { date: toDate_(o.date) }));
}

// Новый ID = максимальный из журнала и последнего выданного (LAST_OP_ID) + 1: после удаления строк ID не переиспользуется,
// и кнопки старых сообщений не попадут в чужую запись. Вызывается под LockService.
function addOp_(o) {
  const idCol = colsOf_('ops')[0];
  o.id = tab_('ops').slice(1).reduce((m, r) => Math.max(m, Number(r[idCol]) || 0), Number(prop_('LAST_OP_ID')) || 0) + 1;
  setProp_('LAST_OP_ID', String(o.id));
  o.status = ACTIVE;
  o.created = new Date();
  writeOp_(o);
  o.row = tab_('ops').length; // строка, которую только что дописал writeRow_: повторная запись обновит её
  if (ops_) ops_.push(o);
  return o;
}

// Строки удаляются одним запросом, снизу вверх — чтобы номера оставшихся не сдвигались. Накопленные записи — до удаления.
function deleteRows_(key, rows) {
  flushWrites_();
  const id = prop_('SPREADSHEET_ID');
  const sheetId = Sheets.Spreadsheets.get(id, { fields: 'sheets.properties(sheetId,title)' }).sheets
    .find(s => s.properties.title === SHEETS[key].name).properties.sheetId;
  rows.sort((a, b) => b - a);
  Sheets.Spreadsheets.batchUpdate({ requests: rows.map(r => ({ deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: r - 1, endIndex: r } } })) }, id);
  rows.forEach(r => tab_(key).splice(r - 1, 1));
  if (key === 'ops') ops_ = null;
}

// Платёж, добавленный вручную без ID, получает его автоматически
function readRegular_() {
  const list = readRows_('regular', REG_KEYS, 'name').map(p => Object.assign(p, { period: canon_(p.period, Object.keys(PERIOD_MONTHS)) }));
  let max = list.reduce((m, p) => Math.max(m, Number(p.id) || 0), 0);
  list.filter(p => !p.id).forEach(p => { p.id = ++max; writeRegular_(p); });
  return list;
}
function writeRegular_(p) { writeRow_('regular', REG_KEYS, p); }
function addRegular_(p) {
  p.id = readRegular_().reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1;
  writeRegular_(p);
  return p;
}

// Даты залога в коде — 'yyyy-MM-dd', в таблице — даты; пустые или вписанные вручную текстом не трогаем
function readDeposits_() {
  const iso = v => (v instanceof Date || typeof v === 'number' ? isoOf_(v) : v);
  return readRows_('deposits', DEP_KEYS, 'name').map(x => Object.assign(x, {
    status: canon_(x.status, Object.values(DEPOSIT)), date: iso(x.date), returnedAt: iso(x.returnedAt),
  }));
}
function writeDeposit_(x) {
  const date = v => (/^\d{4}-\d\d-\d\d$/.test(v) ? toDate_(v) : v);
  writeRow_('deposits', DEP_KEYS, Object.assign({}, x, { date: date(x.date), returnedAt: date(x.returnedAt) }));
}
function addDeposit_(x) {
  x.id = readDeposits_().reduce((m, y) => Math.max(m, Number(y.id) || 0), 0) + 1;
  x.status = DEPOSIT.held;
  writeDeposit_(x);
  return x;
}

// Пункты списка в порядке вкладки: { row, name, emoji }. В операциях хранится название, эмодзи — только для показа
function items_(key) {
  return readRows_(key, LIST_KEYS, 'name').map(x => Object.assign(x, { name: String(x.name).trim(), emoji: String(x.emoji).trim() })).filter(x => x.name);
}
function names_(key) { return items_(key).map(x => x.name); }
function categories_() { return names_('cats'); }
function catEmoji_(name) { const c = items_('cats').find(x => x.name === name); return c ? c.emoji : ''; }
// «🛒 Продукты»; без эмодзи — просто название
function catLabel_(name) { return (catEmoji_(name) ? catEmoji_(name) + ' ' : '') + name; }

// Создаёт недостающие вкладки. Существующие вкладки с данными не трогает — повторный запуск безопасен.
function setupSheets_() {
  const book = SpreadsheetApp.getActive();
  book.setSpreadsheetTimeZone(TZ);
  const seeds = {
    regular: [
      ['Дача', 'THB', 'Жильё'], ['Парковка', 'THB', 'Транспорт'], ['Роутер', 'THB', 'Связь'],
      ['Почта', 'RUB', 'Связь'], ['Вывоз мусора', 'RUB', 'ЖКХ'], ['Газ', 'RUB', 'ЖКХ'],
      ['Отопление', 'THB', 'ЖКХ'], ['Охрана', 'THB', 'ЖКХ'],
    ].map(([name, cur, cat], i) => {
      const p = { id: i + 1, name, cur, cat, period: 'Ежемесячно' };
      return REG_KEYS.map(k => (k in p ? p[k] : ''));
    }),
    cats: [['Продукты', '🛒'], ['Рестораны', '🍽️'], ['Жильё', '🏠'], ['Транспорт', '🛵'], ['Связь', '📱'], ['ЖКХ', '💡'], ['Подписки', '📺'],
      ['Покупки', '🛍️'], ['Развлечения', '🎉'], ['Прочее', '📦'], [FEE_CATEGORY, '🏦']],
    curs: [['THB', '🇹🇭'], ['USD', '🇺🇸'], ['RUB', '🇷🇺']],
    sources: SOURCES.map(s => [s, s === 'Наличные' ? '💵' : '💳']),
  };
  Object.keys(SHEETS).forEach(key => {
    const def = SHEETS[key];
    const sh = book.getSheetByName(def.name) || book.insertSheet(def.name);
    if (sh.getLastRow() > 0) return;
    sh.getRange(1, 1, 1, def.header.length).setValues([def.header]).setFontWeight('bold');
    sh.setFrozenRows(1);
    if (seeds[key]) sh.getRange(2, 1, seeds[key].length, seeds[key][0].length).setValues(seeds[key]);
    const list = values => SpreadsheetApp.newDataValidation().requireValueInList(values).build();
    const column = title => { const c = String.fromCharCode(65 + def.header.indexOf(title)); return sh.getRange(c + '2:' + c); };
    if (key === 'ops') {
      column('Дата').setNumberFormat('dd.mm.yyyy');
      column('Создано').setNumberFormat('dd.mm.yyyy hh:mm');
    }
    if (key === 'regular') {
      column('Валюта').setDataValidation(list(['RUB', 'USD', 'THB']));
      column('Периодичность').setDataValidation(list(Object.keys(PERIOD_MONTHS)));
    }
    if (key === 'deposits') {
      column('Валюта').setDataValidation(list(['RUB', 'USD', 'THB']));
      column('Статус').setDataValidation(list(Object.values(DEPOSIT)));
      column('Дата внесения').setNumberFormat('dd.mm.yyyy');
      column('Дата возврата').setNumberFormat('dd.mm.yyyy');
    }
  });
  const blank = book.getSheetByName('Лист1') || book.getSheetByName('Sheet1');
  if (blank && blank.getLastRow() === 0) book.deleteSheet(blank);
}
