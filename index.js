require('dotenv').config();

const express = require('express');
const session = require('express-session');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// ─── Middleware ───────────────────────────────────────────────────────────────

// Parse JSON request bodies
app.use(express.json());

// Parse URL-encoded form bodies
app.use(express.urlencoded({ extended: true }));

// Session management (server-side, stored in memory — good for development)
app.use(session({
  secret: process.env.SESSION_SECRET || 'spreetail_dev_secret',
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: process.env.NODE_ENV === 'production', // HTTPS only in prod
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  },
}));

// Serve the public folder (HTML, CSS, JS)
app.use(express.static(path.join(__dirname, 'public')));

// ─── API Routes ───────────────────────────────────────────────────────────────

app.use('/api/auth',        require('./server/routes/auth'));
app.use('/api/groups',      require('./server/routes/groups'));
app.use('/api/expenses',    require('./server/routes/expenses'));
app.use('/api/settlements', require('./server/routes/settlements'));
app.use('/api/import',      require('./server/routes/import'));

// ─── Catch-all: serve index.html for any non-API browser route ───────────────
app.get('/{*path}', (req, res) => {
  // If the request is for the API and not found, return 404 JSON
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API route not found.' });
  }
  // Otherwise serve the login page
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ─── Start Server ─────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`Spreetail server running at http://localhost:${PORT}`);
});
