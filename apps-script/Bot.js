// Сценарии бота. Кнопка меню запускает пошаговый диалог; строка-шаблон («350 рестораны ужин») заполняет шаги сразу,
// и бот спрашивает только то, чего не хватает.

// Ключи — значения TYPE (Sheets.js): по ним KEYWORD[type] находит слово-метку строки
const KEYWORD = { 'Перевод': /^(перевод|пополн)\S*\s*/i, 'Снятие': /^(снял|снятие|снять|банкомат|atm|атм)\S*\s*/i };
// Комментарии строк-комиссий: по ним комиссия находится при исправлении операции
const FEE = { transfer: 'Комиссия за перевод', atm: 'Access fee банкомата', markup: 'Наценка курса банкомата', bank: 'Комиссия банка' };
// Значения колонки «Способ оплаты» (кнопки шага «Чем платил?»); старое значение «карта» показывается как «💳 Карта»
const SOURCES = ['Карта USD', 'Карта RUB', 'Карта THB', 'Наличные'];
function sourceLabel_(s) { return (norm_(s) === 'наличные' ? '💵 ' : '💳 ') + cap_(s); }
function sourceText_(s) { return s ? ' · ' + sourceLabel_(s) : ''; }

// «списано 7,99 USD · курс 33,29 THB/USD» — у расхода картой в другой валюте; '' если списание неизвестно
function chargedText_(d) {
  const c = convCur_(d);
  if (!c || !(Number(d.charged) > 0)) return '';
  const r = pairRate_(Number(d.amount), d.cur, Number(d.charged), c);
  return 'списано ' + fmt_(d.charged) + ' ' + c + ' · курс ' + fmt_(r.rate) + ' ' + r.label;
}

// Залог — не операция: пишется во вкладку «Залоги»; в статистике — отдельной строкой «🔒 Залоги»
const FLOW_DEPOSIT = 'Залог';

// Пример в блоке кода: Telegram копирует его по нажатию, «скопируй» — подпись над блоком. Только в сообщениях с parse_mode HTML.
// Кнопка «✖️ Отмена» в каждом вопросе сценария: прерывает диалог, карточка становится «✖️ Прервано»
const CANCEL = ['✖️ Отмена', 'abort'];
function abort_(st, msgId) {
  if ((st.msgId || (st.flowState || {}).msgId) === msgId) setState_({}); // карточка текущего диалога — сбрасываем его
  if (msgId) edit_(msgId, '✖️ Прервано');
}

function copy_(example) { return '<pre><code class="language-скопируй">' + example + '</code></pre>'; }

const START_TEXT = 'Нажми кнопку меню внизу — бот спросит всё по шагам.';

function help_() {
  return '💸 Расход\n' + copy_('350 thb рестораны ужин') + '\n\n🔄 Пополнение карты\n' + copy_('перевод 50000 580 ком 300') +
    '\n\n🏧 Снятие наличных\n' + copy_('снял 30000 966.38 атм 250') + '\n\n↩️ /undo — отменить последнюю запись';
}

function onMessage_(msg) {
  const text = (msg.text || '').trim();
  if (!text) return send_('Понимаю только текст. /help — подсказка.');
  if (text === '/start') { setState_({}); return send_(START_TEXT, menuKeyboard_(), 'HTML'); }
  if (text === '/help') { setState_({}); return send_(help_(), menuKeyboard_(), 'HTML'); }
  if (text === '/undo') { setState_({}); return undoLast_(); }
  if (/^отмена$/i.test(text)) { const st = getState_(); abort_(st, st.msgId || (st.flowState || {}).msgId); return send_('Ок, прервал.', menuKeyboard_()); }
  // Кнопка меню — пошаговый диалог с пустыми данными: первым вопросом идёт дата
  if (text === MENU.expense) return nextStep_({ mode: 'flow', flow: TYPE.expense, data: {} });
  if (text === MENU.transfer) return nextStep_({ mode: 'flow', flow: TYPE.transfer, data: {} });
  if (text === MENU.withdraw) return nextStep_({ mode: 'flow', flow: TYPE.withdraw, data: {} });
  if (text === MENU.regular) { setState_({}); return showRegular_(); }
  if (text === MENU.stats) { setState_({}); return showStats_(today_().slice(0, 7)); }
  if (text === MENU.deposits) { setState_({}); return showDeposits_(); }

  const st = getState_();
  const inFlow = st.mode === 'flow' && st.step !== 'confirm'; // на «Записать?» новая строка — новый черновик
  // Ответ на вопрос карточки удаляем, чтобы диалог оставался одним сообщением
  if (inFlow || st.mode === 'newcat') deleteMsg_(msg.message_id);
  if (st.mode === 'newcat') return addCategory_(text, st.flowState);
  if (inFlow) return answer_(st, text, false);
  if (KEYWORD[TYPE.transfer].test(text)) return exchangeLine_(TYPE.transfer, text);
  if (KEYWORD[TYPE.withdraw].test(text)) return exchangeLine_(TYPE.withdraw, text);
  return expenseLine_(text);
}

