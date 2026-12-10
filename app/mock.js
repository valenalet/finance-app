// Тестовый режим: страница без ?api= гоняет настоящий apps-script/*.js на подделках из tests/fakes.js.
// Таблица живёт в памяти вкладки браузера и пропадает при перезагрузке. ?empty — начать с пустой таблицы
(function () {
  'use strict';
  const FILES = ['Logic', 'Sheets', 'Main', 'Api', 'Bot', 'Telegram']; // все файлы apps-script/: в браузере папку не прочитать
  const ready = (async () => {
    await new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = '../tests/fakes.js';
      s.onload = ok;
      s.onerror = () => fail(new Error('Нет tests/fakes.js'));
      document.head.append(s);
    });
    const sources = await Promise.all(FILES.map(f => fetch('../apps-script/' + f + '.js', { cache: 'no-store' }).then(r => r.text())));
    const fake = window.Fakes.create();
    Object.assign(fake.props, { TELEGRAM_TOKEN: 'test', ALLOWED_USER_ID: '1', SPREADSHEET_ID: 'SHEET' });
    // каждый вызов — новый запуск скрипта, как запрос в Apps Script
    const load = () => window.Fakes.load(sources, fake.globals), version = load().API_VERSION;
    const run = req => load().apiRun_(Object.assign({ v: version }, req)); // v страницы, если есть, перекроет
    load().setupSheets_();
    if (!new URLSearchParams(location.search).has('empty')) demo(run);
    return run;
  })();

  // Несколько записей этого месяца, чтобы «История» и «Статистика» были не пустыми
  function demo(run) {
    const today = run({ action: 'load' }).today, yesterday = shiftIso_(today, -1);
    const save = (type, data) => run({ action: 'saveOp', type, data: Object.assign({ date: today, comment: '' }, data) });
    save('Перевод', { rub: 50000, usd: 580, fee: 300, date: yesterday });
    save('Снятие', { thb: 30000, usd: 966.38, atm: 250, markup: 5.5, op: 956.81, date: yesterday });
    save('Расход', { amount: 9500, cur: 'THB', source: 'Наличные', cat: 'Жильё', comment: 'Дача' });
    save('Расход', { amount: 266, cur: 'THB', source: 'Карта USD', charged: 7.99, cat: 'Продукты' });
    save('Расход', { amount: 350, cur: 'THB', source: 'Наличные', cat: 'Рестораны', comment: 'Ужин' });
    const id = save('Расход', { amount: 12, cur: 'USD', source: 'Карта USD', cat: 'Подписки', comment: 'Ошибся суммой' }).id;
    run({ action: 'cancelOp', id });
    run({ action: 'addDeposit', data: { name: 'Аренда квартиры', amount: 10000, cur: 'THB', date: yesterday } });
  }

  // Страница шлёт тот же запрос, что серверу, только без подписи: apiRun_ идёт мимо checkInit_
  window.MockApi = async req => {
    const run = await ready;
    await new Promise(ok => setTimeout(ok, 300)); // как сеть: видно, что кнопки гаснут на время запроса
    return JSON.parse(JSON.stringify(run(req)));
  };
})();
