/**
 * requireAuth middleware
 * Attaches to any route that needs a logged-in user.
 * Reads userId from the Express session.
 */
function requireAuth(req, res, next) {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({ error: 'Not logged in. Please log in first.' });
  }
  next();
}

module.exports = { requireAuth };
