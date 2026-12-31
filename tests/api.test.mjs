// node tests/api.test.mjs — API приложения (Api.js) на подделках Google: подпись Telegram, все действия, строки в таблице
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import Fakes from './fakes.js';

const dir = new URL('../apps-script/', import.meta.url);
const sources = fs.readdirSync(dir).filter(f => f.endsWith('.js')).map(f => fs.readFileSync(new URL(f, dir), 'utf8'));
const fake = Fakes.create({ crypto, console: { error() {}, warn() {}, log() {} } });
Object.assign(fake.props, { TELEGRAM_TOKEN: 'T', ALLOWED_USER_ID: '1', SPREADSHEET_ID: 'SHEET' });
const run = () => Fakes.load(sources, fake.globals);
run().setupSheets_();

// initData, как его подписывает Telegram: HMAC-SHA256 полей ключом HMAC('WebAppData', токен)
function initData(user, { token = 'T', authDate = Math.floor(Date.now() / 1000), tamper = false } = {}) {
  const params = { auth_date: String(authDate), query_id: 'AAE', user: JSON.stringify(user) };
  const check = Object.keys(params).sort().map(k => k + '=' + params[k]).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = crypto.createHmac('sha256', secret).update(check).digest('hex');
  if (tamper) params.user = JSON.stringify(Object.assign({}, user, { id: 1 }));
  return Object.entries(Object.assign(params, { hash })).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
}
const me = initData({ id: 1, first_name: 'Я' });
const call = (action, data = {}, init = me, v = 3) =>
  JSON.parse(run().doPost({ parameter: {}, postData: { contents: JSON.stringify(Object.assign({ action, v, initData: init }, data)) } }).text);
const ok = (action, data) => { const r = call(action, data); assert.equal(r.ok, true, action + ': ' + r.error); return r.result; };
const fail = (action, data, re, msg) => { const r = call(action, data); assert.equal(r.ok, false, msg); assert.match(r.error, re, msg); };

const ops = () => fake.tab('Операции').slice(1);
const O = h => fake.tab('Операции')[0].indexOf(h);
const col = (row, ...hs) => hs.map(h => row[O(h)]);

// ---------- доступ ----------
for (const [init, re, why] of [
  ['', /кнопкой в боте/, 'без initData'],
  [initData({ id: 1 }, { token: 'X' }), /Подпись/, 'подпись чужим токеном'],
  [initData({ id: 2 }, { tamper: true }), /Подпись/, 'подменили пользователя после подписи'],
  [initData({ id: 2 }), /Нет доступа/, 'чужой Telegram ID'],
  [initData({ id: 1 }, { authDate: Math.floor(Date.now() / 1000) - 90000 }), /устарела/, 'подпись старше суток'],
]) {
  const r = call('load', {}, init);
  assert.equal(r.ok, false, why);
  assert.match(r.error, re, why);
}
assert.match(call('load', {}, me, 0).error, /обновилось/, 'старая версия страницы');
assert.match(call('drop').error, /Неизвестное действие/);
fake.lock.busy = true;
assert.match(call('load').error, /Lock timeout/, 'очередь занята — ошибка, а не запись мимо лока');
fake.lock.busy = false;
// webhook Telegram на том же адресе — по-прежнему ничего не возвращает (Telegram ждёт 200, а ContentService дал бы 302)
assert.equal(run().doPost({ parameter: { s: 'wrong' }, postData: { contents: '{}' } }), undefined);

// ---------- load на пустой таблице ----------
let st = ok('load');
const today = st.today, month = today.slice(0, 7);
assert.match(today, /^\d{4}-\d\d-\d\d$/);
assert.deepEqual(st.cats[0], { name: 'Продукты', emoji: '🛒' });
assert.deepEqual(st.curs, [{ name: 'THB', emoji: '🇹🇭' }, { name: 'USD', emoji: '🇺🇸' }, { name: 'RUB', emoji: '🇷🇺' }]);
assert.deepEqual(st.sources.map(x => x.emoji + ' ' + x.name), ['💳 Карта USD', '💳 Карта RUB', '💳 Карта THB', '💵 Наличные']);
assert.equal(st.regular.length, 8, 'все ежемесячные платежи — в списке месяца');
assert.deepEqual(st.recent, []);

