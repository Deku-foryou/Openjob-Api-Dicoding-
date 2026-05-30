exports.up = (pgm) => {
  // Nambah 3 kolom di companies
  pgm.addColumn('companies', {
    location: { type: 'text' },
    website: { type: 'text' },
    user_id: { type: 'VARCHAR(50)' }
  });

  // Nambah 2 kolom di categories dengan nilai default
  pgm.addColumn('categories', {
    created_at: {
      type: 'TEXT',
      notNull: true,
      default: new Date().toISOString(), // Kasih tanggal hari ini buat data lama
    },
    updated_at: {
      type: 'TEXT',
      notNull: true,
      default: new Date().toISOString(),
    }
  });
};

exports.down = (pgm) => {
  pgm.dropColumn('companies', ['location', 'website', 'user_id']);
  pgm.dropColumn('categories', ['created_at', 'updated_at']);
};