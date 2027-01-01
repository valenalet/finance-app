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
const unfold = (key, p = page) => p.click(`[data-act=unfold][data-v=${key}]`); // стрелка рядом с плиткой, оставшейся от списка
const light = async loc => { if (!(await loc.evaluate(e => e.classList.contains('on')))) await loc.click(); }; // нажать на выбранное — сбросить
const cal = (p = page) => p.locator('.week > button[data-act=cal]'), turn = (n, p = page) => p.click(`[data-act=turn][data-v="${n}"]`);
// Выбрать день в календаре: открыть и долистать до его месяца
const pickDay = async (iso, p = page) => {
  await cal(p).click();
  const no = d => d.slice(0, 4) * 12 + Number(d.slice(5, 7)), far = no(iso) - no(await p.locator('.days [data-v]').first().getAttribute('data-v'));
  for (let i = 0; i < Math.abs(far); i++) await turn(Math.sign(far), p);
  await p.click(`.days [data-v="${iso}"]`);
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
const labels = (p = page) => p.locator('main > .card label').allInnerTexts();
assert.deepEqual(await labels(), ['Вид', 'Сумма', 'Чем платил', 'Категория', 'Комментарий']);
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

// дата: сверху месяц и год выбранного дня и «сегодня» или «вчера», под ними календарь и шесть дней, сегодня справа. Полная дата — в подписи кнопки дня, для экранного диктора
const chosenDate = (p = page) => p.locator('.week .chip.on'), month = (p = page) => p.locator('.card > .lab b').innerText();
const dated = async (p = page) => [await month(p), await p.locator('.lab em').innerText(), await chosenDate(p).getAttribute('aria-label')];
const framed = (p = page) => p.locator('.week > *').evaluateAll(a => a.filter(e => /inset/.test(getComputedStyle(e).boxShadow)).map(e => e.dataset.v)); // дни с рамкой
const strip = (p = page) => p.locator('.week > [data-act=set]').evaluateAll(a => a.map(b => b.innerText.replace(/\s+/, ' ')));
const today = await chosenDate().getAttribute('data-v');
const before = (iso, n) => new Date(Date.parse(iso) - n * 864e5).toISOString().slice(0, 10);
const short = iso => iso.split('-').reverse().join('.');
assert.deepEqual([today, await strip(), await dated()], ['2026-12-15', ['чт 10', 'пт 11', 'сб 12', 'вс 13', 'пн 14', 'вт 15'], ['Декабрь 2026', 'сегодня', 'Сегодня, 15 декабря']]);
assert.deepEqual(await page.locator('.lab b, .lab span').evaluateAll(a => a.map(e => [e.textContent, getComputedStyle(e).fontWeight, getComputedStyle(e).opacity])), [['Декабрь 2026', '600', '1'], ['2026', '400', '0.55']], 'месяц жирный, год бледный');
assert.deepEqual(await framed(), [], 'выбрано «Сегодня» — рамки нет');
const weekAt = await page.locator('.week').boundingBox();
assert.equal(await page.locator('.week > [data-act=cal]:first-child svg').count(), 1, 'слева — кнопка календаря');
await page.locator(`.week [data-v="${before(today, 1)}"]`).click();
assert.deepEqual(await dated(), ['Декабрь 2026', 'вчера', 'Вчера, 14 декабря']);
await page.locator(`.week [data-v="${before(today, 2)}"]`).click();
assert.deepEqual(await dated(), ['Декабрь 2026', '', 'Воскресенье, 13 декабря']);
assert.deepEqual(await framed(), [today], 'выбран другой день — сегодняшний в рамке');
assert.deepEqual(await page.locator('.week').boundingBox(), weekAt, 'дни не сдвигаются, когда «сегодня» пропадает');
// из календаря, раньше шести дней — вместо самого старого
await pickDay(before(today, 40));
assert.deepEqual([await strip(), await dated()], [['чт 5', 'пт 11', 'сб 12', 'вс 13', 'пн 14', 'вт 15'], ['Ноябрь 2026', '', 'Четверг, 5 ноября']]);
assert.deepEqual([await chosenDate().count(), await chosenDate().getAttribute('data-v')], [1, before(today, 40)]);
assert.equal(await page.locator('.week > [data-act=cal]:first-child svg').count(), 1, 'кнопка календаря видна и теперь');
if (OUT) await shot('1a-date');
await pickDay('2025-12-30');
assert.deepEqual(await dated(), ['Декабрь 2025', '', 'Вторник, 30 декабря 2025'], 'другой год');
await page.locator(`.week [data-v="${today}"]`).click();
assert.deepEqual([(await strip())[0], await month(), await framed()], ['чт 10', 'Декабрь 2026', []], 'выбрано «Сегодня» — снова шесть последних дней');

// календарь: окно под кнопкой, шириной с полосу дней; дни и форма стоят на месте
const shownMonth = (p = page) => p.locator('.cal .lab b').innerText();
const box = page.locator('.cal > div'), expanded = () => cal().getAttribute('aria-expanded');
const amountAt = () => page.locator('input[data-k="amount"]').boundingBox();
const amountWas = await amountAt();
assert.deepEqual([await cal().getAttribute('aria-label'), await expanded(), await box.count()], ['Выбрать дату в календаре', 'false', 0]);
await cal().click();
assert.deepEqual([await expanded(), await shownMonth(), await page.locator('.days small').allInnerTexts()], ['true', 'Декабрь 2026', ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс']]);
assert.deepEqual([await page.locator('.week').boundingBox(), await amountAt()], [weekAt, amountWas], 'ничего не сдвинулось');
const boxAt = await box.boundingBox();
assert.deepEqual([boxAt.x, boxAt.width, boxAt.y > weekAt.y + weekAt.height], [weekAt.x, weekAt.width, true]);
// каждый день — под своим днём недели; число, подпись, выбранный и сегодняшний
const grid = () => page.locator('.days').evaluate(e => {
  const left = [...e.querySelectorAll('small')].map(x => Math.round(x.getBoundingClientRect().left));
  return [...e.querySelectorAll('button')].map(b => [b.dataset.v, Number(b.innerText), left.indexOf(Math.round(b.getBoundingClientRect().left))]);
});
const wholeMonth = (ym, n) => Array.from({ length: n }, (_, i) => { const d = ym + '-' + String(i + 1).padStart(2, '0'); return [d, i + 1, (new Date(d).getUTCDay() + 6) % 7]; });
const dayName = iso => page.locator(`.days [data-v="${iso}"]`).getAttribute('aria-label');
const calLooks = () => page.locator('.days button').evaluateAll(a => [a.filter(b => b.classList.contains('on')), a.filter(b => /inset/.test(getComputedStyle(b).boxShadow))].map(x => x.map(b => b.dataset.v).join()));
assert.deepEqual(await grid(), wholeMonth('2026-12', 31));
assert.deepEqual([await calLooks(), await dayName(today), await dayName('2026-12-14'), await dayName('2026-12-20')], [[today, ''], 'Сегодня, 15 декабря', 'Вчера, 14 декабря', 'Воскресенье, 20 декабря']);
assert.deepEqual(await page.locator('[data-act=turn]').evaluateAll(a => a.map(b => b.getAttribute('aria-label'))), ['Предыдущий месяц', 'Следующий месяц']);
// нажали внутри, но не на кнопку — открыт; стрелки листают, год меняется сам, дата прежняя
await page.locator('.days small').first().click();
await turn(1);
assert.deepEqual([await shownMonth(), await grid(), await dayName('2027-01-15'), await calLooks()], ['Январь 2027', wholeMonth('2027-01', 31), 'Пятница, 15 января 2027', ['', '']]);
await turn(1);
assert.deepEqual([await shownMonth(), await grid()], ['Февраль 2027', wholeMonth('2027-02', 28)]);
for (let i = 0; i < 3; i++) await turn(-1);
assert.deepEqual([await shownMonth(), await grid(), await month()], ['Ноябрь 2026', wholeMonth('2026-11', 30), 'Декабрь 2026']);
if (OUT) await shot('1b-calendar');
await page.click('.days [data-v="2026-11-12"]');
assert.deepEqual([await expanded(), await box.count(), await dated()], ['false', 0, ['Ноябрь 2026', '', 'Четверг, 12 ноября']], 'выбрал день — закрылся');
await cal().click();
assert.deepEqual([await shownMonth(), await calLooks()], ['Ноябрь 2026', ['2026-11-12', '']], 'открыт месяц выбранного дня');
await turn(1);
assert.deepEqual(await calLooks(), ['', today], 'сегодняшний — в рамке');
await page.click(`.days [data-v="${today}"]`);
for (const again of [() => chosenDate().click(), () => pickDay(today)]) {
  await again();
  assert.deepEqual([await box.count(), await dated()], [0, ['Декабрь 2026', 'сегодня', 'Сегодня, 15 декабря']], 'дату повторное нажатие не сбрасывает');
}
// закрывается нажатием мимо — и ничего не нажимает, — ещё раз на кнопку, Escape, в меню внизу
const over = async loc => { const a = await loc.boundingBox(); await page.mouse.click(a.x + a.width / 2, a.y + a.height / 2); };
for (const [what, at] of [['день', page.locator('.week > [data-act=set]').first()], ['категория', page.locator('[data-k=cat]', { hasText: 'Связь' })], ['кнопка', cal()]]) {
  await cal().click();
  await over(at);
  assert.deepEqual([await box.count(), await chosenDate().getAttribute('data-v'), await page.locator('[data-k=cat].on').count()], [0, today, 0], 'нажали мимо: ' + what);
}
await page.setViewportSize({ width: 375, height: 1000 });
await cal().click();
await over(page.locator('input[data-k="comment"]'));
assert.deepEqual([await box.count(), await page.evaluate(() => document.activeElement.tagName)], [0, 'BODY'], 'и в поле не встаёт');
await page.setViewportSize({ width: 375, height: 760 });
for (const name of ['Расход', 'Статистика', 'Расход', 'Снятие', 'Расход']) {
  if (await cal().count()) await cal().click();
  await go(name);
  assert.deepEqual([await box.count(), await page.locator('nav .on').innerText()], [0, name], 'меню внизу закрывает календарь и работает сразу');
}
// с клавиатуры: фокус остаётся на стрелке, Escape возвращает его на кнопку календаря; нажали другую кнопку формы — закрылся
const focused = () => page.evaluate(() => document.activeElement.getAttribute('aria-label'));
await cal().focus();
await page.keyboard.press('Enter');
assert.deepEqual([await box.count(), await focused()], [1, 'Выбрать дату в календаре']);
await page.keyboard.press('Tab');
await page.keyboard.press('Enter');
await page.keyboard.press('Enter');
assert.deepEqual([await shownMonth(), await focused()], ['Октябрь 2026', 'Предыдущий месяц']);
await page.keyboard.press('Escape');
assert.deepEqual([await box.count(), await focused(), (await dated())[0]], [0, 'Выбрать дату в календаре', 'Декабрь 2026']);
await page.keyboard.press('Enter');
await page.locator('[data-k=cur][data-v=USD]').focus();
await page.keyboard.press('Enter');
assert.deepEqual([await box.count(), await page.locator('[data-k=cur].on').innerText()], [0, 'USD']);
await btn('THB').click();
// день выбрали с клавиатуры — фокус на нём; выбранное слышно и экранному диктору
const dayOn = page.locator('.week > .on[aria-pressed=true]'), dayIs = await dayOn.getAttribute('aria-label');
await dayOn.focus();
await page.keyboard.press('Enter');
assert.equal(await focused(), dayIs);
// узкий экран: ничего не обрезано, кнопки не ниже 40px
await page.setViewportSize({ width: 320, height: 760 });
await cal().click();
await turn(-1);
assert.deepEqual(await page.locator('.cal button, .cal b, .days small').evaluateAll(a => a.filter(b => b.scrollWidth > b.clientWidth && b.clientWidth || (b.tagName === 'BUTTON' && b.offsetHeight < 40)).map(b => b.textContent)), []);
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
await page.keyboard.press('Escape');
await page.setViewportSize({ width: 375, height: 760 });
// «Залог»: дата внизу — страница подъезжает, окно целиком над меню и при шести неделях. Листаешь — стрелки под пальцем не двигаются
await go('Залог');
for (const height of [600, 760]) {
  await page.setViewportSize({ width: 375, height });
  await page.evaluate(() => scrollTo(0, 0));
  await cal().evaluate(e => e.click());
  const arrowAt = await page.locator('[data-act=turn]').first().boundingBox(), fits = () => page.evaluate(() => {
    const [week, box, nav] = ['.week', '.cal > div', 'nav'].map(x => document.querySelector(x).getBoundingClientRect());
    return week.top >= 0 && box.bottom <= nav.top;
  });
  assert.equal(await fits(), true, height + ': видны и дни, и окно');
  await turn(-1);
  assert.deepEqual([await shownMonth(), await fits(), await page.locator('[data-act=turn]').first().boundingBox()], ['Ноябрь 2026', true, arrowAt], height + ': шесть недель');
  await turn(1);
  assert.deepEqual(await page.locator('[data-act=turn]').first().boundingBox(), arrowAt);
  if (OUT) await page.screenshot({ path: path.join(OUT, `finance-1c-deposit-calendar-${height}.png`) });
  await go('Залог'); // пустое место под окном меню не закрывает
  assert.equal(await box.count(), 0);
}
await go('Расход');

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
// «Вид»: нажали на «Разовый» — не выбрано ничего, расход записывается как обычный; следующий — снова «Разовый»
const lit = () => page.locator('[data-act=mode].on').allInnerTexts();
assert.deepEqual(await lit(), ['Разовый']);
await btn('Разовый').click();
assert.deepEqual([await lit(), await page.locator('.panel').count()], [[], 0]);
assert.equal(await page.locator('#save').isDisabled(), false);
await page.click('#save');
await toast(/Записано #11/);
assert.deepEqual(await lit(), ['Разовый']);
assert.equal(await page.locator('input[data-k="amount"]').inputValue(), '', 'после записи форма чистая');

// в сумму буквы не попадают
await fill('amount', '2a6,6б');
assert.equal(await page.locator('input[data-k="amount"]').inputValue(), '26,6');
// знак валюты на монетах и картах: линии (стоят по центру монеты), буквы или ничего
const drawn = b => {
  const s = b.querySelector('.sign'), r = s && s.getBBox(), off = r && Math.max(Math.abs(r.x + r.width / 2 - 10), Math.abs(r.y + r.height / 2 - 10));
  return [b.querySelector('span').lastChild.textContent, b.querySelector('.coin circle, .bank rect')?.getAttribute('fill'), s ? (off < .5 ? 'линии' + (getComputedStyle(s).stroke === 'rgb(255, 255, 255)' ? '' : ' не белые') : 'не по центру: ' + off) : b.querySelector('text')?.textContent];
};
const signs = async (k, p = page) => Promise.all((await p.locator(`[data-k=${k}]`).all()).map(b => b.evaluate(drawn)));
assert.deepEqual(await signs('cur'), [['THB', '#ef8f1f', 'линии'], ['USD', '#2f9e6e', 'линии'], ['RUB', '#3b7dd8', 'линии']], 'монеты вместо флагов из таблицы');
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
await unfold('cats');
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
assert.deepEqual((await signs('cur'))[3], ['EUR', '#7a8594', '€'], 'знак новой валюты знает браузер');
assert.equal(await page.locator('.chip.on', { hasText: 'EUR' }).count(), 1);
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
await btn('THB').click();
assert.equal(await page.locator('#save').isDisabled(), true, 'валюта сброшена');
await btn('THB').click();
await page.click('#save');
await toast(/Залог «байк» записан/);
assert.equal(await page.locator('.item', { hasText: 'Байк' }).count(), 1);

// регулярный платёж — заготовка: форма видна сразу, платёж подставляет категорию, валюту, сумму и комментарий
await go('Расход');
await btn('Регулярный').click();
assert.equal(await page.locator('#save').count(), 1, 'форма — и до выбора платежа');
// цвет и знак четырёх обычных способов; кружок — только у купюры
assert.deepEqual(await signs('source'), [['Карта USD', '#2f9e6e', 'линии'], ['Карта RUB', '#3b7dd8', 'линии'], ['Карта THB', '#ef8f1f', 'линии'], ['Наличные', '#7a8594', undefined]]);
assert.deepEqual(await page.locator('[data-k=source]').evaluateAll(a => a.map(b => b.querySelectorAll('circle').length)), [0, 0, 0, 1]);
assert.equal(await page.locator('.panel .chip', { hasText: 'Вывоз мусора' }).count(), 1, 'список платежей — в блоке под «Видом»');
assert.equal(await page.locator('text=Регулярные платежи').count(), 0);
await page.locator('.chip', { hasText: 'Вывоз мусора' }).click();
assert.equal(await page.locator('.chip.on', { hasText: 'RUB' }).count(), 1);
assert.equal(await page.locator('.chip.on', { hasText: 'ЖКХ' }).count(), 1);
assert.equal(await page.inputValue('input[data-k="comment"]'), 'Вывоз мусора', 'комментарий — название, его можно поменять');
await fill('comment', 'вывоз мусора за ноябрь');
await fill('amount', '3900');
await btn('Наличные').click();
// от списка осталась одна плитка; стрелка рядом открывает весь, введённое на месте
const tiles = page.locator('.panel [data-act=reg]:not([data-v=new])'), chosen = page.locator('.panel .chips > .on');
assert.deepEqual([await tiles.count(), await chosen.innerText()], [1, '💡 Вывоз мусора']);
if (OUT) await shot('2a-regular-picked');
await unfold('cats');
await page.click('[data-act=fix][data-v=cats]');
assert.equal(await tiles.count(), 1, 'карандаш у категорий список платежей не раскрывает');
await page.click('[data-act=fix][data-v=cats]');
await unfold('regular');
assert.ok(await tiles.count() > 5);
assert.match(await chosen.innerText(), /Вывоз мусора/);
assert.deepEqual([await page.inputValue('input[data-k="amount"]'), await page.inputValue('input[data-k="comment"]')], ['3900', 'вывоз мусора за ноябрь']);
await tiles.filter({ hasText: 'Газ' }).click();
assert.deepEqual([await chosen.innerText(), await page.inputValue('input[data-k="comment"]')], ['💡 Газ', 'Газ'], 'другой платёж — другая заготовка');
assert.equal(await page.inputValue('input[data-k="amount"]'), '', 'сумма прежнего платежа новому не подходит');
await unfold('regular');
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
// «Изменить»: поля самого платежа, «Сохранить» и «Удалить»; начатый расход ждёт
await fill('comment', 'начатый');
await page.click('[data-act=fix][data-v=regular]');
await page.locator('.panel + .hint', { hasText: 'Нажми на платёж' }).waitFor();
if (OUT) await shot('2d-regular-hint');
await page.locator('.chip', { hasText: 'Интернет' }).click();
assert.equal(await page.inputValue('input[data-k="name"]'), 'Интернет');
await fill('amount', '750');
if (OUT) await shot('2c-regular-fix');
// валюта и категория сбрасываются и здесь
const ready = async (p = page) => !(await p.locator('#save').isDisabled());
for (const tile of [page.locator('[data-k=cur]', { hasText: 'THB' }), page.locator('[data-k=cat]', { hasText: 'Связь' })]) {
  await tile.click();
  assert.deepEqual([await tile.getAttribute('class'), await ready()], ['chip', false]);
  await tile.click();
  assert.deepEqual([await tile.getAttribute('class'), await ready()], ['chip on', true]);
}
await page.click('#save');
await toast(/Платёж «Интернет» сохранён/);
assert.match(await page.locator('.chip', { hasText: 'Интернет' }).innerText(), /750 THB/);
assert.equal(await page.inputValue('input[data-k="comment"]'), 'начатый', 'после «Сохранить» — снова форма расхода');
await page.click('[data-act=fix][data-v=regular]');
await page.locator('.chip', { hasText: 'Интернет' }).click();
await page.click('[data-act=unreg]');
await toast(/«Интернет» удалён из регулярных/);
assert.equal(await page.locator('.chip', { hasText: 'Интернет' }).count(), 0);
assert.equal(await page.locator('.fixing').count(), 0);
assert.equal(await page.inputValue('input[data-k="comment"]'), 'начатый');
await fill('comment', '');
// ＋ из режима «Изменить» — выход из него к новому платежу
await page.click('[data-act=fix][data-v=regular]');
await page.click('[data-act=reg][data-v=new]');
assert.equal(await page.locator('.fixing').count(), 0);
assert.equal(await page.locator('input[data-k="name"]').count(), 1, 'поле «Название платежа»');
await btn('Разовый').click();

// «Чем платил» и «Категория» сворачиваются так же; открыли стрелкой — введённое на месте
const listed = (key, p = page) => p.locator(`[data-list=${key}] > .chip:not([aria-label])`).allTextContents(); // без стрелки
await fill('amount', '15');
await page.keyboard.press('Enter');
await page.locator('nav').waitFor();
assert.ok((await listed('sources')).length === 4 && (await listed('cats')).length > 10);
await btn('Карта USD').click();
await fill('charged', '0,5');
await page.keyboard.press('Enter');
await btn('Подписки').click();
assert.deepEqual([await listed('sources'), await listed('cats')], [['Карта USD'], ['📺 Подписки']]);
assert.equal(await page.locator('[data-act=fix]').count(), 1, '＋ и карандаш — только у открытого списка');
await unfold('sources');
assert.deepEqual([(await listed('sources')).length, await listed('cats')], [4, ['📺 Подписки']]);
const picked = key => page.locator(`[data-list=${key}] > .on`), charged = page.locator('input[data-k="charged"]');
assert.deepEqual([await picked('sources').innerText(), await charged.inputValue(), await page.inputValue('input[data-k="amount"]'), await ready()], ['Карта USD', '0,5', '15', true]);
await unfold('cats');
await page.locator('[data-list=cats] [data-v="Связь"]').click();
assert.deepEqual(await listed('cats'), ['📱 Связь']);
// нажали на выбранное — сбросилось, «Сохранить» ждёт. В открытом списке и на оставшейся от него плитке — одинаково: виден весь список
await picked('sources').click();
assert.deepEqual([await picked('sources').count(), (await listed('sources')).length, await charged.count(), await ready()], [0, 4, 0, false]);
await btn('Карта USD').click();
assert.deepEqual([await listed('sources'), await charged.inputValue(), await ready()], [['Карта USD'], '0,5', true], 'та же карта — «Списано с карты» на месте');
await picked('sources').click();
assert.deepEqual([await picked('sources').count(), (await listed('sources')).length, await ready()], [0, 4, false], 'плитка: сброс и весь список');
await btn('Карта RUB').click();
assert.equal(await charged.inputValue(), '', 'другая карта — «Списано с карты» стёрто');
await picked('sources').click();
await btn('Карта USD').click();
assert.equal(await charged.inputValue(), '', 'и не возвращается');
await charged.fill('0,5');
await page.keyboard.press('Enter');
assert.match(await calc(), /Курс 30 THB\/USD/);
await picked('curs').click();
assert.deepEqual([await picked('curs').count(), await charged.count(), await calc(), await ready()], [0, 0, '', false], 'без валюты');
await btn('THB').click();
assert.deepEqual([await charged.inputValue(), await ready()], ['0,5', true], 'та же валюта');
await picked('cats').click();
assert.ok(await picked('cats').count() === 0 && (await listed('cats')).length > 10 && !(await ready()));
await page.locator('[data-list=cats] [data-v="Связь"]').click();
await unfold('cats');
await picked('cats').click();
assert.ok(await picked('cats').count() === 0 && (await listed('cats')).length > 10);
await page.locator('[data-list=cats] [data-v="Связь"]').click();
assert.deepEqual([await listed('cats'), await ready()], [['📱 Связь'], true]);
// начатая форма короче пустой: правка её сотрёт, а вернуться надо всё равно к той же записи
await more.click();
const topOf = (id, p = page) => item(id, p).evaluate(e => e.getBoundingClientRect().top);
// запись — внизу экрана, над меню: ниже есть куда прокрутить, иначе ошибку спрятал бы конец страницы
const spotOf = async (id, p = page) => {
  await item(id, p).evaluate(e => scrollBy(0, e.getBoundingClientRect().top - innerHeight + 140));
  assert.ok(await p.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY) > 20);
  return topOf(id, p);
};
await page.setViewportSize({ width: 375, height: 400 });
const wasTop = await spotOf(8);
await item(8).click();
await page.click('[data-act=edit]');
assert.deepEqual([await listed('sources'), await listed('cats')], [['Карта USD'], ['🛒 Продукты']], 'в правке — тоже плитки');
assert.deepEqual(await labels(), ['Сумма', 'Чем платил', 'Списано с карты, USD', 'Категория', 'Комментарий'], 'в правке «Вида» нет');
await btn('Отмена').click();
await page.click('[aria-label="Назад"]');
assert.ok((await listed('cats')).length > 10, 'форма снова пустая и длиннее');
assert.ok(Math.abs(await topOf(8) - wasTop) < 2, `запись на том же месте экрана: было ${wasTop}, стало ${await topOf(8)}`);
await page.setViewportSize({ width: 375, height: 760 });
await more.click();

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
assert.equal(await more.count(), 0, 'у исправляемой записи истории нет');
assert.equal(await page.locator('input[data-k="amount"]').inputValue(), '350');
if (OUT) await shot('4c-edit');
await fill('amount', '1');
await page.keyboard.press('Enter');
asked = '';
await btn('Отмена').click();
assert.equal(asked, '', '«Отмена» закрывает без вопроса');
assert.match(await title(), /Рестораны/);
assert.match(await page.locator('.two').innerText(), /350 THB[^]*Комментарий\s+Тест/, '«Отмена» ничего не меняет');
await page.click('[data-act=edit]');
await fill('amount', '350,0'); // то же число
await page.keyboard.press('Enter');
await page.click('[aria-label="Назад"]');
assert.deepEqual([await page.locator('.stamp').innerText(), asked], ['Расход #11', ''], '«Назад» из неизменённой формы — сразу в карточку');
// изменили — «Назад» спрашивает
await page.click('[data-act=edit]');
await page.locator(`.week [data-v="${before(today, 1)}"]`).click();
yes = false;
await page.click('[aria-label="Назад"]');
yes = true;
assert.match(asked, /Закрыть без сохранения/);
assert.deepEqual([await title(), ...await dated()], ['Изменить #11', 'Декабрь 2026', 'вчера', 'Вчера, 14 декабря'], 'ответили «нет» — форма как была');
await page.click('[aria-label="Назад"]');
assert.equal(await page.locator('.stamp').innerText(), 'Расход #11');
await page.click('[aria-label="Назад"]');
await samePlace(y, 'после правки');
await openItem(11);
await page.click('[data-act=edit]');
await go('Расход');
assert.equal(await page.locator('.head').count(), 0, 'повторное нажатие на раздел закрывает и исправление');
await samePlace(y, 'повторное нажатие из формы');
// календарь в правке; закрыли её или открыли другую запись — он закрыт
await openItem(11);
await page.click('[data-act=edit]');
await cal().click();
await turn(-1);
await page.click('.days [data-v="2026-11-12"]');
assert.deepEqual([await box.count(), ...await dated()], [0, 'Ноябрь 2026', '', 'Четверг, 12 ноября']);
await cal().click();
await btn('Отмена').evaluate(e => e.click());
await page.click('[data-act=edit]');
assert.deepEqual([await box.count(), (await dated())[1]], [0, 'сегодня']);
await page.locator('[data-list=cats] > .on').click(); // сброс — тоже правка: «Назад» спросит
assert.equal(await ready(), false);
yes = false;
asked = '';
await page.click('[aria-label="Назад"]');
yes = true;
assert.match(asked, /Закрыть без сохранения/);
await go('Расход');
await cal().click();
await item(11).evaluate(e => e.click());
await page.click('[aria-label="Назад"]');
assert.equal(await box.count(), 0);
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
assert.equal(await page.locator('.week .chip.on').getAttribute('data-v'), yesterday);
await go('Расход');
assert.equal(await page.locator('.week .chip.on').getAttribute('data-v'), today);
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
const deadDays = () => p2.locator('.week button:disabled').count();
assert.deepEqual([await deadDays(), await cal(p2).isDisabled()], [7, true], 'дата неактивна, календарь тоже');
await btn('Наличные', p2).click();
await p2.locator('button[data-k="cat"]').first().click();
await p2.click('input[data-k="amount"]');
await p2.keyboard.type('150');
assert.equal(await p2.locator('#save').isDisabled(), true, 'форма заполнена, но «Сохранить» ждёт сервер');
if (OUT) await p2.screenshot({ path: path.join(OUT, 'finance-7-stale.png') });
await p2.locator('body:not(.stale)').waitFor();
assert.equal(await p2.evaluate(() => document.activeElement.dataset.k), 'amount', 'ответ сервера не закрыл ввод');
assert.equal(await p2.locator('#save').isDisabled(), false, '«Сохранить» ожила');
assert.equal(await deadDays(), 0, 'дата ожила');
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
assert.equal(await p2.locator('.week .chip.on').getAttribute('data-v'), next);
assert.deepEqual([(await dated(p2))[1], await framed(p2)], ['сегодня', []]);
await p2.click(`.week [data-v="${LOAD.today}"]`);
assert.deepEqual([await dated(p2), await framed(p2)], [['Декабрь 2026', 'вчера', 'Вчера, 15 декабря'], [next]], 'прежнее «сегодня» стало «вчера»');
// Новый год: месяц и год — у выбранного дня, а не у сегодняшнего. В подписях дней полосы года нет, у даты из календаря — есть
reply = { ok: true, result: Object.assign({}, LOAD, { today: '2027-01-01' }) };
await p2.reload();
await p2.locator('body:not(.stale) #save').waitFor();
assert.deepEqual(await dated(p2), ['Январь 2027', 'сегодня', 'Сегодня, 1 января']);
await p2.click('.week [data-v="2026-12-31"]');
assert.deepEqual(await dated(p2), ['Декабрь 2026', 'вчера', 'Вчера, 31 декабря']);
await p2.click('.week [data-v="2026-12-30"]');
assert.deepEqual(await dated(p2), ['Декабрь 2026', '', 'Среда, 30 декабря']);
await pickDay('2026-12-22', p2);
assert.deepEqual([await dated(p2), (await strip(p2))[0]], [['Декабрь 2026', '', 'Вторник, 22 декабря 2026'], 'вт 22']);
await pickDay('2027-01-05', p2);
assert.deepEqual([await dated(p2), (await strip(p2))[0]], [['Январь 2027', '', 'Вторник, 5 января'], 'вт 5'], 'будущая дата — тоже в полосе');
// таблицу правят руками: HTML и длинная ссылка, несуществующая дата, опечатка в типе, залог без статуса
const odd = structuredClone(LOAD), one = odd.recent.find(o => o.type === 'Расход' && o.data);
Object.assign(one, { date: '2026-13-45', comment: '<img src=x>https://example.test/' + 'a'.repeat(80) });
odd.recent.push(Object.assign({}, one, { id: 900, type: 'Росход', date: '', comment: '' }), Object.assign({}, one, { id: 901, type: 'Росход', data: null }));
// много платежей, длинное название с суммой; способы оплаты: другая валюта, свой эмодзи
odd.regular = Array.from({ length: 14 }, (_, i) => ({ id: 50 + i, name: 'Платёж ' + i, cat: 'ЖКХ', cur: 'THB', plan: 0 }));
odd.regular[0] = { id: 50, name: 'Абонемент в бассейн и тренажёрный зал у дома', cat: 'ЖКХ', cur: 'THB', plan: 12500 };
odd.sources = [['Карта USD', '💳'], ['Карта EUR', '💳'], ['Карта THB', '🏦'], ['Наличные', '💵']].map(([name, emoji]) => ({ name, emoji }));
odd.regular[2] = { id: 52, name: 'Хостинг', cat: 'Подписки', cur: 'USD', plan: 20 };
// валюты: пустой эмодзи, свой эмодзи, знак из букв, не код
odd.curs = [['THB', ''], ['USD', '💰'], ['CHF', '🇨🇭'], ['<b>', '']].map(([name, emoji]) => ({ name, emoji }));
odd.cats = odd.cats.concat(Array.from({ length: 12 }, (_, i) => ({ name: 'Категория ' + i, emoji: '' })), { name: 'Очень длинная категория почти в 40 букв', emoji: '📦' });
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
assert.deepEqual([await labels(p2), await month(p2)], [['За что', 'Сумма', 'Когда внёс'], 'Декабрь 2026'], 'у «Залога» видно, что это за дата');
await p2.click('[data-act=hist]');
assert.equal(await p2.locator('.day + .card', { hasText: 'Шлем' }).count(), 0);
await go('Расход', p2);
// карты и купюра нарисованы, знак — по валюте из названия, свой эмодзи как есть
assert.deepEqual(await signs('source', p2), [['Карта USD', '#2f9e6e', 'линии'], ['Карта EUR', '#7a8594', '€'], ['🏦 Карта THB', undefined, undefined], ['Наличные', '#7a8594', undefined]]);
await btn('Регулярный', p2).click();
assert.equal(await p2.evaluate(() => scrollY), 0, 'список открылся — страница стоит на месте');
// карты и категории открыты целиком: внутри ничего не прокручивается и не обрезано. Платежей видно три ряда, остальные прокруткой
const whole = key => p2.locator(`[data-list=${key}]`).evaluate(e => [getComputedStyle(e).overflowY, e.scrollHeight - e.clientHeight, e.querySelectorAll(':scope > .chip').length]);
assert.deepEqual([await whole('sources'), await whole('cats')], [['visible', 0, 4], ['visible', 0, odd.cats.length]]);
const roll = p2.locator('.panel .roll'), rollTop = () => roll.evaluate(e => e.scrollTop);
assert.deepEqual(await roll.evaluate(e => [e.clientHeight, e.scrollHeight > e.clientHeight, e.className, e.querySelectorAll(':scope > .chip').length]), [158, true, 'chips roll down', 14]);
// выбрал из конца списка, открыл снова — выбранный на виду и не тает у края; сбросил, включил «Изменить» — список не прыгает
await roll.locator('.chip', { hasText: 'Платёж 9' }).click();
await unfold('regular', p2);
await p2.locator('.panel .roll.up.down').waitFor({ timeout: 2000 });
const edges = await roll.locator('.on').evaluate(e => { const a = e.getBoundingClientRect(), b = e.parentNode.getBoundingClientRect(); return [a.top - b.top, b.bottom - a.bottom]; });
assert.ok(edges[0] >= 22 && edges[1] >= 22, 'выбранный не тает у края: ' + edges);
let rollAt = await rollTop();
await roll.locator('.on').click();
assert.ok(rollAt > 50 && await rollTop() === rollAt, 'сбросил — место в списке прежнее');
await roll.evaluate(e => (e.scrollTop = e.scrollHeight));
await p2.locator('.panel .roll.up:not(.down)').waitFor({ timeout: 2000 });
rollAt = await rollTop();
await p2.click('[data-act=fix][data-v=regular]');
await roll.locator('.chip', { hasText: 'Платёж 13' }).click();
assert.equal(await rollTop(), rollAt, '«Изменить» — место в списке прежнее');
await p2.click('[data-act=fix][data-v=regular]');
assert.equal(await rollTop(), rollAt, 'выключил «Изменить» — тоже');
const sizes = await p2.locator('.panel .chips > .chip').evaluateAll(a => a.map(b => [b.offsetHeight, b.offsetWidth]));
assert.deepEqual([...new Set(sizes.map(s => s[0]))], [40], 'высота одна');
assert.ok(sizes[1][1] < 150, 'длина по тексту: ' + sizes[1]);
assert.ok(await p2.locator('.panel .chips b').first().evaluate(e => e.getBoundingClientRect().right < e.parentNode.getBoundingClientRect().right), 'сумма у длинного названия видна');
// выбрали — плитка того же размера, что была в списке; справа от неё круглая кнопка со стрелкой, она тоже открывает список. Вместе они не шире формы
const folds = async (key, text) => {
  const list = p2.locator(`[data-list=${key}]`), one = list.locator('> .chip', { hasText: text }).first(), arrow = list.locator('> [aria-label="Показать список"]');
  if (await arrow.count()) await arrow.click(); // платёж уже подставил категорию
  if (/\bon\b/.test(await one.getAttribute('class'))) await one.click(); // выбран с прошлого раза — сбросить
  const was = await one.boundingBox(), paint = loc => loc.evaluate(e => [getComputedStyle(e).backgroundColor, getComputedStyle(e).color]), plain = (await paint(list.locator('> .chip:not(.on)').first()))[0];
  await one.click();
  const now = await one.boundingBox(), at = await arrow.boundingBox(), form = await list.boundingBox();
  assert.deepEqual([await list.locator('.chip').count(), now.width, now.height], [2, was.width, was.height], text + ': размер плитки');
  assert.deepEqual([at.width, at.height, at.y, Math.round(at.x - now.x - now.width)], [40, 40, now.y, 6], text + ': стрелка — кругом в той же строке, на расстоянии как между плитками');
  assert.ok(at.x + at.width <= form.x + form.width, text + ': шире формы');
  assert.deepEqual(await paint(arrow), [plain, (await paint(one))[0]], text + ': подложка как у плиток, стрелка синяя');
  await arrow.click();
  assert.ok(await list.locator('> .chip').count() > 3, text + ': стрелка открывает список');
};
for (const width of [320, 375]) {
  await p2.setViewportSize({ width, height: 760 });
  for (const [key, text] of [['regular', 'Абонемент'], ['regular', 'Хостинг'], ['sources', 'Карта EUR'], ['cats', 'Очень длинная'], ['cats', 'Продукты']]) await folds(key, text);
  assert.equal(await p2.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'страница не шире экрана');
}
// «Изменить»: поля платежа и пункта списка на экране, даже когда список длинный. Поля и так видны — страница стоит на месте
const visible = loc => loc.evaluate(e => { const a = e.getBoundingClientRect(); return a.top >= 0 && a.bottom <= document.querySelector('nav').getBoundingClientRect().top; });
const fields = k => p2.locator(`input[data-k="${k}"]`);
for (const height of [560, 1400]) {
  await p2.setViewportSize({ width: 375, height });
  await p2.click('[data-act=fix][data-v=regular]');
  assert.equal(await p2.locator('.panel .roll > .chip').count(), 14, 'в списке все платежи');
  const panelAt = await p2.locator('.panel').boundingBox();
  await roll.locator('> .chip').nth(1).click();
  assert.deepEqual([await visible(fields('name')), await visible(fields('amount'))], [true, true], height + ': поля платежа на экране');
  if (height > 1000) assert.deepEqual(await p2.locator('.panel').boundingBox(), panelAt, 'страница стоит на месте');
  await p2.click('[data-act=fix][data-v=regular]');
  await unfold('cats', p2); // категория, выбранная до «Изменить», вернулась
  await p2.click('[data-act=fix][data-v=cats]');
  await p2.locator('[data-list=cats] > .chip').first().click();
  assert.deepEqual([await visible(p2.locator('#ed-name')), await visible(p2.locator('[data-act=saveItem]'))], [true, true], height + ': поля категории на экране');
  await p2.click('[data-act=fix][data-v=cats]');
}
await p2.setViewportSize({ width: 375, height: 760 });
await go('Залог', p2); // снова чистая форма
await go('Расход', p2);
await btn('Разовый', p2).click();
// «Вид»: «Регулярный» открывает блок с платежами, ещё раз — закрывает, и не выбрано ничего; введённое руками на месте
// → что выбрано, сколько кнопок в блоке, открыт ли он (для экранного диктора), сколько стрелок у всего «Вида»
const modes = p2.locator('[data-act=mode]'), modeLooks = new Set();
const kind = async () => {
  modeLooks.add(JSON.stringify(await modes.evaluateAll(a => a.map(b => [b.innerText, b.offsetWidth, b.offsetHeight, b.offsetTop === a[0].offsetTop, b.querySelector('svg path').getAttribute('d')]))));
  return [(await p2.locator('[data-act=mode].on').allInnerTexts()).join(), await p2.locator('.panel .chip').count(), await modes.last().getAttribute('aria-expanded'), await p2.locator('.chips:has(> [data-act=mode]), .panel').locator('path[d="M6 9.5l6 6 6-6"]').count()];
};
const typed = async () => [await p2.inputValue('input[data-k="amount"]'), (await p2.locator('[data-k=cur].on').allInnerTexts()).join().split(' ').pop(), (await listed('cats', p2)).join().slice(0, 12), await p2.inputValue('input[data-k="comment"]')];
const set = async (k, v) => { await p2.fill(`input[data-k="${k}"]`, v); await p2.keyboard.press('Enter'); await p2.locator('nav').waitFor(); };
const regular = btn('Регулярный', p2), payment = name => p2.locator('.panel [data-act=reg]', { hasText: name });
await set('amount', '100');
await set('comment', 'своё');
await p2.locator('[data-list=cats] [data-v="Продукты"]').click();
const own = ['100', 'THB', '🛒 Продукты', 'своё'];
assert.deepEqual([await kind(), await typed()], [['Разовый', 0, 'false', 0], own]);
await regular.click();
assert.deepEqual([await kind(), await typed()], [['Регулярный', 16, 'true', 0], own]);
await regular.click();
assert.deepEqual([await kind(), await typed()], [['', 0, 'false', 0], own]);
// выбрали платёж: вписанные сумму и комментарий не меняет. Список открывает стрелка; «Разовый», «Регулярный» ещё раз и сам платёж ещё раз убирают подставленное
await regular.click();
await payment('Хостинг').click();
const hosting = ['100', 'USD', '📺 Подписки', 'своё'];
assert.deepEqual([await kind(), await typed(), await listed('regular', p2)], [['Регулярный', 2, 'true', 1], hosting, ['📺 Хостинг20 USD']]);
await regular.click();
assert.deepEqual([await kind(), await typed()], [['', 0, 'false', 0], own], '«Регулярный» ещё раз');
await regular.click();
await payment('Хостинг').click();
await payment('Хостинг').click();
assert.deepEqual([await kind(), await typed(), await p2.locator('.panel .on').count()], [['Регулярный', 16, 'true', 0], own, 0], 'плитка: платёж сброшен, список открыт');
await payment('Хостинг').click();
await unfold('regular', p2);
assert.deepEqual([await kind(), await typed()], [['Регулярный', 16, 'true', 0], hosting], 'стрелка ничего не сбрасывает');
await payment('Хостинг').click();
assert.deepEqual([await kind(), await typed(), await p2.locator('.panel .on').count()], [['Регулярный', 16, 'true', 0], own, 0], 'и в открытом списке');
await payment('Хостинг').click();
await btn('Разовый', p2).click();
assert.deepEqual([await kind(), await typed()], [['Разовый', 0, 'false', 0], own]);
assert.equal(modeLooks.size, 1, 'значки и размер кнопок «Вида» всегда одни: ' + [...modeLooks].join('\n'));
assert.equal(new Set(JSON.parse([...modeLooks][0]).map(x => x[4])).size, 2, 'значки разные');
await p2.setViewportSize({ width: 320, height: 760 });
assert.ok(await modes.evaluateAll(([a, b]) => a.offsetTop === b.offsetTop), 'на 320px — в одну строку');
await p2.setViewportSize({ width: 375, height: 760 });
// сумма и комментарий пустые — подставляет, другой платёж заменяет их на свои; поправили руками — остаётся
await set('amount', '');
await set('comment', '');
await regular.click();
await payment('Хостинг').click();
assert.deepEqual(await typed(), ['20', 'USD', '📺 Подписки', 'Хостинг']);
await unfold('regular', p2);
await payment('Абонемент').click();
assert.deepEqual((await typed()).slice(0, 3), ['12500', 'THB', '💡 ЖКХ']);
assert.match((await typed())[3], /^Абонемент/);
await set('comment', 'за январь');
await btn('Разовый', p2).click();
assert.deepEqual(await typed(), ['', 'THB', '🛒 Продукты', 'за январь']);
// валюту сбросили — она берётся из платежа, даже если сумма вписана; сбросили платёж — снова не выбрана
await set('amount', '100');
await p2.locator('[data-k=cur].on').click();
assert.deepEqual((await typed()).slice(0, 2), ['100', '']);
await regular.click();
await payment('Хостинг').click();
assert.deepEqual((await typed()).slice(0, 2), ['100', 'USD']);
await payment('Хостинг').click();
assert.deepEqual((await typed()).slice(0, 2), ['100', '']);
await btn('Разовый', p2).click();
// «Списано с карты» остаётся, пока сумма и валюта те же
await set('amount', '20');
await p2.locator('[data-k=cur][data-v=USD]').click();
await p2.locator('[data-k=source]', { hasText: 'Карта THB' }).click();
await set('charged', '700');
await regular.click();
await payment('Хостинг').click();
assert.equal(await p2.inputValue('input[data-k="charged"]'), '700');
await set('amount', '');
await unfold('regular', p2);
await payment('Платёж 1').first().click(); // в THB, картой THB: списывать нечего
await unfold('regular', p2);
await payment('Хостинг').click();
assert.deepEqual([await p2.inputValue('input[data-k="amount"]'), await p2.inputValue('input[data-k="charged"]')], ['20', ''], 'другая сумма — «Списано» стёрто');
// сумма и валюта — вместе: исправленные под платежом «Разовый» не трогает, вписанные до него платёж не меняет, стёртую подставляет
const clean = async () => { await go('Залог', p2); await go('Расход', p2); await light(btn('Разовый', p2)); await light(p2.locator('[data-k=cur][data-v=THB]')); }; // раздел сменили — валюта прежняя
const sum = async () => (await typed()).slice(0, 2).join(' ');
// сбросили валюту, потом платёж — его сумма не остаётся
await clean();
await regular.click();
await payment('Абонемент').click();
assert.equal(await sum(), '12500 THB');
await p2.locator('[data-k=cur].on').click();
await payment('Абонемент').click();
assert.equal(await sum(), ' THB');
// «Вид» нажали, пока правили платёж, — начатый расход вернулся
await clean();
await set('amount', '77');
await regular.click();
await p2.click('[data-act=fix][data-v=regular]');
await btn('Разовый', p2).click();
assert.equal(await sum(), '77 THB');
await clean();
await set('amount', '100');
await regular.click();
await payment('Хостинг').click();
await set('amount', '20');
await btn('Разовый', p2).click();
assert.equal(await sum(), '20 USD');
await regular.click();
await payment('Абонемент').click();
assert.equal(await sum(), '20 USD');
// платёж за платежом: «25», исправленное под первым, второму не подходит, а вписанное до первого — подходит
await clean();
await regular.click();
await payment('Хостинг').click();
await set('amount', '25');
await unfold('regular', p2);
await payment('Абонемент').click();
assert.equal(await sum(), '12500 THB');
await clean();
await set('amount', '100');
await regular.click();
await payment('Хостинг').click();
await set('amount', '30');
await unfold('regular', p2);
await payment('Абонемент').click();
assert.equal(await sum(), '30 THB');
await set('amount', '');
await unfold('regular', p2);
await payment('Хостинг').click();
assert.equal(await sum(), '20 USD');
// «Списано с карты» возвращается вместе с прежней суммой, а с другой картой стирается
await clean();
await set('amount', '266');
await p2.locator('[data-k=source]', { hasText: 'Карта USD' }).click();
await set('charged', '7,99');
await regular.click();
await payment('Хостинг').click();
await btn('Разовый', p2).click();
assert.deepEqual([await sum(), await p2.inputValue('input[data-k="charged"]')], ['266 THB', '7,99']);
await unfold('sources', p2);
await p2.locator('[data-k=source]', { hasText: 'Карта EUR' }).click();
assert.equal(await p2.inputValue('input[data-k="charged"]'), '', 'списано было с другой карты');
// выбрали категорию, когда открыт редактор новой, — он закрывается вместе со списком
await p2.click('[data-act=add][data-v=cats]');
await p2.fill('#ed-name', 'Кофе');
await p2.locator('[data-list=cats] [data-v="Продукты"]').click();
assert.equal(await p2.locator('#ed-name').count(), 0);
// карандаш у платежей — форма расхода ждёт
await set('comment', 'своё');
await regular.click();
await p2.click('[data-act=fix][data-v=regular]');
await payment('Хостинг').click();
await p2.click('[data-act=fix][data-v=regular]');
assert.deepEqual(await typed(), ['266', 'THB', '🛒 Продукты', 'своё']);
// ＋ — название сразу под блоком, введённое на месте
await regular.click();
await set('amount', '55');
await regular.click();
await payment('Хостинг').click();
await set('amount', '55');
await unfold('regular', p2);
await p2.click('[data-act=reg][data-v=new]');
assert.equal(await p2.locator('.panel + label + .inp input[data-k="name"]').evaluate(e => e === document.activeElement), true);
await p2.keyboard.press('Enter');
assert.deepEqual([(await kind())[0], await p2.inputValue('input[data-k="amount"]')], ['Регулярный', '55']);
if (OUT) await p2.screenshot({ path: path.join(OUT, 'finance-2e-kind.png') });
await go('Залог', p2);
await go('Расход', p2);
await btn('Разовый', p2).click();
// страница не прыгает: нажали в другом поле, открыли категории, свернули — всё на том же месте
const catsAt = () => p2.evaluate(() => [scrollY, document.querySelector('[data-list=cats]').getBoundingClientRect().top]);
const scrollCats = y => p2.locator('[data-list=cats]').evaluate((e, y) => scrollBy(0, e.getBoundingClientRect().top - y), y);
await btn('Наличные', p2).click();
await p2.click('[data-act=hist]'); // страница длиннее: списку есть где открыться
// «Регулярный» стоит у самого меню — список платежей на экране, а не под меню
await p2.setViewportSize({ width: 375, height: await regular.evaluate(e => Math.ceil(e.getBoundingClientRect().bottom + scrollY + innerHeight - document.querySelector('nav').getBoundingClientRect().top) + 10) });
await p2.evaluate(() => scrollTo(0, 0));
await regular.click();
assert.ok(await visible(p2.locator('.panel .roll')));
await btn('Разовый', p2).click();
await p2.setViewportSize({ width: 375, height: 760 });
await scrollCats(200); // «Дата» выше экрана
let wasAt = await catsAt();
assert.ok(wasAt[0] > 50);
await p2.locator('[data-k=cur]').first().evaluate(e => e.click());
assert.deepEqual(await catsAt(), wasAt, 'нажали в другом поле');
await p2.locator('[data-list=cats] [data-v="Категория 1"]').click();
await scrollCats(60);
wasAt = await catsAt();
await unfold('cats', p2);
assert.deepEqual(await catsAt(), wasAt, 'открыли');
await p2.locator('[data-list=cats] [data-v="Категория 2"]').click();
assert.deepEqual(await catsAt(), wasAt, 'свернули');
await p2.locator('[data-list=cats] > .on').click();
assert.deepEqual(await catsAt(), wasAt, 'сбросили');
await p2.locator('[data-list=cats] [data-v="Категория 1"]').click();
await p2.click('[data-act=hist]');
// список длиннее экрана: открыли — выбранный на виду, не под меню
await p2.setViewportSize({ width: 375, height: 360 });
await unfold('cats', p2);
await p2.locator('[data-list=cats] [data-v="Категория 11"]').click();
await unfold('cats', p2);
assert.ok(await visible(p2.locator('[data-list=cats] > .on')));
// сбросили его, когда начало списка уже выше экрана, — страница на месте
wasAt = await catsAt();
await p2.locator('[data-list=cats] > .on').click();
assert.ok(wasAt[1] < 0);
assert.deepEqual([await p2.locator('[data-list=cats] > .on').count(), await catsAt()], [0, wasAt]);
await p2.locator('[data-list=cats] [data-v="Категория 11"]').click();
await unfold('cats', p2);
// выбрали пункт, когда начало списка уже выше экрана, — плитка и поле под ней на экране
await scrollCats(-110);
await p2.locator('[data-list=cats] [data-v="Категория 1"]').evaluate(e => e.click());
assert.ok(await visible(p2.locator('[data-list=cats] > .on')) && await visible(p2.locator('input[data-k="comment"]')), 'плитка и «Комментарий» на экране');
await p2.setViewportSize({ width: 375, height: 760 });
assert.deepEqual(await signs('cur', p2), [['THB', '#ef8f1f', 'линии'], ['💰 USD', undefined, undefined], ['CHF', '#7a8594', 'CHF'], ['<b>', '#7a8594', '']], 'монета — вместо флага и пустого эмодзи');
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
// в таблице вместо даты мусор или пусто — в форме он как есть, ни один день не выбран
for (const [date, text] of [['2026-13-45', '2026-13-45'], ['<img src=x>', '<img src=x>'], ['', 'Без даты']]) {
  one.data.date = date;
  reply = { ok: true, result: odd };
  await p2.reload();
  await p2.locator('body:not(.stale) #save').waitFor();
  await p2.click('[data-act=hist]');
  await openItem(one.id, p2);
  await p2.click('[data-act=edit]');
  assert.deepEqual([await month(p2), await chosenDate(p2).count(), await p2.locator('main img').count(), (await strip(p2)).length], [text, 0, 0, 6]);
  assert.deepEqual([await p2.locator('.lab em').innerText(), await framed(p2)], ['', [LOAD.today]]);
  await cal(p2).click();
  assert.deepEqual([await shownMonth(p2), await p2.locator('.days .on').count()], ['Декабрь 2026', 0], 'календарь — на текущем месяце');
  await p2.click('.days [data-v="2026-12-03"]');
  assert.equal(await month(p2), 'Декабрь 2026');
}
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

// смахивание вправо — то же «Назад». Касания настоящие, через браузер; пауза между ними — иначе любое движение «быстрое»
const touchCtx = await browser.newContext({ viewport: { width: 375, height: 500 }, hasTouch: true, isMobile: true });
await touchCtx.clock.setFixedTime('2026-12-15T12:00:00');
const fingers = async p => {
  const cdp = await p.context().newCDPSession(p);
  const send = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  return { send, up: () => send('touchEnd'),
    drag: async (from, to, pause = 40) => {
      await send('touchStart', from);
      for (let i = 1; i <= 8; i++) { await send('touchMove', from.map((a, j) => a + (to[j] - a) * i / 8)); await p.waitForTimeout(pause); }
    } };
};
const p4 = await touchCtx.newPage();
p4.on('pageerror', e => errors.push('p4 pageerror: ' + e.message));
let asked4 = '', yes4 = true;
p4.on('dialog', d => { asked4 = d.message(); return yes4 ? d.accept() : d.dismiss(); });
await p4.goto(SITE + '/app/');
await p4.locator('#save').waitFor();
const { send, up, drag } = await fingers(p4);
const sheet = () => p4.evaluate(() => [Math.round(document.getElementById('app').getBoundingClientRect().left), document.querySelectorAll('.under').length]);
const landed = () => p4.locator('body:not(.swipe)').waitFor({ timeout: 2000 });
const navAt = () => p4.locator('nav').evaluate(e => { const a = e.getBoundingClientRect(); return [a.top, a.width]; });
await drag([100, 300], [300, 300]);
assert.deepEqual(await sheet(), [0, 0], 'в самом разделе смахивать нечего');
await up();
await p4.tap('[data-act=hist]');
const spot = await spotOf(8, p4), navWas = await navAt();
await item(8, p4).tap();
// не дотянул — экран вернулся; движение началось на карандаше — он не нажат
const pen = await p4.locator('.tool[data-act=edit]').evaluate(b => { const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
await drag(pen, [pen[0] + 60, pen[1]]);
assert.deepEqual(await sheet(), [60, 1], 'экран едет за пальцем, под ним — предыдущий');
assert.deepEqual(await navAt(), navWas, 'нижнее меню стоит');
assert.ok(Math.abs(await p4.locator('.under .item[data-v="8"]').evaluate(e => e.getBoundingClientRect().top) - spot) < 2, 'под карточкой история на том же месте');
if (OUT) await p4.screenshot({ path: path.join(OUT, 'finance-9-swipe.png') });
await up();
await landed();
assert.deepEqual([await sheet(), await p4.locator('.stamp').innerText()], [[0, 0], 'Расход #8']);
// новое касание, пока экран возвращается, и звонок посреди движения ничего не ломают
await drag([100, 300], [160, 300]);
await up();
await send('touchStart', [100, 300]);
await send('touchMove', [300, 300]);
await up();
await landed();
assert.deepEqual([await sheet(), await p4.locator('.stamp').innerText()], [[0, 0], 'Расход #8']);
await drag([100, 300], [300, 300]);
await send('touchCancel');
await landed();
assert.deepEqual([await sheet(), await p4.locator('.stamp').innerText()], [[0, 0], 'Расход #8']);
// вниз, влево и двумя пальцами — не «Назад»
for (const to of [[110, 480], [20, 305]]) { await drag([100, 300], to, 5); assert.deepEqual(await sheet(), [0, 0]); await up(); }
await send('touchStart', [100, 300], [200, 300]);
await send('touchMove', [250, 300], [350, 300]);
assert.deepEqual(await sheet(), [0, 0], 'два пальца');
await up();
await drag([100, 300], [300, 300]);
await send('touchStart', [300, 300], [250, 400]);
await landed();
await up();
assert.deepEqual([await sheet(), await p4.locator('.stamp').innerText()], [[0, 0], 'Расход #8'], 'второй палец отменяет смахивание');
// дотянул — история на том же месте
await drag([100, 300], [300, 320]);
await up();
await landed();
assert.equal(await p4.locator('.head').count(), 0);
assert.ok(Math.abs(await topOf(8, p4) - spot) < 2, 'на то же место в истории');
await p4.evaluate(() => scrollTo(0, 0));
await p4.tap('.week > [data-act=set]');
assert.equal(await p4.evaluate(() => scrollY), 0, 'место в истории вспомнили один раз');
// форма правки: прокрутка пальцем работает, смахивание — в карточку
await item(8, p4).tap();
await p4.tap('[data-act=edit]');
await drag([200, 400], [210, 200]);
assert.deepEqual(await sheet(), [0, 0]);
await up();
assert.ok(await p4.evaluate(() => scrollY) > 50, 'страница прокрутилась');
await drag([100, 300], [300, 300]);
assert.match(await p4.locator('.under .stamp').innerText(), /#8/, 'под формой — карточка');
await up();
await landed();
assert.deepEqual([await p4.locator('.stamp').innerText(), asked4, await p4.evaluate(() => scrollY)], ['Расход #8', '', 0]);
// изменили — сначала вопрос; «нет» оставляет форму, «да» — в карточку
await p4.tap('[data-act=edit]');
await p4.fill('input[data-k="comment"]', 'другое');
const inField = await p4.locator('input[data-k="comment"]').evaluate(e => { const r = e.getBoundingClientRect(); return [r.x + 40, r.y + r.height / 2]; });
await drag(inField, [inField[0] + 200, inField[1]]);
assert.deepEqual(await sheet(), [0, 0], 'в поле, где печатают, палец листает текст');
await up();
await p4.keyboard.press('Enter');
yes4 = false;
await drag([100, 300], [300, 300]);
await up();
await landed();
await p4.waitForTimeout(50);
assert.match(asked4, /Закрыть без сохранения/);
assert.deepEqual([await sheet(), await title(p4), await p4.inputValue('input[data-k="comment"]')], [[0, 0], 'Изменить #8', 'другое']);
yes4 = true;
await drag([100, 300], [300, 300]);
await up();
await p4.locator('.stamp').waitFor();
// экран перерисовали посреди движения — он встаёт на место
await p4.tap('[data-act=edit]');
await drag([100, 300], [200, 300]);
await p4.locator('#app .week > .on').evaluate(e => e.click());
assert.deepEqual([await sheet(), await p4.locator('body.swipe').count()], [[0, 0], 0]);
await up();
// открыт календарь — тоже нет: иначе, листая его пальцем, закрыл бы запись
await p4.tap('.week > button[data-act=cal]');
await drag([100, 300], [300, 300]);
assert.deepEqual([await sheet(), await p4.locator('.cal').count()], [[0, 0], 1]);
await up();
await p4.touchscreen.tap(187, 20); // мимо календаря
assert.equal(await p4.locator('.cal').count(), 0);
// пока идёт запись — не работает
await p4.tap('#save');
await send('touchStart', [100, 300]);
await send('touchMove', [300, 300]);
assert.deepEqual(await sheet(), [0, 0], 'идёт запись');
await up();
await p4.locator('.stamp').waitFor();
// «Пополнение»: из правки — в раздел; быстрое короткое движение тоже считается; анимация в телефоне выключена
await p4.emulateMedia({ reducedMotion: 'reduce' });
await go('Пополнение', p4);
await p4.tap('[data-act=hist]');
await p4.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); // запись над меню: иначе tap сам прокрутит к ней
const spot1 = await topOf(1, p4);
await item(1, p4).tap();
await send('touchStart', [100, 300]);
await send('touchMove', [130, 300]);
await send('touchMove', [170, 300]);
await up();
await landed();
assert.deepEqual([await title(p4), Math.round(await topOf(1, p4) - spot1)], ['Пополнение', 0]);
// вписали 0 в пустое поле — это не правка, спрашивать не о чем
reply = { ok: true, result: await p4.evaluate(() => MockApi({ action: 'load', v: 3 })) }; wait = 0;
reply.result.recent.find(o => o.id === 1).data.fee = '';
const p5 = await touchCtx.newPage();
p5.on('pageerror', e => errors.push('p5 pageerror: ' + e.message));
await p5.goto(SITE + '/app/?api=' + encodeURIComponent(STUB + '/exec'));
await p5.locator('body:not(.stale) #save').waitFor();
const finger5 = await fingers(p5);
let asked5 = '';
p5.on('dialog', d => { asked5 = d.message(); return d.accept(); });
await go('Пополнение', p5);
await p5.tap('[data-act=hist]');
await item(1, p5).tap();
await p5.fill('input[data-k="fee"]', '0');
await p5.keyboard.press('Enter');
await finger5.drag([100, 300], [300, 300], 5);
await finger5.up();
await p5.locator('body:not(.swipe)').waitFor();
assert.deepEqual([await title(p5), asked5], ['Пополнение', '']);
// сервер отказал посреди движения: на экране ошибка, смахнуть её к старым данным нельзя
reply = { ok: false, error: 'Нет доступа' }; wait = 1500;
await p5.reload();
await p5.tap('[data-act=hist]');
await item(8, p5).tap();
const failed = p5.locator('text=Не загрузилось: Нет доступа');
await finger5.drag([100, 300], [200, 300], 5);
assert.equal(await p5.locator('.under').count(), 1);
await failed.waitFor();
assert.equal(await p5.locator('.under, body.swipe').count(), 0);
await finger5.up();
await p5.waitForTimeout(300);
await finger5.drag([100, 100], [300, 100], 5);
await finger5.up();
await p5.waitForTimeout(300);
assert.deepEqual([await p5.locator('.under, body.swipe').count(), await failed.count()], [0, 1]);
wait = 0;

// в Telegram «Назад» — его кнопка вверху, «‹» в шапке нет; тема Telegram тёмная, а телефона — светлая
const p3 = await (await browser.newContext({ viewport: { width: 375, height: 760 }, colorScheme: 'light', hasTouch: true })).newPage();
p3.on('pageerror', e => errors.push('p3 pageerror: ' + e.message));
await p3.route('https://telegram.org/**', r => r.fulfill({ contentType: 'text/javascript', body: `
  const nope = () => {};
  window.asks = 0;
  window.Telegram = { WebApp: { initData: 'x', colorScheme: 'dark', isVersionAtLeast: () => true, ready: nope, expand: nope, setHeaderColor: nope, setBackgroundColor: nope, onEvent: nope, showConfirm: (t, ok) => { asks++; answer = ok; },
    down: true, disableVerticalSwipes() { this.down = false; }, enableVerticalSwipes() { this.down = true; },
    BackButton: { on: false, show() { this.on = true; }, hide() { this.on = false; }, onClick(f) { this.press = f; } } } };` }));
const tgBack = () => p3.evaluate(() => Telegram.WebApp.BackButton.on), press = () => p3.evaluate(() => Telegram.WebApp.BackButton.press()), pullsDown = () => p3.evaluate(() => Telegram.WebApp.down);
await p3.goto(SITE + '/app/');
await p3.locator('#save').waitFor();
assert.equal(await p3.locator('input').first().evaluate(e => getComputedStyle(e).colorScheme), 'dark', 'поля — в теме Telegram');
assert.equal(await tgBack(), false);
await p3.click('[data-act=hist]');
await openItem(8, p3);
assert.deepEqual([await tgBack(), await pullsDown()], [true, false], 'в карточке Telegram не тянет окно вниз');
assert.equal(await p3.locator('.back').count(), 0);
await p3.click('[data-act=edit]');
await cal(p3).click();
await press(); // в карточку
await press(); // в раздел
assert.deepEqual([await p3.locator('.cal').count(), await cal(p3).count()], [0, 1], '«Назад» закрывает и календарь');
await openItem(8, p3);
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
// изменили — вопрос Telegram; пока он открыт, ни вторая «Назад», ни смахивание не работают
await p3.click('[data-act=edit]');
await p3.fill('input[data-k="amount"]', '301');
await p3.keyboard.press('Enter');
await press();
await press();
const tgFinger = await fingers(p3);
await tgFinger.drag([100, 300], [300, 300]);
assert.deepEqual([await p3.locator('.under').count(), await p3.evaluate(() => asks)], [0, 1]);
await tgFinger.up();
await p3.evaluate(() => answer(true));
await p3.locator('.stamp').waitFor();
await go('Статистика', p3);
assert.equal(await tgBack(), false, 'в статистике кнопки нет');
await go('Расход', p3);
assert.equal(await tgBack(), true);
// «Назад» Telegram, пока экран уезжает, не закрывает и следующий
await p3.click('[data-act=edit]');
await tgFinger.drag([100, 300], [300, 300]);
await tgFinger.up();
await press();
await p3.waitForTimeout(400); // экран уезжает 200 мс
assert.equal(await p3.locator('.stamp').innerText(), 'Расход #8');
await press();
assert.deepEqual([await tgBack(), await pullsDown()], [false, true]);
assert.match(await item(8, p3).innerText(), /300 THB/);

await browser.close();
site.close(); stub.close();
assert.deepEqual(errors, [], 'ошибки на странице');
console.log('page: all tests passed');
