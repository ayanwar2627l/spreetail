const express = require('express');
const multer = require('multer');
const { parse } = require('csv-parse/sync');
const { v4: uuidv4 } = require('uuid');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// Use memory storage — we parse the buffer directly, no temp files needed
const upload = multer({ storage: multer.memoryStorage() });

router.use(requireAuth);

// ─── Constants ────────────────────────────────────────────────────────────────
const USD_TO_INR = 83; // Fixed rate (see DECISIONS.md)

// ─── Anomaly types (12 total) ─────────────────────────────────────────────────
const ANOMALY = {
  DUPLICATE:           'DUPLICATE',           // Same desc+amount+date+payer
  MISSING_PAYER:       'MISSING_PAYER',       // Payer field is blank
  INVALID_AMOUNT:      'INVALID_AMOUNT',      // Amount is missing/non-numeric/zero
  INVALID_DATE:        'INVALID_DATE',        // Date cannot be parsed
  UNKNOWN_CURRENCY:    'UNKNOWN_CURRENCY',    // Currency not in [INR, USD]
  USD_CONVERSION:      'USD_CONVERSION',      // USD detected → converted to INR
  SAM_BEFORE_JOININ:   'SAM_BEFORE_JOINING',  // Sam charged before his join date
  MISSING_DESCRIPTION: 'MISSING_DESCRIPTION', // Description blank
  NEGATIVE_AMOUNT:     'NEGATIVE_AMOUNT',     // Amount was negative
  UNKNOWN_MEMBER:      'UNKNOWN_MEMBER',      // Split member not in DB
  PERCENT_SUM_WRONG:   'PERCENT_SUM_WRONG',   // Percentages don't add to 100
  FUTURE_DATE:         'FUTURE_DATE',         // Expense dated in the future
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Normalise a name string for fuzzy matching (lowercase, trim)
function normName(s) {
  return (s || '').toLowerCase().trim();
}

// Try to parse a date string in multiple formats; returns 'YYYY-MM-DD' or null
function parseDate(raw) {
  if (!raw) return null;
  const s = raw.trim();

  // Try common formats
  const formats = [
    // ISO
    /^(\d{4})-(\d{2})-(\d{2})$/,
    // DD/MM/YYYY
    /^(\d{2})\/(\d{2})\/(\d{4})$/,
    // MM-DD-YYYY
    /^(\d{2})-(\d{2})-(\d{4})$/,
    // DD-MM-YYYY
    /^(\d{2})-(\d{2})-(\d{4})$/,
  ];

  // ISO
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(s);
    return isNaN(d) ? null : s;
  }

  // DD/MM/YYYY
  const dmY = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmY) {
    const iso = `${dmY[3]}-${dmY[2].padStart(2, '0')}-${dmY[1].padStart(2, '0')}`;
    return isNaN(new Date(iso)) ? null : iso;
  }

  // Try native Date as last resort
  const d = new Date(s);
  if (!isNaN(d)) {
    return d.toISOString().slice(0, 10);
  }

  return null;
}

