# Финансы — Telegram-бот учёта денег (Apps Script + Google Sheets)

Личный бот для одного пользователя: расходы, пополнение USD-карты из RUB, снятие THB в банкомате, регулярные платежи, статистика.
Краткое описание — [README.md](README.md). Подробные сценарии чат-бота с примерами — `legacy/README.md`, исходное ТЗ — `goal.md` (оба только локально). Читай их, только если нужны детали сценариев.

**Идёт переделка в Telegram Mini App** — план и статус в [MINIAPP_PLAN.md](MINIAPP_PLAN.md), бэкап старой версии в [legacy/](legacy/BACKUP.md). Ниже описана текущая (чат-бот) версия.

## Файлы (`apps-script/`, ~1150 строк, общая глобальная область видимости, без import)

| Файл | Что внутри | Ключевые функции |
|---|---|---|
| `Main.js` | webhook, доступ, lock, дедуп, меню таблицы | `doPost`, `webhookSecret_`, `getState_/setState_`, `prop_`/`setProp_`, `today_`, `setup` (ключи, вкладки, `setWebhook` на `WEBAPP_URL?s=секрет`, `setMyCommands` из `COMMANDS`), `checkWebhook`, `resetIds` (меню таблицы) |
| `Telegram.js` | Bot API и клавиатуры | `tg_`, `tgLater_`/`flushTg_`, `send_`, `edit_`, `card_`, `deleteMsg_`, `inline_`, `menuKeyboard_`, `categoryKeyboard_`, `MENU` |
| `Sheets.js` | вкладки, чтение/запись строк, константы статусов | `readOps_/writeOp_/addOp_`, `readRegular_/writeRegular_`, `readDeposits_/writeDeposit_/addDeposit_`, `categories_`, `addCategoryRow_`, `catEmoji_`/`catLabel_` (эмодзи из колонки B «Категорий», только для показа), `setupSheets_`, `OP_KEYS`, `REG_KEYS`, `TYPE` |
| `Logic.js` | чистые функции, без сервисов Google | `parseExpense_` (+ `sourceOf_`, `cardCur_`, `convCur_`, `pairRate_`), `cap_`, `canon_`, `parseExchange_`, `parseDate_`, `calcTransfer_`, `calcWithdrawal_`, `cleanRate_`, `regularState_`, `fmt_` |
| `Bot.js` | все сценарии | см. ниже |

Суффикс `_` = приватная функция Apps Script (не видна в меню «Выполнить»).

## Bot.js — как устроено

- **Вход:** `onMessage_` (текст/кнопки меню/команды) и `onCallback_` (inline-кнопки).
- **Порядок:** во всех сценариях из меню первым шагом идёт `date` (data пустая); строки-шаблоны и исправления дату не спрашивают, если она есть.
- **Движок диалога:** `flow_(type)` возвращает массив шагов `{key, label, ask, kb?, optional?, skip?, empty?, when?(d), read(d, v, isButton)}`. `nextStep_` спрашивает первый применимый (`steps_`: `when` истинно или отсутствует) шаг, чьего `key` нет в `st.data`; удалять поле — через `forget_` (смена `cur`/`source` стирает `charged`); когда всё заполнено — `saveFlow_` (новая) или `applyEdit_` (если `st.editId`). Строка-шаблон предзаполняет `data` и ставит `confirm: true` → перед записью экран «Записать?».
- **Состояние диалога** — JSON в Script Property `STATE`: `{mode:'flow', flow, step, data, confirm, editId, backTo, asked, msgId}` | `{mode:'newcat', flowState}`.
- **callback_data:** `a:<шаг>:<значение|индекс категории>` ответ на шаг (в `kb` шагов пишется `a:<значение>`, ключ шага дописывает `askStep_`; ответ не на текущий `st.step` игнорируется — защита от двойного нажатия) · `newcat` · `ok`/`no`/`dfix`/`df:<key>` подтверждение черновика · `back` · `undo:<id>` → `del:<id>`/`keep` · `op:<id>` (показать запись) · `edit:<id>` → `ef:<id>:<key>` · `reg` (список платежей) · `pay:<id>` · `own`/`reask` (подсказка шага `own(data)`: «Своя дата», «Изменить» сумму платежа; назад — к вопросу) · `deps` · `stats:<yyyy-MM>` · `depnew` · `depret:<id>`. Кнопки `a`/`back`/`newcat`/`ok`/`no`/`dfix`/`df` принимаются только из карточки текущего диалога (`st.msgId`). Лимит Telegram — 64 байта.
- **Одна карточка:** `card_(msgId, …)` (Telegram.js) редактирует сообщение или отправляет новое; id карточки — `st.msgId`. Текстовые ответы на вопрос карточки удаляются (`deleteMsg_` в `onMessage_`). «Назад» — `backButton_`/`back_` по `st.asked` (реально заданные вопросы; с первого — `backTo`); «✖️ Отмена» (`CANCEL`, callback `abort`) — `abort_`.
- **Сохранение/правка:** `saveFlow_`, `syncFees_` (строки-комиссии), `applyEdit_`, `dataFromOp_` (обратно из строк в `data`; % наценки восстанавливается из суммы), `cancelOp_`, `deleteOp_`, `undoLast_`.
- **Платежи:** заготовки (без статуса). `regularList_` — платежи месяца по плановому дню; неежемесячные скрыты, пока не пора платить (`regularState_` по последнему месяцу оплаты: активный расход «Операций» с комментарием = название платежа). `showRegular_` (эмодзи категории в начале строки, кнопки-номера по 5 в ряд + отмена), `startPayment_` (`pay:<id>` → расход-диалог с `backTo:'reg'` и data `{cat, cur, comment: название, plan}`: дата → сумма («Менять сумму?» при плане) → чем платил). В заготовки бот пишет только ID для строк без него.
- **Залоги:** поток `FLOW_DEPOSIT` в `flow_` (name → amount → cur → date «Когда внёс»; `returnedAt` ставит `returnDeposit_`), сохраняет `saveFlow_` во вкладку «Залоги» (не в «Операции»); `showDeposits_` (список + `depret:<id>`/`depnew`), `returnDeposit_`. В `showStats_` залог — расход месяца `date` (псевдокатегория «🔒 Залоги»), возврат по `returnedAt` — справкой в `moves`.
- **Статистика:** `showStats_` — суммы по валютам без пересчёта (порядок валют THB, USD, RUB): категории в порядке вкладки «Категории», «Итого», затем возвраты залогов, пополнения, снятия.

