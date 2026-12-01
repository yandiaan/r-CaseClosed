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
- **Kebijakan `null` eksplisit:** kontrak v1 memakai `T | null` eksplisit alih-alih field opsional yang hilang dari JSON — jadi field tetap dikirim dengan nilai `null` bila kosong (contoh: `"evidence": null`, `"result": null`). Satu-satunya pengecualian adalah `LocText.params` yang bersifat opsional (`params?`) dan boleh dihilangkan atau berupa `{}`.
- **Keamanan (anti-cheat):** `PublicCase` yang dikirim ke client **tidak pernah** memuat field rahasia (`truth`, `isLie`, `culprits`, `fake`, `refutes`, `keyEvidenceIds`, `method`, `unlockedByStmtId`, atau `kind`/`evidenceId` pada objek TKP yang belum diperiksa). Unity cukup merender data dari server tanpa menyimpan logika kebenaran.

---

## 2. Alur Pemanggilan

### Alur normal satu sesi harian

```text
1. GET  /api/init              → Ambil profil user, PublicCase hari ini, & SessionState
   └─ (Opsional kapan saja) POST /api/settings → Ubah bahasa (en/id) atau flairOptIn

2. Fase Investigasi (berulang, urutan bebas sesuai progres pemain):
   ├─ POST /api/inspect        → Periksa hotspot TKP (7 objek → bukti atau pengalih)
   ├─ POST /api/ask            → Interogasi tersangka (dapat 2 pernyataan awal + bonus yg sudah terbuka)
   └─ POST /api/refute         → Bantah! pernyataan pakai bukti (benar = pernyataan bonus, salah = -1 Kredibilitas)

3. Fase Tuduhan (maksimal 3 kesempatan):
   └─ POST /api/accuse         → Kirim culpritIds (+ method & keyEvidenceId opsional untuk PERFECT)
      ├─ salah & triesLeft > 0 → lanjut investigasi / tuduh lagi (result: null)
      └─ benar ATAU triesLeft == 0 → kasus selesai, terima CaseResult + CaseReveal

4. Layar Hasil (hanya setelah kasus selesai):
   ├─ POST /api/share          → Posting 1 comment hasil tanpa spoiler (maks 1× per kasus)
   └─ GET  /api/leaderboard    → Lihat papan skor ?scope=day atau ?scope=week
```

### Resume saat refresh / buka ulang di tengah permainan

- Setiap kali aplikasi dimuat, Unity selalu memanggil `GET /api/init` lebih dulu.
- Server menyimpan sesi per user per tanggal (`SET NX`), sehingga refresh **tidak mereset progres**.
- `InitResponse.session` mengembalikan seluruh state terakhir (`inspectedObjectIds`, `evidence`, `askedSuspectIds`, `statements`, `refutedStatementIds`, `wrongAccusations`, `credibility`, `triesLeft`, `elapsedSec`), dan `case.sceneObjects` sudah menandai `inspected` dan `foundEvidenceId`. Unity langsung memulihkan UI dari data ini.

### Main kedua kali di hari yang sama

- Jika pemain membuka lagi post kasus yang sudah selesai di hari UTC yang sama, `GET /api/init` mengembalikan `session.done === true` dan `session.result !== null`.
- Unity harus **langsung mengarahkan pemain ke layar Hasil** memakai `session.result`.
- Di layar Hasil, pemain tetap bisa memanggil `POST /api/share` selama `session.shared === false`, dan melihat `GET /api/leaderboard`. Semua aksi investigasi/tuduhan (`/api/inspect`, `/api/ask`, `/api/refute`, `/api/accuse`) akan ditolak dengan `CASE_ALREADY_FINISHED`.

---

## 3. Daftar Endpoint

Ringkasan 8 endpoint pada kontrak v1:

| Method | Path | Request Type | Response Type |
|---|---|---|---|
| `GET` | `/api/init` | – | `InitResponse` |
| `POST` | `/api/settings` | `SettingsRequest` | `SettingsResponse` |
| `POST` | `/api/inspect` | `InspectRequest` | `InspectResponse` |
| `POST` | `/api/ask` | `AskRequest` | `AskResponse` |
| `POST` | `/api/refute` | `RefuteRequest` | `RefuteResponse` |
| `POST` | `/api/accuse` | `AccuseRequest` | `AccuseResponse` |
| `POST` | `/api/share` | `ShareRequest` | `ShareResponse` |
| `GET` | `/api/leaderboard` | `LeaderboardQuery` (query) | `LeaderboardResponse` |

