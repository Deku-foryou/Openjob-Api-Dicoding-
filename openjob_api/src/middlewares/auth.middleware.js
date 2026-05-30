const jwt = require("jsonwebtoken");

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.split(" ")[1]; // Ambil token dari "Bearer <token>"

  // Kalau token GAK ADA sama sekali, langsung tendang (401)
  if (!token) {
    return res.status(401).json({
      status: "failed", // Dicoding minta "failed"
      message: "Token tidak ditemukan atau Anda belum login",
    });
  }

  // Kalau token ADA, tapi palsu/expired, tendang juga (401)
  jwt.verify(token, process.env.ACCESS_TOKEN_KEY, (err, user) => {
    if (err) {
      return res.status(401).json({
        status: "failed",
        message: "Token tidak valid",
      });
    }
    
    // Kalau aman, izinkan masuk ke rute selanjutnya
    req.user = user;
    next();
  });
};

module.exports = authenticateToken;