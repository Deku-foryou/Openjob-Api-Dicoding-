exports.up = (pgm) => {
  pgm.createTable('documents', {
    id: {
      type: 'VARCHAR(50)',
      primaryKey: true,
    },
    user_id: { // INI YANG KEMARIN KELUPAAN DAN BIKIN ERROR
      type: 'VARCHAR(50)',
      notNull: true,
    },
    filename: {
      type: 'TEXT',
      notNull: true,
    },
    path: {
      type: 'TEXT',
      notNull: true,
    }
  });
};

exports.down = (pgm) => {
  pgm.dropTable('documents');
};