// Offline regression tests for Step 3: Promoted Summary + CashCoverage v3 on 2026, CapitalPlan 2026,
// ETF - STI check-in wiring, Loans tracker (/loans), Multimodal /checkin flow, and Coach Portfolio Health Watch.
const assert = require('node:assert/strict');
const vm = require('node:vm');

function parseA1(a1) {
  const match = String(a1).match(/^\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/);
  assert.ok(match, 'Unsupported A1 range: ' + a1);
  const toCol = s => [...s].reduce((acc, ch) => acc * 26 + ch.charCodeAt(0) - 64, 0);
  const col = toCol(match[1]);
  const row = Number(match[2]);
  const endCol = match[3] ? toCol(match[3]) : col;
  const endRow = match[4] ? Number(match[4]) : row;
  return { row, col, height: endRow - row + 1, width: endCol - col + 1 };
}

function makeWorkbook(sheetsSpec, id = 'wb-step3') {
  const sheets = {};
  Object.entries(sheetsSpec).forEach(([name, spec]) => {
    const initialRows = Array.isArray(spec) ? spec : spec.values;
    const explicitFormulas = (!Array.isArray(spec) && spec.formulas) ? spec.formulas : null;
    const values = initialRows.map(r => r.slice());
    const formulas = initialRows.map((r, ri) => r.map((cell, ci) => {
      if (explicitFormulas && explicitFormulas[ri] && explicitFormulas[ri][ci] !== undefined) {
        return explicitFormulas[ri][ci];
      }
      return (typeof cell === 'string' && cell.startsWith('=')) ? cell : '';
    }));
    sheets[name] = {
      _values: values,
      _formulas: formulas,
      getName: () => name,
      getLastRow: () => values.length,
      getLastColumn: () => Math.max(0, ...values.map(r => r.length)),
      insertRowBefore: beforeRow => {
        const idx = Math.max(0, beforeRow - 1);
        values.splice(idx, 0, Array(12).fill(''));
        formulas.splice(idx, 0, Array(12).fill(''));
      },
      getRange: (rowOrA1, col, height = 1, width = 1) => {
        let r = rowOrA1, c = col, h = height, w = width;
        if (typeof rowOrA1 === 'string') {
          const p = parseA1(rowOrA1);
          r = p.row; c = p.col; h = p.height; w = p.width;
        }
        const rng = {
          getValues: () => Array.from({ length: h }, (_, ri) =>
            Array.from({ length: w }, (_, ci) => values[r - 1 + ri]?.[c - 1 + ci] ?? '')),
          getDisplayValues: () => Array.from({ length: h }, (_, ri) =>
            Array.from({ length: w }, (_, ci) => {
              const v = values[r - 1 + ri]?.[c - 1 + ci] ?? '';
              return v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
            })),
          getFormulas: () => Array.from({ length: h }, (_, ri) =>
            Array.from({ length: w }, (_, ci) => formulas[r - 1 + ri]?.[c - 1 + ci] ?? '')),
          getValue: () => rng.getValues()[0][0],
          getDisplayValue: () => rng.getDisplayValues()[0][0],
          getFormula: () => rng.getFormulas()[0][0],
          setValues: mat => {
            mat.forEach((rowVals, ri) => rowVals.forEach((val, ci) => {
              values[r - 1 + ri] ||= [];
              formulas[r - 1 + ri] ||= [];
              if (typeof val === 'string' && val.startsWith('=')) {
                formulas[r - 1 + ri][c - 1 + ci] = val;
                if (values[r - 1 + ri][c - 1 + ci] === undefined) values[r - 1 + ri][c - 1 + ci] = 0;
              } else {
                values[r - 1 + ri][c - 1 + ci] = val;
                formulas[r - 1 + ri][c - 1 + ci] = '';
              }
            }));
            return rng;
          },
          setValue: val => rng.setValues([[val]]),
          setFormula: f => {
            formulas[r - 1] ||= [];
            formulas[r - 1][c - 1] = f;
            return rng;
          },
          clearContent: () => {
            for (let ri = 0; ri < h; ri++) {
              for (let ci = 0; ci < w; ci++) {
                if (values[r - 1 + ri]) values[r - 1 + ri][c - 1 + ci] = '';
                if (formulas[r - 1 + ri]) formulas[r - 1 + ri][c - 1 + ci] = '';
              }
            }
            return rng;
          }
        };
        return rng;
      }
    };
  });
  return {
    getId: () => id,
    getName: () => 'Budget Workbook',
    getSpreadsheetTimeZone: () => 'Asia/Singapore',
    getSheetByName: n => sheets[n] || null,
    getSheets: () => Object.values(sheets)
  };
}

function buildPromotedSummarySpec() {
  const values = Array.from({ length: 38 }, () => Array(10).fill(''));
  const formulas = Array.from({ length: 38 }, () => Array(10).fill(''));
  values[0] = ['BUDGET 2026 — EXECUTIVE SUMMARY', '', '', '', '', '', '', 'As of:', new Date('2026-11-28T00:00:00Z'), "Ноябрь'26"];
  values[1] = ['Subtitle', '', '', '', '', '', '', 'USD/SGD:', 1.29, 'SGD/RUB: 63.3'];
  values[4] = [2387957, '', -4758.19, '', 509046, '', -2635783, '', 7134];
  formulas[4][2] = '=CashCoverage!B12';
  values[10] = ['DBS SGD', 'DBS', 87851.54, 'Operating', 'Transactions', 'Live', 'GSU % of Net Worth', '', 0.137, '✓ Within 20%'];
  values[11] = ['DBS CC SGD', 'DBS', -39770.03, 'Headroom', 'Transactions', 'Live', 'GSU % of Liquid Assets', '', 0.643, '⚠ Concentrated (>35%)'];
  values[12] = ['Citibank CC', 'Citibank', -370.70, 'Included', 'Transactions', 'Live', 'Liquid Runway (Months)', '', 14.5, '✓ Strong (>=12m)'];
  values[20] = ['1. Cash', 'SAYE (Syfe / Bank)', 17978.30, 0.004, 'Assets_details'];
  values[22] = ['2. Liquid Inv.', 'STI ETF (DBS Vickers · 6,180 sh)', 35720.40, 0.007, 'Assets_details'];
  values[23] = ['2. Liquid Inv.', 'GSU — GOOG Vested', 327099.00, 0.065, 'Assets_details'];
  values[24] = ['3. Earmarked', 'Kids Funds (Глаша + Тёма)', 227486.00, 0.045, 'Kids'];
  values[28] = ['4. Real Estate', 'Apartment #02-66 (Keppel Bay)', 3200000, 0.637, 'Manual'];
  values[29] = ['TOTAL ASSETS', 'Gross Assets', 5023740, 1, 'All'];
  values[31] = ['5. Liability', 'Mortgage (SC — #02-66)', -2321234.72, -0.462, 'Loans'];
  formulas[31][2] = '=-Loans!D6';
  values[32] = ['5. Liability', 'Папа Loan (Multi-currency)', -195923.08, -0.039, '[Automated] Папа debt'];
  values[33] = ['5. Liability', 'BMW 640i Loan (DBS)', -78484.64, -0.016, 'Loans'];
  formulas[33][2] = '=-Loans!D7';
  values[34] = ['TOTAL DEBT', 'All Liabilities', -2635783, -0.525, 'Cards + Loans', '', '100% Automated'];
  values[35] = ['NET WORTH', 'Total Net Worth (Vested, SGD)', 2387957, 0.475, 'Single Source'];
  return { values, formulas };
}

function buildLoansSheetRows() {
  const rows = Array.from({ length: 42 }, () => Array(11).fill(''));
  rows[4] = ['Facility / Liability', 'Lender', "Anchor (Nov'26)", 'Live Principal (SGD)', 'Annual EIR', 'Monthly Cash', 'Monthly CPF OA', 'Monthly Interest', 'Monthly Principal', 'Est. Remaining', 'Rule'];
  rows[5] = ['SC Mortgage — #02-66 (Keppel Bay)', 'Standard Chartered', 2321234.72, 2321234.72, 0.0235, 6196.04, 2000, 4545.75, 3650.29, '413 mos (34.5 yrs)', 'Auto'];
  rows[6] = ['BMW 640i Loan (HP HPR146871H)', 'DBS Bank', 78484.64, 78484.64, 0.0518, 2707, 0, 338.79, 2368.21, '31 mos (Jun 2029)', 'Auto'];
  rows[7] = ['Папа Loan (Multi-currency Family)', 'Family (USD/EUR/SGD)', 195923.08, 195923.08, 0, 1214.11, 0, 0, 1214.11, 'FX Waterfall + P4', 'Live'];
  rows[8] = ['TOTAL NON-CARD DEBT', 'All 3 Facilities', 2595642.44, 2595642.44, 0.0226, 10117.15, 2000, 4884.54, 7232.61, 'Debt/Gross: 51.7%', '100% automated'];
  rows[11] = [46356, 'Nov 2026', 6196.04, 2000, 8196.04, 4552.9, 3643.14, '', 2321234.72, '✓ Verified Anchor', 'Anchor'];
  rows[12] = [46387, 'Dec 2026', 0, 0, 0, 0, 0, '', 2321234.72, 'Scheduled', 'Live'];
  rows[28] = [46356, 'Nov 2026', 2707, 0, 2707, 348.97, 2358.03, '', 78484.64, '✓ Verified Anchor', 'Anchor'];
  rows[29] = [46387, 'Dec 2026', 0, 0, 0, 0, 0, '', 78484.64, 'Scheduled', 'Live'];
  return rows;
}

