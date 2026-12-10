// Вызовы Telegram Bot API и клавиатуры.

const MENU = {
  expense: '💸 Добавить расход',
  transfer: '🔄 Пополнить карту',
  withdraw: '🏧 Снять наличные',
  regular: '📅 Постоянные расходы',
  stats: '📊 Статистика',
  deposits: '🔒 Залоги',
};

function req_(method, payload) {
  return { url: 'https://api.telegram.org/bot' + prop_('TELEGRAM_TOKEN') + '/' + method, method: 'post', contentType: 'application/json',
    payload: JSON.stringify(payload), muteHttpExceptions: true };
}
// Вызовы, результат которых не нужен (answerCallbackQuery, deleteMessage), уходят одним пакетом со следующим: одно ожидание сети вместо двух
const later_ = [];
function tgLater_(method, payload) { later_.push(req_(method, payload)); }
function flushTg_() { if (later_.length) fetchTg_(later_.splice(0)); }
// Сначала — накопленные записи в таблицу: бот не скажет «Записано», пока запись не прошла
function tg_(method, payload) { flushWrites_(); return fetchTg_(later_.splice(0).concat([req_(method, payload)])).pop(); }
// Запросы уходят параллельно; ошибки Telegram — в лог. Возвращает result каждого ответа.
function fetchTg_(reqs) {
  return UrlFetchApp.fetchAll(reqs).map((res, i) => {
    const body = JSON.parse(res.getContentText());
    if (!body.ok) console.error('Telegram ' + reqs[i].url.split('/').pop() + ': ' + res.getContentText());
    return body.result;
  });
}

function send_(text, keyboard, parseMode) {
  return tg_('sendMessage', { chat_id: prop_('ALLOWED_USER_ID'), text, reply_markup: keyboard, parse_mode: parseMode });
}

// Заменить текст сообщения с кнопками (после «отменить», смены валюты, листания статистики)
function edit_(messageId, text, keyboard, parseMode) {
  return tg_('editMessageText', { chat_id: prop_('ALLOWED_USER_ID'), message_id: messageId, text, reply_markup: keyboard, parse_mode: parseMode });
}

// Диалог живёт в одном сообщении-карточке: первое отправляется, дальше редактируется. Возвращает id карточки.
function card_(msgId, text, keyboard, parseMode) {
  if (msgId) { edit_(msgId, text, keyboard, parseMode); return msgId; }
  return (send_(text, keyboard, parseMode) || {}).message_id;
}

// Текст из таблицы или от пользователя внутри HTML-сообщения
function esc_(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function deleteMsg_(messageId) { tgLater_('deleteMessage', { chat_id: prop_('ALLOWED_USER_ID'), message_id: messageId }); }

// rows: [[[текст, callback_data], ...], ...]
function inline_(rows) {
  return { inline_keyboard: rows.map(r => r.map(([text, data]) => ({ text, callback_data: data }))) };
}

function menuKeyboard_() {
  return {
    keyboard: [[MENU.expense], [MENU.transfer, MENU.withdraw], [MENU.regular, MENU.stats], [MENU.deposits]].map(r => r.map(text => ({ text }))),
    resize_keyboard: true,
    is_persistent: true,
  };
}

// Строки кнопок для шага «Категория» (в inline_ оборачивает askStep_)
function categoryKeyboard_() {
  const rows = [];
  categories_().forEach((c, i) => {
    if (i % 2 === 0) rows.push([]);
    rows[rows.length - 1].push([catLabel_(c), 'a:' + i]);
  });
  rows.push([['➕ Новая категория', 'newcat']]);
  return rows;
}
