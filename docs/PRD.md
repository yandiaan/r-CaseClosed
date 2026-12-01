# PRD — r/CaseClosed

> Daily detective game untuk Reddit Interactive Post (Devvit Web + Unity)
> Event: Reddit Game of the Day Hackathon · Deadline submit: **8 Desember 2026**
> Status: **Draft v0.2** (1 Desember 2026) · Tim: 2 orang (Dev A = server/TS, Dev B = Unity) · Bahasa UI: English (default) + Bahasa Indonesia

---

## 1. Executive Summary

### Problem Statement
Daily game di Reddit kebanyakan berupa tebak kata yang dimainkan sendiri-sendiri. Hasilnya jarang memancing diskusi di comment, dan kontennya sering butuh kurasi manual setiap hari.

### Proposed Solution
**r/CaseClosed** memberi satu kasus kriminal fiktif yang ringan setiap hari, berlatar subreddit tempat game dipasang. Pemain menggeledah TKP, menginterogasi dan membantah tersangka pakai bukti, lalu menuduh pelaku dalam ±2 menit. Kasus dibuat otomatis oleh generator + solver dari seed harian, jadi tidak butuh moderasi manual. Kepingan misteri mingguan ("The Phantom Mod") mendorong pemain berbagi teori di comment section.

### Success Criteria (KPI)
| # | KPI | Target | Cara ukur |
|---|---|---|---|
| K1 | Kasus yang punya **tepat satu solusi** | 100% dari 10.000 seed uji | Unit test solver (CI) |
| K2 | Median durasi satu sesi main | 60–150 detik | Log `start`/`finish` di Redis, subreddit uji |
| K3 | Waktu muat pertama (post dibuka → game interaktif) | ≤ 5 detik di Android kelas menengah via 4G | Uji manual 5× di perangkat nyata, ambil median |
| K4 | Pemain selesai yang menekan **Share** | ≥ 15% | Counter Redis `stats:{date}:shares` / `stats:{date}:finished` |
| K5 | Crash / error fatal saat demo juri | 0 | Checklist QA hari ke-6 dan ke-7 |

---

## 2. User Experience & Functionality

### 2.1 Personas
| Persona | Deskripsi | Kebutuhan utama |
|---|---|---|
| **Redditor kasual** | Scroll feed di HP, mampir 1–2 menit | Paham dalam 10 detik, selesai cepat, ada hasil yang bisa dipamerkan |
| **Puzzle enthusiast** | Suka logika atau misteri, mengejar skor sempurna | Kedalaman (PERFECT CASE), leaderboard, streak |
| **Moderator subreddit** | Memasang app di komunitasnya | Konten otomatis tanpa kerja harian, aman dari penyalahgunaan |
| **Juri hackathon** | Menilai UX, Polish, Reddity, Daily Content | Bisa main sendirian tanpa pemain lain, langsung terasa "Reddit" |

### 2.2 Core Loop (±2 menit)
```
Post harian (cron 00:00 UTC)
  └─ Intro: berkas kasus (judul, sub tuan rumah, twist hari ini)
      ├─ TKP: periksa 7 objek → temukan 3–4 bukti (sisanya pengalih)
      ├─ Interogasi: dengar 2 pernyataan tiap tersangka → BANTAH! pakai bukti
      ├─ Papan: tarik benang merah bukti ↔ tersangka, catatan otomatis
      └─ Tuduh: Pelaku + Cara (ruangan/jam) + Bukti kunci   (3 kesempatan)
  └─ Hasil: CASE CLOSED / PERFECT CASE ⭐ / COLD CASE
      ├─ Skor, rank di sub, statistik tuduhan komunitas
      ├─ Keping petunjuk Phantom Mod (mingguan)
      └─ Share ke comment · Leaderboard · Streak & flair
```

