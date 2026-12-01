# Task List — r/CaseClosed

> Sprint: Sel 1 Des – Sel 8 Des 2026 · Acuan: [PRD.md](PRD.md)
> **Dev A** = server / TypeScript / konten · **Dev B** = Unity / visual / build

Status: `[ ]` belum · `[~]` dikerjakan · `[x]` selesai · `[!]` blocked (tulis alasannya)

---

## 0. Aturan Main Biar Nggak Conflict

### 0.1 Kepemilikan file (paling penting)
Setiap file punya **satu pemilik**. Yang bukan pemilik **tidak mengedit** file itu. Kalau butuh perubahan, minta ke pemiliknya lewat chat/issue.

| Path | Pemilik | Catatan |
|---|---|---|
| `src/server/**` | **A** | API, generator, solver, Redis, scheduler |
| `src/shared/types/api.ts` | **A** | Sumber kebenaran kontrak API (lihat 0.2) |
| `src/shared/i18n/{en,id}/case.json` | **A** | Teks kasus: pernyataan, bukti, tema, hasil |
| `src/shared/i18n/{en,id}/ui.json` | **B** | Teks UI: tombol, label, onboarding |
| `src/shared/mocks/*.json` | **A** | Contoh respons API untuk Dev B (digenerate dari kode A) |
| `devvit.json`, `package.json`, `tsconfig*.json` | **A** | |
| `tests/**` | **A** | |
| `unity/**` | **B** | Seluruh project Unity |
| `src/client/public/Build/**` | **B** | Hasil export Unity, **hanya B yang commit** |
| `src/client/script.ts`, `src/client/index.html` | **B** | Loader WebGL |
| `docs/API.md` | **A** | Penjelasan endpoint untuk B |
| `docs/TASKS.md` | Bersama | Masing-masing hanya mengubah baris task miliknya |
| `README.md`, `.gitignore`, `.gitattributes` | **A** | Dibuat A di hari pertama |

