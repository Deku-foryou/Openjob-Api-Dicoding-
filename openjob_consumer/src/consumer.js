require('dotenv').config();
const amqp = require('amqplib');
const nodemailer = require('nodemailer');
const { Pool } = require('pg');

// Setup DB
const pool = new Pool({
  user: process.env.PGUSER,
  host: process.env.PGHOST,
  database: process.env.PGDATABASE,
  password: process.env.PGPASSWORD,
  port: process.env.PGPORT,
});

// Setup Nodemailer
const transporter = nodemailer.createTransport({
  host: process.env.MAIL_HOST,
  port: process.env.MAIL_PORT,
  auth: {
    user: process.env.MAIL_USER,
    pass: process.env.MAIL_PASSWORD,
  },
});

const init = async () => {
  try {
    const amqpUrl = `amqp://${process.env.RABBITMQ_USER}:${process.env.RABBITMQ_PASSWORD}@${process.env.RABBITMQ_HOST}:${process.env.RABBITMQ_PORT}`;
    const connection = await amqp.connect(amqpUrl);
    const channel = await connection.createChannel();
    const queue = 'antrian_final';

    await channel.assertQueue(queue, { durable: true });
    console.log(`[x] Menunggu pesan di queue: ${queue}`);

    channel.consume(queue, async (msg) => {
      if (msg !== null) {
        const payload = JSON.parse(msg.content.toString());
        const applicationId = payload.applicationId;
        console.log(`[x] Menerima lamaran: ${applicationId}`);

        try {
          // QUERY MENGAMBIL DATA PELAMAR & EMAIL PEMILIK PEKERJAAN
        const query = `
            SELECT 
              app.id AS application_id,
              pelamar.fullname AS pelamar_name,
              pelamar.email AS pelamar_email,
              (SELECT email FROM users WHERE id != app.user_id LIMIT 1) AS owner_email
            FROM applications app
            JOIN users pelamar ON app.user_id = pelamar.id
            WHERE app.id = $1
          `;
          const result = await pool.query(query, [applicationId]);

          if (result.rows.length > 0) {
            const data = result.rows[0];
            
            const mailOptions = {
              from: '"OpenJob System" <noreply@openjob.com>',
              to: data.owner_email,
              subject: 'Pemberitahuan Lamaran Baru',
              text: `Halo,\n\nAda kandidat baru yang melamar pekerjaan Anda:\n\nNama Pelamar: ${data.pelamar_name}\nEmail Pelamar: ${data.pelamar_email}\nTanggal Lamaran: ${new Date().toLocaleString()}\n\nSilakan cek dashboard Anda.\n\nTerima kasih.`
            };

            await transporter.sendMail(mailOptions);
            console.log(`[x] Email berhasil dikirim ke job owner: ${data.owner_email}`);
          }
          
          channel.ack(msg); 
        } catch (error) {
          console.error("Gagal memproses pesan atau mengirim email:", error);
          channel.nack(msg);
        }
      }
    });
  } catch (error) {
    console.error("RabbitMQ Connection Error:", error);
  }
};

init();