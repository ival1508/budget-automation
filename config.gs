/**
 * BUDGET 2026 AUTOMATION — STAGE 0 CONFIG & SHEET_FACTS
 * File: config.gs
 * 
 * Source of truth resolving all sheet-dependent structures, naming conventions,
 * and structural vs. transient ranges for later stages to import.
 */

// 1. MONTH TAB NAMING CONVENTION (PRD Stage 0 & Naming Rules)
// Note: Jan–Apr are single Cyrillic letters (Я/Ф/М/А), May onward are full Russian month names.
// Val keeps monthly tabs only up to the current month; future-month tabs are created Just-In-Time (JIT).
// Collision note: А'26 means April, so August must be Август'26, never А'26.
const MONTH_TABS_EXISTING = {
  1: "Я'26",
  2: "Ф'26",
  3: "М'26",
  4: "А'26",
  5: "Май'26",
  6: "Июнь'26",
  7: "Июль'26",
  8: "Август'26"
};

const MONTH_TABS_FUTURE = {
  9: "Сентябрь'26",
  10: "Октябрь'26",
  11: "Ноябрь'26",
  12: "Декабрь'26"
};

const MONTH_TAB_NAMES = Object.assign({}, MONTH_TABS_EXISTING, MONTH_TABS_FUTURE);