## Данные (таблица)

Вкладки: `Операции`, `Регулярные платежи`, `Залоги`, `Категории`. Таблица — через Sheets API (расширенный сервис `Sheets` в `appsscript.json`). Чтение — `tab_`: все вкладки одним `batchGet`, даты приходят числом дней с 30.12.1899 → `isoOf_`. Запись — очередь `pending_` (`writeRow_`, `addCategoryRow_`), её отправляет `flushWrites_` перед любым `tg_` и в конце `doPost`: изменения строк — одним `Values.batchUpdate`, новые строки — одним `Values.append` на вкладку ровно под последней строкой с данными; `USER_ENTERED`, `Date` уходит текстом `yyyy-MM-dd[ HH:mm:ss]` (`dateText_`). Удаление — `deleteOpRows_`: одним `Spreadsheets.batchUpdate` (`deleteDimension`). `SpreadsheetApp` — только «Настроить» и дописывание пропавшего заголовка. Колонки ищутся **по заголовку** (`colsOf_`, первая строка из `tab_`): `OP_KEYS[i]` ↔ `SHEETS.ops.header[i]`, то же для `REG_KEYS`. Порядок в таблице любой; пропавший заголовок дописывается справа. `writeRow_` пишет в существующую строку только свои колонки (соседние — одним куском, строку заранее не читает): чужие колонки и формулы в них не трогаются.
- `ops`: `id, date, type(Расход|Перевод|Снятие), cat, amount, cur, got, gotCur, rate, comment, parent, status(Активна|Отменена), created, source(Карта USD|Карта RUB|Карта THB|Наличные; старое «карта»), charged, pair`. У расхода картой в другой валюте (`convCur_`) — `charged` (сколько списано в валюте карты), `rate` и `pair` (крупное/мелкое, `pairRate_`, например `THB/USD`); заполняет `expenseFields_`. Если `charged` вписали вручную, `readOps_` досчитывает `rate`/`pair`.
- Значения-перечисления (`TYPE`, статусы, `SOURCES`, `PERIOD_MONTHS`, `FEE`) пишутся с большой буквы; `readOps_`/`readRegular_` приводят прочитанное к ним через `canon_` (регистр не важен). Комментарий при записи — `cap_`.
- Перевод: `amount` RUB → `got` USD. Снятие: `amount` USD (всего списано) → `got` THB, `rate` эффективный.
- Комиссии — отдельные строки `расход/Комиссии` с `parent = id` операции; конкретная комиссия опознаётся по тексту `comment` из константы `FEE` (Bot.js).

## Инварианты — не ломать

