const express  = require('express');
const router   = express.Router();
const multer   = require('multer');
const path     = require('path');
const {
  getRentals, getRentalById,
  createRental, updateRental, deleteRental
} = require('../controllers/rentalsController');
const { authenticate, optionalAuth } = require('../middleware/auth');

// ── Multer config for photo uploads ───────────────────────────────────────
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, path.join(__dirname, '../uploads'));
  },
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, unique + path.extname(file.originalname));
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB max
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|webp/;
    if (allowed.test(path.extname(file.originalname).toLowerCase())) {
      cb(null, true);
    } else {
      cb(new Error('Only JPEG, PNG and WebP images allowed.'));
    }
  }
});

// Public routes — anyone can browse
router.get('/',    optionalAuth, getRentals);
router.get('/:id', optionalAuth, getRentalById);

// Protected routes — must be logged in
router.post('/',    authenticate, upload.single('photo'), createRental);
router.put('/:id',  authenticate, updateRental);
router.delete('/:id', authenticate, deleteRental);

module.exports = router;
