# Spec: Quiz ออนไลน์ที่ตรวจอัตโนมัติ (Online Quiz)

เวอร์ชัน 0.1 • 30 พ.ย. 2026 • ผู้เขียน: Claude (ร่างให้ อ.ธนา) • ใช้กับวิชา OOP (C++) และวิชาอื่นที่มี Quiz อ่านโค้ด

เอกสารนี้เขียนให้ Claude Code (หรือนักพัฒนา) ใช้เป็นสเปกในการเพิ่ม feature เข้าไปใน LMS เดิม ใช้สัญลักษณ์แบบเดียวกับ SPEC_GitHub_Grader.md: **[ต้องตัดสินใจ]** คือจุดที่ผู้สอนต้องเลือกก่อนเริ่มเขียน **[ตรวจก่อนใช้]** คือข้อมูลที่ผู้เขียนยังไม่ได้ยืนยัน

---

## 1. เป้าหมาย

1. ย้าย Quiz รายสัปดาห์ (ประมาณ 100 คน 8 ครั้งต่อเทอม) จากกระดาษขึ้น LMS ทำในคาบ จำกัดเวลา ไม่ต้องพิมพ์และไม่ต้องตรวจเองเกือบทั้งหมด
2. รองรับคำถาม 4 แบบ: ปรนัย (`mcq`), เขียนผลลัพธ์ของโปรแกรม (`trace`), เติมคำ (`fill`) และเขียนตอบสั้น (`short`) สามแบบแรกตรวจอัตโนมัติ แบบสุดท้ายผู้สอนตรวจผ่านหน้าตรวจรายข้อ
3. **ใช้รูปแบบ JSON เดิมของ Pre-test ได้ทันที** (ไฟล์ W01_Pretest_C_Basics.json ต้อง import ได้โดยไม่แก้) และขยายรูปแบบสำหรับ Quiz
4. ตรวจความถูกต้องของข้อสอบตอน import: โค้ดทุกข้อที่เป็น `trace` ต้องรันจริงแล้วได้ผลตรงกับเฉลย และต้องให้ผล **คงที่** (ไม่ใช่ Undefined Behavior)
5. ลดโอกาสลอกและใช้ AI ด้วยรหัสเข้าห้อง เวลาจำกัด การสุ่มลำดับ และข้อสอบหลายชุด (variant)
6. รายงานรายข้อที่ช่วยผู้สอน เช่น นักศึกษาเลือกตัวเลือกผิดข้อใดมากที่สุด และคำตอบ trace ที่ผิดซ้ำกันมากที่สุด
7. คำนวณคะแนนหมวด Quiz ตามแผนการสอน (คะแนนดิบรวมแปลงเป็น 10 คะแนน ตัดครั้งต่ำสุด 1 ครั้ง)

### นอกขอบเขต (เวอร์ชันนี้)

- คำถามที่นักศึกษาเขียนโค้ดแล้วให้ระบบรันตรวจ (ใช้ grader เดิมหรือ GitHub Grader แทน)
- คำถามแบบวาดรูป (ใช้ `fill` แบบตารางแทน ดูข้อ 4.4)
- ระบบคุมสอบเต็มรูปแบบ (lockdown browser, กล้อง)

---

## 2. หลักการสำคัญ

1. **ตรวจ trace ด้วยการเทียบข้อความ ไม่รันโค้ดของนักศึกษา** นักศึกษาพิมพ์ผลลัพธ์ ระบบเทียบกับเฉลยที่ยืนยันแล้วตอน import ระหว่างสอบจึงไม่มีงาน compile เลย 100 คนส่งพร้อมกันก็ไม่มีภาระ
2. **เฉลยไม่ออกจาก server จนกว่าจะประกาศผล** API ฝั่งนักศึกษาต้องตัด `correct`, `expected`, `answer`, `feedback`, `rubric`, `sample` ออกทุกครั้ง การตรวจทำฝั่ง server เท่านั้น (ข้อ 10)
3. **เวลาเป็นของ server** เวลาเริ่ม เวลาหมด และการส่งอัตโนมัติคำนวณจากนาฬิกาของ server
4. **ข้อสอบมี version** แก้ข้อสอบหลังมีคนทำแล้วต้องเป็น version ใหม่ และสั่งตรวจใหม่ (regrade) ได้

---

## 3. สถาปัตยกรรม

```
[React LMS (browser)]
        │  HTTPS + session ของ LMS
        ▼
[Quiz API] ─── DB: quizzes, sessions, attempts, answers, scores
        │  (เฉพาะตอน import/verify ข้อสอบ)
        ▼
[Verifier] ── รันโค้ดของผู้สอนใน image ของวิชา (oop-cpp) หรือ Piston
```

- Quiz API อยู่ใน backend เดียวกับ Grader API ของ SPEC_GitHub_Grader.md ได้
- **[ต้องตัดสินใจ] เครื่องที่ใช้ verify:**
  - **(แนะนำ) Grader Worker + image `oop-cpp`:** g++ 13.3 และ Valgrind 3.22 ตรงกับที่นักศึกษาใช้
  - **Piston:** ใช้ได้ถ้ายังไม่มี Worker แต่รุ่น gcc ของ Piston อาจไม่ตรง และไม่มี Valgrind **[ตรวจก่อนใช้]** รุ่น gcc ใน Piston ของภาควิชา
- Verifier รันเฉพาะโค้ดของผู้สอนตอน import ไม่รันโค้ดของนักศึกษา แต่ยังต้องรันแบบ sandbox ตามข้อ 6.2 ของ SPEC_GitHub_Grader.md (ไม่มีเครือข่าย จำกัดเวลาและหน่วยความจำ)

---

## 4. รูปแบบ JSON

### 4.1 ความเข้ากันได้กับรูปแบบเดิม (format 1)

ไฟล์ที่ **ไม่มี** key `format` ถือเป็น format 1 (รูปแบบ Pre-test) และตีความดังนี้:

