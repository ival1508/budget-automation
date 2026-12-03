/**
 * Budget 2026 Automation v1 - Enriched Transaction & Deduplication Logic
 * File: enricher.gs
 */

/**
 * Normalises a merchant/location string for consistent deduplication and reconciler matching.
 * Converts string to lowercase, strips terminal/bank prefixes, normalizes Grab transaction IDs,
 * strips trailing location/country markers, and collapses whitespace.
 * Shared directly across Phase 1 enricher and Stage 3 reconciler.
 * 
 * @param {string} where - Raw or extracted merchant/location string.
 * @return {string} Normalised merchant string.
 */
function normaliseWhere(where) {
  if (!where || typeof where !== 'string') {
    return '';
  }
  let s = where.toLowerCase().trim().replace(/\s+/g, ' ');

  // Strip leading/trailing quotes or apostrophes
  s = s.replace(/^['"\s]+|['"\s]+$/g, '');

  // Strip common bank/card/POS terminal and gateway prefixes (e.g., "NETS*", "VISA*", "SQ*", "2C2*", "PAYPAL*", "STRIPE*", "SPL ", "GOPAY-", "GRABPAY*", "PAYNOW*")
  s = s.replace(/^(nets|visa|mastercard|sq|2c2|2c2p|paypal|stripe|adyen|spl|gopay|grabpay|paynow)\s*[*:-]?\s*/i, '');

  // Normalize Grab variants into three distinct keys:
  // - Descriptor contains "GRABFOOD" or "GRAB FOOD" -> "grab food"
  // - Descriptor contains "GRAB SUBSCRIPTION" -> "grab subscription"
  // - Otherwise (GRAB* A-..., WWW.GRAB.COM, Grab rides) -> "grab"
  if (/grab[\s*_\-]*food/i.test(s) || /grabfood/i.test(s)) {
    return 'grab food';
  }
  if (/grab[\s*_\-]*subscription/i.test(s)) {
    return 'grab subscription';
  }
  if (/^grab(\*.*|\s+.*)?$/i.test(s) || /www\.grab\.com/i.test(s)) {
    return 'grab';
  }

  // Normalize FairPrice variants ("Fair Price", "NTUC FairPrice", "NETS*FAIRPRICE", "FAIRPRICE FINEST") -> "fairprice"
  s = s.replace(/^(ntuc\s*)?fair\s*price(\b.*)?$/i, 'fairprice');

  // Strip trailing transaction/order noise with digits (e.g., "*12345678" or trailing "*1234")
  s = s.replace(/\*[a-z0-9\-]*\d+[a-z0-9\-]*$/i, '').trim();

  // Strip trailing country and city/country combinations (e.g. "singapore sg", "stockholm se", "sg", "th", "au", "cn", "ie", "us", "se")
  if (s !== 'toys r us') {
    const cityTokens = '(?:singapore|stockholm|bangkok|beijing|dublin|london|sydney|melbourne|tokyo|hong\\s*kong|kuala\\s*lumpur|jakarta|paris|berlin|amsterdam|new\\s*york|seattle)';
    const countryTokens = '(?:singapore|sgp|sg|thailand|tha|th|australia|aus|au|china|chn|cn|ireland|irl|ie|usa|us|sweden|swe|se|united\\s*kingdom|uk|gb|gbr|hong\\s*kong|hkg|hk|malaysia|mys|my|japan|jpn|jp|canada|can|ca|germany|deu|de|france|fra|fr|new\\s*zealand|nzl|nz|indonesia|idn|id|vietnam|vnm|vn|netherlands|nld|nl|taiwan|twn|tw|korea|kor|kr|philippines|phl|ph|india|ind)';
    const locRegex = new RegExp('\\s+(?:' + cityTokens + '\\s+)?' + countryTokens + '$', 'i');
    
    // Loop up to 2 times to strip stacked suffixes like "SINGAPORE SGP" or "SINGAPORE SG"
    for (let iter = 0; iter < 2; iter++) {
      if (locRegex.test(s) && s !== 'toys r us') {
        s = s.replace(locRegex, '').trim();
      } else {
        break;
      }
    }
  }

  return s;
}

/**
 * Resolves a clean, human-readable display name for a merchant for Column I (Где).
 * 1. Checks MERCHANT_ALIASES for a canonical name.
 * 2. Falls back to smart title-casing of the merchant string.
 * 
 * @param {string} rawOrNormMerchant - Raw or normalized merchant string.
 * @return {string} Properly capitalized, clean display name.
 */
function cleanMerchantDisplayName(rawOrNormMerchant) {
  const str = String(rawOrNormMerchant || '').trim();
  if (!str) return '';

  // 1. Check MERCHANT_ALIASES
  const normKey = typeof normaliseWhere === 'function' ? normaliseWhere(str) : str.toLowerCase();
  if (typeof getMerchantAliases === 'function') {
    try {
      const aliases = getMerchantAliases();
      if (aliases && aliases[normKey] && aliases[normKey].canonical) {
        return aliases[normKey].canonical;
      }
    } catch (e) {
      // Ignore alias lookup errors and proceed to title-case fallback
    }
  }

  // 2. Fallback: Smart Title-Casing of the normalised string
  return toSmartTitleCase(normKey || str);
}

/**
 * Converts a merchant string into title case while respecting common brand names and acronyms.
 * 
 * @param {string} str - Raw or normalized merchant string.
 * @return {string} Title-cased merchant string.
 */
function toSmartTitleCase(str) {
  if (!str) return '';

  const brandMap = {
    'dbs': 'DBS',
    'posb': 'POSB',
    'citi': 'Citibank',
    'citibank': 'Citibank',
    'simplygo': 'SimplyGo',
    'fairprice': 'Fair Price',
    'ntuc': 'NTUC',
    'sp': 'SP',
    'mrt': 'MRT',
    'nets': 'NETS',
    'sgd': 'SGD',
    'sg': 'SG',
    'f&b': 'F&B',
    'app': 'App',
    'amazon': 'Amazon',
    'grab': 'Grab',
    'grab food': 'Grab Food',
    'grab subscription': 'Grab Subscription',
    'carousell': 'Carousell',
    'allianz': 'Allianz'
  };

  // If the entire normalized string matches a brand
  const lowerWhole = str.toLowerCase().trim();
  if (brandMap[lowerWhole]) {
    return brandMap[lowerWhole];
  }

  return str.split(/\s+/).map(word => {
    const cleanWord = word.toLowerCase().replace(/[^a-z0-9&]/g, '');
    if (brandMap[cleanWord]) {
      return brandMap[cleanWord];
    }
    // Handle standard word capitalization
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  }).join(' ');
}

/**
 * Retrieves the merchant alias mapping from Script Properties.
 * @return {Object} Dictionary of normalized raw names to preferred names / category metadata.
 */
function _enricherReadScriptProp(key) {
  if (typeof getMemoizedScriptProperty === 'function') return getMemoizedScriptProperty(key);
  return PropertiesService.getScriptProperties().getProperty(key);
}

function _enricherSetScriptProp(key, value) {
  if (typeof setMemoizedScriptProperty === 'function') {
    setMemoizedScriptProperty(key, value);
    return;
  }
  PropertiesService.getScriptProperties().setProperty(key, String(value));
}

function _enricherUtf8Bytes(str) {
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

function getMerchantAliases() {
  const memo = typeof getRequestMemo === 'function' ? getRequestMemo() : null;
  if (memo && memo.merchantAliases !== undefined) {
    return memo.merchantAliases;
  }
  const aliasesJson = _enricherReadScriptProp('MERCHANT_ALIASES');
  let parsed = {};
  if (aliasesJson) {
    try {
      const obj = JSON.parse(aliasesJson);
      if (obj && typeof obj === 'object') parsed = obj;
    } catch (e) {
      parsed = {};
    }
  }
  if (memo) memo.merchantAliases = parsed;
  return parsed;
}

const MERCHANT_ALIASES_MAX_UTF8_BYTES = 8500;

/**
 * Batch-persists merchant alias mappings and category preferences in O(1) ScriptProperties
 * and O(1) Merchants sheet reads/writes, enforcing the 9 KB PropertiesService UTF-8 cap.
 *
 * @param {Array<{rawWhere: string, canonicalWhere: string, category?: string}>} entries
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [optSs]
 */
function saveMerchantAliasesBatch(entries, optSs) {
  if (!Array.isArray(entries) || entries.length === 0) return;

  const normalizedEntries = [];
  for (let i = 0; i < entries.length; i++) {
    const item = entries[i] || {};
    const rawName = String(item.rawWhere || '').trim();
    const canonicalName = String(item.canonicalWhere || rawName).trim();
    if (!canonicalName) continue;
    normalizedEntries.push({
      rawName: rawName || canonicalName,
      canonicalName: canonicalName,
      rawKey: normaliseWhere(rawName || canonicalName),
      canonicalKey: normaliseWhere(canonicalName),
      category: item.category || ''
    });
  }
  if (!normalizedEntries.length) return;

  // 1. Update Merchants sheet first in a single read + batch write so we have count metadata
  //    for 9 KB eviction and permanent storage never loses any merchant.
  const merchantCounts = Object.create(null);
  try {
    const merchantsSheet = typeof initializeLearningStore === 'function' ? initializeLearningStore(optSs) : null;
    if (merchantsSheet) {
      const lastRow = merchantsSheet.getLastRow();
      const todayStr = formatSheetDate(new Date());
      const byCanonicalKey = new Map();
      const existingData = lastRow >= 2
        ? merchantsSheet.getRange(2, 1, lastRow - 1, Math.max(5, merchantsSheet.getLastColumn())).getValues()
        : [];
      for (let r = 0; r < existingData.length; r++) {
        const mName = String(existingData[r][0] || '').trim();
        if (!mName) continue;
        const cKey = normaliseWhere(mName);
        const count = Number(existingData[r][2]) || 0;
        merchantCounts[cKey] = count;
        if (!byCanonicalKey.has(cKey)) {
          byCanonicalKey.set(cKey, {
            rowIndex: r + 2,
            canonicalName: mName,
            category: String(existingData[r][1] || 'Другое'),
            count: count,
            lastSeen: existingData[r][3] || todayStr,
            aliases: String(existingData[r][4] || '').split(',').map(s => s.trim()).filter(Boolean),
            dirty: false
          });
        }
      }

      const newRecords = [];
      for (let i = 0; i < normalizedEntries.length; i++) {
        const e = normalizedEntries[i];
        let rec = byCanonicalKey.get(e.canonicalKey);
        if (rec) {
          rec.canonicalName = e.canonicalName;
          rec.category = e.category || rec.category || 'Другое';
          rec.count = (Number(rec.count) || 0) + 1;
          rec.lastSeen = todayStr;
          if (e.rawName && e.rawKey !== e.canonicalKey && !rec.aliases.includes(e.rawName)) {
            rec.aliases.push(e.rawName);
          }
          rec.dirty = true;
          merchantCounts[e.canonicalKey] = rec.count;
        } else {
          const aliasList = (e.rawName && e.rawKey !== e.canonicalKey) ? [e.rawName] : [];
          rec = {
            rowIndex: -1,
            canonicalName: e.canonicalName,
            category: e.category || 'Другое',
            count: 1,
            lastSeen: todayStr,
            aliases: aliasList,
            dirty: true
          };
          byCanonicalKey.set(e.canonicalKey, rec);
          newRecords.push(rec);
          merchantCounts[e.canonicalKey] = 1;
        }
      }

      const dirtyExisting = [];
      byCanonicalKey.forEach(rec => {
        if (rec.rowIndex >= 2 && rec.dirty) dirtyExisting.push(rec);
      });
      if (dirtyExisting.length === 1) {
        const rec = dirtyExisting[0];
        merchantsSheet.getRange(rec.rowIndex, 1, 1, 5).setValues([[
          rec.canonicalName, rec.category, rec.count, rec.lastSeen, rec.aliases.join(', ')
        ]]);
      } else if (dirtyExisting.length > 1) {
        // Coalesce contiguous existing row updates into a single range write
        dirtyExisting.sort((a, b) => a.rowIndex - b.rowIndex);
        const minRow = dirtyExisting[0].rowIndex;
        const maxRow = dirtyExisting[dirtyExisting.length - 1].rowIndex;
        const dirtyByRow = new Map(dirtyExisting.map(r => [r.rowIndex, r]));
        const block = [];
        for (let rowNum = minRow; rowNum <= maxRow; rowNum++) {
          const rec = dirtyByRow.get(rowNum);
          if (rec) {
            block.push([rec.canonicalName, rec.category, rec.count, rec.lastSeen, rec.aliases.join(', ')]);
          } else {
            const orig = existingData[rowNum - 2] || [];
            block.push([orig[0] || '', orig[1] || '', orig[2] || '', orig[3] || '', orig[4] || '']);
          }
        }
        merchantsSheet.getRange(minRow, 1, block.length, 5).setValues(block);
      }

      if (newRecords.length === 1 && typeof merchantsSheet.appendRow === 'function') {
        const rec = newRecords[0];
        merchantsSheet.appendRow([
          rec.canonicalName, rec.category, rec.count, rec.lastSeen, rec.aliases.join(', ')
        ]);
      } else if (newRecords.length > 0) {
        const appendStart = Math.max(2, merchantsSheet.getLastRow() + 1);
        const rows = newRecords.map(rec => [
          rec.canonicalName, rec.category, rec.count, rec.lastSeen, rec.aliases.join(', ')
        ]);
        merchantsSheet.getRange(appendStart, 1, rows.length, 5).setValues(rows);
      }
      if (typeof invalidateMerchantsCache === 'function') {
        invalidateMerchantsCache(optSs);
      }
    }
  } catch (e) {
    Logger.log('Note: Failed to update Merchants sheet in saveMerchantAliasesBatch: ' + e.message);
  }

  // 2. Update MERCHANT_ALIASES in ScriptProperties once, enforcing 9 KB UTF-8 cap.
  const aliases = Object.assign({}, getMerchantAliases());
  const protectedKeys = new Set();
  for (let i = 0; i < normalizedEntries.length; i++) {
    const e = normalizedEntries[i];
    const resolvedCat = e.category || (aliases[e.rawKey] && aliases[e.rawKey].category) || null;
    delete aliases[e.rawKey];
    const entryObj = resolvedCat ? { canonical: e.canonicalName, category: resolvedCat } : { canonical: e.canonicalName };
    aliases[e.rawKey] = entryObj;
    protectedKeys.add(e.rawKey);

    if (e.canonicalKey !== e.rawKey && e.category &&
        (!aliases[e.canonicalKey] || aliases[e.canonicalKey].category !== e.category)) {
      delete aliases[e.canonicalKey];
      aliases[e.canonicalKey] = { canonical: e.canonicalName, category: e.category };
      protectedKeys.add(e.canonicalKey);
    }
  }

  let serialized = JSON.stringify(aliases);
  if (_enricherUtf8Bytes(serialized) > MERCHANT_ALIASES_MAX_UTF8_BYTES) {
    const evictable = Object.keys(aliases).filter(k => !protectedKeys.has(k));
    // Prefer evicting lowest-frequency / oldest entries first (still stored permanently in Merchants tab)
    evictable.sort((a, b) => {
      const ca = merchantCounts[a] || 0;
      const cb = merchantCounts[b] || 0;
      return ca - cb;
    });
    for (let i = 0; i < evictable.length && _enricherUtf8Bytes(serialized) > MERCHANT_ALIASES_MAX_UTF8_BYTES; i++) {
      delete aliases[evictable[i]];
      serialized = JSON.stringify(aliases);
    }
  }

  _enricherSetScriptProp('MERCHANT_ALIASES', serialized);
  const memo = typeof getRequestMemo === 'function' ? getRequestMemo() : null;
  if (memo) memo.merchantAliases = aliases;
}

/**
 * Saves a new merchant alias mapping and category preference to Script Properties and the Merchants sheet.
 * Records how the user renames a merchant (raw -> canonical) or changes a category for that merchant.
 * 
 * @param {string} rawName - The original merchant name or raw snippet.
 * @param {string} newName - The preferred canonical merchant name.
 * @param {string} [category] - Optional preferred category for this merchant.
 */
function saveMerchantAlias(rawName, newName, category) {
  if (!rawName && !newName) return;
  saveMerchantAliasesBatch([{ rawWhere: rawName || newName, canonicalWhere: newName || rawName, category: category }]);
}
saveMerchantAlias._isBuiltIn = true;

/**
 * Robustly normalizes any date input (Date object, ISO string, DD.MM.YYYY, DD/MM/YYYY)
 * into a canonical DD.MM.YYYY string format.
 * 
 * @param {string|Date} dateVal - Raw date value from input or sheet.
 * @return {string} Canonical date string in DD.MM.YYYY.
 */
function normalizeDateString(dateVal) {
  if (!dateVal) return '';
  const isDateObj = (dateVal instanceof Date || Object.prototype.toString.call(dateVal) === '[object Date]') &&
    typeof dateVal.getTime === 'function';
  if (isDateObj) {
    const ms = dateVal.getTime();
    if (!isNaN(ms)) {
      // Singapore has been fixed at UTC+8 with zero DST since 1982.
      const sgt = new Date(ms + 28800000);
      const y = sgt.getUTCFullYear();
      if (y >= 1982) {
        const d = String(sgt.getUTCDate()).padStart(2, '0');
        const m = String(sgt.getUTCMonth() + 1).padStart(2, '0');
        return `${d}.${m}.${y}`;
      }
    }
    try {
      return Utilities.formatDate(dateVal, 'Asia/Singapore', 'dd.MM.yyyy');
    } catch (e) {
      const d = String(dateVal.getDate()).padStart(2, '0');
      const m = String(dateVal.getMonth() + 1).padStart(2, '0');
      return `${d}.${m}.${dateVal.getFullYear()}`;
    }
  }
  const str = String(dateVal).trim();
  // Match YYYY-MM-DD, YYYY.MM.DD, or YYYY/MM/DD
  const isoMatch = str.match(/^(\d{4})[-/. ](\d{1,2})[-/. ](\d{1,2})$/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = isoMatch[2].padStart(2, '0');
    const d = isoMatch[3].padStart(2, '0');
    return `${d}.${m}.${y}`;
  }
  // Match DD.MM.YYYY, DD/MM/YYYY, or DD-MM-YYYY
  const dmyMatch = str.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})$/);
  if (dmyMatch) {
    const d = dmyMatch[1].padStart(2, '0');
    const m = dmyMatch[2].padStart(2, '0');
    const y = dmyMatch[3];
    return `${d}.${m}.${y}`;
  }
  // Match DD.MM.YY, DD/MM/YY, or DD-MM-YY (e.g. 21.08.26)
  const dmyShortMatch = str.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2})$/);
  if (dmyShortMatch) {
    const d = dmyShortMatch[1].padStart(2, '0');
    const m = dmyShortMatch[2].padStart(2, '0');
    const y = '20' + dmyShortMatch[3];
    return `${d}.${m}.${y}`;
  }
  return str;
}

