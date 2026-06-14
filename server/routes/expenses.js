const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// USD to INR conversion rate (fixed policy — see DECISIONS.md)
const USD_TO_INR = 83;

router.use(requireAuth);

// ─── Helper: compute amount_inr from amount + currency ───────────────────────
function toInr(amount, currency) {
  if (!currency || currency.toUpperCase() === 'INR') return parseFloat(amount);
  if (currency.toUpperCase() === 'USD') return parseFloat(amount) * USD_TO_INR;
  // Unsupported currency — treat as INR (logged at import time)
  return parseFloat(amount);
}

// ─── Helper: calculate splits and return array of {user_id, share_amount} ────
function calculateSplits(amount_inr, split_type, members, custom_splits) {
  if (split_type === 'payer_only') return []; // payer bears the whole cost, no splits

  if (split_type === 'equal') {
    const share = parseFloat((amount_inr / members.length).toFixed(2));
    return members.map((uid) => ({ user_id: uid, share_amount: share }));
  }

  if (split_type === 'exact') {
    // custom_splits: [{user_id, amount}]
    return (custom_splits || []).map((s) => ({
      user_id: s.user_id,
      share_amount: parseFloat(s.amount),
    }));
  }

  if (split_type === 'percentage') {
    // custom_splits: [{user_id, percentage}]
    return (custom_splits || []).map((s) => ({
      user_id: s.user_id,
      share_amount: parseFloat(((s.percentage / 100) * amount_inr).toFixed(2)),
    }));
  }

  return [];
}

// GET /api/groups/:id/expenses — list all expenses for a group
router.get('/groups/:id/expenses', async (req, res) => {
  try {
    const expenses = await db('expenses')
      .join('users', 'expenses.paid_by', 'users.id')
      .where('expenses.group_id', req.params.id)
      .where('expenses.is_deleted', false)
      .select(
        'expenses.id',
        'expenses.description',
        'expenses.amount',
        'expenses.currency',
        'expenses.amount_inr',
        'expenses.expense_date',
        'expenses.split_type',
        'expenses.created_at',
        'users.name as paid_by_name',
        'users.id as paid_by_id'
      )
      .orderBy('expenses.expense_date', 'desc');

    res.json({ expenses });
  } catch (err) {
    console.error('Get expenses error:', err);
    res.status(500).json({ error: 'Could not fetch expenses.' });
  }
});

// GET /api/expenses/:id — expense detail with individual splits (for Rohan's view)
router.get('/:id', async (req, res) => {
  try {
    const expense = await db('expenses')
      .join('users as payer', 'expenses.paid_by', 'payer.id')
      .where('expenses.id', req.params.id)
      .select(
        'expenses.*',
        'payer.name as paid_by_name'
      )
      .first();

    if (!expense) return res.status(404).json({ error: 'Expense not found.' });

    const splits = await db('expense_splits')
      .join('users', 'expense_splits.user_id', 'users.id')
      .where('expense_splits.expense_id', req.params.id)
      .select('users.id', 'users.name', 'expense_splits.share_amount');

    res.json({ expense, splits });
  } catch (err) {
    console.error('Get expense detail error:', err);
    res.status(500).json({ error: 'Could not fetch expense detail.' });
  }
});

// POST /api/groups/:id/expenses — add a new expense
router.post('/groups/:id/expenses', async (req, res) => {
  const {
    paid_by,
    description,
    amount,
    currency = 'INR',
    expense_date,
    split_type = 'equal',
    custom_splits, // array for exact/percentage splits
  } = req.body;

  if (!paid_by || !description || !amount || !expense_date) {
    return res.status(400).json({ error: 'paid_by, description, amount, and expense_date are required.' });
  }

  try {
    const amount_inr = toInr(amount, currency);

    // Get active members on the expense date (respects joined_at / left_at)
    const activeMembers = await db('group_members')
      .where('group_id', req.params.id)
      .where('joined_at', '<=', expense_date)
      .where(function () {
        this.whereNull('left_at').orWhere('left_at', '>', expense_date);
      })
      .select('user_id');

    const memberIds = activeMembers.map((m) => m.user_id);

    if (memberIds.length === 0) {
      return res.status(400).json({ error: 'No active members found for this expense date.' });
    }

    await db('expenses').insert({
      group_id: req.params.id,
      paid_by,
      description,
      amount: parseFloat(amount),
      currency: currency.toUpperCase(),
      amount_inr,
      expense_date,
      split_type,
    });
    const expense = await db('expenses')
      .where({ group_id: req.params.id, paid_by, description, expense_date })
      .orderBy('id', 'desc')
      .first();

    // Insert splits
    const splits = calculateSplits(amount_inr, split_type, memberIds, custom_splits);
    if (splits.length > 0) {
      const splitRows = splits.map((s) => ({ expense_id: expense.id, ...s }));
      await db('expense_splits').insert(splitRows);
    }

    res.status(201).json({ expense });
  } catch (err) {
    console.error('Create expense error:', err);
    res.status(500).json({ error: 'Could not create expense.' });
  }
});