function onCallback_(cq) {
  tgLater_('answerCallbackQuery', { callback_query_id: cq.id });
  const [action, a, b] = String(cq.data).split(':');
  const msgId = cq.message && cq.message.message_id;
  if (action === 'abort') return abort_(getState_(), msgId);
  if (['a', 'back', 'newcat', 'ok', 'no', 'dfix', 'df', 'own', 'reask'].indexOf(action) >= 0) {
    const st = getState_();
    // кнопка из карточки, диалог которой закончен или заменён новым
    if (st.mode !== 'flow' || st.msgId !== msgId) return send_('Эта кнопка устарела.');
    // a:<шаг>:<значение>. Нажатие из прошлого вопроса той же карточки (Telegram ещё не обновил кнопки) — молча пропускаем
    if (action === 'a') return a === st.step ? answer_(st, b || '', true) : undefined;
    if (action === 'back') return back_(st);
    if (action === 'own') { // «Своя дата», «Изменить» сумму — подсказка step.own, ответ пишется текстом
      const step = steps_(st.flow, st.data).find(s => s.key === st.step);
      return step && step.own && card_(msgId, step.own(st.data), inline_([[['◀️ Назад', 'reask'], CANCEL]]), 'HTML');
    }
    if (action === 'reask') return askStep_(st, flow_(st.flow).find(s => s.key === st.step), ''); // снова кнопки текущего вопроса
    if (action === 'newcat') { setState_({ mode: 'newcat', flowState: st }); return card_(msgId, 'Как назвать новую категорию?', inline_([[CANCEL]])); }
    return onConfirm_(st, action, a);
  }
  if (action === 'undo') return cancelOp_(Number(a), msgId);
  if (action === 'del') return deleteOp_(Number(a), msgId);
  if (action === 'keep') return tg_('editMessageReplyMarkup', { chat_id: prop_('ALLOWED_USER_ID'), message_id: msgId }); // убрать кнопки
  if (action === 'op') { const op = findOp_(Number(a)); return op && showOp_(op, msgId); }
  if (action === 'edit') return startEdit_(Number(a), msgId);
  if (action === 'ef') return editField_(Number(a), b, msgId);
  if (action === 'reg') { setState_({}); return showRegular_(msgId); }
  if (action === 'pay') return startPayment_(Number(a), msgId);
  if (action === 'stats') return showStats_(a, msgId);
  if (action === 'depnew') return nextStep_({ mode: 'flow', flow: FLOW_DEPOSIT, data: {}, msgId, backTo: 'deps' });
  if (action === 'deps') { setState_({}); return showDeposits_(msgId); }
  if (action === 'depret') return returnDeposit_(Number(a), msgId);
}

// ---------- Шаги диалогов ----------
// Шаг: key — поле, label — подпись на кнопке «Исправить», ask — вопрос, kb — кнопки ответа,
// read(data, ответ, нажата_ли_кнопка) — записывает поле и возвращает true, если ответ понятен.
// Необязательный шаг получает кнопку skip (по умолчанию «Нет») и значение empty. when(data) — шаг нужен только при условии.
// Во всех сценариях первым идёт дата; kb(data) получает данные диалога.

function put_(d, key, value) {
  if (value == null || value === '') return false;
  d[key] = value;
  return true;
}

function numStep_(key, label, ask, optional) {
  return {
    key, label, ask, optional, empty: 0,
    read: (d, v) => {
      if (optional && /^(нет|no|-|0)$/i.test(v.trim())) { d[key] = 0; return true; }
      const n = parseNumberToken_(v.replace(/\s+|%/g, '')); // «50 000» → 50000, «5.5%» → 5.5
      return !!n && n.value > 0 && put_(d, key, n.value);
    },
  };
}