| key | ความหมายใน format 1 |
|---|---|
| `title`, `description` | ชื่อและคำอธิบาย |
| `dontKnow` | ข้อความตัวเลือก E ที่เพิ่มท้ายทุกข้อ นับเป็นคำตอบผิด |
| `background` | คำถามสำรวจ (`checkbox`, `choice`, `scale` 1–5) ไม่มีคะแนน |
| `questions[]` | ทุกข้อเป็น `mcq` ข้อละ 1 คะแนน ใช้ `no` เป็น id |

### 4.2 Format 2: โครงสร้างระดับบน

```json
{
  "format": 2,
  "kind": "quiz",
  "key": "OOP-W03-quiz",
  "title": "Quiz สัปดาห์ที่ 3: Constructor, Destructor และ Exception",
  "description": "ทำคนเดียว 20 นาที ห้ามใช้ AI ห้ามรันโปรแกรม",
  "dontKnow": null,
  "timeLimitMin": 20,
  "language": { "id": "cpp", "flags": "-std=c++17 -Wall -Wextra -Wpedantic -g" },
  "shuffle": { "sections": false, "questions": false, "choices": true },
  "background": [],
  "sections": [
    { "id": "A", "title": "ตอน A: Trace (4 คะแนน)", "questions": [] }
  ]
}
```

| key | บังคับ | ความหมาย |
|---|---|---|
| `format` | ใช่ | ต้องเป็น `2` |
| `kind` | ใช่ | `quiz` (มีคะแนน) • `pretest` / `posttest` (วัดพัฒนาการ ไม่เข้าหมวด Quiz) |
| `key` | ใช่ | รหัสไม่ซ้ำ ใช้ผูก version |
| `dontKnow` | ไม่ | `null` หรือไม่ใส่ = ไม่มีตัวเลือก E (Quiz ที่มีคะแนนไม่ควรมี) |
| `timeLimitMin` | ใช่ (quiz) | เวลาทำต่อคน |
| `language` | ถ้ามีโค้ด | ภาษาและ flag ที่ใช้ verify |
| `shuffle` | ไม่ | ค่าเริ่มต้น `{ "sections": false, "questions": false, "choices": true }` |
| `sections` | อย่างใดอย่างหนึ่ง | กลุ่มคำถาม (ตอน A/B/C) แสดงตามลำดับ |
| `questions` | อย่างใดอย่างหนึ่ง | ใช้แทน `sections` ได้เมื่อไม่แบ่งตอน |

### 4.3 key ที่ทุกคำถามมี

| key | บังคับ | ความหมาย |
|---|---|---|
| `id` | ใช่ | ไม่ซ้ำในไฟล์ เช่น `"A1"` |
| `type` | ใช่ | `mcq` • `trace` • `fill` • `short` |
| `points` | ใช่ | คะแนนเต็ม (ทศนิยมได้ เช่น 0.5) |
| `prompt` | ใช่ | คำถาม |
| `topic` | ไม่ | หัวข้อ ใช้ในรายงาน |
| `code` | ไม่ | โค้ดประกอบ แสดงแบบ monospace |
| `feedback` | ไม่ | คำอธิบายที่แสดงหลังประกาศผล **ห้ามอ้างตัวอักษร** เช่น "คำตอบที่ถูกคือ D" เพราะลำดับตัวเลือกถูกสุ่ม (ดูข้อ 4.4) |

### 4.4 แต่ละประเภทคำถาม

**`mcq` ปรนัย**

```json
{
  "id": "B2", "type": "mcq", "points": 1,
  "prompt": "โปรแกรมนี้ compile ไม่ผ่าน เพราะอะไร",
  "code": "...",
  "choices": [
    { "letter": "A", "text": "...", "correct": true },
    { "letter": "B", "text": "...", "correct": false }
  ],
  "verify": { "compile": "error", "errorContains": "read-only member" }
}
```

- มีคำตอบถูก **ข้อเดียว** (importer ปฏิเสธถ้าไม่ใช่)
- เมื่อสุ่มตัวเลือก LMS ติดตัวอักษร A, B, C, ... ใหม่ตามลำดับที่แสดง ตัวเลือก E ของ `dontKnow` อยู่ท้ายเสมอ
- **feedback ของ format 1 ที่ขึ้นต้นด้วย "คำตอบที่ถูกคือ X:"** ให้ LMS ตัดส่วนนี้ออกตอนแสดง แล้วแสดง "คำตอบที่ถูก: <ข้อความของตัวเลือกที่ถูก>" แทน เพื่อไม่ให้ตัวอักษรขัดกับลำดับที่สุ่ม
- `verify` (ไม่บังคับ) ให้ Verifier ยืนยันข้ออ้างในคำถาม:
  - `{ "compile": "ok" }`: ต้อง compile ผ่าน
  - `{ "compile": "error", "errorContains": "..." }`: ต้อง compile ไม่ผ่าน และข้อความ error มีคำนี้
  - `{ "stdout": "..." }`: compile ผ่านและผลลัพธ์ตรงตามข้อ 6.1

**`trace` เขียนผลลัพธ์ของโปรแกรม**

```json
{
  "id": "A1", "type": "trace", "points": 2,
  "prompt": "เขียนผลลัพธ์ที่แสดงบนจอเมื่อรันโปรแกรมนี้ ทีละบรรทัดตามลำดับ (รวมข้อความจาก constructor และ destructor)",
  "scoring": { "mode": "lcs", "round": 0.5 },
  "variants": [
    { "id": "v1", "code": "...", "expected": "+a\n+b\n..." },
    { "id": "v2", "code": "...", "expected": "+a\n+b\n..." }
  ]
}
```

- `code` ต้องเป็นโปรแกรมเต็มที่ compile ได้ ถ้ามีข้อเดียวใส่ `code` และ `expected` ที่ระดับคำถามแทน `variants` ได้
- `stdin` (ไม่บังคับ): ข้อมูลเข้าของโปรแกรม
- `expected`: ผลลัพธ์ที่ผู้สอนคาดไว้ Verifier ตรวจว่าตรงกับการรันจริง (ข้อ 6) ไม่ตรง = import ไม่ผ่าน
- `scoring.mode`: `lcs` (ค่าเริ่มต้น ให้คะแนนบางส่วน) หรือ `exact` (ถูกทั้งหมดจึงได้คะแนน) ดูข้อ 5
- ช่องคำตอบเป็น textarea แบบ monospace มีเลขบรรทัด **ข้อที่ผลเป็น Undefined Behavior ใช้ `trace` ไม่ได้** Verifier จะปฏิเสธ (ข้อ 6) ให้ใช้ `mcq` แทน