/**
 * Normalises a merchant string by stripping non-alphanumeric noise for robust comparison.
 * 
 * @param {string} where - Merchant / location string.
 * @return {string} Compact alphanumeric merchant string.
 */
function compactWhere(where) {
  if (!where || typeof where !== 'string') return '';
  return where
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]/gi, '');
}

/**
 * Pure-JS canonical tuple string underlying generateDedupeKey.
 * Bijective with generateDedupeKey without incurring V8<->Java SHA-256 bridge overhead
 * across thousands of ephemeral sheet rows.
 */
function buildDedupeRawKey(date, account, amount, where) {
  const normDate = normalizeDateString(date);
  const normAccount = String(account || DEFAULT_ACCOUNT).toLowerCase().trim();
  const roundedAmount = Number(amount || 0).toFixed(2);
  const compWhere = compactWhere(where);
  return `${normDate}|${normAccount}|${roundedAmount}|${compWhere}`;
}

/**
 * Generates a deterministic deduplication key for a transaction.
 * Specification (§6.7): hash(date, account, round(amount,2), normalise(where))
 * 
 * @param {string|Date} date - Date string or Date object.
 * @param {string} account - Account name (e.g., 'DBS CC SGD').
 * @param {number} amount - Transaction amount.
 * @param {string} where - Merchant / location description.
 * @return {string} SHA-256 hex string deduplication key.
 */
