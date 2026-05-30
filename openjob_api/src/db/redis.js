const redis = require('redis');

const host = process.env.REDIS_HOST;
const password = process.env.REDIS_PASSWORD;

const redisClient = redis.createClient({
  username: password ? 'default' : undefined,
  password: password,
  socket: {
    host: host,
    port: 6379,
    tls: password ? true : false 
  }
});

redisClient.on('error', (err) => console.log('Error Koneksi Redis:', err));

// Connect ke Redis
redisClient.connect()
  .then(() => console.log('✅ Berhasil connect ke Redis!'))
  .catch((err) => console.error('Gagal connect ke Redis:', err));

module.exports = redisClient;