// ─── Main import route ────────────────────────────────────────────────────────
// POST /api/import/:groupId
router.post('/:groupId', upload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded. Send a CSV as multipart/form-data with key "file".' });
  }

  const groupId = req.params.groupId;
  const importId = uuidv4(); // unique ID for this import batch
  const anomalies = [];      // collected anomaly records
  const importedExpenses = [];

  // ── Log helper: pushes anomaly object and returns it ─────────────────────
  function logAnomaly(rowNum, type, rawValue, actionTaken, requiresApproval = false) {
    const a = { import_id: importId, row_number: rowNum, anomaly_type: type,
      raw_value: String(rawValue), action_taken: actionTaken,
      requires_approval: requiresApproval,
      approval_status: requiresApproval ? 'pending' : 'n/a' };
    anomalies.push(a);
    return a;
  }

  try {
    // ── 1. Parse CSV ──────────────────────────────────────────────────────
    const csvText = req.file.buffer.toString('utf-8');
    let rows;
    try {
      rows = parse(csvText, {
        columns: true,           // first row = header
        skip_empty_lines: true,
        trim: true,
      });
    } catch (parseErr) {
      return res.status(400).json({ error: 'Could not parse CSV: ' + parseErr.message });
    }

    // ── 2. Load reference data ────────────────────────────────────────────
    // All users in the DB (by normalised name)
    const allUsers = await db('users').select('id', 'name', 'email');
    const userByName = {};
    allUsers.forEach((u) => { userByName[normName(u.name)] = u; });

    // Active members of this group (with their join/leave dates)
    const groupMembers = await db('group_members')
      .join('users', 'group_members.user_id', 'users.id')
      .where('group_members.group_id', groupId)
      .select('users.id', 'users.name', 'group_members.joined_at', 'group_members.left_at');

    const memberByName = {};
    groupMembers.forEach((m) => { memberByName[normName(m.name)] = m; });

    // Sam's join date (used for anomaly type 6)
    const samMember = groupMembers.find((m) => normName(m.name) === 'sam');
    const samJoinDate = samMember ? samMember.joined_at : null;

    // Existing expenses in this group (for duplicate detection)
    const existingExpenses = await db('expenses')
      .where({ group_id: groupId, is_deleted: false })
      .select('description', 'amount_inr', 'expense_date', 'paid_by');

    const existingKeys = new Set(
      existingExpenses.map((e) =>
        `${normName(e.description)}|${e.amount_inr}|${e.expense_date}|${e.paid_by}`
      )
    );

    // Track rows seen IN THIS CSV batch to catch intra-file duplicates
    const seenInBatch = new Set();

    const today = new Date().toISOString().slice(0, 10);

    // ── 3. Process each row ───────────────────────────────────────────────
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowNum = i + 2; // +2 because row 1 = header, rows are 1-indexed
      let skip = false;

      // Normalise column names (case-insensitive CSV headers)
      const get = (key) => {
        const k = Object.keys(row).find((k) => k.toLowerCase().replace(/\s+/g, '_') === key.toLowerCase());
        return k ? (row[k] || '').trim() : '';
      };

      let description = get('description');
      let payerRaw    = get('paid_by') || get('payer');
      let amountRaw   = get('amount');
      let currencyRaw = get('currency') || 'INR';
      let dateRaw     = get('date') || get('expense_date');
      let splitType   = (get('split_type') || 'equal').toLowerCase();

      // ── ANOMALY 1: Missing description ─────────────────────────────────
      if (!description) {
        logAnomaly(rowNum, ANOMALY.MISSING_DESCRIPTION, '', 'Used "Unknown expense" as description.');
        description = 'Unknown expense';
      }

      // ── ANOMALY 2: Missing payer ────────────────────────────────────────
      if (!payerRaw) {
        logAnomaly(rowNum, ANOMALY.MISSING_PAYER, '', 'Row skipped — no payer specified.');
        skip = true;
      }

      // ── ANOMALY 3: Invalid or missing amount ────────────────────────────
      let amount = parseFloat(amountRaw);
      if (!amountRaw || isNaN(amount) || amount === 0) {
        logAnomaly(rowNum, ANOMALY.INVALID_AMOUNT, amountRaw, 'Row skipped — invalid or zero amount.');
        skip = true;
      }

      // ── ANOMALY 4: Negative amount ──────────────────────────────────────
      if (!skip && amount < 0) {
        logAnomaly(rowNum, ANOMALY.NEGATIVE_AMOUNT, amountRaw, `Converted negative amount ${amountRaw} to ${Math.abs(amount)}.`);
        amount = Math.abs(amount);
      }

      // ── ANOMALY 5: Invalid date ─────────────────────────────────────────
      const expenseDate = parseDate(dateRaw);
      if (!expenseDate) {
        logAnomaly(rowNum, ANOMALY.INVALID_DATE, dateRaw, 'Row skipped — date could not be parsed.');
        skip = true;
      }

      // ── ANOMALY 6: Future date ──────────────────────────────────────────
      if (!skip && expenseDate > today) {
        logAnomaly(rowNum, ANOMALY.FUTURE_DATE, expenseDate, 'Imported with warning — expense date is in the future.');
      }

      // ── ANOMALY 7: Unknown currency ─────────────────────────────────────
      const currency = currencyRaw.toUpperCase();
      let amount_inr;
      if (!['INR', 'USD'].includes(currency)) {
        logAnomaly(rowNum, ANOMALY.UNKNOWN_CURRENCY, currencyRaw, `Unknown currency "${currencyRaw}". Treated as INR.`);
        amount_inr = amount;
      } else if (currency === 'USD') {
        // ── ANOMALY 8: USD → INR conversion (Priya's concern) ────────────
        logAnomaly(rowNum, ANOMALY.USD_CONVERSION, amountRaw,
          `USD ${amount} converted to INR ${(amount * USD_TO_INR).toFixed(2)} at rate ${USD_TO_INR}.`);
        amount_inr = amount * USD_TO_INR;
      } else {
        amount_inr = amount;
      }

      if (skip) continue;

      // ── Resolve payer ───────────────────────────────────────────────────
      const payerMember = memberByName[normName(payerRaw)] || userByName[normName(payerRaw)];
      if (!payerMember) {
        logAnomaly(rowNum, ANOMALY.UNKNOWN_MEMBER, payerRaw, `Row skipped — payer "${payerRaw}" not found in the system.`);
        continue;
      }

      // ── ANOMALY 9: Sam charged before joining (Sam's concern) ───────────
      if (samJoinDate && normName(payerRaw) !== 'sam') {
        // Check if Sam would be a split participant and expense predates his join
        // (We'll re-check this when computing splits below)
      }

      // ── ANOMALY 10: Duplicate check ─────────────────────────────────────
      const dupKey = `${normName(description)}|${amount_inr.toFixed(2)}|${expenseDate}|${payerMember.id}`;
      if (existingKeys.has(dupKey) || seenInBatch.has(dupKey)) {
        logAnomaly(rowNum, ANOMALY.DUPLICATE,
          `${description} / ${amountRaw} / ${dateRaw}`,
          'Flagged as duplicate. Pending Meera\'s approval before import.',
          true // requiresApproval = true
        );
        continue; // Don't import until approved
      }
      seenInBatch.add(dupKey);

      // ── Determine active members on the expense date ────────────────────
      const activeOnDate = groupMembers.filter((m) => {
        const joined = m.joined_at <= expenseDate;
        const notLeft = !m.left_at || m.left_at > expenseDate;
        return joined && notLeft;
      });

      // ── ANOMALY 11: Sam before join date ───────────────────────────────
      let splittingMembers = activeOnDate;
      if (samMember && samJoinDate && expenseDate < samJoinDate) {
        const hadSam = splittingMembers.find((m) => normName(m.name) === 'sam');
        if (hadSam) {
          logAnomaly(rowNum, ANOMALY.SAM_BEFORE_JOININ,
            `expense_date: ${expenseDate}, Sam joined: ${samJoinDate}`,
            `Sam excluded from split — expense predates his join date (${samJoinDate}).`
          );
          splittingMembers = splittingMembers.filter((m) => normName(m.name) !== 'sam');
        }
      }

      // ── Handle split_type ───────────────────────────────────────────────
      let validSplitType = ['equal', 'exact', 'percentage', 'payer_only'].includes(splitType)
        ? splitType : 'equal';

      // ── ANOMALY 12: Percentage columns that don't sum to 100 ────────────
      // (Only relevant if split_type = 'percentage' and columns like member_pct exist)
      // For CSV rows, we treat all as equal unless split columns are present.
      // This is checked below if percentage data is embedded in the row.
      const pctKeys = Object.keys(row).filter((k) =>
        k.toLowerCase().includes('_pct') || k.toLowerCase().includes('percent')
      );

      let customSplits = null;
      if (validSplitType === 'percentage' && pctKeys.length > 0) {
        const pctTotal = pctKeys.reduce((sum, k) => sum + parseFloat(row[k] || 0), 0);
        if (Math.abs(pctTotal - 100) > 0.5) {
          logAnomaly(rowNum, ANOMALY.PERCENT_SUM_WRONG, `sum=${pctTotal}`,
            `Percentages summed to ${pctTotal.toFixed(1)}%, normalized to 100%.`);
          // Normalize
          customSplits = splittingMembers.map((m) => {
            const colKey = pctKeys.find((k) => normName(k).includes(normName(m.name)));
            const rawPct = colKey ? parseFloat(row[colKey] || 0) : 0;
            return { user_id: m.id, percentage: (rawPct / pctTotal) * 100 };
          });
        }
      }

      // ── Insert expense into DB ──────────────────────────────────────────
      await db('expenses').insert({
        group_id: groupId,
        paid_by: payerMember.id,
        description,
        amount: parseFloat(amount.toFixed(2)),
        currency,
        amount_inr: parseFloat(amount_inr.toFixed(2)),
        expense_date: expenseDate,
        split_type: validSplitType,
      });
      const expense = await db('expenses')
        .where({ group_id: groupId, paid_by: payerMember.id, description, expense_date: expenseDate })
        .orderBy('id', 'desc')
        .first();

      // ── Compute and insert splits ───────────────────────────────────────
      if (validSplitType !== 'payer_only' && splittingMembers.length > 0) {
        let splits;
        if (validSplitType === 'equal') {
          const share = parseFloat((amount_inr / splittingMembers.length).toFixed(2));
          splits = splittingMembers.map((m) => ({ expense_id: expense.id, user_id: m.id, share_amount: share }));
        } else if (validSplitType === 'percentage' && customSplits) {
          splits = customSplits.map((s) => ({
            expense_id: expense.id,
            user_id: s.user_id,
            share_amount: parseFloat(((s.percentage / 100) * amount_inr).toFixed(2)),
          }));
        } else {
          // Default to equal for unknown split configs
          const share = parseFloat((amount_inr / splittingMembers.length).toFixed(2));
          splits = splittingMembers.map((m) => ({ expense_id: expense.id, user_id: m.id, share_amount: share }));
        }
        await db('expense_splits').insert(splits);
      }

      existingKeys.add(dupKey); // prevent future rows in same file being double-counted
      importedExpenses.push({ id: expense.id, description, amount_inr: expense.amount_inr, expense_date: expenseDate });
    }

    // ── 4. Save all anomalies to DB ───────────────────────────────────────
    if (anomalies.length > 0) {
      await db('import_anomalies').insert(anomalies);
    }

    // ── 5. Return import report ───────────────────────────────────────────
    res.json({
      import_id: importId,
      rows_processed: rows.length,
      expenses_imported: importedExpenses.length,
      anomalies_found: anomalies.length,
      anomalies,
      imported_expenses: importedExpenses,
    });

  } catch (err) {
    console.error('Import error:', err);
    res.status(500).json({ error: 'Import failed: ' + err.message });
  }
});

