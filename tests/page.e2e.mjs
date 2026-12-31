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
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()); });
page.on('dialog', d => d.accept());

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

await page.goto(SITE + '/app/');
await page.locator('nav').waitFor();
// пять кнопок внизу, приложение открыто на «Расходе»; подписи помещаются и на узком экране
assert.deepEqual(await page.locator('nav button').allInnerTexts(), ['Расход', 'Пополнение', 'Снятие', 'Залог', 'Статистика']);
assert.equal(await page.locator('nav button.on').innerText(), 'Расход');
assert.equal(await page.locator('nav svg').count(), 5);
assert.match(await page.locator('h2').innerText(), /Расход/);
const h2 = await page.locator('h2').boundingBox();
assert.ok(Math.abs(h2.x + h2.width / 2 - 375 / 2) < 1, 'название раздела — по центру экрана');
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
await page.locator('.chip', { hasText: 'Вывоз мусора' }).click();
assert.equal(await page.locator('.chip.on', { hasText: 'RUB' }).count(), 1);
assert.equal(await page.locator('.chip.on', { hasText: 'ЖКХ' }).count(), 1);
assert.equal(await page.inputValue('input[data-k="comment"]'), 'Вывоз мусора', 'комментарий — название, его можно поменять');
await fill('comment', 'вывоз мусора за ноябрь');
await fill('amount', '3900');
await btn('Наличные').click();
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
await page.locator('text=Нажми на платёж').waitFor();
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
await page.locator('.item.tap', { hasText: '#11' }).click();
assert.match(await page.locator('h2').innerText(), /Исправить #11/);
assert.equal(await more.count(), 0, 'у исправляемой записи истории нет');
assert.equal(await page.locator('input[data-k="amount"]').inputValue(), '350');
// закрыл — на том же месте в истории
await btn('Закрыть').click();
assert.ok(await page.locator('.item.tap', { hasText: '#11' }).evaluate(e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), 'история там же');
await page.locator('.item.tap', { hasText: '#11' }).click();
await go('Расход');
assert.equal(await page.locator('h2', { hasText: 'Исправить' }).count(), 0, 'повторное нажатие на раздел закрывает исправление');
// статистика уже посчитана; уходим в неё, пока идёт запись, — цифры обновятся
await go('Статистика');
await page.locator('text=Итого').waitFor();
await go('Расход');
await page.locator('.item.tap', { hasText: '#11' }).click();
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
await page.locator('.item.tap', { hasText: '#11' }).click();
await page.click('#save');
await toast(/Исправлено #11/);
assert.match(await page.locator('.item', { hasText: '#11' }).innerText(), /400 THB/);
assert.ok(await page.evaluate(() => scrollY) > 300, 'после сохранения — на том же месте в истории');
await go('Пополнение');
await more.click();
assert.match(await page.locator('.item', { hasText: '#12' }).innerText(), /50 000 RUB → 580 USD/);
// новые дни сверху; дата исправляемой записи в новую не переходит
const yesterday = before(today, 1), week = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
assert.deepEqual(await page.locator('.day').allInnerTexts(), ['Сегодня, ' + short(today), week[new Date(yesterday).getUTCDay()] + ', ' + short(yesterday)]);
await page.locator('.item.tap[data-v="1"]').click();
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
assert.match(st, /Рестораны\s+750 THB/);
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
if (OUT) await shot('6-dark');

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
assert.equal(await p2.locator('[data-act=del]').first().isDisabled(), true, 'удалить по данным прошлого запуска нельзя');
await p2.locator('body:not(.stale)').waitFor();
assert.equal(await p2.locator('.dates .chip.on').getAttribute('data-v'), next);
// таблицу правят руками: HTML и длинная ссылка, несуществующая дата, опечатка в типе, залог без статуса
const odd = structuredClone(LOAD), one = odd.recent.find(o => o.type === 'Расход' && o.data);
Object.assign(one, { date: '2026-13-45', comment: '<img src=x>https://example.test/' + 'a'.repeat(80) });
odd.recent.push(Object.assign({}, one, { id: 900, type: 'Росход', date: '', comment: '' }));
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
await go('Залог', p2);
assert.equal(await p2.locator('.item', { hasText: 'Шлем' }).locator('button', { hasText: 'Вернули' }).count(), 1, 'залог без статуса — не возвращённый');
await p2.click('[data-act=hist]');
assert.equal(await p2.locator('.day + .card', { hasText: 'Шлем' }).count(), 0);
// сервер отказал в записи — ввод остаётся, и после похода в статистику тоже
await go('Расход', p2);
await p2.click('[data-act=hist]');
await p2.locator(`.item.tap[data-v="${one.id}"]`).click();
await p2.fill('input[data-k="amount"]', '777');
reply = { ok: false, error: 'Таблица занята' };
await p2.click('#save');
await p2.locator('#toast', { hasText: 'Таблица занята' }).waitFor();
await go('Статистика', p2);
await go('Расход', p2);
assert.match(await p2.locator('h2').innerText(), new RegExp('Исправить #' + one.id));
assert.equal(await p2.inputValue('input[data-k="amount"]'), '777');
// запись отменили в другом месте, а на экране ещё старая строка: нажатие её обновляет, а не ломает форму
reply = { ok: true, result: Object.assign({}, odd, { recent: odd.recent.map(o => (o.id === one.id ? Object.assign({}, o, { data: null }) : o)) }) }; wait = 1500;
await p2.reload();
await p2.locator('body.stale').waitFor();
await p2.click('[data-act=hist]');
await p2.focus('input[data-k="comment"]');
await p2.locator('body:not(.stale)').waitFor();
await p2.locator(`.item[data-v="${one.id}"]`).click();
assert.match(await p2.locator('.item', { hasText: '#' + one.id + ' ·' }).innerText(), /отменена/);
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

await browser.close();
site.close(); stub.close();
assert.deepEqual(errors, [], 'ошибки на странице');
console.log('page: all tests passed');
