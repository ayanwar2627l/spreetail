const knex = require('knex');
const config = require('../knexfile');

// Pick the right config based on NODE_ENV (defaults to 'development')
const environment = process.env.NODE_ENV || 'development';
const db = knex(config[environment]);

module.exports = db;