// 2. SHEET_FACTS EXPORT
const SHEET_FACTS = {
  // Stage 3 Environment & Safety Flags
  STATEMENT_FILE_ID: '1Omhwqr2q5kLfZCa51Mj6igN3TPX032k0',
  DRY_RUN: true, // Default true for all Stage 3 sub-stages until 3F
  TEST_SPREADSHEET_ID: '1SgV3M1RWtEKvqWEazv-3slduXPCEi7x2gJFElWbFA70', // Sandbox spreadsheet ID (to be filled by user)

  MONTH_TABS_EXISTING: MONTH_TABS_EXISTING,
  MONTH_TABS_FUTURE: MONTH_TABS_FUTURE,
  MONTH_TAB_NAMES: MONTH_TAB_NAMES,
  
  NON_LEDGER_MANDATORY: ['CPF'],

  // Stage 6 automatic month creation enabled (creates next month at 00:00 SGT on the last day of the month).
  monthTemplate: { workbookYear: 2026, version: 1, creationEnabled: true,
    // Val requested Telegram creation confirmations on 31 October 2026.
    confirmationUserKeys: ['VAL'], confirmationStartPeriod: '2026-11' },

  // Shared dispatch heartbeat, SGT. Same-day alerts need explicit opt-in.
  MANDATORY_REMINDERS: {
    WEEKLY_DAY: 'Mon',
    WEEKLY_TIME: '09:00',
    CATCH_UP_MINUTES: 180,
    SAME_DAY_ENABLED: false,
    SAME_DAY_TIME: '21:00'
  },

  CORE_TABS: {
    TRANSACTIONS: 'Transactions',
    MERCHANTS: 'Merchants',
    LINE_ITEMS: 'LineItems',
    PRODUCTS: 'Products',
    CALENDAR: 'Calendar',
    BUDGET_50_30_20: '50/30/20',
    REFERENCE: '-',
    TEST_FIXTURES: '_TestFixtures'
  },
  
  USERS: {
    VAL: { name: 'Val', chat_id: '96069960', morning_time: '08:00', active: true },
    RITA: { name: 'Rita', chat_id: '402188776', morning_time: '08:00', active: true }
  },
  
  // Cardholder mapping (last 4 digits only — never store full card numbers)
  CARDHOLDER_MAP: {
    '4320': 'Val',          // Main card
    '7509': 'Rita',         // Supplementary card
    '0465': 'Grandparents'  // Supplementary card
  },
  
  MONTHLY_TAB_STRUCTURE: {
    ORDINARY_MONTHLY_BUDGET_CELL: 'D15', // Income minus the mandatory plan, verified in the live sheet.
    MONTHLY_INCOME_CELL: 'B14',
    MANDATORY_TOTAL_CELL: 'E14',
    FLAT_DAILY_PACING_CELL: 'D17',
    CURRENT_DAILY_BUDGET_CELL: 'D19', // Effectively SALDO_END_OF_THE_DAY divided by number of days left in the month
    saldoCell: 'D19', // Alias for Stage 1 reader tasks
    // Structural range: Fixed mandatory expenses template list
    MANDATORY_EXPENSES_RANGE: 'D3:G13',
    MANDATORY_COLS: {
      NAME: 'D',
      PLANNED_AMOUNT: 'E',
      '%_OF_TOTAL_BUDGET': 'F',
      CHECKBOX: 'G'
    },
    // Transient range: Daily spend & budget tracker
    DAILY_TRACKER_RANGE: 'H2:L32',
    DAILY_COLS: {
      DATE: 'H',
      SPEND: 'J',
      BUDGET_CUMULATIVE_BEGINNING_OF_THE_DAY: 'K',
      SALDO_END_OF_THE_DAY: 'L' // Daily-saldo cell column
    }
  },
  
  TRANSACTIONS_TAB_STRUCTURE: {
    DATA_START_ROW: 2,
    COLUMNS: {
      DATE: 'A',
      ACCOUNT: 'B',
      TYPE: 'C',
      AMOUNT: 'D',
      AMOUNT_SGD: 'E',
      ACCOUNT_VALUE_BEFORE_TRANSACTION: 'F',
      AMOUNT_VALUE_AFTER_TRANSACTION: 'G',
      CATEGORY: 'H',
      WHERE: 'I',
      NOTES: 'J',
      '50/30/20_CATEGORY': 'K'
    }
  },
  
  BUDGET_50_30_20_TAB_STRUCTURE: {
    TARGET_VALUES_RANGE: 'AE:AF', // Target values for the monthly spend per category
    TARGET_COLS: {
      COL_AE: 'AE',
      COL_AF: 'AF'
    }
  },

  /**
   * Returns the correct month tab name by month number (1-12) or SGT Date object.
   * From 2027 onward, all 12 months use full Russian names + 'YY (Январь'27 … Декабрь'27).
   * @param {Date|number} [input] - Optional month number (1-12) or Date instance. Defaults to now in SGT.
   * @return {string} Russian month tab name according to naming rules.
   */
  getMonthTabName: function(input) {
    const fullNames = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
      'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
    let monthNum;
    let yearNum = null;
    if (typeof input === 'number') {
      monthNum = input;
      try { yearNum = getConfiguredWorkbookYear(); } catch (_) { yearNum = 2026; }
    } else {
      const date = (input instanceof Date) ? input : new Date();
      const monthStr = Utilities.formatDate(date, 'Asia/Singapore', 'M');
      monthNum = parseInt(monthStr, 10);
      yearNum = parseInt(Utilities.formatDate(date, 'Asia/Singapore', 'yyyy'), 10);
    }
    if (!monthNum || monthNum < 1 || monthNum > 12) return '';
    if (yearNum !== null && yearNum >= 2027) {
      return fullNames[monthNum - 1] + "'" + String(yearNum).slice(-2);
    }
    const name = this.MONTH_TAB_NAMES[monthNum] || '';
    const yearSuffix = yearNum !== null ? String(yearNum).slice(-2) : '';
    return yearSuffix ? name.replace(/'\d{2}$/, "'" + yearSuffix) : name;
  }
};

/**
 * Resolves a cardholder name from the last 4 digits of a card number.
 * Only accepts/evaluates last-4 digits — never full card numbers.
 * 
 * @param {string|number} last4 - Last 4 digits of the card (e.g. '4320', '7509', '0465').
 * @return {string} Cardholder name ('Val', 'Rita', 'Grandparents', or '' if unknown).
 */
function resolveCardholder(last4) {
  if (last4 === undefined || last4 === null || last4 === '') return '';
  const cleanLast4 = String(last4).replace(/\D/g, '').slice(-4);
  const map = (typeof SHEET_FACTS !== 'undefined' && SHEET_FACTS.CARDHOLDER_MAP)
    ? SHEET_FACTS.CARDHOLDER_MAP
    : { '4320': 'Val', '7509': 'Rita', '0465': 'Grandparents' };
  return map[cleanLast4] || '';
}

/**
 * STAGE 0: One-off Discovery & Inspection Function.
 * Inspects the live Google Sheet, verifies tab naming conventions and structures,
 * and prints proposed values and findings for Val to confirm.
 * 
 * Instructions: In the Google Apps Script IDE, select runDiscovery and click Run.
 * View the report in the Execution Log.
 */
function runDiscovery() {
  Logger.log('====================================================');
  Logger.log('   STAGE 0 — DISCOVERY & SHEET_FACTS INSPECTION');
  Logger.log('====================================================');
  
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    Logger.log('❌ ERROR: No active spreadsheet found.');
    Logger.log('Please run this script bound to your Google Sheet or ensure active spreadsheet is set.');
    return;
  }
  
  Logger.log(`📗 Connected Spreadsheet: "${ss.getName()}" (ID: ${ss.getId()})\n`);
  
  // 1. Inspect Core Tabs
  Logger.log('--- 1. CORE TABS VERIFICATION ---');
  const coreTabs = Object.values(SHEET_FACTS.CORE_TABS);
  coreTabs.forEach(tabName => {
    const sheet = ss.getSheetByName(tabName);
    if (sheet) {
      const lastRow = sheet.getLastRow();
      const lastCol = sheet.getLastColumn();
      let headerStr = 'None';
      if (lastRow >= 1 && lastCol >= 1) {
        const headers = sheet.getRange(1, 1, 1, Math.min(lastCol, 10)).getDisplayValues()[0];
        headerStr = headers.filter(String).join(' | ');
      }
      Logger.log(`✅ [FOUND] Core Tab "${tabName}": ${lastRow} rows, ${lastCol} cols. Headers: [${headerStr}]`);
    } else {
      if (tabName === 'Merchants' || tabName === 'Calendar') {
        Logger.log(`⚠️ [MISSING/NOT INITIALIZED] Core Tab "${tabName}" (Created when its initialization/seeding function is run).`);
      } else {
        Logger.log(`❌ [CRITICAL MISSING] Core Tab "${tabName}" not found in spreadsheet!`);
      }
    }
  });
  
  // 2. Inspect Existing/Past Monthly Tabs (Jan - Aug)
  Logger.log('\n--- 2. MONTH_TABS_EXISTING VERIFICATION (Jan - Aug) ---');
  Logger.log('Note: Jan-Apr use single Cyrillic letters (Я/Ф/М/А), May onward use full names.');
  Object.entries(SHEET_FACTS.MONTH_TABS_EXISTING).forEach(([monthNum, tabName]) => {
    const sheet = ss.getSheetByName(tabName);
    if (sheet) {
      Logger.log(`✅ [EXISTING] Month ${monthNum} ("${tabName}") verified present. Rows: ${sheet.getLastRow()}, Cols: ${sheet.getLastColumn()}`);
    } else {
      Logger.log(`⚠️ [NOT FOUND] Month ${monthNum} ("${tabName}") was expected in MONTH_TABS_EXISTING but is currently missing.`);
    }
  });
  
  // 3. Inspect Future Monthly Tabs (Sep - Dec)
  Logger.log('\n--- 3. MONTH_TABS_FUTURE VERIFICATION (Sep - Dec) ---');
  Logger.log('Note: Future tabs are typically created Just-In-Time (JIT); absence is normal and expected.');
  Object.entries(SHEET_FACTS.MONTH_TABS_FUTURE).forEach(([monthNum, tabName]) => {
    const sheet = ss.getSheetByName(tabName);
    if (sheet) {
      Logger.log(`ℹ️ [ALREADY EXISTS] Month ${monthNum} ("${tabName}") exists in spreadsheet.`);
    } else {
      Logger.log(`🆗 [JIT EXPECTED ABSENCE] Month ${monthNum} ("${tabName}") does not exist yet (Normal behavior; will be created in Stage 6).`);
    }
  });
  
  // 4. Inspect Monthly Tab Structure & Daily-Saldo Cell
  Logger.log('\n--- 4. MONTHLY TAB STRUCTURAL VS. TRANSIENT INSPECTION ---');
  const currentTabName = SHEET_FACTS.getMonthTabName();
  const sampleSheet = ss.getSheetByName(currentTabName) || ss.getSheetByName("Август'26") || ss.getSheetByName("Июль'26");
  
  if (sampleSheet) {
    Logger.log(`🔍 Inspecting monthly template structure using tab: "${sampleSheet.getName()}"`);
    
    // Check Mandatory Expenses (Structural Range)
    try {
      const mandRange = sampleSheet.getRange(SHEET_FACTS.MONTHLY_TAB_STRUCTURE.MANDATORY_EXPENSES_RANGE);
      const mandVals = mandRange.getDisplayValues();
      const items = mandVals.map(r => r[0]).filter(Boolean);
      Logger.log(`📌 [STRUCTURAL] Mandatory Expenses (${SHEET_FACTS.MONTHLY_TAB_STRUCTURE.MANDATORY_EXPENSES_RANGE}): Found ${items.length} items (Sample: ${items.slice(0, 4).join(', ')}...)`);
    } catch (e) {
      Logger.log(`❌ [STRUCTURAL ERROR] Could not read Mandatory Expenses range ${SHEET_FACTS.MONTHLY_TAB_STRUCTURE.MANDATORY_EXPENSES_RANGE}: ${e.message}`);
    }
    
    // Check Daily Tracker & Daily-Saldo Cell (Transient Range)
    try {
      const dailyCols = sampleSheet.getRange('H1:L2').getDisplayValues();
      Logger.log(`📌 [TRANSIENT] Daily Tracker Headers (Rows 1-2, Cols H-L):`);
      Logger.log(`   Col H (Date):   [Row 1: "${dailyCols[0][0]}", Row 2: "${dailyCols[1][0]}"]`);
      Logger.log(`   Col J (Spend):  [Row 1: "${dailyCols[0][2]}", Row 2: "${dailyCols[1][2]}"]`);
      Logger.log(`   Col K (Budget Cumulative Beginning of Day): [Row 1: "${dailyCols[0][3]}", Row 2: "${dailyCols[1][3]}"]`);
      Logger.log(`   Col L (Saldo End of Day):                   [Row 1: "${dailyCols[0][4]}", Row 2: "${dailyCols[1][4]}"] -> Daily-Saldo column verified.`);
    } catch (e) {
      Logger.log(`❌ [TRANSIENT ERROR] Could not read Daily Tracker headers in H1:L2: ${e.message}`);
    }
    
    // Check Current Daily Budget (Cell D19)
    try {
      const d19Val = sampleSheet.getRange(SHEET_FACTS.MONTHLY_TAB_STRUCTURE.CURRENT_DAILY_BUDGET_CELL).getDisplayValue();
      const c19Val = sampleSheet.getRange('C19').getDisplayValue();
      Logger.log(`📌 [KEY CELL] CURRENT_DAILY_BUDGET (${SHEET_FACTS.MONTHLY_TAB_STRUCTURE.CURRENT_DAILY_BUDGET_CELL}): Value = "${d19Val}" (Adjacent label C19: "${c19Val}")`);
    } catch (e) {
      Logger.log(`❌ [KEY CELL ERROR] Could not read CURRENT_DAILY_BUDGET cell in D19: ${e.message}`);
    }
  } else {
    Logger.log(`⚠️ Could not find current or recent monthly tab to inspect structural ranges.`);
  }
  
  // 5. Inspect 50/30/20 Tab Target Columns (AE & AF)
  Logger.log('\n--- 5. 50/30/20 TAB TARGET VALUES INSPECTION (Cols AE & AF) ---');
  const budgetSheet = ss.getSheetByName(SHEET_FACTS.CORE_TABS.BUDGET_50_30_20);
  if (budgetSheet) {
    try {
      const targetHeaders = budgetSheet.getRange('AE1:AF2').getDisplayValues();
      Logger.log(`📌 [50/30/20 TARGETS] Columns AE & AF (Target monthly spend per category):`);
      Logger.log(`   Col AE Header: [Row 1: "${targetHeaders[0][0]}", Row 2: "${targetHeaders[1][0]}"]`);
      Logger.log(`   Col AF Header: [Row 1: "${targetHeaders[0][1]}", Row 2: "${targetHeaders[1][1]}"]`);
    } catch (e) {
      Logger.log(`❌ [50/30/20 ERROR] Could not read Target Columns AE1:AF2: ${e.message}`);
    }
  } else {
    Logger.log(`⚠️ Could not find "50/30/20" tab to inspect target columns.`);
  }
  
  // 6. Proposed Confirmation Summary
  Logger.log('\n====================================================');
  Logger.log('   PROPOSED SHEET_FACTS FOR VAL TO CONFIRM');
  Logger.log('====================================================');
  Logger.log(JSON.stringify(SHEET_FACTS, null, 2));
  Logger.log('\n🏁 Discovery test completed. Please confirm these proposed mappings match your sheet reality!');
}

