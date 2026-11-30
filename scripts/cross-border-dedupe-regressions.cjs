const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function mockWorkbook(c, rows) {
  const sheet = {
    getLastRow: () => rows.length + 1,
    getRange: (startRow, startCol, numRows, numCols) => ({
      getValues: () => rows.slice(startRow - 2, startRow - 2 + numRows)
        .map(r => r.slice(startCol - 1, startCol - 1 + numCols))
    })
  };
  c.SpreadsheetApp = {
    getActiveSpreadsheet: () => ({
      getId: () => 'live-budget-2026',
      getSheetByName: name => (name === 'Transactions' ? sheet : null)
    })
  };
}

function sheetRow(date, account, type, amount, where, category = 'Подписки', notes = '') {
  return [date, account, type, amount, amount, 0, 0, category, where, notes];
}

function item(overrides) {
  return Object.assign({
    date: '22.11.2026',
    account: 'DBS CC SGD',
    type: 'Расходы',
    amount: 30.30,
    amount_sgd: 30.30,
    currency: 'SGD',
    category: 'Подписки',
    where: 'OpenAI - Chat GPT',
    confidence: { amount: 0.99, date: 0.99, category: 0.99 },
    flags: [],
    needs_review: false
  }, overrides);
}

module.exports = test => {
  test('cross-border ~1% fee matcher catches real overseas SGD pairs within ±1 day and rejects false positives', c => {
    // True positives: exact historical & November 2026 DBS 1% overseas SGD pairs (both orders)
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '22.11.2026', amount: 30.30, amount_sgd: 30.30, where: 'OpenAI - Chat GPT' }),
      item({ date: '22.11.2026', amount: 30.00, amount_sgd: 30.00, where: 'OpenAI - Chat GPT' })
    ), true);
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '22.11.2026', amount: 30.00, amount_sgd: 30.00, where: 'OpenAI - Chat GPT' }),
      item({ date: '22.11.2026', amount: 30.30, amount_sgd: 30.30, where: 'OpenAI - Chat GPT' })
    ), true);
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '23.11.2026', amount: 1.48, amount_sgd: 1.48, where: 'Apple.com' }),
      item({ date: '22.11.2026', amount: 1.49, amount_sgd: 1.49, where: 'Apple.com' })
    ), true);
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '22.11.2026', amount: 1.49, amount_sgd: 1.49, where: 'Apple.com' }),
      item({ date: '23.11.2026', amount: 1.48, amount_sgd: 1.48, where: 'Apple.com' })
    ), true);
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '03.08.2026', amount: 12.10, amount_sgd: 12.10, where: 'Spotify' }),
      item({ date: '03.08.2026', amount: 11.98, amount_sgd: 11.98, where: 'Spotify' })
    ), true);
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '26.11.2026', amount: 20.29, amount_sgd: 20.29, where: 'Adobe' }),
      item({ date: '25.11.2026', amount: 20.09, amount_sgd: 20.09, where: 'Adobe' })
    ), true);
    // Month-end and year-end ±1 day boundaries
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '01.12.2026', amount: 30.30, amount_sgd: 30.30, where: 'OpenAI - Chat GPT' }),
      item({ date: '30.11.2026', amount: 30.00, amount_sgd: 30.00, where: 'OpenAI - Chat GPT' })
    ), true);
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '01.01.2027', amount: 30.30, amount_sgd: 30.30, where: 'OpenAI - Chat GPT' }),
      item({ date: '31.12.2026', amount: 30.00, amount_sgd: 30.00, where: 'OpenAI - Chat GPT' })
    ), true);

    // False-positive guards
    // 1. Exact same amount on consecutive days (daily coffee/transit) must NOT match
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '17.11.2026', amount: 4.49, amount_sgd: 4.49, where: 'Luckin Coffee' }),
      item({ date: '16.11.2026', amount: 4.49, amount_sgd: 4.49, where: 'Luckin Coffee' })
    ), false);
    // 2. ±2 days apart is outside the ±1 day window
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '24.11.2026', amount: 30.30, amount_sgd: 30.30, where: 'OpenAI - Chat GPT' }),
      item({ date: '22.11.2026', amount: 30.00, amount_sgd: 30.00, where: 'OpenAI - Chat GPT' })
    ), false);
    // 3. Different accounts must NOT match
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '22.11.2026', account: 'DBS SGD', amount: 30.30, amount_sgd: 30.30 }),
      item({ date: '22.11.2026', account: 'DBS CC SGD', amount: 30.00, amount_sgd: 30.00 })
    ), false);
    // 4. Opposite cash-flow direction (expense vs refund/inflow) must NOT match
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '22.11.2026', type: 'Доходы - лёгкие деньги', amount: 30.00, amount_sgd: 30.00 }),
      item({ date: '22.11.2026', type: 'Расходы', amount: 30.30, amount_sgd: 30.30 })
    ), false);
    // 5. Amounts outside the ~1% fee band must NOT match (e.g. two Grab rides 15.70 vs 15.80 = 0.64%, or 2% diff 1.00 vs 1.02)
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '15.08.2026', amount: 15.80, amount_sgd: 15.80, where: 'Grab' }),
      item({ date: '15.08.2026', amount: 15.70, amount_sgd: 15.70, where: 'Grab' })
    ), false);
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '22.11.2026', amount: 1.02, amount_sgd: 1.02, where: 'Apple.com' }),
      item({ date: '22.11.2026', amount: 1.00, amount_sgd: 1.00, where: 'Apple.com' })
    ), false);
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '22.11.2026', amount: 31.00, amount_sgd: 31.00, where: 'OpenAI - Chat GPT' }),
      item({ date: '22.11.2026', amount: 30.00, amount_sgd: 30.00, where: 'OpenAI - Chat GPT' })
    ), false);
    // 6. Foreign currency without SGD equivalent must NOT compare raw foreign value to SGD
    assert.equal(c.isCrossBorderFeeDuplicateMatch(
      item({ date: '22.11.2026', currency: 'USD', amount: 30.00, amount_sgd: null }),
      item({ date: '22.11.2026', currency: 'SGD', amount: 30.30, amount_sgd: 30.30 })
    ), false);
    // 7. Invalid rollover calendar dates rejected
    assert.equal(c.parseNormalizedDateUtcMs('31.02.2026'), null);
  });

  test('flagExistingDuplicates warns on sheet & intra-batch ~1% fee duplicates, respects force_add, and renders clear Telegram UI', c => {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'telegramUI.gs'), 'utf8'), c);
    mockWorkbook(c, [
      sheetRow('22.11.2026', 'DBS CC SGD', 'Расходы', 30.00, 'OpenAI - Chat GPT'),
      sheetRow('22.11.2026', 'DBS CC SGD', 'Расходы', 1.49, 'Apple.com'),
      sheetRow('16.11.2026', 'DBS CC SGD', 'Расходы', 4.49, 'Luckin Coffee', 'Рестораны')
    ]);

    const flagged = c.flagExistingDuplicates([
      item({ date: '22.11.2026', amount: 30.30, amount_sgd: 30.30, where: 'OpenAI - Chat GPT' }),
      item({ date: '23.11.2026', amount: 1.48, amount_sgd: 1.48, where: 'Apple.com' }),
      item({ date: '17.11.2026', amount: 4.49, amount_sgd: 4.49, where: 'Luckin Coffee', category: 'Рестораны' }),
      // Intra-batch ~1% fee pair (both submitted together before either is in the sheet)
      item({ date: '25.11.2026', amount: 20.09, amount_sgd: 20.09, where: 'Adobe' }),
      item({ date: '26.11.2026', amount: 20.29, amount_sgd: 20.29, where: 'Adobe' })
    ]);

    // OpenAI 30.30 vs existing 30.00
    assert.ok(flagged[0].flags.includes('possible_duplicate'));
    assert.equal(flagged[0].needs_review, true);
    assert.equal(flagged[0].duplicate_match.kind, 'cross_border_fee');
    assert.equal(flagged[0].duplicate_match.amount, 30.00);
    assert.equal(flagged[0].duplicate_match.date, '22.11.2026');
    assert.equal(flagged[0].receipt_existing_purchase, false);

    // Apple.com 1.48 (23.11) vs existing 1.49 (22.11)
    assert.ok(flagged[1].flags.includes('possible_duplicate'));
    assert.equal(flagged[1].duplicate_match.kind, 'cross_border_fee');
    assert.equal(flagged[1].duplicate_match.amount, 1.49);
    assert.equal(flagged[1].duplicate_match.date, '22.11.2026');

    // Consecutive-day Luckin Coffee 4.49 stays clean
    assert.equal(flagged[2].flags.includes('possible_duplicate'), false);
    assert.equal(flagged[2].duplicate_match, undefined);

    // Intra-batch Adobe pair: first clean, second flagged with intra_batch=true
    assert.equal(flagged[3].flags.includes('possible_duplicate'), false);
    assert.ok(flagged[4].flags.includes('possible_duplicate'));
    assert.equal(flagged[4].duplicate_match.intra_batch, true);
    assert.equal(flagged[4].duplicate_match.amount, 20.09);

    // Telegram proposal card and Duplicate Intercept wizard show the matched charge details
    const proposalHtml = c.formatTransactionConfirmationHtml([flagged[1]]);
    assert.match(proposalHtml, /~1% cross-border fee duplicate/);
    assert.match(proposalHtml, /Apple\.com/);
    assert.match(proposalHtml, /S\$1\.49 on 22\.11\.2026/);

    let wizardText = '';
    c.editTelegramMessage = (_chat, _msg, text) => { wizardText = text; };
    c.sendDuplicateWizardMessage('42', 100, 'tok', flagged, 1);
    assert.match(wizardText, /Matches recorded charge: <b>Apple\.com<\/b> — S\$1\.49 on 22\.11\.2026/);
    c.sendDuplicateWizardMessage('42', 100, 'tok', flagged, 4);
    assert.match(wizardText, /Matches another item in this batch: <b>Adobe<\/b> — S\$20\.09 on 25\.11\.2026/);

    // force_add bypasses flagging; editing away clears stale duplicate_match
    const forced = c.flagExistingDuplicates([item({ date: '22.11.2026', amount: 30.30, amount_sgd: 30.30, flags: ['force_add'] })]);
    assert.equal(forced[0].flags.includes('possible_duplicate'), false);

    const editedAway = c.flagExistingDuplicates([{ ...flagged[0], date: '28.11.2026', flags: ['possible_duplicate'] }]);
    assert.equal(editedAway[0].flags.includes('possible_duplicate'), false);
    assert.equal(editedAway[0].duplicate_match, undefined);
  });
};