### 2.3 Aturan Game
- **Tersangka:** 3–6 karakter **fiktif**. Nama tanpa awalan `u/`, wajah dirakit dari part modular.
- **Kejujuran:** tersangka jujur selalu benar. Pelaku selalu bohong, kecuali twist mengubahnya.
- **Bantah!:** pilih satu pernyataan, lalu pilih bukti.
  - Benar: tersangka goyah dan muncul pernyataan tambahan (petunjuk baru).
  - Salah: kehilangan 1 **Kredibilitas** dari 3. Kredibilitas 0 berarti tombol Bantah terkunci.
- **Tuduhan:** 3 kesempatan. Komponen **Pelaku** wajib. **Cara** dan **Bukti kunci** opsional, untuk mengejar PERFECT.
- **Twist harian:**

| Hari (UTC) | Twist | Status |
|---|---|---|
| Senin | Pemanasan: 3 tersangka, tanpa twist | MVP |
| Selasa | Bukti palsu: 1 bukti ditanam pelaku | MVP |
| Rabu | Komplotan: 2 pelaku berbohong | MVP |
| Kamis | Saksi pelupa: 1 orang jujur salah ingat jam | v1.1 |
| Jumat | Lampu mati: cari bukti pakai senter | v1.1 |
| Sabtu | Lawan waktu: timer 60 detik, skor ×1,5 | MVP |
| Minggu | Cold Case: 6 tersangka, twist campuran ringan | MVP (versi ringan) |

### 2.4 Skor
```
skor = 1000
     − 250 × tuduhan_salah
     + 100 × bantahan_tepat   − 50 × bantahan_salah
     + 300 jika PERFECT (pelaku + cara + bukti kunci benar)
     + max(0, 300 − 2 × detik)
     × 1,5 jika twist "Lawan waktu"
Gagal (3 tuduhan salah) = 0, streak tetap dihitung karena pemain sudah main.
```

### 2.5 User Stories & Acceptance Criteria

**US-1 — Kasus harian**
*Sebagai Redditor, saya ingin ada kasus baru setiap hari supaya punya alasan kembali.*
- [ ] Cron membuat 1 post per subreddit terpasang pada 00:00 UTC.
- [ ] Semua pemain di subreddit yang sama mendapat kasus identik untuk tanggal yang sama.
- [ ] Kasus menyebut nama subreddit tuan rumah. Tidak ada subreddit lain yang disebut.
- [ ] Moderator tidak perlu melakukan aksi apa pun setelah instalasi.

**US-2 — Menggeledah TKP**
*Sebagai pemain, saya ingin memeriksa objek di TKP supaya mendapat bukti.*
- [ ] 7 hotspot, tap target ≥ 44×44 px.
- [ ] Bukti masuk tray dengan animasi ≤ 500 ms. Objek pengalih menampilkan teks 1 kalimat.
- [ ] Objek yang sudah diperiksa ditandai berbeda (warna atau garis).

**US-3 — Interogasi & Bantah!**
*Sebagai pemain, saya ingin membantah pernyataan pakai bukti supaya merasa seperti detektif.*
- [ ] Setiap tersangka punya 2 pernyataan, tampil dengan efek mesin ketik (bisa di-skip dengan tap).
- [ ] Bantahan divalidasi **server**. Respons ≤ 1 detik (p95).
- [ ] Bantahan benar memicu umpan balik visual (zoom + shake) dan membuka 1 pernyataan tambahan.
- [ ] Sisa Kredibilitas terlihat di HUD.

**US-4 — Papan bukti & tuduhan**
*Sebagai pemain, saya ingin menyusun teori secara visual sebelum menuduh.*
- [ ] Tap bukti lalu tap foto tersangka akan menggambar benang merah. Tap ulang menghapusnya.
- [ ] Semua pernyataan yang sudah didengar tercatat otomatis.
- [ ] Form tuduhan: Pelaku (wajib), Cara, dan Bukti kunci (opsional).
- [ ] Tuduhan salah: shake, sisa kesempatan berkurang, tersangka yang salah ditandai.

**US-5 — Hasil & share**
*Sebagai pemain, saya ingin memamerkan hasil saya di comment.*
- [ ] Layar hasil menampilkan: stempel, penjelasan kebohongan pelaku, skor, waktu, rank di sub, dan distribusi tuduhan komunitas.
- [ ] Tombol Share memposting comment hanya setelah pemain menekannya. Isinya hasil berbasis emoji tanpa spoiler nama pelaku.
- [ ] Satu pemain hanya bisa share 1× per kasus.