function flow_(name) {
  const comment = { key: 'comment', label: 'Комментарий', ask: 'Комментарий?', optional: true, skip: 'Без', empty: '', read: (d, v) => put_(d, 'comment', v.trim()) };
  const cur = { key: 'cur', label: 'Валюта', ask: 'В какой валюте?', kb: () => [['THB', 'USD', 'RUB'].map(c => [c, 'a:' + c])], read: (d, v) => put_(d, 'cur', currencyOf_(v)) };
  // «Своя дата» — не ответ, а подсказка own, как написать дату; написанное разбирает тот же read.
  // Пример — настоящая дата с годом (позавчера), чтобы не устаревал.
  const date = {
    key: 'date', label: 'Дата', ask: 'Какая дата?',
    kb: () => [[['Сегодня', 'a:сегодня'], ['Вчера', 'a:вчера'], ['Своя дата', 'own']]],
    own: () => 'Напиши дату, например:\n\n' + copy_(dmy_(shiftIso_(today_(), -2))),
    read: (d, v) => put_(d, 'date', parseDate_(v.trim(), today_())),
  };
  if (name === FLOW_DEPOSIT) return [
    Object.assign({}, date, { label: 'Дата внесения', ask: 'Когда внёс залог?' }),
    { key: 'name', label: 'Название', ask: 'За что залог? Например:\n\n' + copy_('Аренда квартиры'), read: (d, v) => put_(d, 'name', cap_(v.trim())) },
    { key: 'amount', label: 'Сумма', ask: 'Какая сумма? Можно с валютой: rub, usd, thb. Например:\n\n' + copy_('10000 thb'), read: readAmountCur_ },
    cur,
  ];
  // У оплаты регулярного платежа в data есть plan (плановая сумма) и comment (название).
  // С планом спрашиваем, менять ли сумму: «Не менять» — план, «Изменить» — подсказка own; сумму можно и сразу написать.
  const amountAsk = 'Можно с валютой: rub, usd, thb. Например:\n\n';
  const paidAsk = d => 'Сколько заплатил за «' + esc_(d.comment) + '»? ' + amountAsk + copy_((d.plan || 3900) + ' ' + d.cur.toLowerCase());
  if (name === TYPE.expense) return [
    date,
    {
      key: 'amount', label: 'Сумма', read: readExpenseAmount_,
      ask: d => (!own_(d, 'plan') ? 'Сколько потратил? ' + amountAsk + copy_('12 usd')
        : d.plan ? esc_(d.comment) + ': по плану ' + fmt_(d.plan) + ' ' + d.cur + '. Менять сумму для этой операции?'
          : paidAsk(d)),
      kb: d => (d.plan ? [[['Не менять', 'a:' + d.plan], ['Изменить', 'own']]] : []),
      own: paidAsk,
    },
    cur,
    {
      key: 'source', label: 'Способ оплаты', ask: 'Чем платил?',
      kb: () => [SOURCES.slice(0, 2), SOURCES.slice(2)].map(r => r.map(s => [sourceLabel_(s), 'a:' + s])), read: (d, v) => put_(d, 'source', sourceOf_(v)),
    },
    Object.assign(numStep_('charged', 'Списано с карты', d => 'Сколько списано с карты в ' + convCur_(d) + '?', true), {
      skip: 'Пропустить', when: d => !!convCur_(d),
    }),
    {
      key: 'cat', label: 'Категория', ask: 'Категория?', kb: categoryKeyboard_,
      read: (d, v, isButton) => put_(d, 'cat', isButton ? categories_()[Number(v)] : (matchCategory_(v, categories_()) || {}).cat),
    },
    comment,
  ];
  if (name === TYPE.transfer) return [
    date,
    numStep_('rub', 'Переведено RUB', 'Сколько RUB перевёл (без комиссии)?'),
    numStep_('usd', 'Получено USD', 'Сколько USD пришло на карту?'),
    numStep_('fee', 'Комиссия', d => 'Комиссия за перевод, RUB? За ' + monthTitle_(d.date.slice(0, 7)).toLowerCase() +
      ' уже переведено ' + fmt_(transferredInMonth_(d.date.slice(0, 7))) + ' RUB.', true),
    comment,
  ];
  return [
    date,
    numStep_('thb', 'Выдано THB', 'Сколько THB выдал банкомат?'),
    numStep_('atm', 'Access fee', 'Access fee с чека, THB?', true),
    numStep_('markup', 'Наценка курса', 'Exchange rate mark-up с чека, %? «Нет» — если банкомат не конвертировал в USD.', true),
    numStep_('usd', 'Списано USD', 'Сколько USD списано с карты всего («сумма транзакции» в приложении банка)?'),
    numStep_('op', 'Сумма операции', 'Сумма операции в USD — TOTAL AMOUNT на чеке или «сумма операции» в приложении?', true),
    comment,
  ];
}

// «10000», «10 000 бат», «$300» → сумма и, если указана, валюта
function readAmountCur_(d, v) {
  const n = parseNumberToken_(v.replace(/\s+/g, ''));
  if (!n || !(n.value > 0)) return false;
  d.amount = n.value;
  if (n.cur) d.cur = n.cur;
  return true;
}

// На шаге суммы принимаем и «12 usd», и целую строку «350 рестораны ужин» — берём всё, что распознали
function readExpenseAmount_(d, v) {
  if (readAmountCur_(d, v)) return true;
  const p = parseExpense_(v.replace(/(\d)\s+(?=\d{3}\b)/g, '$1'), categories_(), today_()); // «3 900» → 3900
  if (!p.amount) return false;
  ['amount', 'cur', 'cat', 'date', 'comment', 'source', 'charged'].forEach(k => put_(d, k, p[k]));
  return true;
}

// confirm: строку-шаблон перед записью показываем и спрашиваем «Записать?»
function startFlow_(flow, data, confirm) {
  return nextStep_({ mode: 'flow', flow, confirm: !!confirm, data: Object.assign({ date: today_() }, data) });
}

function steps_(flow, data) { return flow_(flow).filter(s => !s.when || s.when(data)); }

// Сменили валюту или карту — списание с карты нужно спросить заново
function forget_(data, key) {
  delete data[key];
  if (key === 'cur' || key === 'source') delete data.charged;
}