// ---------- расход ----------
st = ok('saveOp', { type: 'Расход', data: { date: today, amount: 350, cur: 'THB', source: 'Наличные', cat: 'Рестораны', comment: ' ужин ' } });
assert.equal(st.id, 1);
assert.deepEqual(col(ops()[0], 'ID', 'Тип', 'Сумма', 'Валюта', 'Способ оплаты', 'Категория', 'Комментарий', 'Статус'),
  [1, 'Расход', 350, 'THB', 'Наличные', 'Рестораны', 'Ужин', 'Активна']);
assert.deepEqual(st.recent[0].data, { date: today, comment: 'Ужин', amount: 350, cur: 'THB', cat: 'Рестораны', source: 'Наличные', charged: 0 }, 'данные для формы «Исправить»');
// картой в другой валюте — курс и пара
st = ok('saveOp', { type: 'Расход', data: { date: today, amount: 266, cur: 'THB', source: 'Карта USD', charged: 7.99, cat: 'Продукты' } });
assert.deepEqual(col(ops().find(r => r[0] === st.id), 'Списано с карты', 'Курс', 'Пара валют'), [7.99, 33.2916, 'THB/USD']);
// та же валюта у карты — списание не пишется, даже если пришло
st = ok('saveOp', { type: 'Расход', data: { date: today, amount: 12, cur: 'USD', source: 'Карта USD', charged: 5, cat: 'Подписки' } });
assert.deepEqual(col(ops().find(r => r[0] === st.id), 'Списано с карты', 'Курс'), ['', '']);

// ---------- проверка формы ----------
const opById = id => ops().find(r => r[O('ID')] === id);
const good = { date: today, amount: 100, cur: 'THB', source: 'Наличные', cat: 'Продукты' };
for (const [patch, re] of [
  [{ amount: -5 }, /Сумма/], [{ amount: 0 }, /Сумма/], [{ amount: 'abc' }, /Сумма/], [{ cur: 'EUR' }, /Валюта/],
  [{ source: 'Чек' }, /Чем платил/], [{ cat: 'Нет такой' }, /Категория/], [{ date: '2026-02-31' }, /Дата/], [{ date: '15.11.2026' }, /Дата/],
]) fail('saveOp', { type: 'Расход', data: Object.assign({}, good, patch) }, re, JSON.stringify(patch));
fail('saveOp', { type: 'Покупка', data: good }, /Неизвестный тип/);
const rowsBefore = ops().length;
fail('saveOp', { type: 'Перевод', data: { date: today, rub: 50000, usd: 0 } }, /Получено USD/);
assert.equal(ops().length, rowsBefore, 'при ошибке ничего не записано');

// ---------- пополнение: комиссия — отдельная строка ----------
st = ok('saveOp', { type: 'Перевод', data: { date: today, rub: 50000, usd: 580, fee: 300 } });
const tr = st.id;
assert.deepEqual(col(ops().find(r => r[0] === tr), 'Тип', 'Сумма', 'Валюта', 'Получено', 'Валюта получения', 'Курс', 'Пара валют'),
  ['Перевод', 50000, 'RUB', 580, 'USD', 86.2069, 'RUB/USD']);
const trFee = ops().find(r => r[O('Комиссия к операции')] === tr);
assert.deepEqual(col(trFee, 'Тип', 'Категория', 'Сумма', 'Валюта', 'Комментарий'), ['Расход', 'Комиссии', 300, 'RUB', 'Комиссия за перевод']);
assert.equal(st.transferred[month], 50000, 'подсказка «уже переведено за месяц»');
assert.equal(st.recent.find(o => o.id === trFee[0]), undefined, 'строки-комиссии в «Историю» не попадают');