**US-6 — Streak, rank, flair**
*Sebagai pemain rutin, saya ingin progres saya terlihat oleh komunitas.*
- [ ] Streak bertambah jika pemain menyelesaikan kasus pada hari UTC berturut-turut.
- [ ] Rank: Rookie (0) → Detektif (5 kasus) → Inspektur (15) → Kepala Detektif (40).
- [ ] Flair rank + streak dipasang **hanya jika** pemain mengaktifkan opsi "Tampilkan flair detektif" dan moderator mengizinkan fitur flair.

**US-7 — Main sekali per hari (anti-cheat)**
*Sebagai pemain kompetitif, saya ingin leaderboard yang adil.*
- [ ] Jawaban kasus tidak pernah dikirim ke client sebelum kasus selesai.
- [ ] Satu sesi per user per tanggal (`SET NX`). Refresh melanjutkan sesi, bukan mengulang.
- [ ] Skor dihitung ulang di server dari log aksi. Skor yang dikirim client diabaikan.

**US-8 — Phantom Mod mingguan** *(Stretch)*
*Sebagai komunitas, kami ingin misteri bersama yang berlanjut sepanjang minggu.*
- [ ] Setiap kasus yang selesai memberi 1 keping petunjuk dari pool 3 keping/hari (dipilih per user).
- [ ] Post hari Minggu punya voting dalang. Hasil dibuka pada post Senin.

**US-9 — Statistik komunitas di comment**
*Sebagai moderator, saya ingin thread ramai tanpa kerja manual.*
- [ ] Pada 00:05 UTC, app memposting dan mem-pin comment rekap kasus kemarin: % berhasil, tersangka yang paling sering salah dituduh, detektif tercepat.

**US-10 — Dua bahasa (EN default, ID opsional)**
*Sebagai pemain Indonesia, saya ingin bermain dalam Bahasa Indonesia, sementara pemain global tetap mendapat English.*
- [ ] Bahasa default **English** untuk semua pemain baru.
- [ ] Toggle **EN / ID** di layar intro dan menu. Pilihan disimpan di Redis (`user:{id}.lang`) dan berlaku di semua perangkat.
- [ ] Kasus **identik** di kedua bahasa: server mengirim key teks + parameter, Unity merender dari tabel string. Leaderboard dan statistik digabung lintas bahasa.
- [ ] 100% string UI dan template kasus tersedia di EN dan ID. Build CI gagal jika ada key yang hilang.
- [ ] Teks ID (rata-rata ±20% lebih panjang) tidak terpotong di layar 360×640.
- [ ] Comment Share dan rekap harian memakai bahasa pemain atau English (untuk rekap app).

### 2.6 Non-Goals
- ❌ Multiplayer real-time atau lobby.
- ❌ Memakai user Reddit asli sebagai tersangka, pelaku, atau saksi (cameo opt-in ditunda).
- ❌ Memakai comment atau post asli sebagai bukti.
- ❌ Input teks bebas di dalam game. Ekspresi pemain lewat comment Reddit asli saja.
- ❌ Editor kasus untuk moderator (pasca-hackathon).
- ❌ Monetisasi, IAP, atau Reddit Gold.
- ❌ Bahasa selain English dan Bahasa Indonesia.
- ❌ Deteksi bahasa otomatis dari akun Reddit (default selalu EN, pemain memilih sendiri).

---

## 3. Content Generation Requirements (pengganti "AI System")

Tidak ada LLM. Konten dibuat oleh **generator prosedural + solver** deterministik.

### 3.1 Model Kasus
```ts
Case {
  date, caseNo, twist, theme: {title, verb, placeLabel},
  suspects: [{id, name, look: {skin, hair, style, shirt, acc}}],
  rooms: string[4], slots: ["01:00","02:00","03:00","04:00"],
  // rahasia — hanya di server:
  culprits: id[], truth: {[suspectId]: {room@slot, traits}},
  evidence: [{id, kind, refutes?: stmtId, fake?: bool}],
  statements: [{id, by, subj, claim, isLie}],
  keyEvidenceIds: id[], method: {room, slot}
}
```

