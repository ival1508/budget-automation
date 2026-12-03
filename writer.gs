/**
 * Budget 2026 Automation v1 - Sheet Writer Component
 * File: writer.gs
 */

/**
 * Formats a sheet cell value (string or Date object) into a DD.MM.YYYY string.
 * 
 * @param {string|Date} cellValue - Value read from column A.
 * @return {string} Formatted date string in DD.MM.YYYY.
 */
/**
 * Formats a sheet cell value (string or Date object) into a DD.MM.YYYY string.
 * 
 * @param {string|Date} cellValue - Value read from column A.
 * @return {string} Formatted date string in DD.MM.YYYY.
 */
function formatSheetDate(cellValue) {
  return typeof normalizeDateString === 'function' ? normalizeDateString(cellValue) : String(cellValue || '').trim();
}

/** Run a sheet mutation under the shared script lock; retain a caller's lock. */
function withBudgetWriteLock(operation) {
  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  const ownsLock = lock && !lock.hasLock();
  if (ownsLock && !lock.tryLock(30000)) throw new Error('Budget write is busy; retry shortly.');
  try {
    return operation();
  } finally {
    if (ownsLock) lock.releaseLock();
  }
}

/** Build the row-local formula for Transactions E (Сумма в SGD). */
function transactionAmountSgdFormula(rowNumber) {
  const row = Math.max(2, Number(rowNumber) || 2);
  return `=IF(D${row}="";"";D${row})`;
}

/** Build the row-local formula for Transactions K (50/30/20). */
function transactionBucketFormula(rowNumber) {
  const row = Math.max(2, Number(rowNumber) || 2);
  return `=IF(H${row}="";"";IFNA(VLOOKUP(H${row};'-'!$B:$C;2;FALSE);"UNKNOWN"))`;
}

const TX_DEDUPE_CACHE_PREFIX = 'tx_dedupe_idx_v1_';
const TX_DEDUPE_CACHE_TTL_SECONDS = 300;
const TX_DEDUPE_CACHE_MAX_UTF8_BYTES = 90000;

function _writerCacheSsId(spreadsheet) {
  if (typeof resolveCacheSpreadsheetId === 'function') return resolveCacheSpreadsheetId(spreadsheet);
  if (!spreadsheet || typeof spreadsheet.getId !== 'function') return '';
  try { return String(spreadsheet.getId() || '').trim(); } catch (_) { return ''; }
}

function _writerUtf8Bytes(str) {
  if (typeof utf8ByteLength === 'function') return utf8ByteLength(str);
  const text = String(str || '');
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xD800 && code <= 0xDBFF && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xDC00 && next <= 0xDFFF) { bytes += 4; i++; }
      else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

function invalidateTransactionsDedupeCache(optSs) {
  try {
    const ss = optSs || (typeof getActiveBudgetSpreadsheet === 'function' ? getActiveBudgetSpreadsheet() : null);
    const ssId = _writerCacheSsId(ss);
    if (!ssId || typeof CacheService === 'undefined' || !CacheService || typeof CacheService.getScriptCache !== 'function') return;
    CacheService.getScriptCache().remove(TX_DEDUPE_CACHE_PREFIX + ssId);
  } catch (_) {}
}

/** Find the latest real F/G formulas independently, reading tail-25 rows first before falling back to earlier rows. */
function getTransactionBalanceTemplates(sheet) {
  const templates = [null, null];
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return templates;
  const scanRange = (startRow, endRow) => {
    const height = endRow - startRow + 1;
    if (height <= 0) return;
    const formulas = sheet.getRange(startRow, 6, height, 2).getFormulasR1C1();
    for (let r = formulas.length - 1; r >= 0; r--) {
      for (let col = 0; col < 2; col++) {
        if (!templates[col] && formulas[r][col]) {
          templates[col] = { row: startRow + r, formula: formulas[r][col] };
        }
      }
      if (templates[0] && templates[1]) break;
    }
  };
  const tailStart = Math.max(2, lastRow - 24);
  scanRange(tailStart, lastRow);
  if ((!templates[0] || !templates[1]) && tailStart > 2) {
    scanRange(2, tailStart - 1);
  }
  return templates;
}

