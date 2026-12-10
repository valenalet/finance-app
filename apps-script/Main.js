// Точка входа: webhook Telegram, API приложения (Api.js) и меню настройки в таблице.
// Script Properties: TELEGRAM_TOKEN, ALLOWED_USER_ID, WEBAPP_URL, SPREADSHEET_ID (задаются через меню «🤖 Бот → Настроить»), STATE, LAST_OP_ID (служебные).

const TZ = 'Asia/Bangkok';
// Страница приложения (GitHub Pages); адрес API она получает в ?api= из кнопки меню, которую ставит «Настроить»
const PAGE_URL = 'https://valenalet.github.io/finance-app/app/';
const COMMANDS = [
  { command: 'start', description: 'Меню' },
  { command: 'undo', description: 'Отменить последнюю запись' },
  { command: 'help', description: 'Примеры сообщений' },
];

// Один адрес публикации на двоих: webhook Telegram всегда приходит с ?s=<секрет>, приложение — без него.
// Telegram ничего не возвращаем: ответ ContentService уходит редиректом 302, а пустой ответ — это 200, который ждёт Telegram.
function doPost(e) {
  if (!e || !e.parameter || e.parameter.s === undefined) return apiPost_(e);
  telegramPost_(e);
}

function telegramPost_(e) {
  try {
    if (!prop_('TELEGRAM_TOKEN') || !e || !e.postData || e.parameter.s !== webhookSecret_()) {
      console.warn('Отклонён запрос без верного секрета');
      return;
    }
    const update = JSON.parse(e.postData.contents);
    const from = (update.message || update.callback_query || {}).from;
    if (!from || String(from.id) !== prop_('ALLOWED_USER_ID')) {
      console.warn('Чужой пользователь', from && from.id);
      return;
    }
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    props_ = null; // пока ждали очередь, предыдущий запрос мог поменять STATE — перечитываем настройки
    try {
      const cache = CacheService.getScriptCache();
      if (cache.get('u' + update.update_id)) return; // Telegram повторил доставку — уже обработано
      cache.put('u' + update.update_id, '1', 21600);
      if (update.callback_query) onCallback_(update.callback_query);
      else if (update.message) onMessage_(update.message);
    } finally {
      try { flushWrites_(); flushTg_(); } finally { lock.releaseLock(); }
    }
  } catch (err) {
    console.error(err && err.stack || err);
    try { send_('⚠️ Ошибка: ' + err.message + '\nПроверь вкладку «Операции» — запись могла не сохраниться.'); } catch (_) { /* уже залогировано */ }
  }
}

function doGet() { return HtmlService.createHtmlOutput('ok'); }

// Секрет в адресе webhook, чтобы чужой не мог прислать поддельное сообщение от твоего ID.
// Выводится из токена, поэтому его не нужно хранить отдельно: sha256(token), первые 32 hex-символа.
function webhookSecret_() {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, prop_('TELEGRAM_TOKEN'))
    .map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('').slice(0, 32);
}

// Script Properties читаются одним вызовом за запрос
let props_;
function prop_(key) { return (props_ = props_ || PropertiesService.getScriptProperties().getProperties())[key] || null; }
function setProp_(key, value) { PropertiesService.getScriptProperties().setProperty(key, value); if (props_) props_[key] = value; }
function getState_() { return JSON.parse(prop_('STATE') || '{}'); }
function setState_(s) { setProp_('STATE', JSON.stringify(s || {})); }
function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }

function onOpen() {
  SpreadsheetApp.getUi().createMenu('🤖 Бот')
    .addItem('Настроить (токен, ID, вкладки)', 'setup')
    .addItem('Проверить webhook', 'checkWebhook')
    .addItem('Сбросить нумерацию ID', 'resetIds')
    .addToUi();
}

// Ключи, вкладки, webhook с секретом от текущего токена и команды бота: чтобы сменить бота, достаточно вставить новый токен
function setup() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  // WEBAPP_URL — адрес публикации (update-deployment его не меняет), на него направляется webhook; в коде его нет, код публичный
  [['Токен Telegram-бота от @BotFather', 'TELEGRAM_TOKEN'], ['Твой Telegram user ID', 'ALLOWED_USER_ID'],
    ['Адрес веб-приложения: Развернуть → Управление развертываниями, …/exec', 'WEBAPP_URL']].forEach(([title, key]) => {
    const r = ui.prompt(title, props.getProperty(key) ? 'Уже задан. Оставь пустым, чтобы не менять.' : '', ui.ButtonSet.OK_CANCEL);
    if (r.getSelectedButton() === ui.Button.OK && r.getResponseText().trim()) setProp_(key, r.getResponseText().trim());
  });
  setProp_('SPREADSHEET_ID', SpreadsheetApp.getActive().getId());
  setupSheets_();
  const hooked = tg_('setWebhook', { url: prop_('WEBAPP_URL') + '?s=' + webhookSecret_(), allowed_updates: ['message', 'callback_query'] });
  if (hooked) {
    tg_('setMyCommands', { commands: COMMANDS });
    // Кнопка приложения — только в чате владельца: чужим её не видно
    tg_('setChatMenuButton', { chat_id: Number(prop_('ALLOWED_USER_ID')), menu_button: { type: 'web_app', text: 'Финансы',
      web_app: { url: PAGE_URL + '?api=' + encodeURIComponent(prop_('WEBAPP_URL')) } } });
  }
  ui.alert(hooked ? 'Готово: ключи сохранены, вкладки на месте, бот подключён, кнопка «Финансы» в меню. Напиши ему /start.'
    : 'Ключи сохранены, но Telegram не принял токен. Проверь его и запусти «Настроить» ещё раз.');
}

function checkWebhook() {
  SpreadsheetApp.getUi().alert(JSON.stringify(tg_('getWebhookInfo', {}), null, 2));
}

// Забывает последний выданный ID (LAST_OP_ID): следующий = наибольший во вкладке «Операции» + 1, с 1 — если вкладка пуста
function resetIds() {
  const ui = SpreadsheetApp.getUi();
  const next = readOps_().reduce((m, o) => Math.max(m, Number(o.id) || 0), 0) + 1;
  flushWrites_(); // readOps_ мог досчитать курсы
  const answer = ui.alert('Сбросить нумерацию ID?', 'Следующая запись получит #' + next + '.\n\n' +
    'Не нажимай кнопки под старыми сообщениями бота в чате: их номера могут совпасть с новыми записями.', ui.ButtonSet.YES_NO);
  if (answer !== ui.Button.YES) return;
  PropertiesService.getScriptProperties().deleteProperty('LAST_OP_ID');
  ui.alert('Готово: следующая запись получит #' + next + '.');
}