### 3.2 Algoritma
1. `rng = mulberry32(hash(SERVER_SECRET + subredditId + date))`.
2. Pilih tema, twist (berdasarkan hari), jumlah tersangka, lalu acak kebenaran: atribut dan posisi ruangan × jam.
3. Bangkitkan bukti dari kebenaran pelaku. Jika twist Selasa, tambah 1 bukti palsu.
4. Bangkitkan pernyataan: jujur = sesuai kebenaran, pelaku = negasi.
5. **Solver brute force** mencoba semua hipotesis pelaku (atau pasangan pelaku untuk twist Rabu) dan semua kemungkinan bukti palsu. Hipotesis valid jika semua constraint konsisten.
6. Terima kasus hanya jika: solusi **tepat 1**, ada ≥ 1 tersangka pengecoh (cocok ≥ 2 bukti), dan setiap bukti kunci membantah ≥ 1 pernyataan. Jika tidak, ulangi (maks 5.000 percobaan, lalu fallback ke seed + "x").

### 3.3 Evaluation Strategy
| Uji | Target |
|---|---|
| Keunikan solusi, 10.000 seed × 7 twist | 100% |
| Waktu generate p99 (server Devvit) | ≤ 200 ms |
| Variasi: pasangan (tema, pelaku-pernyataan) unik dalam 30 hari berturut-turut | ≥ 90% |
| Playtest 5 orang × 3 kasus: tingkat selesai | 60–85% (bukan terlalu mudah atau terlalu susah) |
| Playtest: "kasus terasa adil" (skala 1–5) | rata-rata ≥ 4 |

---

## 4. Technical Specifications

### 4.1 Arsitektur
```
┌──────────── Reddit Interactive Post (webview) ────────────┐
│  Unity 6 WebGL build  (render, input, animasi, audio)      │
│    DevvitBridge.cs ── UnityWebRequest ──┐                  │
└─────────────────────────────────────────┼──────────────────┘
                                          ▼
┌──────────── Devvit Web server (Node, TypeScript) ──────────┐
│  /api/*  (Hono/Express)                                    │
│   ├─ caseGenerator.ts + solver.ts   (shared, unit-tested)  │
│   ├─ session & scoring                                     │
│   ├─ redis   (state, leaderboard, stats)                   │
│   └─ reddit  (user, snoovatar, comment, flair, post)       │
│  Scheduler: daily-post (00:00 UTC), daily-recap (00:05)    │
└────────────────────────────────────────────────────────────┘
```
**Prinsip:** Unity adalah renderer yang tidak tahu jawaban. Semua logika kebenaran ada di TypeScript server, jadi tidak ada logika yang ditulis ganda di C#.

### 4.2 API (semua di bawah `/api/`)
| Method | Path | Body | Respons |
|---|---|---|---|
| GET | `/api/init` | – | `{user:{name, snoovatarUrl?, streak, rank, lang}, case: PublicCase, session: SessionState}` |
| POST | `/api/settings` | `{lang?: "en"\|"id", flairOptIn?: bool}` | `{ok}` |
| POST | `/api/inspect` | `{objectId}` | `{evidence?: Evidence, text}` |
| POST | `/api/ask` | `{suspectId}` | `{statements: Statement[]}` |
| POST | `/api/refute` | `{statementId, evidenceId}` | `{correct, newStatement?, credibility}` |
| POST | `/api/accuse` | `{culpritIds, method?, keyEvidenceId?}` | `{correct, perfect?, triesLeft, result?: Result}` |
| POST | `/api/share` | – | `{commentUrl}` |
| GET | `/api/leaderboard` | `?scope=day\|week` | `{top: Entry[], me: Entry}` |

`PublicCase` tidak memuat `truth`, `isLie`, `culprits`, `fake`, maupun `refutes`. Field ini diverifikasi lewat unit test serializer.