/** Fill only missing F/G cells on existing transaction rows; retain all balances and seeds. */
function repairMissingTransactionBalances(ss) {
  return withBudgetWriteLock(() => {
    const spreadsheet = getActiveBudgetSpreadsheet(ss);
    const sheet = getTransactionsSheet(spreadsheet);
    const headers = sheet.getRange(1, 1, 1, 7).getDisplayValues()[0]
      .map(value => String(value || '').trim().toLowerCase().replace(/ё/g, 'е'));
    if (['счет', 'account'].indexOf(headers[1]) === -1 ||
        ['на счете до', 'balance before'].indexOf(headers[5]) === -1 ||
        ['на счете после', 'balance after'].indexOf(headers[6]) === -1) {
      throw new Error('Transactions balance layout is unexpected. No balances were changed.');
    }
    const rowCount = Math.max(0, sheet.getLastRow() - 1);
    const templates = getTransactionBalanceTemplates(sheet);
    const values = rowCount ? sheet.getRange(2, 1, rowCount, 7).getValues() : [];
    const formulas = rowCount ? sheet.getRange(2, 6, rowCount, 2).getFormulasR1C1() : [];
    const seenAccounts = new Set();
    const repairs = [];
    const latest = [null, null];
    for (let r = 0; r < values.length; r++) {
      const account = String(values[r][1] || '').trim();
      if (!account) continue;
      const firstForAccount = !seenAccounts.has(account);
      seenAccounts.add(account);
      for (let col = 0; col < 2; col++) {
        if (formulas[r][col]) latest[col] = formulas[r][col];
        if (formulas[r][col] || values[r][5 + col] !== '') continue;
        if (col === 0 && firstForAccount) {
          repairs.push({ row: r + 2, col: 6, seed: true });
        } else {
          const formula = latest[col] || (templates[col] && templates[col].formula);
          if (!formula) throw new Error('No existing Transactions balance formula in column ' + (col === 0 ? 'F' : 'G') + '. No balances were changed.');
          repairs.push({ row: r + 2, col: col + 6, formula: formula });
        }
      }
    }
    // Validate the complete plan before changing any cell.
    repairs.forEach(repair => {
      const cell = sheet.getRange(repair.row, repair.col);
      if (repair.seed) cell.setValue(0);
      else cell.setFormulaR1C1(repair.formula);
    });
    if (repairs.length) {
      SpreadsheetApp.flush();
      invalidateTransactionsDedupeCache(spreadsheet);
    }
    const message = `Repaired ${repairs.length} missing Transactions balance cell(s) in F:G.`;
    Logger.log(message);
    if (typeof spreadsheet.toast === 'function') spreadsheet.toast(message, 'Budget', 6);
    return { updatedCells: repairs.length };
  });
}

/**
 * Replace derived values in existing Transactions rows with formulas.
 * The header and reference-tab checks run before either destination column changes.
 *
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [ss] - Optional Spreadsheet instance.
 * @return {Object} Result summary { updatedRows }.
 */
function repairTransactionDerivedFormulas(ss) {
  return withBudgetWriteLock(() => {
    const spreadsheet = getActiveBudgetSpreadsheet(ss);
    if (!spreadsheet) throw new Error('No active spreadsheet found.');

    const sheet = getTransactionsSheet(spreadsheet);
    const headers = sheet.getRange(1, 1, 1, 11).getDisplayValues()[0]
      .map(value => String(value || '').trim().toLowerCase());
    const validHeader = (actual, accepted) => accepted.indexOf(actual) !== -1;
    if (!validHeader(headers[3], ['сумма', 'amount']) ||
        !validHeader(headers[4], ['сумма в sgd', 'amount sgd', 'sum sgd']) ||
        !validHeader(headers[7], ['категория', 'category']) ||
        !headers[10].startsWith('50/30/20')) {
      throw new Error('Transactions layout is unexpected. Expected D=Сумма, E=Сумма в SGD, H=Категория and K=50/30/20. No formulas were changed.');
    }

    const referenceSheet = spreadsheet.getSheetByName('-');
    if (!referenceSheet || referenceSheet.getLastRow() < 1 || referenceSheet.getLastColumn() < 3) {
      throw new Error('Reference tab "-" with category/bucket values in B:C is required. No formulas were changed.');
    }
    const referenceValues = referenceSheet.getRange(1, 2, referenceSheet.getLastRow(), 2).getDisplayValues();
    const hasReferencePair = referenceValues.some(row => {
      const category = String(row[0] || '').trim();
      const bucket = String(row[1] || '').trim();
      return category && bucket && ['категория', 'category'].indexOf(category.toLowerCase()) === -1;
    });
    if (!hasReferencePair) {
      throw new Error('Reference tab "-" has no category/bucket pairs in B:C. No formulas were changed.');
    }

    const rowCount = Math.max(0, sheet.getLastRow() - 1);
    if (rowCount > 0) {
      const amountFormulas = [];
      const bucketFormulas = [];
      for (let i = 0; i < rowCount; i++) {
        const rowNumber = i + 2;
        amountFormulas.push([transactionAmountSgdFormula(rowNumber)]);
        bucketFormulas.push([transactionBucketFormula(rowNumber)]);
      }
      sheet.getRange(2, 5, rowCount, 1).setFormulas(amountFormulas);
      sheet.getRange(2, 11, rowCount, 1).setFormulas(bucketFormulas);
      SpreadsheetApp.flush();
      invalidateTransactionsDedupeCache(spreadsheet);
    }
    if (typeof invalidateCategoryBucketCache === 'function') {
      invalidateCategoryBucketCache(spreadsheet);
    }

    const message = `Repaired Transactions formulas in E and K for ${rowCount} row(s).`;
    Logger.log(message);
    if (typeof spreadsheet.toast === 'function') spreadsheet.toast(message, 'Budget', 6);
    return { updatedRows: rowCount };
  });
}

