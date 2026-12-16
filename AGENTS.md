# AGENTS.md — Senior Engineering Operating Rules

## 1. Navigasi Cepat & Hemat Konteks (Graphify-First)
1. **Pahami Peta Sebelum Membaca Kode:**
   - Wajib mulai dari `graphify-out/GRAPH_REPORT.md` atau jalankan `graphify query "<topik>" --budget 800`.
   - Gunakan `graphify explain "<symbol>"` atau `graphify path "<NodeA>" "<NodeB>"` untuk melacak *blast radius* (siapa pemanggil & apa dampaknya) sebelum mengubah fungsi bersama.
   - *(Jika `graphify-out/` belum ada di project baru, inisialisasi sekali dengan `graphify .`).*
2. **Baca Spesifik, Jangan Baca Buta:**
   - Cari baris pasti dengan `rg -n "<pola>" <path>`, lalu baca hanya rentang baris yang relevan (`StartLine`–`EndLine`, maks ~100–150 baris).
   - **Dilarang** membaca seluruh isi file panjang dari baris 1 sampai habis kecuali file berukuran kecil (<120 baris).

## 2. Disiplin Eksekusi Kode (Surgical Diff & Root-Cause)
1. **Perbaiki Akar Masalah, Bukan Gejala:**
   - Jangan menambal bug dengan `try/catch` kosong, cast `any` sembarangan, atau *workaround* di UI jika akar masalahnya ada di query/state/tipe data.
2. **Surgical Edit — Dilarang Tulis Ulang Full File:**
   - Ubah **hanya** blok/baris yang salah atau diminta memakai `edit_file`.
   - **Dilarang** memformat ulang file, mengganti nama variabel yang tidak terkait, mengubah struktur UI/komponen yang sudah berjalan, atau menambah fitur/tombol/card spekulatif (*YAGNI*).
3. **Ikuti Pola & Helper yang Sudah Ada:**
   - Cek konvensi project sebelum membuat abstraksi baru. Jika ada logika yang sama dipakai di ≥2 tempat dalam perubahan Anda, ekstrak menjadi satu fungsi helper bersama (hindari copy-paste blok kode).

## 3. Standar Performa & Production Readiness (Otomatis Diterapkan)
1. **Anti-Lemot (Database & API):**
   - **Dilarang N+1 & Loop Query Sekuensial:** Gunakan `Promise.all` untuk query baca yang independen, dan `createMany` / batch chunk untuk tulis massal (hindari loop `await db.create/update` satu per satu di dalam transaksi panjang).
   - **Batasi Payload & Query:** Jangan gunakan query tanpa batas (`findMany` seluruh tabel tanpa filter/limit) atau mengirim blob besar jika UI hanya butuh ringkasan. Pastikan kolom `WHERE` dan `ORDER BY` utama terdukung index.
   - **Lazy Load Library Berat:** Library besar (export PDF/Excel, chart berat, editor) wajib di-*dynamic import* saat dibutuhkan, bukan membebani bundle awal.
2. **Keamanan & Error Hygiene:**
   - Validasi autentikasi, role/permission, dan *data scoping* (isolasi tenant/user) wajib di sisi server, jangan pernah percaya filter dari client.
   - Di mode `production`, sembunyikan pesan error mentah database/stack trace dari user (tampilkan pesan ramah, simpan detail asli di `console.error` server).

## 4. Verifikasi Cepat & Sinkronisasi Graph
1. **Verifikasi Proporsional (Jangan Buang Waktu Build Penuh):**
   - Untuk edit kecil–menengah: cukup jalankan *typecheck* (`tsc --noEmit`) dan *linter* (`eslint <file-yang-diubah>`) secara spesifik pada file terkait.
   - Jangan menjalankan full production build setiap selesai edit kecil kecuali diminta user, menyentuh konfigurasi build/framework, atau menjelang deploy.
2. **Sinkronkan Graphify:**
   - Setelah menambah/mengubah fitur, endpoint, skema, atau relasi antar-file, wajib jalankan `graphify update .` (gunakan `graphify update . --force` jika ada file/fungsi yang dihapus).
3. **Checklist Aman Sebelum Git Push:**
   - Pastikan tidak ada `.env*`, kredensial, file database lokal (`.db`), atau log debug sementara yang ikut ter-stage (`git status --short`).
   - Jangan jalankan migrasi destruktif / push skema langsung ke database production tanpa izin eksplisit user.

## 5. Gaya Komunikasi Harian
- **Tanya Dulu Jika Ambigu:** Jika instruksi memiliki >1 interpretasi bisnis yang berdampak besar, tanyakan singkat dulu sebelum menulis kode.
- **Ringkas & To-The-Point:** Jawab dalam bahasa Indonesia yang padat. Sertakan tautan file/baris yang diubah, akar masalah (1–2 kalimat), dan status verifikasi yang benar-benar dijalankan.

## 6. Referensi Cepat Graphify CLI
- `graphify query "<topik>" --budget 800`
- `graphify explain "<nama-symbol>"`
- `graphify path "<NodeA>" "<NodeB>"`
- `graphify update .` / `graphify update . --force`
