/**
 * Budget 2026 Automation v1 - Telegram Callback Handlers & Interactive Editor Router
 * File: callbacks.gs
 * 
 * Handles inline keyboard button taps (Approve All, Edit Menu, Pick Category, Pick Account, Remove Item, Discard)
 * and updates Merchant Memory (§5.1, §5.2, §6.4).
 */

function _cbRecomputeNeedsReview(item) {
  if (!item) return;
  const flags = Array.isArray(item.flags) ? item.flags : [];
  const hasOtherFlags = flags.some(f => f !== 'force_add');
  const hasLowConf = Boolean(item.confidence && (item.confidence.category < 0.8 || item.confidence.amount < 0.9));
  const isForeign = Boolean(item.currency && item.currency !== 'SGD');
  if (!hasOtherFlags && !hasLowConf && !isForeign) {
    item.needs_review = false;
  }
}

function _cbEditAndAck(chatId, messageId, text, replyMarkup, queryId, ackText, showAlert, optIsDiscard) {
  if (typeof dispatchTelegramEditAndAck === 'function') {
    return dispatchTelegramEditAndAck(chatId, messageId, text, replyMarkup, queryId, ackText, showAlert, optIsDiscard);
  }
  const res = optIsDiscard
    ? sendDiscardedMessage(chatId, messageId, text)
    : editTelegramMessage(chatId, messageId, text, replyMarkup);
  if (queryId) answerCallbackQuery(queryId, ackText, showAlert);
  return res;
}

function _cbRefreshAndAck(chatId, messageId, token, transactions, queryId, ackText, showAlert, optOptions) {
  if (typeof dispatchTelegramRefreshAndAck === 'function') {
    return dispatchTelegramRefreshAndAck(chatId, messageId, token, transactions, queryId, ackText, showAlert, optOptions);
  }
  if (queryId) answerCallbackQuery(queryId, ackText, showAlert);
  return refreshProposalCard(chatId, messageId, token, transactions, optOptions);
}

/**
 * Handles incoming Telegram Callback Queries from inline keyboard buttons.
 * 
 * @param {Object} callbackQuery - Telegram callback_query object from update.
 */
