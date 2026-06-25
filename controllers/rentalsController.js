const pool = require('../db/pool');

// ── GET /api/rentals ───────────────────────────────────────────────────────
// Query params: city, guests, checkIn, checkOut, minPrice, maxPrice
async function getRentals(req, res) {
  const { city, guests, checkIn, checkOut, minPrice, maxPrice } = req.query;

  try {
    let query = `
      SELECT
        r.*,
        u.full_name  AS host_name,
        u.profile_img AS host_img,
        p.url        AS cover_photo,
        COALESCE(AVG(rv.rating), 0) AS avg_rating,
        COUNT(rv.id) AS review_count
      FROM  rentals r
      JOIN  users u       ON r.host_id  = u.id
      LEFT JOIN rental_photos p ON p.rental_id = r.id AND p.is_cover = TRUE
      LEFT JOIN reviews rv ON rv.rental_id = r.id
      WHERE r.active = TRUE
    `;

    const params = [];
    let   p      = 1;

    // Filter by city (case-insensitive)
    if (city) {
      query += ` AND LOWER(r.city) LIKE LOWER($${p++})`;
      params.push(`%${city}%`);
    }

    // Filter by guest capacity
    if (guests) {
      query += ` AND r.max_guests >= $${p++}`;
      params.push(parseInt(guests));
    }

    // Filter by price range
    if (minPrice) {
      query += ` AND r.price_per_night >= $${p++}`;
      params.push(parseFloat(minPrice));
    }
    if (maxPrice) {
      query += ` AND r.price_per_night <= $${p++}`;
      params.push(parseFloat(maxPrice));
    }

    // Exclude rentals with any booked day in the requested range
    // This is the availability filter
    if (checkIn && checkOut) {
      query += `
        AND r.id NOT IN (
          SELECT DISTINCT rental_id
          FROM   booked_days
          WHERE  booked_date >= $${p++}
          AND    booked_date <  $${p++}
        )
      `;
      params.push(checkIn, checkOut);
    }

    query += `
      GROUP BY r.id, u.full_name, u.profile_img, p.url
      ORDER BY r.created_at DESC
    `;

    const result = await pool.query(query, params);
    res.json({ rentals: result.rows, total: result.rows.length });

  } catch (err) {
    console.error('getRentals error:', err);
    res.status(500).json({ error: 'Failed to fetch rentals.' });
  }
}

// ── GET /api/rentals/:id ───────────────────────────────────────────────────
async function getRentalById(req, res) {
  const { id } = req.params;

  try {
    // Get rental with host info
    const rentalResult = await pool.query(
      `SELECT r.*,
              u.full_name  AS host_name,
              u.profile_img AS host_img,
              u.created_at AS host_since
       FROM  rentals r
       JOIN  users   u ON r.host_id = u.id
       WHERE r.id = $1 AND r.active = TRUE`,
      [id]
    );

    if (rentalResult.rows.length === 0) {
      return res.status(404).json({ error: 'Rental not found.' });
    }

    // Get all photos
    const photosResult = await pool.query(
      'SELECT * FROM rental_photos WHERE rental_id = $1 ORDER BY is_cover DESC',
      [id]
    );

    // Get booked days for calendar display
    const bookedResult = await pool.query(
      `SELECT booked_date FROM booked_days
       WHERE  rental_id = $1
       AND    booked_date >= CURRENT_DATE
       ORDER  BY booked_date`,
      [id]
    );

    // Get reviews
    const reviewsResult = await pool.query(
      `SELECT rv.*, u.full_name, u.profile_img
       FROM   reviews  rv
       JOIN   users    u  ON rv.reviewer_id = u.id
       WHERE  rv.rental_id = $1
       ORDER  BY rv.created_at DESC
       LIMIT  10`,
      [id]
    );

    const rental = rentalResult.rows[0];
    rental.photos     = photosResult.rows;
    rental.booked_days = bookedResult.rows.map(r =>
      r.booked_date.toISOString().slice(0, 10)
    );
    rental.reviews    = reviewsResult.rows;

    res.json({ rental });

  } catch (err) {
    console.error('getRentalById error:', err);
    res.status(500).json({ error: 'Failed to fetch rental.' });
  }
}