### 0.2 Kontrak API
- Kontrak = `src/shared/types/api.ts` (TS) dan **cerminannya** `unity/Assets/Scripts/Api/ApiTypes.cs` (C#, milik B).
- Kontrak **dikunci di sinkron S1 (akhir D1)**. Setiap respons punya field `v` (versi kontrak, mulai `1`).
- Perubahan setelah dikunci:
  1. A menulis usulan di chat dengan format `CONTRACT CHANGE: <endpoint> <field> <alasan>`.
  2. B setuju.
  3. A update `api.ts` + mock + naikkan `v`.
  4. B update `ApiTypes.cs`.
- **Hanya menambah field, jangan mengganti atau menghapus** sampai setelah submit. Unity harus mengabaikan field yang tidak dikenal.

### 0.3 Mock-first
- A men-generate `src/shared/mocks/` dari generator asli (bukan diketik manual). Isinya respons `init`, `inspect`, `ask`, `refute` (benar & salah), `accuse` (salah, benar, perfect, gagal).
- B membangun semua layar Unity memakai mock lewat flag `USE_MOCK` di `DevvitBridge.cs`, lalu beralih ke API asli di S2.

### 0.4 Git workflow
- `main` selalu bisa di-build dan dijalankan (`npm run dev`).
- Branch: `a/<task-id>-<slug>` dan `b/<task-id>-<slug>`, misal `a/A05-refute-api`.
- PR kecil (≤ 1 hari kerja). Merge sendiri boleh jika hanya menyentuh file milik sendiri. Wajib review partner jika menyentuh `api.ts`, `mocks/`, atau `ui.json`/`case.json` keys.
- Commit build Unity (`src/client/public/Build/**`) **terpisah** dengan prefix `build:`. Jangan dicampur commit kode.
- Unity: **Asset Serialization = Force Text**, **Version Control = Visible Meta Files**, aset biner besar lewat **Git LFS** (`*.png *.psd *.wav *.ogg *.unityweb *.wasm`).
- Rebase/pull `main` setiap pagi sebelum mulai kerja.

### 0.5 Format key i18n (dikunci di S1)
```
case.theme.<themeId>.title / .brief / .verb
case.stmt.<trait>.<self|other>.<true|false>     params: {o}
case.ev.<evidenceKind>.name / .found
case.decoy.<objectId>
case.twist.<twistId>.name / .desc
case.result.<outcome>
ui.<screen>.<element>
```
Server **tidak pernah** mengirim kalimat jadi ke Unity, hanya `{key, params}`.
Aturan resolusi parameter ID (`{room}`, `{evidence}`, `{o}`/`{suspect}`, dll.) di `StringTable.cs` lihat [docs/API.md — Parameter yang berisi ID](API.md#parameter-yang-berisi-id).

---

## 1. Titik Sinkron

| ID | Kapan | Agenda | Keluaran |
|---|---|---|---|
| **S1** | Akhir D1 (Sel 1 Des) | Review `api.ts`, mock, format key i18n | Kontrak v1 **dikunci** |
| **S2** | Akhir D3 (Kam 3 Des) | Unity ↔ API asli pertama kali | TKP + Interogasi + Bantah! jalan end-to-end |
| **S3** | Akhir D4 (Jum 4 Des) | Loop lengkap di subreddit uji, EN + ID | Build bisa dimainkan orang lain |
| **S4** | Akhir D5 (Sab 5 Des) | **Feature freeze** | Setelah ini hanya bugfix + polish |
| **S5** | Akhir D7 (Sen 7 Des) | Release candidate | Build final dikunci |

Di luar itu: stand-up 15 menit tiap pagi (kemarin, hari ini, blocker).

---

## 2. Task Dev A — Server / TS / Konten

| ID | Hari | Task | Depends | Definition of done |
|---|---|---|---|---|
| A-01 | D1 | [x] Inisialisasi project dari template Unity Devvit, push ke repo, set `.gitignore` + `.gitattributes` (LFS) + `README` | – | B bisa clone dan `npm run dev` jalan |
| A-02 | D1 | [x] `src/shared/types/api.ts` v1 untuk semua endpoint PRD §4.2 | – | Direview B di S1 |
| A-03 | D1 | [x] `caseGenerator.ts` + `solver.ts` v2: tersangka, bukti, pernyataan, relasi `refutes`, twist Senin/Selasa/Rabu/Sabtu/Minggu-ringan | – | Fungsi murni, tanpa Redis |
| A-04 | D1 | [x] Unit test solver: 10.000 seed × 5 twist, solusi tepat 1, waktu p99 ≤ 200 ms | A-03 | `npm test` hijau (KPI K1) |
| A-05 | D1 | [x] Script `npm run mocks` → tulis `src/shared/mocks/*.json` dari generator | A-02, A-03 | Mock dikirim ke B sebelum S1 |
| A-06 | D2 | [x] Serializer `toPublicCase()` + test: tidak ada `truth/isLie/culprits/fake/refutes` | A-03 | Test gagal jika ada field rahasia bocor |
| A-07 | D2 | [ ] Sesi Redis `sess:{date}:{user}` (SET NX), `GET /api/init`, resume saat refresh | A-02 | Refresh tidak mereset progres |
| A-08 | D2 | [ ] `POST /api/inspect`, `POST /api/ask` | A-07 | Bisa dites via curl |
| A-09 | D2 | [ ] `POST /api/refute` + Kredibilitas | A-07 | Benar/salah + pernyataan tambahan |
| A-10 | D2 | [ ] `POST /api/accuse` + perhitungan skor PRD §2.4 di server | A-07 | Skor client diabaikan, test rumus skor |
| A-11 | D3 | [~] `docs/API.md`: contoh request/response + error code | A-07..A-10 | B paham tanpa harus baca kode server |
| A-12 | D3 | [ ] Tulis template kasus **EN** (≥ 4 tema) + `en/case.json` | A-03 | Semua key di generator ada di JSON |
| A-13 | D3 | [ ] Bantu B integrasi API asli (on-call) | – | **S2** lulus |
| A-14 | D4 | [ ] Terjemahan **ID**: `id/case.json` | A-12 | |
| A-15 | D4 | [ ] Script CI `npm run i18n:check`: key EN = key ID, untuk `case.json` dan `ui.json` | A-12 | Gagal jika ada key hilang |
| A-16 | D4 | [ ] Deploy ke subreddit uji (`npm run deploy` / playtest) | – | **S3** lulus |
| A-17 | D5 | [ ] Scheduler `daily-post` 00:00 UTC + `daily-recap` 00:05 UTC (comment pin) | A-16 | Post & rekap muncul otomatis |
| A-18 | D5 | [ ] `POST /api/share` (comment hasil, 1× per kasus, sesuai bahasa pemain) | A-10 | |
| A-19 | D5 | [ ] Leaderboard `GET /api/leaderboard` day/week, streak, rank | A-10 | |
| A-20 | D5 | [ ] `POST /api/settings` (lang, flairOptIn) + `setUserFlair` | A-19 | Flair hanya jika opt-in |
| A-21 | D5 | [ ] Statistik `stats:{date}` (played, finished, shares, accuse per tersangka) | A-10 | Dipakai layar Hasil & rekap |
| A-22 | D6 | [ ] Hardening: rate limit 10 req/s, tolak aksi di luar urutan, flag `accuse` < 15 detik | A-07..A-10 | Test edge case |
| A-23 | D6 | [ ] Uji 7 tanggal berturut-turut (ganti tanggal di test) + uji pergantian hari UTC saat sedang main | A-17 | Tidak ada sesi rusak |
| A-24 | D7 | [ ] Playtest 5 orang (EN + ID), kumpulkan data K2 & K4, bugfix server | S3 | |
| A-25 | D7 | [ ] *(Stretch)* Phantom Mod: keping petunjuk per user | S4 hijau | Hanya jika semua task wajib selesai |
| A-26 | D8 | [ ] Deskripsi submission + cek Devvit Rules | – | Submit |

---

## 3. Task Dev B — Unity / Visual / Build

| ID | Hari | Task | Depends | Definition of done |
|---|---|---|---|---|
| B-01 | D1 | [~] Setup Unity 6 (Web), Force Text + Visible Meta, folder `unity/`, export pertama ke `src/client/public/Build` sesuai template. Sample sudah dimuat di Chromium lokal | A-01 | Sample berjalan di Reddit lewat `npm run dev` |
| B-02 | D1 | [~] Art direction: palet, 2 font (Latin Extended, di-subset), 1 mockup layar TKP. [Draft siap direview](../unity/DESIGN.md) | – | Disetujui A |
| B-03 | D1 | [~] Review `api.ts` + mock + format key i18n. Kontrak v1, mock, dan panduan API tersedia di dev | A-02, A-05 | **S1**: kontrak dikunci |
| B-04 | D2 | [x] `ApiTypes.cs` (cermin `api.ts` v1) + `DevvitBridge.cs` dengan flag `USE_MOCK` | B-03 | Bisa parse semua file mock |
| B-05 | D2 | [x] `StringTable.cs`: load `en/id` (`case.json` + `ui.json`), `T(key, params)`, fallback ke EN | B-03 | Key hilang tampil sebagai `[key]`, bukan crash |
| B-06 | D2 | [x] Sprite modular tersangka (kepala, rambut ×4, aksesori ×3, baju) + `SuspectAvatar` dari data `look` | B-02 | 4 tersangka mock tampil benar |
| B-07 | D2 | [x] Scene **TKP**: 7 hotspot (≥ 44 px), tray bukti, animasi kartu ≤ 500 ms, toast | B-04 | Jalan dengan mock |
| B-08 | D3 | [x] Layar **Interogasi**: lineup, potret, efek mesin ketik (tap untuk skip) | B-06 | |
| B-09 | D3 | [ ] **Bantah!**: pilih pernyataan → pilih bukti, efek benar (zoom + shake), efek salah, HUD Kredibilitas | B-08 | |
| B-10 | D3 | [ ] Matikan `USE_MOCK`, sambungkan ke API asli | A-08, A-09 | **S2** lulus |
| B-11 | D4 | [ ] Layar **Papan**: benang merah tap-tap, catatan otomatis | B-09 | |
| B-12 | D4 | [ ] **Tuduhan** 3 bagian + shake saat salah + sisa kesempatan | B-11, A-10 | |
| B-13 | D4 | [ ] Layar **Hasil**: stempel CASE CLOSED / PERFECT / COLD CASE, skor, bar statistik | B-12 | |
| B-14 | D4 | [ ] Toggle **EN/ID** di intro + menu, isi `en/ui.json` + `id/ui.json` | B-05 | **S3** lulus |
| B-15 | D5 | [ ] Layar Leaderboard (hari/minggu), tombol Share, opt-in flair di menu | A-18, A-19, A-20 | |
| B-16 | D5 | [ ] Onboarding 3 langkah (hanya muncul di main pertama) + layar intro berkas kasus + label twist harian | B-13 | **S4** feature freeze |
| B-17 | D6 | [ ] Juice & SFX: hover/tap feedback, partikel kertas, stempel, bunyi ketik (audio total ≤ 1 MB) | S4 | |
| B-18 | D6 | [ ] Optimasi build ≤ 10 MB: sprite atlas, code stripping High, kompres tekstur | S4 | KPI K3 diuji di Android nyata |
| B-19 | D6 | [~] Loading screen HTML ringan di `index.html` sebelum Unity siap | B-18 | Tidak ada layar kosong saat loading di Devvit |
| B-20 | D7 | [ ] QA layout 360×640, 390×844, desktop; teks ID tidak terpotong | B-14 | Checklist §4 lulus |
| B-21 | D7 | [ ] Bugfix dari playtest, export build final | A-24 | **S5** RC dikunci |
| B-22 | D8 | [ ] Video demo opsional 45–55 detik (EN) | S5 | Tampilkan gameplay nyata dan sertakan tautan publik jika disertakan dalam submission |

---

## 4. Checklist Integrasi (S3 dan S5)

**Gameplay**
- [ ] Buka post baru → intro tampil ≤ 5 detik (Android 4G)
- [ ] TKP: semua bukti bisa ditemukan, pengalih menampilkan teks
- [ ] Interogasi: semua tersangka memberi 2 pernyataan
- [ ] Bantah! benar membuka pernyataan baru, salah mengurangi Kredibilitas
- [ ] Tuduhan salah 3× → COLD CASE, benar → CASE CLOSED, lengkap → PERFECT
- [ ] Refresh di tengah permainan melanjutkan sesi
- [ ] Main kedua kali di hari yang sama → langsung ke layar Hasil

**Reddit**
- [ ] Share memposting 1 comment tanpa spoiler, tombol nonaktif setelahnya
- [ ] Flair hanya muncul jika opt-in
- [ ] Post harian + rekap muncul otomatis di subreddit uji

**Bahasa**
- [ ] Default EN untuk akun baru
- [ ] Ganti ke ID tersimpan setelah reload dan di perangkat lain
- [ ] `npm run i18n:check` hijau
- [ ] Tidak ada teks terpotong di 360×640 (EN dan ID)

**Keamanan**
- [ ] Respons `/api/init` tidak memuat field rahasia (cek manual di DevTools)
- [ ] Mengirim skor palsu dari client tidak mengubah leaderboard

---

## 5. Kalau Ada yang Molor

Urutan yang dipotong (paling atas dipotong duluan):
1. A-25 Phantom Mod
2. B-17 sebagian SFX (pertahankan stempel + shake)
3. Twist Minggu "Cold Case" → pakai twist Senin dengan 5 tersangka
4. `id/case.json` hanya 2 tema (UI tetap dua bahasa)
5. B-11 benang merah → cukup catatan otomatis + pilih tersangka

**Tidak boleh dipotong:** solver unik (A-04), anti-cheat dasar (A-06, A-10), Bantah! (B-09), Share (A-18/B-15), build ≤ 10 MB (B-18).