function generateDedupeKey(date, account, amount, where) {
  const rawKey = buildDedupeRawKey(date, account, amount, where);

  // In Google Apps Script, Utilities.computeDigest generates SHA-256 byte array
  const rawHash = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    rawKey,
    Utilities.Charset.UTF_8
  );

  return rawHash
    .map(byte => (byte < 0 ? byte + 256 : byte).toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Generates candidate keys for fuzzy duplicate detection across accounts & settlement dates.
 * 
 * @param {string|Date} date - Date string or Date object.
 * @param {string} account - Account name.
 * @param {number} amount - Transaction amount.
 * @param {string} where - Merchant / location description.
 * @return {Array<string>} Array of candidate match signatures.
 */
function generateFuzzyDedupeKeys(date, account, amount, where) {
  const normDate = normalizeDateString(date);
  const roundedAmount = Number(amount || 0).toFixed(2);
  const compWhere = compactWhere(where);

  if (!normDate || !compWhere || Number(roundedAmount) === 0) return [];

  const keys = [
    `${normDate}|any_acc|${roundedAmount}|${compWhere}`
  ];

  return keys;
}

/**
 * Parses a transaction date into UTC midnight milliseconds for calendar-day deltas.
 * Rejects malformed or rollover calendar dates (e.g. 31.02.2026).
 *
 * @param {string|Date} dateVal - Date string or Date object.
 * @return {number|null} UTC midnight epoch ms, or null if invalid.
 */
function parseNormalizedDateUtcMs(dateVal) {
  const norm = normalizeDateString(dateVal);
  const match = norm && norm.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!match) return null;
  const day = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const year = parseInt(match[3], 10);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  return ms;
}