**`fill` เติมคำหรือเลือกจากรายการ**

```json
{
  "id": "B1b", "type": "fill", "points": 1,
  "prompt": "เติมคำในช่องว่าง",
  "template": "g++ เตือนว่า [[w]] และวิธีแก้ที่ไม่พึ่งลำดับการประกาศคือเขียน total([[fix]])",
  "blanks": [
    { "id": "w", "kind": "select", "options": ["-Wreorder", "-Wshadow", "-Wconversion", "-Wunused-variable"], "answer": "-Wreorder", "points": 0.5 },
    { "id": "fix", "kind": "text", "answer": ["n*10", "10*n"], "ignoreSpaces": true, "points": 0.5 }
  ]
}
```

- `kind: "select"` แสดงเป็น dropdown, `kind: "text"` เป็นช่องพิมพ์สั้น
- `answer` เป็นข้อความเดียวหรือรายการคำตอบที่ยอมรับ
- `ignoreSpaces: true` ลบช่องว่างทั้งหมดก่อนเทียบ ค่าเริ่มต้นคือ trim หัวท้ายและเทียบแบบตรงตัว (case-sensitive)
- ใช้แทนการวาด diagram ได้ เช่น Memory Diagram ของ W4 เป็นตารางที่แต่ละแถวเป็น object และแต่ละช่องเป็น blank ("ค่าของ id", "p ชี้ไปที่" แบบ select)

**`short` เขียนตอบสั้น (ตรวจโดยผู้สอน)**

```json
{
  "id": "C3", "type": "short", "points": 1,
  "prompt": "...",
  "maxChars": 600,
  "rubric": [
    { "id": "r1", "text": "อธิบายว่า ASan ตรวจขอบเขต ไม่ได้ติดตามว่าค่าถูกกำหนดแล้ว", "points": 0.5 },
    { "id": "r2", "text": "ระบุ -Wall หรือ Valgrind และแก้เป็น bool verified = false;", "points": 0.5 }
  ],
  "sample": "..."
}
```

- คะแนน = ผลรวมของ rubric ที่ผู้สอนติ๊ก (ข้อ 8) ผู้สอนปรับเองได้พร้อมเหตุผล

---

## 5. การให้คะแนน trace

### 5.1 การปรับรูปคำตอบก่อนเทียบ (normalize)

ทำกับทั้ง `expected` และคำตอบของนักศึกษา:

1. แปลง `\r\n` เป็น `\n`
2. แต่ละบรรทัด: ตัดช่องว่างหัวท้าย และยุบช่องว่างหรือ tab ที่ติดกันหลายตัวให้เหลือช่องว่างเดียว
3. ตัดบรรทัดว่างทั้งหมดทิ้ง (โปรแกรมใน Quiz ไม่ควรพิมพ์บรรทัดว่างที่มีความหมาย)
4. ตัวพิมพ์เล็กใหญ่ถือว่าต่างกัน

### 5.2 mode `lcs` (ค่าเริ่มต้น)

```
matched = จำนวนบรรทัดใน longest common subsequence ของ expected กับ answer
ratio   = matched / max(len(expected), len(answer))
score   = floor(points × ratio / round) × round
```

ลำดับมีผลเพราะใช้ subsequence และการพิมพ์บรรทัดเกินถูกหักผ่าน `max(...)` ตัวอย่างจาก W3 ข้อ A1 (เต็ม 2 คะแนน, expected 10 บรรทัด):

| คำตอบของนักศึกษา | matched | ratio | คะแนน |
|---|---|---|---|
| ถูกทั้ง 10 บรรทัด | 10 | 1.00 | 2 |
| ลืม `-d` (9 บรรทัด) | 9 | 0.90 | 1.5 |
| สลับ `-c` กับ `-b` | 9 | 0.90 | 1.5 |
| เพิ่ม `+e`, `after e`, `-e` (13 บรรทัด) | 10 | 0.77 | 1.5 |
| เขียนเฉพาะ `cout` ใน main: `caught e`, `end` | 2 | 0.20 | 0 |

### 5.3 mode `exact`

ได้ `points` เมื่อทุกบรรทัดตรงกันหลัง normalize ไม่ตรงได้ 0

### 5.4 รายละเอียดที่ต้องเก็บ

เก็บใน `auto_scores.detail`: บรรทัดที่ตรงและไม่ตรง (diff) สำหรับแสดงให้นักศึกษาหลังประกาศผล และสำหรับรายงานคำตอบผิดที่พบบ่อย (ข้อ 9)

---

## 6. Verifier: ตรวจข้อสอบตอน import

### 6.1 ขั้นตอนต่อ 1 variant ของ `trace` (และ `mcq` ที่มี `verify.stdout`)

| ขั้น | คำสั่ง (ตัวอย่าง C++) | ต้องได้ |
|---|---|---|
| 1 | compile ด้วย `language.flags` (-O0) | compile ผ่าน (warning ได้ แต่บันทึกในรายงาน เพราะบางข้อตั้งใจให้มี warning เช่น -Wreorder) |
| 2 | รันโปรแกรมจากขั้น 1 สองครั้ง | ผลเหมือนกันทั้งสองครั้ง exit 0 |
| 3 | compile ใหม่เพิ่ม `-O2` แล้วรัน | ผลเหมือนขั้น 2 |
| 4 | compile ใหม่เพิ่ม `-fsanitize=address,undefined` แล้วรัน | ผลเหมือนขั้น 2, stderr ไม่มีรายงานของ sanitizer, exit 0 |
| 5 | `valgrind --error-exitcode=99` กับโปรแกรมจากขั้น 1 (ถ้า verify ด้วย image ของวิชา) | ไม่มี error |
| 6 | เทียบผลของขั้น 2 กับ `expected` หลัง normalize | ตรงกัน |

ทุกการรัน: timeout 5 วินาที, ไม่มีเครือข่าย, จำกัด output 64 KB

