/**
 * Initial database schema migration.
 * Creates all tables needed for Spreetail.
 */
exports.up = async function (knex) {
  // Users table — stores registered accounts
  await knex.schema.createTable('users', (t) => {
    t.increments('id').primary();
    t.string('name').notNullable();
    t.string('email').notNullable().unique();
    t.string('password_hash').notNullable();
    t.timestamp('created_at').defaultTo(knex.fn.now());
  });

  // Groups table — a group is a set of people sharing expenses
  await knex.schema.createTable('groups', (t) => {
    t.increments('id').primary();
    t.string('name').notNullable();
    t.integer('created_by').references('id').inTable('users');
    t.timestamp('created_at').defaultTo(knex.fn.now());
  });

  // Group membership — tracks when each member joined and left (null = still active)
  await knex.schema.createTable('group_members', (t) => {
    t.increments('id').primary();
    t.integer('group_id').notNullable().references('id').inTable('groups').onDelete('CASCADE');
    t.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.date('joined_at').notNullable();
    t.date('left_at').nullable(); // null means still a member
    t.unique(['group_id', 'user_id']);
  });

  // Expenses table — one row per expense
  await knex.schema.createTable('expenses', (t) => {
    t.increments('id').primary();
    t.integer('group_id').notNullable().references('id').inTable('groups').onDelete('CASCADE');
    t.integer('paid_by').notNullable().references('id').inTable('users');
    t.string('description').notNullable();
    t.decimal('amount', 12, 2).notNullable();
    t.string('currency', 10).notNullable().defaultTo('INR');
    t.decimal('amount_inr', 12, 2).notNullable(); // always stored in INR
    t.date('expense_date').notNullable();
    // split_type: 'equal' | 'exact' | 'percentage' | 'payer_only'
    t.string('split_type').notNullable().defaultTo('equal');
    t.boolean('is_deleted').defaultTo(false);
    t.timestamp('created_at').defaultTo(knex.fn.now());
  });

  // Expense splits — how much each person owes for an expense
  await knex.schema.createTable('expense_splits', (t) => {
    t.increments('id').primary();
    t.integer('expense_id').notNullable().references('id').inTable('expenses').onDelete('CASCADE');
    t.integer('user_id').notNullable().references('id').inTable('users');
    t.decimal('share_amount', 12, 2).notNullable();
  });

  // Settlements — records of one person paying another to settle up
  await knex.schema.createTable('settlements', (t) => {
    t.increments('id').primary();
    t.integer('group_id').notNullable().references('id').inTable('groups').onDelete('CASCADE');
    t.integer('paid_by').notNullable().references('id').inTable('users');
    t.integer('paid_to').notNullable().references('id').inTable('users');
    t.decimal('amount', 12, 2).notNullable();
    t.date('settlement_date').notNullable();
    t.timestamp('created_at').defaultTo(knex.fn.now());
  });

  // Import anomalies — every problem found during a CSV import is logged here
  await knex.schema.createTable('import_anomalies', (t) => {
    t.increments('id').primary();
    t.string('import_id').notNullable(); // UUID per import batch
    t.integer('row_number').notNullable();
    t.string('anomaly_type').notNullable(); // e.g. 'DUPLICATE', 'MISSING_PAYER'
    t.text('raw_value').nullable();         // the offending cell/row value
    t.text('action_taken').notNullable();   // what the importer did
    t.boolean('requires_approval').defaultTo(false); // for Meera
    t.string('approval_status').defaultTo('n/a'); // 'n/a' | 'pending' | 'approved' | 'rejected'
    t.integer('approved_by').nullable().references('id').inTable('users');
    t.timestamp('created_at').defaultTo(knex.fn.now());
  });
};

exports.down = async function (knex) {
  await knex.schema.dropTableIfExists('import_anomalies');
  await knex.schema.dropTableIfExists('settlements');
  await knex.schema.dropTableIfExists('expense_splits');
  await knex.schema.dropTableIfExists('expenses');
  await knex.schema.dropTableIfExists('group_members');
  await knex.schema.dropTableIfExists('groups');
  await knex.schema.dropTableIfExists('users');
};
