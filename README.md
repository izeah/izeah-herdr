# izeah-herdr

Tema [Herdr](https://herdr.dev) milik Izeah. Dibuat dan diuji di Herdr 0.1.21, macOS.

![izeah-herdr](herdr-app/layouts/izeah-herdr.svg)

## Pasang

Butuh Herdr (sudah pernah dibuka sekali), Claude Code, Python 3.9+, git, dan `gh` (untuk halaman PR, login dulu dengan `gh auth login`).

```sh
git clone https://github.com/izeah/izeah-herdr.git
cd izeah-herdr
python3 pasang.py
```

Atau minta ke Claude Code: "pasang tema Herdr dari https://github.com/izeah/izeah-herdr, ikuti README-nya".

Installer menyalin file lama yang berbeda ke `~/.config/herdr-app-backup/`, lalu mengaktifkan tema. Kalau Herdr sedang tertutup, buka lalu pilih **izeah-herdr** di Settings > Look. Sesi Claude yang sudah jalan perlu dibuka ulang supaya hook-nya aktif.

## Yang terpasang

| Di repo | Ke mana | Isinya |
| --- | --- | --- |
| `herdr-app/layouts`, `themes` | `~/.config/herdr-app/` | Susunan jendela dan warna. Nama file layoutnya `deck-live`, nama di Look `izeah-herdr` |
| `herdr-app/mods` | `~/.config/herdr-app/mods/` | Tampilan: `deck-live` (utama), `deck-git`, `deck-browser` |
| `herdr-app/hub` | `~/.config/herdr-app/hub/` | Mesin Inbox, worker, Changes, PR, Ringkasan, status git, dan tesnya |
| `claude/` | `~/.claude/` | Skill `delegasi`, pembaca kuota, status line |
| `gabung/` | Digabung ke `keys.json`, `settings.json`, dan `~/.claude/settings.json` | Pintasan, setelan tampilan, hook Claude. Setelan lain tidak diubah |

Yang perlu diketahui: hook meneruskan izin dan pertanyaan Claude ke Inbox. Pembaca kuota mengambil token Claude dari Keychain macOS dan hanya mengirimnya ke `api.anthropic.com`. Di luar macOS, kuota dari pembaca itu tidak tersedia.

Yang sengaja tidak disimpan: isi Inbox, riwayat worker, catatan biaya, dan daftar mesin SSH.

## Perbarui repo ini

Setelah tema diubah di Herdr:

```sh
python3 pasang.py ambil
git add -A && git commit -m "Perbarui tema" && git push
```

## Tes

```sh
cd ~/.config/herdr-app
for t in changes git hub summary workers; do python3 hub/test_$t.py; done
node hub/test_ui.mjs
herdr-app check mods/deck-live
```

Dikembangkan dari layout komunitas "Deck" untuk Herdr (herdr.dev/layouts); hak atas bagian aslinya tetap milik pembuatnya.