/**
 * Returns true when a transaction type represents an inflow/credit rather than spend.
 *
 * @param {string} typeStr - Transaction type string.
 * @return {boolean}
 */
function isInflowTransactionType(typeStr) {
  const trimmed = String(typeStr || '').trim();
  return trimmed === TRANSACTION_TYPES.INCOME ||
    trimmed === TRANSACTION_TYPES.INCOME_BONUS ||
    trimmed === TRANSACTION_TYPES.INCOME_EASY ||
    trimmed === TRANSACTION_TYPES.RECEIVED;
}

/**
 * Resolves a transaction's positive SGD comparison amount.
 * Non-SGD rows without a computed SGD amount return 0 so raw foreign values are never compared to SGD.
 *
 * @param {Object} txn - Transaction record.
 * @return {number} Positive SGD amount, or 0 if unavailable.
 */
function resolveSgdComparisonAmount(txn) {
  if (!txn || typeof txn !== 'object') return 0;
  const currency = String(txn.currency || 'SGD').trim().toUpperCase();
  let raw;
  if (currency && currency !== 'SGD') {
    raw = txn.amount_sgd;
  } else {
    raw = (txn.amount_sgd !== undefined && txn.amount_sgd !== null && txn.amount_sgd !== '')
      ? txn.amount_sgd
      : txn.amount;
  }
  const num = Math.abs(Number(raw));
  return Number.isFinite(num) && num > 0 ? num : 0;
}

/**
 * Detects likely duplicate overseas-SGD card charges where the pre-fee authorization/invoice
 * and the settled bank posting differ by DBS's ~1% cross-border SGD processing fee
 * (e.g. OpenAI S$30.00 vs S$30.30, Apple.com S$1.48 vs S$1.49, Spotify S$11.98 vs S$12.10)
 * on the same account and merchant within ±1 calendar day.
 *
 * Exact same-amount charges are intentionally excluded here so legitimate consecutive-day
 * repeat purchases (daily coffee, transit) are not falsely flagged.
 *
 * @param {Object} candidate - Incoming transaction object.
 * @param {Object} existing - Existing sheet or earlier intra-batch transaction record.
 * @return {boolean} True if the pair matches the ±1 day, ~1% cross-border fee duplicate rule.
 */
