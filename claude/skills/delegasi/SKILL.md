---
name: delegasi
description: WAJIB dipakai saat user menyebut "worker", "delegasikan", "kasih ke worker", atau "suruh agent lain". Di sini worker berarti sesi Claude lain di tab Herdr sendiri, jadi JANGAN pakai tool Agent (sub-agent) sebagai gantinya. Jangan dipakai atas inisiatif sendiri kalau user tidak meminta, karena worker memakai kuota Claude user.
---

# Delegasi ke worker

Worker adalah sesi Claude terpisah (Sonnet, mode auto) di tab baru. User memantaunya dari halaman Worker dan Kanban di Herdr.

Jalankan satu perintah per tugas:

```bash
/opt/homebrew/bin/python3 ~/.config/herdr-app/hub/hub.py worker <<'TUGAS'
{"nama": "Judul pendek", "folder": "/path/absolut/project", "jenis": "bug", "tugas": "Isi tugas lengkap"}
TUGAS
```

- `jenis`: `fitur`, `bug`, `refactor`, `riset`, `konten`, `review`, atau `lainnya`.
- Worker tidak melihat percakapan ini. Tulis di `tugas`: tujuan, file yang relevan, batasan dari user, dan cara tahu kalau sudah selesai. Pakai `\n` untuk baris baru; isinya harus JSON yang valid.
- Jangan tulis password atau API key.

Hasilnya:

- `jalan`: worker sudah mulai di terminal yang disebut.
- `antre`: belum mulai, lihat `alasan`. Maksimal 2 worker jalan bersamaan, satu per repo, dan ditahan saat kuota Claude 95%. Worker mulai sendiri begitu bisa. Jangan kirim ulang.
- Kalau antre karena repo sedang dipakai, hanya user yang bisa mengizinkan git worktree, lewat kartunya di Kanban.

Setelah mendelegasikan, beri tahu user apa yang diserahkan, lalu lanjutkan pekerjaanmu. Jangan menunggu atau mengecek terus: laporan worker masuk sendiri sebagai pesan. Selama worker jalan, jangan ubah file yang sedang ia kerjakan. Periksa hasilnya sebelum bilang ke user bahwa tugasnya beres.