function showMandatory() {
  const s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Август'26");
  const r = s.getRange('D3:G13');
  const v = r.getDisplayValues(), f = r.getFormulas();
  v.forEach((row, i) => Logger.log(
    `${i+3}: D="${row[0]}" | E="${row[1]}" | G="${row[3]}" | G-formula="${f[i][3]}"`));
}

function showReferenceTab() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const s = ss.getSheetByName('-') || ss.getSheetByName(' - ') || ss.getSheetByName('Reference');
  if (!s) {
    Logger.log('❌ Reference tab "-" not found in spreadsheet!');
    return;
  }
  const lastRow = s.getLastRow();
  const lastCol = s.getLastColumn();
  const values = s.getRange(1, 1, Math.min(lastRow, 35), Math.min(lastCol, 6)).getDisplayValues();
  Logger.log(`📗 Tab "${s.getName()}": ${lastRow} rows x ${lastCol} cols\n`);
  values.forEach((row, i) => {
    Logger.log(`Row ${i+1}: A="${row[0]}" | B="${row[1]}" | C="${row[2]}" | D="${row[3]}"`);
  });
}

let _requestMemo = null;
let _requestMemoDepth = 0;

function createRequestMemoState() {
  return {
    scriptProps: null,
    scriptPropsLoadedAll: false,
    userProps: null,
    userPropsLoadedAll: false,
    spreadsheets: Object.create(null),
    workbookYears: Object.create(null),
    merchantAliases: undefined,
    refCache: Object.create(null),
    sheetRefWeakMap: typeof WeakMap === 'function' ? new WeakMap() : null
  };
}

