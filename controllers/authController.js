const bcrypt = require('bcrypt');
const jwt    = require('jsonwebtoken');
const pool   = require('../db/pool');

// ── POST /api/auth/register ────────────────────────────────────────────────
async function register(req, res) {
  const { full_name, email, password, phone } = req.body;

  // Validate input
  if (!full_name || !email || !password) {
    return res.status(400).json({ error: 'Name, email and password are required.' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  }
  if (!/\S+@\S+\.\S+/.test(email)) {
    return res.status(400).json({ error: 'Invalid email address.' });
  }

  try {
    // Check if email already exists
    const existing = await pool.query(
      'SELECT id FROM users WHERE email = $1', [email.toLowerCase()]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    // Hash password — bcrypt with 12 salt rounds
    // Higher rounds = slower = harder to brute force
    const password_hash = await bcrypt.hash(password, 12);

    // Insert user
    const result = await pool.query(
      `INSERT INTO users (full_name, email, password_hash, phone)
       VALUES ($1, $2, $3, $4)
       RETURNING id, full_name, email, phone, role, created_at`,
      [full_name.trim(), email.toLowerCase(), password_hash, phone || null]
    );

    const user = result.rows[0];

    // Issue JWT immediately — user is logged in after register
    const token = jwt.sign(
      { userId: user.id, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    res.status(201).json({
      message: 'Account created successfully. Karibu UwaziChain!',
      token,
      user: {
        id:        user.id,
        full_name: user.full_name,
        email:     user.email,
        phone:     user.phone,
        role:      user.role,
      }
    });

  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Registration failed. Please try again.' });
  }
}

// ── POST /api/auth/login ───────────────────────────────────────────────────
async function login(req, res) {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  try {
    // Find user by email
    const result = await pool.query(
      `SELECT id, full_name, email, password_hash, phone, role, id_verified
       FROM users WHERE email = $1`,
      [email.toLowerCase()]
    );

    const user = result.rows[0];

    // Return same error for "user not found" and "wrong password"
    // Never tell attacker which one — security best practice
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    // Compare submitted password against stored hash
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    // Issue JWT
    const token = jwt.sign(
      { userId: user.id, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    res.json({
      message: `Karibu tena, ${user.full_name}!`,
      token,
      user: {
        id:          user.id,
        full_name:   user.full_name,
        email:       user.email,
        phone:       user.phone,
        role:        user.role,
        id_verified: user.id_verified,
      }
    });

  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Login failed. Please try again.' });
  }
}

// ── GET /api/auth/me ───────────────────────────────────────────────────────
async function getMe(req, res) {
  try {
    const result = await pool.query(
      `SELECT id, full_name, email, phone, role,
              id_verified, profile_img, created_at
       FROM users WHERE id = $1`,
      [req.user.userId]
    );

    if (!result.rows[0]) {
      return res.status(404).json({ error: 'User not found.' });
    }

    res.json({ user: result.rows[0] });

  } catch (err) {
    console.error('GetMe error:', err);
    res.status(500).json({ error: 'Failed to fetch profile.' });
  }
}

module.exports = { register, login, getMe };