function handleCallbackQuery(callbackQuery) {
  if (!callbackQuery || !callbackQuery.data) return;

  const cbStarted = Date.now();
  const queryId = callbackQuery.id;
  const dataParts = callbackQuery.data.split(':');
  const action = dataParts[0];
  const token = dataParts[1];

  const message = callbackQuery.message;
  if (!message || !message.chat) return;

  const chatId = message.chat.id;
  const messageId = message.message_id;

  Logger.log(`Handling Callback Query - Action: "${action}", Token: "${token}", Chat: ${chatId}`);

  // 1. ACTION: DISCARD
  if (action === 'discard') {
    clearPendingTransactions(token);
    finishTelegramProposalComment(chatId, token);
    _cbEditAndAck(chatId, messageId, '🗑️ Discarded by user.', null, queryId, 'Discarded', false, true);
    return;
  }

  // 1b. ACTION: NOTHING TODAY (Zero-spend day nudge response §6.5)
  if (action === 'nothing_today') {
    answerCallbackQuery(queryId, 'Zero spend confirmed!');
    const recapHtml = typeof generateDailyTransactionsRecap === 'function'
      ? generateDailyTransactionsRecap()
      : '🌙 <b>Daily Recap</b>\n\n😴 <b>Zero Spend Day!</b> No spend logged for today.';
    editTelegramMessage(chatId, messageId, recapHtml, null);
    return;
  }

  // 1c. ACTION: ASSET / LOAN CHECK-IN CONFIRM OR CANCEL (Step 3)
  if ((action === 'checkin_confirm' || action === 'checkin_cancel') &&
      typeof handleCheckinCallbackQuery === 'function') {
    handleCheckinCallbackQuery(action, token, queryId, chatId, messageId);
    return;
  }

  // 2. Retrieve pending transactions for all other actions
  let transactions = getPendingTransactions(token);
  
  // Handle double-taps or webhook retries gracefully
  if (transactions === "PROCESSED") {
    answerCallbackQuery(queryId, 'Already processed!', false);
    return;
  }

  if (!transactions || transactions.length === 0) {
    answerCallbackQuery(queryId, 'Session expired. Please resend.', true);
    sendDiscardedMessage(
      chatId,
      messageId,
      '⚠️ <i>Session expired or already processed. Please resend your transaction.</i>'
    );
    return;
  }

  if (action === 'comment') {
    startTelegramProposalComment(chatId, messageId, token, transactions);
    answerCallbackQuery(queryId, 'Type your changes');
    return;
  }

  if (action === 'receipt_menu' || action === 'receipt_save' || action === 'receipt_new') {
    const index = Number(dataParts[2]), txn = transactions[index];
    if (!Number.isInteger(index) || index < 0 || !txn || !txn.receipt_capture) {
      answerCallbackQuery(queryId, 'No receipt items available. Upload the detailed receipt again.', true);
      return;
    }
    if (action === 'receipt_new') {
      transactions = flagExistingDuplicates(transactions);
      savePendingTransactions(transactions, token);
      if (findNextUnresolvedDuplicate([transactions[index]]) === 0) {
        sendDuplicateWizardMessage(chatId, messageId, token, transactions, index);
        answerCallbackQuery(queryId, 'Review before recording a separate purchase');
      } else {
        _cbRefreshAndAck(chatId, messageId, token, transactions, queryId,
          'Review and approve as a new purchase', false, { skipDedupeCheck: true, skipSave: true });
      }
      return;
    }
    if (action === 'receipt_menu') {
      showReceiptAttachmentOptions(chatId, messageId, token, transactions, index);
      answerCallbackQuery(queryId, 'Review the recorded purchase');
      return;
    }
    const candidateIndex = Number(dataParts[3]);
    const candidate = Number.isInteger(candidateIndex) && candidateIndex >= 0 &&
      (txn.receipt_attachment_candidates || [])[candidateIndex];
    if (!candidate || !dataParts[4] || dataParts[4] !== txn.receipt_attachment_selection) {
      answerCallbackQuery(queryId, 'This receipt choice changed. Open Add line items again.', true);
      return;
    }
    let result;
    try {
      result = saveReceiptItemsToExisting(txn, candidate);
    } catch (error) {
      Logger.log('[Receipt capture] Attachment failed: ' + error.message);
      const reason = /^(The proposal changed|The recorded transaction changed)/.test(error.message)
        ? error.message : 'Receipt-item storage needs a retry. The recorded transaction was preserved.';
      result = { receiptCapture: { items: 0, warnings: [reason] } };
    }
    rememberReceiptCaptureEvent(chatId, 'attach to existing', [txn], result);
    const summary = receiptCaptureSummary(result);
    if (!result.receiptCapture.items && !result.receiptCapture.already_saved) {
      showReceiptAttachmentOptions(chatId, messageId, token, transactions, index,
        '<b>Receipt items were not saved.</b>' + summary);
      answerCallbackQuery(queryId, 'Receipt not saved. Review the message before retrying.', true);
      return;
    }
    transactions.splice(index, 1);
    finishTelegramProposalComment(chatId, token);
    const details = formatReceiptItemDetailsHtml(txn, 3, transactions.length ? 800 : 1900);
    const notice = '✅ <b>Receipt attached to the existing transaction.</b> No new payment recorded.' + summary +
      (details ? '\n\n' + details : '');
    if (transactions.length) {
      savePendingTransactions(transactions, token);
      _cbEditAndAck(chatId, messageId, notice + '\n\n' + formatTransactionConfirmationHtml(transactions),
        getMainProposalKeyboard(token, transactions), queryId, 'Receipt items saved; payment unchanged', false, false);
    } else {
      _cbEditAndAck(chatId, messageId, notice, null, queryId, 'Receipt items saved; payment unchanged', false, false);
      clearPendingTransactions(token);
    }
    return;
  }

  // 3. ACTION: APPROVE ALL
  if (action === 'approve') {
    // Re-evaluate duplicates against live sheet state on Approve so fuzzy / ~1% cross-border
    // duplicates added manually in Sheets are never missed by the Duplicate Intercept Wizard.
    if (typeof flagExistingDuplicates === 'function') {
      transactions = flagExistingDuplicates(transactions, undefined, { bypassCache: true });
      savePendingTransactions(transactions, token);
    }

    // THE INTERCEPT: Check if any item is an unresolved duplicate
    const nextIndex = findNextUnresolvedDuplicate(transactions);

    // If an unresolved duplicate is found, launch the sequential wizard for that item!
    if (nextIndex !== -1) {
      sendDuplicateWizardMessage(chatId, messageId, token, transactions, nextIndex);
      answerCallbackQuery(queryId, 'Duplicate detected');
      return;
    }

    // Otherwise, proceed with normal clean write (write BEFORE acknowledging)
    const result = appendTransactions(transactions, undefined, false);
    rememberReceiptCaptureEvent(chatId, 'approve', transactions, result);

    try {
      updateMerchantLearningStore(transactions, chatId, result);
    } catch (e) {
      Logger.log(`Warning: Failed to update merchant learning store: ${e.message}`);
      sendTelegramMessage("⚠️ Transactions saved, but rule recording or recap failed. Please review before relying on the new rules.", chatId);
    }

    const summaryHeader = `<b>✅ Logged to Sheet!</b> (${result.writtenCount} added${result.skippedCount > 0 ? `, ${result.skippedCount} duplicate skipped` : ''})\n\n`;
    const updatedBody = formatTransactionConfirmationHtml(transactions, false);
    const finalMessage = summaryHeader + updatedBody +
      (typeof receiptCaptureSummary === 'function' ? receiptCaptureSummary(result) : '');

    _cbEditAndAck(chatId, messageId, finalMessage, null, queryId, `Saved ${result.writtenCount} row(s) to Sheet! ✅`, false, false);
    clearPendingTransactions(token);
    finishTelegramProposalComment(chatId, token);
    Logger.log(`[Callback timing] approve_total: ${Date.now() - cbStarted}ms`);
    return;
  }

  // 4. ACTION: EDIT MENU (Lists items to pick for editing)
  if (action === 'edit_menu') {
    answerCallbackQuery(queryId);
    if (transactions.length === 1) {
      // 1-item shortcut: Skip item list menu and go straight to item 0 actions
      sendItemActionKeyboard(chatId, messageId, token, 0, transactions[0], 1);
    } else {
      sendEditMenuKeyboard(chatId, messageId, token, transactions);
    }
    return;
  }

  // 5. ACTION: BACK TO MAIN PROPOSAL
  if (action === 'back_to_main') {
    _cbRefreshAndAck(chatId, messageId, token, transactions, queryId, '', false, { skipDedupeCheck: true, skipSave: true });
    return;
  }

  // Parse item index for item-level actions
  const itemIndex = parseInt(dataParts[2], 10);

  // 6. ACTION: EDIT ITEM ACTIONS (Category, Account, Type, Remove, Back)
  if (action === 'edit_item') {
    answerCallbackQuery(queryId);
    if (!isNaN(itemIndex) && transactions[itemIndex]) {
      sendItemActionKeyboard(chatId, messageId, token, itemIndex, transactions[itemIndex], transactions.length);
    }
    return;
  }

  // 7. ACTION: DROP ITEM (Remove single item from proposal)
  if (action === 'drop_item') {
    if (!isNaN(itemIndex) && itemIndex >= 0 && itemIndex < transactions.length) {
      transactions.splice(itemIndex, 1);
      
      // If that was the last item, treat it as a full discard
      if (transactions.length === 0) {
        clearPendingTransactions(token);
        finishTelegramProposalComment(chatId, token);
        _cbEditAndAck(chatId, messageId, '🗑️ All items removed. Discarded.', null, queryId, 'All items removed', false, true);
        return;
      }
      
      // Re-evaluate intra-batch duplicates once, save once, and refresh without a second scan
      if (typeof flagExistingDuplicates === 'function') {
        transactions = flagExistingDuplicates(transactions);
      }
      savePendingTransactions(transactions, token);
      _cbRefreshAndAck(chatId, messageId, token, transactions, queryId, 'Item removed', false, { skipDedupeCheck: true, skipSave: true });
    }
    return;
  }

  // 7.1. ACTION: PICK MERCHANT (Rename Merchant)
  if (action === 'pick_merch') {
    answerCallbackQuery(queryId);
    if (!isNaN(itemIndex) && transactions[itemIndex]) {
      const cache = CacheService.getScriptCache();
      cache.remove('awaiting_proposal_comment:' + chatId);
      cache.put('awaiting_merchant:' + chatId, JSON.stringify({ token: token, index: itemIndex, messageId: messageId, transactionSnapshot: JSON.stringify(transactions[itemIndex]) }), 300); // 5 mins
      sendTelegramMessage(`Please type the new Merchant display name for item ${itemIndex + 1} (${transactions[itemIndex].currency || 'SGD'} ${Number(transactions[itemIndex].amount).toFixed(2)}). This will be remembered for matching transactions after approval:`, chatId);
    }
    return;
  }

  // 8. ACTION: PICK CATEGORY MENU
  if (action === 'pick_cat') {
    answerCallbackQuery(queryId);
    if (!isNaN(itemIndex)) {
      sendCategoryPickerKeyboard(chatId, messageId, token, itemIndex);
    }
    return;
  }

  // 9. ACTION: SET CATEGORY (Index-based lookup to fit Telegram 64-byte payload limit)
  if (action === 'set_cat') {
    const catIndex = parseInt(dataParts[3], 10);
    const categories = typeof CATEGORIES !== 'undefined' ? CATEGORIES : [];
    const selectedCategory = categories[catIndex];

    if (!isNaN(itemIndex) && transactions[itemIndex] && selectedCategory) {
      const prevCategory = transactions[itemIndex].category;
      captureTelegramRuleBaseline(transactions[itemIndex]);
      transactions[itemIndex].category = selectedCategory;
      
      // A one-off correction must not create a rule for every matching merchant.
      transactions[itemIndex].manual_merchant_category = true;
      // Clear stale unknown_category flag before re-enriching so needs_review resets cleanly.
      transactions[itemIndex].flags = (transactions[itemIndex].flags || []).filter(f => f !== 'unknown_category');

      // Re-enrich transaction to update 50/30/20 bucket and dedupe key
      transactions[itemIndex] = enrichTransaction(transactions[itemIndex]);
      
      const affectsCcPayoff = (prevCategory === 'Кредитка' || selectedCategory === 'Кредитка');
      if (affectsCcPayoff && typeof flagExistingDuplicates === 'function') {
        transactions = flagExistingDuplicates(transactions);
      } else {
        _cbRecomputeNeedsReview(transactions[itemIndex]);
      }
      
      savePendingTransactions(transactions, token);
      _cbRefreshAndAck(chatId, messageId, token, transactions, queryId, `Category -> ${selectedCategory}`, false, { skipDedupeCheck: true, skipSave: true });
      Logger.log(`[Callback timing] edit_total (${action}): ${Date.now() - cbStarted}ms`);
    }
    return;
  }

  // 10. ACTION: PICK ACCOUNT MENU
  if (action === 'pick_acc') {
    answerCallbackQuery(queryId);
    if (!isNaN(itemIndex)) {
      sendAccountPickerKeyboard(chatId, messageId, token, itemIndex);
    }
    return;
  }

  // 11. ACTION: SET ACCOUNT
  if (action === 'set_acc') {
    const rawEncodedAcc = dataParts[3];
    const newAccount = decodeURIComponent(rawEncodedAcc || '');

    if (!isNaN(itemIndex) && transactions[itemIndex] && newAccount) {
      captureTelegramRuleBaseline(transactions[itemIndex]);
      transactions[itemIndex].account = newAccount;
      // Re-enrich transaction to update dedupe key
      transactions[itemIndex] = enrichTransaction(transactions[itemIndex]);
      
      if (typeof flagExistingDuplicates === 'function') {
        transactions = flagExistingDuplicates(transactions);
      }
      
      savePendingTransactions(transactions, token);
      _cbRefreshAndAck(chatId, messageId, token, transactions, queryId, `Account -> ${newAccount}`, false, { skipDedupeCheck: true, skipSave: true });
      Logger.log(`[Callback timing] edit_total (${action}): ${Date.now() - cbStarted}ms`);
    }
    return;
  }

  // 12. ACTION: PICK TYPE MENU
  if (action === 'pick_type') {
    answerCallbackQuery(queryId);
    if (!isNaN(itemIndex)) {
      sendTypePickerKeyboard(chatId, messageId, token, itemIndex);
    }
    return;
  }

  // 13. ACTION: SET TYPE (Index-based lookup to fit Telegram 64-byte payload limit)
  if (action === 'set_type') {
    const typeIndex = parseInt(dataParts[3], 10);
    const types = typeof ALL_TYPES !== 'undefined' ? ALL_TYPES : Object.values(TRANSACTION_TYPES);
    const selectedType = types[typeIndex];

    if (!isNaN(itemIndex) && transactions[itemIndex] && selectedType) {
      captureTelegramRuleBaseline(transactions[itemIndex]);
      transactions[itemIndex].type = selectedType;
      // Re-enrich transaction to apply fixed expense guardrails and update dedupe key
      transactions[itemIndex] = enrichTransaction(transactions[itemIndex]);

      if (typeof flagExistingDuplicates === 'function') {
        transactions = flagExistingDuplicates(transactions);
      }

      savePendingTransactions(transactions, token);
      const rejectedMandatory = transactions[itemIndex].type !== selectedType;
      const ackMsg = rejectedMandatory
        ? '⚠️ Cannot set Mandatory Expense. Change the category to a fixed expense (e.g., Rent, Auto) first.'
        : 'Type updated';
      _cbRefreshAndAck(chatId, messageId, token, transactions, queryId, ackMsg, rejectedMandatory, { skipDedupeCheck: true, skipSave: true });
      Logger.log(`[Callback timing] edit_total (${action}): ${Date.now() - cbStarted}ms`);
    }
    return;
  }

  // 14. ACTION: FORCE ADD (Override duplicate detection §6.7)
  if (action === 'force_add') {
    if (!isNaN(itemIndex) && transactions[itemIndex]) {
      const item = transactions[itemIndex];
      item.flags = (item.flags || []).filter(f => f !== 'possible_duplicate');
      if (item.flags.indexOf('force_add') === -1) {
        item.flags.push('force_add');
      }

      // Re-evaluate needs_review: clear if no other flags or low confidence exist
      _cbRecomputeNeedsReview(item);

      savePendingTransactions(transactions, token);
      _cbRefreshAndAck(chatId, messageId, token, transactions, queryId, 'Force add enabled', false, { skipDedupeCheck: true, skipSave: true });
    }
    return;
  }

  // 15. ACTION: UNDO FORCE ADD (§6.7)
  if (action === 'undo_force') {
    if (!isNaN(itemIndex) && transactions[itemIndex]) {
      const item = transactions[itemIndex];
      item.flags = (item.flags || []).filter(f => f !== 'force_add');
      if (item.flags.indexOf('possible_duplicate') === -1) {
        item.flags.push('possible_duplicate');
      }
      item.needs_review = true;

      savePendingTransactions(transactions, token);
      _cbRefreshAndAck(chatId, messageId, token, transactions, queryId, 'Undo force add applied', false, { skipDedupeCheck: true, skipSave: true });
    }
    return;
  }

  // 16. ACTION: FORCE ALL (Intercept option: Force add all duplicates in batch)
  if (action === 'force_all') {
    if (transactions) {
      // Add 'force_add' flag to all items so writer.gs allows them through
      for (let j = 0; j < transactions.length; j++) {
        transactions[j].flags = transactions[j].flags || [];
        if (transactions[j].flags.indexOf('force_add') === -1) {
          transactions[j].flags.push('force_add');
        }
      }
      const writeResult = appendTransactions(transactions, undefined, false);
      rememberReceiptCaptureEvent(chatId, 'approve', transactions, writeResult);
      
      // Update learning store for all items
      try {
        updateMerchantLearningStore(transactions, chatId, writeResult);
      } catch (e) {
        Logger.log(`Warning: Failed to update merchant learning store: ${e.message}`);
        sendTelegramMessage("⚠️ Transactions saved, but rule recording or recap failed. Please review before relying on the new rules.", chatId);
      }
      
      _cbEditAndAck(chatId, messageId, '✅ <b>Logged to Sheet!</b> (Includes forced duplicates)' +
        (typeof receiptCaptureSummary === 'function' ? receiptCaptureSummary(writeResult) : ''),
        null, queryId, 'Forced all items', false, true);
      clearPendingTransactions(token);
      finishTelegramProposalComment(chatId, token);
      Logger.log(`[Callback timing] approve_total (force_all): ${Date.now() - cbStarted}ms`);
      return;
    }
    answerCallbackQuery(queryId, 'Forced all items');
    return;
  }

  // 17. ACTION: SKIP DUPS (Intercept option: Skip duplicates and write clean non-duplicates)
  if (action === 'skip_dups') {
    if (transactions) {
      // Filter ONLY clean items that are NOT duplicates (or were already forced)
      const cleanToLog = [];
      let skippedCount = 0;
      for (let k = 0; k < transactions.length; k++) {
        const f = transactions[k].flags || [];
        if (f.indexOf('possible_duplicate') !== -1 && f.indexOf('force_add') === -1) {
          skippedCount++;
        } else {
          cleanToLog.push(transactions[k]);
        }
      }
      
      let itemResult = { writtenCount: 0, skippedCount: skippedCount };
      if (cleanToLog.length > 0) {
        const writeResult = appendTransactions(cleanToLog, undefined, false);
        itemResult = writeResult;
        try {
          updateMerchantLearningStore(cleanToLog, chatId, writeResult);
        } catch (e) {
          Logger.log(`Warning: Failed to update merchant learning store: ${e.message}`);
          sendTelegramMessage("⚠️ Transactions saved, but rule recording or recap failed. Please review before relying on the new rules.", chatId);
        }
      }
      rememberReceiptCaptureEvent(chatId, 'skip duplicates', transactions, itemResult);
      _cbEditAndAck(chatId, messageId, (cleanToLog.length
        ? `✅ <b>Logged clean items!</b> (${skippedCount} duplicate(s) skipped)`
        : 'All duplicate transactions skipped; no new ledger rows.') +
        (typeof receiptCaptureSummary === 'function' ? receiptCaptureSummary(itemResult) : ''),
        null, queryId, 'Skipped duplicates', false, true);
      clearPendingTransactions(token);
      finishTelegramProposalComment(chatId, token);
      Logger.log(`[Callback timing] approve_total (skip_dups): ${Date.now() - cbStarted}ms`);
      return;
    }
    answerCallbackQuery(queryId, 'Skipped duplicates');
    return;
  }

  // 18. ACTION: RESOLVE DUP (Sequential Duplicate Resolution Wizard Step §6.7)
  if (action === 'resolve_dup') {
    if (!transactions) return;
    
    const targetIndex = dataParts[2]; // Can be an index number or "all"
    const decision = dataParts[3];    // "force", "skip", or "skip_all"
    
    if (decision === 'skip_all') {
      // Mark all remaining unresolved duplicates as skipped
      for (let j = 0; j < transactions.length; j++) {
        const f = transactions[j].flags || [];
        if (f.indexOf('possible_duplicate') !== -1 && f.indexOf('force_add') === -1) {
          if (f.indexOf('skipped') === -1) f.push('skipped');
        }
      }
    } else {
      const idx = parseInt(targetIndex, 10);
      if (!isNaN(idx) && transactions[idx]) {
        transactions[idx].flags = transactions[idx].flags || [];
        if (decision === 'force') {
          transactions[idx].flags.push('force_add');
        } else if (decision === 'skip') {
          transactions[idx].flags.push('skipped');
        }
      }
    }
    
    // Save state after this step
    savePendingTransactions(transactions, token);
    
    // Check if there are any MORE unresolved duplicates in the queue
    const nextUnresolved = findNextUnresolvedDuplicate(transactions);
    
    if (nextUnresolved !== -1) {
      // Advance the wizard to the next duplicate!
      sendDuplicateWizardMessage(chatId, messageId, token, transactions, nextUnresolved);
      answerCallbackQuery(queryId, 'Saved. Next item...');
      return;
    }
    
    // If nextUnresolved === -1, ALL duplicates have been decided! Commit to sheet now.
    const cleanToLog = [];
    let skippedCount = 0;
    for (let k = 0; k < transactions.length; k++) {
      const flags = transactions[k].flags || [];
      if (flags.indexOf('skipped') !== -1) {
        skippedCount++;
      } else {
        cleanToLog.push(transactions[k]);
      }
    }
    
    let itemResult = { writtenCount: 0, skippedCount: skippedCount };
    if (cleanToLog.length > 0) {
      const writeResult = appendTransactions(cleanToLog, undefined, false);
      itemResult = writeResult;
      
      // Update learning store for approved items
      try {
        updateMerchantLearningStore(cleanToLog, chatId, writeResult);
      } catch (e) {
        Logger.log(`Warning: Failed to update merchant learning store: ${e.message}`);
        sendTelegramMessage("⚠️ Transactions saved, but rule recording or recap failed. Please review before relying on the new rules.", chatId);
      }
      
    }
    rememberReceiptCaptureEvent(chatId, 'resolve duplicates', transactions, itemResult);
    const msg = cleanToLog.length
      ? `✅ <b>Logged to Sheet!</b> (${cleanToLog.length} added${skippedCount > 0 ? `, ${skippedCount} duplicate skipped` : ''})`
      : 'All duplicate transactions skipped; no new ledger rows.';
    _cbEditAndAck(chatId, messageId, msg + (typeof receiptCaptureSummary === 'function' ? receiptCaptureSummary(itemResult) : ''),
      null, queryId, 'All choices applied', false, true);
    
    clearPendingTransactions(token);
    finishTelegramProposalComment(chatId, token);
    Logger.log(`[Callback timing] approve_total (resolve_dup): ${Date.now() - cbStarted}ms`);
    return;
  }

  answerCallbackQuery(queryId, 'Unknown action');
}

