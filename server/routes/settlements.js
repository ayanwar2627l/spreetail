const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.use(requireAuth);

// POST /api/groups/:id/settlements — record that someone paid someone else
router.post('/groups/:id/settlements', async (req, res) => {
  const { paid_by, paid_to, amount, settlement_date } = req.body;

  if (!paid_by || !paid_to || !amount) {
    return res.status(400).json({ error: 'paid_by, paid_to, and amount are required.' });
  }

  if (paid_by === paid_to) {
    return res.status(400).json({ error: 'paid_by and paid_to cannot be the same person.' });
  }

  try {
    const date = settlement_date || new Date().toISOString().slice(0, 10);

    await db('settlements').insert({
      group_id: req.params.id,
      paid_by,
      paid_to,
      amount: parseFloat(amount),
      settlement_date: date,
    });
    const settlement = await db('settlements')
      .where({ group_id: req.params.id, paid_by, paid_to })
      .orderBy('id', 'desc')
      .first();

    res.status(201).json({ settlement });
  } catch (err) {
    console.error('Create settlement error:', err);
    res.status(500).json({ error: 'Could not record settlement.' });
  }
});

// GET /api/groups/:id/settlements — list all settlements for a group
router.get('/groups/:id/settlements', async (req, res) => {
  try {
    const settlements = await db('settlements')
      .join('users as payer', 'settlements.paid_by', 'payer.id')
      .join('users as receiver', 'settlements.paid_to', 'receiver.id')
      .where('settlements.group_id', req.params.id)
      .select(
        'settlements.id',
        'settlements.amount',
        'settlements.settlement_date',
        'payer.name as paid_by_name',
        'receiver.name as paid_to_name'
      )
      .orderBy('settlements.settlement_date', 'desc');

    res.json({ settlements });
  } catch (err) {
    console.error('Get settlements error:', err);
    res.status(500).json({ error: 'Could not fetch settlements.' });
  }
});

module.exports = router;