const trView = st.recent.find(o => o.id === tr).data;
assert.deepEqual(trView, { date: today, comment: '', rub: 50000, usd: 580, fee: 300 }, 'данные перевода для формы «Исправить»');
// комиссию убрали при исправлении: её строка отменена, новых нет
const trRows = ops().length;
ok('saveOp', { type: 'Перевод', id: tr, data: Object.assign({}, trView, { fee: 0 }) });
assert.deepEqual([ops().length, col(opById(trFee[0]), 'Статус')[0]], [trRows, 'Отменена']);
ok('saveOp', { type: 'Перевод', id: tr, data: trView });
assert.equal(ops().length, trRows + 1, 'вернули комиссию — новая строка');

// ---------- снятие по чеку: три комиссии ----------
st = ok('saveOp', { type: 'Снятие', data: { date: today, thb: 30000, atm: 250, markup: 5.5, usd: 966.38, op: 956.81, comment: 'krungsri' } });
const wd = st.id;
const fees = () => ops().filter(r => r[O('Комиссия к операции')] === wd && r[O('Статус')] === 'Активна').map(r => [r[O('Комментарий')], r[O('Сумма')], r[O('Валюта')]]);
assert.deepEqual(fees(), [['Access fee банкомата', 250, 'THB'], ['Наценка курса банкомата', 49.88, 'USD'], ['Комиссия банка', 9.57, 'USD']]);
assert.deepEqual(col(ops().find(r => r[0] === wd), 'Сумма', 'Получено', 'Курс', 'Пара валют'), [966.38, 30000, 31.0437, 'THB/USD']);
const wdView = st.recent.find(o => o.id === wd);
assert.deepEqual(wdView.data, { date: today, comment: 'Krungsri', thb: 30000, usd: 966.38, atm: 250, op: 956.81, markup: 5.5 }, '% наценки восстановлен из суммы');

// ---------- исправление: та же строка, тот же ID, комиссии на месте ----------
const count = ops().length;
st = ok('saveOp', { type: 'Снятие', id: wd, data: Object.assign({}, wdView.data, { atm: 300 }) });
assert.equal(st.id, wd);
assert.equal(ops().length, count, 'исправление не добавляет строк');
assert.deepEqual(fees()[0], ['Access fee банкомата', 300, 'THB']);
fail('saveOp', { type: 'Перевод', id: wd, data: { date: today, rub: 1000, usd: 10 } }, /нельзя исправить/, 'тип записи не меняется');
fail('saveOp', { type: 'Расход', id: 999, data: good }, /нельзя исправить/, 'несуществующая запись');

// ---------- отмена и удаление ----------
fail('deleteOp', { id: tr }, /только отменённую/);
st = ok('cancelOp', { id: tr });
assert.deepEqual(ops().filter(r => r[0] === tr || r[O('Комиссия к операции')] === tr).map(r => r[O('Статус')]), ['Отменена', 'Отменена', 'Отменена'], 'отмена вместе с комиссией');
assert.equal(st.recent.find(o => o.id === tr).data, null, 'отменённую не исправляют');
assert.equal(st.transferred[month], undefined, 'отменённый перевод не считается');
ok('cancelOp', { id: tr }); // повторное нажатие — без ошибки
fail('saveOp', { type: 'Перевод', id: tr, data: { date: today, rub: 1000, usd: 10 } }, /нельзя исправить/);
const lastId = Math.max(...ops().map(r => r[0]));
st = ok('deleteOp', { id: tr });
assert.equal(ops().some(r => r[0] === tr || r[O('Комиссия к операции')] === tr), false, 'строка и её комиссия стёрты');
ok('deleteOp', { id: tr }); // уже удалена — без ошибки
st = ok('saveOp', { type: 'Расход', data: good });
assert.equal(st.id, lastId + 1, 'ID удалённых не переиспользуются');
ok('cancelOp', { id: st.id });
ok('deleteOp', { id: st.id });
assert.equal(ok('saveOp', { type: 'Расход', data: good }).id, lastId + 2, 'ID удалённой последней записи — тоже');