**Lokalisasi:** semua teks di respons API berbentuk `{key, params}`, bukan kalimat jadi. Contoh: `{key:"stmt.cat.self.false", params:{}}` atau `{key:"stmt.night.other.true", params:{o:"Kopi Susu"}}`. Server tidak tahu bahasa pemain kecuali untuk comment Share/rekap. Tabel string tinggal di `shared/i18n/{en,id}.json` dan dipakai bersama oleh server (comment) dan Unity (UI).

### 4.2b Lokalisasi di Unity
- Pakai tabel JSON sederhana (`StringTable.cs`, ±50 baris), bukan Unity Localization package, supaya build tetap kecil.
- Font harus mencakup Latin Extended. Satu font display + satu font body, keduanya di-subset.
- Teks UI pakai TextMeshPro auto-size dengan batas minimum 12 pt.

### 4.3 Skema Redis
| Key | Tipe | Isi |
|---|---|---|
| `case:{date}` | string (JSON) | Kasus lengkap (cache generator) |
| `post:{postId}` | string | tanggal kasus |
| `sess:{date}:{userId}` | hash | `start, inspected, asked, refutes, cred, tries, done, score` |
| `lb:{date}` / `lb:week:{isoWeek}` | zset | skor |
| `user:{userId}` | hash | `streak, best, lastDate, solved, perfect, flairOptIn, lang` |
| `stats:{date}` | hash | `played, finished, perfect, shares, accuse:{suspectId}` |
| `phantom:{isoWeek}` | hash | keping per user, vote |

Batas yang relevan (Devvit docs): Redis 5 GB/instalasi, request ≤ 4 MB, respons ≤ 10 MB, waktu request ≤ 30 detik, maks 10 recurring job scheduler.

### 4.4 Integrasi Reddit
- `reddit.getCurrentUsername()` / `getSnoovatarUrl()`: identitas pemain. Snoovatar opsional sebagai avatar detektif, **perlu uji loading tekstur di WebGL**.
- `submitComment`: Share & rekap harian. Sebelum app disetujui Reddit, comment terposting dari akun app dengan atribusi nama pemain di teks.
- `setUserFlair`: rank flair, khusus opt-in.
- `submitPost` via scheduler: post harian.

### 4.5 Build Unity
- Unity 6 (sesuai template resmi), Web platform, URP 2D atau Built-in.
- Kompresi sesuai template: `.data`/`.wasm` GZip + Decompression Fallback, `.framework.js` tanpa kompresi.
- **Anggaran ukuran build: ≤ 10 MB** total (aset sprite atlas, audio mono OGG ≤ 1 MB total, code stripping High).
- Target 60 fps di Android kelas menengah. Minimum yang dapat diterima: 30 fps.
- Layout portrait-first, tetap berfungsi di desktop (letterbox).

### 4.6 Security & Privacy
- Seed memakai `SERVER_SECRET` (Devvit secret), sehingga kasus tidak bisa diprediksi dari tanggal.
- Rate limit: ≤ 10 request/detik per user. Aksi di luar urutan logis ditolak.
- Validasi waktu: `accuse` < 15 detik setelah `start` tidak masuk leaderboard (ditandai mencurigakan).
- Hanya menyimpan userId, username, dan statistik game. Tidak ada data sensitif.
- Patuh Devvit Rules: karakter fiktif, tanpa trademark pihak lain, tanpa teks bebas di dalam app, comment beratribusi pemain.
- Konten kasus ringan dan non-kekerasan (pencurian award, spoiler, downvote).

---

## 5. Risks & Roadmap

### 5.1 Rencana Sprint (1–8 Desember 2026)
Dua jalur paralel. **Kontrak API (§4.2) + format key i18n dikunci di akhir D1** supaya kedua jalur tidak saling menunggu. Dev B memakai mock JSON sampai API siap.

