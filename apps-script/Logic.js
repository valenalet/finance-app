// Чистые функции без сервисов Google: разбор текста, курсы, сроки платежей.
// Проверяются локально: node tests/logic.test.mjs

const CURRENCY_WORDS = {
  rub: 'RUB', rur: 'RUB', 'р': 'RUB', '₽': 'RUB', 'руб': 'RUB', 'рубль': 'RUB', 'рубля': 'RUB', 'рублей': 'RUB',
  usd: 'USD', '$': 'USD', 'дол': 'USD', 'долл': 'USD', 'доллар': 'USD', 'доллара': 'USD', 'долларов': 'USD', 'бакс': 'USD', 'баксов': 'USD',
  thb: 'THB', '฿': 'THB', 'б': 'THB', 'бат': 'THB', 'бата': 'THB', 'батов': 'THB',
};
// Метка перед числом в строке-шаблоне: «перевод 50000 580 ком 300», «снял 30000 966.38 атм 250»
const FEE_LABELS = { 'ком': 'fee', 'комиссия': 'fee', 'атм': 'atm', 'atm': 'atm', 'банкомат': 'atm' };
// Слово в строке расхода → вид источника. За «карта» может идти валюта карты: «карта usd» → 'Карта USD'
const SOURCE_WORDS = {
  'карта': 'Карта', 'картой': 'Карта', 'карт': 'Карта', 'card': 'Карта',
  'нал': 'Наличные', 'наличные': 'Наличные', 'наличными': 'Наличные', 'наличка': 'Наличные', 'налом': 'Наличные', 'кэш': 'Наличные', 'cash': 'Наличные',
};
// Начальные вкладки «Чем платил» и «Валюты» (дальше списки правятся в приложении) и кнопки чат-бота. THB, USD, RUB нужны пополнениям и снятиям
const SOURCES = ['Карта USD', 'Карта RUB', 'Карта THB', 'Наличные'];
const CURRENCIES = ['THB', 'USD', 'RUB'];
const PERIOD_MONTHS = { 'Ежемесячно': 1, 'Ежеквартально': 3, 'Раз в полгода': 6, 'Ежегодно': 12 };
const MONTHS_RU = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

function own_(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }
function norm_(s) { return String(s).toLowerCase().replace(/ё/g, 'е').trim(); }
function cap_(s) { s = String(s == null ? '' : s); return s.charAt(0).toUpperCase() + s.slice(1); }
// Значение из таблицы → вариант из списка без учёта регистра («отменена» → «Отменена»); не из списка — как есть
function canon_(value, list) { return list.find(x => norm_(x) === norm_(value)) || value; }
function pad2_(n) { return String(n).padStart(2, '0'); }
function round_(n, digits) { const k = Math.pow(10, digits); return Math.round(n * k) / k; }

function fmt_(n) {
  const r = round_(Number(n), 2);
  const [i, f] = String(Math.abs(r)).split('.');
  return (r < 0 ? '-' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (f ? ',' + f : '');
}

function currencyOf_(token) {
  const t = norm_(token).replace(/\.$/, '');
  return own_(CURRENCY_WORDS, t) ? CURRENCY_WORDS[t] : null;
}

// Способ оплаты, начинающийся с words[i]: { source, len } — сколько слов он занял. «Карта» без валюты → 'Карта' (какая — спросим)
function sourceAt_(words, i) {
  const kind = own_(SOURCE_WORDS, norm_(words[i])) ? SOURCE_WORDS[norm_(words[i])] : null;
  if (kind !== 'Карта') return { source: kind, len: 1 };
  const cur = words[i + 1] ? currencyOf_(words[i + 1]) : null;
  return cur ? { source: 'Карта ' + cur, len: 2 } : { source: kind, len: 1 };
}

// Ответ на «Чем платил?»: «нал», «карта usd», кнопка «Карта USD». Карта без валюты не подходит.
function sourceOf_(text) {
  const s = sourceAt_(String(text).trim().split(/\s+/), 0).source;
  return s === 'Карта' ? null : s;
}

// 'Карта USD' → 'USD'; наличные и старое значение «карта» без валюты → null
function cardCur_(source) { const m = /^карта ([A-Z]{3})$/i.exec(source || ''); return m ? m[1].toUpperCase() : null; }

// Валюта карты, если она не совпадает с валютой покупки: тогда есть конвертация и спрашиваем, сколько списано
function convCur_(d) {
  const c = cardCur_(d.source);
  return c && d.cur && c !== d.cur ? c : null;
}

// Курс «крупное за мелкое», как у переводов и снятий: 266 THB и 7,99 USD → 33,29 THB/USD
function pairRate_(amount, cur, charged, cardCur) {
  return amount >= charged
    ? { rate: round_(amount / charged, 4), label: cur + '/' + cardCur }
    : { rate: round_(charged / amount, 4), label: cardCur + '/' + cur };
}

function shiftIso_(iso, days) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function shiftMonth_(ym, delta) { return shiftIso_(ym + '-15', delta * 30.5).slice(0, 7); }

function monthsBetween_(fromYm, toYm) {
  const [a, b] = [fromYm, toYm].map(s => s.split('-').map(Number));
  return (b[0] - a[0]) * 12 + (b[1] - a[1]);
}

function monthTitle_(ym) { return MONTHS_RU[Number(ym.slice(5, 7)) - 1] + ' ' + ym.slice(0, 4); }
function dmy_(iso) { return iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4); }

