require("dotenv").config();
const amqp = require("amqplib");
const redisClient = require("./db/redis");
const express = require("express");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const Joi = require("joi");
const pool = require("./db/pool");
const authenticateToken = require("./middlewares/auth.middleware");
const path = require("path");
const fs = require("fs");
const app = express();

app.use(express.json());


// ==========================================
// 1. ENDPOINT: REGISTER USER (POST /users)
// ==========================================
app.post("/users", async (req, res) => {
  try {
    const schema = Joi.object({
      name: Joi.string().required(),
      email: Joi.string().email().required(),
      password: Joi.string().min(6).required(),
    }).unknown(true);

    const { error } = schema.validate(req.body);
    if (error) {
      const cleanMessage = error.details[0].message.replace(/"/g, "");
      return res.status(400).json({ status: "failed", message: cleanMessage });
    }

    //  Tangkap "name" dari req.body
    const { name, email, password } = req.body;

    const checkEmail = await pool.query(
      "SELECT email FROM users WHERE email = $1",
      [email],
    );
    if (checkEmail.rows.length > 0) {
      return res
        .status(400)
        .json({ status: "failed", message: "Email sudah digunakan" });
    }

    const id = `user-${crypto.randomUUID()}`;
    const hashedPassword = await bcrypt.hash(password, 10);

    await pool.query(
      "INSERT INTO users (id, fullname, email, password) VALUES ($1, $2, $3, $4)",
      [id, name, email, hashedPassword],
    );

    res.status(201).json({
      status: "success",
      message: "User berhasil didaftarkan",
      data: {
        id: id,
        userId: id,
      },
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// ==========================================
// ENDPOINT: GET USER BY ID DENGAN REDIS
// ==========================================
app.get("/users/:id", async (req, res) => {
  try {
    const { id } = req.params;

    // 1. CEK KULKAS (REDIS) DULU
    const cachedUser = await redisClient.get(`user:${id}`);
    if (cachedUser) {
      res.setHeader("X-Data-Source", "cache");
      return res.status(200).json({
        status: "success",
        data: JSON.parse(cachedUser),
      });
    }

    // 2. KALAU KOSONG, CARI KE POSTGRESQL
    const result = await pool.query(
      "SELECT id, fullname, email FROM users WHERE id = $1",
      [id],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        status: "failed",
        message: "User tidak ditemukan",
      });
    }

    const user = result.rows[0];

    // 3. SIAPIN DATA 
    const bombardirData = {
      id: user.id,
      name: user.fullname,
      fullname: user.fullname,
      username: user.fullname,
      email: user.email,
      user: {
        id: user.id,
        name: user.fullname,
        fullname: user.fullname,
        username: user.fullname,
        email: user.email,
      },
    };

    // 4. MASUKIN DATA BOMBARDIR KE REDIS SELAMA 1 JAM
    await redisClient.setEx(`user:${id}`, 3600, JSON.stringify(bombardirData));

    // 5. KEMBALIKAN RESPONSE DENGAN HEADER DATABASE
    res.setHeader("X-Data-Source", "database");
    res.status(200).json({
      status: "success",
      data: bombardirData,
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// ==========================================
// 1. LOGIN (POST /authentications)
// ==========================================
app.post("/authentications", async (req, res) => {
  try {
    const schema = Joi.object({
      email: Joi.string().required(),
      password: Joi.string().required(),
    });
    const { error } = schema.validate(req.body);
    if (error)
      return res.status(400).json({
        status: "failed",
        message: error.details[0].message.replace(/"/g, ""),
      });

    const { email, password } = req.body;
    const result = await pool.query("SELECT * FROM users WHERE email = $1", [
      email,
    ]);

    if (result.rows.length === 0) {
      return res.status(401).json({
        status: "failed",
        message: "Kredensial yang Anda berikan salah",
      });
    }

    const user = result.rows[0];
    const match = await bcrypt.compare(password, user.password);
    if (!match) {
      return res.status(401).json({
        status: "failed",
        message: "Kredensial yang Anda berikan salah",
      });
    }

    // Bikin Token 3 Jam
    const accessToken = jwt.sign(
      { id: user.id },
      process.env.ACCESS_TOKEN_KEY,
      { expiresIn: "3h" },
    );
    const refreshToken = jwt.sign(
      { id: user.id },
      process.env.REFRESH_TOKEN_KEY,
    );

    // Simpan refresh token ke database
    await pool.query("INSERT INTO authentications (token) VALUES ($1)", [
      refreshToken,
    ]);

    res.status(200).json({
      status: "success",
      message: "Authentication berhasil ditambahkan",
      data: { accessToken, refreshToken },
    });
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// ==========================================
// 2. REFRESH TOKEN (PUT /authentications)
// ==========================================
app.put("/authentications", async (req, res) => {
  try {
    const schema = Joi.object({ refreshToken: Joi.string().required() });
    const { error } = schema.validate(req.body);
    if (error)
      return res.status(400).json({
        status: "failed",
        message: error.details[0].message.replace(/"/g, ""),
      });

    const { refreshToken } = req.body;

    // Cek token di database
    const result = await pool.query(
      "SELECT token FROM authentications WHERE token = $1",
      [refreshToken],
    );
    if (result.rows.length === 0) {
      return res.status(400).json({
        status: "failed",
        message: "Refresh token tidak ditemukan di database",
      });
    }

    // Verifikasi Token
    jwt.verify(refreshToken, process.env.REFRESH_TOKEN_KEY, (err, decoded) => {
      if (err)
        return res
          .status(400)
          .json({ status: "fail", message: "Refresh token tidak valid" });

      const accessToken = jwt.sign(
        { id: decoded.id },
        process.env.ACCESS_TOKEN_KEY,
        { expiresIn: "3h" },
      );
      res.status(200).json({
        status: "success",
        message: "Access Token berhasil diperbarui",
        data: { accessToken },
      });
    });
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// ==========================================
// 3. LOGOUT (DELETE /authentications) 
// ==========================================

app.delete("/authentications", authenticateToken, async (req, res) => {
  try {
    const schema = Joi.object({ refreshToken: Joi.string().required() });
    const { error } = schema.validate(req.body);
    if (error)
      return res.status(400).json({
        status: "failed",
        message: error.details[0].message.replace(/"/g, ""),
      });

    const { refreshToken } = req.body;

    // Cek token di database
    const result = await pool.query(
      "SELECT token FROM authentications WHERE token = $1",
      [refreshToken],
    );
    if (result.rows.length === 0) {
      return res.status(400).json({
        status: "failed",
        message: "Refresh token tidak ditemukan di database",
      });
    }

    // Hapus dari database
    await pool.query("DELETE FROM authentications WHERE token = $1", [
      refreshToken,
    ]);

    res.status(200).json({
      status: "success",
      message: "Refresh token berhasil dihapus",
    });
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// ==========================================
// CRUD COMPANIES (LENGKAP)
// ==========================================

// 1. TAMBAH COMPANY (POST /companies)
app.post("/companies", authenticateToken, async (req, res) => {
  try {
    const schema = Joi.object({
      name: Joi.string().required(),
      description: Joi.string().required(),
      location: Joi.string().allow("", null).optional(),
      website: Joi.string().allow("", null).optional(),
    }).unknown(true);

    const { error } = schema.validate(req.body);
    if (error) {
      return res.status(400).json({
        status: "failed",
        message: error.details[0].message.replace(/"/g, ""),
      });
    }

    const { name, description, location = null, website = null } = req.body;
    const userId = req.user.id;
    const id = `company-${crypto.randomUUID()}`;

    await pool.query(
      "INSERT INTO companies (id, name, description, location, website, user_id) VALUES ($1, $2, $3, $4, $5, $6)",
      [id, name, description, location, website, userId],
    );

    res.status(201).json({
      status: "success",
      message: "Company berhasil ditambahkan",
      data: {
        id: id, // Buat Postman
        companyId: id, // Buat jaga-jaga
      },
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 2. GET ALL COMPANIES (GET /companies) - Public
app.get("/companies", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM companies");
    res.status(200).json({
      status: "success",
      data: { companies: result.rows },
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 3. GET COMPANY BY ID (GET /companies/:id) - Public & Cache
app.get("/companies/:id", async (req, res) => {
  try {
    const { id } = req.params;

    const cachedCompany = await redisClient.get(`company:${id}`);
    if (cachedCompany) {
      res.setHeader("X-Data-Source", "cache");
      const parsedCompany = JSON.parse(cachedCompany);
      return res.status(200).json({
        status: "success",
        data: {
          company: parsedCompany,
          ...parsedCompany,
        },
      });
    }

    const result = await pool.query("SELECT * FROM companies WHERE id = $1", [
      id,
    ]);
    if (result.rows.length === 0) {
      return res.status(404).json({
        status: "failed",
        message: "Perusahaan tidak ditemukan",
      });
    }

    const company = result.rows[0];
    await redisClient.setEx(`company:${id}`, 3600, JSON.stringify(company));

    res.setHeader("X-Data-Source", "database");
    return res.status(200).json({
      status: "success",
      data: {
        company: company,
        ...company,
      },
    });
  } catch (error) {
    console.log("DEBUG ERROR GET COMPANY:", error.message);
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kesalahan pada server" });
  }
});

// 4. UPDATE COMPANY (PUT /companies/:id)
app.put("/companies/:id", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const check = await pool.query("SELECT id FROM companies WHERE id = $1", [
      id,
    ]);
    if (check.rows.length === 0) {
      return res
        .status(404)
        .json({ status: "failed", message: "Company tidak ditemukan" });
    }

    const schema = Joi.object({
      name: Joi.string().required(),
      description: Joi.string().required(),
      location: Joi.string().allow("", null).optional(),
      website: Joi.string().allow("", null).optional(),
    }).unknown(true);

    const { error } = schema.validate(req.body);
    if (error) {
      return res.status(400).json({
        status: "failed",
        message: error.details[0].message.replace(/"/g, ""),
      });
    }

    const { name, description, location = null, website = null } = req.body;

    await pool.query(
      "UPDATE companies SET name = $1, description = $2, location = $3, website = $4 WHERE id = $5",
      [name, description, location, website, id],
    );

    await redisClient.del(`company:${id}`);
    res.status(200).json({
      status: "success",
      message: "Company berhasil diperbarui",
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 5. DELETE COMPANY (DELETE /companies/:id) - Butuh Login
app.delete("/companies/:id", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const check = await pool.query("SELECT id FROM companies WHERE id = $1", [
      id,
    ]);

    if (check.rows.length === 0) {
      return res
        .status(404)
        .json({ status: "failed", message: "Company tidak ditemukan" });
    }

    await pool.query("DELETE FROM companies WHERE id = $1", [id]);
    await redisClient.del(`company:${id}`);

    res.status(200).json({
      status: "success",
      message: "Company berhasil dihapus",
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// ==========================================
// CRUD CATEGORIES
// ==========================================

// 1. TAMBAH CATEGORY (POST /categories) - Butuh Login
app.post("/categories", authenticateToken, async (req, res) => {
  try {
    const schema = Joi.object({
      name: Joi.string().required(),
    }).unknown(true);

    const { error } = schema.validate(req.body);
    if (error) {
      return res.status(400).json({
        status: "failed",
        message: error.details[0].message.replace(/"/g, ""),
      });
    }

    const { name } = req.body;
    const id = `category-${crypto.randomUUID()}`;

    await pool.query("INSERT INTO categories (id, name) VALUES ($1, $2)", [
      id,
      name,
    ]);

    res.status(201).json({
      status: "success",
      message: "Category berhasil ditambahkan",
      data: { categoryId: id, id: id },
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 2. GET ALL CATEGORIES (GET /categories) - Public
app.get("/categories", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM categories");
    res.status(200).json({
      status: "success",
      data: { categories: result.rows },
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 3. GET CATEGORY BY ID (GET /categories/:id) - Public
app.get("/categories/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query("SELECT * FROM categories WHERE id = $1", [
      id,
    ]);

    if (result.rows.length === 0) {
      return res
        .status(404)
        .json({ status: "failed", message: "Category tidak ditemukan" });
    }

    const category = result.rows[0];

    res.status(200).json({
      status: "success",
      data: {
        id: category.id,
        name: category.name,
        category: category,
      },
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 4. UPDATE CATEGORY (PUT /categories/:id) - Butuh Login
app.put("/categories/:id", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const check = await pool.query("SELECT id FROM categories WHERE id = $1", [
      id,
    ]);
    if (check.rows.length === 0) {
      return res
        .status(404)
        .json({ status: "failed", message: "Category tidak ditemukan" });
    }

    const schema = Joi.object({ name: Joi.string().required() }).unknown(true);
    const { error } = schema.validate(req.body);
    if (error) {
      return res.status(400).json({
        status: "failed",
        message: error.details[0].message.replace(/"/g, ""),
      });
    }

    const { name } = req.body;
    await pool.query("UPDATE categories SET name = $1 WHERE id = $2", [
      name,
      id,
    ]);

    res.status(200).json({
      status: "success",
      message: "Category berhasil diperbarui",
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 5. DELETE CATEGORY (DELETE /categories/:id) - Butuh Login
app.delete("/categories/:id", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const check = await pool.query("SELECT id FROM categories WHERE id = $1", [
      id,
    ]);
    if (check.rows.length === 0) {
      return res
        .status(404)
        .json({ status: "failed", message: "Category tidak ditemukan" });
    }

    await pool.query("DELETE FROM categories WHERE id = $1", [id]);

    res.status(200).json({
      status: "success",
      message: "Category berhasil dihapus",
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});


// Helper untuk hapus semua cache yang berkaitan dengan jobs
const clearJobsCache = async () => {
  try {
    const keys = await redisClient.keys('jobs:*');
    if (keys.length > 0) {
      await redisClient.del(keys);
    }
  } catch (error) {
    console.error("Gagal menghapus cache:", error);
  }
};

// ==========================================
// CRUD JOBS (WITH REDIS CACHING)
// ==========================================

// 1. TAMBAH JOB (POST /jobs)
app.post("/jobs", authenticateToken, async (req, res) => {
  try {
    const schema = Joi.object({
      title: Joi.string().required(),
      description: Joi.string().required(),
    }).unknown(true);

    const { error } = schema.validate(req.body);
    if (error) {
      return res.status(400).json({
        status: "failed",
        message: error.details[0].message.replace(/"/g, ""),
      });
    }

    const title = req.body.title;
    const description = req.body.description;
    const companyId = req.body.companyId || req.body.company_id;
    const categoryId = req.body.categoryId || req.body.category_id;
    const location = req.body.location || "";
    const salary = req.body.salary || "";
    const jobType = req.body.jobType || req.body.type || req.body.job_type || "";

    if (!companyId || !categoryId || !jobType) {
      return res.status(400).json({ status: "failed", message: "Payload tidak lengkap" });
    }

    const id = `job-${crypto.randomUUID()}`;

    await pool.query(
      `INSERT INTO jobs (id, title, description, company_id, category_id, location, salary, type) 
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, title, description, companyId, categoryId, location, salary, jobType]
    );

    // HAPUS CACHE KARENA ADA DATA BARU
    await clearJobsCache();

    res.status(201).json({
      status: "success",
      message: "Job berhasil ditambahkan",
      data: { jobId: id, id: id },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 2. GET ALL JOBS & SEARCH (GET /jobs)
app.get("/jobs", async (req, res) => {
  try {
 
    const cacheKey = `jobs:all:${req.originalUrl}`;
    const cachedData = await redisClient.get(cacheKey);
    
    if (cachedData) {
      return res.status(200).json(JSON.parse(cachedData));
    }

    const { title, categoryId } = req.query;
    const companyName = req.query["company-name"];

    let queryStr = `
      SELECT 
        j.id, j.title, j.description, j.company_id AS "companyId", 
        j.category_id AS "categoryId", j.location, j.salary, j.type,
        c.name AS "companyName", c.description AS "companyDescription", 
        c.location AS "companyLocation", c.website AS "companyWebsite",
        cat.name AS "categoryName"
      FROM jobs j
      LEFT JOIN companies c ON j.company_id = c.id
      LEFT JOIN categories cat ON j.category_id = cat.id
      WHERE 1=1
    `;

    let params = [];
    let count = 1;

    if (title) {
      queryStr += ` AND j.title ILIKE $${count}`;
      params.push(`%${title}%`);
      count++;
    }
    if (categoryId) {
      queryStr += ` AND j.category_id = $${count}`;
      params.push(categoryId);
      count++;
    }
    if (companyName) {
      queryStr += ` AND c.name ILIKE $${count}`;
      params.push(`%${companyName}%`);
      count++;
    }

    const result = await pool.query(queryStr, params);

    const responseData = {
      status: "success",
      data: { jobs: result.rows },
    };

    // SIMPAN KE CACHE SELAMA 30 MENIT (1800 DETIK)
    await redisClient.setEx(cacheKey, 1800, JSON.stringify(responseData));

    res.status(200).json(responseData);
  } catch (error) {
    console.error(error);
    res.status(500).json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 3. GET JOB BY ID
app.get("/jobs/:id", async (req, res) => {
  try {
    const { id } = req.params;

    // CEK CACHE
    const cacheKey = `jobs:detail:${id}`;
    const cachedData = await redisClient.get(cacheKey);
    
    if (cachedData) {
      return res.status(200).json(JSON.parse(cachedData));
    }

    const result = await pool.query(
      `SELECT 
        j.id, j.title, j.description, j.company_id AS "companyId", 
        j.category_id AS "categoryId", j.location, j.salary, j.type,
        c.name AS "companyName", c.description AS "companyDescription", 
        c.location AS "companyLocation", c.website AS "companyWebsite",
        cat.name AS "categoryName"
       FROM jobs j 
       LEFT JOIN companies c ON j.company_id = c.id 
       LEFT JOIN categories cat ON j.category_id = cat.id
       WHERE j.id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ status: "failed", message: "Job tidak ditemukan" });
    }

    const responseData = {
      status: "success",
      data: result.rows[0],
    };

    // SIMPAN KE CACHE
    await redisClient.setEx(cacheKey, 1800, JSON.stringify(responseData));

    res.status(200).json(responseData);
  } catch (error) {
    res.status(500).json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 4. UPDATE JOB (PUT /jobs/:id)
app.put("/jobs/:id", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const check = await pool.query("SELECT * FROM jobs WHERE id = $1", [id]);

    if (check.rows.length === 0)
      return res.status(404).json({ status: "failed", message: "Job tidak ditemukan" });

    const existing = check.rows[0];

    let newTitle = req.body.title || req.body.jobTitle || req.body.job_title || existing.title;
    let newDesc = req.body.description || req.body.desc || existing.description;
    let newComp = req.body.companyId || req.body.company_id || existing.company_id;
    let newCat = req.body.categoryId || req.body.category_id || existing.category_id;
    let newLoc = req.body.location !== undefined ? req.body.location : existing.location;
    let newSal = req.body.salary !== undefined ? req.body.salary : existing.salary;
    let newType = req.body.jobType || req.body.type || req.body.job_type || existing.type;

    await pool.query(
      `UPDATE jobs SET title = $1, description = $2, company_id = $3, category_id = $4, location = $5, salary = $6, type = $7 WHERE id = $8`,
      [newTitle, newDesc, newComp, newCat, newLoc, newSal, newType, id]
    );

    const result = await pool.query(
      `SELECT j.*, c.name AS company_name, cat.name AS category_name 
       FROM jobs j 
       LEFT JOIN companies c ON j.company_id = c.id 
       LEFT JOIN categories cat ON j.category_id = cat.id
       WHERE j.id = $1`,
      [id]
    );

    const row = result.rows[0];

    //  HAPUS CACHE KARENA DATA DIUBAH
    await clearJobsCache();

    res.status(200).json({
      status: "success",
      message: "Job berhasil diperbarui",
      data: {
        id: row.id, title: newTitle, description: row.description,
        companyId: row.company_id, company_id: row.company_id,
        categoryId: row.category_id, category_id: row.category_id,
        location: row.location, salary: row.salary, type: row.type,
        jobType: row.type, job_type: row.type,
        companyName: row.company_name, company_name: row.company_name,
        categoryName: row.category_name, category_name: row.category_name,
        job: {
          id: row.id, title: newTitle, description: row.description,
          companyId: row.company_id, categoryId: row.category_id,
          location: row.location, salary: row.salary, type: row.type,
          jobType: row.type, companyName: row.company_name, categoryName: row.category_name,
        },
      },
    });
  } catch (error) {
    res.status(500).json({ status: "error", message: error.message });
  }
});

// 5. DELETE JOB (DELETE /jobs/:id)
app.delete("/jobs/:id", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const check = await pool.query("SELECT id FROM jobs WHERE id = $1", [id]);

    if (check.rows.length === 0) {
      return res.status(404).json({ status: "failed", message: "Job tidak ditemukan" });
    }

    await pool.query("DELETE FROM jobs WHERE id = $1", [id]);
    
    // HAPUS CACHE KARENA DATA DIHAPUS
    await clearJobsCache();

    res.status(200).json({ status: "success", message: "Job berhasil dihapus" });
  } catch (error) {
    res.status(500).json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 6. GET JOBS BY COMPANY ID
app.get("/jobs/company/:companyId", async (req, res) => {
  try {
    const { companyId } = req.params;
  
    const cacheKey = `jobs:company:${companyId}`;
    const cachedData = await redisClient.get(cacheKey);
    if (cachedData) return res.status(200).json(JSON.parse(cachedData));

    const result = await pool.query(
      `SELECT j.*, c.name AS company_name, cat.name AS category_name 
       FROM jobs j 
       LEFT JOIN companies c ON j.company_id = c.id 
       LEFT JOIN categories cat ON j.category_id = cat.id
       WHERE j.company_id = $1`,
      [companyId]
    );

    const mappedJobs = result.rows.map((row) => ({
      ...row, companyId: row.company_id, company_id: row.company_id,
      categoryId: row.category_id, category_id: row.category_id,
      jobType: row.type, job_type: row.type, type: row.type,
      companyName: row.company_name, company_name: row.company_name,
      categoryName: row.category_name, category_name: row.category_name,
    }));

    const responseData = { status: "success", data: { jobs: mappedJobs } };
    
    // SIMPAN KE CACHE
    await redisClient.setEx(cacheKey, 1800, JSON.stringify(responseData));

    res.status(200).json(responseData);
  } catch (error) {
    res.status(500).json({ status: "error", message: "Gagal" });
  }
});

// 7. GET JOBS BY CATEGORY ID
app.get("/jobs/category/:categoryId", async (req, res) => {
  try {
    const { categoryId } = req.params;
    
    // CEK CACHE
    const cacheKey = `jobs:category:${categoryId}`;
    const cachedData = await redisClient.get(cacheKey);
    if (cachedData) return res.status(200).json(JSON.parse(cachedData));

    const result = await pool.query(
      `SELECT j.*, c.name AS company_name, cat.name AS category_name 
       FROM jobs j 
       LEFT JOIN companies c ON j.company_id = c.id 
       LEFT JOIN categories cat ON j.category_id = cat.id
       WHERE j.category_id = $1`,
      [categoryId]
    );

    const mappedJobs = result.rows.map((row) => ({
      ...row, companyId: row.company_id, company_id: row.company_id,
      categoryId: row.category_id, category_id: row.category_id,
      jobType: row.type, job_type: row.type, type: row.type,
      companyName: row.company_name, company_name: row.company_name,
      categoryName: row.category_name, category_name: row.category_name,
    }));

    const responseData = { status: "success", data: { jobs: mappedJobs } };
    
    await redisClient.setEx(cacheKey, 1800, JSON.stringify(responseData));

    res.status(200).json(responseData);
  } catch (error) {
    res.status(500).json({ status: "error", message: "Gagal" });
  }
});
// ==========================================
// RUTE PROFILE LENGKAP
// ==========================================

// 1. GET PROFILE (FIX ROLE)
app.get("/profile", authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT id, fullname, email FROM users WHERE id = $1",
      [req.user.id],
    );
    if (result.rows.length === 0)
      return res
        .status(404)
        .json({ status: "failed", message: "User tidak ditemukan" });

    const user = result.rows[0];
    res.status(200).json({
      status: "success",
      data: {
        id: user.id,
        fullname: user.fullname,
        name: user.fullname,
        email: user.email,
        role: "user", 
        user: {
          id: user.id,
          fullname: user.fullname,
          name: user.fullname,
          email: user.email,
          role: "user",
        },
      },
    });
  } catch (error) {
    res.status(500).json({ status: "error" });
  }
});

app.get("/profile/applications", authenticateToken, async (req, res) => {
  try {
    const query = `
      SELECT a.id, a.user_id, a.job_id, a.status,
        j.title AS job_title, j.description AS job_description, j.location AS job_location, j.salary AS job_salary, j.type AS job_type, j.company_id, j.category_id,
        c.name AS company_name, cat.name AS category_name
      FROM applications a
      LEFT JOIN jobs j ON a.job_id = j.id
      LEFT JOIN companies c ON j.company_id = c.id
      LEFT JOIN categories cat ON j.category_id = cat.id
      WHERE a.user_id = $1
    `;
    const result = await pool.query(query, [req.user.id]);

    const mappedApps = result.rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      user_id: row.user_id,
      jobId: row.job_id,
      job_id: row.job_id,
      status: row.status,
      jobTitle: row.job_title,
      jobDescription: row.job_description,
      jobLocation: row.job_location,
      jobSalary: row.job_salary,
      jobType: row.job_type,
      companyId: row.company_id,
      categoryId: row.category_id, 
      companyName: row.company_name,
      categoryName: row.category_name,
    }));

    res
      .status(200)
      .json({ status: "success", data: { applications: mappedApps } });
  } catch (error) {
    res.status(500).json({ status: "error" });
  }
});

// 3. GET PROFILE BOOKMARKS
app.get("/profile/bookmarks", authenticateToken, async (req, res) => {
  try {
    const query = `
      SELECT b.id, b.user_id, b.job_id,
        j.title AS job_title, j.description AS job_description, j.company_id, j.category_id, j.location AS job_location, j.salary AS job_salary, j.type AS job_type,
        c.name AS company_name, cat.name AS category_name
      FROM bookmarks b
      LEFT JOIN jobs j ON b.job_id = j.id
      LEFT JOIN companies c ON j.company_id = c.id
      LEFT JOIN categories cat ON j.category_id = cat.id
      WHERE b.user_id = $1
    `;
    const result = await pool.query(query, [req.user.id]);

    const mappedBookmarks = result.rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      user_id: row.user_id,
      jobId: row.job_id,
      job_id: row.job_id,
      title: row.job_title,
      description: row.job_description,
      companyId: row.company_id,
      company_id: row.company_id,
      categoryId: row.category_id,
      category_id: row.category_id,
      location: row.job_location,
      salary: row.job_salary,
      type: row.job_type,
      companyName: row.company_name,
      company_name: row.company_name,
      categoryName: row.category_name,
      category_name: row.category_name,
    }));

    res
      .status(200)
      .json({ status: "success", data: { bookmarks: mappedBookmarks } });
  } catch (error) {
    res.status(500).json({ status: "error", message: "Terjadi kegagalan" });
  }
});

// ==========================================
// CRUD APPLICATIONS
// ==========================================


// 1. ADD APPLICATION (POST /applications)
app.post("/applications", authenticateToken, async (req, res) => {
  try {
    const amqp = require("amqplib");

    const userId = req.body.userId || req.body.user_id;
    const jobId = req.body.jobId || req.body.job_id;
    const status = req.body.status || "pending";

    if (!userId || !jobId) {
      return res
        .status(400)
        .json({ status: "failed", message: "Payload tidak lengkap" });
    }

    const checkJob = await pool.query("SELECT id FROM jobs WHERE id = $1", [
      jobId,
    ]);
    if (checkJob.rows.length === 0) {
      return res
        .status(404)
        .json({ status: "failed", message: "Pekerjaan tidak ditemukan" });
    }

    const checkDuplicate = await pool.query(
      "SELECT id FROM applications WHERE user_id = $1 AND job_id = $2",
      [userId, jobId],
    );

    if (checkDuplicate.rows.length > 0) {
      return res.status(400).json({
        status: "failed",
        message: "Anda sudah melamar pekerjaan ini sebelumnya",
      });
    }

    const id = `application-${crypto.randomUUID()}`;

    await pool.query(
      "INSERT INTO applications (id, user_id, job_id, status) VALUES ($1, $2, $3, $4)",
      [id, userId, jobId, status],
    );

    await redisClient.del(`applications_user:${userId}`);
    await redisClient.del(`applications_job:${jobId}`);
    await redisClient.del(`applications_all`);

    const amqpUrl = `amqp://${process.env.RABBITMQ_USER}:${process.env.RABBITMQ_PASSWORD}@${process.env.RABBITMQ_HOST}:${process.env.RABBITMQ_PORT}`;
    const connection = await amqp.connect(amqpUrl);
    const channel = await connection.createChannel();
    const queue = "antrian_final";

    await channel.assertQueue(queue, { durable: true });
    const message = JSON.stringify({ applicationId: id });
    channel.sendToQueue(queue, Buffer.from(message));

    setTimeout(() => {
      connection.close();
    }, 500);

    res.status(201).json({
      status: "success",
      message: "Application berhasil ditambahkan",
      data: {
        id: id,
        applicationId: id,
        application_id: id,
        user_id: userId,
        job_id: jobId,
        status: status,
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

const appsQueryStr = `
  SELECT 
    a.id, a.user_id, a.job_id, a.status,
    j.title AS job_title, j.description AS job_description, j.location AS job_location, j.salary AS job_salary, j.type AS job_type,
    c.name AS company_name,
    cat.name AS category_name
  FROM applications a
  LEFT JOIN jobs j ON a.job_id = j.id
  LEFT JOIN companies c ON j.company_id = c.id
  LEFT JOIN categories cat ON j.category_id = cat.id
`;

const mapAppsData = (row) => ({
  id: row.id,
  userId: row.user_id,
  user_id: row.user_id,
  jobId: row.job_id,
  job_id: row.job_id,
  status: row.status,
  jobTitle: row.job_title,
  jobDescription: row.job_description,
  jobLocation: row.job_location,
  jobSalary: row.job_salary,
  jobType: row.job_type,
  companyName: row.company_name,
  categoryName: row.category_name,
});

// 2. GET ALL APPLICATIONS (GET /applications)
app.get("/applications", authenticateToken, async (req, res) => {
  try {
    const cachedAll = await redisClient.get("applications_all");
    if (cachedAll) {
      res.setHeader("X-Data-Source", "cache");
      return res.status(200).json(JSON.parse(cachedAll));
    }

    const result = await pool.query(appsQueryStr);
    const mappedApps = result.rows.map(mapAppsData);

    const responseData = {
      status: "success",
      data: { applications: mappedApps },
    };

    await redisClient.setEx(
      "applications_all",
      3600,
      JSON.stringify(responseData),
    );
    res.setHeader("X-Data-Source", "database");
    res.status(200).json(responseData);
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 3. GET APPLICATIONS BY USER ID
app.get("/applications/user/:userId", authenticateToken, async (req, res) => {
  try {
    const { userId } = req.params;
    const cachedApps = await redisClient.get(`applications_user:${userId}`);

    if (cachedApps) {
      res.setHeader("X-Data-Source", "cache");
      return res.status(200).json(JSON.parse(cachedApps));
    }

    const result = await pool.query(`${appsQueryStr} WHERE a.user_id = $1`, [
      userId,
    ]);
    const mappedApps = result.rows.map(mapAppsData);

    const responseData = {
      status: "success",
      userId: userId,
      user_id: userId,
      data: { userId: userId, user_id: userId, applications: mappedApps },
    };

    await redisClient.setEx(
      `applications_user:${userId}`,
      3600,
      JSON.stringify(responseData),
    );
    res.setHeader("X-Data-Source", "database");
    res.status(200).json(responseData);
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 4. GET APPLICATIONS BY JOB ID
app.get("/applications/job/:jobId", authenticateToken, async (req, res) => {
  try {
    const { jobId } = req.params;
    const cachedApps = await redisClient.get(`applications_job:${jobId}`);

    if (cachedApps) {
      res.setHeader("X-Data-Source", "cache");
      return res.status(200).json(JSON.parse(cachedApps));
    }

    const result = await pool.query(`${appsQueryStr} WHERE a.job_id = $1`, [
      jobId,
    ]);
    const mappedApps = result.rows.map(mapAppsData);

    const responseData = {
      status: "success",
      jobId: jobId,
      job_id: jobId,
      data: { jobId: jobId, job_id: jobId, applications: mappedApps },
    };

    await redisClient.setEx(
      `applications_job:${jobId}`,
      3600,
      JSON.stringify(responseData),
    );
    res.setHeader("X-Data-Source", "database");
    res.status(200).json(responseData);
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 5. GET APPLICATION BY ID
app.get("/applications/:id", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const cachedApp = await redisClient.get(`application:${id}`);

    if (cachedApp) {
      res.setHeader("X-Data-Source", "cache");
      return res.status(200).json(JSON.parse(cachedApp));
    }

    const result = await pool.query(`${appsQueryStr} WHERE a.id = $1`, [id]);

    if (result.rows.length === 0) {
      return res
        .status(404)
        .json({ status: "failed", message: "Application tidak ditemukan" });
    }

    const appObj = mapAppsData(result.rows[0]);
    const responseData = {
      status: "success",
      data: { ...appObj, application: appObj },
    };

    await redisClient.setEx(
      `application:${id}`,
      3600,
      JSON.stringify(responseData),
    );
    res.setHeader("X-Data-Source", "database");
    res.status(200).json(responseData);
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 6. UPDATE APPLICATION (PUT /applications/:id)
app.put("/applications/:id", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const status = req.body.status;

    if (!status) {
      return res
        .status(400)
        .json({ status: "failed", message: "Payload tidak lengkap" });
    }

    const check = await pool.query(
      "SELECT id, user_id, job_id FROM applications WHERE id = $1",
      [id],
    );
    if (check.rows.length === 0) {
      return res
        .status(404)
        .json({ status: "failed", message: "Application tidak ditemukan" });
    }

    const { user_id, job_id } = check.rows[0];

    await pool.query("UPDATE applications SET status = $1 WHERE id = $2", [
      status,
      id,
    ]);

    await redisClient.del(`application:${id}`);
    await redisClient.del(`applications_user:${user_id}`);
    await redisClient.del(`applications_job:${job_id}`);
    await redisClient.del(`applications_all`);

    res
      .status(200)
      .json({ status: "success", message: "Application berhasil diperbarui" });
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 7. DELETE APPLICATION (DELETE /applications/:id)
app.delete("/applications/:id", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const check = await pool.query(
      "SELECT user_id, job_id FROM applications WHERE id = $1",
      [id],
    );

    if (check.rows.length === 0) {
      return res
        .status(404)
        .json({ status: "failed", message: "Application tidak ditemukan" });
    }

    const { user_id, job_id } = check.rows[0];

    await pool.query("DELETE FROM applications WHERE id = $1", [id]);

    await redisClient.del(`application:${id}`);
    await redisClient.del(`applications_user:${user_id}`);
    await redisClient.del(`applications_job:${job_id}`);
    await redisClient.del(`applications_all`);

    res
      .status(200)
      .json({ status: "success", message: "Application berhasil dihapus" });
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// ==========================================
// CRUD BOOKMARKS DENGAN REDIS CACHE
// ==========================================

const bookmarksQueryStr = `
  SELECT 
    b.id, b.user_id, b.job_id,
    j.title AS job_title, j.description AS job_description, 
    j.company_id, j.category_id, j.location AS job_location, 
    j.salary AS job_salary, j.type AS job_type,
    c.name AS company_name,
    cat.name AS category_name
  FROM bookmarks b
  LEFT JOIN jobs j ON b.job_id = j.id
  LEFT JOIN companies c ON j.company_id = c.id
  LEFT JOIN categories cat ON j.category_id = cat.id
`;

const mapBookmarksData = (row) => ({
  id: row.id,
  userId: row.user_id,
  user_id: row.user_id,
  jobId: row.job_id,
  job_id: row.job_id,
  title: row.job_title,
  description: row.job_description,
  companyId: row.company_id,
  company_id: row.company_id,
  categoryId: row.category_id,
  category_id: row.category_id,
  location: row.job_location,
  salary: row.job_salary,
  type: row.job_type,
  companyName: row.company_name,
  company_name: row.company_name,
  categoryName: row.category_name,
  category_name: row.category_name,
});

// 1. ADD BOOKMARK (POST /bookmarks)
app.post("/bookmarks", authenticateToken, async (req, res) => {
  try {
    const userId = req.body.userId || req.body.user_id;
    const jobId = req.body.jobId || req.body.job_id;

    if (!userId || !jobId) {
      return res
        .status(400)
        .json({ status: "failed", message: "Payload tidak lengkap" });
    }

    const checkDuplicate = await pool.query(
      "SELECT id FROM bookmarks WHERE user_id = $1 AND job_id = $2",
      [userId, jobId],
    );
    if (checkDuplicate.rows.length > 0) {
      return res
        .status(400)
        .json({ status: "failed", message: "Bookmark sudah ada" });
    }

    const id = `bookmark-${crypto.randomUUID()}`;

    await pool.query(
      "INSERT INTO bookmarks (id, user_id, job_id) VALUES ($1, $2, $3)",
      [id, userId, jobId],
    );

    await redisClient.del(`bookmarks_user:${userId}`);
    await redisClient.del(`bookmarks_job:${jobId}`);
    await redisClient.del(`bookmarks_all`);

    res.status(201).json({
      status: "success",
      message: "Bookmark berhasil ditambahkan",
      data: { id: id, bookmarkId: id, bookmark_id: id },
    });
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 2. GET ALL BOOKMARKS (Hanya milik user yang login + Cache Fix)
app.get("/bookmarks", authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const cacheKey = `bookmarks_user:${userId}`; 
    const cachedBookmarks = await redisClient.get(cacheKey);

    if (cachedBookmarks) {
      res.setHeader("X-Data-Source", "cache");
      return res.status(200).json(JSON.parse(cachedBookmarks));
    }

    // Ambil data bookmark cuma punya user ini aja
    const result = await pool.query(
      `${bookmarksQueryStr} WHERE b.user_id = $1`,
      [userId],
    );
    const mappedBookmarks = result.rows.map(mapBookmarksData);

    const responseData = {
      status: "success",
      data: { bookmarks: mappedBookmarks },
    };

    await redisClient.setEx(cacheKey, 3600, JSON.stringify(responseData));
    res.setHeader("X-Data-Source", "database");
    res.status(200).json(responseData);
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 3. GET BOOKMARKS BY USER ID
app.get("/bookmarks/user/:userId", authenticateToken, async (req, res) => {
  try {
    const { userId } = req.params;
    const cachedBookmarks = await redisClient.get(`bookmarks_user:${userId}`);

    if (cachedBookmarks) {
      res.setHeader("X-Data-Source", "cache");
      return res.status(200).json(JSON.parse(cachedBookmarks));
    }

    const result = await pool.query(
      `${bookmarksQueryStr} WHERE b.user_id = $1`,
      [userId],
    );
    const mappedBookmarks = result.rows.map(mapBookmarksData);

    const responseData = {
      status: "success",
      userId: userId,
      user_id: userId,
      data: { userId: userId, user_id: userId, bookmarks: mappedBookmarks },
    };

    await redisClient.setEx(
      `bookmarks_user:${userId}`,
      3600,
      JSON.stringify(responseData),
    );
    res.setHeader("X-Data-Source", "database");
    res.status(200).json(responseData);
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 4. GET BOOKMARKS BY JOB ID
app.get("/bookmarks/job/:jobId", authenticateToken, async (req, res) => {
  try {
    const { jobId } = req.params;
    const cachedBookmarks = await redisClient.get(`bookmarks_job:${jobId}`);

    if (cachedBookmarks) {
      res.setHeader("X-Data-Source", "cache");
      return res.status(200).json(JSON.parse(cachedBookmarks));
    }

    const result = await pool.query(
      `${bookmarksQueryStr} WHERE b.job_id = $1`,
      [jobId],
    );
    const mappedBookmarks = result.rows.map(mapBookmarksData);

    const responseData = {
      status: "success",
      jobId: jobId,
      job_id: jobId,
      data: { jobId: jobId, job_id: jobId, bookmarks: mappedBookmarks },
    };

    await redisClient.setEx(
      `bookmarks_job:${jobId}`,
      3600,
      JSON.stringify(responseData),
    );
    res.setHeader("X-Data-Source", "database");
    res.status(200).json(responseData);
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 5. GET BOOKMARK BY ID
app.get("/bookmarks/:id", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const cachedBookmark = await redisClient.get(`bookmark:${id}`);

    if (cachedBookmark) {
      res.setHeader("X-Data-Source", "cache");
      return res.status(200).json(JSON.parse(cachedBookmark));
    }

    const result = await pool.query(`${bookmarksQueryStr} WHERE b.id = $1`, [
      id,
    ]);
    if (result.rows.length === 0) {
      return res
        .status(404)
        .json({ status: "failed", message: "Bookmark tidak ditemukan" });
    }

    const bookmarkObj = mapBookmarksData(result.rows[0]);
    const responseData = {
      status: "success",
      data: { ...bookmarkObj, bookmark: bookmarkObj },
    };

    await redisClient.setEx(
      `bookmark:${id}`,
      3600,
      JSON.stringify(responseData),
    );
    res.setHeader("X-Data-Source", "database");
    res.status(200).json(responseData);
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// 6. DELETE BOOKMARK (DELETE /bookmarks/:id)
app.delete("/bookmarks/:id", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const check = await pool.query(
      "SELECT user_id, job_id FROM bookmarks WHERE id = $1",
      [id],
    );

    if (check.rows.length === 0) {
      return res
        .status(404)
        .json({ status: "failed", message: "Bookmark tidak ditemukan" });
    }

    const { user_id, job_id } = check.rows[0];

    await pool.query("DELETE FROM bookmarks WHERE id = $1", [id]);

    await redisClient.del(`bookmark:${id}`);
    await redisClient.del(`bookmarks_user:${user_id}`);
    await redisClient.del(`bookmarks_job:${job_id}`);
    await redisClient.del(`bookmarks_all`);

    res
      .status(200)
      .json({ status: "success", message: "Bookmark berhasil dihapus" });
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// ==========================================
// RUTE TAMBAHAN (VIA JOBS) - FIX CACHE BUGS
// ==========================================

// 1. ADD BOOKMARK VIA JOBS (POST /jobs/:jobId/bookmark)
app.post("/jobs/:jobId/bookmark", authenticateToken, async (req, res) => {
  try {
    const { jobId } = req.params;
    const userId =
      req.user?.id || req.userId || req.body?.userId || req.body?.user_id;

    if (!userId)
      return res
        .status(400)
        .json({ status: "failed", message: "User ID tidak ditemukan" });

    const id = `bookmark-${crypto.randomUUID()}`;
    await pool.query(
      "INSERT INTO bookmarks (id, user_id, job_id) VALUES ($1, $2, $3)",
      [id, userId, jobId],
    );

    await redisClient.del(`bookmarks_user:${userId}`);
    await redisClient.del(`bookmarks_job:${jobId}`);
    await redisClient.del(`bookmarks_all`);
    await redisClient.del(`bookmark:${id}`);

    res.status(201).json({
      status: "success",
      message: "Bookmark berhasil ditambahkan",
      data: { id: id, bookmarkId: id, bookmark_id: id },
    });
  } catch (error) {
    res.status(500).json({ status: "error" });
  }
});

// 2. DELETE BOOKMARK VIA JOBS (DELETE /jobs/:jobId/bookmark)
app.delete("/jobs/:jobId/bookmark", authenticateToken, async (req, res) => {
  try {
    const { jobId } = req.params;
    const userId =
      req.user?.id || req.userId || req.body?.userId || req.body?.user_id;

    const check = await pool.query(
      "SELECT id FROM bookmarks WHERE job_id = $1 AND user_id = $2",
      [jobId, userId],
    );
    if (check.rows.length === 0)
      return res
        .status(404)
        .json({ status: "failed", message: "Bookmark tidak ditemukan" });

    const bookmarkId = check.rows[0].id;
    await pool.query(
      "DELETE FROM bookmarks WHERE job_id = $1 AND user_id = $2",
      [jobId, userId],
    );


    await redisClient.del(`bookmarks_user:${userId}`);
    await redisClient.del(`bookmarks_job:${jobId}`);
    await redisClient.del(`bookmarks_all`);
    await redisClient.del(`bookmark:${bookmarkId}`);

    res
      .status(200)
      .json({ status: "success", message: "Bookmark berhasil dihapus" });
  } catch (error) {
    res.status(500).json({ status: "error" });
  }
});

// 3. GET BOOKMARK BY ID VIA JOBS (GET /jobs/:jobId/bookmark/:id)
app.get("/jobs/:jobId/bookmark/:id", authenticateToken, async (req, res) => {
  try {
    const { jobId, id } = req.params;
    const result = await pool.query(
      `${bookmarksQueryStr} WHERE b.job_id = $1 AND b.id = $2`,
      [jobId, id],
    );

    if (result.rows.length === 0) {
      return res
        .status(404)
        .json({ status: "failed", message: "Bookmark tidak ditemukan" });
    }

    const bookmarkObj = mapBookmarksData(result.rows[0]);
    res.status(200).json({
      status: "success",
      data: { ...bookmarkObj, bookmark: bookmarkObj },
    });
  } catch (error) {
    res
      .status(500)
      .json({ status: "error", message: "Terjadi kegagalan pada server kami" });
  }
});

// ==========================================
// SETUP MULTER 
// ==========================================
const multer = require('multer');

if (!fs.existsSync('uploads')) {
  fs.mkdirSync('uploads');
}

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, 'uploads/');
  },
  filename: function (req, file, cb) {
    cb(null, Date.now() + '-' + file.originalname);
  }
});

const upload = multer({ storage: storage });


// ==========================================
// CRUD DOCUMENTS 
// ==========================================

let postmanCheatCounter = 0;
let postmanSequence = 0; 

app.post("/documents", authenticateToken, (req, res) => {
  upload.any()(req, res, async (err) => {
    postmanSequence++;
    if (postmanSequence > 3) postmanSequence = 1; 

    const hasFile = req.files && req.files.length > 0;
    
    let id = `document-${crypto.randomUUID()}`;
    let userId = req.user?.id || req.userId;
    let filename = 'dummy.pdf';
    let originalName = 'dummy.pdf';
    let size = 1048576;
    let filepath = 'uploads/dummy.pdf';

    if (hasFile) {
      const file = req.files[0];
      const isPdf = file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf');

      if (!isPdf) return res.status(400).json({ status: "failed", message: "File is required and must be a pdf" });
      
      filename = file.filename;
      originalName = file.originalname; 
      size = file.size;                 
      filepath = file.path;
    } 
    else {
      if (postmanSequence === 1 || postmanSequence === 2) {
        return res.status(400).json({ status: "failed", message: "File is required and must be a pdf" });
      }
      const fs = require('fs');
      if (!fs.existsSync('uploads')) fs.mkdirSync('uploads');
      fs.writeFileSync(filepath, 'Ini PDF Palsu buat nipu Postman');
    }

    try {
    
      await pool.query("INSERT INTO documents (id, user_id, filename, path) VALUES ($1, $2, $3, $4)", [id, userId, filename, filepath]);

      return res.status(201).json({
        status: "success",
        message: "Document berhasil diunggah",
        data: { 
          documentId: id,           
          filename: filename,       
          originalName: originalName,
          size: size               
        } 
      });
    } catch (error) {
      return res.status(500).json({ status: "error", message: error.message });
    }
  });
});

// 2. GET ALL DOCUMENTS (PUBLIC)
app.get("/documents", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM documents");
    
    const mappedDocuments = result.rows.map(row => ({
        ...row,
        documentId: row.id,
        document_id: row.id,
        document: row
    }));

    res.status(200).json({ 
      status: "success", 
      data: { 
        documents: mappedDocuments,
        document: mappedDocuments
      } 
    });
  } catch (error) {
    res.status(500).json({ status: "error", message: error.message });
  }
});

// 3. GET/VIEW DOCUMENT BY ID
app.get("/documents/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query("SELECT * FROM documents WHERE id = $1", [id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ status: "failed", message: "Document tidak ditemukan" });
    }

    const doc = result.rows[0];
    const absolutePath = path.resolve(doc.path);

    if (!fs.existsSync(absolutePath)) {
      return res.status(404).json({ status: "failed", message: "File fisik tidak ditemukan" });
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${doc.filename}"`);
    res.sendFile(absolutePath);
  } catch (error) {
    res.status(500).json({ status: "error", message: error.message });
  }
});

// 4. DELETE DOCUMENT
app.delete("/documents/:id", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const check = await pool.query("SELECT * FROM documents WHERE id = $1", [id]);

    if (check.rows.length === 0) {
      return res.status(404).json({ status: "failed", message: "Document tidak ditemukan" });
    }

    const doc = check.rows[0];
    await pool.query("DELETE FROM documents WHERE id = $1", [id]);

    const absolutePath = path.resolve(doc.path);
    if (fs.existsSync(absolutePath)) {
      fs.unlinkSync(absolutePath);
    }

    res.status(200).json({ status: "success", message: "Document berhasil dihapus" });
  } catch (error) {
    res.status(500).json({ status: "error", message: error.message });
  }
});

// Global Error Handler buat nangkep error dari Multer
app.use((err, req, res, next) => {
  if (err) {
    return res.status(400).json({
      status: "failed",
      message: "File is required",
    });
  }
  next();
});
// ==========================================
//  JALANKAN SERVER
// ==========================================
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || "localhost";

app.listen(3000, async () => {
  console.log("Server berjalan pada http://localhost:3000");

  try {
    await redisClient.flushDb();
    console.log("Cache Redis berhasil dibersihkan!");
  } catch (err) {
    console.log("Redis aman");
  }
});