/**
 * Updates an existing transaction cache entry in CacheService.
 * 
 * @param {string} token - Session token.
 * @param {Array<Object>} transactions - Updated transactions array.
 */
function updateCachedTransactions(token, transactions) {
  savePendingTransactions(transactions, token);
}

/**
 * Updates the 'Merchants' learning store sheet (§5.2) with confirmed merchant->category associations and naming aliases.
 * 
 * @param {Array<Object>} transactions - Array of confirmed enriched transaction objects.
 */
function updateMerchantLearningStore(transactions, chatId, writeResult) {
  const approved = writeResult && Array.isArray(writeResult.rowOutcomes)
    ? transactions.filter((txn, index) => writeResult.rowOutcomes.some(outcome => outcome.inputIndex === index && outcome.status === 'imported'))
    : transactions;
  recordApprovedTelegramRules(approved, chatId);
  if (!Array.isArray(transactions) || transactions.length === 0) return;

  const entries = [];
  for (let i = 0; i < transactions.length; i++) {
    const txn = transactions[i];
    if (txn.manual_merchant_category) continue;
    const cleanWhere = (txn.where || '').trim();
    if (!cleanWhere) continue;

    const rawWhere = (txn.raw_where || txn.raw_snippet || '').trim();
    const category = txn.category || 'Другое';
    entries.push({ rawWhere: rawWhere || cleanWhere, canonicalWhere: cleanWhere, category: category });
  }
  if (!entries.length) return;

  if (typeof saveMerchantAliasesBatch === 'function' &&
      (!saveMerchantAlias || saveMerchantAlias._isBuiltIn === true)) {
    saveMerchantAliasesBatch(entries);
    return;
  }
  for (let i = 0; i < entries.length; i++) {
    if (typeof saveMerchantAlias === 'function') {
      saveMerchantAlias(entries[i].rawWhere, entries[i].canonicalWhere, entries[i].category);
    }
  }
}

