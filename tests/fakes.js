// Подделки сервисов Google и Telegram: гоняют настоящий apps-script/*.js в node (tests/api.test.mjs)
// и в браузере (тестовый режим страницы). Таблица — в памяти, Sheets API отдаёт даты числом дней, как настоящий.
(function (root) {
  'use strict';
  // Всё, что код только настраивает (форматы, проверки, жирный шрифт), принимает любые вызовы и ничего не делает
  const noop = () => new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : noop()), apply: () => noop() });
  const isDate = v => Object.prototype.toString.call(v) === '[object Date]';
  const pad = n => String(n).padStart(2, '0');
  const signed = b => (b > 127 ? b - 256 : b);

  // opts.crypto — node:crypto для HMAC и SHA-256 (в браузере не нужен: тестовый режим идёт мимо подписи)
  function create(opts) {
    opts = opts || {};
    const sheets = {}, props = {}, cache = {}, sent = [], lock = { busy: false };

    function makeSheet() {
      const rows = [];
      return {
        rows,
        getLastRow: () => rows.length,
        getRange: (row, col, nr, nc) => (typeof row === 'string' ? noop() : {
          setValue: x => { rows[row - 1] = rows[row - 1] || []; rows[row - 1][col - 1] = x; return noop(); },
          setValues: v => { v.forEach((r, i) => { rows[row - 1 + i] = rows[row - 1 + i] || []; r.forEach((x, j) => { rows[row - 1 + i][col - 1 + j] = x; }); }); return noop(); },
        }),
        setFrozenRows: () => {},
      };
    }
    const book = {
      getSheetByName: n => sheets[n] || null,
      insertSheet: n => (sheets[n] = makeSheet()),
      setSpreadsheetTimeZone: () => {},
      deleteSheet: () => {},
      getId: () => 'SHEET',
    };

    // Sheets API: даты — числом дней с 30.12.1899, пустые хвосты строк и пустые строки в конце не отдаются
    const serial = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) / 864e5 + 25569;
    const apiValues = rows => {
      const out = rows.map(r => {
        const a = Array.from(r, v => (isDate(v) ? serial(v) : v == null ? '' : v));
        while (a.length && a[a.length - 1] === '') a.pop();
        return a;
      });
      while (out.length && !out[out.length - 1].length) out.pop();
      return out.length ? out : undefined;
    };
    // 'Вкладка'!R5C2:R5C16; USER_ENTERED превращает «2026-11-15 17:57:13» в дату.
    // append пишет в указанную строку и падает, если там уже есть данные — значит, номер строки посчитан неверно
    const apiWrite = (range, values, append) => {
      const [, name, row, col] = range.match(/^'(.+)'!R(\d+)C(\d+):/);
      const rows = sheets[name].rows;
      const parse = v => {
        const m = typeof v === 'string' && v.match(/^(\d{4})-(\d\d)-(\d\d)(?: (\d\d):(\d\d):(\d\d))?$/);
        return m ? new Date(m[1], m[2] - 1, m[3], m[4] || 0, m[5] || 0, m[6] || 0) : v;
      };
      values.forEach((vals, i) => {
        const r = Number(row) - 1 + i;
        if (append && (rows[r] || []).some(v => v !== '' && v != null)) throw new Error('append перезаписал бы строку ' + (r + 1));
        while (rows.length <= r) rows.push([]);
        vals.forEach((v, j) => { rows[r][Number(col) - 1 + j] = parse(v); });
      });
    };
    const Sheets = { Spreadsheets: {
      Values: {
        batchGet: (id, o) => ({ valueRanges: o.ranges.map(r => ({ values: apiValues(sheets[r.slice(1, -1)].rows) })) }),
        batchUpdate: body => body.data.forEach(d => apiWrite(d.range, d.values, false)),
        append: (body, id, range) => apiWrite(range, body.values, true),
      },
      get: () => ({ sheets: Object.keys(sheets).map((title, sheetId) => ({ properties: { sheetId, title } })) }),
      batchUpdate: body => body.requests.forEach(({ deleteDimension: { range: r } }) =>
        sheets[Object.keys(sheets)[r.sheetId]].rows.splice(r.startIndex, r.endIndex - r.startIndex)),
    } };

    let msgSeq = 100;
    const fetch = (url, o) => {
      const m = Object.assign({ method: url.split('/').pop() }, JSON.parse(o.payload));
      sent.push(m);
      const result = m.method === 'sendMessage' ? { message_id: ++msgSeq } : true;
      return { getContentText: () => JSON.stringify({ ok: true, result }) };
    };
    const needCrypto = () => { if (!opts.crypto) throw new Error('Подпись в тестовом режиме страницы не проверяется'); return opts.crypto; };
    const bytes = x => (typeof x === 'string' ? new TextEncoder().encode(x) : Uint8Array.from(x, b => b & 255));

    const globals = {
      console: opts.console || console,
      PropertiesService: { getScriptProperties: () => ({
        getProperties: () => Object.assign({}, props),
        getProperty: k => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = String(v); },
        deleteProperty: k => { delete props[k]; },
      }) },
      CacheService: { getScriptCache: () => ({ get: k => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = String(v); } }) },
      LockService: { getScriptLock: () => ({ waitLock: () => { if (lock.busy) throw new Error('Lock timeout'); }, releaseLock: () => {} }) },
      Utilities: {
        DigestAlgorithm: { SHA_256: 'sha256' },
        formatDate: (d, tz, p) => p.replace('yyyy', d.getFullYear()).replace('MM', pad(d.getMonth() + 1)).replace('dd', pad(d.getDate())),
        newBlob: s => ({ getBytes: () => Array.from(bytes(s), signed) }),
        computeDigest: (alg, s) => Array.from(needCrypto().createHash(alg).update(bytes(s)).digest(), signed),
        computeHmacSha256Signature: (value, key) => Array.from(needCrypto().createHmac('sha256', bytes(key)).update(bytes(value)).digest(), signed),
      },
      UrlFetchApp: { fetch, fetchAll: reqs => reqs.map(r => fetch(r.url, r)) },
      SpreadsheetApp: { openById: () => book, getActive: () => book, newDataValidation: noop, getUi: noop },
      Sheets,
      ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => { const out = { text, setMimeType: () => out }; return out; } },
      HtmlService: { createHtmlOutput: s => s },
    };
    // Таблица по названию вкладки: rows — строки как в Sheets (первая — заголовки)
    const tab = name => sheets[name].rows;
    return { globals, props, cache, sent, lock, sheets, tab };
  }

  // Новый запуск скрипта, как каждый запрос в Apps Script: кэши уровня файла пустые, данные — в подделках.
  // sources — тексты файлов apps-script/*.js в любом порядке (на верхнем уровне они ссылаются только на функции)
  function load(sources, globals) {
    const names = Object.keys(globals);
    return new Function(...names, sources.join('\n;\n') + '\nreturn { doPost, apiRun_, setupSheets_, setup, resetIds, API_VERSION };')(...names.map(n => globals[n]));
  }

  const Fakes = { create, load };
  if (typeof module !== 'undefined' && module.exports) module.exports = Fakes;
  else root.Fakes = Fakes;
})(this);
