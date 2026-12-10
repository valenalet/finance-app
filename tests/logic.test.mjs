// node tests/logic.test.mjs — проверка парсера и расчёта курсов из apps-script/Logic.js
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('../apps-script/Logic.js', import.meta.url), 'utf8'), ctx);
const L = ctx;
const T = '2026-11-15';
const CATS = ['Продукты', 'Рестораны', 'Жильё', 'Транспорт', 'Связь', 'ЖКХ', 'Подписки', 'Покупки', 'Развлечения', 'Прочее', 'Комиссии'];
const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k]]));
const E = ['amount', 'cur', 'date', 'cat', 'comment'];

assert.deepEqual(pick(L.parseExpense_('350 рест обед', CATS, T), E), { amount: 350, cur: null, date: null, cat: 'Рестораны', comment: 'обед' });
assert.deepEqual(pick(L.parseExpense_('12.5 usd подписки netflix', CATS, T), E), { amount: 12.5, cur: 'USD', date: null, cat: 'Подписки', comment: 'netflix' });
assert.deepEqual(pick(L.parseExpense_('1500р продукты вчера', CATS, T), E), { amount: 1500, cur: 'RUB', date: '2026-11-14', cat: 'Продукты', comment: '' });
assert.equal(L.parseExpense_('350 кафе 14.11', CATS, T).date, '2026-11-14');
assert.equal(L.parseExpense_('350 кафе 28.12', CATS, '2026-01-05').date, '2025-12-28');
assert.equal(L.parseExpense_('350 кафе 31.02', CATS, T).date, null);
assert.equal(L.parseExpense_('350 жилье', CATS, T).cat, 'Жильё');
assert.equal(L.parseExpense_('200 ресторан', CATS, T).cat, 'Рестораны');
assert.equal(L.parseExpense_('500 жкх', CATS, T).cat, 'ЖКХ');
assert.equal(L.parseExpense_('350 кафе', CATS, T).cat, null); // «кафе» больше не категория — бот спросит кнопками
assert.deepEqual(pick(L.parseExpense_('350 обед', CATS, T), ['amount', 'cat', 'comment']), { amount: 350, cat: null, comment: 'обед' });
assert.deepEqual(pick(L.parseExpense_('рестораны', CATS, T), ['amount', 'cat']), { amount: null, cat: 'Рестораны' });
assert.equal(L.parseExpense_('кафе 350 батарейки', CATS, T).cur, null);
assert.equal(L.parseExpense_('350 constructor', CATS, T).cur, null);
assert.equal(L.parseExpense_('1,5 $ прочее', CATS, T).amount, 1.5);
// слова валют: регистр и слитное написание не важны
for (const [w, c] of [['бат', 'THB'], ['thb', 'THB'], ['Бат', 'THB'], ['руб', 'RUB'], ['rub', 'RUB'], ['р', 'RUB'], ['дол', 'USD'], ['usd', 'USD'], ['USD', 'USD'], ['$', 'USD']]) {
  assert.equal(L.parseNumberToken_('10000' + w).cur, c, w);
  assert.equal(L.parseExpense_('10000 ' + w, CATS, T).cur, c, w);
}
// источник оплаты: слово убирается из комментария и не мешает категории
assert.deepEqual(pick(L.parseExpense_('350 бат нал рест ужин', CATS, T), ['cat', 'comment', 'source']), { cat: 'Рестораны', comment: 'ужин', source: 'Наличные' });
const S = ['amount', 'cur', 'cat', 'comment', 'source', 'charged'];
assert.deepEqual(pick(L.parseExpense_('266 бат продукты карта usd 7.99', CATS, T), S), { amount: 266, cur: 'THB', cat: 'Продукты', comment: '', source: 'Карта USD', charged: 7.99 });
assert.deepEqual(pick(L.parseExpense_('12 usd подписки netflix картой rub 1050', CATS, T), S), { amount: 12, cur: 'USD', cat: 'Подписки', comment: 'netflix', source: 'Карта RUB', charged: 1050 });
assert.deepEqual(pick(L.parseExpense_('266 продукты карта usd', CATS, T), ['cur', 'source']), { cur: null, source: 'Карта USD' }, '«usd» после «карта» — валюта карты, не покупки');
assert.deepEqual(pick(L.parseExpense_('350 бат рест карта', CATS, T), ['source', 'comment']), { source: null, comment: '' }, 'карта без валюты — спросим какая');
assert.equal(L.sourceOf_('Карта USD'), 'Карта USD');
assert.equal(L.sourceOf_('нал'), 'Наличные');
assert.equal(L.sourceOf_('карта'), null);
assert.equal(L.convCur_({ source: 'Карта USD', cur: 'THB' }), 'USD');
assert.equal(L.convCur_({ source: 'Карта THB', cur: 'THB' }), null);
assert.equal(L.convCur_({ source: 'карта', cur: 'THB' }), null, 'старое значение без валюты карты');
assert.equal(L.convCur_({ source: 'карта usd', cur: 'THB' }), 'USD', 'регистр в таблице не важен');
assert.deepEqual({ ...L.pairRate_(266, 'THB', 7.99, 'USD') }, { rate: 33.2916, label: 'THB/USD' });
assert.deepEqual({ ...L.pairRate_(12, 'USD', 1050, 'RUB') }, { rate: 87.5, label: 'RUB/USD' });
assert.equal(L.parseExpense_('350 бат рест ужин', CATS, T).source, null);
assert.equal(L.parseExpense_('350 бат налог', CATS, T).source, null);