// «вчера», «позавчера», «14.11», «14.11.26», «14.11.2026» → 'yyyy-MM-dd' или null
function parseDate_(token, today) {
  const t = norm_(token);
  const rel = ['позавчера', 'вчера', 'сегодня'].indexOf(t);
  if (rel >= 0) return shiftIso_(today, rel - 2);
  const m = t.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{2}|\d{4}))?$/);
  if (!m) return null;
  const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : Number(today.slice(0, 4));
  let iso = y + '-' + pad2_(m[2]) + '-' + pad2_(m[1]);
  const d = new Date(iso + 'T00:00:00Z');
  if (isNaN(d) || d.toISOString().slice(0, 10) !== iso) return null; // 31.02 и подобное
  if (!m[3] && iso > today) iso = (y - 1) + iso.slice(4); // «28.12», введённое в январе, — прошлый год
  return iso;
}

// «350», «12.5», «1500р», «$12», «10usd» → { value, cur }
function parseNumberToken_(token) {
  const m = token.match(/^([$₽฿])?(\d+(?:[.,]\d+)?)(\D*)$/);
  if (!m) return null;
  const cur = m[1] ? currencyOf_(m[1]) : (m[3] ? currencyOf_(m[3]) : null);
  if (m[3] && !cur) return null;
  return { value: parseFloat(m[2].replace(',', '.')), cur };
}

function tokenize_(text, maxNums, today, withFees) {
  const out = { nums: [], fees: {}, cur: null, date: null, words: [] };
  let label = null;
  String(text || '').trim().split(/\s+/).filter(Boolean).forEach(tok => {
    // дата цифрами — только после суммы, иначе «12.5» стало бы датой
    const date = !out.date && (out.nums.length || !/^\d/.test(tok)) ? parseDate_(tok, today) : null;
    if (date) { out.date = date; return; }
    const lbl = withFees && own_(FEE_LABELS, norm_(tok)) ? FEE_LABELS[norm_(tok)] : null;
    if (lbl) { label = lbl; return; }
    const num = parseNumberToken_(tok);
    if (num && label) { out.fees[label] = num.value; label = null; return; }
    if (num && out.nums.length < maxNums) { out.nums.push(num.value); out.cur = out.cur || num.cur; return; }
    const cur = !out.cur && currencyOf_(tok);
    if (cur) { out.cur = cur; return; }
    out.words.push(tok);
  });
  return out;
}

function matchCategory_(text, cats) {
  const t = norm_(text);
  const full = cats.filter(c => t === norm_(c) || t.startsWith(norm_(c) + ' ')).sort((a, b) => b.length - a.length)[0];
  if (full) return { cat: full, rest: text.trim().slice(full.length).trim() };
  const words = text.trim().split(/\s+/);
  const w = norm_(words[0]);
  if (w.length < 3) return null;
  const hits = cats.filter(c => norm_(c).split(/[\/\s,]+/).some(k => k.length >= 3 && (k.startsWith(w) || w.startsWith(k))));
  return hits.length === 1 ? { cat: hits[0], rest: words.slice(1).join(' ') } : null;
}