// ── POST /api/rentals ──────────────────────────────────────────────────────
async function createRental(req, res) {
  const {
    name, description, city, county, address,
    lat, lng, price_per_night, max_guests,
    bedrooms, bathrooms, amenities
  } = req.body;

  if (!name || !city || !price_per_night || !max_guests) {
    return res.status(400).json({
      error: 'Name, city, price per night and max guests are required.'
    });
  }

  try {
    const result = await pool.query(
      `INSERT INTO rentals
         (host_id, name, description, city, county, address,
          lat, lng, price_per_night, max_guests,
          bedrooms, bathrooms, amenities)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING *`,
      [
        req.user.userId,
        name.trim(), description || '',
        city.trim(), county || '', address || '',
        lat || null, lng || null,
        parseFloat(price_per_night),
        parseInt(max_guests),
        parseInt(bedrooms) || 1,
        parseInt(bathrooms) || 1,
        amenities || []
      ]
    );

    // Handle photo upload if provided
    if (req.file) {
      const photoUrl = `/uploads/${req.file.filename}`;
      await pool.query(
        'INSERT INTO rental_photos (rental_id, url, is_cover) VALUES ($1,$2,TRUE)',
        [result.rows[0].id, photoUrl]
      );
    }

    // Update user role to host if not already
    await pool.query(
      `UPDATE users SET role = 'host'
       WHERE id = $1 AND role = 'user'`,
      [req.user.userId]
    );

    res.status(201).json({
      message: 'Property listed successfully!',
      rental: result.rows[0]
    });

  } catch (err) {
    console.error('createRental error:', err);
    res.status(500).json({ error: 'Failed to create listing.' });
  }
}

// ── PUT /api/rentals/:id ───────────────────────────────────────────────────
async function updateRental(req, res) {
  const { id } = req.params;

  try {
    // Verify ownership
    const check = await pool.query(
      'SELECT host_id FROM rentals WHERE id = $1', [id]
    );
    if (!check.rows[0]) {
      return res.status(404).json({ error: 'Rental not found.' });
    }
    if (check.rows[0].host_id !== req.user.userId && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not your listing.' });
    }

    const {
      name, description, city, county, address,
      price_per_night, max_guests, bedrooms,
      bathrooms, amenities, active
    } = req.body;

    const result = await pool.query(
      `UPDATE rentals SET
         name            = COALESCE($1, name),
         description     = COALESCE($2, description),
         city            = COALESCE($3, city),
         county          = COALESCE($4, county),
         address         = COALESCE($5, address),
         price_per_night = COALESCE($6, price_per_night),
         max_guests      = COALESCE($7, max_guests),
         bedrooms        = COALESCE($8, bedrooms),
         bathrooms       = COALESCE($9, bathrooms),
         amenities       = COALESCE($10, amenities),
         active          = COALESCE($11, active),
         updated_at      = NOW()
       WHERE id = $12
       RETURNING *`,
      [name, description, city, county, address,
       price_per_night, max_guests, bedrooms,
       bathrooms, amenities, active, id]
    );

    res.json({ message: 'Listing updated.', rental: result.rows[0] });

  } catch (err) {
    console.error('updateRental error:', err);
    res.status(500).json({ error: 'Failed to update listing.' });
  }
}

// ── DELETE /api/rentals/:id ────────────────────────────────────────────────
async function deleteRental(req, res) {
  const { id } = req.params;

  try {
    const check = await pool.query(
      'SELECT host_id FROM rentals WHERE id = $1', [id]
    );
    if (!check.rows[0]) {
      return res.status(404).json({ error: 'Rental not found.' });
    }
    if (check.rows[0].host_id !== req.user.userId && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not your listing.' });
    }

    // Soft delete — set active = false, keep data
    await pool.query(
      'UPDATE rentals SET active = FALSE, updated_at = NOW() WHERE id = $1', [id]
    );

    res.json({ message: 'Listing deactivated.' });

  } catch (err) {
    console.error('deleteRental error:', err);
    res.status(500).json({ error: 'Failed to deactivate listing.' });
  }
}

module.exports = {
  getRentals, getRentalById, createRental, updateRental, deleteRental
};