function nextStep_(st) {
  const step = steps_(st.flow, st.data).find(s => !own_(st.data, s.key));
  if (!step && st.confirm) {
    st.step = 'confirm';
    st.msgId = card_(st.msgId, 'Записать?\n' + previewText_(st.flow, st.data), inline_([[['✅ Записать', 'ok'], ['✏️ Поправить', 'dfix'], ['✖️ Отмена', 'no']]]));
    return setState_(st);
  }
  if (!step) { setState_({}); return st.editId ? applyEdit_(st) : saveFlow_(st); }
  st.step = step.key;
  askStep_(st, step, '');
}

function askStep_(st, step, prefix) {
  st.asked = st.asked || []; // какие вопросы реально задавали — по ним ходит «Назад»
  if (st.asked.indexOf(step.key) < 0) st.asked.push(step.key);
  const rows = step.kb ? step.kb(st.data) : [];
  if (step.optional) rows.push([[step.skip || 'Нет', 'a:']]);
  rows.push([backButton_(st, step), CANCEL].filter(Boolean));
  const tagged = rows.map(r => r.map(([t, d]) => [t, d.startsWith('a:') ? 'a:' + step.key + ':' + d.slice(2) : d])); // ответ знает свой шаг
  // Вопросы шагов — HTML: в текстах ask не должно быть «<», «>», «&» без экранирования
  st.msgId = card_(st.msgId, prefix + (typeof step.ask === 'function' ? step.ask(st.data) : step.ask), inline_(tagged), 'HTML');
  setState_(st);
}

// Назад: к предыдущему заданному вопросу; с первого — туда, откуда пришли (backTo: список платежей или залогов);
// при исправлении — к списку полей
function backButton_(st, step) {
  if (st.editId) return ['◀️ Назад', 'edit:' + st.editId];
  if (st.asked.indexOf(step.key) > 0) return ['◀️ Назад', 'back'];
  return st.backTo ? ['◀️ Назад', st.backTo] : null;
}

function back_(st) {
  const asked = st.asked || [], i = asked.indexOf(st.step);
  if (i < 1) return;
  const prev = asked[i - 1];
  st.asked = asked.slice(0, i - 1); // prev спросим заново — он снова попадёт в список
  forget_(st.data, prev);
  nextStep_(st);
}

function answer_(st, value, isButton) {
  const step = flow_(st.flow).find(s => s.key === st.step);
  if (!step) { setState_({}); return send_('Диалог устарел — начни заново.', menuKeyboard_()); }
  if (isButton && value === '' && step.optional) st.data[step.key] = step.empty;
  else if (!step.read(st.data, value, isButton)) return askStep_(st, step, 'Не понял. ');
  nextStep_(st);
}

function expenseLine_(text) {
  const p = parseExpense_(text, categories_(), today_());
  if (!p.amount && !p.cat) return send_('Не понял. Шаблоны — /help', menuKeyboard_());
  const d = { comment: p.comment, date: p.date || today_() };
  put_(d, 'cur', p.cur);
  put_(d, 'amount', p.amount);
  put_(d, 'cat', p.cat);
  put_(d, 'source', p.source);
  put_(d, 'charged', p.charged);
  startFlow_(TYPE.expense, d, true);
}

// Строка «перевод 50000 580 ком 300» сохраняется сразу; «снял 30000 966.38 атм 250» заполняет шаги,
// остальное (наценка, сумма операции, комментарий) бот спросит
function exchangeLine_(type, text) {
  const p = parseExchange_(text.replace(KEYWORD[type], ''), today_());
  const d = { date: p.date || today_() };
  put_(d, 'comment', p.comment);
  const [a, b] = p.nums;
  const big = Math.max(a || 0, b || 0), small = Math.min(a || 0, b || 0); // RUB и THB численно больше USD
  if (type === TYPE.transfer) {
    if (b) Object.assign(d, { rub: big, usd: small, fee: own_(p.fees, 'fee') ? p.fees.fee : (p.nums[2] || 0), comment: p.comment });
    else put_(d, 'rub', a);
  } else {
    if (b) Object.assign(d, { thb: big, usd: small });
    else put_(d, 'thb', a);
    put_(d, 'atm', p.fees.atm);
  }
  startFlow_(type, d, true);
}

function onConfirm_(st, action, key) {
  if (!st.confirm) return send_('Эта кнопка устарела.');
  if (action === 'ok') {
    if (st.step !== 'confirm') return send_('Сначала ответь на последний вопрос.');
    setState_({});
    return saveFlow_(st);
  }
  if (action === 'no') { setState_({}); return edit_(st.msgId, 'Не записал.'); }
  if (action === 'dfix') return card_(st.msgId, 'Что поправить?', inline_(fieldKeyboard_(st.flow, 'df:', st.data).concat([[CANCEL]])));
  forget_(st.data, key);
  nextStep_(st);
}