// «350 кафе обед», «12 usd подписки нал», «1500р продукты вчера»
// «266 бат продукты карта usd 7.99» — второе число при оплате картой: сколько списано с карты
function parseExpense_(text, cats, today) {
  // источник вынимаем до разбора, иначе «usd» из «карта usd» стало бы валютой покупки
  // shortcut: «карта» внутри комментария («сим карта») тоже станет источником; экран «Записать?» это покажет
  const words = String(text || '').trim().split(/\s+/);
  const i = words.findIndex(w => own_(SOURCE_WORDS, norm_(w)));
  const found = i >= 0 ? sourceAt_(words, i) : { source: null, len: 0 };
  if (i >= 0) words.splice(i, found.len);
  const source = found.source === 'Карта' ? null : found.source;
  const t = tokenize_(words.join(' '), 1, today, false);
  const j = cardCur_(source) ? t.words.findIndex(w => parseNumberToken_(w)) : -1;
  const charged = j >= 0 ? parseNumberToken_(t.words.splice(j, 1)[0]).value : null;
  const rest = t.words.join(' ');
  const m = rest ? matchCategory_(rest, cats) : null;
  return { amount: t.nums[0] || null, cur: t.cur, date: t.date, cat: m ? m.cat : null, comment: m ? m.rest : rest, source, charged };
}

// «50000 580 ком 300», «30000 966.38 атм 250»
function parseExchange_(text, today) {
  const t = tokenize_(text, 4, today, true);
  return { nums: t.nums, fees: t.fees, date: t.date, comment: t.words.join(' ') };
}

// RUB всегда численно больше USD, а THB больше USD — поэтому порядок двух сумм не важен
function calcTransfer_(nums, fees) {
  if (nums.length < 2 || !nums[0] || !nums[1]) return null;
  const rub = Math.max(nums[0], nums[1]), usd = Math.min(nums[0], nums[1]);
  const fee = own_(fees, 'fee') ? fees.fee : (nums[2] || 0);
  return { rub, usd, fee, rate: round_(rub / usd, 4) };
}

// Снятие по чеку тайского банкомата:
//   thb — выдано наличными; atm — access fee (THB, банкомат конвертирует его вместе с наличными);
//   markup — наценка курса банкомата в %, если он сам конвертировал в USD;
//   op — сумма операции в USD (TOTAL AMOUNT на чеке) = (thb + atm) × курс банкомата;
//   usd — всего списано с карты; разница usd − op — комиссия своего банка.
// Пример: 30000 THB, fee 250, mark-up 5.5%, op 956.81, usd 966.38 → банк 9.57, наценка 49.88, курс 31.04
function calcWithdrawal_(w) {
  if (!w.thb || !w.usd) return null;
  const atm = w.atm || 0, markup = w.markup || 0;
  const op = w.op && w.op <= w.usd ? w.op : w.usd;
  const bank = round_(w.usd - op, 2);
  const markupFee = round_(op * markup / (100 + markup), 2);
  return { thb: w.thb, usd: w.usd, atm, markup, op, bank, markupFee, rate: round_(w.thb / w.usd, 4) };
}

// Курс без комиссий и наценки: сколько THB (наличные + fee) пришлось на USD, ушедшие собственно на обмен
function cleanRate_(thb, usd, thbFees, usdFees) { return (thb + thbFees) / (usd - usdFees); }

// 'paid' — оплачен в этом месяце, 'due' — надо оплатить, 'later' — не в этом месяце
function regularState_(period, paidFor, month) {
  const p = canon_(period || '', Object.keys(PERIOD_MONTHS));
  const n = own_(PERIOD_MONTHS, p) ? PERIOD_MONTHS[p] : (Number(p) || 1);
  if (paidFor === month) return 'paid';
  return !paidFor || monthsBetween_(paidFor, month) >= n ? 'due' : 'later';
}

