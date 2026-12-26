# Reka Ruang — Project Control (Supabase)

Web app internal untuk mencatat proyek Reka Ruang dari pengajuan sampai serah terima.

## Alur proyek

1. Pengajuan
2. Deal
3. Design AI
4. Design Fix
5. Pengerjaan
6. Pemasangan — BAST Pemasangan
7. Selesai — BAST Akhir + foto hasil akhir

Setiap tahap menyimpan **tanggal progress dan catatan**. Status **Selesai** hanya dapat dipilih jika:
- BAST Pemasangan berstatus Signed.
- BAST Serah Terima Akhir berstatus Signed.
- Minimal 1 foto hasil akhir sudah diupload.

## Fitur utama

- Dashboard nilai proyek, pemasukan, pengeluaran, sisa tagihan, dan pipeline.
- Nilai proyek dan data client.
- Pemasukan per proyek (DP / Progress / Pelunasan atau kategori bebas).
- Pengeluaran hanya dibagi menjadi **Bahan, Jasa, Design**.
- Upload **Design AI** dan **Design Fix** per proyek.
- Riwayat progress bertanggal untuk setiap tahap.
- BAST Pemasangan dan BAST Akhir dengan checklist + tanda tangan client + Reka Ruang, serta template cetak branded dan cap logo Reka Ruang.
- Upload foto hasil akhir proyek.
- Generator **Invoice, Kwitansi, Proposal Penawaran, dan SPK** dengan template branded Reka Ruang.
- Riwayat dokumen tersimpan di Supabase.
- Storage private; file dibuka menggunakan signed URL.
- Login tim memakai Supabase Authentication.

## Setup Supabase

### 1. Buat project Supabase
Buat project baru di Supabase.

### 2. Jalankan schema
Buka **SQL Editor** lalu copy seluruh isi `supabase.sql` dan jalankan sekali.

File SQL akan membuat:
- tabel project & progress,
- transaksi,
- file/design,
- dokumen,
- BAST,
- company settings,
- storage bucket `project-files`,
- RLS untuk user yang sudah login,
- generator nomor dokumen otomatis.

### 3. Buat user tim
Buka **Authentication > Users** lalu buat user untuk kamu/tim Reka Ruang.

Aplikasi sengaja tidak menyediakan registrasi publik. Hanya user yang sudah dibuat di Supabase yang dapat login.

### 4. Hubungkan aplikasi
Ada 2 cara.

**Cara paling mudah:** buka aplikasinya, masukkan Supabase Project URL dan Publishable/Anon Key di layar setup.

**Cara deployment permanen:** isi `config.js`:

```js
window.REKA_CONFIG = {
  supabaseUrl: 'https://PROJECT.supabase.co',
  supabaseAnonKey: 'PUBLISHABLE_OR_ANON_KEY'
};
```

> Aman untuk memakai publishable/anon key di browser selama RLS aktif. **Jangan pernah memasukkan service_role key** ke `config.js`.

## Deploy ke Vercel

1. Upload folder ini ke repository GitHub.
2. Import repository tersebut ke Vercel.
3. Framework Preset: **Other** / Static.
4. Tidak perlu build command.
5. Deploy.

Karena seluruh database dan file menggunakan Supabase, aplikasi dapat dibuka dari HP/laptop berbeda dengan akun login yang sama.

## Struktur file

- `index.html` — tampilan aplikasi.
- `styles.css` — UI responsive.
- `app.js` — logika proyek, finance, file, BAST, dokumen dan auth.
- `config.js` — konfigurasi Supabase.
- `supabase.sql` — schema database, RLS, storage dan function nomor dokumen.
- `migration_add_kwitansi_branding.sql` — migration kecil untuk database yang sudah dibuat dari versi sebelumnya.
- `assets/reka-ruang-logo.png` — logo resmi yang dipakai pada semua dokumen.

## Catatan file upload

Supabase standard upload dipakai untuk desain, PDF, foto final dan tanda tangan. Untuk file yang sangat besar (terutama > 6 MB), upload dapat lebih lambat; untuk penggunaan normal gambar render/PDF masih dapat digunakan.


## Update template dokumen branded

Versi ini menggunakan identitas visual Reka Ruang pada **Invoice, Kwitansi, Proposal, SPK, BAST Pemasangan, dan BAST Serah Terima**. Template cetak mengikuti gaya dokumen Reka Ruang: logo di kiri atas, judul dokumen di kanan, aksen bronze/charcoal, tabel rapi, footer, dan cap logo pada area pengesahan Reka Ruang.

### Jika database Supabase SUDAH pernah dibuat dengan versi lama

Jangan jalankan ulang seluruh schema. Buka **Supabase > SQL Editor**, lalu jalankan isi file:

`migration_add_kwitansi_branding.sql`

Migration ini hanya:
- menambahkan tipe dokumen **Kwitansi**,
- menambahkan prefix nomor otomatis `KWT/RR/...`,
- tidak menghapus proyek, transaksi, desain, BAST, maupun dokumen lama.

Setelah migration sukses, deploy ulang folder aplikasi ke Vercel.


## Proyek private (opsional, per akun)

Saat membuat proyek baru, pilih **Tim** (default; akses lama tetap berlaku) atau
**Private** (hanya akun pembuat). Semua akun login dapat memilih Private setelah
migrasi akses diaktifkan. Pilihan dikunci saat pembuatan agar tautan file yang
sebelumnya pernah dibagikan tidak menyebabkan kebocoran. Admin aplikasi biasa
tidak otomatis memperoleh akses; administrator infrastruktur Supabase yang
memiliki hak database tetap merupakan pihak tepercaya.