**ทำไมต้องหลายขั้น:** ทดสอบกับ `qb1.cpp` ของ Quiz W3 (อ่าน member ที่ยังไม่ได้ initialize) บนเครื่องทดสอบ g++ 11.4 ได้ผลดังนี้:

- **-O0 รันสองครั้ง:** ได้ `3 311460` และ `3 205920` ไม่ตรงกัน
- **-O2:** ได้ `3 0`
- **sanitizer:** ไม่รายงานอะไรเลย

ถ้าตรวจแค่ขั้นเดียวจะปล่อยข้อนี้ผ่านเป็น `trace` ได้ ขั้น 2–3 จับได้ และ Valgrind (ขั้น 5) จับได้โดยตรง

### 6.2 `mcq` ที่มี `verify.compile`

- **`"ok"`:** compile ผ่าน
- **`"error"`:** compile ไม่ผ่าน และ stderr มี `errorContains`

ตัวอย่าง: `qb2.cpp` ของ W3 ให้ error `assignment of read-only member 'Ticket::id'`

### 6.3 ผลการ verify

- แสดงรายงานต่อข้อและต่อ variant: ผ่าน/ไม่ผ่าน, ขั้นที่ล้ม, ผลจริงเทียบกับ expected (diff), warning
- **ข้อใดไม่ผ่าน ห้าม publish** ผู้สอนแก้ JSON แล้ว import ใหม่
- เก็บรุ่น compiler และ image digest ไว้กับ version ของข้อสอบ

---

## 7. การจัดสอบ (Quiz session)

### 7.1 การตั้งค่า session

| ค่า | ความหมาย |
|---|---|
| `opens_at`, `closes_at` | ช่วงที่เริ่มทำได้ (เช่น ช่วงคาบ 140–170 นาที) |
| `duration_min` | จาก `timeLimitMin` แก้ได้ต่อ session |
| `access_code` | รหัส 4 หลักที่ LMS สุ่มตอนผู้สอนกด "เริ่ม" แสดงเต็มจอบนเครื่องผู้สอน (ฉายขึ้นจอในห้อง) นักศึกษาต้องกรอกก่อนเริ่ม |
| `ip_allowlist` | **[ต้องตัดสินใจ]** จำกัด IP ของเครือข่ายในห้อง/คณะ (ถ้านักศึกษาใช้ Wi-Fi มหาวิทยาลัย ต้องรู้ช่วง IP ขาออก) |
| `release_mode` | `after_close` (ค่าเริ่มต้น) หรือ `manual` |

### 7.2 กติกาเวลา

- `deadline = min(started_at + duration, closes_at)` คำนวณที่ server ตอนเริ่ม
- บันทึกคำตอบอัตโนมัติทุกครั้งที่เปลี่ยน (debounce 2 วินาที) และทุก 15 วินาที แสดงสถานะ "บันทึกแล้ว" ให้เห็น
- หลุดแล้วเข้าใหม่ได้ ทำต่อจากคำตอบที่บันทึกไว้ เวลาไม่หยุด
- ถึง deadline server ปิด attempt เอง (`submit_reason = timeout`) ใช้คำตอบที่บันทึกล่าสุด
- ทำได้ 1 attempt ต่อคน ผู้สอนให้สิทธิ์ทำใหม่เป็นรายคนได้ (เช่น เครื่องเสีย)
- **สอบย้อนหลัง:** ผู้สอนสร้าง override รายคน (ช่วงเวลาใหม่) ระบบควรสุ่ม variant ที่ต่างจากเพื่อนส่วนใหญ่

### 7.3 การสุ่ม

- **variant:** เลือกต่อคนต่อข้อด้วย `hash(user_id, session_id, question_id) mod จำนวน variant` บันทึกใน `attempts.variant_map` ตอนเริ่ม และห้ามเปลี่ยนภายหลัง
- **ลำดับตัวเลือก:** สุ่มต่อคน บันทึกใน `attempts.choice_order` เพื่อแสดงซ้ำได้เหมือนเดิมและใช้วิเคราะห์ตัวเลือก
- **ลำดับข้อ:** สุ่มเฉพาะภายในตอน เมื่อ `shuffle.questions = true`

### 7.4 มาตรการลดการลอกและใช้ AI (ช่วยได้ระดับหนึ่ง ไม่ใช่การป้องกันสมบูรณ์)

- ช่อง `trace` และ `short` ห้ามวาง (paste) ข้อความ: บล็อกที่ฝั่ง client และบันทึกจำนวนครั้งที่พยายามวาง
- โค้ดในคำถามแสดงแบบเลือกข้อความไม่ได้ (`user-select: none`) เพื่อไม่ให้คัดลอกไปวางในเครื่องมืออื่นง่าย ๆ
- บันทึกเหตุการณ์ `visibilitychange` (สลับแท็บ/หน้าต่าง) พร้อมเวลา **ไม่หักคะแนนอัตโนมัติ** แสดงให้ผู้สอนดูประกอบ
- ระบุใน spec ของหน้าจอว่ามาตรการเหล่านี้ตรวจจับได้บางส่วนเท่านั้น นักศึกษายังพิมพ์โค้ดใหม่เองได้ การคุมห้องและ variant คือมาตรการหลัก

---

## 8. การตรวจและคะแนน

- **ตอนส่ง:** ตรวจ `mcq`, `trace`, `fill` ทันทีฝั่ง server บันทึกลง `auto_scores`
- **`short`:** เข้าคิวตรวจ หน้าตรวจเป็น **รายข้อ** แสดงคำตอบของทุกคนในข้อเดียวกันต่อกัน (ไม่แสดงชื่อเป็นค่าเริ่มต้น) มีปุ่ม rubric ให้ติ๊ก ช่อง comment และปุ่มถัดไป
- **ผู้สอนแก้คะแนนอัตโนมัติรายคนได้:** ต้องใส่เหตุผล และบันทึกลง `audit_log`
- **แก้เฉลยหลังสอบ:** สร้าง version ใหม่ของข้อสอบ แล้วสั่ง regrade เฉพาะข้อที่ตรวจอัตโนมัติ คะแนนเดิมเก็บไว้ในประวัติ
- **ประกาศผล:** นักศึกษาเห็นคะแนนรายข้อ คำตอบของตน ข้อความของตัวเลือกที่ถูก feedback และ diff ของ trace