/**
 * Appends approved transactions to the 'Transactions' sheet.
 * 
 * Enforces key invariants:
 * 1. Batch writes columns A-K in a single setValues operation (§6.6).
 * 2. Writes the raw SGD number to D and a row-local =D formula to E.
 * 3. Writes a row-local category lookup formula to K using the "-" tab B:C taxonomy.
 * 4. Does NOT compute running balances in code. Fills every new F:G row with existing R1C1 formulas (§4.3, §6.6).
 * 5. Checks if account in column B has ever appeared in the sheet before.
 *    For the VERY FIRST row of a new account, writes literal `0` into column F instead of copying formula (§6.6).
 * 6. Idempotent: Skips rows whose dedupe_key already exists in the sheet (§6.6, §6.7).
 * 
 * @param {Array<Object>} transactionsArray - Array of enriched transaction objects.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [ss] - Optional Spreadsheet instance.
 * @param {boolean} [optDryRun] - Optional override for DRY_RUN mode.
 * @return {Object} Result summary { writtenCount, skippedCount, writtenRows, dryRun }.
 */
function appendTransactions(transactionsArray, ss, optDryRun) {
  return withBudgetWriteLock(() => {
    const resolvedSs = ss || (typeof getActiveBudgetSpreadsheet === 'function' ? getActiveBudgetSpreadsheet() : null);
    const result = appendTransactionsUnlocked(transactionsArray, resolvedSs, optDryRun);
    if (!Array.isArray(transactionsArray) || !transactionsArray.length) return result;
    const dryRun = typeof optDryRun === 'boolean' ? optDryRun : Boolean(SHEET_FACTS.DRY_RUN);
    if (dryRun) return result;
    const afterReceipts = typeof captureReceiptItemsAfterWrite === 'function'
      ? captureReceiptItemsAfterWrite(transactionsArray || [], result, resolvedSs)
      : result;
    const afterTrips = typeof syncTripLedgerAfterWrite === 'function'
      ? syncTripLedgerAfterWrite(transactionsArray || [], afterReceipts, resolvedSs)
      : afterReceipts;
    const afterSubs = typeof syncSubscriptionsAfterWrite === 'function'
      ? syncSubscriptionsAfterWrite(transactionsArray || [], afterTrips, resolvedSs)
      : afterTrips;
    const finalResult = typeof auditKidsTransactionsAfterWrite === 'function'
      ? auditKidsTransactionsAfterWrite(transactionsArray || [], afterSubs)
      : afterSubs;
    if (finalResult && Object.prototype.hasOwnProperty.call(finalResult, '_ledgerRawKeyCounts')) {
      delete finalResult._ledgerRawKeyCounts;
    }
    return finalResult;
  });
}

