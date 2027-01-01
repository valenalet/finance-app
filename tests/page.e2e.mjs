// node tests/page.e2e.mjs — страница app/ в Chrome без окна: все экраны в тестовом режиме (подделки)
// и настоящая ветка fetch против заглушки сервера. Один раз: npm i (ставит playwright-core).
// Chrome — из /Applications или путь в CHROME; SHOTS=<папка> — сохранить снимки экранов
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = process.env.SHOTS || '';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript' };
const site = http.createServer((q, r) => {
  const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': (TYPES[path.extname(f)] || 'text/plain') + '; charset=utf-8' });
  fs.createReadStream(f).pipe(r);
});
// Как Apps Script: POST /exec → 302 на GET /echo с JSON. Предварительный OPTIONS не обслуживаем — если браузер его пошлёт, запрос упадёт
// reply — ответ на любой запрос, wait — задержка ответа, мс
const seen = [];
let reply = { ok: false, error: 'Открой приложение кнопкой в боте' }, wait = 0;
const stub = http.createServer((q, r) => {
  seen.push(q.method + ' ' + q.url + ' ' + (q.headers['content-type'] || ''));
  if (q.method === 'POST' && q.url.startsWith('/exec')) {
    let body = '';
    q.on('data', c => (body += c));
    return q.on('end', () => { seen.push('body ' + body); r.writeHead(302, { location: '/echo', 'access-control-allow-origin': '*' }); r.end(); });
  }
  if (q.method === 'GET' && q.url === '/echo') {
    r.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    const body = JSON.stringify(reply);
    return setTimeout(() => r.end(body), wait);
  }
  r.writeHead(405); r.end();
});
await new Promise(ok => site.listen(0, ok));
await new Promise(ok => stub.listen(0, ok));
const SITE = 'http://localhost:' + site.address().port, STUB = 'http://127.0.0.1:' + stub.address().port;

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 375, height: 760 }, deviceScaleFactor: 2 });
await ctx.clock.setFixedTime('2026-12-15T12:00:00'); // середина месяца: 1-го числа вчерашние примеры ушли бы в прошлый и суммы месяца не сошлись
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()); });
let asked = '', yes = true; // вопрос приложения и ответ на него
page.on('dialog', d => { asked = d.message(); return yes ? d.accept() : d.dismiss(); });

const shot = name => page.screenshot({ path: path.join(OUT || os.tmpdir(), 'finance-' + name + '.png'), fullPage: true });
const toast = async re => {
  try { await page.locator('#toast', { hasText: re }).waitFor({ timeout: 5000 }); }
  catch (e) { await shot('fail'); throw new Error('снимок в ' + (OUT || os.tmpdir()) + '; нет подсказки ' + re + '; на экране: ' + await page.locator('#toast').innerText() + ' | ' + errors.join('; ')); }
  await page.locator('#toast').evaluate(t => (t.hidden = true));
};
const btn = (text, scope = page) => scope.locator('button', { hasText: text }).first();
const fill = (k, v) => page.fill(`input[data-k="${k}"]`, String(v));
const calc = () => page.locator('#calc').innerText();
const go = (name, p = page) => p.locator('nav button', { hasText: name }).click();
const more = page.locator('[data-act=hist]'); // «История» под формой
const item = (id, p = page) => p.locator(`.item[data-v="${id}"]`); // запись в истории, которую можно нажать
// Нажать на запись посередине экрана → где стояла страница: туда она должна вернуться
const openItem = async (id, p = page) => {
  await item(id, p).evaluate(e => e.scrollIntoView({ block: 'center' }));
  const y = await p.evaluate(() => scrollY);
  await item(id, p).click();
  return y;
};
// после удаления страница короче: ниже её конца не прокрутить
const samePlace = async (y, msg) => {
  const [now, max] = await page.evaluate(() => [scrollY, document.documentElement.scrollHeight - innerHeight]);
  assert.ok(now > 0 && Math.abs(now - Math.min(y, max)) < 2, `${msg}: было ${y}, стало ${now}, конец ${max}`);
};
const title = (p = page) => p.locator('h2').innerText();

await page.goto(SITE + '/app/');
await page.locator('nav').waitFor();
// пять кнопок внизу, приложение открыто на «Расходе»; подписи помещаются и на узком экране
assert.deepEqual(await page.locator('nav button').allInnerTexts(), ['Расход', 'Пополнение', 'Снятие', 'Залог', 'Статистика']);
assert.equal(await page.locator('nav button.on').innerText(), 'Расход');
assert.equal(await page.locator('nav svg').count(), 5);
assert.equal(await page.locator('h2').count(), 0, 'у «Расхода» заголовка нет');
assert.equal(await page.locator('main > .card:first-child > .top:first-child > .seg .chip.on').innerText(), 'Разовый', 'переключатель — первой строкой формы');
assert.deepEqual(await page.locator('[data-act=fix]').evaluateAll(a => a.map(b => [b.getAttribute('aria-label'), b.innerText, b.querySelectorAll('svg').length])),
  Array(3).fill(['Изменить', '', 1]), 'карандаш у списков — значок');