### 8.1 คะแนนหมวด Quiz (gradebook)

ตั้งค่าต่อรายวิชา เช่น `{ "category": "quiz", "scaleTo": 10, "dropLowest": 1 }`

1. ต่อนักศึกษา คำนวณร้อยละของ Quiz แต่ละครั้ง (ไม่ได้ทำ = 0%)
2. ตัดครั้งที่ร้อยละต่ำสุดออก `dropLowest` ครั้ง
3. `คะแนนหมวด = scaleTo × (ผลรวมคะแนนดิบที่เหลือ / ผลรวมคะแนนเต็มที่เหลือ)`

ตามแผนการสอน v4: Quiz 8 ครั้ง (สัปดาห์ 2, 3, 4, 6, 7, 9, 10, 12) คะแนนดิบรวม 95 แปลงเป็น 10 คะแนน งานที่ไม่ได้ทำบน LMS (เช่น แบบฝึกหัดที่ 2 ที่ตรวจด้วย grader) ต้องกรอกคะแนนเข้าหมวดเดียวกันได้ `kind: pretest/posttest` ไม่เข้าหมวดนี้

---

## 9. รายงานสำหรับผู้สอน

- **รายข้อ:** ร้อยละที่ได้เต็ม, คะแนนเฉลี่ย, เวลาเฉลี่ยที่ใช้ (จาก autosave)
- **`mcq`:** จำนวนคนที่เลือกแต่ละตัวเลือก (แสดงตามข้อความของตัวเลือก ไม่ใช่ตามตัวอักษรที่ถูกสุ่ม) รวมตัวเลือก E
- **`trace`:** 10 อันดับคำตอบผิดที่ซ้ำกันมากที่สุด (หลัง normalize) พร้อมจำนวนคน ใช้ดูความเข้าใจผิด เช่น มีกี่คนที่ใส่ `after e`
- **`fill`:** คำตอบผิดที่พบบ่อยต่อช่อง
- **ต่อ variant:** คะแนนเฉลี่ยแยกตาม variant เพื่อดูว่าชุดใดยากกว่ากัน
- **export CSV:** `student_id, name, quiz_key, version, total, max, ข้อ 1..n, submit_reason, paste_attempts, visibility_changes`

---

## 10. ความปลอดภัย (ข้อบังคับ)

1. API ฝั่งนักศึกษาส่งเฉพาะข้อมูลที่ใช้แสดงคำถาม ตัด `correct`, `expected`, `answer`, `feedback`, `rubric`, `sample`, `verify` ออกทุก endpoint จนกว่าจะถึง `release`
2. ทดสอบด้วยการดู network ใน DevTools ว่าไม่มีเฉลยหลุด (acceptance test ข้อ 3)
3. ตรวจคะแนนฝั่ง server เท่านั้น ห้ามรับคะแนนจาก client
4. ตรวจ access code, ช่วงเวลา, IP (ถ้าเปิด) และ deadline ทุกครั้งที่บันทึกคำตอบ ไม่ใช่แค่ตอนเริ่ม
5. แสดงคำตอบของนักศึกษาแบบ text เท่านั้น (escape HTML) ในทุกหน้าของผู้สอน
6. Verifier รันใน sandbox ตามข้อ 6.2 ของ SPEC_GitHub_Grader.md แม้เป็นโค้ดของผู้สอน
7. บันทึกการกระทำของผู้สอน (เปิด/ปิด session, แก้คะแนน, regrade, ให้สิทธิ์ทำใหม่) ลง `audit_log`

---

## 11. ข้อมูล (Data model)

ปรับชื่อให้เข้ากับ DB ที่ LMS ใช้อยู่ได้

```
quizzes           (id, course_id, key UNIQUE, title, kind, category)
quiz_versions     (id, quiz_id, version, json, max_points, verified_at, verify_report,
                   compiler, image_digest, published_at)
quiz_sessions     (id, quiz_version_id, opens_at, closes_at, duration_min, access_code,
                   ip_allowlist, release_mode, released_at, status)        -- status: draft | open | closed
session_overrides (session_id, user_id, opens_at, closes_at, duration_min, reason)
attempts          (id, session_id, user_id, started_at, deadline_at, submitted_at,
                   submit_reason, variant_map, choice_order, question_order)
                   -- submit_reason: user | timeout | instructor
answers           (attempt_id, question_id, value_json, saved_at)
auto_scores       (attempt_id, question_id, quiz_version_id, points, max_points, detail_json, graded_at)
manual_scores     (attempt_id, question_id, points, rubric_hits, comment, graded_by, graded_at)
attempt_events    (id, attempt_id, type, at, detail)      -- paste_blocked | visibility | reconnect
gradebook_items   (id, course_id, category, quiz_id NULL, title, max_points)  -- รายการที่ไม่ได้มาจาก Quiz ออนไลน์
gradebook_scores  (item_id, user_id, points)
audit_log         (id, actor, action, target, at, detail)
```

---

## 12. API

| method | path | ใคร | ทำอะไร |
|---|---|---|---|
| POST | `/api/quizzes/import` | ผู้สอน | รับ JSON → ตรวจ schema → verify → คืนรายงาน (ยังไม่ publish) |
| POST | `/api/quiz-versions/:id/publish` | ผู้สอน | publish เมื่อ verify ผ่านครบ |
| POST | `/api/quiz-sessions` | ผู้สอน | สร้าง session จาก version |
| POST | `/api/quiz-sessions/:id/open` | ผู้สอน | เปิดและสุ่ม access code |
| POST | `/api/quiz-sessions/:id/close` | ผู้สอน | ปิดก่อนเวลา (ส่งอัตโนมัติทุก attempt ที่ค้าง) |
| GET | `/api/quiz-sessions/:id/live` | ผู้สอน | จำนวนคนที่เริ่ม/ส่งแล้ว/กำลังทำ |
| POST | `/api/quiz-sessions/:id/start` | นักศึกษา | ส่ง access code → สร้าง attempt → คืนคำถาม (ไม่มีเฉลย) และ deadline |
| PUT | `/api/attempts/:id/answers/:qid` | นักศึกษา | บันทึกคำตอบหนึ่งข้อ |
| POST | `/api/attempts/:id/events` | นักศึกษา | บันทึก paste_blocked / visibility |
| POST | `/api/attempts/:id/submit` | นักศึกษา | ส่ง |
| GET | `/api/attempts/:id/result` | นักศึกษา | ผลและ feedback (หลัง release เท่านั้น) |
| GET | `/api/quiz-sessions/:id/grading/:qid` | ผู้สอน | คิวตรวจ `short` รายข้อ |
| PUT | `/api/attempts/:id/manual/:qid` | ผู้สอน | บันทึกคะแนน rubric |
| POST | `/api/quiz-sessions/:id/regrade` | ผู้สอน | ตรวจใหม่ด้วย version ที่เลือก |
| GET | `/api/quiz-sessions/:id/report` | ผู้สอน | รายงานข้อ 9 |
| GET | `/api/quiz-sessions/:id/export.csv` | ผู้สอน | export |

