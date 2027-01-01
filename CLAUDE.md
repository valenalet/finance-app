# Финансы — учёт денег в Telegram Mini App (Apps Script + Google Sheets)

Личное приложение для одного пользователя: расходы, пополнение USD-карты из RUB, снятие THB в банкомате, регулярные платежи, статистика.
Краткое описание — [README.md](README.md). Записи делаются только в приложении; бот в чате отвечает одной подсказкой, где оно. Старый чат-бот с пошаговым диалогом: без приложения — тег `chatbot-v54`, последняя версия рядом с приложением — коммит `8af7256`. Откат сервера на тег отключит приложение.

## Файлы (`apps-script/`, общая глобальная область видимости, без import)

| Файл | Что внутри | Ключевые функции |
|---|---|---|
| `Main.js` | вход: webhook Telegram и API, доступ, меню таблицы | `doPost` (с `?s=` — `telegramPost_`, без — `apiPost_`), `telegramPost_` (на любое сообщение — `START_TEXT`), `webhookSecret_`, `prop_`/`setProp_`, `today_`, `setup` (ключи, вкладки, `setWebhook` на `WEBAPP_URL?s=секрет`, `setMyCommands` из `COMMANDS`, `setChatMenuButton` — кнопка «Финансы» на `PAGE_URL?api=WEBAPP_URL` в чате владельца), `checkWebhook`, `resetIds` (меню таблицы) |
| `Telegram.js` | Bot API | `tg_` |
| `Sheets.js` | вкладки, чтение/запись строк, константы статусов | `readOps_/writeOp_/addOp_`, `readRegular_/writeRegular_/addRegular_`, `deleteRows_` (удаление строк вкладки), `readDeposits_/writeDeposit_/addDeposit_`, `items_`/`names_` (списки формы: вкладки «Категории», «Валюты», «Чем платил», ключи `LIST_KEYS`), `categories_`, `setupSheets_`, `OP_KEYS`, `REG_KEYS`, `TYPE` |
| `Logic.js` | чистые функции и константы `SOURCES`, `CURRENCIES` (начальные списки), без сервисов Google; грузится и страницей | `cardCur_`, `convCur_`, `pairRate_`, `cap_`, `canon_`, `calcTransfer_`, `calcWithdrawal_`, `cleanRate_`, `fmt_`; разбор строки `parseExpense_`, `parseExchange_`, `parseDate_` — пока никем не вызывается, оставлен для быстрого ввода в приложении |
| `Api.js` | API приложения и запись операций | `apiPost_` (JSON-ответ), `checkInit_` (подпись initData), `apiRun_` (версия `API_VERSION`, лок, действие из `API`), `apiLoad_` (`recent` — до `RECENT` последних записей каждого типа), `opView_`, `statsData_`, проверка формы `formData_`/`depositData_` (`inList_` — значение из списка таблицы); списки формы `LISTS`, `saveItem_` (новый пункт или правка; переименование переписывает записи из `refs`), `removeItem_`, `keep_` (THB/USD/RUB и «Комиссии» — только эмодзи); запись: `storeOp_` (новая или правка), `markCancelled_`, `eraseOp_`, `returnDepositRow_`, `syncFees_`, `expenseFields_`, `exchangeFields_`, `dataFromOp_` (обратно из строк; % наценки восстанавливается из суммы), `ensureRegular_` (новый платёж из расхода, `saveOp` с `newRegular` = название), `regularName_`, `saveRegular`/`removeRegular` (правка и удаление заготовки), `FEE` |

Страница приложения — `app/` (GitHub Pages раздаёт корень репозитория, поэтому она грузит `../apps-script/Logic.js`, второй копии нет):

| Файл | Что внутри |
|---|---|
| `app/index.html` | разметка и стили; цвета из темы Telegram (`--tg-theme-*`) с запасными для браузера |
| `app/app.js` | состояние `S`, `api` (POST текстом, чтение повторяется, запись нет), кнопки нижнего меню и значки — `TABS` (разделы — типы записей, `S.kind`, и `stats`, `S.tab`; `icon`), экраны `formHtml` (дата — `dateRow`: месяц и год выбранного дня, справа «сегодня» или «вчера», ниже кнопка календаря и шесть дней; календарь — окно поверх формы, `S.cal` — открытый месяц, открывает, листает и закрывает `calendar`; списки — `chips`: открыты целиком, у платежей три ряда и прокрутка внутри (`.roll`); «Чем платил», категории и платежи после выбора сворачиваются до одной плитки и круглой стрелки рядом, открытые — ключи `S.open`; нажатие на выбранное, кроме даты, сбрасывает выбор; знаки THB, USD, RUB — линиями в `CUR`; «Вид» — `kindHtml`, что подставляет и убирает платёж — `pay`; под формой — «История» раздела, `histHtml`: `recent` этого типа, у «Залога» — возвращённые)/`viewHtml` (карточка расхода из истории, `S.view`; с неё карандаш открывает форму, корзина отменяет или удаляет; пополнение и снятие открываются сразу в форме)/`statsHtml`, «Назад» из карточки и формы расхода — `BB` (кнопка Telegram) или «‹» (`BACK`), из них же и из правки пополнения и снятия — смахивание вправо (`lift`/`release`: под экраном второй `<main>` с предыдущим); оба — через `ACT.back`, изменённую форму (`changed`) он закрывает после вопроса; подсказки `calcText` (курс, комиссии — функциями Logic.js), действия `ACT`; ввод в поле не перерисовывает форму (`refresh`); открывается с последним ответом `load` из `localStorage` (`cached`/`keep`), пока идёт свежий — `S.stale`: дата и кнопки записи (`STALE`) неактивны |
| `app/mock.js` | тестовый режим без `?api=`: `apiRun_` настоящих `apps-script/*.js` (список `FILES`) на `tests/fakes.js`, примерные записи (`?empty` — без них) |

