require('dotenv').config();
const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const path = require('path');
const pool = require('./config/db');
const authRoutes = require('./routes/auth');
const lotRoutes = require('./routes/lots');
const recyclerRoutes = require('./routes/recyclers');
const transactionRoutes = require('./routes/transactions');
const adminRoutes = require('./routes/admin');
const mediaRoutes = require('./routes/media');
const fallbackJob = require('./jobs/fallback');

const app = express();
const server = http.createServer(app);
const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);
const corsOrigin = (origin, callback) => {
  if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
  return callback(new Error('Origin not allowed by CORS'));
};
const io = new Server(server, { cors: { origin: corsOrigin, credentials: true } });
app.set('io', io);

const uploadDirectory = path.resolve(__dirname, '../uploads');
fs.mkdirSync(uploadDirectory, { recursive: true });
app.use(cors({ origin: corsOrigin, credentials: true }));
app.use(express.json({ limit: '2mb' }));

app.get('/', (_req, res) => {
  res.type('html').send(`<!doctype html>
    <html lang="en">
      <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>E-WayLink API</title></head>
      <body style="font:16px system-ui,sans-serif;max-width:680px;margin:12vh auto;padding:24px;color:#172820">
        <h1 style="color:#123d32">E-WayLink API is running</h1>
        <p>This address is the backend API, not the web application.</p>
        <p>Open the frontend at <a href="http://localhost:5173">http://localhost:5173</a>.</p>
        <p>API health and database status: <a href="/api/health">/api/health</a></p>
      </body>
    </html>`);
});
app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, service: 'E-WayLink API', database: 'connected' });
  } catch (error) {
    console.error('Database health check failed:', error.message);
    res.status(503).json({ ok: false, service: 'E-WayLink API', database: 'disconnected' });
  }
});
app.use('/api/auth', authRoutes);
app.use('/api/lots', lotRoutes);
app.use('/api/recycler', recyclerRoutes);
app.use('/api', transactionRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/media', mediaRoutes);

app.use((err, _req, res, _next) => {
  console.error(err);
  const status = err.name === 'MulterError'
    ? err.code === 'LIMIT_FILE_SIZE' ? 413 : 400
    : err.status || 500;
  res.status(status).json({ message: err.message || 'Unexpected server error' });
});

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token || !process.env.JWT_SECRET) return next(new Error('Authentication required'));
    const claims = jwt.verify(token, process.env.JWT_SECRET);
    const [users] = await pool.execute('SELECT id,role,status FROM users WHERE id=? LIMIT 1',[claims.sub]);
    if (!users[0] || users[0].status !== 'active' || users[0].role !== claims.role) {
      return next(new Error('Account is inactive or session is no longer valid'));
    }
    socket.data.user = { sub:users[0].id,role:users[0].role };
    next();
  } catch {
    next(new Error('Invalid or expired session'));
  }
});

io.on('connection', socket => {
  socket.join(`user:${socket.data.user.sub}`);
});

const port = Number(process.env.PORT || 5000);
if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET must be configured before starting the API');
pool.query('SELECT 1')
  .then(() => {
    fallbackJob.start(io);
    server.listen(port, () => console.log(`E-WayLink API listening on http://localhost:${port}`));
  })
  .catch(error => {
    console.error('Unable to connect to MySQL:', error.message);
    process.exit(1);
  });
