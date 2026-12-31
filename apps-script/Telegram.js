// Вызов Telegram Bot API. Ошибка Telegram — в лог; возвращает result ответа.
function tg_(method, payload) {
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + prop_('TELEGRAM_TOKEN') + '/' + method, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(payload), muteHttpExceptions: true });
  const body = JSON.parse(res.getContentText());
  if (!body.ok) console.error('Telegram ' + method + ': ' + res.getContentText());
  return body.result;
}