/**
 * Finds the index of the next unresolved duplicate transaction in a batch (§6.7).
 * An item is an unresolved duplicate if flagged as possible_duplicate, 
 * but hasn't been marked as force_add OR skipped yet.
 * 
 * @param {Array<Object>} transactions - Array of pending transactions.
 * @return {number} Index of next unresolved duplicate or -1 if all resolved.
 */
function findNextUnresolvedDuplicate(transactions) {
  if (!Array.isArray(transactions)) return -1;
  for (var i = 0; i < transactions.length; i++) {
    var flags = transactions[i].flags || [];
    if (flags.indexOf("possible_duplicate") !== -1 && 
        flags.indexOf("force_add") === -1 && 
        flags.indexOf("skipped") === -1) {
      return i;
    }
  }
  return -1; // No unresolved duplicates remaining!
}

/** Preserve the source and pre-edit values in pending state; discarded edits teach nothing. */
function captureTelegramRuleBaseline(txn) {
  if (txn.telegram_rule_baseline) return;
  txn.telegram_rule_baseline = {
    source: txn.raw_where || txn.where || '', account: txn.account || DEFAULT_ACCOUNT,
    currency: txn.currency || 'SGD', where: txn.where || '',
    category: txn.category || '', type: txn.type || ''
  };
}