---

## 13. หน้าจอ

**นักศึกษา**

1. หน้ารายการ Quiz ที่เปิดอยู่ → กรอก access code
2. หน้าคำชี้แจง (description, เวลา) → ปุ่ม "เริ่มทำ" (เริ่มนับเวลาเมื่อกด)
3. หน้าทำข้อสอบ:
   - แบ่งตามตอน มีแถบเลือกข้อและบอกว่าข้อใดตอบแล้ว
   - มีนาฬิกาถอยหลัง (ใช้ deadline จาก server) และสถานะ "บันทึกแล้ว"
   - ช่องคำตอบ `trace` เป็น textarea แบบ monospace มีเลขบรรทัด และมีคำแนะนำสั้น ๆ ใต้ช่อง: "พิมพ์ทุกบรรทัดที่แสดงบนจอ ตามลำดับที่เกิดขึ้นจริง รวมข้อความจาก constructor และ destructor"
4. หน้ายืนยันก่อนส่ง แสดงข้อที่ยังไม่ได้ตอบ
5. หน้าผลหลังประกาศผล

**ผู้สอน**

1. **Import:** อัปโหลด JSON → รายงาน verify ต่อข้อ/variant (ผ่าน/ไม่ผ่าน, diff, warning) → ดูตัวอย่างเหมือนที่นักศึกษาเห็น (เลือก variant ได้) → publish
2. **Session:** ตั้งเวลา → ปุ่มเริ่ม → หน้าแสดง access code ตัวใหญ่สำหรับฉาย พร้อมตัวนับคนแบบ live
3. **ตรวจ `short`** รายข้อ (ข้อ 8)
4. **รายงาน** (ข้อ 9) และ export
5. **Gradebook** หมวด Quiz (ข้อ 8.1)

---

## 14. ชุดทดสอบการยอมรับ (Acceptance tests)

1. import `W01_Pretest_C_Basics.json` (format 1) ได้โดยไม่แก้ไข ได้ 15 ข้อ ข้อละ 1 คะแนน มีตัวเลือก E และคำถามสำรวจ 4 ข้อ
2. Pre-test ที่สุ่มตัวเลือกแล้ว feedback ไม่แสดง "คำตอบที่ถูกคือ D" แต่แสดงข้อความของตัวเลือกที่ถูก
3. ระหว่างทำ Quiz ไม่มี `correct`, `expected`, `answer`, `feedback`, `rubric` ใน response ใด ๆ (ตรวจใน DevTools)
4. import ข้อ `trace` ที่ใช้ `qa1.cpp` ของ W3 ผ่าน verify ทั้ง v1 และ v2 (ภาคผนวก A)
5. import ข้อ `trace` ที่ใช้ `qb1.cpp` ของ W3 ต้อง **ไม่ผ่าน** ที่ขั้น 2 หรือ 3 ของข้อ 6.1
6. `mcq` ที่ verify `qb2.cpp` ด้วย `compile: error, errorContains: "read-only member"` ผ่าน
7. ข้อ A1 ของ W3: คำตอบทั้ง 5 แบบในตารางข้อ 5.2 ได้คะแนน 2, 1.5, 1.5, 1.5, 0 ตามลำดับ
8. คำตอบที่มีช่องว่างเกินท้ายบรรทัด บรรทัดว่างคั่น และ `\r\n` ได้คะแนนเท่ากับคำตอบที่สะอาด
9. ปล่อยให้หมดเวลาโดยไม่กดส่ง: attempt ถูกส่งอัตโนมัติด้วยคำตอบล่าสุดที่บันทึก
10. ปิด browser กลางทางแล้วเปิดใหม่: คำตอบอยู่ครบ เวลาเหลือตรงกับ server
11. กรอก access code ผิดหรือเริ่มหลัง `closes_at`: เริ่มไม่ได้
12. นักศึกษาคนเดิมเริ่มซ้ำได้ attempt เดิม (variant และลำดับตัวเลือกเหมือนเดิม)
13. แก้เฉลยข้อหนึ่ง → version ใหม่ → regrade เปลี่ยนเฉพาะคะแนนข้อนั้น และมีบันทึกใน audit_log
14. gradebook: นักศึกษาที่ทำ 7 ครั้งและขาด 1 ครั้ง ครั้งที่ขาด (0%) ถูกตัดออก และคะแนนหมวดคิดจาก 7 ครั้งที่เหลือ

---

## 15. แผนการทำ (แนะนำลำดับ)

1. JSON parser format 1 และ 2 + ตรวจ schema (ยังไม่ verify) + หน้าตัวอย่าง
2. ทำข้อสอบ: session, access code, attempt, autosave, deadline, ส่งอัตโนมัติ (ใช้ Pre-test ทดสอบ)
3. ตรวจอัตโนมัติ `mcq`, `fill`, `trace` (ข้อ 5) + ประกาศผล
4. Verifier (ข้อ 6)
5. variant และการสุ่ม (ข้อ 7.3)
6. ตรวจ `short` รายข้อ
7. รายงาน, export, gradebook

