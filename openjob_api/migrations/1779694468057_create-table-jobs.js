exports.up = (pgm) => {
  pgm.createTable('jobs', {
    id: { type: 'VARCHAR(50)', primaryKey: true },
    title: { type: 'VARCHAR(255)', notNull: true },
    description: { type: 'TEXT', notNull: true },
    company_id: { type: 'VARCHAR(50)', notNull: true },
    category_id: { type: 'VARCHAR(50)', notNull: true },
    location: { type: 'VARCHAR(255)' },
    salary: { type: 'VARCHAR(50)' },
    type: { type: 'VARCHAR(100)' }
  });
};

exports.down = (pgm) => {
  pgm.dropTable('jobs');
};