// DELETE /api/expenses/:id — soft delete an expense
router.delete('/:id', async (req, res) => {
  try {
    await db('expenses').where({ id: req.params.id }).update({ is_deleted: true });
    res.json({ message: 'Expense deleted.' });
  } catch (err) {
    res.status(500).json({ error: 'Could not delete expense.' });
  }
});

// GET /api/groups/:id/balances — compute net balance for every member
// Positive = owed money, Negative = owes money
router.get('/groups/:id/balances', async (req, res) => {
  try {
    const groupId = req.params.id;

    // Get all non-deleted expenses
    const expenses = await db('expenses')
      .where({ group_id: groupId, is_deleted: false })
      .select('id', 'paid_by', 'amount_inr');

    // Get all splits for those expenses
    const expenseIds = expenses.map((e) => e.id);
    const splits = expenseIds.length > 0
      ? await db('expense_splits').whereIn('expense_id', expenseIds).select('*')
      : [];

    // Get all settlements
    const settlements = await db('settlements')
      .where({ group_id: groupId })
      .select('paid_by', 'paid_to', 'amount');

    // Get all members (including former, to show complete history)
    const members = await db('group_members')
      .join('users', 'group_members.user_id', 'users.id')
      .where('group_members.group_id', groupId)
      .select('users.id', 'users.name');

    // Build balance map: userId => net balance in INR
    const balance = {};
    members.forEach((m) => { balance[m.id] = 0; });

    // For each expense: payer gets credited the full amount
    expenses.forEach((e) => {
      if (balance[e.paid_by] !== undefined) {
        balance[e.paid_by] += parseFloat(e.amount_inr);
      }
    });

    // Each person is debited their share
    splits.forEach((s) => {
      if (balance[s.user_id] !== undefined) {
        balance[s.user_id] -= parseFloat(s.share_amount);
      }
    });

    // Settlements: paid_by gets credit, paid_to gets debited
    settlements.forEach((s) => {
      if (balance[s.paid_by] !== undefined) balance[s.paid_by] += parseFloat(s.amount);
      if (balance[s.paid_to] !== undefined) balance[s.paid_to] -= parseFloat(s.amount);
    });

    // Build the response with names
    const memberMap = {};
    members.forEach((m) => { memberMap[m.id] = m.name; });

    const balances = Object.entries(balance).map(([userId, net]) => ({
      user_id: parseInt(userId),
      name: memberMap[userId],
      net_balance: parseFloat(net.toFixed(2)),
    }));

    // ─── Debt simplification (who pays whom) — Aisha's summary ──────────────
    // Separate into creditors (net > 0) and debtors (net < 0)
    const creditors = balances.filter((b) => b.net_balance > 0.01).sort((a, b) => b.net_balance - a.net_balance);
    const debtors = balances.filter((b) => b.net_balance < -0.01).sort((a, b) => a.net_balance - b.net_balance);

    const transactions = [];
    let ci = 0, di = 0;
    const cred = creditors.map((c) => ({ ...c }));
    const debt = debtors.map((d) => ({ ...d }));

    while (ci < cred.length && di < debt.length) {
      const settle = Math.min(cred[ci].net_balance, Math.abs(debt[di].net_balance));
      transactions.push({
        from: debt[di].name,
        to: cred[ci].name,
        amount: parseFloat(settle.toFixed(2)),
      });
      cred[ci].net_balance -= settle;
      debt[di].net_balance += settle;
      if (Math.abs(cred[ci].net_balance) < 0.01) ci++;
      if (Math.abs(debt[di].net_balance) < 0.01) di++;
    }

    res.json({ balances, transactions });
  } catch (err) {
    console.error('Balances error:', err);
    res.status(500).json({ error: 'Could not compute balances.' });
  }
});

module.exports = router;
