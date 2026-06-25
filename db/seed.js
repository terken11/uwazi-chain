const pool = require('./pool');
const bcrypt = require('bcrypt');

async function seed() {
  console.log('🌱 Seeding database with sample data...');

  try {
    // ── Users ────────────────────────────────────────────────────────────────
    const password = await bcrypt.hash('password123', 12);

    await pool.query(`
      INSERT INTO users (full_name, email, password_hash, phone, role)
      VALUES
        ('Amina Wanjiku',   'amina@test.com',   '${password}', '0712345678', 'host'),
        ('Brian Otieno',    'brian@test.com',   '${password}', '0723456789', 'host'),
        ('Cynthia Achieng', 'cynthia@test.com', '${password}', '0734567890', 'user'),
        ('David Mwangi',    'david@test.com',   '${password}', '0745678901', 'user'),
        ('Admin User',      'admin@uwazi.co.ke','${password}', '0700000000', 'admin')
      ON CONFLICT (email) DO NOTHING;
    `);
    console.log('   ✓ Users seeded');

    // ── Rentals ──────────────────────────────────────────────────────────────
    await pool.query(`
      INSERT INTO rentals
        (host_id, name, description, city, county, address,
         lat, lng, price_per_night, max_guests, bedrooms, bathrooms, amenities)
      VALUES
        (1, 'Westlands Garden Apartment',
         'Modern 2-bedroom apartment in the heart of Westlands. Walking distance to Sarit Centre. Fast WiFi, fully equipped kitchen, 24hr security.',
         'Nairobi', 'Nairobi', 'Westlands, Nairobi',
         -1.2641, 36.8027, 4500, 4, 2, 2,
         ARRAY['WiFi','Kitchen','Parking','Security','Hot Water']),

        (1, 'Karen Cottage with Garden',
         'Peaceful 3-bedroom cottage in Karen. Large garden, perfect for families. Near Karen Blixen Museum and Hardy Golf Club.',
         'Nairobi', 'Nairobi', 'Karen, Nairobi',
         -1.3182, 36.6998, 7500, 6, 3, 2,
         ARRAY['WiFi','Kitchen','Parking','Garden','Security','TV']),

        (2, 'Nyali Beach Studio',
         'Cozy studio 5 minutes from Nyali Beach. Perfect for couples. Rooftop pool access, sea breeze all day.',
         'Mombasa', 'Mombasa', 'Nyali, Mombasa',
         -4.0297, 39.7242, 3500, 2, 1, 1,
         ARRAY['WiFi','Pool','AC','Kitchen','Beach Access']),

        (2, 'Kisumu Lakeside Loft',
         'Stunning loft apartment with direct views of Lake Victoria. 10 mins from Kisumu CBD. Rooftop terrace.',
         'Kisumu', 'Kisumu', 'Milimani, Kisumu',
         -0.0917, 34.7680, 3000, 4, 2, 1,
         ARRAY['WiFi','Kitchen','Lake View','Rooftop','Parking']),

        (1, 'Nakuru Town Centre Studio',
         'Clean modern studio in Nakuru CBD. Ideal for business travellers. Near Lake Nakuru National Park.',
         'Nakuru', 'Nakuru', 'Section 58, Nakuru',
         -0.3031, 36.0800, 2500, 2, 1, 1,
         ARRAY['WiFi','Kitchen','TV','Hot Water'])
      ON CONFLICT DO NOTHING;
    `);
    console.log('   ✓ Rentals seeded (Nairobi, Mombasa, Kisumu, Nakuru)');

    // ── Photos ───────────────────────────────────────────────────────────────
    await pool.query(`
      INSERT INTO rental_photos (rental_id, url, is_cover)
      VALUES
        (1, 'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?w=800', true),
        (2, 'https://images.unsplash.com/photo-1564013799919-ab600027ffc6?w=800', true),
        (3, 'https://images.unsplash.com/photo-1520250497591-112f2f40a3f4?w=800', true),
        (4, 'https://images.unsplash.com/photo-1495433324511-bf8e92934d90?w=800', true),
        (5, 'https://images.unsplash.com/photo-1512918728675-ed5a9ecdebfd?w=800', true)
      ON CONFLICT DO NOTHING;
    `);
    console.log('   ✓ Photos seeded');

    console.log('\n✅ Seed complete!');
    console.log('   Test accounts (all password: password123):');
    console.log('   Host:  amina@test.com  /  brian@test.com');
    console.log('   Guest: cynthia@test.com / david@test.com');
    console.log('   Admin: admin@uwazi.co.ke');

  } catch (err) {
    console.error('❌ Seed failed:', err.message);
    throw err;
  } finally {
    await pool.end();
  }
}

seed();