### Deployment — wajib sebelum membuka fitur Private

1. Pastikan koneksi menuju **database Reka Ruang**, bukan project Supabase lain.
   Ambil backup dan inspeksi schema produksi, semua RLS dan grant, views,
   fungsi/RPC (terutama SECURITY DEFINER), trigger, relasi proyek di schema lain,
   serta storage bucket `project-files`. Pastikan tidak ada jalur lain yang
   mengekspos proyek, transaksi, agregat, dokumen, atau file private. Views
   terkait harus mengikuti RLS (security_invoker) atau tidak dapat diakses
   akun aplikasi. Periksa hak role dan security advisor. Gunakan
   `inspect_project_privacy.sql` untuk inventaris read-only (hanya metadata,
   tanpa membaca isi proyek).
2. Review `migration_project_privacy.sql` terhadap schema aktual. Jalankan
   terlebih dahulu pada lingkungan pengujian/salinan dengan RLS yang sama.
   Migrasi bersifat atomik dan tidak menambah/mengubah/menghapus tabel, kolom,
   atau isi data lama. Status private disimpan sebagai awalan khusus pada
   kolom `projects.notes` yang sudah tersedia, dengan kepemilikan di
   `created_by`. Migrasi hanya menambah policy restrictive (tidak mengganti
   policy lama), trigger penjaga akses tetap, dan RPC kesiapan. Catatan
   internal, metadata volume, RAB dan bagi hasil tetap dipertahankan.
3. Uji dengan dua akun berbeda A dan B, bukan menggunakan service_role:
   - Keduanya membuat proyek Tim; keduanya tetap dapat mengakses data Tim.
   - A dan B membuat proyek Private; pemilik bisa membaca/mengedit dan
     menambah transaksi, progress, dokumen, file, BAST, RAB dan bagi hasil.
   - Akun lain tidak dapat SELECT/UPDATE/DELETE/INSERT terkait proyek private,
     walaupun mengetahui ID proyek, ID transaksi atau nama/path file.
   - Periksa listing storage, signed URL baru, serta download/upload file.
   - Dashboard, laporan, ekspor CSV/JSON, kanban dan pencarian tidak
     menampilkan data private milik akun lain. Logout dan login ulang
     dengan akun berbeda tidak menyisakan modal/data akun sebelumnya.
   - Coba memalsukan creator, mengubah flag private atau memindahkan pemilik
     melalui API; harus ditolak. Coba akses tanpa autentikasi.
   - Pastikan fungsi nomor dokumen, transaksi aset, popup dan proyek lama
     masih berjalan.
4. Setelah pemeriksaan sukses, terapkan migration ke production lalu deploy
   frontend. Tanpa RPC kesiapan yang berasal dari migrasi, Private tetap
   dinonaktifkan dan aplikasi tidak akan menyimpan permintaan private
   sebagai proyek Tim.

Tes frontend lokal: `node --test tests/project-privacy.test.cjs`.
Tes tersebut memakai mock untuk mensimulasikan dua akun dan tidak menggantikan
uji isolasi RLS/Storage pada database asli. Jangan mengaktifkan fitur sebelum
uji database dan keamanan berhasil.



## Format input rupiah

Kolom nominal rupiah menampilkan pemisah ribuan Indonesia saat diketik (contoh 12.500.000). Saat form dibaca, `rrRupiahFormValues` mengembalikan string angka polos sehingga logika yang sudah ada tetap mengonversinya ke angka numerik. Nilai database, metadata dan penyimpanan browser tetap menggunakan format lama. Kolom ukuran, volume, persentase, jumlah unit, nomor telepon dan tanggal tidak ikut diformat. Addendum tetap dapat bernilai negatif; kolom opsional yang kosong tetap kosong/null. Validasi nilai minimum dan kelipatan sebelumnya dipertahankan. Tidak diperlukan migrasi database.

Tes: `node --test tests/project-privacy.test.cjs tests/rupiah-input.test.cjs`.



## Estimasi biaya otomatis dari Master Pricelist (26 Des 2026)

- Master (browser lokal) menyimpan harga jual dan biaya bahan, design, aset, lainnya per satuan. Pilihan biaya jasa: standar Rp500.000, edging Rp600.000, HPL luar + dalam + edging Rp700.000 per satuan volume (m lari kitchen standar, m² lainnya). Master lama tetap berlaku tanpa mengarang biaya yang belum diisi.
- Tambah rincian pekerjaan melalui tab Volume Pekerjaan, pilih master, sesuaikan finishing/tarif jasa dan biaya lain. Master disalin sebagai snapshot per item, sehingga perubahan master tidak mengubah proyek lama. Nilai 0 berarti tidak ada biaya; kosong berarti belum diketahui.
- RAB & Termin memakai jumlah otomatis per kategori jika seluruh item sudah memiliki angka kategori. Isian RAB yang tersimpan merupakan override manual, termasuk nol; kosongkan untuk kembali otomatis. Subtotal kategori yang belum lengkap tidak dianggap anggaran penuh. Modal manual item lama tetap ada; modal otomatis lengkap digunakan di tabel volume. Tidak ada perubahan transaksi aktual atau bagi hasil, dan tidak ada migrasi basis data.