/**
 * Runs fn with a reference-counted execution-scoped memo cache for PropertiesService,
 * active Spreadsheet handles, and reference-tab lookups. Outside withRequestMemo
 * (e.g., direct unit-test calls), all helpers stay strictly stateless.
 */
function withRequestMemo(fn) {
  if (_requestMemoDepth === 0) {
    _requestMemo = createRequestMemoState();
  }
  _requestMemoDepth++;
  try {
    return fn();
  } finally {
    _requestMemoDepth--;
    if (_requestMemoDepth <= 0) {
      _requestMemoDepth = 0;
      _requestMemo = null;
    }
  }
}

function getRequestMemo() {
  return _requestMemo;
}

function getMemoizedScriptProperty(key, optProps) {
  if (typeof PropertiesService === 'undefined' || typeof PropertiesService.getScriptProperties !== 'function') {
    if (optProps && typeof optProps.getProperty === 'function') return optProps.getProperty(key);
    return null;
  }
  if (!_requestMemo) {
    const store = optProps || PropertiesService.getScriptProperties();
    return (store && typeof store.getProperty === 'function') ? store.getProperty(key) : null;
  }
  if (_requestMemo.scriptProps === null) {
    const store = optProps || PropertiesService.getScriptProperties();
    if (store && typeof store.getProperties === 'function') {
      const all = store.getProperties() || {};
      _requestMemo.scriptProps = Object.assign(Object.create(null), all);
      _requestMemo.scriptPropsLoadedAll = true;
    } else {
      _requestMemo.scriptProps = Object.create(null);
      _requestMemo.scriptPropsLoadedAll = false;
    }
  }
  if (Object.prototype.hasOwnProperty.call(_requestMemo.scriptProps, key)) {
    return _requestMemo.scriptProps[key];
  }
  if (_requestMemo.scriptPropsLoadedAll) return null;
  const store = optProps || PropertiesService.getScriptProperties();
  const val = (store && typeof store.getProperty === 'function') ? store.getProperty(key) : null;
  _requestMemo.scriptProps[key] = val;
  return val;
}