Суффикс `_` = приватная функция Apps Script (не видна в меню «Выполнить»).

## Данные (таблица)

Вкладки: `Операции`, `Регулярные платежи`, `Залоги`, `Категории`, `Валюты`, `Чем платил` (`tab_` читает все из `SHEETS` одним запросом: нет вкладки — падает любой запрос, создаёт её «Настроить»). Таблица — через Sheets API (расширенный сервис `Sheets` в `appsscript.json`). Чтение — `tab_`: все вкладки одним `batchGet`, даты приходят числом дней с 30.12.1899 → `isoOf_`. Запись — очередь `pending_` (`writeRow_`), её отправляет `flushWrites_` в конце `apiRun_`: изменения строк — одним `Values.batchUpdate`, новые строки — одним `Values.append` на вкладку ровно под последней строкой с данными; `USER_ENTERED`, `Date` уходит текстом `yyyy-MM-dd[ HH:mm:ss]` (`dateText_`). Удаление — `deleteRows_`: одним `Spreadsheets.batchUpdate` (`deleteDimension`). `SpreadsheetApp` — только «Настроить» и дописывание пропавшего заголовка. Колонки ищутся **по заголовку** (`colsOf_`, первая строка из `tab_`): `OP_KEYS[i]` ↔ `SHEETS.ops.header[i]`, то же для `REG_KEYS`. Порядок в таблице любой; пропавший заголовок дописывается справа. `writeRow_` пишет в существующую строку только свои колонки (соседние — одним куском, строку заранее не читает): чужие колонки и формулы в них не трогаются.
- `ops`: `id, date, type(Расход|Перевод|Снятие), cat, amount, cur, got, gotCur, rate, comment, parent, status(Активна|Отменена), created, source(Карта USD|Карта RUB|Карта THB|Наличные; старое «карта»), charged, pair`. У расхода картой в другой валюте (`convCur_`) — `charged` (сколько списано в валюте карты), `rate` и `pair` (крупное/мелкое, `pairRate_`, например `THB/USD`); заполняет `expenseFields_`. Если `charged` вписали вручную, `readOps_` досчитывает `rate`/`pair`.
- Значения-перечисления (`TYPE`, статусы, `PERIODS`, `FEE`) пишутся с большой буквы; `readOps_`/`readRegular_` приводят прочитанное к ним через `canon_` (регистр не важен), способ оплаты — к вкладке «Чем платил». Комментарий при записи — `cap_`.
- Перевод: `amount` RUB → `got` USD. Снятие: `amount` USD (всего списано) → `got` THB, `rate` эффективный.
- Регулярные платежи — заготовки расхода без отметки об оплате, порядок — по плановому дню. Залог — не операция: своя вкладка; в `statsData_` он расход месяца `date` (псевдокатегория «🔒 Залоги»), возврат по `returnedAt` — справкой.
- Комиссии — отдельные строки `расход/Комиссии` с `parent = id` операции; конкретная комиссия опознаётся по тексту `comment` из константы `FEE` (Api.js).

## Инварианты — не ломать