// ---------- новая категория ----------
st = ok('saveItem', { list: 'cats', name: '  кофе ', emoji: ' ☕ ' });
assert.equal(st.name, 'Кофе');
assert.deepEqual(st.cats.at(-1), { name: 'Кофе', emoji: '☕' });
const catCount = st.cats.length;
assert.equal(ok('saveItem', { list: 'cats', name: 'КОФЕ' }).cats.length, catCount, 'существующая не дублируется');
fail('saveItem', { list: 'cats', name: '/start' }, /Название категории/);
fail('saveItem', { list: 'ops', name: 'x' }, /Список/);
ok('saveOp', { type: 'Расход', data: Object.assign({}, good, { cat: 'Кофе', amount: 80 }) });

// ---------- залоги ----------
st = ok('addDeposit', { data: { name: 'аренда квартиры', amount: 10000, cur: 'THB', date: today } });
const dep = st.id;
assert.deepEqual(st.deposits.find(x => x.id === dep), { id: dep, name: 'Аренда квартиры', amount: 10000, cur: 'THB', status: 'Внесён', date: today, returnedAt: '' });
fail('addDeposit', { data: { name: '', amount: 10, cur: 'THB', date: today } }, /За что залог/);
st = ok('returnDeposit', { id: dep });
assert.deepEqual([st.deposits[0].status, st.deposits[0].returnedAt], ['Возвращён', today]);
const past = '2001-05-10'; // вне месяца, чтобы не менять статистику ниже
st = ok('addDeposit', { data: { name: 'мотоцикл', amount: 3000, cur: 'THB', date: past } });
assert.equal(st.id, dep + 1, 'у второго залога свой ID');
assert.deepEqual(st.deposits.map(x => x.status), ['Возвращён', 'Внесён']);

// ---------- платёж из списка: обычный расход с названием в комментарии ----------
const rent = st.regular.find(p => p.name === 'Дача');
assert.deepEqual(rent, { id: 1, name: 'Дача', cat: 'Жильё', cur: 'THB', plan: 0 });
ok('saveOp', { type: 'Расход', data: { date: today, amount: 12500, cur: rent.cur, source: 'Карта THB', cat: rent.cat, comment: rent.name } });

// ---------- статистика ----------
const s = ok('stats', { month });
assert.equal(s.month, month);
assert.deepEqual(s.cats.map(c => c.cat), ['Продукты', 'Рестораны', 'Жильё', 'Подписки', 'Комиссии', 'Кофе', '🔒 Залоги'], 'в порядке вкладки «Категории», залоги — в конце');
assert.deepEqual(s.cats.find(c => c.cat === 'Продукты').sums, { THB: 366 });
assert.deepEqual(s.cats.find(c => c.cat === 'Комиссии').sums, { THB: 300, USD: 59.45 }, 'комиссия отменённого перевода не считается');
assert.deepEqual(s.total, { THB: 23596, USD: 71.45 });
assert.deepEqual(s.back, { THB: 10000 });
assert.equal(s.transfers, null);
assert.deepEqual(s.withdrawals, { count: 1, usd: 966.38, thb: 30000, atm: 300, markup: 49.88, bank: 9.57 });
assert.deepEqual(ok('stats', { month: 'мусор' }).month, month, 'кривой месяц — текущий');
assert.deepEqual(ok('stats', { month: '2001-01' }).cats, []);