// GET /api/import/anomalies/:importId — fetch anomaly report for a past import
router.get('/anomalies/:importId', async (req, res) => {
  try {
    const anomalies = await db('import_anomalies')
      .where({ import_id: req.params.importId })
      .orderBy('row_number');
    res.json({ anomalies });
  } catch (err) {
    res.status(500).json({ error: 'Could not fetch anomaly report.' });
  }
});

// GET /api/import/pending — all anomalies that require Meera's approval
router.get('/pending', async (req, res) => {
  try {
    const pending = await db('import_anomalies')
      .where({ requires_approval: true, approval_status: 'pending' })
      .orderBy('created_at', 'desc');
    res.json({ pending });
  } catch (err) {
    res.status(500).json({ error: 'Could not fetch pending approvals.' });
  }
});

// POST /api/import/approve/:anomalyId — Meera approves or rejects a flagged row
router.post('/approve/:anomalyId', async (req, res) => {
  const { action } = req.body; // 'approved' or 'rejected'
  if (!['approved', 'rejected'].includes(action)) {
    return res.status(400).json({ error: 'action must be "approved" or "rejected".' });
  }

  try {
    await db('import_anomalies')
      .where({ id: req.params.anomalyId })
      .update({ approval_status: action, approved_by: req.session.userId });

    res.json({ message: `Anomaly ${action}.` });
  } catch (err) {
    res.status(500).json({ error: 'Could not update approval.' });
  }
});

module.exports = router;