function appendTransactionsUnlocked(transactionsArray, ss, optDryRun) {
  if (!Array.isArray(transactionsArray) || transactionsArray.length === 0) {
    return { writtenCount: 0, skippedCount: 0, writtenRows: [] };
  }

  const resolvedSs = ss || (typeof getActiveBudgetSpreadsheet === 'function' ? getActiveBudgetSpreadsheet() : null);
  const sheet = getTransactionsSheet(resolvedSs);
  const lastRow = sheet.getLastRow();

  // 1. Read existing sheet data to build pure-JS raw Dedupe Key set, receipt parent counts & Seen Accounts set (§6.6, §6.7)
  const existingDedupeRawKeys = new Set();
  const existingPaymentKeys = new Set();
  const seenAccounts = new Set();
  const ledgerRawKeyCounts = new Map();

  if (lastRow >= 2) {
    // Read through Notes so explicit other-bank payment destinations stay scoped.
    const existingValues = sheet.getRange(2, 1, lastRow - 1, 10).getValues();
    
    for (let r = 0; r < existingValues.length; r++) {
      const row = existingValues[r];
      const dateStr = formatSheetDate(row[0]);
      const accountStr = String(row[1] || '').trim();
      const amountNum = Number(row[3]) || 0;
      const whereStr = String(row[8] || '').trim();
      const rawKey = buildDedupeRawKey(dateStr, accountStr, amountNum, whereStr);
      ledgerRawKeyCounts.set(rawKey, (ledgerRawKeyCounts.get(rawKey) || 0) + 1);

      const paymentKey = dbsCreditCardPaymentKey({ date: dateStr, account: accountStr,
        amount: amountNum, category: row[7], where: whereStr, notes: row[9] });
      if (paymentKey) existingPaymentKeys.add(paymentKey);

      if (accountStr) {
        seenAccounts.add(accountStr);
      }

      if (dateStr && (amountNum !== 0 || whereStr)) {
        existingDedupeRawKeys.add(rawKey);
      }
    }
  }

  // 2. Idempotency Filtering: Filter out duplicate transactions unless force_add is set (§6.7)
  const toAppend = [];
  const outcomeByInput = new Map();
  let skippedCount = 0;
  const categoryBucketMap = typeof getCategoryBucketMap === 'function' ? getCategoryBucketMap(resolvedSs) : null;

  const entries = prepareDbsCreditCardPaymentEntries(transactionsArray, categoryBucketMap);
  for (const entry of entries) {
    const txn = entry.transaction;
    const i = entry.inputIndex;
    // Ensure transaction is enriched before checking key
    const enriched = txn.dedupe_key ? txn : enrichTransaction(txn, categoryBucketMap);
    // The staging reviewer explicitly selected this type; do not reclassify it.
    if (txn.reviewed_type === true && !isDbsCreditCardPayment(txn)) enriched.type = txn.type;

    const isForced = Array.isArray(enriched.flags) && enriched.flags.indexOf('force_add') !== -1;
    const itemRawKey = buildDedupeRawKey(enriched.date, enriched.account, enriched.amount, enriched.where);

    // Only skip if duplicate AND not explicitly forced by the user
    const paymentKey = dbsCreditCardPaymentKey(enriched);
    if (!isForced && (existingDedupeRawKeys.has(itemRawKey) ||
        (paymentKey && existingPaymentKeys.has(paymentKey)))) {
      Logger.log(`Skipping duplicate row: ${enriched.where} (${enriched.amount})`);
      skippedCount++;
      if (!outcomeByInput.has(i)) outcomeByInput.set(i, 'duplicate_review');
    } else {
      outcomeByInput.set(i, 'pending');
      toAppend.push(enriched);
      // Track dedupe key within current batch to prevent intra-batch duplicates
      existingDedupeRawKeys.add(itemRawKey);
      if (paymentKey) existingPaymentKeys.add(paymentKey);
    }
  }
  const rowOutcomes = Array.from(outcomeByInput, ([inputIndex, status]) => ({ inputIndex, status }));

  if (toAppend.length === 0) {
    return { writtenCount: 0, skippedCount: skippedCount, writtenRows: [], rowOutcomes: rowOutcomes, _ledgerRawKeyCounts: ledgerRawKeyCounts };
  }

  // 3. Prepare 2D Array for Input Columns (§4.1, §6.6)
  // Columns: A:Дата, B:Счёт, C:Тип, D:Сумма, E:Сумма в SGD, F:G balances, H:Категория, I:Где, J:Notes, K:50/30/20
  const rows2D = [];
  const startRow = lastRow + 1;
  const newAccountsInBatch = [];
  const balanceTemplates = getTransactionBalanceTemplates(sheet);
  const r1c1Formula = balanceTemplates[1] ? String(balanceTemplates[1].formula || '').toUpperCase() : '';
  const signedCredits = !/ПОЛУЧЕНИЕ ДЕНЕГ|ДОХОД/.test(r1c1Formula) &&
    (/-\s*R(?:\[0\])?C(?:\[-[23]\]|[45])(?![0-9])/.test(r1c1Formula) || /-\s*\$?[DE]\$?\d/.test(r1c1Formula));

  for (let i = 0; i < toAppend.length; i++) {
    const txn = toAppend[i];
    
    // Column D is the single amount value; E and K derive from D and H.
    let sgdAmount = Number(txn.amount_sgd !== undefined && txn.amount_sgd !== null ? txn.amount_sgd : txn.amount) || 0;
    if (isDbsCreditCardPayment(txn)) {
      sgdAmount = Math.abs(sgdAmount) * (signedCredits && txn.account === 'DBS CC SGD' ? -1 : 1);
    }
    const rowNumber = startRow + i;

    // Track newly seen accounts to apply initial opening balance seed (§6.6)
    const isNewAccount = !seenAccounts.has(txn.account);
    if (isNewAccount) {
      newAccountsInBatch.push({ rowIndex: startRow + i, account: txn.account });
      seenAccounts.add(txn.account);
    }

    const notesText = formatFlagsForSheet(txn.flags, txn.notes);

    rows2D.push([
      txn.date || '',             // A: Дата
      txn.account || '',          // B: Счёт
      txn.type || 'Расходы',      // C: Тип
      sgdAmount,                  // D: Сумма (raw number)
      transactionAmountSgdFormula(rowNumber), // E: Сумма в SGD (=D for this row)
      '',                         // F: На счете до (formula / seed placeholder)
      '',                         // G: На счете после (formula placeholder)
      txn.category || 'Другое',   // H: Категория
      txn.where || '',            // I: Где / Merchant
      notesText,                  // J: Notes & Tracking Flags
      transactionBucketFormula(rowNumber) // K: 50/30/20 derived from H and "-"!B:C
    ]);
  }

  // 4. DRY_RUN Check: If DRY_RUN is active, log exact rows without touching sheet (§6.6, PRD Stage 3)
  const isDryRun = (typeof optDryRun === 'boolean')
    ? optDryRun
    : (typeof SHEET_FACTS !== 'undefined' && Boolean(SHEET_FACTS.DRY_RUN));

  if (isDryRun) {
    Logger.log(`[DRY_RUN] DRY_RUN is active. Would append ${rows2D.length} rows to "${sheet.getName()}" (starting row ${startRow}):`);
    rows2D.forEach((r, idx) => {
      Logger.log(`  [DRY_RUN Row ${idx + 1}] Date: ${r[0]} | Account: ${r[1]} | Type: ${r[2]} | Amount: ${r[3]} | SGD: ${r[4]} | Category: ${r[7]} | Where: ${r[8]} | Notes: ${r[9]} | Bucket: ${r[10]}`);
    });
    return {
      writtenCount: toAppend.length,
      skippedCount: skippedCount,
      writtenRows: toAppend,
      rows2D: rows2D,
      rowOutcomes: rowOutcomes.map(r => ({ ...r, status: r.status === 'pending' ? 'would_import' : r.status })),
      dryRun: true
    };
  }

  // Validate templates before writing inputs. R1C1 retains relative references for every row.
  // A blank tail or a literal opening seed must never become the next formula template.
  const needsBeforeFormula = toAppend.length > newAccountsInBatch.length;
  if (!balanceTemplates[1] || (needsBeforeFormula && !balanceTemplates[0])) {
    throw new Error('Transactions balance formulas are missing in F or G. Restore a valid formula template before importing. No transactions were written.');
  }
  const balanceFormulas = toAppend.map(() => [
    balanceTemplates[0] ? balanceTemplates[0].formula : '',
    balanceTemplates[1].formula
  ]);

  // 4. Batch Write Input Columns A-K in a single operation (§6.6)
  sheet.getRange(startRow, 1, rows2D.length, 11).setValues(rows2D);

  // copyTo uses only the destination's top-left cell; it does not fill a taller batch.
  sheet.getRange(startRow, 6, rows2D.length, 2).setFormulasR1C1(balanceFormulas);

  // 6. New Account Seed Logic: Set literal 0 in column F for first row of unseen accounts (§6.6)
  for (let k = 0; k < newAccountsInBatch.length; k++) {
    const seedInfo = newAccountsInBatch[k];
    sheet.getRange(seedInfo.rowIndex, 6).setValue(0);
  }

  // Update shared ledger raw-key counts with exact written Column D (sgdAmount) values for LineItems persistence
  for (let i = 0; i < rows2D.length; i++) {
    const r = rows2D[i];
    const writtenRawKey = buildDedupeRawKey(formatSheetDate(r[0]), String(r[1] || '').trim(), Number(r[3]) || 0, String(r[8] || '').trim());
    ledgerRawKeyCounts.set(writtenRawKey, (ledgerRawKeyCounts.get(writtenRawKey) || 0) + 1);
  }

  invalidateTransactionsDedupeCache(resolvedSs);

  return {
    writtenCount: toAppend.length,
    skippedCount: skippedCount,
    writtenRows: toAppend,
    rowOutcomes: rowOutcomes.map(r => ({ ...r, status: r.status === 'pending' ? 'imported' : r.status })),
    dryRun: false,
    _ledgerRawKeyCounts: ledgerRawKeyCounts
  };
}