const tr = L.parseExchange_('50000 580 ком 300 через тинькофф', T);
assert.deepEqual({ ...L.calcTransfer_(tr.nums, tr.fees) }, { rub: 50000, usd: 580, fee: 300, rate: 86.2069 });
assert.equal(tr.comment, 'через тинькофф');
assert.equal(L.calcTransfer_([580, 50000], {}).rub, 50000);
assert.equal(L.calcTransfer_([50000], {}), null);

// чек Krungsri: 30 000 THB, access fee 250, mark-up 5.5%, TOTAL 956.81 USD, банк списал 966.38
const r = L.calcWithdrawal_({ thb: 30000, atm: 250, markup: 5.5, op: 956.81, usd: 966.38 });
assert.deepEqual({ ...r }, { thb: 30000, usd: 966.38, atm: 250, markup: 5.5, op: 956.81, bank: 9.57, markupFee: 49.88, rate: 31.0437 });
const clean = L.cleanRate_(30000, 966.38, 250, 9.57 + 49.88);
assert.equal(L.round_(clean, 2), 33.35);
assert.equal(L.round_(966.38 - 30000 / clean, 2), 66.95);
// без конвертации банкоматом и без суммы операции: всё списанное — обмен
assert.deepEqual({ ...L.calcWithdrawal_({ thb: 10000, usd: 315 }) }, { thb: 10000, usd: 315, atm: 0, markup: 0, op: 315, bank: 0, markupFee: 0, rate: 31.746 });
// сумма операции больше списанного (ошибка ввода, например THB) — игнорируется
assert.equal(L.calcWithdrawal_({ thb: 30000, usd: 966.38, op: 30250 }).bank, 0);
assert.equal(L.calcWithdrawal_({ usd: 315 }), null);
const wl = L.parseExchange_('30000 966.38 атм 250', T);
assert.deepEqual([...wl.nums], [30000, 966.38]);
assert.equal(wl.fees.atm, 250);

assert.equal(L.regularState_('ежемесячно', '', '2026-11'), 'due');
assert.equal(L.regularState_('ежемесячно', '2026-10', '2026-11'), 'due');
assert.equal(L.regularState_('ежемесячно', '2026-11', '2026-11'), 'paid');
assert.equal(L.regularState_('ежегодно', '2026-03', '2026-11'), 'later');
assert.equal(L.regularState_('ежегодно', '2025-11', '2026-11'), 'due');
assert.equal(L.regularState_('Ежеквартально', '2026-09', '2026-11'), 'later', 'регистр периодичности не важен');
assert.equal(L.canon_('отменена', ['Активна', 'Отменена']), 'Отменена');

assert.equal(L.fmt_(50000), '50 000');
assert.equal(L.fmt_(86.2069), '86,21');
assert.equal(L.shiftMonth_('2026-01', -1), '2025-12');
assert.equal(L.shiftMonth_('2026-12', 1), '2027-01');

console.log('logic: all tests passed');