// ---------- регулярные платежи: новый вместе с расходом, правка, удаление ----------
const regs = () => fake.tab('Регулярные платежи').slice(1);
const R = h => fake.tab('Регулярные платежи')[0].indexOf(h);
const pay = (comment, extra = {}) => ({ type: 'Расход', data: Object.assign({ date: today, amount: 700, cur: 'THB', source: 'Наличные', cat: 'Связь', comment }, extra) });
const nOps = ops().length;
fail('saveOp', Object.assign(pay(''), { newRegular: ' ' }), /Название платежа/);
assert.deepEqual([ops().length, regs().length], [nOps, 8], 'без названия — ни расхода, ни платежа');
st = ok('saveOp', Object.assign(pay(''), { newRegular: 'интернет' }));
const net = st.regular.find(p => p.name === 'Интернет');
assert.deepEqual(net, { id: 9, name: 'Интернет', cat: 'Связь', cur: 'THB', plan: 700 }, 'новый платёж: плановая сумма — эта');
assert.equal(regs().find(r => r[R('Название')] === 'Интернет')[R('Периодичность')], 'Ежемесячно');
assert.equal(col(opById(st.id), 'Комментарий')[0], 'Интернет', 'без комментария расход подписан названием');
st = ok('saveOp', Object.assign(pay('за декабрь', { amount: 650 }), { newRegular: 'ИНТЕРНЕТ' }));
assert.equal(regs().filter(r => /интернет/i.test(r[R('Название')])).length, 1, 'такой уже есть — второй не заводится');
assert.equal(col(opById(st.id), 'Комментарий')[0], 'За декабрь', 'свой комментарий остаётся');

const regData = extra => Object.assign({ name: 'домашний интернет', amount: '', cur: 'RUB', cat: 'Связь' }, extra);
st = ok('saveRegular', { id: net.id, data: regData() });
assert.deepEqual(st.regular.find(p => p.id === net.id), { id: 9, name: 'Домашний интернет', cat: 'Связь', cur: 'RUB', plan: 0 });
assert.equal(regs().find(r => r[R('ID')] === 9)[R('Периодичность')], 'Ежемесячно', 'периодичность не тронута');
ok('saveRegular', { id: net.id, data: regData({ name: 'Домашний интернет', amount: 800 }) }); // своё же название — не повтор
fail('saveRegular', { id: net.id, data: regData({ name: 'дача' }) }, /«Дача» уже есть/);
fail('saveRegular', { id: net.id, data: regData({ cur: 'XXX' }) }, /Валюта/);
fail('saveRegular', { id: 999, data: regData() }, /уже нет/);

st = ok('removeRegular', { id: net.id });
assert.equal(st.regular.some(p => p.id === net.id), false);
assert.equal(regs().length, 8, 'строка платежа стёрта');
assert.equal(ops().length, nOps + 2, 'расходы по нему остались');
assert.equal(ok('removeRegular', { id: 999 }).regular.length, 8, 'нет такого — ничего не меняется');

// ---------- списки: новая валюта и способ оплаты, переименование переписывает записи, удаление их не трогает ----------
st = ok('saveItem', { list: 'curs', name: 'eur', emoji: '🇪🇺' });
assert.deepEqual(st.curs.at(-1), { name: 'EUR', emoji: '🇪🇺' });
fail('saveItem', { list: 'curs', name: 'euro' }, /Валюта/);
ok('saveItem', { list: 'sources', name: 'карта EUR' });
st = ok('saveOp', { type: 'Расход', data: { date: today, amount: 4.5, cur: 'EUR', source: 'Карта EUR', cat: 'Кофе' } });
const eur = st.id;
st = ok('saveItem', { list: 'cats', old: 'Кофе', name: 'кафе', emoji: '🍰' });
assert.deepEqual(st.cats.find(c => c.name === 'Кафе'), { name: 'Кафе', emoji: '🍰' });
assert.equal(st.cats.some(c => c.name === 'Кофе'), false);
assert.equal(ops().filter(r => r[O('Категория')] === 'Кафе').length, 2, 'старые записи — под новым названием');
fail('saveItem', { list: 'cats', old: 'Кафе', name: 'продукты' }, /«Продукты» уже есть/);
fail('saveItem', { list: 'cats', old: 'Нет такой', name: 'Что-то' }, /уже нет/);
ok('saveItem', { list: 'curs', old: 'EUR', name: 'gbp' });
ok('saveItem', { list: 'sources', old: 'Карта EUR', name: 'карта GBP', emoji: '💷' });
assert.deepEqual(col(opById(eur), 'Валюта', 'Способ оплаты'), ['GBP', 'Карта GBP']);
assert.deepEqual(ok('load').sources.at(-1), { name: 'Карта GBP', emoji: '💷' });
// без них не работают пополнения, снятия и комиссии
fail('saveItem', { list: 'cats', old: 'Комиссии', name: 'Сборы' }, /только поменять эмодзи/);
fail('removeItem', { list: 'curs', name: 'USD' }, /только поменять эмодзи/);
assert.equal(ok('saveItem', { list: 'curs', old: 'USD', name: 'USD', emoji: '💲' }).curs[1].emoji, '💲', 'эмодзи — можно');
st = ok('removeItem', { list: 'cats', name: 'Кафе' });
assert.equal(st.cats.some(c => c.name === 'Кафе'), false);
assert.equal(ops().filter(r => r[O('Категория')] === 'Кафе').length, 2, 'записи остались');
fail('saveOp', { type: 'Расход', data: Object.assign({}, good, { cat: 'Кафе' }) }, /Категория/, 'удалённую уже не выбрать');
ok('removeItem', { list: 'cats', name: 'Кафе' }); // уже нет — без ошибки

