const pool = require('./pool');

async function initDatabase() {
  console.log('🔧 Initialising database schema...');

  try {
    await pool.query(`

      -- ── USERS ──────────────────────────────────────────────────────────────
      CREATE TABLE IF NOT EXISTS users (
        id              SERIAL PRIMARY KEY,
        full_name       VARCHAR(255) NOT NULL,
        email           VARCHAR(255) UNIQUE NOT NULL,
        password_hash   VARCHAR(255) NOT NULL,
        phone           VARCHAR(20),
        role            VARCHAR(20) DEFAULT 'user',
        -- role: 'user' | 'host' | 'admin'
        id_verified     BOOLEAN DEFAULT FALSE,
        profile_img     VARCHAR(500),
        created_at      TIMESTAMP DEFAULT NOW(),
        updated_at      TIMESTAMP DEFAULT NOW()
      );

      -- ── RENTALS ────────────────────────────────────────────────────────────
      CREATE TABLE IF NOT EXISTS rentals (
        id              SERIAL PRIMARY KEY,
        host_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name            VARCHAR(255) NOT NULL,
        description     TEXT,
        city            VARCHAR(100) NOT NULL,
        county          VARCHAR(100),
        address         VARCHAR(500),
        lat             DECIMAL(10,7),
        lng             DECIMAL(10,7),
        price_per_night DECIMAL(10,2) NOT NULL,
        currency        VARCHAR(10) DEFAULT 'KES',
        max_guests      INTEGER NOT NULL DEFAULT 1,
        bedrooms        INTEGER DEFAULT 1,
        bathrooms       INTEGER DEFAULT 1,
        amenities       TEXT[],
        -- e.g. ARRAY['WiFi','Parking','Kitchen']
        active          BOOLEAN DEFAULT TRUE,
        created_at      TIMESTAMP DEFAULT NOW(),
        updated_at      TIMESTAMP DEFAULT NOW()
      );

      -- ── RENTAL PHOTOS ──────────────────────────────────────────────────────
      CREATE TABLE IF NOT EXISTS rental_photos (
        id          SERIAL PRIMARY KEY,
        rental_id   INTEGER NOT NULL REFERENCES rentals(id) ON DELETE CASCADE,
        url         VARCHAR(500) NOT NULL,
        is_cover    BOOLEAN DEFAULT FALSE,
        created_at  TIMESTAMP DEFAULT NOW()
      );

      -- ── BOOKINGS ───────────────────────────────────────────────────────────
      CREATE TABLE IF NOT EXISTS bookings (
        id              SERIAL PRIMARY KEY,
        rental_id       INTEGER NOT NULL REFERENCES rentals(id),
        guest_id        INTEGER NOT NULL REFERENCES users(id),
        check_in        DATE NOT NULL,
        check_out       DATE NOT NULL,
        guests          INTEGER NOT NULL DEFAULT 1,
        total_price     DECIMAL(10,2) NOT NULL,
        currency        VARCHAR(10) DEFAULT 'KES',
        status          VARCHAR(30) DEFAULT 'pending',
        -- 'pending' | 'confirmed' | 'cancelled' | 'completed'
        mpesa_ref       VARCHAR(100),
        -- M-Pesa transaction reference
        blockchain_tx   VARCHAR(100),
        -- optional on-chain transaction hash
        notes           TEXT,
        created_at      TIMESTAMP DEFAULT NOW(),
        updated_at      TIMESTAMP DEFAULT NOW()
      );

      -- ── BOOKED DAYS ────────────────────────────────────────────────────────
      -- One row per day per rental — prevents double booking
      CREATE TABLE IF NOT EXISTS booked_days (
        id          SERIAL PRIMARY KEY,
        rental_id   INTEGER NOT NULL REFERENCES rentals(id) ON DELETE CASCADE,
        booking_id  INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
        booked_date DATE NOT NULL,
        UNIQUE(rental_id, booked_date)
        -- Database enforces: same rental cannot have same day twice
      );

      -- ── REVIEWS ────────────────────────────────────────────────────────────
      CREATE TABLE IF NOT EXISTS reviews (
        id          SERIAL PRIMARY KEY,
        rental_id   INTEGER NOT NULL REFERENCES rentals(id) ON DELETE CASCADE,
        booking_id  INTEGER NOT NULL REFERENCES bookings(id),
        reviewer_id INTEGER NOT NULL REFERENCES users(id),
        rating      INTEGER CHECK (rating BETWEEN 1 AND 5),
        comment     TEXT,
        created_at  TIMESTAMP DEFAULT NOW(),
        UNIQUE(booking_id)
        -- One review per booking
      );

      -- ── INDEXES ────────────────────────────────────────────────────────────
      -- Speed up common queries
      CREATE INDEX IF NOT EXISTS idx_rentals_city
        ON rentals(city);
      CREATE INDEX IF NOT EXISTS idx_rentals_host
        ON rentals(host_id);
      CREATE INDEX IF NOT EXISTS idx_rentals_active
        ON rentals(active);
      CREATE INDEX IF NOT EXISTS idx_bookings_guest
        ON bookings(guest_id);
      CREATE INDEX IF NOT EXISTS idx_bookings_rental
        ON bookings(rental_id);
      CREATE INDEX IF NOT EXISTS idx_booked_days_rental
        ON booked_days(rental_id);
      CREATE INDEX IF NOT EXISTS idx_booked_days_date
        ON booked_days(booked_date);

    `);

    console.log('✅ Schema created successfully');
    console.log('   Tables: users, rentals, rental_photos, bookings, booked_days, reviews');
    console.log('   Indexes: city, host_id, guest_id, rental_id, booked_date');

  } catch (err) {
    console.error('❌ Schema creation failed:', err.message);
    throw err;
  } finally {
    await pool.end();
  }
}

initDatabase();