function isCrossBorderFeeDuplicateMatch(candidate, existing) {
  if (!candidate || !existing) return false;

  const candWhere = compactWhere(candidate.where);
  const existWhere = compactWhere(existing.where);
  if (!candWhere || candWhere !== existWhere) return false;

  const candAccount = String(candidate.account || DEFAULT_ACCOUNT).toLowerCase().trim();
  const existAccount = String(existing.account || DEFAULT_ACCOUNT).toLowerCase().trim();
  if (!candAccount || candAccount !== existAccount) return false;

  if (candidate.type && existing.type &&
      isInflowTransactionType(candidate.type) !== isInflowTransactionType(existing.type)) {
    return false;
  }

  const candDateMs = parseNormalizedDateUtcMs(candidate.date);
  const existDateMs = parseNormalizedDateUtcMs(existing.date);
  if (candDateMs === null || existDateMs === null) return false;
  if (Math.abs(candDateMs - existDateMs) > 86400000) return false;

  const a = resolveSgdComparisonAmount(candidate);
  const b = resolveSgdComparisonAmount(existing);
  if (a <= 0 || b <= 0) return false;
  if (Math.abs(a - b) < 0.005) return false;

  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const expectedWithFee = lo * 1.01;
  const delta = Math.abs(hi - expectedWithFee);

  // Any cent-rounded 1% fee (floor/round/ceil) is strictly within < $0.01 of lo * 1.01;
  // for larger charges allow a ±0.25% band around 1% (0.75%–1.25% total difference).
  return delta < 0.01 - 1e-9 || delta <= lo * 0.0025 + 1e-9;
}

/**
 * Finds the most recent matching cross-border ~1% fee duplicate from a candidate bucket.
 *
 * @param {Object} candidate - Incoming transaction object.
 * @param {Array<Object>} existingRows - Existing or earlier batch records for the same merchant.
 * @return {Object|null} Matching record, or null if none match.
 */
function findCrossBorderFeeDuplicate(candidate, existingRows) {
  if (!candidate || !Array.isArray(existingRows) || existingRows.length === 0) return null;
  for (let i = existingRows.length - 1; i >= 0; i--) {
    if (isCrossBorderFeeDuplicateMatch(candidate, existingRows[i])) {
      return existingRows[i];
    }
  }
  return null;
}

/** User-confirmed DBS SGD identities (feedback dated 3 October 2026).
 * Opaque gateway/credit references are transaction-specific, never global aliases.
 * Match only this row's descriptors; the account header is not a counterparty.
 */
function getDbsSgdCorrection(row) {
  if (!row || row.manual_merchant_category || row.account !== 'DBS SGD' ||
      String(row.currency || 'SGD').toUpperCase() !== 'SGD') return null;
  const descriptors = [row.raw_snippet, row.raw_merchant, row.description, row.raw_where, row.where, row.merchant]
    .filter(Boolean).map(value => String(value).replace(/\s+/g, ' ').trim());
  const has = pattern => descriptors.some(value => pattern.test(value));
  const received = row.type === TRANSACTION_TYPES.RECEIVED || Number(row.amount) < 0;
  const result = (where, category, type, notes) => ({ where, category, type, notes });
  if (received) {
    if (has(/\bQAA1C320602F03DG\b/i) && has(/\b0016IT4980042\b/i) &&
        normalizeDateString(row.date) === '02.10.2026' && Math.abs(Number(row.amount)) === 465.98) {
      return result('Allianz', 'Медицина', TRANSACTION_TYPES.RECEIVED, 'Medical insurance reimbursement');
    }
    return null;
  }
  if (has(/\bSTRIPE PAYMENTS SINGAPORE\b/i) && has(/\b5676456\b/) &&
      normalizeDateString(row.date) === '02.10.2026' && Number(row.amount) === 20) {
    return result('GOE.sg', 'Школа & Детский сад', TRANSACTION_TYPES.EXPENSE, "Glasha's school meals");
  }
  if (has(/^(?:GOE\.sg)$/i)) return result('GOE.sg', 'Школа & Детский сад', TRANSACTION_TYPES.EXPENSE, "Glasha's school meals");
  if (has(/\bGROUND UP CLIMBING\b/i)) return result('Ground Up Climbing', 'Школа & Детский сад', TRANSACTION_TYPES.FIXED_EXPENSE);
  if (has(/^Maple\s*bear$/i) || has(/\bUOB\s*:\s*1203122050\s*:\s*I-BANK\b/i)) {
    return result('Maplebear', 'Школа & Детский сад', TRANSACTION_TYPES.FIXED_EXPENSE);
  }
  if (has(/\bIDT\s+REVDDT\d+\b/i) || has(/^Revolut$/i)) return result('Extra Fund', 'Extra fund', TRANSACTION_TYPES.FIXED_EXPENSE);
  if (has(/\bONX\s+FUXX\s+LOONGX+\s+FANGLX+\b/i)) {
    return result('Ivan Ong', 'Рестораны', TRANSACTION_TYPES.EXPENSE, "Rita's Kaspersky coworker; reimbursement for shared meals");
  }
  if (has(/^Wang Hwt3lar$/i) || has(/^Heavenly Wang$/i) ||
      has(/\bPOS NETS QR PAYMENT\s+627407494336497\s+TO:\s*WANG\b/i)) {
    return result('Heavenly Wang', 'Рестораны', TRANSACTION_TYPES.EXPENSE);
  }
  if (has(/\bSCL\s*:\s*0118025813\s*:\s*I-BANK\b/i) && has(/\bmortgage\b/i)) {
    return result('Standard Chartered Mortgage', 'Квартира', TRANSACTION_TYPES.FIXED_EXPENSE);
  }
  return null;
}