await go('Пополнение');
const h2 = await page.locator('h2').boundingBox();
assert.ok(Math.abs(h2.x + h2.width / 2 - 375 / 2) < 1, 'название раздела — по центру экрана');
await go('Расход');
await page.setViewportSize({ width: 320, height: 760 });
for (const name of ['Пополнение', 'Снятие', 'Залог', 'Статистика', 'Расход']) { // у открытого раздела подпись жирная
  await go(name);
  assert.deepEqual(await page.locator('nav button').evaluateAll(a => a.filter(b => b.scrollWidth > b.clientWidth).map(b => b.textContent)), [], name + ': подпись шире кнопки');
}
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'страница не шире экрана');
if (OUT) await page.screenshot({ path: path.join(OUT, 'finance-0-narrow.png') });
await page.setViewportSize({ width: 375, height: 760 });
// начатая форма переживает поход в «Статистику»; другой раздел открывается чистым
await fill('amount', '5');
await page.keyboard.press('Enter'); // пока печатаешь, меню скрыто
await go('Статистика');
assert.equal(await page.locator('nav button.on').innerText(), 'Статистика');
await go('Расход');
assert.equal(await page.inputValue('input[data-k="amount"]'), '5');
await go('Залог');
assert.equal(await page.inputValue('input[data-k="amount"]'), '', 'в другом разделе — чистая форма');
await go('Расход');
assert.equal(await page.inputValue('input[data-k="amount"]'), '');
if (OUT) await shot('1-form');
assert.equal(await page.locator('#save').isDisabled(), true, 'пустая форма — «Сохранить» неактивна');

// дата: «Сегодня», «Вчера», позавчера и 📅 — в нём день перед позавчера; нажал — выбран он и написан на кнопке, календарь — любая дата
const today = await btn('Сегодня').getAttribute('data-v'), dateIn = page.locator('input[type=date]'), pick = page.locator('.datepick');
const before = (iso, n) => new Date(Date.parse(iso) - n * 864e5).toISOString().slice(0, 10);
const short = iso => iso.split('-').reverse().join('.');
assert.equal(await page.locator(`.chip[data-v="${before(today, 2)}"]`).innerText(), short(before(today, 2)), 'третья — позавчера, «09.12.2026»');
assert.equal(await pick.innerText(), '📅');
assert.equal(await dateIn.inputValue(), before(today, 3), 'в календаре — день перед позавчера');
assert.equal(await page.locator('.datepick.on').count(), 0, 'пока выбрано «Сегодня», календарь не подсвечен');
await dateIn.focus();
assert.equal(await page.locator('.datepick.on').innerText(), short(before(today, 3)), 'нажатие на 📅 выбирает эту дату и пишет её на кнопке');
assert.equal(await page.locator('.chip.on[data-k=date]').count(), 0);
await page.locator(`.chip[data-v="${before(today, 2)}"]`).click();
assert.equal(await page.locator('.chip.on[data-k=date]').innerText(), short(before(today, 2)));
await dateIn.fill(before(today, 40));
assert.equal(await dateIn.inputValue(), before(today, 40), 'дата из календаря');
assert.equal(await page.locator('.datepick.on').innerText(), short(before(today, 40)));
await btn('Сегодня').click();
assert.equal(await pick.innerText(), '📅');
assert.equal(await dateIn.inputValue(), before(today, 3), 'выбрано «Сегодня» — в календаре снова день перед позавчера');

// клавиатура прячется нажатием мимо полей и кнопок и клавишей ввода: у цифровой клавиатуры iPhone нет «Готово»
const typing = () => page.evaluate(() => document.activeElement.tagName === 'INPUT');
const amountDone = page.locator('input[data-k="amount"] + .done');
await amountDone.click();
assert.equal(await typing(), false, '✓ видна всегда, в неактивном поле ничего не делает');
await page.focus('input[data-k="amount"]');
assert.equal(await page.locator('nav').isVisible(), false, 'пока печатаешь, нижнего меню нет');
await amountDone.click();
assert.equal(await typing(), false, '✓ прячет клавиатуру');
await page.locator('nav').waitFor(); // меню возвращается с задержкой
await page.focus('input[data-k="amount"]');
await page.locator('label', { hasText: 'Сумма' }).click();
assert.equal(await typing(), false, 'нажатие мимо полей прячет клавиатуру');
await page.focus('input[data-k="comment"]');
await page.keyboard.press('Enter');
assert.equal(await typing(), false, 'клавиша ввода прячет клавиатуру');