- Webhook Telegram (`telegramPost_`) ничего не возвращает (ContentService даёт 302, Telegram ждёт 2xx). API отвечает `ContentService` JSON `{ok, result|error}` — браузер проходит 302 сам.
- API: подпись `checkInit_` и `ALLOWED_USER_ID` до любого действия; всё, что пришло со страницы, проверяет `formData_`/`depositData_` — странице не верим. Поменял формат запроса или ответа — увеличь `API_VERSION` и `V` в `app/app.js`.
- Отмена = `status: отменена`, исправление переписывает ту же строку с тем же `id`. Физически строки «Операций» стирает только `eraseOp_` (`deleteOp`, только отменённую) — операцию и все её комиссии. Строку «Регулярных платежей» стирает `removeRegular`, пункт списка — `removeItem_`; записи с ними остаются.
- Новая колонка — добавить заголовок в `SHEETS.*.header` и ключ в `*_KEYS` на тот же индекс; в таблице она появится сама. Переименование заголовка в коде = новая пустая колонка (старые данные останутся под старым заголовком).
- Тексты `FEE.*` — ключи поиска комиссий в уже записанных строках; меняешь текст → старые комиссии перестанут находиться.
- Всё, что читает и пишет таблицу по запросу, — под `LockService` (`apiRun_`); `telegramPost_` таблицу не трогает. `addOp_` берёт `max(колонка ID, LAST_OP_ID)+1` (Script Property — чтобы ID удалённых не переиспользовались) и полагается на этот лок.
- Кэши на один запуск скрипта (= один запрос): `tabs_` (`tab_`: значения всех вкладок одним `Sheets.Spreadsheets.Values.batchGet`; `writeRow_`/`deleteRows_` сразу правят его), `ops_` (`readOps_`; `addOp_` дописывает, `deleteRows_('ops')` сбрасывает), `props_` (`prop_`; сбрасывается сразу после лока — иначе `LAST_OP_ID` устареет и две записи получат один ID), `sheets_`, `cols_`. `pending_` — очередь записей (см. «Данные»). Писать в таблицу — только через `writeRow_`/`deleteRows_`: они держат кэш и очередь согласованными.
- Часовой пояс `Asia/Bangkok` — в `Main.js` (`TZ`), `appsscript.json` и у таблицы (`setupSheets_`); все три должны совпадать: `toDate_` пишет полночь в поясе скрипта, а `isoOf_` читает из API дату числом дней в поясе таблицы.

## Где менять, если…

- **Новое поле** записи: `formHtml` (app.js) → `formData_` → `expenseFields_`/`exchangeFields_` → `dataFromOp_` → `opView_` → `viewHtml` (расход, app.js).
- **Новый тип записи:** `TYPE` (Sheets.js), `formData_`, `storeOp_`, `dataFromOp_`, `statsData_`, экраны в `app/app.js`.

## Команды (из этой папки)

```sh
node tests/logic.test.mjs && node tests/bot.test.mjs && node tests/api.test.mjs   # расчёты, ответы бота и «Настроить», API приложения
node tests/page.e2e.mjs   # страница в Chrome без окна (один раз npm i — playwright-core); SHOTS=<папка> — снимки экранов
npx @google/clasp push -f
set -a; . ./.env; set +a   # DEPLOYMENT_ID — номер публикации
npx @google/clasp update-deployment "$DEPLOYMENT_ID" -d "что поменялось"
```

- Поменял `COMMANDS` — после `update-deployment` нажми в таблице «🤖 Бот → Настроить», поля оставь пустыми: список команд уходит в Telegram только оттуда. Перед этим проверь, что `WEBAPP_URL` в Script Properties — адрес `…/exec`: на него «Настроить» направит webhook и кнопку.
- `create-deployment` не использовать — сменится адрес webhook (тогда «Настроить» с новым адресом и новый `DEPLOYMENT_ID` в `.env`).
- Страница без Telegram: `python3 -m http.server` в корне, `http://localhost:8000/app/` — тестовый режим.
- Поменял `app/` или `Logic.js` — увеличь `?v=` у скриптов в `app/index.html`, иначе Telegram покажет старое из кэша.
- Новый `.js` файл в `apps-script/` добавь в `FILES` в `app/mock.js`; тесты берут все файлы папки сами. На верхнем уровне файлы ссылаются только на свои константы и функции — порядок загрузки не важен.
- `tests/fakes.js` — подделки Google для `api.test.mjs`, `bot.test.mjs` и тестового режима страницы: каждый запрос — новый `Fakes.load` (кэши файлов пустые, как в Apps Script).

## Секреты

`.env` (`TG_TOKEN`, `TG_USER_ID`, `WEBAPP_URL`, `DEPLOYMENT_ID`, `SPREADSHEET_ID`, `GOOGLE_APPLICATION_CREDENTIALS`) и `private_service_account.json` — не выводить содержимое. В рантайме секреты лежат в Script Properties (`TELEGRAM_TOKEN`, `ALLOWED_USER_ID`, `WEBAPP_URL`, `SPREADSHEET_ID`).

**Репозиторий публичный** (github.com/valenalet/finance-app): ID таблицы, скрипта, публикации, Telegram ID и личные подробности в файлы под git не писать — они в `.env` и `.clasp.json`. Не попадают в git (`.gitignore`): `.env`, `private_service_account.json`, `.clasp.json`, `goal.md`, `MINIAPP_PLAN.md`, `legacy/`.