---

### 3.1 `GET /api/init`

Mengambil profil pemain, data kasus harian yang aman untuk client (`PublicCase`), dan state sesi pemain (`SessionState`). Dipakai saat pertama buka maupun saat resume setelah refresh.

**Request:** tidak ada body atau query parameter.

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
        "id": "archive_desk",
        "name": {
          "key": "case.room.archive_desk",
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
        "id": "supply_closet",
        "name": {
          "key": "case.room.supply_closet",
          "params": {}
        }
      }
    ],
    "sceneObjects": [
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
        "id": "obj_mug_empty",
        "inspected": false,
        "label": {
          "key": "case.object.mug_empty",
          "params": {}
        },
        "objectId": "mug_empty"
      },
      {
        "foundEvidenceId": null,
        "id": "obj_sticky_note",
        "inspected": false,
        "label": {
          "key": "case.object.sticky_note",
          "params": {}
        },
        "objectId": "sticky_note"
      },
      {
        "foundEvidenceId": null,
        "id": "obj_mod",
        "inspected": false,
        "label": {
          "key": "case.object.mod",
          "params": {}
        },
        "objectId": "mod"
      },
      {
        "foundEvidenceId": null,
        "id": "obj_keycard",
        "inspected": false,
        "label": {
          "key": "case.object.keycard",
          "params": {}
        },
        "objectId": "keycard"
      },
      {
        "foundEvidenceId": null,
        "id": "obj_kopi",
        "inspected": false,
        "label": {
          "key": "case.object.kopi",
          "params": {}
        },
        "objectId": "kopi"
      },
      {
        "foundEvidenceId": null,
        "id": "obj_night",
        "inspected": false,
        "label": {
          "key": "case.object.night",
          "params": {}
        },
        "objectId": "night"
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
          "shirt": "#6b6b6b",
          "skin": "#d9a27a",
          "style": 3
        },
        "name": "mie_ayam"
      },
      {
        "id": "s1",
        "look": {
          "acc": 2,
          "hair": "#7a7a7a",
          "shirt": "#2f7a5d",
          "skin": "#8a5a3b",
          "style": 0
        },
        "name": "kopi_susu"
      },
      {
        "id": "s2",
        "look": {
          "acc": 1,
          "hair": "#7a7a7a",
          "shirt": "#6b6b6b",
          "skin": "#d9a27a",
          "style": 0
        },
        "name": "teh_botol"
      },
      {
        "id": "s3",
        "look": {
          "acc": 0,
          "hair": "#5a3a22",
          "shirt": "#2f5d8a",
          "skin": "#8a5a3b",
          "style": 3
        },
        "name": "pixel_fox"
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

**Error code yang mungkin dikembalikan:** `UNAUTHORIZED`, `NOT_FOUND`, `RATE_LIMITED`, `INTERNAL_ERROR`.

---

### 3.2 `POST /api/settings`

Memperbarui preferensi bahasa (`en`/`id`) dan/atau opt-in flair detektif milik pemain. Kirim `null` untuk field yang tidak ingin diubah.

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

**Error code yang mungkin dikembalikan:** `UNAUTHORIZED`, `BAD_REQUEST`, `RATE_LIMITED`, `INTERNAL_ERROR`.

---

### 3.3 `POST /api/inspect`

Memeriksa salah satu dari 7 hotspot di TKP. Jika hotspot menyimpan bukti, server mengembalikan `PublicEvidence`; jika pengalih (decoy), `evidence` bernilai `null` dan `text` berisi kalimat pengalih.

**Request (`InspectRequest`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `objectId` | `string` | Tidak | ID hotspot dari `PublicSceneObject.id` (contoh: `"obj_mod"`, `"obj_trash"`). |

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
  "objectId": "obj_mod"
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
    "id": "ev_0",
    "kind": "mod",
    "location": null,
    "name": {
      "key": "case.ev.mod.name",
      "params": {}
    },
    "objectId": "obj_mod"
  },
  "objectId": "obj_mod",
  "text": {
    "key": "case.ev.mod.found",
    "params": {}
  },
  "v": 1
}
```

**Contoh response — pengalih/decoy** (disalin verbatim dari `src/shared/mocks/inspect.decoy.json`, request `{"objectId": "obj_trash"}`):
```json
{
  "alreadyInspected": false,
  "evidence": null,
  "objectId": "obj_trash",
  "text": {
    "key": "case.decoy.trash",
    "params": {}
  },
  "v": 1
}
```

**Error code yang mungkin dikembalikan:** `UNAUTHORIZED`, `BAD_REQUEST`, `NOT_FOUND`, `RATE_LIMITED`, `CASE_ALREADY_FINISHED`, `CASE_EXPIRED`, `INTERNAL_ERROR`.

---

### 3.4 `POST /api/ask`

Menginterogasi seorang tersangka untuk mendapatkan 2 pernyataan awalnya (plus pernyataan bonus yang sudah terbuka bila tersangka pernah dibantah sebelumnya).

**Request (`AskRequest`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `suspectId` | `string` | Tidak | ID tersangka dari `PublicSuspect.id` (contoh: `"s3"`). |

**Response (`AskResponse`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `v` | `ApiVersion` (`1`) | Tidak | Versi kontrak API. |
| `suspectId` | `string` | Tidak | ID tersangka yang diinterogasi. |
| `statements` | `PublicStatement[]` | Tidak | Daftar 2 pernyataan awal tersangka ditambah pernyataan bonus yang sudah terbuka. |

**Contoh request:**
```json
{
  "suspectId": "s3"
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
      "subjectId": "s3",
      "suspectId": "s3",
      "text": {
        "key": "case.stmt.kopi.self.false",
        "params": {}
      }
    },
    {
      "claim": "location",
      "id": "st_2",
      "isBonus": false,
      "refuted": false,
      "subjectId": "s3",
      "suspectId": "s3",
      "text": {
        "key": "case.stmt.location.self.true",
        "params": {
          "room": "archive_desk",
          "slot": "02:00"
        }
      }
    }
  ],
  "suspectId": "s3",
  "v": 1
}
```

**Error code yang mungkin dikembalikan:** `UNAUTHORIZED`, `BAD_REQUEST`, `NOT_FOUND`, `RATE_LIMITED`, `CASE_ALREADY_FINISHED`, `CASE_EXPIRED`, `INTERNAL_ERROR`.

---

### 3.5 `POST /api/refute`

Melakukan aksi **Bantah!** dengan memasangkan satu pernyataan yang sudah didengar dan satu bukti yang sudah ditemukan. Jika benar, membuka pernyataan bonus (`newStatement`); jika salah, mengurangi `credibility` sebanyak 1.

**Request (`RefuteRequest`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `statementId` | `string` | Tidak | ID pernyataan yang dibantah (`PublicStatement.id`). Harus sudah didengar lewat `/api/ask`. |
| `evidenceId` | `string` | Tidak | ID bukti yang diajukan (`PublicEvidence.id`). Harus sudah ditemukan lewat `/api/inspect`. |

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
  "evidenceId": "ev_1"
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
    "subjectId": "s3",
    "suspectId": "s3",
    "text": {
      "key": "case.stmt.location.self.false",
      "params": {
        "room": "studio_booth",
        "slot": "02:00"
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

**Error code yang mungkin dikembalikan:** `UNAUTHORIZED`, `BAD_REQUEST`, `NOT_FOUND`, `RATE_LIMITED`, `CASE_ALREADY_FINISHED`, `CASE_EXPIRED`, `INVALID_ACTION_ORDER`, `NO_CREDIBILITY`, `ALREADY_REFUTED`, `INTERNAL_ERROR`.

---

### 3.6 `POST /api/accuse`

Mengajukan tuduhan akhir (maksimal 3 kesempatan). Komponen `culpritIds` wajib; `method` dan `keyEvidenceId` opsional (kirim `null` bila dikosongkan) untuk mengejar status `PERFECT` (+300 skor). Jumlah elemen `culpritIds` harus sesuai `case.twist.culpritCount` (1 pada hari normal, 2 pada hari Rabu `wed_accomplices`).

**Request (`AccuseRequest`):**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `culpritIds` | `string[]` | Tidak | Daftar ID tersangka yang dituduh (`PublicSuspect.id`). Panjangnya harus sama dengan `PublicTwist.culpritCount`. |
| `method` | `CaseMethod \| null` | Ya | Tebakan cara (ruangan + jam) untuk bonus `PERFECT`, atau `null` jika tidak diisi. |
| `keyEvidenceId` | `string \| null` | Ya | Tebakan ID bukti kunci (`PublicEvidence.id`) untuk bonus `PERFECT`, atau `null` jika tidak diisi. |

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
  "culpritIds": ["s3"],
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
          "percentage": 15,
          "suspectId": "s1"
        },
        {
          "count": 20,
          "percentage": 18,
          "suspectId": "s2"
        },
        {
          "count": 62,
          "percentage": 56,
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
        "s3"
      ],
      "explanations": [
        {
          "key": "case.reveal.refuted_lie",
          "params": {
            "evidence": "kopi",
            "statement": "st_0",
            "suspect": "pixel_fox"
          }
        },
        {
          "key": "case.reveal.refuted_lie",
          "params": {
            "evidence": "keycard",
            "statement": "st_2",
            "suspect": "pixel_fox"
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
            "room": "studio_booth",
            "slot": "02:00"
          }
        }
      ],
      "fakeEvidenceIds": [
        "ev_3"
      ],
      "keyEvidenceIds": [
        "ev_1",
        "ev_2"
      ],
      "method": {
        "room": "studio_booth",
        "slot": "02:00"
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

**Error code yang mungkin dikembalikan:** `UNAUTHORIZED`, `BAD_REQUEST`, `NOT_FOUND`, `RATE_LIMITED`, `CASE_ALREADY_FINISHED`, `CASE_EXPIRED`, `NO_TRIES_LEFT`, `DUPLICATE_ACCUSATION`, `INVALID_CULPRIT_COUNT`, `INTERNAL_ERROR`.

---

### 3.7 `POST /api/share`

Memposting 1 comment hasil berbasis emoji tanpa spoiler ke thread post harian (dalam bahasa pemain saat ini). Hanya bisa dipanggil setelah kasus selesai dan maksimal 1× per kasus.

**Request (`ShareRequest`):** objek JSON kosong `{}` (`Record<string, never>`).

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

**Error code yang mungkin dikembalikan:** `UNAUTHORIZED`, `RATE_LIMITED`, `CASE_NOT_FINISHED`, `ALREADY_SHARED`, `INTERNAL_ERROR`.

---

### 3.8 `GET /api/leaderboard`

Mengambil papan skor harian atau mingguan di subreddit tempat game terpasang, beserta posisi pemain saat ini (`me`).

**Request (`LeaderboardQuery` — query string):**

| Parameter | Tipe | Null? | Arti |
|---|---|---|---|
| `scope` | `LeaderboardScope` (`"day" \| "week"`) | Tidak | Rentang leaderboard: `"day"` (harian) atau `"week"` (mingguan). |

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

**Error code yang mungkin dikembalikan:** `UNAUTHORIZED`, `BAD_REQUEST`, `RATE_LIMITED`, `INTERNAL_ERROR`.

---

## 4. Penanganan Error

Setiap respons HTTP non-2xx mengembalikan amplop `ApiErrorResponse`:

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

**Contoh response error** (disalin verbatim dari `src/shared/mocks/error.json`):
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

| `ApiErrorCode` | Kapan terjadi | Saran key UI |
|---|---|---|
| `UNAUTHORIZED` | Sesi/identitas Reddit user tidak tersedia atau tidak valid. | `ui.error.UNAUTHORIZED` |
| `BAD_REQUEST` | Payload JSON tidak valid, field wajib kosong, atau nilai parameter di luar kontrak (mis. `scope` bukan `day`/`week`). | `ui.error.BAD_REQUEST` |
| `NOT_FOUND` | Kasus, `objectId`, `suspectId`, `statementId`, atau `evidenceId` tidak ditemukan. | `ui.error.NOT_FOUND` |
| `RATE_LIMITED` | Pemain melebihi batas rate limit (10 request/detik per user, PRD §4.6). | `ui.error.RATE_LIMITED` |
| `CASE_ALREADY_FINISHED` | Memanggil aksi investigasi/tuduhan padahal `session.done === true`. | `ui.error.CASE_ALREADY_FINISHED` |
| `CASE_EXPIRED` | Hari UTC berganti dan kasus yang sedang dimainkan sudah tidak menerima aksi lagi. | `ui.error.CASE_EXPIRED` |
| `INVALID_ACTION_ORDER` | Aksi di luar urutan logis, mis. memanggil `/api/refute` memakai bukti yang belum di-inspect atau pernyataan yang belum didengar lewat `/api/ask`. | `ui.error.INVALID_ACTION_ORDER` |
| `NO_CREDIBILITY` | Memanggil `/api/refute` saat `credibility === 0`. | `ui.error.NO_CREDIBILITY` |
| `ALREADY_REFUTED` | Memanggil `/api/refute` pada pernyataan yang sudah berhasil dibantah sebelumnya. | `ui.error.ALREADY_REFUTED` |
| `NO_TRIES_LEFT` | Memanggil `/api/accuse` saat `triesLeft === 0`. | `ui.error.NO_TRIES_LEFT` |
| `DUPLICATE_ACCUSATION` | Mengirim kombinasi tuduhan yang persis sama dengan percobaan gagal sebelumnya. | `ui.error.DUPLICATE_ACCUSATION` |
| `INVALID_CULPRIT_COUNT` | Panjang `culpritIds` tidak sesuai `case.twist.culpritCount` (mis. kirim 1 pelaku di hari Rabu yang butuh 2 pelaku). | `ui.error.INVALID_CULPRIT_COUNT` |
| `CASE_NOT_FINISHED` | Memanggil `/api/share` sebelum kasus berakhir (`session.done === false`). | `ui.error.CASE_NOT_FINISHED` |
| `ALREADY_SHARED` | Memanggil `/api/share` lebih dari 1× pada kasus yang sama (`session.shared === true`). | `ui.error.ALREADY_SHARED` |
| `INTERNAL_ERROR` | Kesalahan tak terduga di server atau Redis/Reddit API. | `ui.error.INTERNAL_ERROR` |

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

**`LocText`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `key` | `string` | Tidak | Key i18n pada `case.json` atau `ui.json`. |
| `params` | `Record<string, string \| number>` (opsional) | Boleh tidak ada / `{}` | Parameter substitusi placeholder template. |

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
| `id` | `string` | Tidak | ID unik hotspot yang dikirim sebagai `InspectRequest.objectId` (contoh: `"obj_mod"`). |
| `objectId` | `string` | Tidak | Identifier aset/sprite objek di Unity (contoh: `"mod"`, `"trash"`). |
| `label` | `LocText` | Tidak | Label tooltip / aksesibilitas hotspot. |
| `inspected` | `boolean` | Tidak | `true` bila pemain sudah memeriksa hotspot ini. |
| `foundEvidenceId` | `string \| null` | Ya | ID bukti yang ditemukan bila `inspected === true` dan hotspot berisi bukti; `null` bila belum diperiksa atau pengalih. |

**`PublicEvidence`:**

| Field | Tipe | Null? | Arti |
|---|---|---|---|
| `id` | `string` | Tidak | ID unik bukti (contoh: `"ev_0"`). |
| `kind` | `EvidenceKind` | Tidak | Kategori bukti (`"cat"`, `"kopi"`, `"night"`, `"mod"`, atau `"keycard"`). |
| `objectId` | `string` | Tidak | ID hotspot tempat bukti ditemukan (mengacu ke `PublicSceneObject.id`, mis. `"obj_mod"`). |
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
| `rank` | `number` | Tidak | Peringkat berbasis 1 (`1`, `2`, `3`, ...). |
| `username` | `string` | Tidak | Username Reddit pemain (tanpa prefiks `u/`). |
| `score` | `number` | Tidak | Skor pada periode leaderboard. |
| `elapsedSec` | `number \| null` | Ya | Waktu selesai dalam detik untuk scope `day`, atau `null` untuk agregat `week`. |
| `playerRank` | `PlayerRank` | Tidak | Pangkat detektif pemain. |
| `streak` | `number` | Tidak | Streak pemain. |
| `isCurrentUser` | `boolean` | Tidak | `true` jika baris ini milik pemain yang sedang login (untuk highlight baris). |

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
  - `NullValueHandling.Include` pada request (supaya `SettingsRequest` / `AccuseRequest` tetap mengirim `null` eksplisit).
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
| `ask.json` | `POST /api/ask` | Menginterogasi tersangka (`s3`, 2 pernyataan awal). |
| `refute.correct.json` | `POST /api/refute` | Bantah! benar, membuka `newStatement` bonus (`isBonus: true`). |
| `refute.wrong.json` | `POST /api/refute` | Bantah! salah, `credibility` berkurang 1 (`newStatement: null`). |
| `accuse.wrong.json` | `POST /api/accuse` | Tuduhan salah, masih ada kesempatan (`triesLeft: 2`, `result: null`). |
| `accuse.correct.json` | `POST /api/accuse` | Tuduhan benar (`CASE_CLOSED`) lengkap dengan `CaseResult` + `CaseReveal`. |
| `accuse.perfect.json` | `POST /api/accuse` | Pelaku + cara + bukti kunci benar (`PERFECT`, `perfectBonus: 300`). |
| `accuse.failed.json` | `POST /api/accuse` | Tuduhan salah ke-3 (`triesLeft: 0`, `COLD_CASE`, `score: 0`, `rankInSub: null`). |
| `error.json` | Semua `/api/*` | Contoh amplop `ApiErrorResponse` (`NO_CREDIBILITY`). |
| `leaderboard.json` | `GET /api/leaderboard?scope=day` | Papan skor harian (`top` + `me`). |
| `settings.json` | `POST /api/settings` | Konfirmasi perubahan bahasa & flair opt-in. |
| `share.json` | `POST /api/share` | Konfirmasi posting comment hasil tanpa spoiler. |

### Cara pemakaian dengan flag `USE_MOCK` di `DevvitBridge.cs`

1. Salin/muat file `src/shared/mocks/*.json` sebagai `TextAsset` (mis. di `Resources/Mocks/`) saat `USE_MOCK = true`.
2. Di `DevvitBridge.cs`, bila `USE_MOCK == true`, lewati `UnityWebRequest` dan langsung kembalikan hasil deserialisasi file mock yang sesuai:
   - `GET /api/init` → `init.json` (atau `init.wed.json` untuk menguji UI 2 pelaku).
   - `POST /api/inspect` → `inspect.decoy.json` jika `objectId` termasuk objek pengalih (mis. `obj_trash`, `obj_mug_empty`, `obj_sticky_note`), selain itu `inspect.evidence.json`.
   - `POST /api/ask` → `ask.json`.
   - `POST /api/refute` → pilih `refute.correct.json` atau `refute.wrong.json` (bisa pakai toggle debug di Inspector untuk menguji kedua efek UI + `error.json` saat Kredibilitas habis).
   - `POST /api/accuse` → pilih antara `accuse.wrong.json`, `accuse.correct.json`, `accuse.perfect.json`, atau `accuse.failed.json` untuk menguji keempat kondisi layar Tuduhan/Hasil.
   - `POST /api/share` → `share.json`; `GET /api/leaderboard` → `leaderboard.json`; `POST /api/settings` → `settings.json`.
3. Pastikan seluruh DTO di `ApiTypes.cs` lolos parse terhadap **semua 15 file mock** (definisi selesai task B-04).
4. Saat sinkron **S2** (task B-10), cukup ubah `USE_MOCK = false` agar semua pemanggilan langsung mengarah ke `/api/*` asli tanpa mengubah kode UI.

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

Beberapa hal kecil yang ditemukan saat mendokumentasikan `api.ts` dan mock (tidak diubah di sini karena kontrak v1):

1. **Format `PublicCase.subredditName`:** komentar di `api.ts` menulis contoh `'r/CaseClosed'`, sedangkan `init.json` dan `theme.*.params.sub` memakai `"CaseClosedTest"` (tanpa prefiks `r/`). Sebaiknya seragamkan di implementasi server agar Dev B tahu pasti apakah harus menambahkan prefiks `r/` sendiri atau tidak.
2. **Penamaan `objectId` yang ganda maknanya:** pada `PublicSceneObject`, `id` bernilai `"obj_mod"` dan `objectId` bernilai `"mod"` (nama aset sprite), sedangkan pada `PublicEvidence`, `InspectRequest`, dan `InspectResponse`, field `objectId` bernilai `"obj_mod"` (mengacu ke `PublicSceneObject.id`). Sudah dijelaskan eksplisit di §3.3 & §5.2 agar Dev B tidak tertukar.
3. **Key i18n tambahan di luar daftar `TASKS.md §0.5`:** mock dan `toPublicCase.ts`/`reveal.ts` memakai beberapa key yang belum tercantum di `TASKS.md §0.5`, yaitu `case.theme.<themeId>.place`, `case.room.<roomId>`, `case.object.<objectId>`, `case.stmt.location.self.<true|false>` (params `{room, slot}`), `case.refute.correct`, `case.refute.wrong`, `case.reveal.refuted_lie`, `case.reveal.fake_evidence`, dan `case.reveal.method`. Pastikan semuanya masuk saat membuat `en/case.json` dan `id/case.json` (A-12/A-14).
4. **Nama `PublicSceneObject.objectId` pada hotspot bukti:** di `init.json`, hotspot bukti memakai `objectId` yang sama persis dengan `EvidenceKind` (`"mod"`, `"keycard"`, `"kopi"`, `"night"`), sementara pengalih memakai `"trash"`, `"mug_empty"`, `"sticky_note"`. Tidak melanggar anti-cheat serializer, tetapi perlu diwaspadai jika ingin objek bukti dan pengalih terlihat sama-sama netral dari sisi nama aset.