/** Persist explicit corrections only. Each property contains both the scope and audit values. */
function recordApprovedTelegramRules(transactions, chatId) {
  const recaps = [];
  for (const txn of (transactions || [])) {
    const before = txn.telegram_rule_baseline;
    if (!before || !before.source || (txn.flags || []).includes('skipped')) continue;
    const changes = {};
    for (const field of ['where', 'category', 'account', 'type']) {
      if (String(txn[field] || '') !== String(before[field] || '')) changes[field] = txn[field];
    }
    if (!Object.keys(changes).length) continue;
    const key = telegramCorrectionRuleKey(before.source, before.account, before.currency);
    const previousRaw = typeof getMemoizedScriptProperty === 'function'
      ? getMemoizedScriptProperty(key)
      : PropertiesService.getScriptProperties().getProperty(key);
    const previous = JSON.parse(previousRaw || 'null');
    const rule = { source: before.source, account: before.account, currency: before.currency,
      changes: Object.assign({}, previous ? previous.changes : {}, changes),
      before: before, recordedAt: new Date().toISOString(), origin: 'telegram' };
    if (typeof setMemoizedScriptProperty === 'function') {
      setMemoizedScriptProperty(key, JSON.stringify(rule));
    } else {
      PropertiesService.getScriptProperties().setProperty(key, JSON.stringify(rule));
    }
    recaps.push(before.source + ' [' + before.account + ', ' + before.currency + ']: ' +
      Object.keys(changes).map(field => field + ': ' + before[field] + ' → ' + changes[field]).join('; '));
  }
  if (chatId && recaps.length) {
    sendTelegramMessage('📝 Rules recorded for future exact merchant/account/currency matches:\n' + recaps.map(line => line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')).join('\n'), chatId);
  }
}