function applyDbsSgdCorrection(row) {
  const correction = getDbsSgdCorrection(row);
  if (!correction) return row;
  // Preserve evidence and any unrelated review reasons. Category confidence alone
  // is corrected; amount/date confidence and flags must not be upgraded here.
  return {
    ...row,
    raw_where: row.raw_where || row.where || row.merchant || '',
    where: correction.where,
    merchant: correction.where,
    category: correction.category,
    type: correction.type,
    confidence: { ...(row.confidence || {}), category: 1 },
    notes: correction.notes && !String(row.notes || '').includes(correction.notes)
      ? [row.notes, correction.notes].filter(Boolean).join('; ') : (row.notes || ''),
    dbs_correction: true
  };
}

/** A DBS card bill settlement, never an ordinary purchase paid by card. */
function isDbsCreditCardPayment(row) {
  if (!row || !['DBS SGD', 'DBS CC SGD'].includes(row.account) ||
      String(row.currency || 'SGD').toUpperCase() !== 'SGD') return false;
  // The cash account can also fund Citi bills; those do not credit the DBS card.
  if (/\bciti(?:bank)?\b/i.test(
    [row.where, row.raw_snippet, row.notes].filter(Boolean).join(' '))) return false;
  return row.category === 'Кредитка' || (!row.manual_merchant_category &&
    Array.isArray(row.flags) && row.flags.includes('cc_payoff'));
}

/** Payment identity ignores the bank's differing descriptions of the two legs. */
function dbsCreditCardPaymentKey(row) {
  if (!isDbsCreditCardPayment(row) || !row.date || !Number.isFinite(Number(row.amount)) ||
      !Number(row.amount)) return null;
  return JSON.stringify(['dbs_cc_payoff', normalizeDateString(row.date), row.account,
    Math.abs(Number(row.amount)).toFixed(2)]);
}

/**
 * Complete approved settlements at the writer boundary. Retain source indices for
 * staging statuses and receipt capture; two supplied legs are paired only once.
 */
function prepareDbsCreditCardPaymentEntries(transactions, categoryBucketMap) {
  const entries = transactions.map((transaction, inputIndex) => ({
    transaction: isDbsCreditCardPayment(transaction)
      ? enrichTransaction(transaction, categoryBucketMap) : transaction,
    inputIndex: inputIndex
  }));
  entries.forEach(entry => {
    if (isDbsCreditCardPayment(entry.transaction) && !dbsCreditCardPaymentKey(entry.transaction)) {
      throw new Error('A DBS card payment needs a date and a nonzero SGD amount. No transactions were written.');
    }
  });
  const paired = new Set();
  for (let i = 0; i < transactions.length; i++) {
    const txn = entries[i].transaction;
    if (paired.has(i) || !dbsCreditCardPaymentKey(txn)) continue;
    const otherAccount = txn.account === 'DBS SGD' ? 'DBS CC SGD' : 'DBS SGD';
    const counterpartKey = dbsCreditCardPaymentKey({ ...txn, account: otherAccount });
    const partner = entries.findIndex((entry, index) => index !== i && !paired.has(index) &&
      dbsCreditCardPaymentKey(entry.transaction) === counterpartKey);
    paired.add(i);
    if (partner !== -1) { paired.add(partner); continue; }
    const counterpart = { ...txn, account: otherAccount, manual_merchant_category: true,
      flags: (txn.flags || []).filter(flag => !['possible_duplicate', 'skipped'].includes(flag)) };
    // A bank transfer has no second receipt or independently learned correction.
    delete counterpart.receipt_capture;
    delete counterpart.receipt_capture_warning;
    delete counterpart.telegram_rule_baseline;
    const index = entries.length;
    entries.push({ transaction: enrichTransaction(counterpart, categoryBucketMap), inputIndex: i });
    paired.add(index);
  }
  return entries;
}