// ---------- таблицу правят руками ----------
// плановый день поднимает платёж выше
regs()[4][R('Плановый день оплаты')] = 5;
assert.equal(ok('load').regular[0].name, 'Вывоз мусора');
// тип и статус строчными, списание вписано вручную — курс и пара досчитываются при чтении
st = ok('saveOp', { type: 'Расход', data: Object.assign({}, good, { source: 'Карта USD' }) });
const byHand = opById(st.id);
Object.assign(byHand, { [O('Списано с карты')]: 3, [O('Тип')]: 'расход', [O('Статус')]: 'активна' });
ok('load');
assert.deepEqual(col(byHand, 'Курс', 'Пара валют', 'Тип', 'Статус'), [33.3333, 'THB/USD', 'Расход', 'Активна']);
// колонки переставили, одну переименовали: запись идёт по заголовкам, пропавшая дописывается справа, чужая не трогается
const before = ok('stats', { month }), all = fake.tab('Операции'), [ia, ib, ic] = [O('Сумма'), O('Дата'), O('Списано с карты')];
all.forEach(r => { [r[ia], r[ib]] = [r[ib], r[ia]]; });
all[0][ic] = 'моя колонка';
assert.deepEqual(ok('stats', { month }), before, 'старые строки читаются после перестановки');
st = ok('saveOp', { type: 'Расход', data: Object.assign({}, good, { source: 'Карта USD', charged: 7.99 }) });
const moved = opById(st.id);
assert.equal(O('Списано с карты'), all[0].length - 1);
assert.deepEqual(col(moved, 'Сумма', 'Списано с карты'), [100, 7.99]);
moved[ic] = 'моё';
ok('cancelOp', { id: st.id });
assert.deepEqual([moved[ic], ...col(moved, 'Статус', 'Сумма', 'Списано с карты')], ['моё', 'Отменена', 100, 7.99]);
// у каждого раздела своя история: много расходов не вытесняют редкие пополнения
const byType = r => r.recent.reduce((m, o) => Object.assign(m, { [o.type]: (m[o.type] || 0) + 1 }), {});
const rare = ok('saveOp', { type: 'Перевод', data: trView }).id;
for (let i = 0; i < 31; i++) st = ok('saveOp', { type: 'Расход', data: good });
assert.equal(byType(st)['Расход'], 30);
assert.ok(st.recent.some(o => o.id === rare), 'пополнение видно');
assert.equal(st.recent[0].id, st.id, 'новые — первыми');
// пока запрос ждал очереди, другой выдал ID — номер берётся уже после ожидания
const { LockService } = fake.globals;
fake.globals.LockService = { getScriptLock: () => ({ waitLock: () => { fake.props.LAST_OP_ID = '500'; }, releaseLock: () => {} }) };
assert.equal(ok('saveOp', { type: 'Расход', data: good }).id, 501);
fake.globals.LockService = LockService;

console.log('api: all tests passed (' + month + ')');
