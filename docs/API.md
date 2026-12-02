# Panduan Kontrak API — r/CaseClosed (v1)

> Panduan implementasi `ApiTypes.cs` dan `DevvitBridge.cs` untuk **Dev B (Unity/C#)** tanpa perlu membaca kode server.
> Sumber kebenaran: [`src/shared/types/api.ts`](../src/shared/types/api.ts) (kontrak **v1**) · Mock: [`src/shared/mocks/`](../src/shared/mocks/) · Acuan: [PRD.md](PRD.md) (§2.3, §2.4, §4.2) & [TASKS.md](TASKS.md) (§0.2, §0.3, §0.5).

---

## 1. Ringkasan

- **Base path:** semua endpoint berada di bawah `/api` (dipanggil relatif dari WebGL host Devvit, mis. `/api/init`, `/api/inspect`).
- **Method & Content-Type:**
  - Endpoint baca memakai `GET` (tanpa body).
  - Endpoint aksi/mutasi memakai `POST` dengan header `Content-Type: application/json` dan body JSON.
  - Semua respons (sukses maupun error) berformat `application/json`.
- **Versi kontrak (`v`):** setiap respons API — termasuk `ApiErrorResponse` — wajib memiliki field `v: 1` (`ApiVersion`).
- **Forward compatibility (additive-only):** Unity **wajib mengabaikan field JSON yang tidak dikenal**. Setelah kontrak v1 dikunci, server hanya boleh menambah field baru, tidak menghapus atau mengganti field lama.
- **Lokalisasi (`LocText`):** server **tidak pernah** mengirim kalimat jadi ke Unity. Semua teks yang tampil ke pemain berbentuk `LocText`:
  ```json
  { "key": "case.stmt.location.self.true", "params": { "room": "archive_desk", "slot": "02:00" } }
  ```
  Unity merendernya lewat `StringTable.cs` dari `src/shared/i18n/{en,id}/{case,ui}.json` (`TASKS.md §0.5`). Jika sebuah key tidak ditemukan, fallback ke EN, lalu tampilkan `[key]` (jangan crash).
- **Kebijakan `null` eksplisit:** kontrak v1 memakai `T | null` eksplisit alih-alih field opsional yang hilang dari JSON — jadi field tetap dikirim dengan nilai `null` bila kosong (contoh: `"evidence": null`, `"result": null`). Satu-satunya pengecualian adalah `LocText.params` yang bersifat opsional (`params?`) dan boleh dihilangkan atau berupa `{}`. Pada sisi request `POST`, validator server (`checkExactKeys`) **mewajibkan seluruh key kontrak hadir** (termasuk field bernilai `null` pada `/api/accuse`) dan **menolak field asing** dengan `400 BAD_REQUEST`.
- **Keamanan (anti-cheat):** `PublicCase` yang dikirim ke client **tidak pernah** memuat field rahasia (`truth`, `isLie`, `culprits`, `fake`, `refutes`, `keyEvidenceIds`, `method`, `unlockedByStmtId`, atau `kind`/`evidenceId` pada objek TKP yang belum diperiksa). Skor akhir dihitung sepenuhnya di server dari `session.log` + kebenaran `Case` (`src/server/core/score.ts`); field `score` atau field tambahan apa pun dari client ditolak dengan `400 BAD_REQUEST` dan tidak pernah dipakai.

### Status implementasi

Ringkasan status implementasi server saat ini:

| Endpoint / Fitur | Status | Catatan / Task ID |
|---|---|---|
| `GET /api/health` | **Implemented** | Healthcheck utilitas tanpa auth (`{ "ok": true, "service": "case-closed" }`, di luar kontrak v1). |
| `GET /api/init` | **Implemented** | Sesi, kasus harian, profil tersimpan (`user:{userId}`), Snoovatar (best-effort), `stats:{date}.played`, serta `communityStats`/`rankInSub` saat selesai (**A-19 / A-20 / A-21**). |
| `GET /api/player` | **Implemented** | Data hub/menu pemain read-only (`PlayerHubResponse`, `Cache-Control: private, no-store`, kalender 7 hari, avatar detektif); tidak memulai sesi atau menaikkan `stats:{date}.played`. |
| `POST /api/player/avatar` | **Implemented** | Simpan avatar detektif (`arga` \| `nara` \| `elias` \| `amara`) ke profil pemain (`user:{userId}`), otomatis tercermin pada `LeaderboardEntry.avatarId`. |
| `POST /api/inspect` | **Implemented** | Validasi ketat, simpan progres sesi, idempoten (`alreadyInspected`). |
| `POST /api/ask` | **Implemented** | Validasi ketat, kembalikan 2 pernyataan awal + bonus yang terbuka. |
| `POST /api/refute` | **Implemented** | Validasi ketat, cek urutan aksi, kredibilitas, bukti palsu, & pernyataan bonus. |
| `POST /api/accuse` | **Implemented** | Validasi ketat, cek header opsional `x-case-date` (`409 CASE_EXPIRED`), skor 100% server-side; mencatat `accuse:{suspectId}`, memperbarui profil/leaderboard/stats via `onCaseFinished`, serta re-apply flair jika opt-in (**A-19 / A-20 / A-21**). |
| `POST /api/share` | **Implemented** | Validasi `{}` ketat, 1× per kasus per user (`SET NX`), posting comment hasil tanpa spoiler sesuai bahasa pemain, dan increment `stats:{date}.shares` (**A-18**). |
| `GET /api/leaderboard` | **Implemented** | Papan skor harian (`day`) dan mingguan (`week` ISO week) beserta entri `me` dan field opsional `avatarId` (**A-19**). |
| `POST /api/settings` | **Implemented** | Simpan preferensi `lang` / `flairOptIn` (`null` = tidak diubah) dan sinkron flair detektif secara best-effort (**A-20**). |
| Community stats (`stats:{date}`) | **Implemented** | `played`, `finished`, `solvedRate`, `perfectCount`, `shares`, dan `accuseDistribution` (**A-21**). |
| Rate limiting (`429 RATE_LIMITED`) | **Implemented** | Maksimal `10` request/detik per `userId` lewat middleware `/api/*` (kecuali `/api/health`); mengembalikan `429 RATE_LIMITED` + header `Retry-After: 1` (**A-22**). |

**Field yang masih memakai nilai default (di luar MVP / stretch):**

| Lokasi & Field | Nilai saat ini | Catatan |
|---|---|---|
| `result.phantomClue` | `null` | Stretch (US-8, di luar MVP) |

---

## 2. Alur Pemanggilan

### Alur normal satu sesi harian

```text
1. GET  /api/init              → Wajib dipanggil lebih dulu! Ambil profil user, PublicCase hari ini, & SessionState
   └─ (Opsional kapan saja) POST /api/settings → Ubah bahasa (en/id) atau flairOptIn

2. Fase Investigasi (berulang, urutan bebas sesuai progres pemain):
   ├─ POST /api/inspect        → Periksa hotspot TKP (7 objek → bukti atau pengalih)
   ├─ POST /api/ask            → Interogasi tersangka (dapat 2 pernyataan awal + bonus yg sudah terbuka)
   └─ POST /api/refute         → Bantah! pernyataan pakai bukti (benar = pernyataan bonus, salah = -1 Kredibilitas)

3. Fase Tuduhan (maksimal 3 kesempatan):
   └─ POST /api/accuse         → Kirim culpritIds + method (atau null) + keyEvidenceId (atau null)
      ├─ salah & triesLeft > 0 → lanjut investigasi / tuduh lagi (result: null)
      └─ benar ATAU triesLeft == 0 → kasus selesai, terima CaseResult + CaseReveal

4. Layar Hasil (hanya setelah kasus selesai):
   ├─ POST /api/share          → Posting 1 comment hasil tanpa spoiler (maks 1× per kasus)
   └─ GET  /api/leaderboard    → Lihat papan skor ?scope=day atau ?scope=week
```

> **Penting:** seluruh endpoint aksi (`/api/inspect`, `/api/ask`, `/api/refute`, `/api/accuse`) memerlukan sesi yang sudah diinisialisasi untuk tanggal UTC hari ini. Jika dipanggil sebelum `GET /api/init`, server mengembalikan **`409 INVALID_ACTION_ORDER`**.

### Resume saat refresh / buka ulang di tengah permainan

- Setiap kali aplikasi dimuat, Unity selalu memanggil `GET /api/init` lebih dulu.
- Server menyimpan sesi di Redis pada key `sess:{YYYY-MM-DD}:{userId}` memakai `SET NX` dengan TTL **8 hari** (`sessionStore.createIfAbsent`).
  - Dua panggilan `GET /api/init` pertama yang datang bersamaan (concurrent) tetap menghasilkan **satu sesi yang sama** (`startedAt` identik, hanya 1× tulis).
  - Refresh di tengah permainan **tidak mereset progres**: `startedAt` tetap, `elapsedSec` dihitung dari `Math.max(0, Math.floor((nowMs - startedAt) / 1000))`.
- `InitResponse.session` memulihkan seluruh state terakhir (`inspectedObjectIds`, `evidence`, `askedSuspectIds`, `statements`, `refutedStatementIds`, `wrongAccusations`, `credibility`, `triesLeft`, `elapsedSec`, `done`, `shared`, `result`), dan `case.sceneObjects` sudah menandai `inspected` serta `foundEvidenceId`. Unity langsung memulihkan UI dari data ini.

### Main kedua kali di hari yang sama (setelah `done`)

- Jika pemain membuka lagi post kasus yang sudah selesai (`CASE_CLOSED`, `PERFECT`, atau `COLD_CASE`) di hari UTC yang sama, `GET /api/init` mengembalikan:
  - `session.done === true`
  - `session.result !== null` (berisi `CaseResult` + `CaseReveal` yang tersimpan)
  - `session.elapsedSec` **dibekukan** pada `Math.floor((finishedAt - startedAt) / 1000)` (tidak bertambah lagi walau waktu berjalan).
- Unity harus **langsung mengarahkan pemain ke layar Hasil** memakai `session.result`.
- Semua aksi investigasi/tuduhan (`/api/inspect`, `/api/ask`, `/api/refute`, `/api/accuse`) pada hari UTC yang sama ditolak dengan **`409 CASE_ALREADY_FINISHED`**.
- Di layar Hasil, pemain tetap bisa memanggil `POST /api/share` selama `session.shared === false`, dan melihat `GET /api/leaderboard`.

### Pergantian hari UTC (midnight rollover)

- Setiap request menghitung tanggal aktif dari jam server dalam UTC: `utcDate(clock.now())` (`YYYY-MM-DD`).
- Begitu lewat `00:00:00 UTC`:
  - Memanggil `GET /api/init` langsung memuat/men-generate **kasus hari baru** dan membuat **sesi baru** (`sess:{tanggalBaru}:{userId}`) dengan `done: false`, `startedAt` baru, dan progres kosong. Sesi kemarin tetap tersimpan di Redis hingga TTL 8 hari berakhir, tetapi tidak lagi aktif.
  - Pada `POST /api/accuse`, jika client mengirim header opsional `x-case-date` (berisi `case.date` dari `GET /api/init` sebelumnya) dan nilainya tidak cocok dengan tanggal UTC hari ini, server langsung mengembalikan **`409 CASE_EXPIRED`** (`"The case has changed. Open today’s case."`) sebelum memuat sesi.
  - Jika client mengirim `POST /api/inspect`, `/api/ask`, `/api/refute` (yang tidak mengecek `x-case-date`), atau `POST /api/accuse` **tanpa** header `x-case-date` sebelum memanggil `GET /api/init` hari baru, server mencari `sess:{tanggalBaru}:{userId}` yang belum ada dan mengembalikan **`409 INVALID_ACTION_ORDER`** (`"Session not initialized. Call GET /api/init first."`).
  - `GET /api/player` menampilkan kalender 7 hari yang berakhir di `today` (tanggal UTC baru): tanggal kemarin tetap mempertahankan statusnya (mis. `IN_PROGRESS`), sedangkan hari baru bernilai `UNPLAYED` hingga `GET /api/init` dipanggil.
- **Post lama selalu membuka kasus hari ini (keputusan produk).** Kasus ditentukan dari tanggal UTC server, bukan dari post yang dibuka; `post:{postId}` hanya dipakai scheduler (pembuatan post & rekap). Jadi membuka post kemarin = masuk ke kasus hari ini. Unity tidak perlu menampilkan arsip per post.
- **Saran untuk Unity:** kirim header `x-case-date: <case.date>` pada `POST /api/accuse`, dan jika menerima `409 CASE_EXPIRED` atau `409 INVALID_ACTION_ORDER` di tengah permainan, panggil ulang `GET /api/init` untuk sinkronisasi ke kasus hari UTC terbaru.

### Keamanan skor (anti-cheat server-side)

- Skor akhir (`result.score`) dan rinciannya (`result.scoreBreakdown`) **dihitung 100% di server** dengan me-replay `session.log` (append-only) terhadap data rahasia `Case` di `src/server/core/score.ts` (`evaluateSessionScore`).
- Client **tidak pernah** mengirim skor. Jika client menyelipkan field `score` (atau field asing lain) pada body JSON `POST /api/accuse` atau endpoint aksi mana pun, validator `checkExactKeys` langsung menolak request tersebut dengan **`400 BAD_REQUEST`** (`Unknown field "score".`).

---

## 3. Daftar Endpoint

Ringkasan 10 endpoint pada kontrak v1 (plus status implementasi):

| Method | Path | Request Type | Response Type | Status |
|---|---|---|---|---|
| `GET` | `/api/init` | – | `InitResponse` | **Implemented** |
| `POST` | `/api/settings` | `SettingsRequest` | `SettingsResponse` | **Implemented** |
| `POST` | `/api/inspect` | `InspectRequest` | `InspectResponse` | **Implemented** |
| `POST` | `/api/ask` | `AskRequest` | `AskResponse` | **Implemented** |
| `POST` | `/api/refute` | `RefuteRequest` | `RefuteResponse` | **Implemented** |
| `POST` | `/api/accuse` | `AccuseRequest` (+ header opsional `x-case-date`) | `AccuseResponse` | **Implemented** |
| `POST` | `/api/share` | `ShareRequest` | `ShareResponse` | **Implemented** |
| `GET` | `/api/leaderboard` | `LeaderboardQuery` (query) | `LeaderboardResponse` | **Implemented** |
| `GET` | `/api/player` | – | `PlayerHubResponse` | **Implemented** |
| `POST` | `/api/player/avatar` | `{ avatarId: DetectiveId }` | `{ v: 1, avatarId: DetectiveId }` | **Implemented** |

> **Aturan umum validasi body (`POST`):** semua endpoint `POST` yang sudah diimplementasikan mem-parsing body lewat `parseJsonBody()` lalu mengecek key secara eksak lewat `checkExactKeys()` (`src/server/api/validation.ts`):
> - Body wajib berupa JSON valid berbentuk **object** (bukan `null`, array, atau primitif) → gagal: `400 BAD_REQUEST`.
> - Semua field kontrak **wajib hadir** sebagai key JSON (termasuk field nullable seperti `"method": null`, `"keyEvidenceId": null`) → hilang: `400 BAD_REQUEST`.
> - Field tambahan / tidak dikenal (termasuk `"score"`) **ditolak** → `400 BAD_REQUEST`.
> - String wajib tidak boleh kosong atau hanya spasi (`value.trim().length > 0`) → gagal: `400 BAD_REQUEST`.

---

### 3.1 `GET /api/init`

Mengambil profil pemain, data kasus harian yang aman untuk client (`PublicCase`), dan state sesi pemain (`SessionState`). Dipakai saat pertama buka, saat resume setelah refresh, maupun setelah pergantian hari UTC.

**Request:** tidak ada body atau query parameter.

**Perilaku implementasi (`src/server/api/routes/init.ts`):**
- Memakai tanggal UTC saat ini (`utcDate(clock.now())`) untuk men-generate/mengambil kasus harian dari `caseStore` (deterministik memakai `SERVER_SECRET`, di-cache per proses).
- Memanggil `sessionStore.createIfAbsent(date, userId, ...)` dengan `SET NX` (TTL 8 hari): panggilan pertama membuat sesi baru, panggilan ulang/refresh mengembalikan sesi yang tersimpan tanpa mereset progres, dan panggilan paralel tetap berbagi satu sesi.
- Memanggil `statsStore.incPlayed(date, userId)` (idempoten 1× per user per tanggal) dan memuat profil tersimpan dari `profileStore.get(userId)` (`lang`, `flairOptIn`, `streak`, `bestStreak`, `solvedCount`, `perfectCount`, `rank`, `hasPlayedBefore = lastDate !== null`), plus `snoovatarUrl` best-effort lewat `reddit.getSnoovatarUrl`.
- Jika `session.done === true`, `session.elapsedSec` dibekukan pada `finishedAt - startedAt` dan `session.result` diperkaya dengan `communityStats`, `rankInSub`, `streak`, dan `rank` terkini. `user.name` memakai `ctx.username ?? ctx.userId`.

**Response (`InitResponse`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `v` | `ApiVersion` (`1`) | Tidak | Versi kontrak API. |
| `user` | `UserProfile` | Tidak | Profil pemain Reddit, statistik, rank, dan preferensi bahasa/flair. |
| `case` | `PublicCase` | Tidak | Data kasus harian tanpa field rahasia. |
| `session` | `SessionState` | Tidak | State sesi hari ini (baru, sedang berjalan, atau selesai dengan `result`). |

**Contoh request:**
```http
GET /api/init
```

**Contoh response** (disalin verbatim dari `src/shared/mocks/init.json` — sesi baru hari Selasa, twist `tue_fake_evidence`; lihat juga `src/shared/mocks/init.wed.json` untuk twist Rabu 2 pelaku):
```json
{
  "case": {
    "caseNo": 1,
    "date": "2026-12-01",
    "rooms": [
      {
        "id": "studio_booth",
        "name": {
          "key": "case.room.studio_booth",
          "params": {}
        }
      },
      {
        "id": "supply_closet",
        "name": {
          "key": "case.room.supply_closet",
          "params": {}
        }
      },
      {
        "id": "mod_office",
        "name": {
          "key": "case.room.mod_office",
          "params": {}
        }
      },
      {
        "id": "break_lounge",
        "name": {
          "key": "case.room.break_lounge",
          "params": {}
        }
      }
    ],
    "sceneObjects": [
      {
        "foundEvidenceId": null,
        "id": "obj_drawer",
        "inspected": false,
        "label": {
          "key": "case.object.drawer",
          "params": {}
        },
        "objectId": "drawer"
      },
      {
        "foundEvidenceId": null,
        "id": "obj_plant",
        "inspected": false,
        "label": {
          "key": "case.object.plant",
          "params": {}
        },
        "objectId": "plant"
      },
      {
        "foundEvidenceId": null,
        "id": "obj_laptop",
        "inspected": false,
        "label": {
          "key": "case.object.laptop",
          "params": {}
        },
        "objectId": "laptop"
      },
      {
        "foundEvidenceId": null,
        "id": "obj_trash",
        "inspected": false,
        "label": {
          "key": "case.object.trash",
          "params": {}
        },
        "objectId": "trash"
      },
      {
        "foundEvidenceId": null,
        "id": "obj_mug",
        "inspected": false,
        "label": {
          "key": "case.object.mug",
          "params": {}
        },
        "objectId": "mug"
      },
      {
        "foundEvidenceId": null,
        "id": "obj_monitor",
        "inspected": false,
        "label": {
          "key": "case.object.monitor",
          "params": {}
        },
        "objectId": "monitor"
      },
      {
        "foundEvidenceId": null,
        "id": "obj_chair",
        "inspected": false,
        "label": {
          "key": "case.object.chair",
          "params": {}
        },
        "objectId": "chair"
      }
    ],
    "slots": [
      "01:00",
      "02:00",
      "03:00",
      "04:00"
    ],
    "subredditName": "CaseClosedTest",
    "suspects": [
      {
        "id": "s0",
        "look": {
          "acc": 0,
          "hair": "#d9b26a",
          "shirt": "#4f3f8a",
          "skin": "#b07a52",
          "style": 2
        },
        "name": "es_teh_manis"
      },
      {
        "id": "s1",
        "look": {
          "acc": 0,
          "hair": "#d9b26a",
          "shirt": "#4f3f8a",
          "skin": "#8a5a3b",
          "style": 3
        },
        "name": "pixel_fox"
      },
      {
        "id": "s2",
        "look": {
          "acc": 2,
          "hair": "#5a3a22",
          "shirt": "#4f3f8a",
          "skin": "#f2c7a5",
          "style": 2
        },
        "name": "sate_padang"
      },
      {
        "id": "s3",
        "look": {
          "acc": 2,
          "hair": "#7a7a7a",
          "shirt": "#2f5d8a",
          "skin": "#8a5a3b",
          "style": 3
        },
        "name": "cilok_bandung"
      }
    ],
    "theme": {
      "brief": {
        "key": "case.theme.deleted_ama.brief",
        "params": {
          "sub": "CaseClosedTest"
        }
      },
      "id": "deleted_ama",
      "placeLabel": {
        "key": "case.theme.deleted_ama.place",
        "params": {
          "sub": "CaseClosedTest"
        }
      },
      "title": {
        "key": "case.theme.deleted_ama.title",
        "params": {
          "sub": "CaseClosedTest"
        }
      },
      "verb": {
        "key": "case.theme.deleted_ama.verb",
        "params": {
          "sub": "CaseClosedTest"
        }
      }
    },
    "twist": {
      "culpritCount": 1,
      "description": {
        "key": "case.twist.tue_fake_evidence.desc",
        "params": {}
      },
      "id": "tue_fake_evidence",
      "name": {
        "key": "case.twist.tue_fake_evidence.name",
        "params": {}
      },
      "scoreMultiplier": 1,
      "suspectCount": 4,
      "timeAttack": false,
      "timeLimitSec": null
    }
  },
  "session": {
    "askedSuspectIds": [],
    "credibility": 3,
    "done": false,
    "elapsedSec": 0,
    "evidence": [],
    "inspectedObjectIds": [],
    "maxCredibility": 3,
    "maxTries": 3,
    "refutedStatementIds": [],
    "result": null,
    "shared": false,
    "startedAt": 1796112000000,
    "statements": [],
    "triesLeft": 3,
    "wrongAccusations": []
  },
  "user": {
    "bestStreak": 7,
    "flairOptIn": true,
    "hasPlayedBefore": true,
    "lang": "en",
    "name": "detective_mock",
    "perfectCount": 4,
    "rank": "detective",
    "snoovatarUrl": null,
    "solvedCount": 12,
    "streak": 3
  },
  "v": 1
}
```

**Error code yang benar-benar dapat dikembalikan:**

| HTTP | `ApiErrorCode` | Kapan terjadi di kode |
|---|---|---|
| `401` | `UNAUTHORIZED` | Konteks Devvit tidak memiliki `userId` (`UnauthenticatedError`). |
| `500` | `INTERNAL_ERROR` | Error tak terduga di server, termasuk `SERVER_SECRET` belum diset (`MissingServerSecretError`), `subredditId`/`subredditName` hilang dari konteks Devvit, atau kegagalan Redis. |

*(Rate limit `429 RATE_LIMITED` belum aktif — pending **A-22**. Endpoint ini tidak mengembalikan `NOT_FOUND` karena kasus harian di-generate deterministik on-demand.)*

---

### 3.2 `POST /api/settings`

Memperbarui preferensi bahasa (`en`/`id`) dan/atau opt-in flair detektif milik pemain. Kirim `null` untuk field yang tidak ingin diubah.

**Validasi body (`validateSettingsBody`):**
- Body JSON wajib berupa object dengan **tepat 2 key**: `lang` dan `flairOptIn` (`checkExactKeys`).
- `lang` wajib `null`, `"en"`, atau `"id"`; `flairOptIn` wajib `null` atau `boolean`.

**Sinkronisasi flair (best-effort):**
- Jika `flairOptIn === true`, server memanggil `reddit.setUserFlair` dengan teks rank + streak (mis. `"Inspector - 5d streak"`), dan memperbaruinya lagi setiap kasus selesai selama pemain masih opt-in.
- Jika `flairOptIn === false`, server memanggil `reddit.removeUserFlair`.
- Pengaturan flair bersifat **best-effort**: jika moderator menonaktifkan flair atau API Reddit menolak, server mencatat peringatan via `console.warn` (`userId` + kode error) dan tetap mengembalikan `200 OK` dengan `ok: true` tanpa menggagalkan penyimpanan preferensi.

**Request (`SettingsRequest`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `lang` | `LanguageCode \| null` | Ya | Bahasa baru (`"en"` atau `"id"`), atau `null` jika tidak diubah. |
| `flairOptIn` | `boolean \| null` | Ya | Aktifkan/matikan flair detektif, atau `null` jika tidak diubah. |

**Response (`SettingsResponse`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `v` | `ApiVersion` (`1`) | Tidak | Versi kontrak API. |
| `ok` | `boolean` | Tidak | `true` jika pembaruan berhasil disimpan. |
| `lang` | `LanguageCode` | Tidak | Bahasa efektif pemain setelah update. |
| `flairOptIn` | `boolean` | Tidak | Status opt-in flair efektif setelah update. |

**Contoh request:**
```json
{
  "lang": "id",
  "flairOptIn": null
}
```

**Contoh response** (disalin verbatim dari `src/shared/mocks/settings.json`):
```json
{
  "flairOptIn": true,
  "lang": "id",
  "ok": true,
  "v": 1
}
```

**Error code yang benar-benar dapat dikembalikan:**

| HTTP | `ApiErrorCode` | Kapan terjadi di kode |
|---|---|---|
| `401` | `UNAUTHORIZED` | Konteks Devvit tidak memiliki `userId`. |
| `400` | `BAD_REQUEST` | Body bukan JSON object valid, key bukan tepat `["lang", "flairOptIn"]`, atau nilai `lang`/`flairOptIn` tidak valid. |
| `500` | `INTERNAL_ERROR` | Kegagalan Redis atau error server tak terduga. |

*(Rate limit `429 RATE_LIMITED` pending **A-22**.)*

---

### 3.3 `POST /api/inspect`

Memeriksa salah satu dari 7 hotspot di TKP. Jika hotspot menyimpan bukti, server mengembalikan `PublicEvidence`; jika pengalih (decoy), `evidence` bernilai `null` dan `text` berisi kalimat pengalih. Memeriksa ulang hotspot yang sama tetap mengembalikan `200 OK` dengan `alreadyInspected: true` tanpa menduplikasi `inspectedObjectIds`.

**Request (`InspectRequest`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `objectId` | `string` | Tidak | ID hotspot dari `PublicSceneObject.id` (contoh: `"obj_laptop"`, `"obj_drawer"`). |

**Validasi body (`validateInspectBody`):**
- Body JSON wajib berupa object dengan **tepat 1 key**: `objectId` (key hilang atau key asing ditolak dengan `400 BAD_REQUEST`).
- `objectId` wajib `string` non-kosong setelah `.trim()`.

**Response (`InspectResponse`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `v` | `ApiVersion` (`1`) | Tidak | Versi kontrak API. |
| `objectId` | `string` | Tidak | ID hotspot yang diperiksa (`PublicSceneObject.id`). |
| `alreadyInspected` | `boolean` | Tidak | `true` jika hotspot ini sudah pernah diperiksa sebelumnya di sesi ini. |
| `evidence` | `PublicEvidence \| null` | Ya | Bukti yang ditemukan, atau `null` jika hotspot adalah pengalih. |
| `text` | `LocText` | Tidak | Teks penemuan bukti atau kalimat pengalih untuk toast/dialog TKP. |

**Contoh request (bukti):**
```json
{
  "objectId": "obj_laptop"
}
```

**Contoh response — menemukan bukti** (disalin verbatim dari `src/shared/mocks/inspect.evidence.json`):
```json
{
  "alreadyInspected": false,
  "evidence": {
    "foundText": {
      "key": "case.ev.mod.found",
      "params": {}
    },
    "id": "ev_1",
    "kind": "mod",
    "location": null,
    "name": {
      "key": "case.ev.mod.name",
      "params": {}
    },
    "objectId": "obj_laptop"
  },
  "objectId": "obj_laptop",
  "text": {
    "key": "case.ev.mod.found",
    "params": {}
  },
  "v": 1
}
```

**Contoh response — pengalih/decoy** (disalin verbatim dari `src/shared/mocks/inspect.decoy.json`, request `{"objectId": "obj_drawer"}`):
```json
{
  "alreadyInspected": false,
  "evidence": null,
  "objectId": "obj_drawer",
  "text": {
    "key": "case.decoy.drawer",
    "params": {}
  },
  "v": 1
}
```

**Error code yang benar-benar dapat dikembalikan:**

| HTTP | `ApiErrorCode` | Kapan terjadi di kode |
|---|---|---|
| `401` | `UNAUTHORIZED` | Konteks Devvit tidak memiliki `userId`. |
| `400` | `BAD_REQUEST` | Body bukan JSON object valid, key bukan tepat `["objectId"]`, atau `objectId` kosong/bukan string. |
| `409` | `INVALID_ACTION_ORDER` | Sesi tanggal UTC hari ini belum ada di Redis (dipanggil sebelum `GET /api/init`, atau setelah pergantian hari UTC sebelum `GET /api/init` ulang). |
| `409` | `CASE_ALREADY_FINISHED` | `session.done === true`. |
| `404` | `NOT_FOUND` | `objectId` tidak ditemukan di `case.sceneObjects`. |
| `500` | `INTERNAL_ERROR` | Inkonsistensi internal bukti untuk hotspot, `SERVER_SECRET` belum diset, atau kegagalan Redis/server. |

*(Semua endpoint `/api/*` juga bisa mengembalikan `429 RATE_LIMITED` (lebih dari 10 request/detik per user, lihat bagian Error). Endpoint ini tidak mengecek `x-case-date`, jadi pergantian hari UTC mengembalikan `409 INVALID_ACTION_ORDER`, bukan `CASE_EXPIRED`.)*

---

### 3.4 `POST /api/ask`

Menginterogasi seorang tersangka untuk mendapatkan 2 pernyataan awalnya (plus pernyataan bonus yang sudah terbuka bila tersangka pernah dibantah sebelumnya). Menginterogasi ulang tersangka yang sama tetap mengembalikan `200 OK` dengan daftar pernyataan terkininya tanpa menduplikasi `askedSuspectIds`.

**Request (`AskRequest`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `suspectId` | `string` | Tidak | ID tersangka dari `PublicSuspect.id` (contoh: `"s2"`). |

**Validasi body (`validateAskBody`):**
- Body JSON wajib berupa object dengan **tepat 1 key**: `suspectId` (key hilang atau key asing seperti `score` ditolak dengan `400 BAD_REQUEST`).
- `suspectId` wajib `string` non-kosong setelah `.trim()`.

**Response (`AskResponse`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `v` | `ApiVersion` (`1`) | Tidak | Versi kontrak API. |
| `suspectId` | `string` | Tidak | ID tersangka yang diinterogasi. |
| `statements` | `PublicStatement[]` | Tidak | Daftar 2 pernyataan awal tersangka ditambah pernyataan bonus yang sudah terbuka. |

**Contoh request:**
```json
{
  "suspectId": "s2"
}
```

**Contoh response** (disalin verbatim dari `src/shared/mocks/ask.json`):
```json
{
  "statements": [
    {
      "claim": "trait",
      "id": "st_0",
      "isBonus": false,
      "refuted": false,
      "subjectId": "s2",
      "suspectId": "s2",
      "text": {
        "key": "case.stmt.kopi.self.false",
        "params": {}
      }
    },
    {
      "claim": "trait",
      "id": "st_2",
      "isBonus": false,
      "refuted": false,
      "subjectId": "s3",
      "suspectId": "s2",
      "text": {
        "key": "case.stmt.kopi.other.true",
        "params": {
          "o": "cilok_bandung"
        }
      }
    }
  ],
  "suspectId": "s2",
  "v": 1
}
```

**Error code yang benar-benar dapat dikembalikan:**

| HTTP | `ApiErrorCode` | Kapan terjadi di kode |
|---|---|---|
| `401` | `UNAUTHORIZED` | Konteks Devvit tidak memiliki `userId`. |
| `400` | `BAD_REQUEST` | Body bukan JSON object valid, key bukan tepat `["suspectId"]`, atau `suspectId` kosong/bukan string. |
| `409` | `INVALID_ACTION_ORDER` | Sesi tanggal UTC hari ini belum ada di Redis (dipanggil sebelum `GET /api/init` atau setelah pergantian hari UTC). |
| `409` | `CASE_ALREADY_FINISHED` | `session.done === true`. |
| `404` | `NOT_FOUND` | `suspectId` tidak ditemukan di `case.suspects`. |
| `500` | `INTERNAL_ERROR` | Error tak terduga di server (`SERVER_SECRET` kosong, Redis, dll.). |

*(Semua endpoint `/api/*` juga bisa mengembalikan `429 RATE_LIMITED` (lebih dari 10 request/detik per user, lihat bagian Error). Endpoint ini tidak mengecek `x-case-date`, jadi pergantian hari UTC mengembalikan `409 INVALID_ACTION_ORDER`, bukan `CASE_EXPIRED`.)*

---

### 3.5 `POST /api/refute`

Melakukan aksi **Bantah!** dengan memasangkan satu pernyataan yang sudah didengar dan satu bukti yang sudah ditemukan. Jika benar (`ev.fake !== true && ev.refutes === stmt.id`), membuka pernyataan bonus (`newStatement`); jika salah (termasuk bila memakai bukti palsu di twist Selasa), mengurangi `credibility` sebanyak 1.

**Request (`RefuteRequest`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `statementId` | `string` | Tidak | ID pernyataan yang dibantah (`PublicStatement.id`). Harus sudah didengar lewat `/api/ask` (dan jika bonus, harus sudah terbuka). |
| `evidenceId` | `string` | Tidak | ID bukti yang diajukan (`PublicEvidence.id`). Harus sudah ditemukan lewat `/api/inspect`. |

**Validasi body (`validateRefuteBody`):**
- Body JSON wajib berupa object dengan **tepat 2 key**: `statementId` dan `evidenceId` (key hilang atau key asing ditolak dengan `400 BAD_REQUEST`).
- `statementId` dan `evidenceId` masing-masing wajib `string` non-kosong setelah `.trim()`.

**Response (`RefuteResponse`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `v` | `ApiVersion` (`1`) | Tidak | Versi kontrak API. |
| `correct` | `boolean` | Tidak | `true` jika bukti valid membantah pernyataan tersebut. |
| `newStatement` | `PublicStatement \| null` | Ya | Pernyataan bonus yang terbuka jika `correct === true` (dan tersedia); `null` jika salah atau tidak ada pernyataan tambahan. |
| `credibility` | `number` | Tidak | Sisa Kredibilitas pemain (`0`–`3`). Bila `0`, tombol Bantah! terkunci. |
| `feedback` | `LocText` | Tidak | Teks reaksi singkat untuk HUD/toast. |

**Contoh request:**
```json
{
  "statementId": "st_0",
  "evidenceId": "ev_2"
}
```

**Contoh response — bantahan benar** (disalin verbatim dari `src/shared/mocks/refute.correct.json`):
```json
{
  "correct": true,
  "credibility": 3,
  "feedback": {
    "key": "case.refute.correct",
    "params": {}
  },
  "newStatement": {
    "claim": "location",
    "id": "st_1",
    "isBonus": true,
    "refuted": false,
    "subjectId": "s2",
    "suspectId": "s2",
    "text": {
      "key": "case.stmt.location.self.false",
      "params": {
        "room": "supply_closet",
        "slot": "03:00"
      }
    }
  },
  "v": 1
}
```

**Contoh response — bantahan salah** (disalin verbatim dari `src/shared/mocks/refute.wrong.json`):
```json
{
  "correct": false,
  "credibility": 2,
  "feedback": {
    "key": "case.refute.wrong",
    "params": {}
  },
  "newStatement": null,
  "v": 1
}
```

**Error code yang benar-benar dapat dikembalikan** (sesuai urutan pengecekan di route & engine):

| HTTP | `ApiErrorCode` | Kapan terjadi di kode |
|---|---|---|
| `401` | `UNAUTHORIZED` | Konteks Devvit tidak memiliki `userId`. |
| `400` | `BAD_REQUEST` | Body bukan JSON object valid, key bukan tepat `["statementId", "evidenceId"]`, atau salah satu kosong/bukan string. |
| `409` | `INVALID_ACTION_ORDER` | (1) Sesi tanggal UTC hari ini belum ada di Redis (sebelum `/api/init` atau setelah rollover UTC), ATAU (2) pernyataan belum didengar lewat `/api/ask` (termasuk pernyataan bonus yang belum terbuka) atau bukti belum ditemukan lewat `/api/inspect`. |
| `409` | `CASE_ALREADY_FINISHED` | `session.done === true`. |
| `404` | `NOT_FOUND` | `statementId` tidak ada di `case.statements` atau `evidenceId` tidak ada di `case.evidence`. |
| `423` | `NO_CREDIBILITY` | `session.credibility <= 0` (dicek sebelum cek urutan dengar/bukti & cek sudah dibantah). |
| `409` | `ALREADY_REFUTED` | `statementId` sudah pernah berhasil dibantah (`session.refutedStatementIds`). |
| `500` | `INTERNAL_ERROR` | Error tak terduga di server (`SERVER_SECRET` kosong, Redis, dll.). |

*(Semua endpoint `/api/*` juga bisa mengembalikan `429 RATE_LIMITED` (lebih dari 10 request/detik per user, lihat bagian Error). Endpoint ini tidak mengecek `x-case-date`, jadi pergantian hari UTC mengembalikan `409 INVALID_ACTION_ORDER`, bukan `CASE_EXPIRED`.)*

---

### 3.6 `POST /api/accuse`

Mengajukan tuduhan akhir (maksimal 3 kesempatan). Komponen `culpritIds` wajib; `method` dan `keyEvidenceId` opsional untuk mengejar status `PERFECT` (+300 skor), tetapi **key JSON-nya tetap wajib dikirim sebagai `null`** bila dikosongkan. Jumlah elemen `culpritIds` harus sesuai `case.twist.culpritCount` (1 pada hari normal, 2 pada hari Rabu `wed_accomplices`).

**Header HTTP opsional:**
- `x-case-date`: tanggal kasus (`YYYY-MM-DD` UTC, dari `PublicCase.date`) yang sedang dimainkan client. Jika header ini dikirim dan tidak sama dengan tanggal UTC aktif di server (`utcDate(clock.now())`), server langsung menolak dengan **`409 CASE_EXPIRED`** (`"The case has changed. Open today’s case."`) sebelum memuat sesi atau memproses tuduhan.

**Request (`AccuseRequest`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `culpritIds` | `string[]` | Tidak | Daftar ID tersangka yang dituduh (`PublicSuspect.id`). Panjangnya harus sama dengan `PublicTwist.culpritCount` dan tidak boleh ada duplikat. |
| `method` | `CaseMethod \| null` | Ya | Tebakan cara (ruangan + jam) untuk bonus `PERFECT`, atau `null` jika tidak diisi. |
| `keyEvidenceId` | `string \| null` | Ya | Tebakan ID bukti kunci (`PublicEvidence.id`) untuk bonus `PERFECT`, atau `null` jika tidak diisi. |

**Validasi body & domain (`validateAccuseBody` + `engine.accuse`):**
- Body JSON wajib berupa object dengan **tepat 3 key**: `culpritIds`, `method`, `keyEvidenceId`. Menghilangkan `method` / `keyEvidenceId` atau menambahkan field asing (seperti `score`) langsung ditolak dengan **`400 BAD_REQUEST`**.
- `culpritIds`: wajib array berisi `string` non-kosong (`.trim().length > 0`). Panjang tidak sama dengan `case.twist.culpritCount` → **`400 INVALID_CULPRIT_COUNT`**; ada ID duplikat di dalam array → **`400 BAD_REQUEST`**; ID tidak ada di `case.suspects` → **`404 NOT_FOUND`**.
- `method`: wajib `null`, atau object dengan **tepat 2 key** `room` (`string` non-kosong) dan `slot` (`"01:00" | "02:00" | "03:00" | "04:00"`). Jika `method.room` tidak ada di `case.rooms` atau `method.slot` tidak ada di `case.slots` → **`400 BAD_REQUEST`**.
- `keyEvidenceId`: wajib `null`, atau `string` non-kosong. Jika non-null dan tidak ada di `case.evidence` → **`404 NOT_FOUND`**.
- Skor dihitung sepenuhnya di server dari `session.log` + kebenaran `Case` (`src/server/core/score.ts`); setiap field `score` dari client ditolak dengan `400 BAD_REQUEST` dan tidak pernah dipakai.
- Setiap tuduhan valid mencatat pilihan tersangka ke `stats:{date}` (`accuse:{suspectId}`) tepat 1× per indeks aksi (`SET NX`). Saat kasus berakhir (`CASE_CLOSED`, `PERFECT`, atau `COLD_CASE`), server menjalankan `onCaseFinished` (`SET NX` per `(date, userId)`) untuk memperbarui profil (`streak`, `bestStreak`, `solvedCount`, `perfectCount`, `rank`), leaderboard harian/mingguan (dikecualikan jika `COLD_CASE` atau `flaggedFast`), dan `communityStats`, lalu menyinkronkan flair bila `flairOptIn === true`.
- `result.phantomClue` tetap bernilai `null` di MVP (stretch US-8).

**Response (`AccuseResponse`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `v` | `ApiVersion` (`1`) | Tidak | Versi kontrak API. |
| `correct` | `boolean` | Tidak | `true` jika `culpritIds` cocok dengan pelaku sebenarnya. |
| `perfect` | `boolean` | Tidak | `true` hanya jika `correct === true` dan `method` serta `keyEvidenceId` keduanya benar. |
| `triesLeft` | `number` | Tidak | Sisa kesempatan menuduh (`0`–`3`). |
| `result` | `CaseResult \| null` | Ya | Hanya terisi saat kasus berakhir (`correct === true` atau `triesLeft === 0`); `null` jika masih lanjut. |

**Contoh request (tuduhan benar tanpa method/keyEvidence → `CASE_CLOSED`):**
```json
{
  "culpritIds": ["s2"],
  "method": null,
  "keyEvidenceId": null
}
```

**Contoh response — benar (`CASE_CLOSED`)** (disalin verbatim dari `src/shared/mocks/accuse.correct.json`):
```json
{
  "correct": true,
  "perfect": false,
  "result": {
    "communityStats": {
      "accuseDistribution": [
        {
          "count": 12,
          "percentage": 11,
          "suspectId": "s0"
        },
        {
          "count": 16,
          "percentage": 14,
          "suspectId": "s1"
        },
        {
          "count": 62,
          "percentage": 54,
          "suspectId": "s2"
        },
        {
          "count": 24,
          "percentage": 21,
          "suspectId": "s3"
        }
      ],
      "finished": 96,
      "perfectCount": 24,
      "played": 120,
      "solvedRate": 78
    },
    "elapsedSec": 95,
    "flaggedFast": false,
    "outcome": "CASE_CLOSED",
    "phantomClue": null,
    "rank": "detective",
    "rankInSub": 14,
    "reveal": {
      "culpritIds": [
        "s2"
      ],
      "explanations": [
        {
          "key": "case.reveal.refuted_lie",
          "params": {
            "evidence": "kopi",
            "statement": "st_0",
            "suspect": "sate_padang"
          }
        },
        {
          "key": "case.reveal.fake_evidence",
          "params": {
            "evidence": "night"
          }
        },
        {
          "key": "case.reveal.method",
          "params": {
            "room": "supply_closet",
            "slot": "03:00"
          }
        }
      ],
      "fakeEvidenceIds": [
        "ev_3"
      ],
      "keyEvidenceIds": [
        "ev_2"
      ],
      "method": {
        "room": "supply_closet",
        "slot": "03:00"
      }
    },
    "score": 960,
    "scoreBreakdown": {
      "base": 1000,
      "correctRefuteBonus": 100,
      "correctRefutes": 1,
      "multiplier": 1,
      "perfectBonus": 0,
      "timeBonus": 110,
      "wrongAccusationPenalty": -250,
      "wrongAccusations": 1,
      "wrongRefutePenalty": 0,
      "wrongRefutes": 0
    },
    "streak": 4
  },
  "triesLeft": 2,
  "v": 1
}
```

**Contoh response — salah masih ada kesempatan** (disalin verbatim dari `src/shared/mocks/accuse.wrong.json`):
```json
{
  "correct": false,
  "perfect": false,
  "result": null,
  "triesLeft": 2,
  "v": 1
}
```

> Skenario lain tersedia di `src/shared/mocks/accuse.perfect.json` (`outcome: "PERFECT"`, `perfectBonus: 300`) dan `src/shared/mocks/accuse.failed.json` (`triesLeft: 0`, `outcome: "COLD_CASE"`, `score: 0`, `rankInSub: null`).

**Error code yang benar-benar dapat dikembalikan:**

| HTTP | `ApiErrorCode` | Kapan terjadi di kode |
|---|---|---|
| `401` | `UNAUTHORIZED` | Konteks Devvit tidak memiliki `userId`. |
| `400` | `BAD_REQUEST` | Body bukan JSON object valid; key bukan tepat `["culpritIds", "method", "keyEvidenceId"]` (termasuk jika ada field tambahan seperti `score` atau key `method`/`keyEvidenceId` hilang); tipe/isi field tidak valid; `culpritIds` mengandung duplikat; `method.room` bukan ruangan kasus ini atau `method.slot` bukan `"01:00"`–`"04:00"`. |
| `409` | `CASE_EXPIRED` | Header `x-case-date` dikirim dan tidak sama dengan tanggal UTC aktif di server (terjadi saat kasus sudah berganti hari UTC). |
| `409` | `INVALID_ACTION_ORDER` | Sesi tanggal UTC hari ini belum ada di Redis (dipanggil sebelum `GET /api/init`, atau setelah pergantian hari UTC tanpa header `x-case-date`). |
| `409` | `CASE_ALREADY_FINISHED` | `session.done === true`. |
| `423` | `NO_TRIES_LEFT` | Guard defensif bila `session.triesLeft <= 0` saat `session.done === false`. Dalam alur normal, tuduhan salah ke-3 langsung mengeset `done = true` sehingga panggilan berikutnya terkena `409 CASE_ALREADY_FINISHED` lebih dulu (lihat §9). |
| `400` | `INVALID_CULPRIT_COUNT` | `culpritIds.length !== case.twist.culpritCount`. |
| `404` | `NOT_FOUND` | Ada ID di `culpritIds` yang tidak ada di `case.suspects`, atau `keyEvidenceId` (non-null) tidak ada di `case.evidence`. |
| `409` | `DUPLICATE_ACCUSATION` | Kombinasi persis sama (`culpritIds` tidak peduli urutan + `method` + `keyEvidenceId`) sudah pernah dicoba di `session.wrongAccusations`. |
| `500` | `INTERNAL_ERROR` | Error tak terduga di server (`SERVER_SECRET` kosong, Redis, dll.). |

*(Rate limit `429 RATE_LIMITED` pending **A-22**. Dengan header `x-case-date`, rollover UTC mengembalikan `409 CASE_EXPIRED`; tanpa header tersebut sebelum `/api/init` hari baru, server mengembalikan `409 INVALID_ACTION_ORDER`.)*

---

### 3.7 `POST /api/share`

Memposting 1 comment hasil berbasis emoji tanpa spoiler ke thread post harian (dalam bahasa pemain saat ini: `en` atau `id`). Hanya bisa dipanggil setelah kasus selesai dan maksimal 1× per kasus per user (`SET NX`).

**Request (`ShareRequest`):** objek JSON kosong `{}` (`Record<string, never>`, divalidasi dengan `checkExactKeys(obj, [])`).

**Response (`ShareResponse`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `v` | `ApiVersion` (`1`) | Tidak | Versi kontrak API. |
| `commentId` | `string` | Tidak | ID comment Reddit yang berhasil dibuat (contoh: `"t1_mockcomment1"`). |
| `commentUrl` | `string` | Tidak | URL penuh menuju comment hasil. |

**Contoh request:**
```json
{}
```

**Contoh response** (disalin verbatim dari `src/shared/mocks/share.json`):
```json
{
  "commentId": "t1_mockcomment1",
  "commentUrl": "https://www.reddit.com/r/CaseClosedTest/comments/mockpost1/case_1/mockcomment1/",
  "v": 1
}
```

**Error code yang benar-benar dapat dikembalikan:**

| HTTP | `ApiErrorCode` | Kapan terjadi di kode |
|---|---|---|
| `401` | `UNAUTHORIZED` | Konteks Devvit tidak memiliki `userId`. |
| `400` | `BAD_REQUEST` | Body bukan JSON object kosong `{}`. |
| `409` | `INVALID_ACTION_ORDER` | Sesi tanggal UTC hari ini belum ada di Redis (belum memanggil `GET /api/init`). |
| `409` | `CASE_NOT_FINISHED` | `session.done === false`. |
| `409` | `ALREADY_SHARED` | Pemain sudah pernah share kasus hari ini (`session.shared === true` atau marker `SET NX` sudah ada). |
| `500` | `INTERNAL_ERROR` | `postId` tidak tersedia di konteks Devvit atau kegagalan Reddit/Redis API. |

*(Rate limit `429 RATE_LIMITED` pending **A-22**.)*

---

### 3.8 `GET /api/leaderboard`

Mengambil papan skor harian atau mingguan di subreddit tempat game terpasang (top 20 entri, diurutkan skor tertinggi lalu submit lebih awal; entri `flaggedFast` < 15 detik dan `COLD_CASE` dikecualikan), beserta posisi pemain saat ini (`me`).

**Request (`LeaderboardQuery` — query string):**

| Parameter | Tipe | Null? | Arti |
|---|---|---|---|
| `scope` | `LeaderboardScope` (`"day" \| "week"`) | Tidak | Rentang leaderboard: `"day"` (harian) atau `"week"` (mingguan). Nilai selain keduanya atau parameter hilang mengembalikan `400 BAD_REQUEST`. |

**Response (`LeaderboardResponse`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `v` | `ApiVersion` (`1`) | Tidak | Versi kontrak API. |
| `scope` | `LeaderboardScope` | Tidak | Scope yang diminta (`"day"` atau `"week"`). |
| `periodKey` | `string` | Tidak | Kunci periode: `YYYY-MM-DD` untuk `day`, atau `YYYY-Www` (ISO week) untuk `week`. |
| `top` | `LeaderboardEntry[]` | Tidak | Daftar peringkat teratas pada periode tersebut. |
| `me` | `LeaderboardEntry \| null` | Ya | Entri pemain saat ini, atau `null` jika pemain belum masuk peringkat di periode ini (mis. belum selesai, `COLD_CASE`, atau `flaggedFast`). |

**Contoh request:**
```http
GET /api/leaderboard?scope=day
```

**Contoh response** (disalin verbatim dari `src/shared/mocks/leaderboard.json`):
```json
{
  "me": {
    "elapsedSec": 70,
    "isCurrentUser": true,
    "playerRank": "detective",
    "rank": 3,
    "score": 1560,
    "streak": 4,
    "username": "detective_mock"
  },
  "periodKey": "2026-12-01",
  "scope": "day",
  "top": [
    {
      "elapsedSec": 30,
      "isCurrentUser": false,
      "playerRank": "chief_detective",
      "rank": 1,
      "score": 1640,
      "streak": 14,
      "username": "sherlock_snoo"
    },
    {
      "elapsedSec": 55,
      "isCurrentUser": false,
      "playerRank": "inspector",
      "rank": 2,
      "score": 1590,
      "streak": 9,
      "username": "noir_mod"
    },
    {
      "elapsedSec": 70,
      "isCurrentUser": true,
      "playerRank": "detective",
      "rank": 3,
      "score": 1560,
      "streak": 4,
      "username": "detective_mock"
    }
  ],
  "v": 1
}
```

**Error code yang benar-benar dapat dikembalikan:**

| HTTP | `ApiErrorCode` | Kapan terjadi di kode |
|---|---|---|
| `401` | `UNAUTHORIZED` | Konteks Devvit tidak memiliki `userId`. |
| `400` | `BAD_REQUEST` | Query `scope` hilang atau bukan `"day"` / `"week"`. |
| `500` | `INTERNAL_ERROR` | Kegagalan Redis atau error server tak terduga. |

*(Rate limit `429 RATE_LIMITED` pending **A-22**.)*

---

### 3.9 `GET /api/player`

Mengambil data hub/menu pemain yang bersifat privat dan **read-only** (`Cache-Control: private, no-store`). Membuka endpoint ini **tidak** membuat sesi harian baru dan **tidak** menaikkan `stats:{date}.played`, sehingga aman dipanggil pada layar splash/menu sebelum pemain memulai kasus hari ini. Identitas pemain selalu diambil dari konteks autentikasi Devvit (query parameter seperti `?userId=...` diabaikan).

**Request:** tidak ada body atau query parameter.

**Response (`PlayerHubResponse`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `v` | `ApiVersion` (`1`) | Tidak | Versi kontrak API. |
| `name` | `string \| null` | Ya | Username Reddit pemain (tanpa prefiks `u/`), atau `null` bila tidak tersedia di konteks Devvit. |
| `lang` | `LanguageCode` | Tidak | Bahasa tersimpan (`"en"` default, atau `"id"`). |
| `avatarId` | `DetectiveId` | Tidak | ID detektif pilihan pemain (`"arga"`, `"nara"`, `"elias"`, atau `"amara"`; default `"arga"` via `detectiveOrDefault`). |
| `rank` | `PlayerRank` | Tidak | Pangkat detektif saat ini. |
| `streak` | `number` | Tidak | Streak hari UTC berturut-turut saat ini. |
| `bestStreak` | `number` | Tidak | Rekor streak tertinggi pemain. |
| `solved` | `number` | Tidak | Total kasus yang berhasil dipecahkan (`CASE_CLOSED` / `PERFECT`). |
| `perfect` | `number` | Tidak | Total kasus dengan hasil `PERFECT`. |
| `level` | `number` | Tidak | Level kampanye saat ini: `Math.min(solved + 1, 20)` (`1`–`20`). |
| `levelCount` | `number` | Tidak | Total level kampanye (`20`). |
| `today` | `string` | Tidak | Tanggal UTC hari ini (`YYYY-MM-DD`). |
| `nextCaseAt` | `number` | Tidak | Unix timestamp (ms) untuk pergantian kasus berikutnya (`00:00:00 UTC` besok). |
| `todayScore` | `number \| null` | Ya | Skor akhir hari ini jika sesi `today` sudah selesai, selain itu `null`. |
| `calendar` | `{ date: string; status: CaseOutcome \| "IN_PROGRESS" \| "UNPLAYED" }[]` | Tidak | Riwayat 7 hari UTC terakhir yang berakhir di `today` (urutan kronologis terlama → terbaru). |

**Contoh request:**
```http
GET /api/player
```

**Contoh response** (disalin dari `src/shared/mocks/player.json`):
```json
{
  "avatarId": "arga",
  "bestStreak": 7,
  "calendar": [
    {
      "date": "2026-11-25",
      "status": "UNPLAYED"
    },
    {
      "date": "2026-11-26",
      "status": "UNPLAYED"
    },
    {
      "date": "2026-11-27",
      "status": "UNPLAYED"
    },
    {
      "date": "2026-11-28",
      "status": "CASE_CLOSED"
    },
    {
      "date": "2026-11-29",
      "status": "PERFECT"
    },
    {
      "date": "2026-11-30",
      "status": "CASE_CLOSED"
    },
    {
      "date": "2026-12-01",
      "status": "UNPLAYED"
    }
  ],
  "lang": "en",
  "level": 13,
  "levelCount": 20,
  "name": "detective_mock",
  "nextCaseAt": 1796169600000,
  "perfect": 4,
  "rank": "detective",
  "solved": 12,
  "streak": 3,
  "today": "2026-12-01",
  "todayScore": null,
  "v": 1
}
```

**Error code yang benar-benar dapat dikembalikan:**

| HTTP | `ApiErrorCode` | Kapan terjadi di kode |
|---|---|---|
| `401` | `UNAUTHORIZED` | Konteks Devvit tidak memiliki `userId`. |
| `500` | `INTERNAL_ERROR` | Kegagalan Redis atau error server tak terduga. |

*(Rate limit `429 RATE_LIMITED` pending **A-22**.)*

---

### 3.10 `POST /api/player/avatar`

Menyimpan pilihan avatar detektif pemain ke profil (`user:{userId}`), dengan header respons `Cache-Control: private, no-store`. Nilai yang tersimpan otomatis ikut muncul di `GET /api/player` dan pada field opsional `avatarId` di `GET /api/leaderboard` (`day` dan `week`).

**Request:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `avatarId` | `DetectiveId` | Tidak | ID detektif yang diizinkan dari [`src/shared/types/detective.ts`](../src/shared/types/detective.ts): `"arga"`, `"nara"`, `"elias"`, atau `"amara"` (default `"arga"`). |

**Validasi body (`src/server/api/routes/player.ts`):**
- Body JSON wajib berupa object dengan **tepat 1 key**: `avatarId`. Field tambahan (mis. `userId`) atau nilai `avatarId` di luar daftar `detectiveIds` ditolak dengan **`400 BAD_REQUEST`**.

**Response:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `v` | `ApiVersion` (`1`) | Tidak | Versi kontrak API. |
| `avatarId` | `DetectiveId` | Tidak | ID detektif yang berhasil disimpan. |

**Contoh request:**
```json
{
  "avatarId": "nara"
}
```

**Contoh response:**
```json
{
  "v": 1,
  "avatarId": "nara"
}
```

**Error code yang benar-benar dapat dikembalikan:**

| HTTP | `ApiErrorCode` | Kapan terjadi di kode |
|---|---|---|
| `401` | `UNAUTHORIZED` | Konteks Devvit tidak memiliki `userId`. |
| `400` | `BAD_REQUEST` | Body bukan JSON object valid, jumlah key bukan tepat 1 (`avatarId`), atau `avatarId` bukan salah satu dari `"arga"`, `"nara"`, `"elias"`, `"amara"`. |
| `500` | `INTERNAL_ERROR` | Kegagalan Redis atau error server tak terduga. |

*(Rate limit `429 RATE_LIMITED` pending **A-22**.)*

---

## 4. Penanganan Error

Setiap respons HTTP non-2xx mengembalikan amplop `ApiErrorResponse` dengan HTTP status yang dipetakan terpusat di [`src/server/api/errors.ts`](../src/server/api/errors.ts):

**`ApiErrorResponse`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `v` | `ApiVersion` (`1`) | Tidak | Versi kontrak API. |
| `error` | `ApiErrorDetail` | Tidak | Detail error terstruktur. |

**`ApiErrorDetail`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `code` | `ApiErrorCode` | Tidak | Kode error machine-readable untuk dipetakan ke teks UI. |
| `message` | `string` | Tidak | Pesan diagnostik untuk developer/logging (bukan untuk ditampilkan langsung ke pemain). |

**Contoh response error** (disalin verbatim dari `src/shared/mocks/error.json`, HTTP `423`):
```json
{
  "error": {
    "code": "NO_CREDIBILITY",
    "message": "No credibility remaining for refutation."
  },
  "v": 1
}
```

### Tabel lengkap `ApiErrorCode`

Unity memetakan `error.code` ke tabel string UI memakai key `ui.error.<code>` (huruf kapital sesuai kode atau dinormalisasi konsisten di `ui.json`, disarankan persis sesuai `<code>` di bawah):

| `ApiErrorCode` | HTTP Status | Status di Server | Kapan terjadi | Saran key UI |
|---|---|---|---|---|
| `UNAUTHORIZED` | `401` | Aktif (semua route) | Sesi/identitas Reddit user (`userId`) tidak tersedia di konteks Devvit. | `ui.error.UNAUTHORIZED` |
| `BAD_REQUEST` | `400` | Aktif (`settings`, `inspect`, `ask`, `refute`, `accuse`, `share`, `leaderboard`, `player/avatar`) | Body bukan JSON object valid, field wajib hilang (termasuk `method`/`keyEvidenceId`/`lang`/`flairOptIn` bernilai `null`), ada field asing (mis. `score` atau `userId`), string kosong, duplikat di `culpritIds`, `method.room`/`method.slot` tidak valid, `avatarId` tidak didukung, atau query `scope` bukan `"day"`/`"week"`. | `ui.error.BAD_REQUEST` |
| `INVALID_CULPRIT_COUNT` | `400` | Aktif (`accuse`) | Panjang `culpritIds` tidak sesuai `case.twist.culpritCount` (mis. kirim 1 pelaku di hari Rabu yang butuh 2 pelaku, atau 2 pelaku di hari biasa). | `ui.error.INVALID_CULPRIT_COUNT` |
| `NOT_FOUND` | `404` | Aktif (`inspect`, `ask`, `refute`, `accuse`) | `objectId`, `suspectId`, `statementId`, atau `evidenceId` / `keyEvidenceId` tidak ditemukan pada kasus hari ini. | `ui.error.NOT_FOUND` |
| `CASE_ALREADY_FINISHED` | `409` | Aktif (`inspect`, `ask`, `refute`, `accuse`) | Memanggil aksi investigasi/tuduhan padahal `session.done === true`. | `ui.error.CASE_ALREADY_FINISHED` |
| `CASE_EXPIRED` | `409` | Aktif (`accuse` dengan header `x-case-date`) | Client mengirim header `x-case-date` pada `POST /api/accuse` dan tanggalnya berbeda dengan tanggal UTC aktif di server (rollover UTC). Tanpa header `x-case-date` (atau pada `inspect`/`ask`/`refute`), rollover sebelum `/api/init` mengembalikan `409 INVALID_ACTION_ORDER` (lihat §2 & §9). | `ui.error.CASE_EXPIRED` |
| `INVALID_ACTION_ORDER` | `409` | Aktif (`inspect`, `ask`, `refute`, `accuse`, `share`) | Memanggil endpoint aksi/share sebelum `GET /api/init` (termasuk setelah pergantian hari UTC), atau memanggil `/api/refute` memakai bukti yang belum di-inspect / pernyataan yang belum didengar lewat `/api/ask` (atau bonus yang belum terbuka). | `ui.error.INVALID_ACTION_ORDER` |
| `ALREADY_REFUTED` | `409` | Aktif (`refute`) | Memanggil `/api/refute` pada pernyataan yang sudah berhasil dibantah sebelumnya. | `ui.error.ALREADY_REFUTED` |
| `DUPLICATE_ACCUSATION` | `409` | Aktif (`accuse`) | Mengirim kombinasi tuduhan (`culpritIds` tidak peduli urutan + `method` + `keyEvidenceId`) yang persis sama dengan percobaan gagal sebelumnya. | `ui.error.DUPLICATE_ACCUSATION` |
| `CASE_NOT_FINISHED` | `409` | Aktif (`share`) | Memanggil `/api/share` sebelum kasus berakhir (`session.done === false`). | `ui.error.CASE_NOT_FINISHED` |
| `ALREADY_SHARED` | `409` | Aktif (`share`) | Memanggil `/api/share` lebih dari 1× pada kasus yang sama (`session.shared === true` atau marker `SET NX`). | `ui.error.ALREADY_SHARED` |
| `NO_CREDIBILITY` | `423` | Aktif (`refute`) | Memanggil `/api/refute` saat `credibility <= 0`. | `ui.error.NO_CREDIBILITY` |
| `NO_TRIES_LEFT` | `423` | Guard defensif (`accuse`) | Guard di `engine.accuse` bila `triesLeft <= 0` sementara `done === false`. Dalam alur normal, `triesLeft === 0` langsung mengeset `done = true` sehingga aksi berikutnya terkena `409 CASE_ALREADY_FINISHED` (lihat §9). | `ui.error.NO_TRIES_LEFT` |
| `RATE_LIMITED` | `429` | Aktif (semua `/api/*` kecuali `/api/health`) | Pemain melebihi batas rate limit (`10` request/detik per `userId`, PRD §4.6). Respons menyertakan header `Retry-After: 1`. | `ui.error.RATE_LIMITED` |
| `INTERNAL_ERROR` | `500` | Aktif (semua route) | Kesalahan tak terduga di server, termasuk `SERVER_SECRET` belum diset (`MissingServerSecretError`), konteks subreddit hilang, atau kegagalan Redis/Reddit API. | `ui.error.INTERNAL_ERROR` |

### Rate Limit & Aturan Anti-Cheat (A-22)

- **Rate limit (`429 RATE_LIMITED`):** middleware Hono di `/api/*` membatasi maksimal **10 request per detik per `userId`** (jendela 1 detik setelah autentikasi). `/api/health` dikecualikan. Jika terlampaui, server mengembalikan `429` dengan amplop `ApiErrorResponse` (`code: "RATE_LIMITED"`) dan header `Retry-After: 1` (detik).
- **Penyelesaian mencurigakan (`< 15 detik`):** jika `POST /api/accuse` menyelesaikan kasus dalam `< 15` detik sejak `session.startedAt`, `result.flaggedFast` diset `true`, entri tetap tidak dimasukkan ke leaderboard harian/mingguan (`result.rankInSub: null`), dan server mencatat marker per-tanggal di Redis hash `susp:{date}` (key `userId`) untuk kebutuhan moderasi dan rekap.

---

## 5. Tipe Bersama (Shared Types)

### 5.1 Primitif & String-Literal Unions

| Tipe | Nilai valid | Catatan |
|---|---|---|
| `ApiVersion` | `1` | Versi kontrak saat ini. |
| `LanguageCode` | `"en" \| "id"` | Default `"en"` untuk pemain baru. |
| `TimeSlot` | `"01:00" \| "02:00" \| "03:00" \| "04:00"` | 4 slot waktu tetap (PRD §3.1). |
| `TraitId` | `"cat" \| "kopi" \| "night" \| "mod"` | Atribut tersangka pada bukti & pernyataan. |
| `EvidenceKind` | `TraitId \| "keycard"` | `"cat" \| "kopi" \| "night" \| "mod" \| "keycard"`. |
| `TwistId` | `"mon_warmup" \| "tue_fake_evidence" \| "wed_accomplices" \| "thu_normal" \| "fri_normal" \| "sat_time_attack" \| "sun_cold_case"` | Twist harian berdasarkan hari UTC (PRD §2.3). |
| `ThemeId` | `"gold_heist" \| "spoiler_leak" \| "deleted_ama" \| "mass_downvote" \| "modqueue_swap" \| "flair_theft"` | Tema berkas kasus. |
| `PlayerRank` | `"rookie" \| "detective" \| "inspector" \| "chief_detective"` | Progres: Rookie (0) → Detektif (5) → Inspektur (15) → Kepala Detektif (40). Render label lewat `ui.rank.<rank>`. |
| `CaseOutcome` | `"CASE_CLOSED" \| "PERFECT" \| "COLD_CASE"` | Stempel hasil akhir kasus. |
| `LeaderboardScope` | `"day" \| "week"` | Rentang waktu leaderboard. |
| `StatementClaim` | `"trait" \| "location"` | Kategori klaim pada `PublicStatement`. |
| `DetectiveId` | `"arga" \| "nara" \| "elias" \| "amara"` | Pilihan avatar detektif pemain (default `"arga"`, didefinisikan di [`src/shared/types/detective.ts`](../src/shared/types/detective.ts)). |

**`LocText`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `key` | `string` | Tidak | Key i18n pada `case.json` atau `ui.json`. |
| `params` | `Record<string, string \| number>` (opsional) | Boleh tidak ada / `{}` | Parameter substitusi placeholder template. |

#### Parameter yang berisi ID

Sebagian nilai di `LocText.params` adalah **ID internal** yang harus di-resolve oleh `StringTable.cs` di Unity **sebelum** disubstitusikan ke placeholder `{...}`, sedangkan sebagian lain sudah berupa string siap tampil. Daftar berikut diturunkan langsung dari kode server ([`src/server/core/caseGenerator.ts`](../src/server/core/caseGenerator.ts), [`src/server/core/toPublicCase.ts`](../src/server/core/toPublicCase.ts), [`src/server/core/reveal.ts`](../src/server/core/reveal.ts), dan [`src/server/core/i18nKeys.ts`](../src/server/core/i18nKeys.ts)):

| Param | Nilai yang dikirim server | Sumber di kode | Resolusi di Unity `StringTable` sebelum substitusi |
|---|---|---|---|
| `{room}` | ID ruangan (mis. `"archive_desk"`, `"supply_closet"`) | `caseGenerator.ts` (`buildStatement`, `keycard`), `toPublicCase.ts` (`toPublicEvidence`, `toPublicStatement`), `reveal.ts` (`case.reveal.method`) | **Resolve via i18n:** `T("case.room." + value)` (setara lookup `PublicCase.rooms` berdasarkan `id`). |
| `{evidence}` | `EvidenceKind` ID (mis. `"kopi"`, `"night"`, `"keycard"`) | `reveal.ts` (`case.reveal.refuted_lie`, `case.reveal.fake_evidence` memakai `ev.kind`) | **Resolve via i18n:** `T("case.ev." + value + ".name")`. |
| `{o}` | **Nama tampilan tersangka (`PublicSuspect.name`)**, bukan ID `"s0"`/`"s1"` (server sudah memetakan `nameById.get(subj) ?? subj`, mis. `"cilok_bandung"`) | `caseGenerator.ts` (`buildStatement` untuk `case.stmt.<trait\|location>.other.<true\|false>`), `toPublicCase.ts` (`toPublicStatement`) | **Pakai langsung sebagai nama tampilan** (tanpa prefiks `u/`). Sebagai pengaman jika menerima ID fallback (mis. `"s3"`), cocokkan dulu dengan `PublicCase.suspects` berdasarkan `id` → `suspect.name`, selain itu pakai literal. |
| `{suspect}` | **Nama tampilan tersangka (`PublicSuspect.name`)**, bukan ID `"s0"`/`"s1"` (server sudah memetakan `nameById.get(refutedStmt.by) ?? refutedStmt.by`, mis. `"sate_padang"`) | `reveal.ts` (`buildCaseReveal` untuk `case.reveal.refuted_lie`) | **Pakai langsung sebagai nama tampilan** (sama seperti `{o}`, boleh fallback lookup `PublicCase.suspects` berdasarkan `id` → `suspect.name`). |
| `{slot}` | Literal slot waktu (`"01:00"`–`"04:00"`) | `caseGenerator.ts` (`buildStatement`, `keycard`), `toPublicCase.ts`, `reveal.ts` (`case.reveal.method`) | **Literal** (substitusi apa adanya). |
| `{sub}` | Literal nama subreddit tanpa prefiks `r/` (mis. `"CaseClosedTest"`) | `caseGenerator.ts` (`buildThemeRef`), `toPublicCase.ts` (`toPublicTheme`), `i18nKeys.ts` (`case.theme.*.brief` wajib; `.title`/`.verb`/`.place` opsional) | **Literal** (template seperti `r/{sub}` sudah menyertakan prefiks `r/`). |
| `{statement}` *(opsional)* | ID pernyataan (`PublicStatement.id`, mis. `"st_0"`); saat ini tidak diinterpolasi di `case.json` | `reveal.ts` (`case.reveal.refuted_lie`), `i18nKeys.ts` (`optionalParams`) | Abaikan jika tidak ada di template; bila dipakai di masa depan, referensi ke `SessionState.statements` berdasarkan `id`. |

Contoh alur render di `StringTable.cs` untuk `case.reveal.refuted_lie` dengan `params: { "suspect": "sate_padang", "evidence": "kopi", "statement": "st_0" }`:
1. Resolve `{evidence}` → `T("case.ev.kopi.name")` (EN: `"Warm Coffee Mug"`).
2. Pertahankan `{suspect}` sebagai `"sate_padang"` (atau resolve dari `PublicCase.suspects` jika berupa ID).
3. Substitusikan ke template `case.reveal.refuted_lie` → `"sate_padang lied, and the Warm Coffee Mug clue exposed it."`.

Untuk menjaga konsistensi key dan placeholder antara bahasa EN dan ID pada `src/shared/i18n/{en,id}/{case,ui}.json`, jalankan `npm run i18n:check` (`scripts/i18nCheck.ts`) di lokal maupun CI.

#### Teks onboarding (`case.howto.*`)

Key berikut tersedia di `src/shared/i18n/{en,id}/case.json` khusus untuk layar onboarding / intro (**B-16**). Grup ini bersifat UI-only (tidak dikirim oleh server lewat `LocText` dan tidak memiliki placeholder):

- `case.howto.title`: judul kartu cara bermain.
- `case.howto.step1`: langkah mencari bukti pada objek TKP.
- `case.howto.step2`: langkah menghubungkan bukti asli dengan ciri atau lokasi pelaku.
- `case.howto.step3`: aturan dasar kejujuran tersangka jujur vs pelaku berbohong, serta cara membantah klaim dengan bukti.
- `case.howto.step4`: langkah menuduh saat hanya satu tersangka cocok dengan seluruh bukti asli.

**Catatan bukti (`case.ev.*.found`):** setiap string `case.ev.<kind>.found` kini memuat pengamatan di TKP sekaligus makna petunjuknya (termasuk bentuk hati-hati yang tetap benar pada hari bukti palsu), sehingga Unity tidak perlu menulis penjelasan terpisah untuk arti tiap bukti.

**`CaseMethod`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `room` | `string` | Tidak | ID ruangan yang cocok dengan `PublicRoom.id`. |
| `slot` | `TimeSlot` | Tidak | Slot waktu (`"01:00"`–`"04:00"`). |

---

### 5.2 Model Kasus Publik (`PublicCase` & turunannya)

**`PublicCase`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `date` | `string` | Tidak | Tanggal kasus dalam format `YYYY-MM-DD` (UTC). |
| `caseNo` | `number` | Tidak | Nomor urut kasus harian. |
| `subredditName` | `string` | Tidak | Nama subreddit tuan rumah. |
| `twist` | `PublicTwist` | Tidak | Metadata twist harian untuk intro & HUD. |
| `theme` | `PublicTheme` | Tidak | Teks tema kasus untuk berkas intro. |
| `suspects` | `PublicSuspect[]` | Tidak | 3–6 tersangka fiktif. |
| `rooms` | `PublicRoom[]` | Tidak | 4 ruangan untuk petunjuk lokasi & pilihan cara tuduhan. |
| `slots` | `TimeSlot[]` | Tidak | 4 slot waktu (`"01:00"`–`"04:00"`). |
| `sceneObjects` | `PublicSceneObject[]` | Tidak | Tepat 7 hotspot TKP beserta status `inspected`/`foundEvidenceId` per pemain. |

**`PublicTwist`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `id` | `TwistId` | Tidak | Identifier twist harian. |
| `name` | `LocText` | Tidak | Nama twist. |
| `description` | `LocText` | Tidak | Deskripsi singkat aturan twist. |
| `suspectCount` | `number` | Tidak | Jumlah tersangka pada kasus ini (`3`–`6`). |
| `culpritCount` | `number` | Tidak | Jumlah pelaku yang wajib dikirim di `AccuseRequest.culpritIds` (`1` normal, `2` hari Rabu). |
| `timeAttack` | `boolean` | Tidak | `true` pada twist Sabtu "Lawan waktu". |
| `timeLimitSec` | `number \| null` | Ya | Batas countdown dalam detik bila `timeAttack === true` (mis. `60`), selain itu `null`. |
| `scoreMultiplier` | `number` | Tidak | Pengali skor (`1.5` di hari Sabtu, `1` di hari lain). |

**`PublicTheme`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `id` | `ThemeId` | Tidak | Identifier tema. |
| `title` | `LocText` | Tidak | Judul berkas kasus. |
| `brief` | `LocText` | Tidak | Ringkasan kejadian di layar intro. |
| `verb` | `LocText` | Tidak | Kata kerja aksi kejadian. |
| `placeLabel` | `LocText` | Tidak | Label lokasi/komunitas kejadian. |

**`PublicRoom`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `id` | `string` | Tidak | Identifier ruangan (dipakai di `CaseMethod.room`). |
| `name` | `LocText` | Tidak | Nama ruangan terlokalisasi. |

**`PublicSuspect`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `id` | `string` | Tidak | ID tersangka (contoh: `"s0"`, `"s1"`). |
| `name` | `string` | Tidak | Nama karakter fiktif (tanpa prefiks `u/`). |
| `look` | `SuspectLook` | Tidak | Konfigurasi sprite modular avatar tersangka. |

**`SuspectLook`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `skin` | `string` | Tidak | Kode warna hex atau key palet untuk warna kulit. |
| `hair` | `string` | Tidak | Kode warna hex atau key palet untuk warna rambut. |
| `style` | `number` | Tidak | Indeks gaya rambut (integer, `0`–`3` sesuai 4 variasi rambut di B-06). |
| `shirt` | `string` | Tidak | Kode warna hex atau key palet untuk warna baju. |
| `acc` | `number` | Tidak | Indeks aksesori (integer, `0`–`2` sesuai 3 variasi aksesori di B-06). |

**`PublicSceneObject`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `id` | `string` | Tidak | ID unik hotspot yang dikirim sebagai `InspectRequest.objectId` (contoh: `"obj_laptop"`). |
| `objectId` | `string` | Tidak | Identifier aset/sprite objek di Unity (contoh: `"laptop"`, `"trash"`). |
| `label` | `LocText` | Tidak | Label tooltip / aksesibilitas hotspot. |
| `inspected` | `boolean` | Tidak | `true` bila pemain sudah memeriksa hotspot ini. |
| `foundEvidenceId` | `string \| null` | Ya | ID bukti yang ditemukan bila `inspected === true` dan hotspot berisi bukti; `null` bila belum diperiksa atau pengalih. |

**`PublicEvidence`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `id` | `string` | Tidak | ID unik bukti (contoh: `"ev_0"`). |
| `kind` | `EvidenceKind` | Tidak | Kategori bukti (`"cat"`, `"kopi"`, `"night"`, `"mod"`, atau `"keycard"`). |
| `objectId` | `string` | Tidak | ID hotspot tempat bukti ditemukan (mengacu ke `PublicSceneObject.id`, mis. `"obj_laptop"`). |
| `name` | `LocText` | Tidak | Nama bukti untuk tray bukti. |
| `foundText` | `LocText` | Tidak | Teks deskripsi saat bukti ditemukan. |
| `location` | `CaseMethod \| null` | Ya | Terisi `{ room, slot }` bila `kind === "keycard"`, selain itu `null`. |

**`PublicStatement`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `id` | `string` | Tidak | ID unik pernyataan (contoh: `"st_0"`). |
| `suspectId` | `string` | Tidak | ID tersangka yang berbicara (`PublicSuspect.id`). |
| `subjectId` | `string` | Tidak | ID tersangka yang dibicarakan (sama dengan `suspectId` untuk klaim tentang diri sendiri). |
| `claim` | `StatementClaim` | Tidak | Jenis klaim: `"trait"` atau `"location"`. |
| `text` | `LocText` | Tidak | Teks pernyataan untuk efek mesin ketik & catatan otomatis. |
| `isBonus` | `boolean` | Tidak | `false` untuk 2 pernyataan awal; `true` untuk pernyataan bonus yang terbuka lewat Bantah!. |
| `refuted` | `boolean` | Tidak | `true` bila pemain sudah berhasil membantah pernyataan ini. |

---

### 5.3 Model User, Sesi, Hasil & Leaderboard

**`UserProfile`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `name` | `string` | Tidak | Username Reddit pemain (tanpa prefiks `u/`). |
| `snoovatarUrl` | `string \| null` | Ya | URL Snoovatar opsional; fallback ke avatar modular bila `null` atau gagal load di WebGL. |
| `streak` | `number` | Tidak | Streak hari UTC berturut-turut saat ini. |
| `bestStreak` | `number` | Tidak | Rekor streak tertinggi pemain. |
| `solvedCount` | `number` | Tidak | Total kasus yang berhasil dipecahkan. |
| `perfectCount` | `number` | Tidak | Total kasus dengan hasil `PERFECT`. |
| `rank` | `PlayerRank` | Tidak | Pangkat detektif saat ini. |
| `lang` | `LanguageCode` | Tidak | Bahasa tersimpan (`"en"` default, atau `"id"`). |
| `flairOptIn` | `boolean` | Tidak | Apakah pemain mengaktifkan flair detektif. |
| `hasPlayedBefore` | `boolean` | Tidak | `false` pada sesi pertama pemain (pemicu onboarding 3 langkah di Unity). |

**`AccusationAttempt`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `culpritIds` | `string[]` | Tidak | Daftar ID tersangka pada percobaan tuduhan yang salah. |
| `method` | `CaseMethod \| null` | Ya | Metode yang dikirim pada percobaan tersebut, atau `null`. |
| `keyEvidenceId` | `string \| null` | Ya | Bukti kunci yang dikirim pada percobaan tersebut, atau `null`. |

**`SessionState`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `startedAt` | `number` | Tidak | Unix timestamp dalam milidetik saat sesi dimulai. |
| `elapsedSec` | `number` | Tidak | Durasi berjalan dalam detik menurut server saat respons dibuat. |
| `credibility` | `number` | Tidak | Sisa Kredibilitas Bantah! (`0`–`3`). Saat `0`, Bantah! terkunci. |
| `maxCredibility` | `number` | Tidak | Batas maksimal Kredibilitas (`3`). |
| `triesLeft` | `number` | Tidak | Sisa kesempatan menuduh (`0`–`3`). Saat `0`, kasus selesai sebagai `COLD_CASE`. |
| `maxTries` | `number` | Tidak | Batas maksimal kesempatan menuduh (`3`). |
| `inspectedObjectIds` | `string[]` | Tidak | Daftar `PublicSceneObject.id` yang sudah diperiksa. |
| `evidence` | `PublicEvidence[]` | Tidak | Semua bukti yang sudah ditemukan sejauh ini. |
| `askedSuspectIds` | `string[]` | Tidak | Daftar `PublicSuspect.id` yang sudah diinterogasi. |
| `statements` | `PublicStatement[]` | Tidak | Semua pernyataan yang sudah didengar (awal + bonus terbuka). |
| `refutedStatementIds` | `string[]` | Tidak | Daftar `PublicStatement.id` yang sudah berhasil dibantah. |
| `wrongAccusations` | `AccusationAttempt[]` | Tidak | Riwayat tuduhan salah agar Unity dapat menandai tersangka yang sudah dieliminasi. |
| `done` | `boolean` | Tidak | `true` bila kasus sudah selesai (menang atau habis kesempatan). |
| `shared` | `boolean` | Tidak | `true` bila pemain sudah menekan Share (batas 1× per kasus). |
| `result` | `CaseResult \| null` | Ya | Non-null **hanya** saat `done === true`. |

**`CaseResult`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `outcome` | `CaseOutcome` | Tidak | Stempel hasil: `"CASE_CLOSED"`, `"PERFECT"`, atau `"COLD_CASE"`. |
| `score` | `number` | Tidak | Skor final hasil hitungan server (selalu `0` untuk `COLD_CASE`). |
| `scoreBreakdown` | `ScoreBreakdown` | Tidak | Rincian komponen skor untuk ditampilkan di layar Hasil. |
| `elapsedSec` | `number` | Tidak | Total durasi pengerjaan dalam detik. |
| `flaggedFast` | `boolean` | Tidak | `true` jika menuduh < 15 detik sejak `startedAt`; tidak masuk leaderboard (PRD §4.6). |
| `rankInSub` | `number \| null` | Ya | Peringkat harian berbasis 1 di subreddit, atau `null` bila gagal / belum masuk ranking / `flaggedFast`. |
| `reveal` | `CaseReveal` | Tidak | Pembukaan jawaban sebenarnya (hanya ada di dalam `CaseResult` setelah kasus berakhir). |
| `communityStats` | `CommunityStats` | Tidak | Statistik komunitas harian subreddit untuk bar chart hasil. |
| `streak` | `number` | Tidak | Nilai streak terbaru setelah menyelesaikan kasus ini (tetap dihitung walau `COLD_CASE`). |
| `rank` | `PlayerRank` | Tidak | Rank detektif terbaru setelah kasus ini. |
| `phantomClue` | `LocText \| null` | Ya | Keping petunjuk Phantom Mod mingguan (stretch US-8); `null` di MVP. |

**`ScoreBreakdown`** (rumus PRD §2.4):

```text
score = round(max(0,
    1000
  - 250 * wrongAccusations
  + 100 * correctRefutes
  - 50  * wrongRefutes
  + perfectBonus                 // +300 jika outcome === "PERFECT", selain itu 0
  + max(0, 300 - 2 * elapsedSec) // timeBonus
) * multiplier)                  // 1.5 pada Sabtu time attack, 1 pada hari lain

// Jika outcome === "COLD_CASE": score = 0, base = 0, perfectBonus = 0, timeBonus = 0.
```

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `base` | `number` | Tidak | `1000` jika berhasil, `0` jika `COLD_CASE`. |
| `wrongAccusations` | `number` | Tidak | Jumlah tuduhan salah (`0`–`3`). |
| `wrongAccusationPenalty` | `number` | Tidak | Penalti bertanda (`-250 * wrongAccusations`, `0` atau negatif). |
| `correctRefutes` | `number` | Tidak | Jumlah Bantah! yang tepat. |
| `correctRefuteBonus` | `number` | Tidak | Bonus bertanda (`+100 * correctRefutes`). |
| `wrongRefutes` | `number` | Tidak | Jumlah Bantah! yang salah. |
| `wrongRefutePenalty` | `number` | Tidak | Penalti bertanda (`-50 * wrongRefutes`, `0` atau negatif). |
| `perfectBonus` | `number` | Tidak | `300` bila `outcome === "PERFECT"`, selain itu `0`. |
| `timeBonus` | `number` | Tidak | `max(0, 300 - 2 * elapsedSec)` bila berhasil, `0` bila `COLD_CASE`. |
| `multiplier` | `number` | Tidak | `1.5` pada twist Sabtu, `1` pada hari lainnya. |

**`CaseReveal`** *(hanya dikirim di dalam `CaseResult` setelah `done === true`)*:

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `culpritIds` | `string[]` | Tidak | ID pelaku sebenarnya (1 atau 2 ID). |
| `method` | `CaseMethod` | Tidak | Ruangan dan slot waktu kejadian sebenarnya. |
| `keyEvidenceIds` | `string[]` | Tidak | Daftar ID bukti kunci. |
| `fakeEvidenceIds` | `string[]` | Tidak | Daftar ID bukti palsu (array kosong `[]` di luar hari twist bukti palsu). |
| `explanations` | `LocText[]` | Tidak | Daftar penjelasan kebohongan pelaku, bukti palsu, dan cara kejadian. |

**`CommunityStats`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `played` | `number` | Tidak | Jumlah pemain yang membuka kasus hari ini. |
| `finished` | `number` | Tidak | Jumlah pemain yang menyelesaikan kasus hari ini. |
| `solvedRate` | `number` | Tidak | Persentase keberhasilan dalam integer `0`–`100`. |
| `perfectCount` | `number` | Tidak | Jumlah pemain yang mencapai `PERFECT`. |
| `accuseDistribution` | `SuspectAccuseStat[]` | Tidak | Distribusi tuduhan komunitas per tersangka. |

**`SuspectAccuseStat`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `suspectId` | `string` | Tidak | ID tersangka (`PublicSuspect.id`). |
| `count` | `number` | Tidak | Jumlah tuduhan terhadap tersangka ini. |
| `percentage` | `number` | Tidak | Persentase tuduhan terhadap total tuduhan (`0`–`100` integer). |

**`LeaderboardEntry`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `avatarId` *(opsional)* | `DetectiveId` | Boleh tidak ada | ID avatar detektif pilihan pemain (`"arga"`, `"nara"`, `"elias"`, atau `"amara"`); hanya disertakan jika tersimpan dan valid di `user:{userId}`. |
| `rank` | `number` | Tidak | Peringkat berbasis 1 (`1`, `2`, `3`, ...). |
| `username` | `string` | Tidak | Username Reddit pemain (tanpa prefiks `u/`). |
| `score` | `number` | Tidak | Skor pada periode leaderboard. |
| `elapsedSec` | `number \| null` | Ya | Waktu selesai dalam detik untuk scope `day`, atau `null` untuk agregat `week`. |
| `playerRank` | `PlayerRank` | Tidak | Pangkat detektif pemain. |
| `streak` | `number` | Tidak | Streak pemain. |
| `isCurrentUser` | `boolean` | Tidak | `true` jika baris ini milik pemain yang sedang login (untuk highlight baris). |

**`PlayerHubResponse`** *(lihat §3.9 untuk rincian dan contoh lengkap)*:

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `v` | `ApiVersion` (`1`) | Tidak | Versi kontrak API. |
| `name` | `string \| null` | Ya | Username Reddit pemain, atau `null` jika tidak ada di konteks Devvit. |
| `lang` | `LanguageCode` | Tidak | Bahasa tersimpan (`"en"` atau `"id"`). |
| `avatarId` | `DetectiveId` | Tidak | Avatar detektif pemain (default `"arga"`). |
| `rank` | `PlayerRank` | Tidak | Pangkat detektif saat ini. |
| `streak` | `number` | Tidak | Streak hari UTC berturut-turut saat ini. |
| `bestStreak` | `number` | Tidak | Rekor streak tertinggi. |
| `solved` | `number` | Tidak | Total kasus terpecahkan. |
| `perfect` | `number` | Tidak | Total kasus `PERFECT`. |
| `level` | `number` | Tidak | Level kampanye (`1`–`20`). |
| `levelCount` | `number` | Tidak | Total level kampanye (`20`). |
| `today` | `string` | Tidak | Tanggal UTC hari ini (`YYYY-MM-DD`). |
| `nextCaseAt` | `number` | Tidak | Unix timestamp (ms) pergantian kasus UTC berikutnya (`long` di C#). |
| `todayScore` | `number \| null` | Ya | Skor akhir hari ini bila sudah selesai, selain itu `null`. |
| `calendar` | `{ date: string; status: CaseOutcome \| "IN_PROGRESS" \| "UNPLAYED" }[]` | Tidak | Status 7 hari UTC terakhir yang berakhir di `today`. |

---

## 6. Pemetaan TypeScript → C# (Unity)

Panduan saat menulis `unity/Assets/Scripts/Api/ApiTypes.cs`:

| TypeScript (`api.ts`) | C# (`ApiTypes.cs`) | Catatan penting |
|---|---|---|
| String-literal union (`TwistId`, `PlayerRank`, `CaseOutcome`, `ApiErrorCode`, dll.) | `string` + `public static class` berisi `public const string` | **Jangan pakai C# `enum`!** Jika server menambah nilai baru di masa depan (mis. twist v1.1), C# `enum` akan gagal parse, sedangkan `string` tetap aman. |
| `number` (integer biasa: `v`, `caseNo`, `score`, `triesLeft`, `style`, `acc`, dll.) | `int` | Semua hitungan, indeks, skor, dan detik berupa integer. |
| `number` (Unix timestamp ms: `SessionState.startedAt`) | `long` | `1796112000000` melebihi batas `int` 32-bit (`2.147.483.647`). Wajib pakai `long`! |
| `number` (pecahan: `PublicTwist.scoreMultiplier`, `ScoreBreakdown.multiplier`) | `float` atau `double` | Nilainya bisa `1.5` pada hari Sabtu. |
| `T \| null` (reference type: `PublicEvidence`, `CaseResult`, `string`, `CaseMethod`, dll.) | `T` (nullable reference type / bisa bernilai `null`) | Selalu cek `!= null` sebelum akses. |
| `T \| null` (value type: `number \| null`, `boolean \| null`) | `int?`, `bool?` | Khususnya `timeLimitSec`, `rankInSub`, `elapsedSec` (di `LeaderboardEntry`), dan `SettingsRequest.flairOptIn`. |
| `T[]` | `List<T>` atau `T[]` | `List<T>` lebih praktis untuk UI Unity; pastikan null-safe bila perlu. |
| `Record<string, string \| number>` (`LocText.params`) | `Dictionary<string, object>` atau `Dictionary<string, string>` | Nilai param saat ini berupa string atau number; bila pakai `Dictionary<string, object>`, gunakan `Convert.ToString(val, CultureInfo.InvariantCulture)` saat substitusi di `StringTable.cs`. |
| `Record<string, never>` (`ShareRequest`) | Kirim string JSON `"{}"` langsung atau kelas kosong `[Serializable] public class ShareRequest {}` | Tidak punya field apa pun. |

### Rekomendasi Serializer: Newtonsoft.Json vs `JsonUtility`

**Sangat disarankan memakai `Newtonsoft.Json` (`com.unity.nuget.newtonsoft-json`)** dan **menghindari `UnityEngine.JsonUtility`** untuk lapisan API:

- `JsonUtility` **tidak bisa** men-deserialize `Dictionary<string, ...>` → `LocText.params` akan selalu kosong/hilang.
- `JsonUtility` **tidak mendukung** nullable value types (`int?`, `bool?`) → `SettingsRequest.flairOptIn = null` atau `LeaderboardEntry.elapsedSec = null` tidak bisa dibedakan dari `false`/`0`.
- `JsonUtility` mengubah field objek bernilai `null` (mis. `"evidence": null`, `"result": null`) menjadi instance baru dengan nilai default kosong, bukan `null` — ini akan mengacaukan pengecekan `res.result != null` dan `res.evidence != null`.
- Dengan `Newtonsoft.Json`:
  - **Wajib** pakai `NullValueHandling.Include` pada request DTO (terutama `AccuseRequest` dan `SettingsRequest`) karena validator server (`checkExactKeys`) menolak payload jika key `method` atau `keyEvidenceId` dihilangkan — keduanya harus terkirim eksplisit sebagai `null`.
  - `MissingMemberHandling.Ignore` (default Newtonsoft) otomatis memenuhi aturan kontrak untuk mengabaikan field baru yang belum dikenal Unity.
  - Perhatikan **IL2CPP / WebGL Managed Code Stripping High** (B-18): tambahkan atribut `[Preserve]` (atau `link.xml`) pada namespace `ApiTypes` agar constructor/field DTO tidak ter-strip saat build.

Contoh ringkas di `ApiTypes.cs`:
```csharp
using System.Collections.Generic;
using Newtonsoft.Json;
using UnityEngine.Scripting;

public static class CaseOutcomes
{
    public const string CaseClosed = "CASE_CLOSED";
    public const string Perfect = "PERFECT";
    public const string ColdCase = "COLD_CASE";
}

[Preserve]
public class LocText
{
    [JsonProperty("key")] public string Key;
    [JsonProperty("params")] public Dictionary<string, object> Params;
}

[Preserve]
public class SettingsRequest
{
    [JsonProperty("lang", NullValueHandling = NullValueHandling.Include)]
    public string Lang;

    [JsonProperty("flairOptIn", NullValueHandling = NullValueHandling.Include)]
    public bool? FlairOptIn;
}
```

---

## 7. Daftar File Mock (`src/shared/mocks/`)

Semua file mock di-generate secara deterministik dari `caseGenerator`, `toPublicCase`, dan `buildCaseReveal` lewat `npm run mocks` (`scripts/mocks.ts`). **Jangan diedit manual.**

| File | Endpoint | Skenario |
|---|---|---|
| `init.json` | `GET /api/init` | Sesi baru hari Selasa (`tue_fake_evidence`, 1 pelaku + 1 bukti palsu). |
| `init.wed.json` | `GET /api/init` | Sesi baru hari Rabu (`wed_accomplices`, 2 pelaku). |
| `inspect.evidence.json` | `POST /api/inspect` | Memeriksa hotspot yang menghasilkan bukti (`evidence` non-null). |
| `inspect.decoy.json` | `POST /api/inspect` | Memeriksa hotspot pengalih (`evidence: null`). |
| `ask.json` | `POST /api/ask` | Menginterogasi tersangka (`s2`, 2 pernyataan awal). |
| `refute.correct.json` | `POST /api/refute` | Bantah! benar, membuka `newStatement` bonus (`isBonus: true`). |
| `refute.wrong.json` | `POST /api/refute` | Bantah! salah, `credibility` berkurang 1 (`newStatement: null`). |
| `accuse.wrong.json` | `POST /api/accuse` | Tuduhan salah, masih ada kesempatan (`triesLeft: 2`, `result: null`). |
| `accuse.correct.json` | `POST /api/accuse` | Tuduhan benar (`CASE_CLOSED`) lengkap dengan `CaseResult` + `CaseReveal`. |
| `accuse.perfect.json` | `POST /api/accuse` | Pelaku + cara + bukti kunci benar (`PERFECT`, `perfectBonus: 300`). |
| `accuse.failed.json` | `POST /api/accuse` | Tuduhan salah ke-3 (`triesLeft: 0`, `COLD_CASE`, `score: 0`, `rankInSub: null`). |
| `error.json` | Semua `/api/*` | Contoh amplop `ApiErrorResponse` (`NO_CREDIBILITY`). |
| `leaderboard.json` | `GET /api/leaderboard?scope=day` | Papan skor harian (`top` + `me`). |
| `player.json` | `GET /api/player` | Data hub pemain read-only (profil, kalender 7 hari, `avatarId`). |
| `settings.json` | `POST /api/settings` | Konfirmasi perubahan bahasa & flair opt-in. |
| `share.json` | `POST /api/share` | Konfirmasi posting comment hasil tanpa spoiler. |

### Cara pemakaian dengan flag `USE_MOCK` di `DevvitBridge.cs`

1. Salin/muat file `src/shared/mocks/*.json` sebagai `TextAsset` (mis. di `Resources/Mocks/`) saat `USE_MOCK = true`.
2. Di `DevvitBridge.cs`, bila `USE_MOCK == true`, lewati `UnityWebRequest` dan langsung kembalikan hasil deserialisasi file mock yang sesuai:
   - `GET /api/init` → `init.json` (atau `init.wed.json` untuk menguji UI 2 pelaku).
   - `POST /api/inspect` → `inspect.decoy.json` jika `objectId` termasuk objek pengalih (mis. `obj_drawer`, `obj_plant`, `obj_trash`), selain itu `inspect.evidence.json`.
   - `POST /api/ask` → `ask.json`.
   - `POST /api/refute` → pilih `refute.correct.json` atau `refute.wrong.json` (bisa pakai toggle debug di Inspector untuk menguji kedua efek UI + `error.json` saat Kredibilitas habis).
   - `POST /api/accuse` → pilih antara `accuse.wrong.json`, `accuse.correct.json`, `accuse.perfect.json`, atau `accuse.failed.json` untuk menguji keempat kondisi layar Tuduhan/Hasil.
   - `POST /api/share` → `share.json`; `GET /api/leaderboard` → `leaderboard.json`; `POST /api/settings` → `settings.json`.
3. Pastikan seluruh DTO di `ApiTypes.cs` lolos parse terhadap **semua 15 file mock** (definisi selesai task B-04).
4. Saat sinkron **S2** (task B-10), cukup ubah `USE_MOCK = false` agar semua pemanggilan langsung mengarah ke `/api/*` asli tanpa mengubah kode UI.

### Menguji API

Panduan bagi Dev B untuk menembak endpoint server asli saat integrasi playtest:

1. **Login, install, lalu set `SERVER_SECRET` (wajib sebelum memanggil `/api/*`):**
   Urutan setup awal di subreddit baru: `upload` → `install` → `devvit settings set SERVER_SECRET` (setting app hanya bisa diset setelah app terpasang).
   ```sh
   npm run login
   devvit upload
   devvit install <subreddit>
   devvit settings set SERVER_SECRET "<secret-bebas-untuk-dev>"
   ```
   Post harian pertama akan muncul pada cron `00:00 UTC` berikutnya (atau setelah reinstall/upgrade). Jika `SERVER_SECRET` belum diset atau kosong saat `/api/*` dipanggil, `caseStore` akan fail-closed (`MissingServerSecretError`) dan semua endpoint permainan mengembalikan **`500 INTERNAL_ERROR`**.
2. **Jalankan playtest di subreddit test:**
   ```sh
   npm run dev
   # ekuivalen dengan: devvit playtest
   ```
   Buka post CaseClosed pada subreddit test di browser yang sudah login Reddit. Request `/api/*` harus dikirim dari dalam origin WebView/playtest Devvit agar header autentikasi Devvit (`userId`, `username`, `subredditId`, `subredditName`) otomatis terpasang oleh host Reddit — memanggil langsung tanpa sesi Reddit menghasilkan **`401 UNAUTHORIZED`**.
3. **Verifikasi server hidup (tanpa auth):**
   ```sh
   curl /api/health
   # → 200 { "ok": true, "service": "case-closed" }
   ```
4. **Contoh pemanggilan per endpoint** (path relatif `/api/*`, body JSON diambil dari skenario mock `src/shared/mocks/*.json` — sesuaikan ID dengan hasil `GET /api/init` hari berjalan):

   - **`GET /api/init`** *(wajib dipanggil pertama kali)*:
     ```sh
     curl -X GET /api/init
     ```
   - **`POST /api/inspect`** *(contoh bukti `inspect.evidence.json` & pengalih `inspect.decoy.json`)*:
     ```sh
     curl -X POST /api/inspect \
       -H "Content-Type: application/json" \
       -d '{"objectId":"obj_laptop"}'

     curl -X POST /api/inspect \
       -H "Content-Type: application/json" \
       -d '{"objectId":"obj_drawer"}'
     ```
   - **`POST /api/ask`** *(contoh `ask.json`)*:
     ```sh
     curl -X POST /api/ask \
       -H "Content-Type: application/json" \
       -d '{"suspectId":"s2"}'
     ```
   - **`POST /api/refute`** *(contoh `refute.correct.json` — pastikan `statementId` sudah didengar via `/api/ask` dan `evidenceId` sudah ditemukan via `/api/inspect`)*:
     ```sh
     curl -X POST /api/refute \
       -H "Content-Type: application/json" \
       -d '{"statementId":"st_0","evidenceId":"ev_2"}'
     ```
   - **`POST /api/accuse`** *(contoh `accuse.correct.json` tanpa bonus & `accuse.perfect.json` lengkap — `method` dan `keyEvidenceId` wajib ada secara eksplisit)*:
     ```sh
     # CASE_CLOSED (method & keyEvidenceId eksplisit null)
     curl -X POST /api/accuse \
       -H "Content-Type: application/json" \
       -d '{"culpritIds":["s2"],"method":null,"keyEvidenceId":null}'

     # PERFECT (culpritIds + method + keyEvidenceId)
     curl -X POST /api/accuse \
       -H "Content-Type: application/json" \
       -d '{"culpritIds":["s2"],"method":{"room":"supply_closet","slot":"03:00"},"keyEvidenceId":"ev_2"}'
     ```
   - **`POST /api/settings`** *(A-20)*: `curl -X POST /api/settings -H "Content-Type: application/json" -d '{"lang":"id","flairOptIn":null}'`
   - **`POST /api/share`** *(A-18)*: `curl -X POST /api/share -H "Content-Type: application/json" -d '{}'`
   - **`GET /api/leaderboard`** *(A-19)*: `curl -X GET "/api/leaderboard?scope=day"`
   - **`GET /api/player`**: `curl -X GET /api/player`
   - **`POST /api/player/avatar`**: `curl -X POST /api/player/avatar -H "Content-Type: application/json" -d '{"avatarId":"nara"}'`

   *(Tips cepat dari DevTools browser di dalam frame playtest: gunakan `await fetch('/api/init').then(r => r.json())` atau `await fetch('/api/inspect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ objectId: 'obj_laptop' }) }).then(r => r.json())` untuk menguji langsung dengan cookie/header Devvit aktif.)*

---

## 8. Aturan Perubahan Kontrak

Ringkasan dari [`docs/TASKS.md §0.2`](TASKS.md#L31-L40):

- Sumber kebenaran kontrak adalah `src/shared/types/api.ts` (milik Dev A), dicerminkan 1:1 di `unity/Assets/Scripts/Api/ApiTypes.cs` (milik Dev B).
- Kontrak v1 **dikunci di sinkron S1 (akhir D1)**.
- Jika perlu perubahan setelah dikunci:
  1. Dev A menulis usulan di chat dengan format: `CONTRACT CHANGE: <endpoint> <field> <alasan>`.
  2. Dev B menyetujui.
  3. Dev A memperbarui `src/shared/types/api.ts`, menjalankan `npm run mocks`, dan menaikkan `v`.
  4. Dev B memperbarui `ApiTypes.cs`.
- **Hanya boleh menambah field (additive-only), dilarang mengganti nama atau menghapus field** sampai setelah submit. Unity wajib mengabaikan field yang tidak dikenal.

---

## 9. Catatan untuk Dev A

Beberapa perbedaan/temuan antara kode implementasi (`src/server/api/**`, `src/server/core/engine.ts`) dan kontrak `src/shared/types/api.ts` (tidak diubah di sini karena dokumen ini hanya mendokumentasikan perilaku kode aktual):

1. **Format `PublicCase.subredditName`:** komentar di `api.ts:248` menulis contoh `'r/CaseClosed'`, sedangkan konteks Devvit, `init.json`, dan `theme.*.params.sub` memakai `"CaseClosedTest"` / `"CaseClosed"` (tanpa prefiks `r/`). Sebaiknya seragamkan komentar `api.ts` agar Dev B tahu pasti apakah harus menambahkan prefiks `r/` sendiri atau tidak.
2. **Penamaan `objectId` yang ganda maknanya:** pada `PublicSceneObject`, `id` bernilai `"obj_laptop"` dan `objectId` bernilai `"laptop"` (nama aset sprite), sedangkan pada `PublicEvidence`, `InspectRequest`, dan `InspectResponse`, field `objectId` bernilai `"obj_laptop"` (mengacu ke `PublicSceneObject.id`). Sudah dijelaskan eksplisit di §3.3 & §5.2 agar Dev B tidak tertukar.
3. **Key i18n tambahan di luar daftar `TASKS.md §0.5`:** mock dan `toPublicCase.ts`/`reveal.ts` memakai beberapa key yang belum tercantum di `TASKS.md §0.5`, yaitu `case.theme.<themeId>.place`, `case.room.<roomId>`, `case.object.<objectId>`, `case.stmt.location.self.<true|false>` (params `{room, slot}`), `case.refute.correct`, `case.refute.wrong`, `case.reveal.refuted_lie`, `case.reveal.fake_evidence`, dan `case.reveal.method`. Pastikan semuanya masuk saat membuat `en/case.json` dan `id/case.json` (A-12/A-14).
4. **Nama `PublicSceneObject.objectId` pada hotspot bukti:** *(Fixed — A-06 follow-up)* Sebelumnya hotspot bukti memakai `objectId` yang sama dengan `EvidenceKind` sementara pengalih memakai nama lain. Kini semua kasus memakai pool tetap 7 objek netral (`chair`, `mug`, `monitor`, `laptop`, `drawer`, `plant`, `trash` dengan `id` `obj_<objectId>`) yang urutannya diacak oleh RNG, dan hotspot yang tidak berisi bukti mengembalikan teks `case.decoy.<objectId>`.
5. **Perilaku `CASE_EXPIRED` (`409`) saat rollover UTC hanya aktif pada `POST /api/accuse` dengan header `x-case-date`:** `routes/accuse.ts:30-32` mengecek header opsional `x-case-date` terhadap `utcDate(nowMs)` dan langsung mengembalikan `409 CASE_EXPIRED` jika berbeda. Sementara itu, `inspect.ts`, `ask.ts`, `refute.ts` (dan `accuse.ts` tanpa header `x-case-date`) tidak mengecek header tersebut sehingga setelah pergantian hari UTC (`00:00:00 UTC`) tanpa `/api/init`, route mencari `sess:{newDate}:{userId}` yang belum ada dan mengembalikan `409 INVALID_ACTION_ORDER`.
6. **`NO_TRIES_LEFT` (`423`, `api.ts:109` & `errors.ts:18`) unreachable pada alur normal:** di `engine.ts:590-591`, tuduhan salah ke-3 langsung mengeset `done = true`, sementara `accuse()` mengecek `if (s.done)` (`engine.ts:487`) sebelum `if (s.triesLeft <= 0)` (`engine.ts:490`). Akibatnya, panggilan `/api/accuse` setelah gagal ke-3 selalu menghasilkan `409 CASE_ALREADY_FINISHED`, bukan `423 NO_TRIES_LEFT` (yang hanya berfungsi sebagai guard defensif).
7. **Fallback `UserProfile.name` ke `ctx.userId` (`init.ts:40` vs `api.ts:268`):** `api.ts` mendokumentasikan `UserProfile.name` sebagai username Reddit (tanpa `u/`), sedangkan `init.ts:40` melakukan fallback `ctx.username ?? ctx.userId` (yang bisa berupa `t2_...` jika `username` tidak tersedia di konteks Devvit).
8. **`AccuseRequest.keyEvidenceId` tidak mengecek apakah bukti sudah ditemukan (`engine.ts:527-535`):** `accuse()` hanya mengecek bahwa `keyEvidenceId` ada di `case.evidence` (`404 NOT_FOUND`), tidak mensyaratkan pemain sudah men-inspect hotspot bukti tersebut lebih dulu (berbeda dengan `refute()` yang mengecek `hasFoundEvidence`). Pertimbangkan apakah ini memang disengaja atau perlu dicek `hasFoundEvidence`.