function previewText_(flow, d) {
  const lines = [];
  if (flow === TYPE.expense) lines.push('💸 ' + fmt_(d.amount) + ' ' + d.cur + ' · ' + catLabel_(d.cat) + sourceText_(d.source) + ' · ' + dmy_(d.date), chargedText_(d));
  else {
    const c = calcFromData_(flow, d);
    if (flow === TYPE.transfer) {
      lines.push('🔄 ' + fmt_(c.rub) + ' RUB → ' + fmt_(c.usd) + ' USD · ' + dmy_(d.date), 'Курс: ' + fmt_(c.rate) + ' RUB/USD');
      if (c.fee) lines.push('+ комиссия ' + fmt_(c.fee) + ' RUB');
    } else {
      lines.push('🏧 ' + fmt_(c.usd) + ' USD → ' + fmt_(c.thb) + ' THB · ' + dmy_(d.date), 'Эффективный курс: ' + fmt_(c.rate) + ' THB/USD');
      const fees = [[c.atm, 'THB', 'access fee'], [c.markupFee, 'USD', 'наценка'], [c.bank, 'USD', 'банк']].filter(f => f[0] > 0);
      if (fees.length) lines.push('+ ' + fees.map(f => f[2] + ' ' + fmt_(f[0]) + ' ' + f[1]).join(' · '));
    }
  }
  if (d.comment) lines.push(cap_(d.comment));
  return lines.filter(Boolean).join('\n');
}

// Строки кнопок полей операции — для «Исправить» (ef:<id>:<поле>) и «Поправить» черновика (df:<поле>)
function fieldKeyboard_(flow, prefix, data) {
  const rows = [];
  steps_(flow, data).forEach((s, i) => { if (i % 2 === 0) rows.push([]); rows[rows.length - 1].push([s.label, prefix + s.key]); });
  return rows;
}

function addCategory_(name, flowState) {
  name = name.trim();
  name = name.charAt(0).toUpperCase() + name.slice(1);
  if (!name || name.length > 40 || name.startsWith('/')) return card_(flowState && flowState.msgId, 'Название до 40 символов, без «/». Попробуй ещё раз.');
  const existing = categories_().find(c => norm_(c) === norm_(name));
  if (!existing) addCategoryRow_(name);
  const cat = existing || name;
  if (!flowState) { setState_({}); return send_('Категория «' + cat + '» добавлена.'); }
  flowState.data.cat = cat;
  nextStep_(flowState);
}

// ---------- Сохранение ----------

function calcFromData_(type, d) {
  return type === TYPE.transfer ? calcTransfer_([d.rub, d.usd], { fee: d.fee || 0 }) : calcWithdrawal_(d);
}

function transferredInMonth_(month) {
  return readOps_().filter(o => o.type === TYPE.transfer && o.status === ACTIVE && o.date.slice(0, 7) === month)
    .reduce((s, o) => s + Number(o.amount), 0);
}

// Курс снятия без комиссий и наценки — по строкам-комиссиям этого снятия
function withdrawCleanRate_(op, ops) {
  const kids = ops.filter(o => o.parent === op.id && o.status === ACTIVE);
  const sum = cur => kids.filter(o => o.cur === cur).reduce((s, o) => s + Number(o.amount), 0);
  return cleanRate_(Number(op.got), Number(op.amount), sum('THB'), sum('USD'));
}

function exchangeFields_(type, c) {
  return type === TYPE.transfer
    ? { amount: c.rub, cur: 'RUB', got: c.usd, gotCur: 'USD', rate: c.rate, pair: 'RUB/USD' }
    : { amount: c.usd, cur: 'USD', got: c.thb, gotCur: 'THB', rate: c.rate, pair: 'THB/USD' };
}

// Комиссии — отдельные строки-расходы, связанные с операцией через колонку «Комиссия к операции». При исправлении обновляются на месте.
function syncFees_(op, c) {
  const specs = op.type === TYPE.transfer
    ? [[c.fee, 'RUB', FEE.transfer]]
    : [[c.atm, 'THB', FEE.atm], [c.markupFee, 'USD', FEE.markup], [c.bank, 'USD', FEE.bank]];
  const children = readOps_().filter(o => o.parent === op.id && o.status === ACTIVE);
  specs.forEach(([amount, cur, comment]) => {
    const old = children.find(o => o.comment === comment);
    if (old && amount > 0) { Object.assign(old, { amount, date: op.date }); writeOp_(old); }
    else if (old) { old.status = CANCELLED; writeOp_(old); }
    else if (amount > 0) addOp_({ date: op.date, type: TYPE.expense, cat: FEE_CATEGORY, amount, cur, comment, parent: op.id });
  });
}

// Поля расхода для таблицы. «Списано с карты» и «Курс» — только при оплате картой в другой валюте и известном списании.
function expenseFields_(d) {
  const c = convCur_(d), charged = c && Number(d.charged) > 0 ? Number(d.charged) : '';
  const r = charged ? pairRate_(Number(d.amount), d.cur, charged, c) : { rate: '', label: '' };
  return { date: d.date, cat: d.cat, amount: d.amount, cur: d.cur, comment: d.comment, source: d.source, charged, rate: r.rate, pair: r.label };
}