ข้อ 1–3 พอสำหรับใช้ Quiz ที่มีแต่ `mcq` กับ `trace` ได้แล้ว ระหว่างที่ Verifier ยังไม่เสร็จ ผู้สอนต้องรันยืนยันเฉลยเอง

---

## 16. คำถามที่ต้องตอบก่อนเริ่ม

1. Verifier ใช้ image `oop-cpp` ผ่าน Grader Worker หรือ Piston (ข้อ 3)
2. ใช้ IP allowlist หรือไม่ และนักศึกษาใช้เครือข่ายใดในห้อง (ข้อ 7.1)
3. ให้นักศึกษาเห็น diff ของ trace หลังประกาศผลหรือไม่ (ค่าเริ่มต้น: เห็น)
4. ค่า `round` ของ trace ใช้ 0.5 ทั้งวิชาหรือไม่ (ค่าเริ่มต้น 0.5)
5. คะแนนของงานที่ไม่ได้ทำบน LMS (แบบฝึกหัดที่ 2) กรอกเองหรือดึงจาก grader

---

## ภาคผนวก A: ตัวอย่าง JSON format 2 จาก Quiz สัปดาห์ที่ 3 (บางข้อ)

ผลลัพธ์ทุกค่าในตัวอย่างนี้ได้จากการรันจริง:

- **v1:** คือ `W03/instructor/quiz/qa1.cpp`
- **v2:** แก้ 2 บรรทัดเป็น `T d("d", -4);` และ `T e("e", 5);` ผลจึงต่างจาก v1

```json
{
  "format": 2,
  "kind": "quiz",
  "key": "OOP-W03-quiz",
  "title": "Quiz สัปดาห์ที่ 3: Constructor, Destructor และ Exception",
  "description": "ทำคนเดียว 20 นาที ห้ามใช้ AI ห้ามรันโปรแกรม\n\nทุกโปรแกรม compile ด้วย g++ -std=c++17 -Wall -Wextra -Wpedantic -g",
  "dontKnow": null,
  "timeLimitMin": 20,
  "language": { "id": "cpp", "flags": "-std=c++17 -Wall -Wextra -Wpedantic -g" },
  "shuffle": { "sections": false, "questions": false, "choices": true },
  "sections": [
    {
      "id": "A",
      "title": "ตอน A: Trace",
      "questions": [
        {
          "id": "A1",
          "type": "trace",
          "topic": "lifetime และ exception ใน constructor",
          "points": 2,
          "prompt": "เขียนผลลัพธ์ที่แสดงบนจอเมื่อรันโปรแกรมนี้ ทีละบรรทัดตามลำดับ (รวมข้อความจาก constructor และ destructor)",
          "scoring": { "mode": "lcs", "round": 0.5 },
          "variants": [
            {
              "id": "v1",
              "code": "#include <iostream>\n#include <stdexcept>\n#include <string>\n\nclass T {\npublic:\n    T(const std::string& n, int v) : name(n) {\n        if (v < 0)\n            throw std::invalid_argument(n);\n        std::cout << \"+\" << name << '\\n';\n    }\n    ~T() { std::cout << \"-\" << name << '\\n'; }\nprivate:\n    std::string name;\n};\n\nint main() {\n    T a(\"a\", 1);\n    {\n        T b(\"b\", 2);\n        T c(\"c\", 3);\n    }\n    try {\n        T d(\"d\", 4);\n        T e(\"e\", -1);\n        std::cout << \"after e\\n\";\n    } catch (const std::invalid_argument& ex) {\n        std::cout << \"caught \" << ex.what() << '\\n';\n    }\n    std::cout << \"end\\n\";\n}\n",
              "expected": "+a\n+b\n+c\n-c\n-b\n+d\n-d\ncaught e\nend\n-a\n"
            },
            {
              "id": "v2",
              "code": "#include <iostream>\n#include <stdexcept>\n#include <string>\n\nclass T {\npublic:\n    T(const std::string& n, int v) : name(n) {\n        if (v < 0)\n            throw std::invalid_argument(n);\n        std::cout << \"+\" << name << '\\n';\n    }\n    ~T() { std::cout << \"-\" << name << '\\n'; }\nprivate:\n    std::string name;\n};\n\nint main() {\n    T a(\"a\", 1);\n    {\n        T b(\"b\", 2);\n        T c(\"c\", 3);\n    }\n    try {\n        T d(\"d\", -4);\n        T e(\"e\", 5);\n        std::cout << \"after e\\n\";\n    } catch (const std::invalid_argument& ex) {\n        std::cout << \"caught \" << ex.what() << '\\n';\n    }\n    std::cout << \"end\\n\";\n}\n",
              "expected": "+a\n+b\n+c\n-c\n-b\ncaught d\nend\n-a\n"
            }
          ],
          "feedback": "local object ถูกทำลายย้อนลำดับเมื่อถึง } ของ scope ส่วน object ที่ constructor throw ไม่เคยเกิด จึงไม่พิมพ์ทั้ง + และ - และบรรทัด after e ไม่ทำงาน ก่อนเข้า catch object ที่สร้างเสร็จแล้วใน try ถูกทำลายก่อน (stack unwinding)"
        }
      ]
    },
    {
      "id": "B",
      "title": "ตอน B: initializer list",
      "questions": [
        {
          "id": "B1a",
          "type": "mcq",
          "topic": "ลำดับการ initialize",
          "points": 1,
          "prompt": "โปรแกรมนี้ตั้งใจให้พิมพ์ 3 30 ผลจริงเป็นอย่างไร เพราะอะไร",
          "code": "#include <iostream>\nclass Stock {\npublic:\n    Stock(int n) : count(n), total(count * 10) {}\n    void print() const {\n        std::cout << count << \" \" << total << '\\n';\n    }\nprivate:\n    int total;\n    int count;\n};\nint main() {\n    Stock s(3);\n    s.print();\n}\n",
          "choices": [
            { "letter": "A", "text": "พิมพ์ 3 30 ตามที่ตั้งใจ เพราะ initializer list ทำงานตามลำดับที่เขียน", "correct": false },
            { "letter": "B", "text": "count เป็น 3 แต่ total เป็นค่าขยะ เพราะ total ประกาศก่อน count จึงถูกสร้างก่อน ตอนนั้น count ยังไม่มีค่า", "correct": true },
            { "letter": "C", "text": "total เป็น 30 แต่ count เป็นค่าขยะ เพราะ initializer list ทำงานจากขวาไปซ้าย", "correct": false },
            { "letter": "D", "text": "compile ไม่ผ่าน เพราะใช้ count ใน initializer ของ total ไม่ได้", "correct": false }
          ],
          "verify": { "compile": "ok" },
          "feedback": "member ถูกสร้างตามลำดับที่ประกาศใน class ไม่ใช่ตามลำดับใน initializer list ค่าของ total จึงเป็นค่าขยะ (ข้อนี้ใช้ trace ไม่ได้ เพราะค่าขยะเปลี่ยนทุกครั้งที่รัน)"
        },
        {
          "id": "B1b",
          "type": "fill",
          "topic": "ลำดับการ initialize",
          "points": 1,
          "prompt": "จากโปรแกรมข้อ B1a เติมคำในช่องว่าง",
          "template": "g++ เตือนว่า [[w]] และวิธีแก้ที่ไม่พึ่งลำดับการประกาศคือเขียน initializer ของ total เป็น total([[fix]])",
          "blanks": [
            { "id": "w", "kind": "select", "options": ["-Wreorder", "-Wshadow", "-Wconversion", "-Wunused-variable"], "answer": "-Wreorder", "points": 0.5 },
            { "id": "fix", "kind": "text", "answer": ["n*10", "10*n"], "ignoreSpaces": true, "points": 0.5 }
          ],
          "feedback": "-Wreorder เตือนว่าลำดับใน initializer list ต่างจากลำดับที่ประกาศ การคำนวณจากพารามิเตอร์ total(n * 10) ไม่พึ่ง member ตัวอื่น จึงถูกเสมอ"
        },
        {
          "id": "B2",
          "type": "mcq",
          "topic": "const member",
          "points": 1,
          "prompt": "โปรแกรมนี้ compile ไม่ผ่าน เพราะอะไร",
          "code": "class Ticket {\npublic:\n    Ticket(int n) {\n        id = n;\n    }\nprivate:\n    const int id;\n};\nint main() {\n    Ticket t(5);\n}\n",
          "choices": [
            { "letter": "A", "text": "const member ต้องได้ค่าใน member initializer list เพราะถูกสร้างเสร็จก่อน body ทำงาน การเขียน id = n ใน body คือการกำหนดค่าใหม่ให้ const", "correct": true },
            { "letter": "B", "text": "constructor ที่รับค่าตัวเดียวต้องมีคำว่า explicit", "correct": false },
            { "letter": "C", "text": "class ห้ามมี const data member", "correct": false },
            { "letter": "D", "text": "ต้องเขียน this->id = n แทน id = n", "correct": false }
          ],
          "verify": { "compile": "error", "errorContains": "read-only member" },
          "feedback": "แก้เป็น Ticket(int n) : id(n) {}"
        }
      ]
    },
    {
      "id": "C",
      "title": "ตอน C: อธิบายกลไก",
      "questions": [
        {
          "id": "C3",
          "type": "short",
          "topic": "uninitialized member และเครื่องมือ",
          "points": 1,
          "prompt": "class Token มี bool verified; ที่ไม่มีค่าเริ่มต้น ทำไม ASan จึงไม่รายงานปัญหา เครื่องมือใดจับได้ และควรแก้อย่างไร",
          "maxChars": 600,
          "rubric": [
            { "id": "r1", "text": "ASan ตรวจว่า address อยู่ในขอบเขต ไม่ได้ติดตามว่าค่าถูกกำหนดแล้วหรือยัง", "points": 0.5 },
            { "id": "r2", "text": "ระบุ -Wall (is used uninitialized) หรือ Valgrind และแก้เป็น bool verified = false;", "points": 0.5 }
          ],
          "sample": "การอ่าน t.verified อยู่ในขอบเขตของ object จึงไม่ผิดในมุมของ ASan ที่จับได้คือคำเตือน -Wall และ Valgrind (Conditional jump ... uninitialised value) แก้โดยให้ค่าเริ่มต้นที่ปลอดภัย bool verified = false;",
          "feedback": "ค่าเริ่มต้นที่ปลอดภัยคือค่าที่ทำให้ระบบปฏิเสธเมื่อลืมตั้งค่า (fail-safe default)"
        }
      ]
    }
  ]
}
```