/**
 * Loads the recent-1,000-row Transactions dedupe index from a compact columnar CacheService entry
 * (~45 KB UTF-8 vs ~330 KB pre-expanded) validated against sheet.getLastRow(), or scans the sheet live.
 */
function _loadTransactionsDedupeIndex(spreadsheet, sheet, lastRow, bypassCache) {
  const ssId = _writerCacheSsId(spreadsheet);
  const canUseCache = Boolean(
    !bypassCache && ssId &&
    typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function'
  );
  const cacheKey = ssId ? (TX_DEDUPE_CACHE_PREFIX + ssId) : '';
  let compact = null;

  if (canUseCache) {
    try {
      const raw = CacheService.getScriptCache().get(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.lastRow === lastRow && Array.isArray(parsed.accounts) &&
            Array.isArray(parsed.types) && Array.isArray(parsed.rows)) {
          compact = parsed;
        }
      }
    } catch (_) {}
  }

  if (!compact) {
    const startRow = Math.max(2, lastRow - 1000);
    const numRows = lastRow - startRow + 1;
    const existingValues = sheet.getRange(startRow, 1, numRows, 10).getValues();
    const accounts = [];
    const accMap = new Map();
    const types = [];
    const typeMap = new Map();
    const rows = [];
    const intern = (arr, map, val) => {
      let idx = map.get(val);
      if (idx === undefined) { idx = arr.length; arr.push(val); map.set(val, idx); }
      return idx;
    };
    const expenseTypes = [TRANSACTION_TYPES.EXPENSE, TRANSACTION_TYPES.FIXED_EXPENSE.trim()];

    for (let i = 0; i < existingValues.length; i++) {
      const row = existingValues[i];
      const dateStr = formatSheetDate(row[0]);
      const accountStr = String(row[1] || '').trim();
      const typeStr = String(row[2] || '').trim();
      const amountNum = Number(row[3]) || 0;
      const amountSgdNum = Number(row[4]) || amountNum;
      const whereStr = String(row[8] || '').trim();
      const paymentKey = dbsCreditCardPaymentKey({ date: dateStr, account: accountStr,
        amount: amountNum, category: row[7], where: whereStr, notes: row[9] }) || '';
      const isReceiptParent = (expenseTypes.indexOf(typeStr) !== -1 && amountNum > 0) ? 1 : 0;
      if (!dateStr && !paymentKey && !isReceiptParent) continue;
      rows.push([
        dateStr,
        intern(accounts, accMap, accountStr),
        intern(types, typeMap, typeStr),
        amountNum,
        amountSgdNum,
        whereStr,
        paymentKey,
        isReceiptParent
      ]);
    }
    compact = { lastRow: lastRow, accounts: accounts, types: types, rows: rows };
    if (canUseCache) {
      try {
        const serialized = JSON.stringify(compact);
        if (_writerUtf8Bytes(serialized) <= TX_DEDUPE_CACHE_MAX_UTF8_BYTES) {
          CacheService.getScriptCache().put(cacheKey, serialized, TX_DEDUPE_CACHE_TTL_SECONDS);
        }
      } catch (_) {}
    }
  }

  // Reconstruct ephemeral in-memory lookup structures in pure V8 JS (~2-4ms for 1,000 rows, 0 SHA-256 calls)
  const existingExactRawKeys = new Set();
  const existingFuzzyKeys = new Map();
  const existingByWhere = new Map();
  const existingPaymentKeys = new Set();
  const existingReceiptParentRawKeys = new Set();
  const accounts = compact.accounts;
  const types = compact.types;
  const rows = compact.rows;

  for (let i = 0; i < rows.length; i++) {
    const t = rows[i];
    const dateStr = t[0];
    const accountStr = accounts[t[1]] || '';
    const typeStr = types[t[2]] || '';
    const amountNum = t[3];
    const amountSgdNum = t[4];
    const whereStr = t[5];
    const paymentKey = t[6];
    const isReceiptParent = t[7] === 1;

    if (isReceiptParent) {
      existingReceiptParentRawKeys.add(buildDedupeRawKey(dateStr, accountStr, amountNum, ''));
    }
    if (paymentKey) existingPaymentKeys.add(paymentKey);

    if (dateStr && (amountNum !== 0 || whereStr)) {
      existingExactRawKeys.add(buildDedupeRawKey(dateStr, accountStr, amountNum, whereStr));
      const fuzzyKeys = generateFuzzyDedupeKeys(dateStr, accountStr, amountNum, whereStr);
      for (let f = 0; f < fuzzyKeys.length; f++) {
        if (!existingFuzzyKeys.has(fuzzyKeys[f])) {
          existingFuzzyKeys.set(fuzzyKeys[f], { date: dateStr, account: accountStr, amount: amountNum, where: whereStr });
        }
      }
      const compWhere = compactWhere(whereStr);
      if (compWhere && amountSgdNum > 0 && !paymentKey) {
        if (!existingByWhere.has(compWhere)) existingByWhere.set(compWhere, []);
        existingByWhere.get(compWhere).push({
          date: dateStr,
          account: accountStr,
          type: typeStr,
          amount: amountNum,
          amount_sgd: amountSgdNum,
          currency: 'SGD',
          where: whereStr
        });
      }
    }
  }

  return {
    existingExactRawKeys,
    existingFuzzyKeys,
    existingByWhere,
    existingPaymentKeys,
    existingReceiptParentRawKeys
  };
}