function setMemoizedScriptProperty(key, value, optProps) {
  const store = optProps || (typeof PropertiesService !== 'undefined' && typeof PropertiesService.getScriptProperties === 'function'
    ? PropertiesService.getScriptProperties()
    : null);
  const strVal = String(value);
  if (store && typeof store.setProperty === 'function') {
    store.setProperty(key, strVal);
  }
  if (_requestMemo && _requestMemo.scriptProps !== null) {
    _requestMemo.scriptProps[key] = strVal;
  }
  if (_requestMemo && key === 'ACTIVE_SPREADSHEET_ID') {
    _requestMemo.spreadsheets = Object.create(null);
    _requestMemo.workbookYears = Object.create(null);
  }
  if (_requestMemo && key === 'BUDGET_WORKBOOK_YEAR') {
    _requestMemo.workbookYears = Object.create(null);
  }
  if (_requestMemo && key === 'MERCHANT_ALIASES') {
    _requestMemo.merchantAliases = undefined;
  }
}

function deleteMemoizedScriptProperty(key, optProps) {
  const store = optProps || (typeof PropertiesService !== 'undefined' && typeof PropertiesService.getScriptProperties === 'function'
    ? PropertiesService.getScriptProperties()
    : null);
  if (store && typeof store.deleteProperty === 'function') {
    store.deleteProperty(key);
  }
  if (_requestMemo && _requestMemo.scriptProps !== null) {
    _requestMemo.scriptProps[key] = null;
  }
  if (_requestMemo && key === 'ACTIVE_SPREADSHEET_ID') {
    _requestMemo.spreadsheets = Object.create(null);
    _requestMemo.workbookYears = Object.create(null);
  }
  if (_requestMemo && key === 'BUDGET_WORKBOOK_YEAR') {
    _requestMemo.workbookYears = Object.create(null);
  }
  if (_requestMemo && key === 'MERCHANT_ALIASES') {
    _requestMemo.merchantAliases = undefined;
  }
}

