// node tests/bot.test.mjs — ответы бота в чате и меню таблицы («Настроить», «Сбросить нумерацию ID») на подделках Google
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import Fakes from './fakes.js';

const dir = new URL('../apps-script/', import.meta.url);
const sources = fs.readdirSync(dir).filter(f => f.endsWith('.js')).map(f => fs.readFileSync(new URL(f, dir), 'utf8'));
const fake = Fakes.create({ crypto, console: { error() {}, warn() {}, log() {} } });
Object.assign(fake.props, { TELEGRAM_TOKEN: 'T', ALLOWED_USER_ID: '1', SPREADSHEET_ID: 'SHEET', WEBAPP_URL: 'https://example.test/exec' });
const alerts = [];
const ui = {
  ButtonSet: {}, Button: { YES: 'yes', OK: 'ok' }, answer: 'yes', prompts: [],
  alert(...a) { alerts.push(a.join(' | ')); return this.answer; },
  prompt() { const text = this.prompts.shift() || ''; return { getSelectedButton: () => 'ok', getResponseText: () => text }; },
};
fake.globals.SpreadsheetApp.getUi = () => ui;
const run = () => Fakes.load(sources, fake.globals);
run().setupSheets_();

const secretOf = token => crypto.createHash('sha256').update(token).digest('hex').slice(0, 32);
const post = (update, s = secretOf('T')) => {
  fake.sent.length = 0;
  assert.equal(run().doPost({ parameter: { s }, postData: { contents: JSON.stringify(update) } }), undefined, 'Telegram ждёт пустой ответ');
  return fake.sent.slice();
};
const ops = () => fake.tab('Операции').slice(1);

// ---------- чат ----------
for (const text of ['/start', '/undo', '350 thb рестораны ужин', 'перевод 50000 580 ком 300', '💸 Добавить расход']) {
  const [m, ...rest] = post({ message: { from: { id: 1 }, text } });
  assert.equal(rest.length, 0, 'один ответ');
  assert.deepEqual([m.method, m.chat_id, m.reply_markup], ['sendMessage', 1, { remove_keyboard: true }], text);
  assert.match(m.text, /^В чате ничего не записывается, запускай приложение — .*«Финансы»/);
}
assert.equal(post({ message: { from: { id: 1 }, photo: [] } }).length, 1, 'сообщение без текста — тот же ответ');
for (const data of ['undo:1', 'del:1', 'a:cat:0']) {
  const [m, ...rest] = post({ callback_query: { id: 'q', from: { id: 1 }, data, message: { message_id: 5 } } });
  assert.equal(rest.length, 0);
  assert.deepEqual([m.method, m.callback_query_id], ['answerCallbackQuery', 'q'], 'старая кнопка не крутится и ничего не делает');
  assert.match(m.text, /запускай приложение/);
}
assert.equal(ops().length, 0, 'чат в таблицу не пишет');
assert.deepEqual(post({ message: { from: { id: 1 }, text: '/start' } }, 'wrong'), [], 'без верного секрета — молчим');
assert.deepEqual(post({ message: { from: { id: 2 }, text: '/start' } }), [], 'чужому не отвечаем');
assert.deepEqual(post({ edited_message: { from: { id: 1 } } }), [], 'незнакомое событие — без ответа и без падения');
const { fetch } = fake.globals.UrlFetchApp;
fake.globals.UrlFetchApp.fetch = () => { throw new Error('boom'); };
post({ message: { from: { id: 1 }, text: '/start' } }); // Telegram недоступен — ошибка в логе, а не падение
fake.globals.UrlFetchApp.fetch = fetch;

// ---------- «Сбросить нумерацию ID» ----------
const save = () => run().apiRun_({ v: run().API_VERSION, action: 'saveOp', type: 'Расход', data: { date: '2026-11-15', amount: 1, cur: 'THB', source: 'Наличные', cat: 'Продукты' } }).id;
assert.equal(save(), 1);
fake.props.LAST_OP_ID = '50';
ui.answer = 'no'; run().resetIds();
assert.equal(fake.props.LAST_OP_ID, '50', '«Нет» ничего не меняет');
ui.answer = 'yes'; run().resetIds();
assert.equal(fake.props.LAST_OP_ID, undefined);
assert.match(alerts.join('\n'), /получит #2/);
assert.equal(save(), 2, 'следующий ID — наибольший в таблице + 1');

// ---------- «Настроить» с новым токеном: webhook с секретом от него, команды, кнопка приложения; ID не меняется ----------
ui.prompts = ['NEW', '', ''];
fake.sent.length = 0;
run().setup();
const sent = method => fake.sent.find(m => m.method === method);
assert.equal(sent('setWebhook').url, 'https://example.test/exec?s=' + secretOf('NEW'));
assert.deepEqual(sent('setWebhook').allowed_updates, ['message', 'callback_query']);
assert.deepEqual(sent('setMyCommands').commands.map(c => c.command), ['start']);
const menu = sent('setChatMenuButton');
assert.deepEqual([menu.chat_id, menu.menu_button.type, menu.menu_button.web_app.url],
  [1, 'web_app', 'https://valenalet.github.io/finance-app/app/?api=https%3A%2F%2Fexample.test%2Fexec'], 'кнопка — в чате владельца, адрес API в ?api=');
assert.deepEqual([fake.props.TELEGRAM_TOKEN, fake.props.ALLOWED_USER_ID, fake.props.WEBAPP_URL], ['NEW', '1', 'https://example.test/exec']);
assert.match(alerts.pop(), /бот подключён/);

console.log('bot: all tests passed');