/**
 * Checks incoming transactions against existing sheet rows and flags any matching dedupe keys
 * with 'possible_duplicate' and 'needs_review: true' before proposal rendering (§6.7).
 * Also flags intra-batch duplicates if the user submitted duplicate items in the same input.
 * 
 * @param {Array<Object>} transactions - Array of enriched transaction objects.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [optSs] - Optional Spreadsheet instance.
 * @param {Object} [optOptions] - Optional { bypassCache: boolean }.
 * @return {Array<Object>} Transactions array with duplicate flags attached.
 */
function flagExistingDuplicates(transactions, optSs, optOptions) {
  if (!Array.isArray(transactions) || transactions.length === 0) {
    return transactions;
  }

  try {
    const spreadsheet = getActiveBudgetSpreadsheet(optSs);
    if (!spreadsheet) return transactions;
    const sheet = spreadsheet.getSheetByName('Transactions');
    if (!sheet) return transactions;

    const lastRow = sheet.getLastRow();
    if (lastRow <= 1) return transactions;

    const bypassCache = Boolean(optOptions && optOptions.bypassCache);
    const idx = _loadTransactionsDedupeIndex(spreadsheet, sheet, lastRow, bypassCache);
    const existingExactRawKeys = idx.existingExactRawKeys;
    const existingFuzzyKeys = idx.existingFuzzyKeys;
    const existingByWhere = idx.existingByWhere;
    const existingPaymentKeys = idx.existingPaymentKeys;
    const existingReceiptParentRawKeys = idx.existingReceiptParentRawKeys;

    // Intra-batch sets to catch duplicates in the same batch/message
    const seenInBatchExactRaw = new Set();
    const seenInBatchFuzzy = new Set();
    const seenInBatchByWhere = new Map();

    // Check incoming transactions against existing sheet keys & intra-batch duplicates
    for (let j = 0; j < transactions.length; j++) {
      const item = transactions[j];
      // Always recompute canonical 64-char SHA-256 dedupe_key on the proposal item
      const itemRawKey = buildDedupeRawKey(item.date, item.account, item.amount, item.where);
      item.dedupe_key = generateDedupeKey(item.date, item.account, item.amount, item.where);
      const itemFuzzyKeys = generateFuzzyDedupeKeys(item.date, item.account, item.amount, item.where);
      const itemCompWhere = compactWhere(item.where);
      const paymentKey = dbsCreditCardPaymentKey(item);

      let isDuplicate = false;
      let duplicateMatch = null;

      // 1. Check against sheet database
      if (paymentKey) {
        // A one-sided legacy payment still needs its missing leg. Let approval
        // repair it rather than offering to skip the whole transfer as a duplicate.
        const otherAccount = item.account === 'DBS SGD' ? 'DBS CC SGD' : 'DBS SGD';
        isDuplicate = existingPaymentKeys.has(paymentKey) && existingPaymentKeys.has(
          dbsCreditCardPaymentKey({ ...item, account: otherAccount }));
      } else if (existingExactRawKeys.has(itemRawKey)) {
        isDuplicate = true;
      } else {
        for (let k = 0; k < itemFuzzyKeys.length; k++) {
          if (existingFuzzyKeys.has(itemFuzzyKeys[k])) {
            isDuplicate = true;
            break;
          }
        }
        if (!isDuplicate && itemCompWhere && typeof findCrossBorderFeeDuplicate === 'function') {
          const feeMatch = findCrossBorderFeeDuplicate(item, existingByWhere.get(itemCompWhere));
          if (feeMatch) {
            isDuplicate = true;
            duplicateMatch = {
              kind: 'cross_border_fee',
              date: feeMatch.date,
              account: feeMatch.account,
              amount: feeMatch.amount_sgd || feeMatch.amount,
              where: feeMatch.where
            };
          }
        }
      }

      // The proposal can offer receipt-only capture only for a recorded
      // purchase. A duplicate within this upload has no recorded parent yet.
      const receiptAmount = Number((item.currency || 'SGD') === 'SGD' ? item.amount : item.amount_sgd);
      item.receipt_existing_purchase = Boolean(item.receipt_capture && isDuplicate &&
        existingReceiptParentRawKeys.has(buildDedupeRawKey(item.date, item.account, receiptAmount, '')));

      // 2. Check for intra-batch duplicate (same message / receipt)
      if (!isDuplicate) {
        if (seenInBatchExactRaw.has(itemRawKey)) {
          isDuplicate = true;
        } else {
          for (let k = 0; k < itemFuzzyKeys.length; k++) {
            if (seenInBatchFuzzy.has(itemFuzzyKeys[k])) {
              isDuplicate = true;
              break;
            }
          }
          if (!isDuplicate && !paymentKey && itemCompWhere && typeof findCrossBorderFeeDuplicate === 'function') {
            const batchFeeMatch = findCrossBorderFeeDuplicate(item, seenInBatchByWhere.get(itemCompWhere));
            if (batchFeeMatch) {
              isDuplicate = true;
              duplicateMatch = {
                kind: 'cross_border_fee',
                date: normalizeDateString(batchFeeMatch.date),
                account: batchFeeMatch.account || DEFAULT_ACCOUNT,
                amount: resolveSgdComparisonAmount(batchFeeMatch),
                where: batchFeeMatch.where,
                intra_batch: true
              };
            }
          }
        }
      }

      // Record in batch trackers
      seenInBatchExactRaw.add(itemRawKey);
      itemFuzzyKeys.forEach(k => seenInBatchFuzzy.add(k));
      if (!paymentKey && itemCompWhere && typeof resolveSgdComparisonAmount === 'function' &&
          resolveSgdComparisonAmount(item) > 0) {
        if (!seenInBatchByWhere.has(itemCompWhere)) seenInBatchByWhere.set(itemCompWhere, []);
        seenInBatchByWhere.get(itemCompWhere).push(item);
      }

      item.flags = item.flags || [];
      const isForced = item.flags.includes('force_add');

      if (isDuplicate && !isForced) {
        if (!item.flags.includes('possible_duplicate')) {
          item.flags.push('possible_duplicate');
        }
        if (duplicateMatch) {
          item.duplicate_match = duplicateMatch;
        } else {
          delete item.duplicate_match;
        }
        item.needs_review = true;
        Logger.log(duplicateMatch
          ? `⚠️ Cross-border ~1% fee duplicate flagged: ${item.where} (S$${item.amount} on ${item.date} vs S$${duplicateMatch.amount} on ${duplicateMatch.date})`
          : `⚠️ Duplicate flagged: ${item.where} (S$${item.amount} on ${item.date})`);
      } else if (!isDuplicate && !isForced) {
        // Clear stale possible_duplicate flag if user edited item to no longer match
        item.flags = item.flags.filter(f => f !== 'possible_duplicate');
        delete item.duplicate_match;
        
        const hasOtherFlags = item.flags.length > 0;
        const hasLowConf = item.confidence && (item.confidence.category < 0.8 || item.confidence.amount < 0.9);
        const isForeign = item.currency && item.currency !== 'SGD';
        if (!hasOtherFlags && !hasLowConf && !isForeign) {
          item.needs_review = false;
        }
      }
    }
  } catch (e) {
    Logger.log('Error checking duplicates: ' + e.toString());
  }

  return transactions;
}

/**
 * Formats tracking flags into a readable notes string for Column J (§6.6).
 * 
 * @param {Array<string>} [flags] - Array of flag identifiers.
 * @param {string} [existingNotes] - Additional user notes.
 * @return {string} Combined notes string.
 */
function formatFlagsForSheet(flags, existingNotes) {
  if (!flags || !Array.isArray(flags) || flags.length === 0) return existingNotes || '';

  const tagMap = {
    'reimbursable': '[🔁 Reimbursable]',
    'papa_charge': '[👨‍👦 Papa Charge]',
    'foreign_currency': '[💱 Foreign Currency]',
    'possible_duplicate': '[⚠️ Forced Duplicate]',
    'force_add': '[⚠️ Forced Duplicate]',
    'cc_payoff': '[💳 CC Payoff]'
  };

  const tags = [];
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (tagMap[flag]) {
      tags.push(tagMap[flag]);
    }
  }

  const tagString = tags.join(' ');
  if (!tagString) return existingNotes || '';

  // Combine formatted tags with any existing notes Gemini might have extracted
  return existingNotes ? (tagString + ' — ' + existingNotes) : tagString;
}
