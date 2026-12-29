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

## Credits

Tema ini terinspirasi dari [herdr-deck](https://github.com/AlphaNoxLuna/herdr-deck) karya [AlphaNoxLuna](https://github.com/AlphaNoxLuna). Repo ini bukan fork, tapi sebagian kodenya berasal dari herdr-deck dan sudah diubah, dipakai di bawah [lisensi MIT](https://github.com/AlphaNoxLuna/herdr-deck/blob/main/LICENSE). Salinan lisensinya ada di [LICENSE-herdr-deck](LICENSE-herdr-deck).

Terima kasih, AlphaNoxLuna!

## Lisensi

[MIT](LICENSE) © 2026 Izeah. Bagian yang berasal dari herdr-deck tetap © 2026 AlphaNoxLuna, juga [MIT](LICENSE-herdr-deck).