function buildCheckinFixtureSheets() {
  const accounts = [
    ['Order', 'Account ID', 'Asset', 'Active', 'Method', 'Input currency', 'Tracked scope', 'Price symbol', 'FX pair', 'Previous units or basis'],
    [1, 'saye', 'SAYE', true, 'Manual balance', 'SGD', 'SAYE bank balance', '', '', ''],
    [2, 'ibkr_v', 'ETF - IBRK V', true, 'Manual balance', 'SGD', 'IBKR Home total', '', '', ''],
    [3, 'goog', 'GSU GOOG', true, 'Holdings × price', 'USD', 'Vested GOOG shares', 'NASDAQ:GOOG', 'USDSGD', 930.718],
    [4, 'layan', 'Illiquid - Layan', true, 'Valuation × FX', 'THB', 'Layan basis', '', 'THBSGD', 7000000],
    [5, 'sti_etf', 'ETF - STI', true, 'Holdings × price', 'SGD', '6,180 SGX:ES3 units', 'SGX:ES3', '', 6180]
  ];
  const details = [
    ['Дата', 'Актив', 'Действие', 'Пополнение', 'На счету до', 'На счету после', 'Доходность', 'Цена', 'Куплено', 'Всего', 'Комментарии', 'Check-in key'],
    [46356, 'SAYE', 'Value check-in', 0, 17978.30, 17978.30, '', '', '', '', 'DRAFT 2026-11|saye', '2026-11|saye'],
    [46356, 'ETF - IBRK V', 'Value check-in', 0, 125454.30, 125454.30, '', '', '', '', 'DRAFT 2026-11|ibkr_v', '2026-11|ibkr_v'],
    [46356, 'GSU GOOG', 'Value check-in', 0, 327099.00, 327099.00, '', 351.45, 0, 930.718, 'DRAFT 2026-11|goog', '2026-11|goog'],
    [46356, 'Illiquid - Layan', 'Value check-in', 0, 266693.00, 266693.00, '', '', '', '', 'DRAFT 2026-11|layan', '2026-11|layan'],
    [46356, 'ETF - STI', 'Value check-in', 0, 35720.40, 35720.40, '', 5.78, 0, 6180, 'DRAFT 2026-11|sti_etf', '2026-11|sti_etf']
  ];
  const checkinsValues = [
    ['Month', 'Asset', 'Status', 'Confirmed SGD', 'Valuation as-of', 'Evidence', 'Existing draft SGD', 'Ledger row', 'Check-in key', 'Currency', 'Native', 'FX', 'FX date', 'Quote', 'Quote date', 'Units', 'Cash', 'Scope', 'Captured at', 'Locked at', 'Flows checked', 'Notes', 'Expected'],
    [46356, 'SAYE', 'Pending', '', '', '', 17978.30, 2, '2026-11|saye', 'SGD', '', '', '', '', '', '', '', 'SAYE', '', '', 'Pending', '', 5],
    [46356, 'ETF - IBRK V', 'Pending', '', '', '', 125454.30, 3, '2026-11|ibkr_v', 'SGD', '', '', '', '', '', '', '', 'IBKR V', '', '', 'Pending', '', 5],
    [46356, 'GSU GOOG', 'Pending', '', '', '', 327099.00, 4, '2026-11|goog', 'USD', '', '', '', '', '', 930.718, '', 'GOOG', '', '', 'Pending', '', 5],
    [46356, 'Illiquid - Layan', 'Pending', '', '', '', 266693.00, 5, '2026-11|layan', 'THB', '', '', '', '', '', '', '', 'Layan', '', '', 'Pending', '', 5],
    [46356, 'ETF - STI', 'Pending', '', '', '', 35720.40, 6, '2026-11|sti_etf', 'SGD', '', '', '', '', '', 6180, '', 'STI ETF', '', '', 'Pending', '', 5]
  ];
  const checkinsFormulas = checkinsValues.map((r, i) => {
    const f = Array(23).fill('');
    if (i >= 1) f[7] = `=IFERROR(MATCH(I${i + 1};Assets_details!$L:$L;0);"")`;
    return f;
  });
  return {
    Asset_checkin_accounts: accounts,
    Assets_details: details,
    Asset_checkins: { values: checkinsValues, formulas: checkinsFormulas }
  };
}

