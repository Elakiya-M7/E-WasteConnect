const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const pool = require('../config/db');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

router.post('/register', async (req, res, next) => {
  try {
    const schema = z.object({
      name: z.string().min(2).max(120),
      email: z.string().email(),
      phone: z.string().min(7).max(20),
      password: z.string().min(8),
      role: z.enum(['collector','recycler','admin']),
      businessName: z.string().optional(),
      latitude: z.number().optional(),
      longitude: z.number().optional()
    });
    const body = schema.parse(req.body);
    if (body.role === 'admin') return res.status(403).json({ message: 'Admin accounts must be provisioned by the platform' });
    const hash = await bcrypt.hash(body.password, 12);
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [result] = await conn.execute(
        'INSERT INTO users (name,email,phone,password_hash,role) VALUES (?,?,?,?,?)',
        [body.name, body.email, body.phone, hash, body.role]
      );
      const userId = result.insertId;
      if (body.role === 'collector') {
        await conn.execute('INSERT INTO collector_profiles (user_id,latitude,longitude) VALUES (?,?,?)', [userId, body.latitude || null, body.longitude || null]);
      } else {
        await conn.execute(
          'INSERT INTO recycler_profiles (user_id,business_name,address,latitude,longitude,verification_status) VALUES (?,?,?,?,?,?)',
          [userId, body.businessName || body.name, null, body.latitude || null, body.longitude || null, 'pending']
        );
      }
      await conn.commit();
      res.status(201).json({ message: 'Account created', userId });
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: 'Email or phone already registered' });
    if (error?.issues) return res.status(400).json({ message: error.issues[0].message });
    next(error);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = z.object({ email: z.string().email(), password: z.string() }).parse(req.body);
    const [users] = await pool.execute('SELECT * FROM users WHERE email=? LIMIT 1', [email]);
    const user = users[0];
    if (!user || user.status === 'suspended' || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }
    const token = jwt.sign({ sub: user.id, role: user.role, name: user.name }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });
    res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  } catch (error) {
    if (error?.issues) return res.status(400).json({ message: error.issues[0].message });
    next(error);
  }
});

router.get('/me', authenticate, async (req, res) => {
  const [users] = await pool.execute('SELECT id,name,email,phone,role,status FROM users WHERE id=?', [req.user.sub]);
  res.json(users[0] || null);
});

router.put('/me', authenticate, async (req,res,next) => {
  try {
    const body = z.object({
      name:z.string().min(2).max(120),
      phone:z.string().min(7).max(20)
    }).parse(req.body);
    await pool.execute('UPDATE users SET name=?,phone=? WHERE id=?',[body.name,body.phone,req.user.sub]);
    res.json({ id:req.user.sub,name:body.name,phone:body.phone,role:req.user.role });
  } catch (error) {
    if (error?.code === 'ER_DUP_ENTRY') return res.status(409).json({ message:'Phone number is already registered' });
    if (error?.issues) return res.status(400).json({ message:error.issues[0].message });
    next(error);
  }
});

module.exports = router;