function saveFlow_(st) {
  const d = st.data;
  if (st.flow === FLOW_DEPOSIT) {
    const x = addDeposit_({ name: d.name, amount: d.amount, cur: d.cur, date: d.date });
    return showDeposits_(st.msgId, '✅ Записано в таблицу «Залоги»: ' + x.name + ' — ' + fmt_(x.amount) + ' ' + x.cur + ' · ' + dmy_(x.date) + '\n\n');
  }
  if (st.flow === TYPE.expense) {
    return showOp_(addOp_(Object.assign({ type: TYPE.expense }, expenseFields_(d))), st.msgId);
  }
  const c = calcFromData_(st.flow, d);
  const op = addOp_(Object.assign({ date: d.date, type: st.flow, comment: d.comment }, exchangeFields_(st.flow, c)));
  syncFees_(op, c);
  showOp_(op, st.msgId);
}

// ---------- Показ, отмена, исправление ----------

function showOp_(op, msgId) {
  const children = op.type === TYPE.expense ? [] : readOps_().filter(o => o.parent === op.id && o.status === ACTIVE); // у расхода комиссий нет
  let text = (op.status === CANCELLED ? '↩️ Отменено #' : '✅ Записано в таблицу · #') + op.id + ' · ' + dmy_(op.date) + '\n';
  if (op.type === TYPE.expense) text += '💸 ' + fmt_(op.amount) + ' ' + op.cur + ' · ' + catLabel_(op.cat) + sourceText_(op.source) + (chargedText_(op) ? '\n' + chargedText_(op) : '');
  if (op.type === TYPE.transfer) text += '🔄 ' + fmt_(op.amount) + ' RUB → ' + fmt_(op.got) + ' USD\nКурс: ' + fmt_(op.rate) + ' RUB/USD';
  if (op.type === TYPE.withdraw) {
    text += '🏧 ' + fmt_(op.amount) + ' USD → ' + fmt_(op.got) + ' THB\nЭффективный курс: ' + fmt_(op.rate) + ' THB/USD';
    const clean = withdrawCleanRate_(op, children);
    const loss = Number(op.amount) - Number(op.got) / clean;
    if (op.status !== CANCELLED && loss > 0.005) text += '\nБез комиссий и наценки: ' + fmt_(clean) + ' — потери ' + fmt_(loss) + ' USD (' + fmt_(loss / op.amount * 100) + '%)';
  }
  if (op.status !== CANCELLED) children.forEach(c => { text += '\n+ ' + c.comment + ': ' + fmt_(c.amount) + ' ' + c.cur + ' (расход)'; });
  if (op.comment) text += '\n' + op.comment;

  const kb = op.status !== CANCELLED
    ? inline_([[['↩️ Отменить', 'undo:' + op.id], ['✏️ Исправить', 'edit:' + op.id]], [['📅 Изменить дату', 'ef:' + op.id + ':date']]]) // дата — сразу, без списка полей
    : inline_([[['🗑 Удалить', 'del:' + op.id], ['Оставить', 'keep']]]);
  return card_(msgId, text, kb);
}

function findOp_(id) { return readOps_().find(o => o.id === id); }

function cancelOp_(id, msgId) {
  const ops = readOps_();
  const op = ops.find(o => o.id === id);
  if (!op) return send_('Операция #' + id + ' не найдена.');
  if (op.status === CANCELLED) return send_('#' + id + ' уже отменена.');
  ops.filter(o => o.id === id || (o.parent === id && o.status === ACTIVE)).forEach(o => { o.status = CANCELLED; writeOp_(o); });
  showOp_(op, msgId);
}

// Физически стирает отменённую операцию и все её строки-комиссии
function deleteOp_(id, msgId) {
  const ops = readOps_();
  const op = ops.find(o => o.id === id);
  if (!op) return send_('#' + id + ' уже удалена.');
  if (op.status !== CANCELLED) return send_('Удалить можно только отменённую операцию.');
  deleteOpRows_(ops.filter(o => o.id === id || o.parent === id).map(o => o.row));
  card_(msgId, '🗑 Удалено из таблицы: #' + id + ' · ' + fmt_(op.amount) + ' ' + op.cur + ' · ' + dmy_(op.date));
}

function undoLast_() {
  const last = readOps_().filter(o => o.status === ACTIVE && !o.parent).sort((a, b) => b.id - a.id)[0];
  if (!last) return send_('Отменять нечего.');
  cancelOp_(last.id);
}

function startEdit_(id, msgId) {
  setState_({}); // «Назад» из вопроса поля сюда: прежний шаг больше не ждёт ответа
  const op = findOp_(id);
  if (!op || op.status === CANCELLED) return send_('Эту операцию уже нельзя исправить.');
  card_(msgId, '✏️ Что исправить в #' + id + '?', inline_(fieldKeyboard_(op.type, 'ef:' + id + ':', dataFromOp_(op)).concat([[['◀️ Назад', 'op:' + id]]])));
}

function editField_(id, key, msgId) {
  const op = findOp_(id);
  if (!op || op.status === CANCELLED) return send_('Эту операцию уже нельзя исправить.');
  const data = dataFromOp_(op);
  forget_(data, key);
  nextStep_({ mode: 'flow', flow: op.type, data, editId: id, msgId });
}