| Hari | Tanggal | Dev A — Server / TS / konten | Dev B — Unity / visual | Definition of done |
|---|---|---|---|---|
| D1 | Sel 1 Des | Setup template, `caseGenerator` + `solver` v2 + unit test | Setup Unity 6 Web, `DevvitBridge`, art direction + sprite modular | K1 lulus di 10.000 seed; kontrak API dikunci |
| D2 | Rab 2 Des | API `init/inspect/ask/refute/accuse`, sesi Redis | Scene TKP + tray bukti (pakai mock JSON) | API bisa dimainkan lewat curl |
| D3 | Kam 3 Des | Template kasus EN, tabel `en.json`, scoring | Interogasi + Bantah! + `StringTable` | Bantah! jalan end-to-end |
| D4 | Jum 4 Des | Template kasus ID (`id.json`), cek key lengkap di CI | Papan + Tuduhan + Hasil + toggle EN/ID | Loop lengkap di subreddit uji, dua bahasa |
| D5 | Sab 5 Des | Share, leaderboard, streak, flair, scheduler post + rekap | Layar leaderboard, onboarding 3 langkah | Post otomatis muncul jam 00:00 UTC · **feature freeze** |
| D6 | Min 6 Des | Hardening: rate limit, anti-cheat, test edge case | Juice/SFX, optimasi build ≤ 10 MB, uji HP | K3 tercapai |
| D7 | Sen 7 Des | Playtest 5 orang (EN + ID), bugfix | Bugfix UI, cek teks ID tidak terpotong | K5 checklist lulus |
| D8 | Sel 8 Des | Deskripsi submission | Video demo | **Submit** sebelum deadline |

### 5.2 Phased Rollout
- **MVP (hackathon):** US-1 s/d US-7, US-9. Twist Senin/Selasa/Rabu/Sabtu/Minggu-ringan.
- **v1.1:** Phantom Mod (US-8), twist Kamis/Jumat, denah + garis waktu interaktif penuh, lencana.
- **v2.0:** editor kasus moderator, cameo saksi opt-in, kasus multi-bab, musim/season leaderboard.

### 5.3 Technical Risks
| Risiko | Dampak | Mitigasi |
|---|---|---|
| Generator menghasilkan kasus tidak adil atau membosankan | Gagal di UX & Daily Content | Dikerjakan D1, solver + metrik variasi, playtest D7 |
| Build Unity terlalu besar, loading lama di HP | Kesan pertama buruk | Anggaran 10 MB, loading screen HTML ringan, uji D6 |
| Snoovatar gagal dimuat di WebGL | Fitur avatar hilang | Fallback ke avatar modular fiktif |
| Batas API comment/flair sebelum app disetujui | Share kurang "native" | Atribusi nama pemain di teks comment, flair opt-in |
| Scope creep (denah, Phantom Mod) | Tidak selesai | Feature freeze akhir D5. Stretch hanya jika D1–D5 hijau |
| Logika terduplikasi C# ↔ TS | Bug inkonsisten | Unity tidak memuat logika kebenaran sama sekali |
| Dua bahasa menggandakan kerja penulisan konten | D3–D4 molor | Template ditulis EN dulu, ID diterjemahkan dari tabel yang sama; jika mepet, ID hanya untuk UI + 2 tema kasus |
| Teks ID lebih panjang, UI terpotong | Polish turun | Auto-size TMP, uji di 360×640 pada D7 |
| Dua dev saling menunggu | Waktu terbuang | Kontrak API + mock JSON di D1, sinkron harian 15 menit |

---

## 6. Open Questions
1. ~~Pembagian peran~~ → **Terjawab:** Dev A = pemilik repo (server/TS/konten), Dev B = rekan (Unity/visual/aset 2D). Detail task di [TASKS.md](TASKS.md).
2. **Gaya visual final:** noir krem-hitam-merah (seperti prototipe) atau alternatif lain?
3. **Subreddit uji:** sudah punya? Butuh untuk scheduler dan playtest.
4. **Flair:** apakah moderator subreddit uji mengizinkan app mengatur flair user?

---

### Lampiran
- Prototipe HTML (logika v1, belum ada Bantah!/twist): [`../prototype/case-closed.html`](../prototype/case-closed.html)
- Template resmi: developers.reddit.com/new → Unity · contoh proyek `reddit/devvit-unity-project`