function getMemoizedUserProperty(key, optProps) {
  if (typeof PropertiesService === 'undefined' || typeof PropertiesService.getUserProperties !== 'function') {
    if (optProps && typeof optProps.getProperty === 'function') return optProps.getProperty(key);
    return null;
  }
  if (!_requestMemo) {
    const store = optProps || PropertiesService.getUserProperties();
    return (store && typeof store.getProperty === 'function') ? store.getProperty(key) : null;
  }
  if (_requestMemo.userProps === null) {
    const store = optProps || PropertiesService.getUserProperties();
    if (store && typeof store.getProperties === 'function') {
      const all = store.getProperties() || {};
      _requestMemo.userProps = Object.assign(Object.create(null), all);
      _requestMemo.userPropsLoadedAll = true;
    } else {
      _requestMemo.userProps = Object.create(null);
      _requestMemo.userPropsLoadedAll = false;
    }
  }
  if (Object.prototype.hasOwnProperty.call(_requestMemo.userProps, key)) {
    return _requestMemo.userProps[key];
  }
  if (_requestMemo.userPropsLoadedAll) return null;
  const store = optProps || PropertiesService.getUserProperties();
  const val = (store && typeof store.getProperty === 'function') ? store.getProperty(key) : null;
  _requestMemo.userProps[key] = val;
  return val;
}