/** Enrich a parsed transaction with merchant preferences, bucket, currency and dedupe key. */
function enrichTransaction(parsedRow, categoryBucketMap) {
  if (!parsedRow || typeof parsedRow !== 'object') {
    throw new Error('enrichTransaction requires a valid transaction object.');
  }

  parsedRow = applyDbsSgdCorrection(parsedRow);
  if (!isDbsCreditCardPayment(parsedRow)) parsedRow = applyTelegramCorrectionRule(parsedRow);
  const isCardPayment = isDbsCreditCardPayment(parsedRow);
  if (isCardPayment) {
    parsedRow = { ...parsedRow, category: 'Кредитка', currency: 'SGD',
      amount: Math.abs(Number(parsedRow.amount)),
      type: parsedRow.account === 'DBS SGD' ? TRANSACTION_TYPES.WITHDRAWAL : TRANSACTION_TYPES.RECEIVED,
      flags: Array.from(new Set([...(parsedRow.flags || []), 'cc_payoff'])) };
  }

  // 1. Merchant Aliases & Learned Naming / Category Recovery
  let where = parsedRow.where || '';
  parsedRow.raw_where = parsedRow.raw_where || where;

  const aliases = getMerchantAliases();
  const rawNorm = normaliseWhere(where);
  const rawSnippetNorm = normaliseWhere(parsedRow.raw_snippet || '');
  // Explicit transaction edits take precedence over learned merchant defaults.
  const aliasMatch = (isCardPayment || parsedRow.manual_merchant_category || parsedRow.dbs_correction) ? null :
    (aliases[rawNorm] || (rawSnippetNorm ? aliases[rawSnippetNorm] : null));

  if (aliasMatch) {
    const canonicalName = typeof aliasMatch === 'string' ? aliasMatch : (aliasMatch.canonical || aliasMatch.name);
    if (canonicalName) {
      where = canonicalName;
      parsedRow.where = where;
    }
    if (typeof aliasMatch === 'object' && aliasMatch.category && (!parsedRow.category || parsedRow.category === 'Другое')) {
      parsedRow.category = aliasMatch.category;
    }
  }

  // 2. Deterministic 50/30/20 Bucket Assignment (§4.6, §6.3)
  const catMap = categoryBucketMap || (typeof getCategoryBucketMap === 'function' ? getCategoryBucketMap() : {});
  const category = parsedRow.category || (aliasMatch && typeof aliasMatch === 'object' && aliasMatch.category) || 'Другое';
  let bucket = catMap ? catMap[category] : undefined;

  let needsReview = Boolean(parsedRow.needs_review);
  let flags = Array.isArray(parsedRow.flags) ? [...parsedRow.flags] : [];

  if (!bucket || bucket === 'UNKNOWN' || !(category in catMap)) {
    Logger.log(`⚠️ [LOUD WARNING] Unrecognized, absent, or UNKNOWN bucket for category "${category}". Flagging transaction for review.`);
    bucket = 'UNKNOWN';
    needsReview = true;
    if (!flags.includes('unknown_category')) {
      flags.push('unknown_category');
    }
  }

  // 3. Currency & SGD Amount Calculation (§4.5, §6.2)
  const currency = (parsedRow.currency || 'SGD').toUpperCase();
  const amount = Number(parsedRow.amount) || 0;
  let amountSgd = parsedRow.amount_sgd;

  if (currency === 'SGD') {
    amountSgd = amount;
  } else {
    needsReview = true;
    if (!flags.includes('foreign_currency')) {
      flags.push('foreign_currency');
    }
  }

  // 4. Defaults & Inferences
  const date = parsedRow.date || '';
  const account = parsedRow.account || DEFAULT_ACCOUNT;
  let type = parsedRow.type || TRANSACTION_TYPES.EXPENSE;

  // GUARDRAIL: Enforce Fixed Expense rule strictly by category
  const isFixedType = (type === TRANSACTION_TYPES.FIXED_EXPENSE || type === 'Обязательные расходы\t');
  if (isFixedType && !FIXED_EXPENSE_CATEGORIES.includes(category)) {
    type = TRANSACTION_TYPES.EXPENSE;
  }

  // Protect dad inflows ("Получение денег" from dad): never force expense/reimbursable flags onto inflows.
  if (type === TRANSACTION_TYPES.RECEIVED) {
    flags = flags.filter(flag => flag !== 'papa_charge' && flag !== 'reimbursable');
  } else if (!isCardPayment && flags.indexOf('papa_charge') !== -1) {
    // Reimbursable dad charges stay under Расходы or Обязательные расходы so the Папа tab deducts them automatically.
    if (flags.indexOf('reimbursable') === -1) {
      flags.push('reimbursable');
    }
    if (type !== TRANSACTION_TYPES.EXPENSE && type !== TRANSACTION_TYPES.FIXED_EXPENSE) {
      type = TRANSACTION_TYPES.EXPENSE;
    }
  }

  // 4. Normalize optional [Trip: <Name>] tag in notes (keeps clean merchant in where)
  if (typeof normalizeTransactionTripTag === 'function') {
    const tripNormalized = normalizeTransactionTripTag({
      ...parsedRow,
      where: where,
      category: category
    });
    where = tripNormalized.where || where;
    parsedRow = { ...parsedRow, notes: tripNormalized.notes, trip_name: tripNormalized.trip_name };
  }

  // 5. Deduplication Key Generation (§6.7)
  const dedupeKey = generateDedupeKey(date, account, amount, where);

  return {
    ...parsedRow,
    date: date,
    account: account,
    type: type,
    amount: amount,
    currency: currency,
    amount_sgd: amountSgd,
    where: where,
    category: category,
    bucket: bucket,
    confidence: parsedRow.confidence || { amount: 1.0, date: 1.0, category: 1.0 },
    needs_review: needsReview,
    flags: flags,
    source: parsedRow.source || 'unknown',
    raw_snippet: parsedRow.raw_snippet || '',
    dedupe_key: dedupeKey
  };
}

/**
 * Helper to fetch existing deduplication keys from the "Transactions" tab.
 * 
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [ss] - Optional Spreadsheet instance.
 * @return {Set<string>} Set of existing deduplication keys.
 */
function getExistingDedupeKeysFromSheet(ss) {
  const existingSet = new Set();
  try {
    const spreadsheet = getActiveBudgetSpreadsheet(ss);
    if (!spreadsheet) return existingSet;

    const sheet = spreadsheet.getSheetByName('Transactions');
    if (!sheet) return existingSet;

    const lastRow = sheet.getLastRow();
    if (lastRow <= 1) return existingSet;

    // Read range A2:I (Col A: Date, Col B: Account, Col D: Amount, Col E: Amount SGD, Col I: Where)
    const rawValues = sheet.getRange(2, 1, lastRow - 1, 9).getValues();

    for (let r = 0; r < rawValues.length; r++) {
      const dateStr = normalizeDateString(rawValues[r][0]);
      const accountStr = String(rawValues[r][1] || DEFAULT_ACCOUNT).trim();
      const amountVal = parseFloat(rawValues[r][4]) || parseFloat(rawValues[r][3]) || 0;
      const whereStr = String(rawValues[r][8] || '').trim();

      if (dateStr && (amountVal > 0 || whereStr)) {
        const key = generateDedupeKey(dateStr, accountStr, amountVal, whereStr);
        existingSet.add(key);
        const fuzzyKeys = generateFuzzyDedupeKeys(dateStr, accountStr, amountVal, whereStr);
        fuzzyKeys.forEach(k => existingSet.add(k));
      }
    }
  } catch (e) {
    Logger.log(`Error in getExistingDedupeKeysFromSheet: ${e.message}`);
  }
  return existingSet;
}

/**
 * Reconciles extracted transactions against existing sheet data (UC-5).
 * Generates Phase 1 dedupe keys for extracted transactions and compares them
 * against a Set of existing dedupe keys from the sheet.
 * 
 * @param {Array<Object>} extractedTransactions - Array of extracted transaction objects.
 * @param {Array<Object>|Array<string>|Set<string>} [existingSheetData] - Optional existing sheet data or dedupe key set.
 * @return {Array<Object>} Array containing ONLY the missing transactions not yet in the sheet.
 */
