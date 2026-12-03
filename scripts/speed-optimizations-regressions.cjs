const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

function loadFiles(c, files) {
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), c);
  }
}

module.exports = function registerSpeedOptimizationRegressions(test, storage) {
  test('Speed: withRequestMemo memoizes getProperties/openById once, supports nesting, and resets on throw', c => {
    let getPropsCalls = 0;
    let openByIdCalls = 0;
    const rawProps = { ACTIVE_SPREADSHEET_ID: 'ss-memo-1', TELEGRAM_BOT_TOKEN: 'tok-1', BUDGET_WORKBOOK_YEAR: '2027' };
    c.PropertiesService = {
      getScriptProperties: () => ({
        getProperties: () => { getPropsCalls++; return Object.assign({}, rawProps); },
        getProperty: k => rawProps[k] || null,
        setProperty: (k, v) => { rawProps[k] = String(v); },
        deleteProperty: k => { delete rawProps[k]; }
      }),
      getUserProperties: () => ({
        getProperty: () => null,
        setProperty: () => {}
      })
    };
    const fakeSs = { getId: () => 'ss-memo-1', getName: () => 'Budget 2027' };
    c.SpreadsheetApp.openById = id => { openByIdCalls++; assert.equal(id, 'ss-memo-1'); return fakeSs; };

    c.withRequestMemo(() => {
      assert.equal(c.getMemoizedScriptProperty('TELEGRAM_BOT_TOKEN'), 'tok-1');
      assert.equal(c.getMemoizedScriptProperty('ACTIVE_SPREADSHEET_ID'), 'ss-memo-1');
      assert.equal(c.getActiveBudgetSpreadsheet(), fakeSs);
      assert.equal(c.getActiveBudgetSpreadsheet(), fakeSs);
      assert.equal(c.getConfiguredWorkbookYear(fakeSs), 2027);
      // Re-entrant nested call shares live writes without resurrecting stale values
      c.withRequestMemo(() => {
        c.setMemoizedScriptProperty('TELEGRAM_BOT_TOKEN', 'tok-2');
      });
      assert.equal(c.getMemoizedScriptProperty('TELEGRAM_BOT_TOKEN'), 'tok-2');
    });
    assert.equal(getPropsCalls, 1, 'ScriptProperties.getProperties() called once per request');
    assert.equal(openByIdCalls, 1, 'SpreadsheetApp.openById() called once per request');
    assert.equal(c.getRequestMemo(), null, 'Memo state cleared after outer withRequestMemo exits');

    assert.throws(() => c.withRequestMemo(() => { throw new Error('boom'); }), /boom/);
    assert.equal(c.getRequestMemo(), null, 'Memo state cleared on throw');
  });

  test('Speed: progress card empty-array sentinel eliminates UserProperties reads on idle turns while preserving cache-eviction sweep', c => {
    const cache = new Map();
    const userStore = new Map();
    let userReads = 0;
    c.CacheService = {
      getScriptCache: () => ({
        get: k => cache.has(k) ? cache.get(k) : null,
        put: (k, v) => cache.set(k, String(v)),
        remove: k => cache.delete(k)
      })
    };
    c.PropertiesService.getUserProperties = () => ({
      getProperty: k => { userReads++; return userStore.has(k) ? userStore.get(k) : null; },
      setProperty: (k, v) => userStore.set(k, String(v))
    });

    // First idle call falls through once and re-seeds '[]' into CacheService
    assert.deepEqual(Array.from(c.readTrackedProgressCardIds(42)), []);
    assert.equal(userReads, 1);
    assert.equal(cache.get('upload_progress_cards_42'), '[]');

    // Subsequent idle calls hit CacheService '[]' with ZERO UserProperties reads
    assert.deepEqual(Array.from(c.readTrackedProgressCardIds(42)), []);
    assert.deepEqual(Array.from(c.readTrackedProgressCardIds(42)), []);
    assert.equal(userReads, 1);

    // Track + untrack writes '[]' back to cache (not cache.remove)
    c.trackActiveProgressCardId(42, 999);
    c.untrackActiveProgressCardId(42, 999);
    assert.equal(cache.get('upload_progress_cards_42'), '[]');
    assert.deepEqual(Array.from(c.readTrackedProgressCardIds(42)), []);
    assert.equal(userReads, 1);

    // Simulating total CacheService eviction still falls back to UserProperties
    userStore.set('upload_progress_cards_42', JSON.stringify([777]));
    cache.clear();
    assert.deepEqual(Array.from(c.readTrackedProgressCardIds(42)), [777]);
    assert.equal(userReads, 2);
  });

  test('Speed: state.gs batches multi-chunk proposals via CacheService putAll/getAll with manifest last', c => {
    const store = new Map();
    const ops = [];
    c.CacheService = {
      getScriptCache: () => ({
        get: k => store.get(k) || null,
        put: (k, v) => { ops.push('put:' + k); store.set(k, String(v)); },
        putAll: map => { ops.push('putAll:' + Object.keys(map).length); Object.entries(map).forEach(([k, v]) => store.set(k, String(v))); },
        getAll: keys => { ops.push('getAll:' + keys.length); const out = {}; keys.forEach(k => { if (store.has(k)) out[k] = store.get(k); }); return out; }
      })
    };
    const bigRows = Array.from({ length: 120 }, (_, i) => ({
      where: 'Supermarket Item Batch ' + i,
      notes: 'x'.repeat(200),
      amount: 10 + i
    }));
    const token = c.savePendingTransactions(bigRows, 'tokbig');
    assert.equal(token, 'tokbig');
    assert.ok(ops[0].startsWith('putAll:'), 'Chunks written via single putAll');
    assert.equal(ops[1], 'put:tokbig', 'Manifest written last after putAll');

    const loaded = c.getPendingTransactions('tokbig');
    assert.equal(loaded.length, 120);
    assert.ok(ops.some(op => op.startsWith('getAll:')), 'Chunks read via single getAll');
  });

  test('Speed: set_cat skips Transactions scan & clears unknown_category needs_review; back_to_main skips scan', c => {
    loadFiles(c, ['telegramUI.gs']);
    const pending = new Map();
    const txReads = [];
    c.CacheService = {
      getScriptCache: () => ({
        get: k => pending.get(k) || null,
        put: (k, v) => pending.set(k, String(v)),
        remove: k => pending.delete(k)
      })
    };
    const f = storage(c);
    c.getCategoryBucketMap = () => ({ 'Другое': 'Wants', 'Рестораны': 'Wants' });
    const origGetRange = f.ledger.getRange.bind(f.ledger);
    f.ledger.getRange = (...args) => { txReads.push(args); return origGetRange(...args); };
    c.PropertiesService.getScriptProperties().setProperty('TELEGRAM_BOT_TOKEN', 'tok');
    const fetched = [];
    c.UrlFetchApp = {
      fetch: url => { fetched.push(url); return { getResponseCode: () => 200, getContentText: () => '{"ok":true}' }; },
      fetchAll: reqs => { fetched.push('fetchAll:' + reqs.length); return reqs.map(() => ({ getResponseCode: () => 200, getContentText: () => '{"ok":true}' })); }
    };

    const row = {
      date: '10.11.2026', account: 'DBS CC SGD', type: 'Расходы', amount: 15, currency: 'SGD', amount_sgd: 15,
      where: 'Coffee Shop', category: 'UnknownCat', bucket: 'UNKNOWN', needs_review: true,
      flags: ['unknown_category'], confidence: { amount: 1, date: 1, category: 0.95 }
    };
    c.savePendingTransactions([row], 'tok-edit');

    const catIdx = vm.runInContext("CATEGORIES.indexOf('Рестораны')", c);
    c.handleCallbackQuery({ id: 'q1', data: `set_cat:tok-edit:0:${catIdx}`, message: { chat: { id: 42 }, message_id: 100 } });
    assert.equal(txReads.length, 0, 'set_cat non-CreditCard edit makes 0 Transactions reads');
    const afterCat = c.getPendingTransactions('tok-edit');
    assert.equal(afterCat[0].category, 'Рестораны');
    assert.equal(afterCat[0].needs_review, false, 'unknown_category cleared and needs_review reset to false');
    assert.ok(fetched.includes('fetchAll:2'), 'editMessageText + answerCallbackQuery dispatched concurrently via fetchAll');

    c.handleCallbackQuery({ id: 'q2', data: 'back_to_main:tok-edit', message: { chat: { id: 42 }, message_id: 100 } });
    assert.equal(txReads.length, 0, 'back_to_main makes 0 Transactions reads');
  });

  test('Speed: compact tx_dedupe_idx_v1 fits under 90 KB for 1,000 rows, hits cache when lastRow matches, and invalidates on write', c => {
    const cache = new Map();
    let getValuesCount = 0;
    c.CacheService = {
      getScriptCache: () => ({
        get: k => cache.get(k) || null,
        put: (k, v) => cache.set(k, String(v)),
        remove: k => cache.delete(k)
      })
    };
    const rows = [
      ['Дата', 'Счёт', 'Тип', 'Сумма', 'Сумма в SGD', 'До', 'После', 'Категория', 'Где', 'Notes', '50/30/20']
    ];
    for (let i = 0; i < 1000; i++) {
      rows.push([`1${i % 9}.11.2026`, i % 2 === 0 ? 'DBS CC SGD' : 'DBS SGD', 'Расходы', 12.5 + (i % 50), 12.5 + (i % 50), 0, 0, 'Продукты', 'Fair Price Store ' + (i % 40), '', 'Needs']);
    }
    const txSheet = {
      getName: () => 'Transactions',
      getLastRow: () => rows.length,
      getRange: (r, col, h, w) => ({
        getValues: () => { getValuesCount++; return rows.slice(r - 1, r - 1 + h).map(row => row.slice(col - 1, col - 1 + w)); }
      })
    };
    const ss = { getId: () => 'ss-1000-rows', getSheetByName: name => name === 'Transactions' ? txSheet : null };

    const res1 = c.flagExistingDuplicates([{ date: '10.11.2026', account: 'DBS CC SGD', amount: 12.5, currency: 'SGD', where: 'Fair Price Store 0', type: 'Расходы' }], ss);
    assert.equal(getValuesCount, 1);
    assert.ok(res1[0].flags.includes('possible_duplicate'));
    assert.equal(res1[0].dedupe_key.length, 64, 'Proposal item keeps 64-char SHA-256 dedupe_key');

    const cachedRaw = cache.get('tx_dedupe_idx_v1_ss-1000-rows');
    assert.ok(cachedRaw, '1,000-row compact dedupe index cached in CacheService');
    const utf8Bytes = c.utf8ByteLength(cachedRaw);
    assert.ok(utf8Bytes < 80000, `Compact index UTF-8 bytes (${utf8Bytes}) well below 90 KB limit`);

    // Second call hits cache with 0 sheet getValues reads!
    const res2 = c.flagExistingDuplicates([{ date: '10.11.2026', account: 'DBS CC SGD', amount: 12.5, currency: 'SGD', where: 'Fair Price Store 0', type: 'Расходы' }], ss);
    assert.equal(getValuesCount, 1, 'Warm cache serves flagExistingDuplicates with 0 sheet reads');
    assert.ok(res2[0].flags.includes('possible_duplicate'));

    // If a row is manually appended in Google Sheets (lastRow changes), cache misses safely and reloads live!
    rows.push(['28.11.2026', 'DBS CC SGD', 'Расходы', 99.99, 99.99, 0, 0, 'Рестораны', 'New Manual Row', '', 'Wants']);
    const res3 = c.flagExistingDuplicates([{ date: '28.11.2026', account: 'DBS CC SGD', amount: 99.99, currency: 'SGD', where: 'New Manual Row', type: 'Расходы' }], ss);
    assert.equal(getValuesCount, 2, 'lastRow change triggers live sheet reload');
    assert.ok(res3[0].flags.includes('possible_duplicate'));
  });

  test('Speed: syncTripLedgerAfterWrite skips Отдых 2027 Plan read on non-trip rows (zero implicit flush) and catches raw_where/description/raw_snippet', c => {
    let tripSheetOpened = 0;
    const ss = {
      getSheetByName: name => {
        if (name === 'Отдых 2027 Plan') tripSheetOpened++;
        return null;
      }
    };
    c.syncTripLedgerAfterWrite([], {
      dryRun: false,
      writtenRows: [{ date: '10.11.2026', account: 'DBS CC SGD', type: 'Расходы', amount: 15, where: 'Grab', category: 'Транспорт', notes: '' }]
    }, ss);
    assert.equal(tripSheetOpened, 0, 'Non-trip row never opens Отдых 2027 Plan');

    // raw_where containing [Trip: London] still triggers sync
    c.syncTripLedgerAfterWrite([], {
      dryRun: false,
      writtenRows: [{ date: '10.11.2026', account: 'DBS CC SGD', type: 'Расходы', amount: 150, where: 'British Airways', raw_where: 'BA [Trip: London]', category: 'Транспорт', notes: '' }]
    }, ss);
    assert.equal(tripSheetOpened, 1);

    // raw_snippet containing WISE on DBS SGD inflow still triggers sync
    c.syncTripLedgerAfterWrite([], {
      dryRun: false,
      writtenRows: [{ date: '10.11.2026', account: 'DBS SGD', type: 'Получение денег', amount: 500, where: 'FAST Inward', raw_snippet: 'WISE ASIA-PACIFIC', notes: '' }]
    }, ss);
    assert.equal(tripSheetOpened, 2);
  });

  test('Speed: saveMerchantAliasesBatch batches Merchants R/W, deduplicates intra-batch new merchants, and enforces 9 KB UTF-8 cap', c => {
    const props = {};
    let propWrites = 0;
    c.PropertiesService.getScriptProperties = () => ({
      getProperty: k => props[k] || null,
      setProperty: (k, v) => { propWrites++; props[k] = String(v); }
    });
    const mRows = [['Merchant', 'Category', 'Count', 'Last Seen', 'Aliases']];
    let sheetReads = 0, sheetWrites = 0;
    const mSheet = {
      getLastRow: () => mRows.length,
      getLastColumn: () => 5,
      getRange: (r, col, h, w) => ({
        getValues: () => { sheetReads++; return mRows.slice(r - 1, r - 1 + h); },
        setValues: vals => { sheetWrites++; vals.forEach((v, idx) => { mRows[r - 1 + idx] = v; }); }
      }),
      appendRow: row => { sheetWrites++; mRows.push(row); }
    };
    c.initializeLearningStore = () => mSheet;

    c.saveMerchantAliasesBatch([
      { rawWhere: 'NEW CAFE 1', canonicalWhere: 'New Cafe', category: 'Рестораны' },
      { rawWhere: 'NEW CAFE 2', canonicalWhere: 'New Cafe', category: 'Рестораны' },
      { rawWhere: 'ALPHA MART', canonicalWhere: 'Alpha Mart', category: 'Продукты' }
    ]);
    assert.equal(propWrites, 1, 'ScriptProperties written once for entire batch');
    assert.equal(sheetWrites, 1, 'New merchants appended in 1 batch setValues');
    assert.equal(mRows.length, 3, 'Duplicate intra-batch new merchant collapsed to 1 row');
    assert.equal(mRows[1][0], 'New Cafe');
    assert.equal(mRows[1][2], 2, 'Count accumulated to 2 for repeated new merchant');
    assert.match(mRows[1][4], /NEW CAFE 1/);
    assert.match(mRows[1][4], /NEW CAFE 2/);

    // Verify 9 KB UTF-8 cap with Cyrillic categories
    const huge = {};
    for (let i = 0; i < 160; i++) {
      huge['магазин_номер_' + i] = { canonical: 'Магазин ' + i, category: 'Школа & Детский сад' };
    }
    props.MERCHANT_ALIASES = JSON.stringify(huge);
    c.saveMerchantAliasesBatch([{ rawWhere: 'FRESH SHOP', canonicalWhere: 'Fresh Shop', category: 'Продукты' }]);
    assert.ok(c.utf8ByteLength(props.MERCHANT_ALIASES) <= 8500, 'MERCHANT_ALIASES capped under 8,500 UTF-8 bytes');
    assert.ok(JSON.parse(props.MERCHANT_ALIASES)['fresh shop'], 'Newly added entry preserved after eviction');
  });

  test('Speed: plain text routes to gemini-3.5-flash-lite MINIMAL, deterministic shorthand hits in 0ms and rejects multi-item/refunds', c => {
    loadFiles(c, ['provider.gs', 'gemini.gs']);
    c.PropertiesService.getScriptProperties().setProperty('GEMINI_API_KEY', 'k-test');
    c.getCategoryBucketMap = () => ({ 'Транспорт': 'Needs', 'Рестораны': 'Wants', 'Продукты': 'Needs' });
    c.getLearnedMerchantsContext = () => [
      { merchant: 'Grab', category: 'Транспорт', count: 10, aliases: ['grab'] },
      { merchant: 'Fair Price', category: 'Продукты', count: 20, aliases: ['fairprice'] }
    ];
    c.flagExistingDuplicates = rows => rows;

    const seenModels = [];
    c.UrlFetchApp = {
      fetch: (url, opts) => {
        const m = /models\/([^:]+):generateContent/.exec(url)[1];
        const body = JSON.parse(opts.payload);
        seenModels.push({ model: m, thinking: body.generationConfig.thinkingConfig.thinkingLevel });
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({
            candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify([{
              date: '10.11.2026', account: 'DBS CC SGD', type: 'Расходы', amount: 12.5, currency: 'SGD', amount_sgd: 12.5,
              where: 'Lunch Spot', category: 'Рестораны', confidence: { amount: 1, date: 1, category: 0.9 },
              needs_review: false, flags: [], source: 'text', raw_snippet: 'lunch 12.50'
            }]) }] } }]
          })
        };
      }
    };

    // 1. Exact learned shorthand hits in 0ms with 0 Gemini calls
    const fast = c.extractTransactions([{ text: 'grab 14.20' }], { todayDate: '10.11.2026' });
    assert.equal(seenModels.length, 0, 'Exact learned shorthand bypasses Gemini completely');
    assert.equal(fast[0].where, 'Grab');
    assert.equal(fast[0].amount, 14.2);
    assert.equal(fast[0].date, '10.11.2026');
    assert.equal(fast[0].category, 'Транспорт');

    // 2. Multi-item / refund / non-exact plain text NEVER hits shorthand, routes to gemini-3.5-flash-lite MINIMAL
    c.extractTransactions([{ text: 'grab 12.50 grab 18.40' }], { todayDate: '10.11.2026' });
    c.extractTransactions([{ text: 'grab refund 15' }], { todayDate: '10.11.2026' });
    c.extractTransactions([{ text: 'lunch 12.50' }], { todayDate: '10.11.2026' });
    assert.equal(seenModels.length, 3);
    seenModels.forEach(s => {
      assert.equal(s.model, 'gemini-3.5-flash-lite');
      assert.equal(s.thinking, 'MINIMAL');
    });
  });

  test('Speed: parallel vision fetchAll runs Pass 1 + Pass 2 concurrently and links branch/corporate receipt headers', c => {
    loadFiles(c, ['provider.gs', 'gemini.gs']);
    c.PropertiesService.getScriptProperties().setProperty('GEMINI_API_KEY', 'k-test');
    c.getCategoryBucketMap = () => ({ 'Авто': 'Needs', 'Продукты': 'Needs' });
    c.getLearnedMerchantsContext = () => [{ merchant: 'Shell', category: 'Авто', count: 5, aliases: [] }];
    c.readReceiptProducts = () => [];
    c.flagExistingDuplicates = rows => rows;

    let fetchAllCalls = 0;
    c.UrlFetchApp = {
      fetchAll: reqs => {
        fetchAllCalls++;
        assert.equal(reqs.length, 2, 'Pass 1 + Pass 2 dispatched together in 1 fetchAll');
        return [
          {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({
              candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify([{
                date: '10.11.2026', account: 'DBS CC SGD', type: 'Расходы', amount: 88.5, currency: 'SGD', amount_sgd: 88.5,
                where: 'Shell', category: 'Авто', confidence: { amount: 1, date: 1, category: 0.95 },
                needs_review: false, flags: [], source: 'receipt', raw_snippet: 'SHELL EASTERN PETROLEUM', has_itemized_lines: true
              }]) }] } }]
            })
          },
          {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({
              candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
                document_type: 'itemized_receipt',
                receipts: [{
                  merchant: 'SHELL EASTERN PETROLEUM', date: '10.11.2026', currency: 'SGD',
                  receipt_total: 88.5, receipt_discount: 0, receipt_charges: 0, confidence: 0.95,
                  line_items: [{
                    raw_text: 'FuelSave98 30.00L', item_name: 'FuelSave98 petrol', product_key: 'fuelsave98_petrol',
                    brand: 'Shell', brand_tier: 'unknown', qty: 30, unit: 'l', size: 1,
                    line_total: 88.5, discount: 0, item_category: 'fuel', is_discretionary: false,
                    unit_price: 2.95, unit_price_unit: 'l'
                  }]
                }]
              }) }] } }]
            })
          }
        ];
      },
      fetch: () => { throw new Error('Should not fall back to sequential fetch when fetchAll succeeds'); }
    };

    const rows = c.extractTransactions([{ inlineData: { mimeType: 'image/jpeg', data: 'abc' } }], {});
    assert.equal(fetchAllCalls, 1);
    assert.equal(rows.length, 1);
    assert.ok(rows[0].receipt_capture, 'Corporate header SHELL EASTERN PETROLEUM linked to canonical Shell');
    assert.equal(rows[0].receipt_capture.line_items.length, 1);

    // Unrelated merchant must STILL be rejected!
    const unmatched = c.attachReceiptCaptures(
      [{ date: '10.11.2026', amount: 50, currency: 'SGD', where: 'Cold Storage', source: 'receipt' }],
      { document_type: 'itemized_receipt', receipts: [{ merchant: 'FairPrice', date: '10.11.2026', currency: 'SGD', receipt_total: 50, line_items: [{}] }] },
      true
    );
    assert.equal(unmatched[0].receipt_capture, undefined, 'Unrelated merchants still fail to link');
  });

  test('Speed: /start, /help, and unknown slash commands reply instantly with 0 extractTransactions calls', c => {
    const scriptProps = c.PropertiesService.getScriptProperties();
    scriptProps.setProperty('WEBHOOK_SECRET', 'sec');
    scriptProps.setProperty('AUTHORIZED_CHAT_IDS', '42');
    scriptProps.setProperty('TELEGRAM_BOT_TOKEN', 'tok');
    vm.runInContext('SHEET_FACTS.USERS = { U: { chat_id: "42", active: true } }', c);
    const cache = new Map();
    c.CacheService = { getScriptCache: () => ({ get: k => cache.get(k) || null, put: (k, v) => cache.set(k, v), remove: k => cache.delete(k) }) };
    c.PropertiesService.getUserProperties = () => ({ getProperty: () => null, setProperty: () => {} });
    c.HtmlService = { createHtmlOutput: s => s };
    c.extractTransactions = () => { throw new Error('Slash command must never hit extractTransactions'); };
    const replies = [];
    c.sendTelegramMessage = html => { replies.push(html); return [{ message_id: 1 }]; };

    let uid = 500;
    const send = text => c.doPost({
      parameter: { secret: 'sec' },
      postData: { contents: JSON.stringify({ update_id: ++uid, message: { chat: { id: 42 }, text } }) }
    });
    send('/help');
    send('/start');
    send('/unknowncmd');
    assert.equal(replies.length, 3);
    assert.match(replies[0], /Budget Automation Bot/);
    assert.match(replies[1], /Budget Automation Bot/);
    assert.match(replies[2], /Unknown command/);
  });

  test('Speed: selectOptimalTelegramPhoto picks >=1280x>=600 variant and avoids low-width tall thumbnails', c => {
    const picked = c.selectOptimalTelegramPhoto([
      { file_id: 'small', width: 320, height: 240 },
      { file_id: 'med', width: 800, height: 600 },
      { file_id: 'opt', width: 1280, height: 960 },
      { file_id: 'huge', width: 2560, height: 1920 }
    ]);
    assert.equal(picked.file_id, 'opt');

    const tallPicked = c.selectOptimalTelegramPhoto([
      { file_id: 'narrow', width: 200, height: 1280 },
      { file_id: 'crisp', width: 720, height: 2560 }
    ]);
    assert.equal(tallPicked.file_id, 'crisp', 'Tall scrolling screenshot rejects 200px wide variant');
  });

  test('Speed: /items buildBasketReview runs without acquiring ScriptLock and preserves ledger coverage when LineItems is empty', c => {
    const f = storage(c);
    c.LockService = {
      getScriptLock: () => { throw new Error('Read-only /items must not acquire ScriptLock'); }
    };
    f.ledger.data.push(['10.11.2026', 'DBS CC SGD', 'Расходы', 42.5, 42.5, 0, 0, 'Продукты', 'Fair Price', '', 'Needs']);
    const report = c.buildBasketReview(f.ss, '2026-11', vm.runInContext("new Date('2026-11-20T04:00:00Z')", c));
    assert.equal(report.status, 'insufficient_data');
    assert.equal(report.coverage.ledger, 42.5, 'Empty LineItems still computes Продукты ledger coverage');
  });
};