module.exports = test => {
  test('Step 3: cash_coverage_v3 validates cleanly on active-year Budget 2026 (DATE(YEAR(TODAY())...))', c => {
    const v3Formulas = c.buildCashCoverageRowsV3();
    // Override B3 to active-year formula used in promoted Budget 2026
    const activeFormulas = v3Formulas.map(r => r.slice());
    activeFormulas[2][1] = '=DATE(YEAR(TODAY());MONTH(TODAY());1)';

    const vm = require('node:vm');
    const nov1 = vm.runInContext("new Date('2026-11-01T00:00:00Z')", c);
    const nov28 = vm.runInContext("new Date('2026-11-28T08:00:00Z')", c);
    const ccValues = activeFormulas.map(r => r.map(v => (typeof v === 'string' && v.startsWith('=')) ? 0 : v));
    ccValues[1][1] = "Ноябрь'26";
    ccValues[2][1] = nov1;
    ccValues[3][1] = 9050;
    ccValues[4][1] = 0;
    ccValues[5][1] = 52469;
    ccValues[6][1] = 47710.81;
    ccValues[7][1] = nov28;
    ccValues[11][1] = -4758.19;
    ccValues[22][0] = 'Отложения';
    ccValues[22][4] = 8000;
    ccValues[24][1] = 43419;

    const wb = makeWorkbook({
      Summary: buildPromotedSummarySpec(),
      CashCoverage: { values: ccValues, formulas: activeFormulas },
      "Ноябрь'26": [[ '', nov1 ]]
    }, 'wb-2026');

    const cov = c.readCashCoverage(wb, nov28);
    assert.equal(cov.status, 'available', cov.reason || '');
    assert.equal(cov.source, 'CashCoverage!B12');
    assert.equal(cov.amount_sgd, -4758.19);
    assert.equal(cov.saye_balance_sgd, 17978.30);
    assert.equal(cov.unpaid_savings_plan_sgd, 8000);
  });

  test('Step 3: CapitalPlan reader & /tax Telegram summary support both 2026 (Yr-2 PR) and 2027 (Yr-3 PR)', c => {
    const cpRows26 = Array.from({ length: 46 }, () => Array(9).fill(''));
    cpRows26[0][0] = 'BUDGET 2026 — CAPITAL & IRAS TAX-RELIEF PLAN (YA 2027)';
    cpRows26[9] = ['Mandatory CPF', 20400, 15300, 35700, 32900, 2800];
    cpRows26[10] = ['CPF Top-Up', 8000, 8000, 16000, 0, 16000];
    cpRows26[11] = ['SRS', 15300, 15300, 30600, 0, 30600];
    cpRows26[15] = ['Headroom', 27300, 40400, 67700];
    cpRows26[16] = ['IPC Charity', 10920, 16160, 27080, 1279, 25801];
    cpRows26[18] = ['Tax Saved', 11638, 11466, 23104, 735, 22369, '', '23% Val / 18% Rita Yr-2 PR'];
    cpRows26[24] = ['IPC Standing', 120, 1440];
    cpRows26[32] = ['TOTAL 2026 PURE CASH POOL', 191637, 184045];
    cpRows26[38] = ['P3 SAYE', 128877, 26856, 102022];
    cpRows26[39] = ['SUBTOTAL P1-P3', 258919, 85775, 174423, 1.35, -67282];
    cpRows26[40] = ['P4 Papa Loan', 0, 22068, 195923];
    cpRows26[43] = ['2026 GSU Vests', 193007, 193007];

    const wb26 = makeWorkbook({ CapitalPlan: cpRows26 }, 'wb-2026');
    const st26 = c.readCapitalPlanStatus(wb26);
    assert.equal(st26.plan_year, 2026);
    assert.equal(st26.charity_target_cash_sgd, 27080);
    assert.equal(st26.charity_remaining_cash_sgd, 25801);
    const html26 = c.renderCapitalPlanTelegramSummary(st26);
    assert.match(html26, /CapitalPlan \(2026\)/);
    assert.match(html26, /23% Val \/ 18% Rita Yr-2 PR/);
    assert.match(html26, /into Q1 2027 bonus/);
  });

  test('Step 3: /loans reads SC Mortgage, BMW 640i, and Папа Loan with LTV and monthly equity build', c => {
    const wb = makeWorkbook({
      Summary: buildPromotedSummarySpec(),
      Loans: buildLoansSheetRows()
    });
    const loans = c.readLoansStatus(wb);
    assert.ok(loans);
    assert.equal(loans.sc_mortgage.live_principal_sgd, 2321234.72);
    assert.equal(loans.bmw_loan.live_principal_sgd, 78484.64);
    assert.equal(loans.papa_loan.live_principal_sgd, 195923.08);
    assert.equal(loans.home_ltv_pct, 72.5);
    assert.equal(loans.home_equity_sgd, 878765.28);

    const html = c.renderLoansTelegramSummary(loans);
    assert.match(html, /Household Loans &amp; Amortization/);
    assert.match(html, /S\$2,595,642/);
    assert.match(html, /LTV 72\.5%/);
    assert.match(html, /BMW 640i Auto Loan/);
  });

  test('Step 3: /checkin parses text & screenshot entries, confirms interactively, and locks Assets_details, Asset_checkins & Loans', c => {
    const cacheMap = new Map();
    c.CacheService = {
      getScriptCache: () => ({
        get: k => cacheMap.get(k) || null,
        put: (k, v) => { cacheMap.set(k, String(v)); },
        remove: k => { cacheMap.delete(k); }
      })
    };
    c.LockService = { getScriptLock: () => ({ hasLock: () => false, tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) };

    const sheetsSpec = Object.assign({
      Summary: buildPromotedSummarySpec(),
      Loans: buildLoansSheetRows()
    }, buildCheckinFixtureSheets());
    const wb = makeWorkbook(sheetsSpec);
    c.SpreadsheetApp.getActiveSpreadsheet = () => wb;

    // 1. Status check before locking
    const st0 = c.readAssetCheckinStatus(wb, new Date('2026-11-28T10:00:00Z'));
    assert.equal(st0.month, '2026-11');
    assert.equal(st0.expected_count, 5);
    assert.equal(st0.locked_count, 0);
    const statusHtml = c.renderCheckinStatusTelegram(st0, c.readPortfolioHealthStatus(wb, new Date('2026-11-28T10:00:00Z')));
    assert.match(statusHtml, /0 \/ 5 Locked/);
    assert.match(statusHtml, /sti_etf/);

    // 2. Parse multi-entry text check-in (SGD balance, share count, unchanged basis, and loan override)
    const prop = c.prepareTelegramCheckinProposal({
      ss: wb,
      asOf: new Date('2026-11-28T12:00:00Z'),
      textArgs: 'saye 18500.50, goog 977.08 sh, layan unchanged, sti 6180 sh, mortgage 2317580.10'
    });
    assert.equal(prop.status, 'ready');
    assert.equal(prop.proposal.entries.length, 5);
    assert.match(prop.html, /SAYE/);
    assert.match(prop.html, /SC Mortgage/);

    // 3. Commit pending check-in
    const commitRes = c.commitPendingCheckin(prop.token, wb, new Date('2026-11-28T12:05:00Z'));
    assert.equal(commitRes.status, 'committed');
    assert.equal(commitRes.committed.length, 5);
    assert.equal(commitRes.checkin_status.locked_count, 4); // 4 of 5 assets locked (ibkr_v still pending)

    // Verify Assets_details literal writes & preserved key in Column L
    const det = wb.getSheetByName('Assets_details');
    assert.equal(det.getRange('E2').getValue(), 18500.50);
    assert.equal(det.getRange('L2').getValue(), '2026-11|saye');
    assert.equal(det.getRange('J4').getValue(), 977.08);
    assert.equal(det.getRange('L6').getValue(), '2026-11|sti_etf');

    // Verify Asset_checkins Status='Locked' AND Column H MATCH formula preserved!
    const chk = wb.getSheetByName('Asset_checkins');
    assert.equal(chk.getRange('C2').getValue(), 'Locked');
    assert.equal(chk.getRange('D2').getValue(), 18500.50);
    assert.equal(chk.getRange('H2').getFormula(), '=IFERROR(MATCH(I2;Assets_details!$L:$L;0);"")');

    // Verify Loans statement override written to Row 12 Col H (2026-11 anchor row)
    const loans = wb.getSheetByName('Loans');
    assert.equal(loans.getRange('H12').getValue(), 2317580.10);

    // Double-tap returns already_processed idempotently
    assert.equal(c.commitPendingCheckin(prop.token, wb).status, 'already_processed');

    // 4. Multimodal screenshot check-in via Gemini mock
    c.PropertiesService.getScriptProperties = () => ({
      getProperty: k => (k === 'GEMINI_API_KEY' ? 'test-key' : '')
    });
    c.callGeminiApiWithRetry = () => ({
      text: JSON.stringify({
        entries: [{ id: 'ibkr_v', value: 129100.75, currency: 'SGD', is_units: false, as_of: '2026-11-28', note: 'IBKR Home Value' }]
      }),
      modelUsed: 'mock'
    });
    const mediaProp = c.prepareTelegramCheckinProposal({
      ss: wb,
      asOf: new Date('2026-11-28T13:00:00Z'),
      mediaInputs: [{ mimeType: 'image/png', data: 'iVBORw0KGgo=' }]
    });
    assert.equal(mediaProp.status, 'ready');
    assert.equal(mediaProp.proposal.entries[0].id, 'ibkr_v');
    assert.equal(mediaProp.proposal.entries[0].sgd_value, 129100.75);
    const commitMedia = c.commitPendingCheckin(mediaProp.token, wb, new Date('2026-11-28T13:02:00Z'));
    assert.equal(commitMedia.checkin_status.all_locked, true);
  });

  test('Step 3: Monthly Coach renders Portfolio Health & Check-ins watch and rollover syncs Loans closing principals', c => {
    const sheetsSpec = Object.assign({
      Summary: buildPromotedSummarySpec(),
      Loans: buildLoansSheetRows()
    }, buildCheckinFixtureSheets());
    const wb26 = makeWorkbook(sheetsSpec, 'src-2026');

    const health = c.readPortfolioHealthStatus(wb26, new Date('2026-11-28T10:00:00Z'));
    assert.ok(health);
    assert.equal(health.gsu_concentrated, true);
    assert.equal(health.checkins_locked, 0);
    assert.equal(health.checkins_expected, 5);

    const rendered = c.renderMonthlyReview({
      month_tab: "Ноябрь'26",
      report_month: '2026-11',
      target_header: 'Target month',
      buckets: { savings: { actual: 8000, target: 7345 } },
      mandatory_summary: { paid: 9, unpaid: 2 },
      monthly_review: {
        ordinary_total: 8200,
        ordinary_plan: { amount: 8830 },
        ordinary_variance: -630,
        allocations: { actual: 35000, target: 35061 },
        over_drivers: [],
        discipline: [],
        recommendations: [],
        history: { months: ['2026-06', '2026-07', '2026-08'], ordinary_median: 9100, yoy_same_month: null },
        portfolio_health: health
      }
    });
    assert.match(rendered, /Portfolio Health &amp; Check-ins:/);
    assert.match(rendered, /64\.3%<\/b> of Parents’ liquid assets/);
    assert.match(rendered, /0\/5 locked/);

    // Verify syncYearEndRollover copies closing SC Mortgage & BMW 640i principals into target Loans Row 13/30 Col H
    c.LockService = { getScriptLock: () => ({ hasLock: () => false, tryLock: () => true, releaseLock: () => {} }) };
    wb26.getSheetByName('Loans').getRange('D6').setValue(2317584.43);
    wb26.getSheetByName('Loans').getRange('D7').setValue(76116.43);

    const wb27 = makeWorkbook({
      Transactions: [
        ['Дата', 'Счёт', 'Тип', 'Сумма', 'Сумма в SGD', 'На счете до', 'На счете после', 'Категория', 'Где', 'Заметки', '50/30/20']
      ],
      Loans: buildLoansSheetRows()
    }, 'dst-2027');

    const rollRes = c.syncYearEndRollover(wb26, wb27, { dryRun: false, activate: false, targetYear: 2027 });
    assert.equal(rollRes.status, 'synced');
    assert.deepEqual(JSON.parse(JSON.stringify(rollRes.plan.loansClosing)), {
      scMortgageSgd: 2317584.43,
      bmwLoanSgd: 76116.43
    });
    assert.equal(wb27.getSheetByName('Loans').getRange('H13').getValue(), 2317584.43);
    assert.equal(wb27.getSheetByName('Loans').getRange('H30').getValue(), 76116.43);
  });

  test("Step 3: Dec'26 P0 Closing CapitalPlan, 2027 v3 GOOG→VT DCA CapitalPlan, and shifted Kids Row 29 rollover", c => {
    // 1. Budget 2026 34-row December'26 Closing & P0 Funding Options layout
    const dec26Rows = Array.from({ length: 34 }, () => Array(9).fill(''));
    dec26Rows[0][0] = "BUDGET 2026 — DECEMBER'26 CLOSING & P0 IRAS TAX-CAP FUNDING PLAN (YA 2027 · CUTOFF 31 DEC 2026)";
    dec26Rows[9] = ['Mandatory CPF Employee (Ord. + Bonus Cap)', 20400, 15300, 35700, 32900, 0];
    dec26Rows[10] = ['P0a · CPF Cash Top-Up Relief (RSTU · S$8k each)', 8000, 8000, 16000, 0, 16000];
    dec26Rows[11] = ['P0b · SRS Contribution Relief (S$15.3k each)', 15300, 15300, 30600, 0, 30600];
    dec26Rows[15] = ['Remaining S$80k Cap Headroom (Deduction)', 27300, 40400, 67700];
    dec26Rows[16] = ['P0c · Optimal IPC Charity Cash (at 2.5× IPC)', 10920, 16160, 27080, 1279, 25801];
    dec26Rows[18] = ['Estimated Tax Saved (SRS + RSTU + Charity)', 11638, 11466, 23104, 735, 22369, 'YA 2027 Tax Bill', '23% Val / 18% Rita Yr-2 PR'];
    dec26Rows[22] = ['1. SAYE Liquid Cash Reserve (Summary!C21)', 17978.30];
    dec26Rows[25] = ["TOTAL PURE CASH AVAILABLE FOR DEC'26 P0", 29220.11, 72401, -43180.89];

    const stDec = c.readCapitalPlanStatus(makeWorkbook({ CapitalPlan: dec26Rows }, 'wb-dec26'));
    assert.equal(stDec.plan_year, 2026);
    assert.equal(stDec.dec_closing_mode, true);
    assert.equal(stDec.total_tax_advantaged_remaining_sgd, 72401);
    assert.equal(stDec.estimated_tax_saved_remaining_sgd, 22369);
    assert.equal(stDec.pure_cash_pool_plan_sgd, 29220.11);
    assert.equal(stDec.dec_p0_cash_gap_sgd, -43180.89);

    const decHtml = c.renderCapitalPlanTelegramSummary(stDec);
    assert.match(decHtml, /Dec'26 P0 IRAS Cutoff/);
    assert.match(decHtml, /S\$72,401/);
    assert.match(decHtml, /S\$22,369/);
    assert.match(decHtml, /trim ~S\$43,181 GOOG/);

    // 2. Budget 2027 42-row v3 CapitalPlan with IBKR VT stock deduction & GOOG -> Parents' VT DCA scenarios
    const cp27Rows = Array.from({ length: 42 }, () => Array(9).fill(''));
    cp27Rows[0][0] = 'BUDGET 2027 — CAPITAL & IRAS TAX-RELIEF PLAN (YA 2028 · VAL 23% + RITA 18% YR-3 PR)';
    cp27Rows[9] = ['Mandatory CPF Employee (Ord. + Bonus Cap)', 20400, 20400, 40800, 0, 40800];
    cp27Rows[10] = ['CPF Cash Top-Up Relief (RSTU · S$8k each)', 8000, 8000, 16000, 0, 16000];
    cp27Rows[11] = ['SRS Contribution Relief (S$15.3k each)', 15300, 15300, 30600, 0, 30600];
    cp27Rows[15] = ['Remaining S$80k Cap Headroom (Deduction)', 27300, 35300, 62600];
    cp27Rows[16] = ['Optimal IPC Charity Cash (at 2.5× IPC)', 10920, 14120, 25040, 0, 25040];
    cp27Rows[18] = ['Estimated Tax Saved (SRS + RSTU + Charity)', 11638, 10548, 22186, 0, 22186, 'YA 2028 Tax Bill', '23% Val / 18% Rita Yr-3 PR'];
    cp27Rows[25] = ['TOTAL 2027 PURE CASH CAPITAL POOL', 227720, 0, 227720];
    cp27Rows[31] = ['P2 · Kids Model 2A VT Cash (Net of 91.8 IBKR VT in Stock)', 39858, 0, 39858];
    cp27Rows[32] = ['P3 · Cash-Equivalent Rainy-Day Top-Up (SAYE → S$120k)', 102022, 0, 102022];
    cp27Rows[33] = ['SUBTOTAL P1–P3 CASH COMMITMENTS (Tax + Kids + SAYE)', 188480, 0, 188480, 0.828, 39240];
    cp27Rows[34] = ["P4 · Repay Dad's Loan (Папа Loan — Pure Cash Portion)", 39240, 0, 156699];
    cp27Rows[38] = ['2027 GSU Vests Baseline · Hold 100% GOOG (No VT DCA)', 0, 0];
    cp27Rows[40] = ['Scenario B · 2027 Vests + 25% Trim Existing GOOG → VT', 181775, 15148];

    const st27 = c.readCapitalPlanStatus(makeWorkbook({ CapitalPlan: cp27Rows }, 'wb-2027-v3'));
    assert.equal(st27.plan_year, 2027);
    assert.equal(st27.dec_closing_mode, false);
    assert.equal(st27.cash_left_after_saye_sgd, 39240);
    assert.equal(st27.papa_remaining_ex_gsu_sgd, 156699);
    assert.equal(st27.goog_vt_dca_monthly_scen_b_sgd, 15148);

    const html27 = c.renderCapitalPlanTelegramSummary(st27);
    assert.match(html27, /S\$39,240<\/b> pure cash for <b>Папа Loan<\/b>/);
    assert.match(html27, /Scenario B S\$15,148\/mo GOOG→VT DCA hits &lt;35% GSU/);

    // 3. Kids shifted layout (Row 29 = Total 2026 after Row 13 deleted; Section 3 rows at 34..35)
    c.LockService = { getScriptLock: () => ({ hasLock: () => false, tryLock: () => true, releaseLock: () => {} }) };
    const srcKids = Array.from({ length: 42 }, () => Array(10).fill(''));
    srcKids[28] = ['Total 2026', 24800, 48200, 23400, 120.75, 18100, 39400, 21300, 109.5];
    const dstKids = Array.from({ length: 42 }, () => Array(10).fill(''));
    dstKids[33] = ['2026', 'Глаша (G3)', 0, 0, 0, 0, 0];
    dstKids[34] = ['2026', 'Тёма (Pre-KG)', 0, 0, 0, 0, 0];

    const dstWb = makeWorkbook({
      Transactions: [['Дата', 'Счёт', 'Тип', 'Сумма', 'Сумма в SGD', 'На счете до', 'На счете после', 'Категория', 'Где', 'Заметки', '50/30/20']],
      Kids: dstKids
    }, 'dst-k');
    const rollKids = c.syncYearEndRollover(
      makeWorkbook({ Summary: buildPromotedSummarySpec(), Kids: srcKids }, 'src-k'),
      dstWb,
      { dryRun: false, activate: false, targetYear: 2027 }
    );
    assert.equal(rollKids.plan.kidsSummary2026.glashaVt, 120.75);
    assert.equal(rollKids.plan.kidsSummary2026.temaVt, 109.5);
    assert.equal(dstWb.getSheetByName('Kids').getRange('C34').getValue(), 48200);
    assert.equal(dstWb.getSheetByName('Kids').getRange('G34').getValue(), 120.75);
    assert.equal(dstWb.getSheetByName('Kids').getRange('C35').getValue(), 39400);
    assert.equal(dstWb.getSheetByName('Kids').getRange('G35').getValue(), 109.5);
  });

  test('Step 3: Portfolio Health Watch detects Rainy-Day Runway (SAYE) on Summary!G13:I13 with 4m / S$120k target', c => {
    const sumSpec = buildPromotedSummarySpec();
    sumSpec.values[12][6] = 'Rainy-Day Runway (SAYE)';
    sumSpec.values[12][8] = 0.6;
    sumSpec.values[12][9] = '⚠ Build +S$102k to S$120k';
    const wb = makeWorkbook(Object.assign({ Summary: sumSpec }, buildCheckinFixtureSheets()), 'wb-saye-runway');
    const health = c.readPortfolioHealthStatus(wb, new Date('2026-11-28T00:00:00Z'));
    assert.ok(health);
    assert.equal(health.runway_kind, 'saye');
    assert.equal(health.runway_target_months, 4);
    assert.equal(health.runway_months, 0.6);
    assert.equal(health.runway_low, true);
    const line = c.renderPortfolioHealthCoachLine(health);
    assert.match(line, /SAYE rainy-day cash at <b>S\$17,978<\/b> \(0\.6 mos\) — S\$102,022 below S\$120k target/);
    assert.doesNotMatch(line, /&lt;12m target/);
  });

  test('Step 3: /checkin +/- flows insert dated Deposit/Withdrawal rows before monthly drafts, update draft units/cash, and deduplicate idempotently', c => {
    const cacheMap = new Map();
    c.CacheService = {
      getScriptCache: () => ({
        get: k => cacheMap.get(k) || null,
        put: (k, v) => { cacheMap.set(k, String(v)); },
        remove: k => { cacheMap.delete(k); }
      })
    };
    c.LockService = { getScriptLock: () => ({ hasLock: () => false, tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) };

    const sheetsSpec = Object.assign({
      Summary: buildPromotedSummarySpec(),
      Loans: buildLoansSheetRows()
    }, buildCheckinFixtureSheets());
    const wb = makeWorkbook(sheetsSpec, 'wb-flow');

    // 1. Parse GOOG vest flow (`goog +46.361 sh 2026-11-25`) + SAYE cash deposit (`saye +2000 25.11.2026`)
    const prop = c.prepareTelegramCheckinProposal({
      ss: wb,
      asOf: new Date('2026-11-28T12:00:00Z'),
      textArgs: 'goog +46.361 sh 2026-11-25, saye +2000 25.11.2026'
    });
    assert.equal(prop.status, 'ready');
    assert.equal(prop.proposal.entries.length, 2);
    assert.equal(prop.proposal.entries[0].kind, 'flow');
    assert.equal(prop.proposal.entries[0].flow_action, 'Deposit');
    assert.equal(prop.proposal.entries[0].flow_date_iso, '2026-11-25');
    assert.equal(prop.proposal.entries[0].units_delta, 46.361);
    assert.equal(prop.proposal.entries[0].units, 977.079);
    assert.equal(prop.proposal.entries[1].kind, 'flow');
    assert.equal(prop.proposal.entries[1].id, 'saye');
    assert.equal(prop.proposal.entries[1].flow_sgd, 2000);
    assert.match(prop.html, /Proposed Asset Flow/);
    assert.match(prop.html, /\+46\.361 sh/);
    assert.match(prop.html, /977\.079 sh/);
    assert.equal(prop.reply_markup.inline_keyboard[0][0].text, '✅ Record 2 Flows');

    // 2. Commit flows -> inserted chronologically BEFORE the 2026-11 draft rows (rows 2 & 3), shifting drafts down!
    const commitRes = c.commitPendingCheckin(prop.token, wb, new Date('2026-11-28T12:05:00Z'));
    assert.equal(commitRes.status, 'committed');
    assert.equal(commitRes.committed.length, 2);
    assert.equal(commitRes.committed[0].already_logged, false);
    assert.equal(commitRes.committed[0].draft_updated, true);
    assert.equal(commitRes.committed[0].new_total_units, 977.079);

    const det = wb.getSheetByName('Assets_details');
    // Row 2 = GOOG Deposit inserted before drafts; Row 3 = SAYE Deposit inserted before drafts
    assert.equal(det.getRange('B2').getValue(), 'GSU GOOG');
    assert.equal(det.getRange('C2').getValue(), 'Deposit');
    assert.equal(det.getRange('I2').getValue(), 46.361);
    assert.equal(det.getRange('D2').getFormula(), '=I2*H2');
    assert.match(det.getRange('H2').getFormula(), /GOOGLEFINANCE\("NASDAQ:GOOG"/);
    assert.equal(det.getRange('L2').getValue(), 'flow|2026-11-25|goog|deposit|46.361');

    assert.equal(det.getRange('B3').getValue(), 'SAYE');
    assert.equal(det.getRange('C3').getValue(), 'Deposit');
    assert.equal(det.getRange('D3').getValue(), 2000);
    assert.equal(det.getRange('L3').getValue(), 'flow|2026-11-25|saye|deposit|2000');

    // Original 2026-11|saye (was R2 -> now R4) had its carried draft bumped 17978.30 -> 19978.30
    assert.equal(det.getRange('L4').getValue(), '2026-11|saye');
    assert.equal(det.getRange('E4').getValue(), 19978.30);

    // Original 2026-11|goog (was R4 -> now R6) had its draft units bumped 930.718 -> 977.079 (still Pending!)
    assert.equal(det.getRange('L6').getValue(), '2026-11|goog');
    assert.equal(det.getRange('J6').getValue(), 977.079);
    const chk = wb.getSheetByName('Asset_checkins');
    assert.equal(chk.getRange('C4').getValue(), 'Pending');
    assert.equal(chk.getRange('P4').getValue(), 977.079);

    // 3. Re-submitting the exact same vest flow in a brand-new command is 100% idempotent (no duplicate row!)
    const dupProp = c.prepareTelegramCheckinProposal({
      ss: wb,
      asOf: new Date('2026-11-28T12:10:00Z'),
      textArgs: 'vest goog 46.361 sh on Nov 25'
    });
    assert.equal(dupProp.status, 'ready');
    const dupCommit = c.commitPendingCheckin(dupProp.token, wb, new Date('2026-11-28T12:11:00Z'));
    assert.equal(dupCommit.committed[0].already_logged, true);
    assert.equal(det.getLastRow(), 8); // Still 8 rows total (1 header + 2 flows + 5 drafts)

    // 4. Verify Withdrawal verb & negative sign (`goog -123 sh 2026-12-10`)
    const sellEntries = c.parseCheckinTextEntries('goog -123 sh 2026-12-10', null, wb, new Date('2026-12-10T10:00:00Z'));
    assert.equal(sellEntries.length, 1);
    assert.equal(sellEntries[0].flow_action, 'Withdrawal');
    assert.equal(sellEntries[0].units_delta, 123);
    assert.equal(sellEntries[0].flow_date_iso, '2026-12-10');
  });

  test('Step 3: /checkin locks month-end date while preserving live GOOGLEFINANCE formulas for GOOG, Saxo, ETH, STI ETF & FX assets', c => {
    const cacheMap = new Map();
    c.CacheService = {
      getScriptCache: () => ({
        get: k => cacheMap.get(k) || null,
        put: (k, v) => { cacheMap.set(k, String(v)); },
        remove: k => { cacheMap.delete(k); }
      })
    };
    c.LockService = { getScriptLock: () => ({ hasLock: () => false, tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) };

    const accounts = [
      ['Order', 'Account ID', 'Asset', 'Active', 'Method', 'Input currency', 'Tracked scope', 'Price symbol', 'FX pair', 'Previous units or basis'],
      [1, 'goog', 'GSU GOOG', true, 'Holdings × price', 'USD', 'Vested GOOG shares', 'NASDAQ:GOOG', 'USDSGD', 977.079],
      [2, 'saxo', 'ETF - Saxo', true, 'Holdings × price', 'SGD', '432 LON:VWRA units', 'LON:VWRA', 'USDSGD', 432],
      [3, 'eth', 'ETF - ETH', true, 'Holdings × price', 'SGD', 'ETH holdings', 'ETHSGD', '', 2.62234],
      [4, 'sti_etf', 'ETF - STI', true, 'Holdings × price', 'SGD', '6,180 SGX:ES3 units', 'SGX:ES3', '', 6180],
      [5, 'layan', 'Illiquid - Layan', true, 'Valuation × FX', 'THB', 'Layan basis', '', 'THBSGD', 7000000]
    ];
    const details = [
      ['Date', 'Asset', 'Тип', 'Сумма', 'Before', 'After', 'Return', 'Price', 'Delta', 'Units', 'Notes', 'Key'],
      ['=IF(TODAY()<DATE(2026;11;1);"";MIN(TODAY();DATE(2026;11;30)))', 'GSU GOOG', 'Value check-in', 0, 343693, 343693, '', 351.76, 0, 977.079, 'DRAFT', '2026-11|goog'],
      ['=IF(TODAY()<DATE(2026;11;1);"";MIN(TODAY();DATE(2026;11;30)))', 'ETF - Saxo', 'Value check-in', 0, 101793, 101793, '', 235.63, 0, 432, 'DRAFT', '2026-11|saxo'],
      ['=IF(TODAY()<DATE(2026;11;1);"";MIN(TODAY();DATE(2026;11;30)))', 'ETF - ETH', 'Value check-in', 0, 5600, 5600, '', 2135.69, 0, 2.62234, 'DRAFT', '2026-11|eth'],
      ['=IF(TODAY()<DATE(2026;11;1);"";MIN(TODAY();DATE(2026;11;30)))', 'ETF - STI', 'Value check-in', 0, 35720.4, 35720.4, '', 5.78, 0, 6180, 'DRAFT', '2026-11|sti_etf'],
      ['=IF(TODAY()<DATE(2026;11;1);"";MIN(TODAY();DATE(2026;11;30)))', 'Illiquid - Layan', 'Value check-in', 0, 266732, 266732, '', '', '', '', 'DRAFT', '2026-11|layan']
    ];
    const checkinsValues = [
      ['Month', 'Asset', 'Status', 'Confirmed SGD', 'As-of', 'Evidence', 'Draft', 'Row', 'Key', 'Curr', 'N', 'FX', 'FXD', 'Q', 'QD', 'Units', 'Cash', 'Scope', 'Cap', 'Lock', 'Flows', 'Notes', 'Expected'],
      [46356, 'GSU GOOG', 'Pending', '', '', '', 343693, 2, '2026-11|goog', 'USD', '', '', '', '', '', 977.079, '', '', '', '', 'Pending', '', 5],
      [46356, 'ETF - Saxo', 'Pending', '', '', '', 101793, 3, '2026-11|saxo', 'SGD', '', '', '', '', '', 432, '', '', '', '', 'Pending', '', 5],
      [46356, 'ETF - ETH', 'Pending', '', '', '', 5600, 4, '2026-11|eth', 'SGD', '', '', '', '', '', 2.62234, '', '', '', '', 'Pending', '', 5],
      [46356, 'ETF - STI', 'Pending', '', '', '', 35720.4, 5, '2026-11|sti_etf', 'SGD', '', '', '', '', '', 6180, '', '', '', '', 'Pending', '', 5],
      [46356, 'Illiquid - Layan', 'Pending', '', '', '', 266732, 6, '2026-11|layan', 'THB', '', '', '', '', '', '', '', '', '', '', 'Pending', '', 5]
    ];
    const checkinsFormulas = checkinsValues.map((r, i) => {
      const f = Array(23).fill('');
      if (i >= 1) f[7] = `=IFERROR(MATCH(I${i + 1};Assets_details!$L:$L;0);"")`;
      return f;
    });
    const wb = makeWorkbook({
      Summary: buildPromotedSummarySpec(),
      Asset_checkin_accounts: accounts,
      Assets_details: details,
      Asset_checkins: { values: checkinsValues, formulas: checkinsFormulas }
    }, 'wb-live-formula');

    // Bare IDs (`goog, saxo, eth, sti`) + `layan unchanged` should all lock the date & keep live GOOGLEFINANCE formulas
    const prop = c.prepareTelegramCheckinProposal({
      ss: wb,
      asOf: new Date('2026-11-30T10:00:00Z'),
      textArgs: 'goog, saxo, eth, sti, layan unchanged'
    });
    assert.equal(prop.status, 'ready');
    assert.equal(prop.proposal.entries.length, 5);
    assert.ok(prop.proposal.entries.every(e => e.use_live_formula === true));
    assert.match(prop.html, /live GOOGLEFINANCE · date locked to 2026-11-30/);
    assert.match(prop.html, /live FX formula · date locked to 2026-11-30/);

    const commitRes = c.commitPendingCheckin(prop.token, wb, new Date('2026-11-30T10:05:00Z'));
    assert.equal(commitRes.status, 'committed');
    assert.equal(commitRes.checkin_status.all_locked, true);

    const det = wb.getSheetByName('Assets_details');
    const chk = wb.getSheetByName('Asset_checkins');

    // GOOG (row 2): literal date serial 46356, Col E = H2*J2, Col H = NASDAQ:GOOG * USDSGD, Col J = 977.079
    assert.equal(det.getRange('A2').getValue(), 46356);
    assert.equal(det.getRange('A2').getFormula(), '');
    assert.equal(det.getRange('E2').getFormula(), '=H2*J2');
    assert.equal(
      det.getRange('H2').getFormula(),
      '=IFNA(INDEX(GOOGLEFINANCE("NASDAQ:GOOG";"price";A2);2;2);GOOGLEFINANCE("NASDAQ:GOOG"))*IFNA(INDEX(GOOGLEFINANCE("USDSGD";"price";A2);2;2);GOOGLEFINANCE("USDSGD"))'
    );
    assert.equal(det.getRange('J2').getValue(), 977.079);
    assert.equal(chk.getRange('D2').getFormula(), '=IF(H2="";"";INDEX(Assets_details!$F:$F;H2))');

    // Saxo (row 3): LON:VWRA * USDSGD, 432 units
    assert.equal(det.getRange('A3').getValue(), 46356);
    assert.equal(det.getRange('E3').getFormula(), '=H3*J3');
    assert.equal(
      det.getRange('H3').getFormula(),
      '=IFNA(INDEX(GOOGLEFINANCE("LON:VWRA";"price";A3);2;2);GOOGLEFINANCE("LON:VWRA"))*IFNA(INDEX(GOOGLEFINANCE("USDSGD";"price";A3);2;2);GOOGLEFINANCE("USDSGD"))'
    );
    assert.equal(det.getRange('J3').getValue(), 432);

    // ETH (row 4): ETHSGD live formula, 2.62234 units
    assert.equal(det.getRange('A4').getValue(), 46356);
    assert.equal(det.getRange('E4').getFormula(), '=H4*J4');
    assert.equal(
      det.getRange('H4').getFormula(),
      '=IFNA(INDEX(GOOGLEFINANCE("ETHSGD";"price";A4);2;2);GOOGLEFINANCE("ETHSGD"))'
    );
    assert.equal(det.getRange('J4').getValue(), 2.62234);

    // STI ETF (row 5): YAHOO_PRICE("ES3.SI";A5) with fallback 5,78, 6180 units
    assert.equal(det.getRange('A5').getValue(), 46356);
    assert.equal(det.getRange('E5').getFormula(), '=H5*J5');
    assert.equal(
      det.getRange('H5').getFormula(),
      '=IFERROR(YAHOO_PRICE("ES3.SI";A5);5,78)'
    );
    assert.equal(det.getRange('J5').getValue(), 6180);

    // Layan (row 6): date locked + live THBSGD FX formula preserved
    assert.equal(det.getRange('A6').getValue(), 46356);
    assert.equal(
      det.getRange('E6').getFormula(),
      '=7000000*IFNA(INDEX(GOOGLEFINANCE("THBSGD";"price";A6);2;2);GOOGLEFINANCE("THBSGD"))'
    );
    assert.equal(chk.getRange('D6').getFormula(), '=IF(H6="";"";INDEX(Assets_details!$F:$F;H6))');
  });

  test('Step 3: Multi-screenshot /check-in Telegram album captures negative withdrawals, orders flows ascending, merges EOM balance card in-place, and commits atomically', c => {
    vm.runInContext(`
      (function() {
        const RealDate = Date;
        const FIXED_MS = RealDate.parse('2026-11-28T10:00:00Z');
        function FixedDate(...args) {
          if (!(this instanceof FixedDate)) return new RealDate(FIXED_MS).toString();
          return args.length === 0 ? new RealDate(FIXED_MS) : new RealDate(...args);
        }
        FixedDate.now = () => FIXED_MS;
        FixedDate.parse = RealDate.parse.bind(RealDate);
        FixedDate.UTC = RealDate.UTC.bind(RealDate);
        FixedDate.prototype = RealDate.prototype;
        Date = FixedDate;
      })();
    `, c);
    const cacheMap = new Map();
    c.CacheService = {
      getScriptCache: () => ({
        get: k => cacheMap.get(k) || null,
        put: (k, v) => { cacheMap.set(k, String(v)); },
        remove: k => { cacheMap.delete(k); }
      })
    };
    const fakeLock = { hasLock: () => false, tryLock: () => true, waitLock: () => {}, releaseLock: () => {} };
    c.LockService = { getScriptLock: () => fakeLock, getUserLock: () => fakeLock };
    c.HtmlService = { createHtmlOutput: s => ({ getContent: () => s }) };
    c.PropertiesService = {
      getScriptProperties: () => ({
        getProperty: k => ({
          WEBHOOK_SECRET: 'sec-test',
          AUTHORIZED_CHAT_IDS: '96069960',
          TELEGRAM_BOT_TOKEN: 'bot-test',
          GEMINI_API_KEY: 'gem-test'
        }[k] || ''),
        setProperty: () => {}
      }),
      getUserProperties: () => ({ getProperty: () => null, setProperty: () => {} })
    };

    const accounts = [
      ['Order', 'Account ID', 'Asset', 'Active', 'Method', 'Input currency', 'Tracked scope', 'Price symbol', 'FX pair', 'Previous units or basis'],
      [1, 'cpf_v', 'CPF - V', true, 'Manual balance', 'SGD', 'OA + SA + MA total SGD balances', '', '', '']
    ];
    const details = [
      ['Date', 'Asset', 'Тип', 'Сумма', 'Before', 'After', 'Return', 'Price', 'Delta', 'Units', 'Notes', 'Key'],
      ['=IF(TODAY()<DATE(2026;11;1);"";MIN(TODAY();DATE(2026;11;30)))', 'CPF - V', 'Value check-in', 0, 43741.75, 43741.75, '', '', '', '', 'DRAFT', '2026-11|cpf_v']
    ];
    const checkinsValues = [
      ['Month', 'Asset', 'Status', 'Confirmed SGD', 'As-of', 'Evidence', 'Draft', 'Row', 'Key', 'Curr', 'N', 'FX', 'FXD', 'Q', 'QD', 'Units', 'Cash', 'Scope', 'Cap', 'Lock', 'Flows', 'Notes', 'Expected'],
      [46356, 'CPF - V', 'Pending', '', '', '', 43741.75, 2, '2026-11|cpf_v', 'SGD', '', '', '', '', '', '', '', 'OA+SA+MA', '', '', 'Pending', '', 1]
    ];
    const checkinsFormulas = checkinsValues.map((r, i) => {
      const f = Array(23).fill('');
      if (i >= 1) f[7] = `=IFERROR(MATCH(I${i + 1};Assets_details!$L:$L;0);"")`;
      return f;
    });
    const wb = makeWorkbook({
      Summary: buildPromotedSummarySpec(),
      Asset_checkin_accounts: accounts,
      Assets_details: details,
      Asset_checkins: { values: checkinsValues, formulas: checkinsFormulas }
    }, 'wb-cpf-album');
    c.SpreadsheetApp.getActiveSpreadsheet = () => wb;

    // Ensure transaction pipeline is NEVER invoked for either album screenshot!
    c.extractTransactions = () => { throw new Error('Check-in album photo leaked into extractTransactions!'); };
    c.getTelegramFilePath = fileId => 'photos/' + fileId + '.jpg';
    c.fetchTelegramFileAsBase64 = filePath => ({ inlineData: { mimeType: 'image/png', data: filePath } });

    // Gemini mock returning REAL Gemini REST API envelopes (including thought:true part)
    const wrapGeminiEnvelope = obj => ({
      text: JSON.stringify({
        candidates: [{
          finishReason: 'STOP',
          content: {
            role: 'model',
            parts: [
              { thought: true, text: 'Inspecting CPF screenshot balances and flows...' },
              { text: JSON.stringify(obj) }
            ]
          }
        }]
      }),
      modelUsed: 'gemini-4-hydrogen'
    });
    const geminiCalls = [];
    c.callGeminiApiWithRetry = payload => {
      const parts = payload.contents[0].parts;
      const imgData = parts.find(p => p.inlineData).inlineData.data;
      const hintText = parts.filter(p => p.text).map(p => p.text).join('\n');
      geminiCalls.push({ imgData, hasHint: /cpf_v/.test(hintText) });
      if (imgData === 'photos/cpf_txns.jpg') {
        return wrapGeminiEnvelope({
          entries: [
            { id: 'cpf_v', action: 'Deposit', value: 2960, currency: 'SGD', is_units: false, as_of: '2026-11-02', note: 'Google Oct contribution' },
            { id: 'cpf_v', action: 'Withdrawal', value: -2000, currency: 'SGD', is_units: false, as_of: '2026-11-01', note: 'HDB/residential housing' }
          ]
        });
      }
      return wrapGeminiEnvelope({
        entries: [
          { id: 'cpf_v', action: 'Value check-in', value: 44701.75, currency: 'SGD', is_units: false, as_of: '2026-11-30', note: 'OA 11487.62 + SA 19776.81 + MA 13437.32' }
        ]
      });
    };

    const sent = [];
    const edited = [];
    const answered = [];
    c.sendTelegramMessage = (html, chatId, opts) => {
      sent.push({ html, chatId, opts });
      return [{ message_id: 7001 }];
    };
    c.editTelegramMessage = (chatId, msgId, html, markup) => {
      edited.push({ chatId, msgId, html, markup });
      return { ok: true };
    };
    c.answerCallbackQuery = (qid, text) => { answered.push({ qid, text }); };

    // 1. Photo #1 of Telegram album arrives with caption `/check-in cpf_v` (with hyphen!)
    c.doPost({
      parameter: { secret: 'sec-test' },
      postData: {
        contents: JSON.stringify({
          update_id: 9101,
          message: {
            message_id: 501,
            chat: { id: 96069960 },
            media_group_id: 'cpf-album-1',
            caption: '/check-in cpf_v',
            photo: [{ file_id: 'cpf_txns' }]
          }
        })
      }
    });
    assert.equal(sent.length, 1);
    assert.equal(edited.length, 0);
    assert.match(sent[0].html, /-S\$2,000\.00.*2026-11-01/);
    assert.match(sent[0].html, /\+S\$2,960\.00.*2026-11-02/);
    // Chronological order: 01 Nov must appear BEFORE 02 Nov in rendered proposal!
    assert.ok(sent[0].html.indexOf('2026-11-01') < sent[0].html.indexOf('2026-11-02'));
    const token = sent[0].opts.reply_markup.inline_keyboard[0][0].callback_data.split(':')[1];

    // 2. Photo #2 of the SAME Telegram album arrives with NO caption
    c.doPost({
      parameter: { secret: 'sec-test' },
      postData: {
        contents: JSON.stringify({
          update_id: 9102,
          message: {
            message_id: 502,
            chat: { id: 96069960 },
            media_group_id: 'cpf-album-1',
            photo: [{ file_id: 'cpf_balances' }]
          }
        })
      }
    });
    // Both photos got `cpf_v` hint, no second message was posted, and card 7001 was edited in-place with all 3 items!
    assert.equal(geminiCalls.length, 2);
    assert.ok(geminiCalls.every(call => call.hasHint));
    assert.equal(sent.length, 1);
    assert.equal(edited.length, 1);
    assert.equal(edited[0].msgId, 7001);
    assert.match(edited[0].html, /2026-11-01/);
    assert.match(edited[0].html, /2026-11-02/);
    assert.match(edited[0].html, /S\$44,701\.75/);
    assert.equal(edited[0].markup.inline_keyboard[0][0].text, '✅ Record 2 & Lock 1');
    assert.equal(edited[0].markup.inline_keyboard[0][0].callback_data, 'checkin_confirm:' + token);

    // 3. Tap confirm button -> inserts 01 Nov Withdrawal, then 02 Nov Deposit, then locks 2026-11|cpf_v at 44,701.75!
    const ok = c.handleCheckinCallbackQuery('checkin_confirm', token, 'q-1', 96069960, 7001);
    assert.equal(ok, true);
    const det = wb.getSheetByName('Assets_details');
    const chk = wb.getSheetByName('Asset_checkins');
    assert.equal(det.getRange('C2').getValue(), 'Withdrawal');
    assert.equal(det.getRange('D2').getValue(), 2000);
    assert.equal(det.getRange('L2').getValue(), 'flow|2026-11-01|cpf_v|withdrawal|2000');
    assert.equal(det.getRange('C3').getValue(), 'Deposit');
    assert.equal(det.getRange('D3').getValue(), 2960);
    assert.equal(det.getRange('L3').getValue(), 'flow|2026-11-02|cpf_v|deposit|2960');
    assert.equal(det.getRange('C4').getValue(), 'Value check-in');
    assert.equal(det.getRange('E4').getValue(), 44701.75);
    assert.equal(det.getRange('L4').getValue(), '2026-11|cpf_v');
    assert.equal(chk.getRange('C2').getValue(), 'Locked');
    assert.equal(chk.getRange('D2').getValue(), 44701.75);
    assert.match(edited[1].html, /Recorded 2 Flows &amp; Locked 1 Check-in/);
  });

  test('Step 3: Screenshot check-in unwraps real Gemini REST envelopes, forwards inlineData images, honors caption hints (Endowus V), and excludes Private Credit on StashAway V', c => {
    const cacheMap = new Map();
    c.CacheService = {
      getScriptCache: () => ({
        get: k => cacheMap.get(k) || null,
        put: (k, v) => { cacheMap.set(k, String(v)); },
        remove: k => { cacheMap.delete(k); }
      })
    };
    const fakeLock = { hasLock: () => false, tryLock: () => true, waitLock: () => {}, releaseLock: () => {} };
    c.LockService = { getScriptLock: () => fakeLock, getUserLock: () => fakeLock };
    c.PropertiesService = {
      getScriptProperties: () => ({ getProperty: k => (k === 'GEMINI_API_KEY' ? 'test-key' : '') })
    };

    const accounts = [
      ['Order', 'Account ID', 'Asset', 'Active', 'Method', 'Input currency', 'Tracked scope', 'Price symbol', 'FX pair', 'Previous units or basis'],
      [1, 'endowus_v', 'Endowus V', true, 'Manual balance', 'SGD', 'Latest investment value across All funding sources, displayed in SGD', '', '', ''],
      [2, 'stashaway_v', 'StashAway V', true, 'Manual balance', 'SGD', "Sum ONLY General Investing + Healthcare Innovation + SRS 2025 in SGD; EXCLUDE Private Credit (Dad's funds)", '', '', '']
    ];
    const details = [
      ['Date', 'Asset', 'Тип', 'Сумма', 'Before', 'After', 'Return', 'Price', 'Delta', 'Units', 'Notes', 'Key'],
      [46356, 'Endowus V', 'Value check-in', 0, 53796.80, 53796.80, '', '', '', '', 'DRAFT', '2026-11|endowus_v'],
      [46356, 'StashAway V', 'Value check-in', 0, 285992.30, 285992.30, '', '', '', '', 'DRAFT', '2026-11|stashaway_v']
    ];
    const checkinsValues = [
      ['Month', 'Asset', 'Status', 'Confirmed SGD', 'As-of', 'Evidence', 'Draft', 'Row', 'Key', 'Curr', 'N', 'FX', 'FXD', 'Q', 'QD', 'Units', 'Cash', 'Scope', 'Cap', 'Lock', 'Flows', 'Notes', 'Expected'],
      [46356, 'Endowus V', 'Pending', '', '', '', 53796.80, 2, '2026-11|endowus_v', 'SGD', '', '', '', '', '', '', '', 'Endowus V', '', '', 'Pending', '', 2],
      [46356, 'StashAway V', 'Pending', '', '', '', 285992.30, 3, '2026-11|stashaway_v', 'SGD', '', '', '', '', '', '', '', 'StashAway V', '', '', 'Pending', '', 2]
    ];
    const checkinsFormulas = checkinsValues.map((r, i) => {
      const f = Array(23).fill('');
      if (i >= 1) f[7] = `=IFERROR(MATCH(I${i + 1};Assets_details!$L:$L;0);"")`;
      return f;
    });
    const wb = makeWorkbook({
      Summary: buildPromotedSummarySpec(),
      Asset_checkin_accounts: accounts,
      Assets_details: details,
      Asset_checkins: { values: checkinsValues, formulas: checkinsFormulas }
    }, 'wb-endowus-stash');

    // Load real gemini.gs so the REAL callGeminiApiWithRetry -> buildGeminiRequestPayload ->
    // UrlFetchApp.fetch -> unwrapGeminiCheckinJson_ contract is verified end-to-end!
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'gemini.gs'), 'utf8'), c, { filename: 'gemini.gs' });

    const capturedRequests = [];
    let nextGeminiPayloadObj = null;
    let wrapWithMarkdownFence = false;
    c.UrlFetchApp = {
      fetch: (url, opts) => {
        const body = JSON.parse(opts.payload);
        capturedRequests.push({ url, parts: body.contents[0].parts, generationConfig: body.generationConfig });
        const jsonText = JSON.stringify(nextGeminiPayloadObj);
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({
            candidates: [{
              finishReason: 'STOP',
              content: {
                role: 'model',
                parts: [
                  { thought: true, text: 'Reading portfolio breakdown from screenshot...' },
                  { text: wrapWithMarkdownFence ? ('```json\n' + jsonText + '\n```') : jsonText }
                ]
              }
            }]
          })
        };
      }
    };

    // 1. Endowus V screenshot wrapped in { inlineData } + caption hint `endowus_v`, with thought part + fenced JSON.
    // Even if Gemini returns vague id "endowus", explicit caption hint resolves it to endowus_v!
    nextGeminiPayloadObj = {
      entries: [{ id: 'endowus', action: 'Value check-in', value: 51897.34, currency: 'SGD', is_units: false, as_of: '2026-11-30', note: 'Endowus latest investment value' }]
    };
    wrapWithMarkdownFence = true;
    const endProp = c.prepareTelegramCheckinProposal({
      ss: wb,
      asOf: new Date('2026-11-30T10:18:00Z'),
      textArgs: 'endowus_v',
      mediaInputs: [{ inlineData: { mimeType: 'image/jpeg', data: 'ENDOWUS_B64' } }]
    });
    assert.ok(capturedRequests[0].parts.some(p => p.inlineData && p.inlineData.data === 'ENDOWUS_B64'), 'inlineData image must be sent to Gemini');
    assert.equal(endProp.status, 'ready');
    assert.equal(endProp.proposal.entries[0].id, 'endowus_v');
    assert.equal(endProp.proposal.entries[0].sgd_value, 51897.34);

    // 2. StashAway V screenshot with NO caption hint; even if Gemini includes Private Credit in components & top header total,
    // deterministic filter strips Private Credit and sums ONLY General Investing + Healthcare Innovation + SRS 2025!
    nextGeminiPayloadObj = {
      entries: [{
        id: 'stashaway_v',
        action: 'Value check-in',
        value: 390270.78,
        currency: 'SGD',
        is_units: false,
        as_of: '2026-11-30',
        components: [
          { label: 'General Investing', value: 242949.64 },
          { label: 'Healthcare Innovation', value: 33938.04 },
          { label: 'SRS 2025', value: 2417.28 },
          { label: 'Private Credit', value: 110965.82 }
        ],
        note: 'StashAway portfolios'
      }]
    };
    wrapWithMarkdownFence = false;
    const saProp = c.prepareTelegramCheckinProposal({
      ss: wb,
      asOf: new Date('2026-11-30T10:22:00Z'),
      textArgs: '',
      mediaInputs: [{ inlineData: { mimeType: 'image/jpeg', data: 'STASHAWAY_B64' } }]
    });
    assert.equal(saProp.status, 'ready');
    assert.equal(saProp.proposal.entries[0].id, 'stashaway_v');
    assert.equal(saProp.proposal.entries[0].sgd_value, 279304.96);
    assert.match(saProp.proposal.entries[0].note, /General Investing 242949\.64 \+ Healthcare Innovation 33938\.04 \+ SRS 2025 2417\.28 \(excl\. Private Credit\)/);

    // 3. StashAway V screenshot if Gemini emits separate portfolio entries instead of `components`:
    // Private Credit is dropped and the remaining 3 portfolios are summed cleanly (not overwritten by dedupe)!
    nextGeminiPayloadObj = {
      entries: [
        { id: 'stashaway_v', action: 'Value check-in', value: 242949.64, currency: 'SGD', is_units: false, as_of: '2026-11-30', note: 'General Investing' },
        { id: 'stashaway_v', action: 'Value check-in', value: 33938.04, currency: 'SGD', is_units: false, as_of: '2026-11-30', note: 'Healthcare Innovation' },
        { id: 'stashaway_v', action: 'Value check-in', value: 2417.28, currency: 'SGD', is_units: false, as_of: '2026-11-30', note: 'SRS 2025' },
        { id: 'stashaway_v', action: 'Value check-in', value: 110965.82, currency: 'SGD', is_units: false, as_of: '2026-11-30', note: 'Private Credit' }
      ]
    };
    const saSplitProp = c.prepareTelegramCheckinProposal({
      ss: wb,
      asOf: new Date('2026-11-30T10:23:00Z'),
      textArgs: 'stashaway_v',
      mediaInputs: [{ inlineData: { mimeType: 'image/jpeg', data: 'STASHAWAY_B64' } }]
    });
    assert.equal(saSplitProp.status, 'ready');
    assert.equal(saSplitProp.proposal.entries.length, 1);
    assert.equal(saSplitProp.proposal.entries[0].id, 'stashaway_v');
    assert.equal(saSplitProp.proposal.entries[0].sgd_value, 279304.96);
  });

  test('Step 3: YAHOO_PRICE fetches live & historical ES3.SI quotes, rolls weekends back to Friday close, caches results, and fails over to query2', c => {
    const cacheMap = new Map();
    c.CacheService = {
      getScriptCache: () => ({
        get: k => cacheMap.get(k) || null,
        put: (k, v) => { cacheMap.set(k, String(v)); },
        remove: k => { cacheMap.delete(k); }
      })
    };

    const calls = [];
    c.UrlFetchApp = {
      fetch: url => {
        calls.push(url);
        // Simulate query1 transient 429 on first historical call to verify failover to query2
        if (calls.length === 1 && url.includes('query1.finance.yahoo.com')) {
          return { getResponseCode: () => 429, getContentText: () => 'rate limited' };
        }
        if (url.includes('period1=')) {
          // Historical bars: Fri 2026-10-30 close 5.04, Mon 2026-11-02 close 5.09 (SGX GMT+8)
          const friTs = Math.floor(Date.UTC(2026, 9, 30, 9, 0, 0) / 1000);
          const monTs = Math.floor(Date.UTC(2026, 10, 2, 9, 0, 0) / 1000);
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({
              chart: {
                result: [{
                  meta: { gmtoffset: 28800, regularMarketPrice: 5.11 },
                  timestamp: [friTs, monTs],
                  indicators: { quote: [{ close: [5.04, 5.09] }] }
                }]
              }
            })
          };
        }
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({
            chart: {
              result: [{
                meta: { gmtoffset: 28800, regularMarketPrice: 5.075 },
                timestamp: [Math.floor(Date.UTC(2026, 10, 30, 9, 0, 0) / 1000)],
                indicators: { quote: [{ close: [5.075] }] }
              }]
            }
          })
        };
      }
    };

    // 1. Historical Saturday (2026-10-31): query1 429 fails over to query2, picks Fri 2026-10-30 close (5.04) NOT Mon 5.09!
    const octPx = c.YAHOO_PRICE('SGX:ES3', '2026-10-31');
    assert.equal(octPx, 5.04);
    assert.equal(calls.length, 2);
    assert.match(calls[0], /query1\.finance\.yahoo\.com\/v8\/finance\/chart\/ES3\.SI/);
    assert.match(calls[1], /query2\.finance\.yahoo\.com\/v8\/finance\/chart\/ES3\.SI/);

    // 2. Second lookup for same locked date hits ScriptCache (zero extra fetches!)
    const octCached = c.YAHOO_PRICE('ES3.SI', '2026-10-31');
    assert.equal(octCached, 5.04);
    assert.equal(calls.length, 2);

    // 3. Live lookup (no date) returns regularMarketPrice (5.075)
    const livePx = c.YAHOO_PRICE('ES3.SI');
    assert.equal(livePx, 5.075);
    assert.equal(calls.length, 3);
  });
};