function setMemoizedUserProperty(key, value, optProps) {
  const store = optProps || (typeof PropertiesService !== 'undefined' && typeof PropertiesService.getUserProperties === 'function'
    ? PropertiesService.getUserProperties()
    : null);
  const strVal = String(value);
  if (store && typeof store.setProperty === 'function') {
    store.setProperty(key, strVal);
  }
  if (_requestMemo && _requestMemo.userProps !== null) {
    _requestMemo.userProps[key] = strVal;
  }
}

function deleteMemoizedUserProperty(key, optProps) {
  const store = optProps || (typeof PropertiesService !== 'undefined' && typeof PropertiesService.getUserProperties === 'function'
    ? PropertiesService.getUserProperties()
    : null);
  if (store && typeof store.deleteProperty === 'function') {
    store.deleteProperty(key);
  }
  if (_requestMemo && _requestMemo.userProps !== null) {
    _requestMemo.userProps[key] = null;
  }
}

/** Pure-JS UTF-8 byte length (safe in GAS V8 and Node VM mocks without Buffer/TextEncoder). */
function utf8ByteLength(str) {
  const text = String(str || '');
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xD800 && code <= 0xDBFF && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xDC00 && next <= 0xDFFF) {
        bytes += 4;
        i++;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Returns the concrete spreadsheet ID only when available on the resolved spreadsheet object.
 * Never returns a generic fallback key (preventing cross-workbook or test-mock cache collisions).
 */
function resolveCacheSpreadsheetId(spreadsheet) {
  if (!spreadsheet || typeof spreadsheet.getId !== 'function') return '';
  try {
    return String(spreadsheet.getId() || '').trim();
  } catch (_) {
    return '';
  }
}

/**
 * Resolves the active operational budget spreadsheet.
 * Uses ACTIVE_SPREADSHEET_ID from Script Properties when set (allowing zero-webhook-churn
 * annual rollover across Budget 2026 -> Budget 2027+), falling back to getActiveSpreadsheet().
 *
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [optSpreadsheet]
 * @return {GoogleAppsScript.Spreadsheet.Spreadsheet|null}
 */
function getActiveBudgetSpreadsheet(optSpreadsheet) {
  if (optSpreadsheet) return optSpreadsheet;
  const configuredId = String(getMemoizedScriptProperty('ACTIVE_SPREADSHEET_ID') || '').trim();
  const memoKey = configuredId || '__ACTIVE__';
  if (_requestMemo && Object.prototype.hasOwnProperty.call(_requestMemo.spreadsheets, memoKey)) {
    return _requestMemo.spreadsheets[memoKey];
  }
  let resolved = null;
  if (configuredId) {
    if (typeof SpreadsheetApp === 'undefined' || typeof SpreadsheetApp.openById !== 'function') {
      throw new Error('Cannot open ACTIVE_SPREADSHEET_ID: SpreadsheetApp.openById is unavailable.');
    }
    const opened = SpreadsheetApp.openById(configuredId);
    if (!opened || (typeof opened.getId === 'function' && opened.getId() !== configuredId)) {
      throw new Error('Active spreadsheet identity does not match ACTIVE_SPREADSHEET_ID.');
    }
    resolved = opened;
  } else {
    resolved = (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.getActiveSpreadsheet === 'function')
      ? SpreadsheetApp.getActiveSpreadsheet()
      : null;
  }
  if (_requestMemo && resolved) {
    _requestMemo.spreadsheets[memoKey] = resolved;
  }
  return resolved;
}

/**
 * Resolves the configured annual workbook year from BUDGET_WORKBOOK_YEAR Script Property,
 * spreadsheet title ("Budget 20XX" when ACTIVE_SPREADSHEET_ID is set), or SHEET_FACTS.monthTemplate.workbookYear.
 *
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [optSpreadsheet]
 * @return {number}
 */
function getConfiguredWorkbookYear(optSpreadsheet) {
  const ssKey = resolveCacheSpreadsheetId(optSpreadsheet) || (optSpreadsheet && typeof optSpreadsheet.getName === 'function' ? String(optSpreadsheet.getName() || '') : '__DEFAULT__');
  if (_requestMemo && Object.prototype.hasOwnProperty.call(_requestMemo.workbookYears, ssKey)) {
    return _requestMemo.workbookYears[ssKey];
  }
  const rawYear = String(getMemoizedScriptProperty('BUDGET_WORKBOOK_YEAR') || '').trim();
  if (rawYear) {
    const parsed = Number(rawYear);
    if (!Number.isInteger(parsed) || parsed < 2014 || parsed > 2100) {
      throw new Error('Invalid BUDGET_WORKBOOK_YEAR script property: ' + rawYear);
    }
    if (_requestMemo) _requestMemo.workbookYears[ssKey] = parsed;
    return parsed;
  }
  const configuredId = String(getMemoizedScriptProperty('ACTIVE_SPREADSHEET_ID') || '').trim();
  if (configuredId && optSpreadsheet && typeof optSpreadsheet.getName === 'function') {
    const match = /\b(20\d{2})\b/.exec(String(optSpreadsheet.getName() || ''));
    if (match) {
      const yearNum = Number(match[1]);
      if (_requestMemo) _requestMemo.workbookYears[ssKey] = yearNum;
      return yearNum;
    }
  }
  if (typeof SHEET_FACTS !== 'undefined' && SHEET_FACTS.monthTemplate &&
      Number.isInteger(SHEET_FACTS.monthTemplate.workbookYear)) {
    const yearNum = SHEET_FACTS.monthTemplate.workbookYear;
    if (_requestMemo) _requestMemo.workbookYears[ssKey] = yearNum;
    return yearNum;
  }
  throw new Error('Month template workbook year is not configured.');
}

/**
 * Returns the target Google Spreadsheet instance.
 * When useTest is true, opens and returns the sandbox spreadsheet defined by
 * SHEET_FACTS.TEST_SPREADSHEET_ID. Missing, inaccessible or mismatched sandbox
 * targets throw before any sheet access; they never fall back to the active sheet.
 * An explicit spreadsheet is validated without reopening it in sandbox mode.
 * 
 * @param {boolean} [useTest=false] - If true, returns the test sandbox spreadsheet.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [optSpreadsheet] - Already-resolved target.
 * @return {GoogleAppsScript.Spreadsheet.Spreadsheet} Target spreadsheet instance.
 */
function getTargetSpreadsheet(useTest, optSpreadsheet) {
  if (useTest) {
    const testId = typeof SHEET_FACTS !== 'undefined' && SHEET_FACTS.TEST_SPREADSHEET_ID
      ? String(SHEET_FACTS.TEST_SPREADSHEET_ID).trim()
      : '';
    if (!testId) {
      throw new Error('TEST_SPREADSHEET_ID is required for sandbox runs. No spreadsheet was modified.');
    }

    let sandbox = optSpreadsheet;
    if (!sandbox) {
      try {
        sandbox = SpreadsheetApp.openById(testId);
      } catch (err) {
        throw new Error(`Cannot open TEST_SPREADSHEET_ID for sandbox runs: ${err.message}. No spreadsheet was modified.`);
      }
    }

    if (!sandbox || typeof sandbox.getId !== 'function' || sandbox.getId() !== testId) {
      throw new Error('Sandbox spreadsheet identity does not match TEST_SPREADSHEET_ID. No spreadsheet was modified.');
    }
    return sandbox;
  }
  return getActiveBudgetSpreadsheet(optSpreadsheet);
}
