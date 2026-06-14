const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// All group routes require a logged-in user
router.use(requireAuth);

// GET /api/groups — list all groups the current user belongs to
router.get('/', async (req, res) => {
  try {
    const groups = await db('groups')
      .join('group_members', 'groups.id', 'group_members.group_id')
      .where('group_members.user_id', req.session.userId)
      .whereNull('group_members.left_at') // only active memberships
      .select('groups.id', 'groups.name', 'groups.created_at');

    res.json({ groups });
  } catch (err) {
    console.error('Get groups error:', err);
    res.status(500).json({ error: 'Could not fetch groups.' });
  }
});

// POST /api/groups — create a new group; creator is automatically a member
router.post('/', async (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'Group name is required.' });

  try {
    await db('groups').insert({ name, created_by: req.session.userId });
    const group = await db('groups')
      .where({ name, created_by: req.session.userId })
      .orderBy('id', 'desc')
      .first();

    // Add the creator as a member from today
    await db('group_members').insert({
      group_id: group.id,
      user_id: req.session.userId,
      joined_at: new Date().toISOString().slice(0, 10),
    });

    res.status(201).json({ group });
  } catch (err) {
    console.error('Create group error:', err);
    res.status(500).json({ error: 'Could not create group.' });
  }
});

// GET /api/groups/:id/members — list all members of a group (active + past)
router.get('/:id/members', async (req, res) => {
  try {
    const members = await db('group_members')
      .join('users', 'group_members.user_id', 'users.id')
      .where('group_members.group_id', req.params.id)
      .select(
        'users.id',
        'users.name',
        'users.email',
        'group_members.joined_at',
        'group_members.left_at'
      )
      .orderBy('group_members.joined_at');

    res.json({ members });
  } catch (err) {
    console.error('Get members error:', err);
    res.status(500).json({ error: 'Could not fetch members.' });
  }
});

// POST /api/groups/:id/members — add a user to a group
router.post('/:id/members', async (req, res) => {
  const { user_id, joined_at } = req.body;
  if (!user_id) return res.status(400).json({ error: 'user_id is required.' });

  const joinDate = joined_at || new Date().toISOString().slice(0, 10);

  try {
    // Check if already a member (and not yet left)
    const existing = await db('group_members')
      .where({ group_id: req.params.id, user_id })
      .whereNull('left_at')
      .first();

    if (existing) {
      return res.status(400).json({ error: 'User is already an active member of this group.' });
    }

    await db('group_members').insert({
      group_id: req.params.id,
      user_id,
      joined_at: joinDate,
    });

    res.status(201).json({ message: 'Member added.' });
  } catch (err) {
    console.error('Add member error:', err);
    res.status(500).json({ error: 'Could not add member.' });
  }
});

// DELETE /api/groups/:id/members/:userId — soft-remove (set left_at = today)
router.delete('/:id/members/:userId', async (req, res) => {
  try {
    const updated = await db('group_members')
      .where({ group_id: req.params.id, user_id: req.params.userId })
      .whereNull('left_at')
      .update({ left_at: new Date().toISOString().slice(0, 10) });

    if (!updated) {
      return res.status(404).json({ error: 'Active membership not found.' });
    }

    res.json({ message: 'Member removed (soft delete).' });
  } catch (err) {
    console.error('Remove member error:', err);
    res.status(500).json({ error: 'Could not remove member.' });
  }
});

// GET /api/groups/:id/users — list all registered users (for adding to groups)
router.get('/:id/all-users', async (req, res) => {
  try {
    const users = await db('users').select('id', 'name', 'email').orderBy('name');
    res.json({ users });
  } catch (err) {
    res.status(500).json({ error: 'Could not fetch users.' });
  }
});

module.exports = router;