### การแปลง Quiz W3 ทั้งฉบับ (10 คะแนนเท่าเดิม)

| ข้อเดิม | คะแนน | แปลงเป็น |
|---|---|---|
| A1 qa1.cpp | 2 | `trace` 2 variant |
| A2 qa2.cpp | 2 | `trace` (ตั้งใจให้มี -Wreorder ซึ่งไม่ทำให้ verify ล้ม) |
| B1 qb1.cpp | 2 | `mcq` 1 + `fill` 1 (ใช้ `trace` ไม่ได้เพราะค่าขยะ) |
| B2 qb2.cpp | 1 | `mcq` + verify compile error |
| C1 | 1 | `mcq` (ตัวเลือกจากความเข้าใจผิดที่พบบ่อย) |
| C2 | 1 | `mcq` หรือ `fill` (ข้อความ error + ชนิดของ this) |
| C3 | 1 | `short` (ตัวอย่างด้านบน) หรือ `mcq` ถ้าต้องการตรวจอัตโนมัติทั้งหมด |

---

## ภาคผนวก B: ไฟล์อ้างอิงในโฟลเดอร์วิชา

- `W01/W01_Pretest_C_Basics.json`: ตัวอย่าง format 1
- `W03/W03_Quiz.docx` และ `W03/instructor/W03_Quiz_AnswerKey.docx`: ต้นฉบับข้อสอบและเฉลยที่ใช้ทำภาคผนวก A
- `W03/instructor/quiz/qa1.cpp`, `qa2.cpp`, `qb1.cpp`, `qb2.cpp`: โค้ดที่ใช้ทดสอบ acceptance test ข้อ 4–6
- `LMS/SPEC_GitHub_Grader.md`: sandbox (ข้อ 6.2), Grader Worker และ image `oop-cpp`