function getMissingTransactions(extractedTransactions, existingSheetData) {
  if (!Array.isArray(extractedTransactions)) {
    return [];
  }

  let existingKeysSet = new Set();

  if (existingSheetData instanceof Set) {
    existingKeysSet = existingSheetData;
  } else if (Array.isArray(existingSheetData)) {
    existingSheetData.forEach(item => {
      if (typeof item === 'string') {
        existingKeysSet.add(item);
      } else if (item && typeof item === 'object') {
        if (item.dedupe_key) {
          existingKeysSet.add(item.dedupe_key);
        } else {
          const date = item.date || '';
          const account = item.account || DEFAULT_ACCOUNT;
          const amount = item.amount || 0;
          const where = item.where || item.description || '';
          const key = generateDedupeKey(date, account, amount, where);
          existingKeysSet.add(key);
        }
      }
    });
  } else {
    // Fetch directly from sheet if not explicitly provided
    existingKeysSet = getExistingDedupeKeysFromSheet();
  }

  const missing = [];

  for (let i = 0; i < extractedTransactions.length; i++) {
    const txn = extractedTransactions[i];
    const date = txn.date || '';
    const account = txn.account || DEFAULT_ACCOUNT;
    const amount = txn.amount || 0;
    const where = txn.where || txn.description || '';

    const key = txn.dedupe_key || generateDedupeKey(date, account, amount, where);

    if (!existingKeysSet.has(key)) {
      txn.dedupe_key = key;
      missing.push(txn);
    }
  }

  return missing;
}

/**
 * Batch-enriches an array of parsed transactions, loading getCategoryBucketMap() once.
 * 
 * @param {Array<Object>} transactions - Array of raw/parsed transaction objects.
 * @param {Object<string, string>} [categoryBucketMap] - Optional pre-loaded category-to-bucket map.
 * @return {Array<Object>} Array of enriched transaction objects.
 */
function enrichTransactions(transactions, categoryBucketMap) {
  if (!Array.isArray(transactions)) return [];
  const map = categoryBucketMap || (typeof getCategoryBucketMap === 'function' ? getCategoryBucketMap() : null);
  return transactions.map(txn => enrichTransaction(txn, map));
}

/**
 * Test function for enrichTransaction using runtime category map:
 * Enriches three fake transactions:
 * 1. "Рестораны" (expected: Wants, needs_review: false)
 * 2. "Квартира" (expected: Needs, needs_review: false)
 * 3. "НесуществующаяКатегория" (expected: UNKNOWN, needs_review: true, flagged for review)
 */
function test_enrichBucketFromSheet() {
  Logger.log('====================================================');
  Logger.log('      TEST: test_enrichBucketFromSheet() EXECUTION');
  Logger.log('====================================================\n');

  // Load category map once per batch
  const categoryBucketMap = typeof getCategoryBucketMap === 'function' ? getCategoryBucketMap() : null;
  Logger.log(`Category map loaded with ${categoryBucketMap ? Object.keys(categoryBucketMap).length : 0} categories.\n`);

  const fakeTxns = [
    {
      date: '30.08.2026',
      account: 'DBS CC SGD',
      amount: 45.50,
      currency: 'SGD',
      where: 'Test Restaurant',
      category: 'Рестораны',
      source: 'test'
    },
    {
      date: '30.08.2026',
      account: 'DBS SGD',
      amount: 1500.00,
      currency: 'SGD',
      where: 'Rental Payment',
      category: 'Квартира',
      source: 'test'
    },
    {
      date: '30.08.2026',
      account: 'Citibank CC',
      amount: 99.99,
      currency: 'SGD',
      where: 'Mystery Shop',
      category: 'НесуществующаяКатегория',
      source: 'test'
    }
  ];

  const enriched = fakeTxns.map((txn, index) => {
    Logger.log(`--- Enriching Txn ${index + 1}: Category "${txn.category}" ---`);
    return enrichTransaction(txn, categoryBucketMap);
  });

  Logger.log('\n--- Assertion Results ---');

  let allPassed = true;

  // 1. Assert Рестораны -> Wants
  const txn1 = enriched[0];
  const pass1 = txn1.bucket === 'Wants' && txn1.needs_review === false;
  Logger.log(`1. Рестораны: Bucket="${txn1.bucket}" (Expected: Wants), needs_review=${txn1.needs_review} (Expected: false) -> ${pass1 ? '✅ PASS' : '❌ FAIL'}`);
  if (!pass1) allPassed = false;

  // 2. Assert Квартира -> Needs
  const txn2 = enriched[1];
  const pass2 = txn2.bucket === 'Needs' && txn2.needs_review === false;
  Logger.log(`2. Квартира: Bucket="${txn2.bucket}" (Expected: Needs), needs_review=${txn2.needs_review} (Expected: false) -> ${pass2 ? '✅ PASS' : '❌ FAIL'}`);
  if (!pass2) allPassed = false;

  // 3. Assert НесуществующаяКатегория -> UNKNOWN, needs_review: true (flagged for review, not defaulted to Wants)
  const txn3 = enriched[2];
  const pass3 = txn3.bucket === 'UNKNOWN' && txn3.needs_review === true;
  Logger.log(`3. НесуществующаяКатегория: Bucket="${txn3.bucket}" (Expected: UNKNOWN), needs_review=${txn3.needs_review} (Expected: true) -> ${pass3 ? '✅ PASS' : '❌ FAIL'}`);
  if (!pass3) allPassed = false;

  Logger.log('\n====================================================');
  Logger.log(allPassed ? '🎉 ALL ASSERTIONS PASSED' : '❌ SOME ASSERTIONS FAILED');
  Logger.log('====================================================');

  return enriched;
}

/** Exact source matching deliberately preserves receipt suffixes and reference numbers. */
function telegramCorrectionRuleKey(source, account, currency) {
  const scope = JSON.stringify([String(source).trim().toLowerCase(), account || DEFAULT_ACCOUNT, currency || 'SGD']);
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, scope, Utilities.Charset.UTF_8);
  return 'TELEGRAM_RULE_' + digest.map(b => ('0' + ((b + 256) % 256).toString(16)).slice(-2)).join('');
}

function applyTelegramCorrectionRule(row) {
  if (row.telegram_rule_baseline || row.manual_merchant_category) return row;
  const source = row.raw_where || row.where || '';
  if (!source) return row;
  const stored = _enricherReadScriptProp(
    telegramCorrectionRuleKey(source, row.account, row.currency));
  if (!stored) return row;
  const rule = JSON.parse(stored);
  return Object.assign({}, row, rule.changes, { raw_where: source, manual_merchant_category: true });
}