- `doPost` ничего не возвращает (ContentService даёт 302, Telegram ждёт 2xx).
- Отмена = `status: отменена`, исправление переписывает ту же строку с тем же `id`. Физически строки стирает только `deleteOp_` (кнопка `del:<id>` под отменённой записью) — операцию и все её комиссии.
- Новая колонка — добавить заголовок в `SHEETS.*.header` и ключ в `*_KEYS` на тот же индекс; в таблице она появится сама. Переименование заголовка в коде = новая пустая колонка (старые данные останутся под старым заголовком).
- Тексты `FEE.*` — ключи поиска комиссий в уже записанных строках; меняешь текст → старые комиссии перестанут находиться.
- Вся обработка — под `LockService` в `doPost`; `addOp_` берёт `max(колонка ID, LAST_OP_ID)+1` (Script Property — чтобы ID удалённых не переиспользовались) и полагается на этот лок.
- Кэши на один запуск скрипта (= один запрос Telegram): `tabs_` (`tab_`: значения всех вкладок одним `Sheets.Spreadsheets.Values.batchGet`; `writeRow_`/`addCategoryRow_`/`deleteOpRows_` сразу правят его), `ops_` (`readOps_`; `addOp_` дописывает, `deleteOpRows_` сбрасывает), `props_` (`prop_`; сбрасывается сразу после лока — иначе `STATE` устареет и двойное нажатие запишет дубль), `sheets_`, `cols_`. `pending_` — очередь записей (см. «Данные»). Писать в таблицу — только через `writeRow_`/`addCategoryRow_`/`deleteOpRows_`: они держат кэш и очередь согласованными.
- `answerCallbackQuery` и `deleteMessage` идут через `tgLater_`: уходят пачкой (`UrlFetchApp.fetchAll`) со следующим `tg_` или в `flushTg_` в конце `doPost`.
- Часовой пояс `Asia/Bangkok` — в `Main.js` (`TZ`), `appsscript.json` и у таблицы (`setupSheets_`); все три должны совпадать: `toDate_` пишет полночь в поясе скрипта, а `isoOf_` читает из API дату числом дней в поясе таблицы.

## Где менять, если…

- **Новое поле/шаг** существующего сценария: `flow_` → `previewText_` → `showOp_` → `dataFromOp_` → `applyEdit_`/`exchangeFields_`.
- **Новый сценарий:** `MENU` + `menuKeyboard_` (Telegram.js), маршрут в `onMessage_`, `TYPE` (Sheets.js), `flow_`, `saveFlow_`, `showOp_`, `dataFromOp_`.
- **Парсинг строк:** `Logic.js` (`CURRENCY_WORDS`, `FEE_LABELS`, `tokenize_`) + ключевые слова `KEYWORD` в Bot.js.

## Команды (из этой папки)

```sh
node tests/logic.test.mjs && node tests/bot.smoke.mjs   # парсер + все сценарии на заглушках
npx @google/clasp push -f
set -a; . ./.env; set +a   # DEPLOYMENT_ID — номер публикации
npx @google/clasp update-deployment "$DEPLOYMENT_ID" -d "что поменялось"
```

- `create-deployment` не использовать — сменится адрес webhook (тогда «Настроить» с новым адресом и новый `DEPLOYMENT_ID` в `.env`).
- Новый `.js` файл добавь в список загрузки в `tests/bot.smoke.mjs` (`['Logic', 'Main', 'Telegram', 'Sheets', 'Bot']`).
- В smoke-тесте ожидаемый `Error: boom` в выводе — это проверка обработки ошибок, не падение.
- Стенд сбрасывает кэши уровня файла перед каждым запросом (`freshRun` в `tests/bot.smoke.mjs`), как в Apps Script. Новый кэш — добавь туда.

## Секреты

`.env` (`TG_TOKEN`, `TG_USER_ID`, `WEBAPP_URL`, `DEPLOYMENT_ID`, `SPREADSHEET_ID`, `GOOGLE_APPLICATION_CREDENTIALS`) и `private_service_account.json` — не выводить содержимое. В рантайме секреты лежат в Script Properties (`TELEGRAM_TOKEN`, `ALLOWED_USER_ID`, `WEBAPP_URL`, `SPREADSHEET_ID`).

**Репозиторий публичный** (github.com/valenalet/finance-app): ID таблицы, скрипта, публикации, Telegram ID и личные подробности в файлы под git не писать — они в `.env` и `.clasp.json`. Не попадают в git (`.gitignore`): `.env`, `private_service_account.json`, `.clasp.json`, `goal.md`, `MINIAPP_PLAN.md`, `legacy/`.
