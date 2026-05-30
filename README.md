# 🚀 OpenJob RESTful API

![Node.js](https://img.shields.io/badge/Node.js-43853D?style=for-the-badge&logo=node.js&logoColor=white)
![Express.js](https://img.shields.io/badge/Express.js-404D59?style=for-the-badge)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-316192?style=for-the-badge&logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/redis-%23DD0031.svg?style=for-the-badge&logo=redis&logoColor=white)
![RabbitMQ](https://img.shields.io/badge/Rabbitmq-FF6600?style=for-the-badge&logo=rabbitmq&logoColor=white)

Sebuah RESTful API yang kuat, terukur, dan efisien untuk platform pencarian kerja **OpenJob**. Proyek ini merupakan tugas akhir (Submission) untuk kelulusan kelas **"Belajar Fundamental Back-End dengan JavaScript"** di [Dicoding Indonesia](https://www.dicoding.com/).

API ini dibangun dengan standar industri terkini, mencakup pengelolaan relasi database yang kompleks, sistem *caching*, validasi data, manipulasi file, hingga arsitektur *message broker* (antrean pesan) asinkron.

---

## ✨ Fitur Utama

- **🔐 Otentikasi & Keamanan Terpusat** Sistem Registrasi dan Login yang aman menggunakan enkripsi *password* (Bcrypt) dan otorisasi berbasis JSON Web Token (JWT).
- **💼 Manajemen Relasi Kompleks (CRUD)** Pengelolaan data komprehensif meliputi entitas `Users`, `Companies`, `Categories`, `Jobs`, `Bookmarks`, dan `Applications` dengan relasi database tingkat lanjut.
- **📄 Manajemen Dokumen & Upload File** Mendukung pengunggahan dokumen *resume* (PDF) secara aman menggunakan `Multer` lengkap dengan validasi tipe ekstensi dan ukuran file.
- **⚡ High-Performance Caching (Redis)** Implementasi *caching* tingkat sisi-server menggunakan `Redis` untuk menyimpan respons daftar pekerjaan (*jobs*), mengurangi beban *query* ke database secara drastis, dan mempercepat waktu respons API.
- **🐇 Message Queue (RabbitMQ)** Pemrosesan tugas di latar belakang (*background processing*) secara asinkron menggunakan *message broker* `RabbitMQ`, memastikan server utama tidak terbebani oleh proses berat.
- **🛡️ Validasi Payload Presisi** Memanfaatkan Data Validation untuk memastikan integritas setiap data yang masuk ke dalam database (Anti-SQL Injection & Bad Payloads).

---

## 🛠️ Teknologi yang Digunakan

- **Runtime Environment:** [Node.js](https://nodejs.org/)
- **Web Framework:** [Express.js](https://expressjs.com/)
- **Relational Database:** [PostgreSQL](https://www.postgresql.org/) (via `node-postgres` / `pg`)
- **In-Memory Cache:** [Redis](https://redis.io/)
- **Message Broker:** [RabbitMQ](https://www.rabbitmq.com/)
- **File Middleware:** Multer
- **Security & Auth:** JWT (JSON Web Token), Bcrypt

---

## ⚙️ Prasyarat (Prerequisites)

Sebelum menjalankan aplikasi ini secara lokal, pastikan perangkat Anda sudah terinstal perangkat lunak berikut:

1. **Node.js** (v16.x atau lebih baru)
2. **PostgreSQL** (Berjalan di port `5432`)
3. **Redis Server** (Berjalan di port `6379`)
4. **RabbitMQ Server** (Berjalan di port `5672`)

---

## 🚀 Cara Instalasi & Menjalankan Server Lokal

**1. Clone Repositori**

```bash
git clone [https://github.com/Deku-foryou/Openjob-Api-Dicoding-.git](https://github.com/Deku-foryou/Openjob-Api-Dicoding-.git)
cd Openjob-Api-Dicoding-
```


**2. Instalasi Dependencies**

**Bash**

```
npm install
```


**3. Konfigurasi Environment Variables**
Buat file baru bernama `.env` di direktori utama (sejajar dengan `package.json`), lalu isi dengan konfigurasi berikut sesuaikan dengan kredensial database Anda:

**Cuplikan kode**

```
# Konfigurasi Server
PORT=3000
HOST=localhost

# Konfigurasi PostgreSQL
PGUSER=postgres
PGPASSWORD=password_database_anda
PGDATABASE=openjob_db
PGHOST=localhost
PGPORT=5432

# Konfigurasi JWT (Authentication)
ACCESS_TOKEN_KEY=kunci_rahasia_token_anda_disini
ACCESS_TOKEN_AGE=1800

# Konfigurasi Redis
REDIS_SERVER=localhost
REDIS_PORT=6379

# Konfigurasi RabbitMQ
RABBITMQ_SERVER=amqp://localhost
```

**4. Menjalankan Migrasi Database (Jika ada)**
Pastikan Anda sudah membuat database kosong di PostgreSQL sesuai nama di `.env`. Jalankan skrip pembuatan tabel (sesuai yang ada di folder `migrations`/`db`).

**5. Jalankan Aplikasi**

**Bash**

```
# Untuk mode pengembangan (Development) dengan Nodemon
npm run start:dev

# Untuk mode produksi (Production)
npm start
```

Server akan berjalan di `http://localhost:3000`.

## 🧪 Pengujian API (API Testing)

API ini telah diuji secara menyeluruh menggunakan **Postman Collection** yang disediakan oleh Dicoding dengan hasil  **100% Passed (418/418 Tests)** , mencakup:

* Pengujian skenario positif (Valid Data).
* Pengujian skenario negatif (Invalid Payload, Unauthorized, Non-PDF Uploads, dll).

## 👨‍💻 Penulis

**Ahmad Reyhan Maghribi**

* **Learning Path:** Full-Stack Web Developer
* **GitHub:** [@Deku-foryou](https://www.google.com/search?q=https://github.com/Deku-foryou)
* **Sertifikasi:** Lulusan Kelas Fundamental Back-End [Dicoding Indonesia](https://www.dicoding.com/).

> *"Setiap error adalah petunjuk, dan setiap debugging adalah jalan menuju keahlian."*
