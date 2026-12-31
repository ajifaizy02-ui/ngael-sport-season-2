# NGAEL SPORT MASTER — PWA Season 2

Paket ini memakai **index.html dan code.gs aktif** dari folder Library Ngael Sport, lalu menambahkan lapisan PWA dan transport API. Database Google Sheets, struktur data, ID, QR, role, validasi pembayaran, dan audit log tidak dimigrasikan atau di-reset.

## Isi paket
- `index.html` — aplikasi utama responsif + menu QR Scanner/check-in dalam aplikasi yang sama.
- `code.gs` — backend asli + `doPost` adapter PWA.
- `worker.js` — Cloudflare Worker sebagai proxy HTTPS/CORS.
- `manifest.webmanifest`, `service-worker.js`, `assets/` — instalasi PWA dan cache shell.

## Konfigurasi wajib sebelum dipakai
1. **Apps Script:** ganti seluruh isi file `Index` dengan `index.html` paket ini (nama file HTML di Apps Script tetap `Index`). Ganti seluruh isi `Code.gs` dengan `code.gs` paket ini. Simpan. Deploy > Manage deployments > Edit Web App > New version > Deploy. Jalankan dengan akses yang sama seperti deployment Apps Script yang sekarang. Jangan jalankan `setup()` dan jangan buat database baru.
2. **Cloudflare Worker:** buat Worker baru dan isi source dari `worker.js`. Tambahkan Worker Variables/Secrets:
   - `GAS_API_URL` = URL `/exec` deployment Web App Season 2 yang baru saja diperbarui.
   - `ALLOWED_ORIGIN` = URL origin GitHub Pages, misalnya `https://USERNAME.github.io` (tanpa path). Jika pakai custom domain, isi domain tersebut.
3. **Frontend:** pada `index.html`, ganti `GANTI_DENGAN_URL_CLOUDFLARE_WORKER` di konstanta `PWA_API_URL` dengan URL Worker (`https://...workers.dev`).
4. **GitHub Pages:** upload seluruh isi folder paket ke root repository. Aktifkan Settings > Pages > Deploy from a branch > `main` > `/ (root)`. Buka URL HTTPS GitHub Pages.
5. **Install:** di Chrome Android buka URL Pages > menu browser > Install app / Add to Home screen.

## Pengujian wajib sebelum operasional
Uji login tiap role; dashboard; pendaftaran + promo; edit peserta; pembayaran/riwayat; invoice dan e-ticket JPG; manajemen promo; pengaturan; admin; scanner kamera dan input QR manual. Pastikan role tidak bisa mengakses fungsi terlarang dan audit log tetap tercatat. Gunakan satu transaksi uji yang dapat dibatalkan/ditangani sesuai prosedur operasional.

## Catatan penting
- Scanner memerlukan HTTPS, izin kamera, dan library `html5-qrcode` dari CDN (koneksi internet saat memuat library).
- PWA dapat membuka shell saat offline, tetapi login, pendaftaran, pembayaran, data peserta, dan check-in tetap memerlukan internet. Tidak ada data transaksi atau token yang disimpan di cache service worker.
- Worker hanya proxy; otorisasi tetap dilakukan di fungsi backend asli. Jangan mengubah `GAS_API_URL` menjadi URL Season 1. Jangan membagikan URL Worker untuk dipakai aplikasi lain.
- Jangan jalankan setup/migrasi database. Paket ini tidak mengubah sheet maupun konfigurasi database.