function dataFromOp_(op) {
  const base = { date: op.date, comment: op.comment };
  // source: '' у старых записей — шаг «Способ оплаты» пропускается, поменять можно через «Исправить»
  if (op.type === TYPE.expense) return Object.assign(base, { amount: op.amount, cur: op.cur, cat: op.cat, source: op.source || '', charged: Number(op.charged) || 0 });
  const children = readOps_().filter(o => o.parent === op.id && o.status === ACTIVE);
  const fee = comment => children.filter(o => o.comment === comment).reduce((s, o) => s + Number(o.amount), 0);
  if (op.type === TYPE.transfer) return Object.assign(base, { rub: op.amount, usd: op.got, fee: fee(FEE.transfer) });
  const bank = fee(FEE.bank), markupFee = fee(FEE.markup), opUsd = round_(op.amount - bank, 2);
  return Object.assign(base, {
    thb: op.got, usd: op.amount, atm: fee(FEE.atm), op: bank ? opUsd : 0,
    markup: markupFee ? round_(100 * markupFee / (opUsd - markupFee), 2) : 0, // восстанавливаем % из суммы наценки
  });
}

function applyEdit_(st) {
  const op = findOp_(st.editId);
  if (!op || op.status === CANCELLED) return send_('Эту операцию уже нельзя исправить.');
  const d = st.data;
  if (op.type === TYPE.expense) {
    Object.assign(op, expenseFields_(d));
    writeOp_(op);
  } else {
    const c = calcFromData_(op.type, d);
    Object.assign(op, exchangeFields_(op.type, c), { date: d.date, comment: d.comment });
    writeOp_(op);
    syncFees_(op, c);
  }
  showOp_(op, st.msgId);
}

// ---------- Постоянные платежи ----------

// Платежи этого месяца по плановому дню. Неежемесячный платёж появляется, когда с прошлой оплаты прошёл его период
// (никогда не оплачивался — сразу). Прошлая оплата — по «Операциям»: активный расход с названием платежа в комментарии
// (так его пишет оплата из бота).
function regularList_(month) {
  const ops = readOps_().filter(o => o.type === TYPE.expense && o.status === ACTIVE && o.comment);
  return readRegular_().filter(p => {
    const last = ops.filter(o => norm_(o.comment) === norm_(p.name))
      .reduce((m, o) => (o.date.slice(0, 7) <= month && o.date.slice(0, 7) > m ? o.date.slice(0, 7) : m), '');
    return regularState_(p.period, last, month) !== 'later';
  }).sort((a, b) => (Number(a.day) || 99) - (Number(b.day) || 99));
}

// Нумерованный список заготовок и кнопки-номера по 5 в ряд. Эмодзи категории — в начале строки (❓, если не задано):
// после номера («1.», «7.» разной ширины) эмодзи не встают в столбик
function showRegular_(msgId) {
  const items = regularList_(today_().slice(0, 7));
  if (!items.length) return card_(msgId, 'В этом месяце платежей нет. Список — во вкладке «Регулярные платежи».');
  const rows = [];
  items.forEach((p, i) => {
    if (i % 5 === 0) rows.push([]);
    rows[rows.length - 1].push([String(i + 1), 'pay:' + p.id]);
  });
  rows.push([CANCEL]);
  card_(msgId, items.map((p, i) => (catEmoji_(p.cat) || '❓') + ' ' + (i + 1) + '. ' + p.name + (p.plan ? ' — ' + fmt_(p.plan) + ' ' + p.cur : '')).join('\n'), inline_(rows));
}

// Оплата регулярного платежа — обычный расход с подставленными категорией, валютой и названием:
// дата → сумма (менять ли плановую) → чем платил
function startPayment_(id, msgId) {
  const p = readRegular_().find(x => x.id === id);
  if (!p) return card_(msgId, 'Платёж не найден.');
  const data = { cat: p.cat || 'Прочее', cur: p.cur, comment: p.name, plan: Number(p.plan) || 0 };
  nextStep_({ mode: 'flow', flow: TYPE.expense, data, backTo: 'reg', msgId });
}

// ---------- Залоги ----------

// Список залогов в карточке: внесённые — с кнопкой «Вернули», внизу — сколько внесено сейчас
function showDeposits_(msgId, prefix) {
  const list = readDeposits_();
  if (!list.length) return nextStep_({ mode: 'flow', flow: FLOW_DEPOSIT, data: {}, msgId }); // показывать нечего — сразу новый залог
  const held = list.filter(x => x.status === DEPOSIT.held);
  const sum = {};
  held.forEach(x => { sum[x.cur] = (sum[x.cur] || 0) + Number(x.amount); });
  const when = v => (/^\d{4}-\d\d-\d\d$/.test(v) ? dmy_(v) : v); // вписанное вручную текстом — как есть
  const lines = list.map(x => (x.status === DEPOSIT.held
    ? '⏳ ' + x.name + ' — ' + fmt_(x.amount) + ' ' + x.cur + (x.date ? ' · с ' + when(x.date) : '')
    : '✅ ' + x.name + ' — ' + fmt_(x.amount) + ' ' + x.cur + ' · ' + x.status.toLowerCase() + (x.returnedAt ? ' ' + when(x.returnedAt) : '')));
  const text = (prefix || '') + '🔒 Залоги\n\n' + lines.join('\n') +
    (held.length ? '\n\nВнесено сейчас: ' + Object.keys(sum).map(c => fmt_(sum[c]) + ' ' + c).join(' + ') : '');
  return card_(msgId, text, inline_(held.map(x => [['✅ Вернули: ' + x.name, 'depret:' + x.id]]).concat([[['➕ Новый залог', 'depnew'], CANCEL]])));
}