// расход наличными
await fill('amount', '350');
await btn('Наличные').click();
await btn('Рестораны').click();
await fill('comment', 'тест');
assert.equal(await page.locator('#save').isDisabled(), false);
await page.click('#save');
await toast(/Записано #11/);
assert.equal(await page.locator('input[data-k="amount"]').inputValue(), '', 'после записи форма чистая');

// в сумму буквы не попадают
await fill('amount', '2a6,6б');
assert.equal(await page.locator('input[data-k="amount"]').inputValue(), '26,6');
assert.match(await btn('THB').innerText(), /🇹🇭 THB/, 'эмодзи валюты — из таблицы');
// картой в другой валюте: поле «Списано» без подсказки внутри и курс
await fill('amount', '266');
await btn('Карта USD').click();
assert.equal(await page.getAttribute('input[data-k="charged"]', 'placeholder'), '', 'Списано с карты появилось, без подсказки');
await fill('charged', '7,99');
assert.match(await calc(), /Курс 33,29 THB\/USD/);
await btn('USD').click();
assert.equal(await page.locator('input[data-k="charged"]').count(), 0, 'та же валюта — поля нет');
await btn('THB').click();
assert.equal(await page.locator('input[data-k="charged"]').inputValue(), '', 'смена валюты стёрла списание');

// новая категория: эмодзи и название
await page.click('[data-act=add][data-v=cats]');
await page.fill('input.emoji', '☕');
await page.fill('#ed-name', 'кофе');
await page.click('[data-act=saveItem]');
await toast(/Категория «Кофе» добавлена/);
assert.equal(await page.locator('.chip.on', { hasText: '☕ Кофе' }).count(), 1, 'новая категория выбрана');
if (OUT) await shot('2-expense');
// «Изменить»: переименовать; выбранная остаётся выбранной
await page.click('[data-act=fix][data-v=cats]');
assert.equal(await page.locator('[data-act=add][data-v=cats]').count(), 1, '＋ виден и в режиме «Изменить»');
await page.locator('.chip[data-act=item]', { hasText: 'Кофе' }).click();
assert.equal(await page.inputValue('#ed-name'), 'Кофе');
await page.fill('#ed-name', 'кафе');
await page.click('[data-act=saveItem]');
await toast(/Категория «Кафе» сохранена/);
if (OUT) await shot('2a-fix');
assert.equal(await page.locator('.fixing').count(), 0, 'после «Сохранить» режим «Изменить» выключен');
assert.equal(await page.locator('.chip.on', { hasText: '☕ Кафе' }).count(), 1);
// новая валюта и удаление; THB, USD, RUB не удаляются
await page.click('[data-act=add][data-v=curs]');
await page.fill('input.emoji', '🇪🇺');
await page.fill('#ed-name', 'eur');
await page.click('[data-act=saveItem]');
await toast(/Валюта «EUR» добавлена/);
assert.equal(await page.locator('.chip.on', { hasText: '🇪🇺 EUR' }).count(), 1);
await page.click('[data-act=fix][data-v=curs]');
await page.locator('.chip[data-act=item]', { hasText: 'EUR' }).click();
await page.click('[data-act=delItem]');
await toast(/Валюта «EUR» удалена/);
assert.equal(await page.locator('.chip', { hasText: 'EUR' }).count(), 0);
assert.equal(await page.locator('.fixing').count(), 0, 'после «Удалить» — тоже');
await page.click('[data-act=fix][data-v=curs]');
await page.locator('.chip[data-act=item]', { hasText: 'USD' }).click();
await page.click('[data-act=delItem]');
await toast(/только поменять эмодзи/);
assert.equal(await page.locator('.fixing').count(), 1, 'ошибка — режим остаётся');
await page.click('[data-act=fix][data-v=curs]');
assert.equal(await page.locator('.fixing').count(), 0, 'повторное нажатие на ✎ выключает режим');

// пополнение
await go('Пополнение');
await fill('rub', '50 000');
await fill('usd', '580');
await fill('fee', '300');
assert.match(await calc(), /Курс 86,21 RUB\/USD/);
assert.match(await calc(), /уже переведено 50 000 RUB/);
await page.click('#save');
await toast(/Записано #12/);

// снятие
await go('Снятие');
await fill('thb', '30000'); await fill('atm', '250'); await fill('markup', '5,5'); await fill('op', '956.81'); await fill('usd', '966.38');
const c = await calc();
assert.match(c, /Эффективный курс 31,04/);
assert.match(c, /access fee 250 THB · наценка курса 49,88 USD · банк 9,57 USD/);
assert.match(c, /потери/);
if (OUT) await shot('3-withdraw');
await page.click('#save');
await toast(/Записано #14/);

// залог: вернуть и записать новый
await go('Залог');
await btn('Вернули').click();
await toast(/Залог «Аренда квартиры» возвращён/);
assert.equal(await page.locator('button', { hasText: 'Вернули' }).count(), 0);
await page.fill('input[data-k="name"]', 'байк');
await fill('amount', '3000');
await page.click('#save');
await toast(/Залог «байк» записан/);
assert.equal(await page.locator('.item', { hasText: 'Байк' }).count(), 1);

// регулярный платёж — заготовка: форма видна сразу, платёж подставляет категорию, валюту, сумму и комментарий
await go('Расход');
await btn('Регулярный').click();
assert.equal(await page.locator('#save').count(), 1, 'форма — и до выбора платежа');
// цвет и знак четырёх обычных способов; кружок — только у купюры
assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[data-k=source]')].map(b => [b.textContent, b.querySelector('rect').getAttribute('fill'), b.querySelectorAll('circle').length])),
  [['$Карта USD', '#2f9e6e', 0], ['₽Карта RUB', '#3b7dd8', 0], ['฿Карта THB', '#ef8f1f', 0], ['Наличные', '#7a8594', 1]]);
assert.equal(await page.locator('.top .chip', { hasText: 'Вывоз мусора' }).count(), 1, 'список платежей — под переключателем');
assert.equal(await page.locator('text=Регулярные платежи').count(), 0);
await page.locator('.chip', { hasText: 'Вывоз мусора' }).click();
assert.equal(await page.locator('.chip.on', { hasText: 'RUB' }).count(), 1);
assert.equal(await page.locator('.chip.on', { hasText: 'ЖКХ' }).count(), 1);
assert.equal(await page.inputValue('input[data-k="comment"]'), 'Вывоз мусора', 'комментарий — название, его можно поменять');
await fill('comment', 'вывоз мусора за ноябрь');
await fill('amount', '3900');
await btn('Наличные').click();
// от списка осталась одна плитка; нажал на неё — снова весь, введённое на месте, и тот же платёж его не стирает
const tiles = page.locator('.top [data-act=reg]:not([data-v=new])'), chosen = page.locator('.top [data-act=pays]');
assert.deepEqual([await tiles.count(), await chosen.innerText()], [0, '💡 Вывоз мусора']);
if (OUT) await shot('2a-regular-picked');
await page.click('[data-act=fix][data-v=cats]');
assert.equal(await chosen.count(), 1, 'карандаш у категорий список платежей не раскрывает');
await chosen.click();
await page.locator('.pays .on').click();
assert.equal(await page.inputValue('input[data-k="amount"]'), '3900', 'и ввод при нём не теряется');
await page.click('[data-act=fix][data-v=cats]');
await chosen.click();
assert.ok(await tiles.count() > 5);
assert.match(await page.locator('.pays .on').innerText(), /Вывоз мусора/);
await page.locator('.pays .on').click();
assert.equal(await tiles.count(), 0);
assert.deepEqual([await page.inputValue('input[data-k="amount"]'), await page.inputValue('input[data-k="comment"]')], ['3900', 'вывоз мусора за ноябрь']);
await chosen.click();
await tiles.filter({ hasText: 'Газ' }).click();
assert.deepEqual([await chosen.innerText(), await page.inputValue('input[data-k="comment"]')], ['💡 Газ', 'Газ'], 'другой платёж — другая заготовка');
await chosen.click();
await tiles.filter({ hasText: 'Вывоз мусора' }).click();
await fill('comment', 'вывоз мусора за ноябрь');
await fill('amount', '3900');
await page.click('#save');
await toast(/Записано #\d+/);
assert.doesNotMatch(await page.locator('.chip', { hasText: 'Вывоз мусора' }).innerText(), /✓/, 'без отметок «оплачен»');
// нужного нет — заводится вместе с расходом
await page.click('[data-act=reg][data-v=new]');
await fill('name', 'интернет');
await fill('amount', '700');
await btn('Наличные').click();
await btn('Связь').click();
await page.click('#save');
await toast(/«Интернет» в регулярных/);
assert.match(await page.locator('.chip', { hasText: 'Интернет' }).innerText(), /700 THB/);
if (OUT) await shot('2b-regular');
// «Изменить»: поля самого платежа, «Сохранить» и «Удалить»
await page.click('[data-act=fix][data-v=regular]');
await page.locator('.top + .hint', { hasText: 'Нажми на платёж' }).waitFor();
if (OUT) await shot('2d-regular-hint');
await page.locator('.chip', { hasText: 'Интернет' }).click();
assert.equal(await page.inputValue('input[data-k="name"]'), 'Интернет');
await fill('amount', '750');
if (OUT) await shot('2c-regular-fix');
await page.click('#save');
await toast(/Платёж «Интернет» сохранён/);
assert.match(await page.locator('.chip', { hasText: 'Интернет' }).innerText(), /750 THB/);
assert.equal(await page.locator('[data-k="comment"]').count(), 1, 'после «Сохранить» — снова форма расхода');
await page.click('[data-act=fix][data-v=regular]');
await page.locator('.chip', { hasText: 'Интернет' }).click();
await page.click('[data-act=unreg]');
await toast(/«Интернет» удалён из регулярных/);
assert.equal(await page.locator('.chip', { hasText: 'Интернет' }).count(), 0);
assert.equal(await page.locator('.fixing').count(), 0);
// ＋ из режима «Изменить» — выход из него к новому платежу
await page.click('[data-act=fix][data-v=regular]');
await page.click('[data-act=reg][data-v=new]');
assert.equal(await page.locator('.fixing').count(), 0);
assert.equal(await page.locator('input[data-k="name"]').count(), 1, 'поле «Название платежа»');
await btn('Разовый').click();

// история раздела свёрнута, в ней только его записи: исправить, отменить, удалить
assert.equal(await page.locator('.day').count(), 0, 'свёрнута');
await more.click();
assert.equal(await more.innerText(), 'Скрыть историю');
assert.match(await page.locator('.day').first().innerText(), /^Сегодня, \d\d\.\d\d\.\d{4}$/);
assert.equal(await page.locator('.item', { hasText: '→' }).count(), 0, 'в расходах нет пополнений и снятий');
if (OUT) await shot('4-history');
// строка: эмодзи, комментарий, под ним «категория · чем платил»; без комментария — категория. Номера и кнопок нет
const line = async id => (await item(id).innerText()).split(/\s*\n\s*/);
assert.deepEqual(await line(11), ['🍽️', 'Тест', 'Рестораны · Наличные', '350 THB']);
assert.deepEqual(await line(8), ['🛒', 'Продукты', 'Карта USD', '266 THB', '7,99 USD']);
assert.deepEqual(await line(10), ['📺', 'Ошибся суммой', 'Подписки · Карта USD · отменён', '12 USD']);
assert.match(await item(10).locator('.t').evaluate(e => getComputedStyle(e).textDecorationLine), /line-through/);
assert.equal(await page.locator('.item button').count(), 0);
assert.doesNotMatch((await page.locator('.item').allInnerTexts()).join(), /#\d/);
// карточка: без пустых строк; начатая новая запись её переживает
await fill('amount', '77');
await page.keyboard.press('Enter');
let y = await openItem(8);
assert.match(await title(), /^🛒 Продукты$/);
assert.equal(await page.locator('.stamp').innerText(), 'Расход #8');
assert.deepEqual((await page.locator('.two').innerText()).split(/\s*\n\s*/), ['Дата', 'Сегодня, ' + short(today), 'Сумма', '266 THB', 'Чем платил', 'Карта USD', 'Списано с карты', '7,99 USD', 'курс 33,29 THB/USD']);
assert.deepEqual(await page.locator('.tool').evaluateAll(a => a.map(b => b.getAttribute('aria-label'))), ['Изменить', 'Отменить запись']);
assert.equal(await more.count(), 0, 'в карточке истории нет');
if (OUT) await shot('4b-card');
await go('Статистика');
assert.equal(await page.locator('.head').count(), 0);
await go('Расход');
assert.match(await title(), /Продукты/, 'из статистики — обратно в карточку');
await page.click('[aria-label="Назад"]');
await samePlace(y, '«Назад» из карточки');
assert.equal(await page.inputValue('input[data-k="amount"]'), '77', 'начатая запись на месте');
y = await openItem(8);
await go('Расход');
assert.equal(await page.locator('.head').count(), 0, 'повторное нажатие на раздел закрывает карточку');
await samePlace(y, 'повторное нажатие');
await openItem(8);
await go('Пополнение');
assert.equal(await page.locator('.head').count(), 0);
await go('Расход');
assert.equal(await page.locator('.head').count(), 0, 'другой раздел закрывает карточку');
// карандаш — форма; «Отмена» и «Назад» — в карточку
await more.click();
y = await openItem(11);
await page.click('[data-act=edit]');
assert.equal(await title(), 'Изменить #11');
assert.equal(await page.locator('.seg').count(), 0);
assert.equal(await more.count(), 0, 'у исправляемой записи истории нет');
assert.equal(await page.locator('input[data-k="amount"]').inputValue(), '350');
if (OUT) await shot('4c-edit');
await fill('amount', '1');
await page.keyboard.press('Enter');
await btn('Отмена').click();
assert.match(await title(), /Рестораны/);
assert.match(await page.locator('.two').innerText(), /350 THB[^]*Комментарий\s+Тест/, '«Отмена» ничего не меняет');
await page.click('[data-act=edit]');
await page.click('[aria-label="Назад"]');
assert.equal(await page.locator('.stamp').innerText(), 'Расход #11', '«Назад» из формы — в карточку');
await page.click('[aria-label="Назад"]');
await samePlace(y, 'после правки');
await openItem(11);
await page.click('[data-act=edit]');
await go('Расход');
assert.equal(await page.locator('.head').count(), 0, 'повторное нажатие на раздел закрывает и исправление');
await samePlace(y, 'повторное нажатие из формы');
// корзина: отменяет, карточка остаётся; у отменённого — удаляет из таблицы и возвращает в историю
await fill('amount', '77');
await page.keyboard.press('Enter');
y = await openItem(9);
// корзина сначала спрашивает; «нет» ничего не меняет
const refuse = async (label, text) => {
  yes = false;
  await page.click(`[aria-label="${label}"]`);
  await page.waitForTimeout(500); // дольше ответа сервера
  yes = true;
  assert.match(asked, text);
  assert.equal(await page.locator(`[aria-label="${label}"]:enabled`).count(), 1, label + ': ответили «нет»');
};
await refuse('Отменить запись', /Отменить запись #9\?/);
await page.click('[aria-label="Отменить запись"]');
await toast(/#9 отменена/);
assert.match(await page.locator('h2 s').innerText(), /Рестораны/);
assert.equal(await page.locator('.stamp').innerText(), 'Расход #9, отменён');
assert.equal(await page.locator('[data-act=edit]').count(), 0, 'у отменённого карандаша нет');
if (OUT) await shot('4d-card-off');
await page.click('[aria-label="Назад"]');
await samePlace(y, 'после отмены');
assert.match(await item(9).innerText(), /отменён/);
assert.equal(await page.inputValue('input[data-k="amount"]'), '77', 'отмена не стёрла начатую запись');
await fill('amount', '');
y = await openItem(9);
await refuse('Удалить запись', /Удалить запись #9 из таблицы/);
await page.click('[aria-label="Удалить запись"]');
await toast(/#9 удалена/);
assert.equal(await item(9).count(), 0);
await samePlace(y, 'после удаления');
// удаление закончилось, пока смотрели статистику, — возвращаемся всё равно на место в истории
y = await openItem(10);
await page.click('[aria-label="Удалить запись"]');
await go('Статистика');
await toast(/#10 удалена/);
await go('Расход');
assert.equal(await item(10).count(), 0);
await samePlace(y, 'удалили и ушли в статистику');
// статистика уже посчитана; уходим в неё, пока идёт запись, — цифры обновятся
await go('Статистика');
await page.locator('text=Итого').waitFor();
await go('Расход');
await openItem(11);
await page.click('[data-act=edit]');
await fill('amount', '400');
await page.keyboard.press('Enter');
await page.locator('nav').waitFor(); // меню возвращается с задержкой, а успеть надо до ответа сервера
await page.click('#save');
// пока идёт запись, другие разделы неактивны: форма должна остаться, если сервер откажет
assert.deepEqual(await page.locator('nav button').evaluateAll(a => a.map(b => b.disabled)), [false, true, true, true, false]);
await go('Статистика');
await toast(/Исправлено #11/);
await page.locator('text=Итого').waitFor();
assert.equal(await page.locator('nav button:disabled').count(), 0);
await go('Расход');
assert.match(await page.locator('.two').innerText(), /400 THB/, 'после «Сохранить» — карточка с новыми данными');
await page.click('[aria-label="Назад"]');
y = await openItem(11);
await page.click('[data-act=edit]');
await fill('amount', '410');
await page.keyboard.press('Enter');
await page.click('#save');
await toast(/Исправлено #11/);
assert.match(await page.locator('.two').innerText(), /410 THB/);
await page.click('[aria-label="Назад"]');
assert.match(await item(11).innerText(), /410 THB/);
await samePlace(y, 'после сохранения');
await go('Пополнение');
await more.click();
assert.match(await page.locator('.item', { hasText: '#12' }).innerText(), /50 000 RUB → 580 USD/);
// новые дни сверху; дата исправляемой записи в новую не переходит
const yesterday = before(today, 1), week = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
assert.deepEqual(await page.locator('.day').allInnerTexts(), ['Сегодня, ' + short(today), week[new Date(yesterday).getUTCDay()] + ', ' + short(yesterday)]);
y = await openItem(1);
assert.equal(await title(), 'Исправить #1', 'пополнение открывается сразу в форме');
assert.equal(await page.locator('.back').count(), 0);
await btn('Закрыть').click();
await samePlace(y, '«Закрыть»');
await openItem(1);
await go('Пополнение');
assert.equal(await page.locator('h2', { hasText: 'Исправить' }).count(), 0, 'повторное нажатие на раздел закрывает исправление');
await openItem(1);
assert.equal(await page.locator('.dates .chip.on').getAttribute('data-v'), yesterday);
await go('Расход');
assert.equal(await page.locator('.dates .chip.on').getAttribute('data-v'), today);
await go('Снятие');
assert.equal(await page.locator('.day').count(), 0, 'в новом разделе история свёрнута');
await more.click();
await page.locator('.item.tap', { hasText: '#14' }).click();
assert.equal(await page.locator('input[data-k="markup"]').inputValue(), '5.5', 'наценка восстановлена из суммы');
await btn('Отменить запись').click();
await toast(/#14 отменена/);
const row = page.locator('.item', { hasText: '#14' });
assert.match(await row.innerText(), /отменена/);
await btn('Удалить', row).click();
await toast(/#14 удалена/);
assert.equal(await page.locator('.item', { hasText: '#14 ·' }).count(), 0);
// у залога в истории — возвращённые; внесённые — над формой, с «Вернули»
await go('Залог');
await more.click();
assert.match(await page.locator('.day + .card').innerText(), /Аренда квартиры\s+внесён \d\d\.\d\d\s+10 000 THB/);
assert.doesNotMatch(await page.locator('.day + .card').innerText(), /Байк/);
if (OUT) await shot('4a-deposit-history');

// статистика
await go('Статистика');
await page.locator('text=Итого').waitFor();
const st = await page.locator('main').innerText();
assert.match(st, /Рестораны\s+410 THB/);
assert.match(st, /Пополнения \(2\)/);
assert.match(st, /Снятия \(1\)/, 'отменённое снятие не считается');
assert.match(st, /Вернулись залоги/);
if (OUT) await shot('5-stats');
await page.click('[aria-label="Предыдущий месяц"]');
await page.locator('text=Расходов нет').waitFor();
assert.equal(await page.locator('[aria-label="Следующий месяц"]').isDisabled(), false);
await page.click('[aria-label="Следующий месяц"]');
await page.locator('text=Итого').waitFor();
assert.equal(await page.locator('[aria-label="Следующий месяц"]').isDisabled(), true, 'вперёд текущего месяца нельзя');

// тёмная тема
await page.emulateMedia({ colorScheme: 'dark' });
await go('Расход');
if (!(await page.locator('.day').count())) await more.click();
if (OUT) {
  await shot('6-dark');
  await openItem(8);
  await shot('6a-dark-card');
  await page.setViewportSize({ width: 320, height: 760 });
  await shot('6b-dark-card-narrow');
}

// настоящая ветка fetch: без предварительного запроса, через 302, ошибка сервера показана
const p2 = await ctx.newPage();
p2.on('pageerror', e => errors.push('p2 pageerror: ' + e.message));
await p2.goto(SITE + '/app/?api=' + encodeURIComponent(STUB + '/exec'));
await p2.locator('text=Не загрузилось: Открой приложение кнопкой в боте').waitFor({ timeout: 8000 });
assert.ok(!seen.some(s => s.startsWith('OPTIONS')), 'браузер не слал предварительный запрос');
assert.ok(seen.some(s => /^POST \/exec text\/plain/.test(s)), 'тело ушло как text/plain');
assert.match(seen.find(s => s.startsWith('body ')), /"action":"load","v":3,"initData":""/);

// данные прошлого запуска: форма сразу, дата и «Сохранить» неактивны, пока сервер не ответил; печатать можно, ввод не сбивается
const LOAD = await page.evaluate(() => MockApi({ action: 'load', v: 3 }));
LOAD.recent.push(Object.assign({}, LOAD.recent.find(o => o.type === 'Расход' && o.data), { id: 899, data: null })); // отменённый расход
const stale = () => p2.locator('body.stale').count();
reply = { ok: true, result: LOAD };
await p2.reload();
await p2.locator('#save').waitFor();
assert.equal(await stale(), 0, 'первый запуск — без кэша, сразу с сервера');
wait = 2500;
await p2.reload();
await p2.locator('#save').waitFor();
assert.equal(await stale(), 1, 'форма из кэша, сервер ещё не ответил');
assert.ok(await p2.locator('.dates button').first().isDisabled() && await p2.locator('.datepick input').isDisabled(), 'дата неактивна');
await btn('Наличные', p2).click();
await p2.locator('button[data-k="cat"]').first().click();
await p2.click('input[data-k="amount"]');
await p2.keyboard.type('150');
assert.equal(await p2.locator('#save').isDisabled(), true, 'форма заполнена, но «Сохранить» ждёт сервер');
if (OUT) await p2.screenshot({ path: path.join(OUT, 'finance-7-stale.png') });
await p2.locator('body:not(.stale)').waitFor();
assert.equal(await p2.evaluate(() => document.activeElement.dataset.k), 'amount', 'ответ сервера не закрыл ввод');
assert.equal(await p2.locator('#save').isDisabled(), false, '«Сохранить» ожила');
assert.equal(await p2.locator('.dates button').first().isDisabled(), false, 'дата ожила');
// с прошлого запуска наступил новый день — «Сегодня» сдвигается на него
const next = new Date(Date.parse(LOAD.today + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
reply = { ok: true, result: Object.assign({}, LOAD, { today: next }) };
await p2.reload();
await p2.locator('body.stale').waitFor();
await p2.click('[data-act=hist]');
await openItem(LOAD.recent.find(o => o.type === 'Расход' && !o.data).id, p2);
assert.equal(await p2.locator('[data-act=del]').isDisabled(), true, 'удалить по данным прошлого запуска нельзя');
await p2.click('[aria-label="Назад"]');
await openItem(LOAD.recent.find(o => o.type === 'Расход' && o.data).id, p2);
assert.deepEqual(await p2.locator('.tool').evaluateAll(a => a.map(b => b.disabled)), [false, true], 'отменить по данным прошлого запуска нельзя');
await p2.click('[data-act=edit]');
assert.equal(await p2.locator('#save').isDisabled(), true, 'и сохранить правку');
await btn('Отмена', p2).click();
await p2.locator('body:not(.stale)').waitFor();
assert.deepEqual(await p2.locator('.tool').evaluateAll(a => a.map(b => b.disabled)), [false, false], 'корзина ожила, карточка открыта');
await p2.click('[aria-label="Назад"]');
assert.equal(await p2.locator('.dates .chip.on').getAttribute('data-v'), next);
// таблицу правят руками: HTML и длинная ссылка, несуществующая дата, опечатка в типе, залог без статуса
const odd = structuredClone(LOAD), one = odd.recent.find(o => o.type === 'Расход' && o.data);
Object.assign(one, { date: '2026-13-45', comment: '<img src=x>https://example.test/' + 'a'.repeat(80) });
odd.recent.push(Object.assign({}, one, { id: 900, type: 'Росход', date: '', comment: '' }), Object.assign({}, one, { id: 901, type: 'Росход', data: null }));
// много платежей, длинное название с суммой; способы оплаты: другая валюта, свой эмодзи
odd.regular = Array.from({ length: 14 }, (_, i) => ({ id: 50 + i, name: 'Платёж ' + i, cat: 'ЖКХ', cur: 'THB', plan: 0 }));
odd.regular[0] = { id: 50, name: 'Абонемент в бассейн и тренажёрный зал у дома', cat: 'ЖКХ', cur: 'THB', plan: 12500 };
odd.sources = [['Карта USD', '💳'], ['Карта EUR', '💳'], ['Карта THB', '🏦'], ['Наличные', '💵']].map(([name, emoji]) => ({ name, emoji }));
odd.deposits.push({ id: 90, name: 'Шлем', amount: 500, cur: 'THB', status: '', date: '', returnedAt: '' });
reply = { ok: true, result: odd }; wait = 0;
await p2.reload();
await p2.locator('body:not(.stale) #save').waitFor();
await p2.click('[data-act=hist]');
assert.equal(await p2.locator('main img').count(), 0, 'HTML из таблицы — просто текст');
assert.equal(await p2.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'длинная ссылка не раздвигает страницу');
const days = await p2.locator('.day').allInnerTexts();
assert.ok(days.includes('2026-13-45') && days.includes('Без даты') && !/undefined/.test(days), days.join());
assert.match(await p2.locator('.item:not(.tap)', { hasText: '#900' }).innerText(), /Росход/, 'запись с опечаткой в типе видна, но не открывается');
assert.equal(await item(one.id, p2).locator('.t').evaluate(e => e.clientHeight), 40, 'длинный комментарий — две строки');
await openItem(one.id, p2);
assert.equal(await p2.locator('main img').count(), 0, 'в карточке HTML из таблицы — тоже текст');
assert.match(await p2.locator('.wide').innerText(), /<img src=x>https:\/\/example\.test\/a{80}$/, 'в карточке комментарий целиком');
await p2.setViewportSize({ width: 320, height: 760 });
assert.equal(await p2.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'и карточку ссылка не раздвигает');
if (OUT) await p2.screenshot({ path: path.join(OUT, 'finance-8-long.png') });
await p2.setViewportSize({ width: 375, height: 760 });
await p2.click('[aria-label="Назад"]');
// отменённую с опечаткой можно удалить; сервер отказал — карточка на месте
await openItem(901, p2);
assert.equal(await p2.locator('.stamp').innerText(), 'Росход #901, отменён');
assert.equal(await p2.locator('.tool').count(), 1);
p2.on('dialog', d => d.accept());
reply = { ok: false, error: 'Таблица занята' };
await p2.click('[aria-label="Удалить запись"]');
await p2.locator('#toast', { hasText: 'Таблица занята' }).waitFor();
assert.equal(await p2.locator('.stamp').innerText(), 'Росход #901, отменён');
reply = { ok: true, result: Object.assign({}, odd, { recent: odd.recent.filter(o => o.id !== 901) }) };
await p2.click('[aria-label="Удалить запись"]');
await p2.locator('#toast', { hasText: '#901 удалена' }).waitFor();
assert.ok(seen.some(s => /^body .*"action":"deleteOp".*"id":901/.test(s)));
assert.equal(await item(901, p2).count(), 0);
await go('Залог', p2);
assert.equal(await p2.locator('.item', { hasText: 'Шлем' }).locator('button', { hasText: 'Вернули' }).count(), 1, 'залог без статуса — не возвращённый');
await p2.click('[data-act=hist]');
assert.equal(await p2.locator('.day + .card', { hasText: 'Шлем' }).count(), 0);
await go('Расход', p2);
// карты и купюра нарисованы, знак — из названия, незнакомая валюта без знака, свой эмодзи как есть
assert.deepEqual(await p2.locator('[data-k=source]').evaluateAll(a => a.map(b => [b.querySelectorAll('.bank').length, b.textContent])),
  [[1, '$Карта USD'], [1, 'Карта EUR'], [0, '🏦 Карта THB'], [1, 'Наличные']]);
await btn('Регулярный', p2).click();
const box = await p2.locator('.pays').evaluate(e => [e.clientHeight, e.scrollHeight > e.clientHeight, e.className]);
assert.deepEqual(box, [158, true, 'chips pays down'], 'лишние платежи — прокруткой');
const sizes = await p2.locator('.pays [data-act=reg]:not([data-v=new])').evaluateAll(a => a.map(b => [b.offsetHeight, b.offsetWidth]));
assert.deepEqual([...new Set(sizes.map(s => s[0]))], [40], 'высота одна');
assert.ok(sizes[0][1] === 210 && sizes[1][1] < 150, 'длина по тексту, но не шире 210');
assert.ok(await p2.locator('.pays b').evaluate(e => e.getBoundingClientRect().right < e.parentNode.getBoundingClientRect().right), 'сумма у длинного названия видна');
// выбрал из конца списка, открыл снова — выбранный на виду; в режиме «Изменить» список не прыгает в начало
await p2.locator('.pays .chip', { hasText: 'Платёж 9' }).click();
await p2.locator('.top [data-act=pays]').click();
await p2.locator('.pays.up.down').waitFor({ timeout: 2000 });
const [over, under] = await p2.locator('.pays .on').evaluate(e => { const a = e.getBoundingClientRect(), b = e.parentNode.getBoundingClientRect(); return [a.top - b.top, b.bottom - a.bottom]; });
assert.ok(over >= 22 && under >= 22, 'выбранный не тает у края: ' + [over, under]);
await p2.locator('.pays .chip', { hasText: 'Платёж 13' }).click();
await p2.locator('.top [data-act=pays]').click();
await p2.locator('.pays.up').waitFor({ timeout: 2000 });
const top = () => p2.locator('.pays').evaluate(e => e.scrollTop);
await p2.click('[data-act=fix][data-v=regular]');
const was = await top();
await p2.locator('.pays .chip', { hasText: 'Платёж 13' }).click();
assert.ok(was > 50 && await top() === was, 'место в списке сохранилось');
assert.equal(await p2.locator('.pays [data-act=reg]:not([data-v=new])').count(), 14, 'в «Изменить» виден весь список');
await btn('Разовый', p2).click();
// сервер отказал в записи — ввод остаётся, и после похода в статистику тоже
await go('Расход', p2);
await p2.click('[data-act=hist]');
await openItem(one.id, p2);
await p2.click('[data-act=edit]');
await p2.fill('input[data-k="amount"]', '777');
reply = { ok: false, error: 'Таблица занята' };
await p2.click('#save');
await p2.locator('#toast', { hasText: 'Таблица занята' }).waitFor();
await go('Статистика', p2);
await go('Расход', p2);
assert.equal(await title(p2), 'Изменить #' + one.id);
assert.equal(await p2.inputValue('input[data-k="amount"]'), '777');
// запись отменили или удалили в другом месте, а на экране ещё старая строка: нажатие показывает, что с ней теперь
const other = odd.recent.find(o => o.type === 'Расход' && o.data && o !== one);
reply = { ok: true, result: Object.assign({}, odd, { recent: odd.recent.filter(o => o !== other).map(o => (o.id === one.id ? Object.assign({}, o, { data: null }) : o)) }) }; wait = 1500;
await p2.reload();
await p2.locator('body.stale').waitFor();
await p2.click('[data-act=hist]');
await p2.focus('input[data-k="comment"]');
await p2.locator('body:not(.stale)').waitFor();
assert.equal(await item(other.id, p2).count(), 1);
await item(other.id, p2).click();
assert.equal(await item(other.id, p2).count(), 0);
await item(one.id, p2).click();
assert.match(await p2.locator('.stamp').innerText(), /, отменён$/);
// открытую карточку удалили в таблице: пришли свежие данные — снова история
reply = { ok: true, result: Object.assign({}, odd, { recent: odd.recent.filter(o => o !== one) }) };
await p2.reload();
await p2.locator('body.stale').waitFor();
await p2.click('[data-act=hist]');
await openItem(one.id, p2);
assert.equal(await p2.locator('.head').count(), 1);
await p2.locator('body:not(.stale)').waitFor();
assert.equal(await p2.locator('.head').count(), 0);
assert.ok(await p2.locator('.day').count(), 'история раскрыта, как была');
wait = 0;
// записей нет — нет и кнопки «История»
await p2.goto(SITE + '/app/?empty');
await p2.locator('#save').waitFor();
assert.equal(await p2.locator('[data-act=hist]').count(), 0);
await p2.goto(SITE + '/app/?api=' + encodeURIComponent(STUB + '/exec'));
await p2.locator('#save').waitFor();
// сервер отказал — прошлые данные не показываем и забываем
reply = { ok: false, error: 'Нет доступа' };
await p2.reload();
await p2.locator('text=Не загрузилось: Нет доступа').waitFor();
assert.equal(await p2.locator('nav').isHidden(), true);
assert.equal(await p2.evaluate(() => localStorage.length), 0, 'кэш стёрт');

// в Telegram «Назад» — его кнопка вверху, «‹» в шапке нет; тема Telegram тёмная, а телефона — светлая
const p3 = await (await browser.newContext({ viewport: { width: 375, height: 760 }, colorScheme: 'light' })).newPage();
p3.on('pageerror', e => errors.push('p3 pageerror: ' + e.message));
await p3.route('https://telegram.org/**', r => r.fulfill({ contentType: 'text/javascript', body: `
  const nope = () => {};
  window.Telegram = { WebApp: { initData: 'x', colorScheme: 'dark', isVersionAtLeast: () => true, ready: nope, expand: nope, setHeaderColor: nope, setBackgroundColor: nope, onEvent: nope, showConfirm: (t, ok) => ok(true),
    BackButton: { on: false, show() { this.on = true; }, hide() { this.on = false; }, onClick(f) { this.press = f; } } } };` }));
const tgBack = () => p3.evaluate(() => Telegram.WebApp.BackButton.on), press = () => p3.evaluate(() => Telegram.WebApp.BackButton.press());
await p3.goto(SITE + '/app/');
await p3.locator('#save').waitFor();
assert.equal(await p3.locator('.seg .on').evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(99, 99, 102)', 'переключатель — в теме Telegram');
assert.equal(await tgBack(), false);
await p3.click('[data-act=hist]');
await openItem(8, p3);
assert.equal(await tgBack(), true);
assert.equal(await p3.locator('.back').count(), 0);
await p3.click('[data-act=edit]');
await p3.fill('input[data-k="amount"]', '300');
await p3.keyboard.press('Enter');
await p3.click('#save');
await press();
assert.equal(await title(p3), 'Изменить #8', 'пока идёт запись, «Назад» не закрывает форму');
await p3.locator('.stamp').waitFor();
await p3.click('[data-act=edit]');
await press();
assert.equal(await p3.locator('.stamp').innerText(), 'Расход #8');
await go('Статистика', p3);
assert.equal(await tgBack(), false, 'в статистике кнопки нет');
await go('Расход', p3);
assert.equal(await tgBack(), true);
await press();
assert.equal(await tgBack(), false);
assert.match(await item(8, p3).innerText(), /300 THB/);

await browser.close();
site.close(); stub.close();
assert.deepEqual(errors, [], 'ошибки на странице');
console.log('page: all tests passed');
