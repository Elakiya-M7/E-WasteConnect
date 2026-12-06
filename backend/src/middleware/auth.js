const jwt = require('jsonwebtoken');
const pool = require('../config/db');

async function authenticate(req, res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ message: 'Authentication required' });
  let claims;
  try {
    if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is not configured');
    claims = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ message: 'Invalid or expired session' });
  }
  try {
    const [users] = await pool.execute(
      'SELECT id, role, status, name FROM users WHERE id=? LIMIT 1',
      [claims.sub]
    );
    if (!users[0] || users[0].status !== 'active' || users[0].role !== claims.role) {
      return res.status(401).json({ message: 'Account is inactive or session is no longer valid' });
    }
    req.user = { sub: users[0].id, role: users[0].role, name: users[0].name };
    next();
  } catch (error) {
    next(error);
  }
}

function authorize(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) return res.status(403).json({ message: 'Insufficient permissions' });
    next();
  };
}

module.exports = { authenticate, authorize };