function returnDeposit_(id, msgId) {
  const x = readDeposits_().find(y => y.id === id);
  if (!x) return send_('Залог не найден.');
  if (x.status !== DEPOSIT.returned) { Object.assign(x, { status: DEPOSIT.returned, returnedAt: today_() }); writeDeposit_(x); }
  showDeposits_(msgId, '✅ ' + x.name + ' — возвращён\n\n');
}

// ---------- Статистика ----------

function showStats_(month, msgId) {
  const ops = readOps_().filter(o => o.status === ACTIVE);
  const inMonth = ops.filter(o => o.date.slice(0, 7) === month);
  // Залог — расход в месяце внесения (деньги ушли), отдельной строкой; возврат — только справка ниже, из расходов не вычитается
  const deposits = readDeposits_();
  const depPaid = deposits.filter(x => String(x.date).slice(0, 7) === month).map(x => ({ cat: '🔒 Залоги', amount: x.amount, cur: x.cur }));
  const spent = inMonth.filter(o => o.type === TYPE.expense).concat(depPaid);
  // Суммы по валютам без пересчёта: { 'Жильё': { THB: 14000 }, ... }
  const group = key => spent.reduce((g, o) => {
    const m = g[o[key]] = g[o[key]] || {};
    m[o.cur] = (m[o.cur] || 0) + Number(o.amount);
    return g;
  }, {});
  const byCat = group('cat');
  const total = spent.reduce((m, o) => Object.assign(m, { [o.cur]: (m[o.cur] || 0) + Number(o.amount) }), {});
  const order = list => k => (list.indexOf(k) + 1) || 999; // как во вкладке «Категории» / в кнопках валют; прочее — в конце
  const by = f => (a, b) => f(a) - f(b);
  const money = m => Object.keys(m).sort(by(order(['THB', 'USD', 'RUB']))).map(c => fmt_(m[c]) + ' ' + c).join(' + ');
  const cats = Object.keys(byCat).sort(by(order(categories_())));

  let text = '📊 ' + monthTitle_(month) + ' — расходы\n\n';
  if (!cats.length) text += 'Расходов нет.';
  else {
    text += cats.map(c => catLabel_(c) + ': ' + money(byCat[c])).join('\n') + '\n\nИтого: ' + money(total);
  }
  const tr = inMonth.filter(o => o.type === TYPE.transfer), wd = inMonth.filter(o => o.type === TYPE.withdraw);
  const sum = (list, f) => list.reduce((s, o) => s + f(o), 0);
  const moves = []; // как деньги переходили между валютами и возвращались
  const back = {};
  deposits.filter(x => String(x.returnedAt).slice(0, 7) === month).forEach(x => { back[x.cur] = (back[x.cur] || 0) + Number(x.amount); });
  if (Object.keys(back).length) moves.push('↩️ Вернулись залоги: ' + money(back));
  if (tr.length) {
    const rub = sum(tr, o => Number(o.amount)), usd = sum(tr, o => Number(o.got));
    moves.push('🔄 Пополнения: ' + fmt_(rub) + ' RUB → ' + fmt_(usd) + ' USD, курс ' + fmt_(rub / usd));
  }
  if (wd.length) {
    const thb = sum(wd, o => Number(o.got)), usd = sum(wd, o => Number(o.amount));
    const wdIds = wd.map(o => o.id);
    const fee = comment => sum(ops.filter(o => wdIds.indexOf(o.parent) >= 0 && o.comment === comment), o => Number(o.amount));
    moves.push('🏧 Снятия (' + wd.length + '): ' + fmt_(usd) + ' USD → ' + fmt_(thb) + ' THB, курс ' + fmt_(thb / usd));
    const parts = [[FEE.atm, 'access fee', 'THB'], [FEE.markup, 'наценка курса', 'USD'], [FEE.bank, 'банк', 'USD']]
      .map(([c, label, cur]) => [label, fee(c), cur]).filter(x => x[1]).map(([label, v, cur]) => label + ' ' + fmt_(v) + ' ' + cur);
    if (parts.length) moves.push('   ' + parts.join(' · '));
  }
  if (moves.length) text += '\n\n' + moves.join('\n');
  const nav = [['◀️ ' + monthTitle_(shiftMonth_(month, -1)), 'stats:' + shiftMonth_(month, -1)]];
  if (month < today_().slice(0, 7)) nav.push([monthTitle_(shiftMonth_(month, 1)) + ' ▶️', 'stats:' + shiftMonth_(month, 1)]);
  return msgId ? edit_(msgId, text, inline_([nav])) : send_(text, inline_([nav]));
}
