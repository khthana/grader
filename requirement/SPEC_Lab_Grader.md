# Spec: ตรวจ Lab อัตโนมัติ (Lab Grader) และ Runner กลางของวิชา

เวอร์ชัน 0.1 • 1 ธ.ค. 2026 • ผู้เขียน: Claude (ร่างให้ อ.ธนา) • ใช้กับวิชา OOP (C++)

เอกสารนี้เขียนให้ Claude Code (หรือนักพัฒนา) ใช้เป็นสเปกในการเพิ่ม feature เข้าไปใน LMS เดิม ส่วนที่ขึ้นต้นด้วย **[ต้องตัดสินใจ]** คือจุดที่ผู้สอนต้องเลือกก่อนเริ่มเขียน ส่วนที่ขึ้นต้นด้วย **[ตรวจก่อนใช้]** คือข้อมูลที่ผู้เขียนยังไม่ได้ยืนยันบนเครื่องจริงของภาควิชา

เอกสารที่เกี่ยวข้อง:

- `SPEC_Quiz_Online.md` (implement แล้ว) ปรับตาม `CHANGE_Quiz_Verifier_Runner.md` ให้ Verifier เรียก Runner ในเอกสารนี้
- `SPEC_GitHub_Grader.md` (ยังไม่ implement) ใช้ Runner และรูปแบบ pack ในเอกสารนี้ เพิ่มเฉพาะส่วนของ GitHub

---

## 1. เป้าหมาย

1. นักศึกษาอัปโหลดไฟล์ Lab (เช่น `lab1.cpp`) ใน LMS แล้วได้ผลตรวจอัตโนมัติภายในไม่กี่นาที ส่งซ้ำได้จนถึงกำหนดส่ง
2. ตรวจด้วย **image ของวิชา `oop-cpp`** (g++ 13.3, Valgrind 3.22) ซึ่งเป็นเครื่องมือรุ่นเดียวกับที่นักศึกษาใช้ใน Dev Container ไม่ใช้ Piston
3. ผู้สอนให้คะแนนส่วนที่ต้องใช้คนได้เร็ว: หน้าตรวจแสดงผลอัตโนมัติ, hint จากการอ่านโค้ด และเฉพาะส่วนของไฟล์ที่ต้องอ่าน
4. มี **Runner กลาง 1 ตัว** ที่ Quiz Verifier, Lab Grader และ GitHub Grader ใช้ร่วมกัน

### นอกขอบเขต (เวอร์ชันนี้)

- ตรวจการลอกงาน (plagiarism)
- grader ภาษา C/Python เดิมที่ใช้ Piston (ใช้ต่อได้ตามเดิม)
- ตรวจไฟล์ `.md` อัตโนมัติ (Lab 11 ใช้ผู้สอนตรวจ ดูข้อ 12)

---

## 2. ภาพรวม

```
[React LMS (browser)]
        │  HTTPS + session ของ LMS
        ▼
[LMS backend]  Quiz API (มีแล้ว) • Lab API (ใหม่) • GitHub API (ภายหลัง)
        │  HTTP ภายในเครื่อง + RUNNER_TOKEN
        ▼
[Runner service]  ── docker run (image oop-cpp, ไม่มีเครือข่าย) ── 1 คำสั่ง 1 container
```

- **Runner** เป็น service แยก process และแยก user จาก LMS backend เพราะเข้าถึง Docker socket ได้ (เท่ากับสิทธิ์ root ของเครื่อง) backend ไม่แตะ Docker เลย
- Runner รู้จักแค่ "รันคำสั่งชุดนี้กับไฟล์ชุดนี้ใน sandbox แล้วคืนผล" ไม่รู้จัก quiz, lab หรือคะแนน ตรรกะการตรวจอยู่ใน backend ทั้งหมด
- **Piston ยังใช้ต่อ** กับ grader ภาษา C/Python เดิม ส่วน C++ ของวิชานี้ใช้ Runner เพราะ:
  - Piston ไม่มี Valgrind ซึ่งจำเป็น (ข้อ 6.1 ของ SPEC_Quiz_Online: บน g++ 13.3 มีแค่ Valgrind ที่จับการอ่านค่าที่ไม่ได้ initialize ได้)
  - รุ่น gcc ใน Piston อาจไม่ตรงกับ g++ 13.3 ของวิชา ผลของโค้ดที่มี UB จึงต่างได้
  - ASan จอง virtual memory จำนวนมาก อาจรันไม่ได้ภายใต้การจำกัดหน่วยความจำของ Piston **[ตรวจก่อนใช้]**

---

## 3. Runner

### 3.1 API (ภายในเครื่องเท่านั้น)

`POST /run` header `Authorization: Bearer <RUNNER_TOKEN>`

```json
{
  "image": "oop-cpp@sha256:<digest>",
  "files": { "lab1.cpp": "<base64>" },
  "steps": [
    { "id": "build", "argv": ["bash", "-c", "g++ -std=c++17 -Wall -Wextra -Wpedantic -g lab1.cpp -o .grader/lab1"],
      "mount": "rw", "timeout_s": 60 },
    { "id": "io:T1", "argv": [".grader/lab1"], "mount": "ro",
      "stdin": "65010001\nSomchai\n77\n", "timeout_s": 5 }
  ],
  "output_max_kb": 64,
  "stop_on_fail": false
}
```

ผล:

```json
{
  "image_digest": "sha256:...",
  "compiler": "g++ (Ubuntu 13.3.0-6ubuntu2~24.04.1) 13.3.0",
  "steps": [
    { "id": "build", "exit": 0, "stdout": "", "stderr": "", "truncated": false,
      "duration_ms": 1310, "killed": null },
    { "id": "io:T1", "exit": 0, "stdout": "ID: Name: Score: 65010001 Somchai 82.0 A\n", "stderr": "",
      "truncated": false, "duration_ms": 40, "killed": null }
  ]
}
```

- `killed`: `null` | `"timeout"` | `"memory"` | `"output"` (แยก timeout กับ memory ตามข้อ 3.4)
- งานทั้งหมดใน 1 request ใช้โฟลเดอร์งานเดียวกัน (`/job`) ลบเมื่อจบ request
- ถ้าคิวเต็ม ตอบ `429` พร้อม `Retry-After` ให้ backend ลองใหม่
- `GET /health` คืน `image_digest`, `compiler`, จำนวนงานที่รันอยู่และในคิว

Quiz Verifier ใช้ request เดียวต่อ 1 variant (compile -O0, รัน 2 ครั้ง, -O2, sanitizer, Valgrind) ส่วน Lab Grader ใช้ request เดียวต่อ 1 submission

### 3.2 ขั้นตอนต่อ 1 request

1. ตรวจ token, ตรวจว่า `image` อยู่ใน allowlist ของ config (`RUNNER_IMAGES`)
2. สร้าง `/var/runner/jobs/<job_id>/` (สิทธิ์ให้ uid 1000 เขียนได้) และ `.grader/` ข้างใน
3. เขียน `files` ลงโฟลเดอร์ ชื่อเป็น relative path ได้ (เช่น `src/User.h` ของ GitHub Grader) ปฏิเสธ path แบบ absolute, ที่มี `..`, ที่ขึ้นต้นด้วย `.grader/` หรือยาวเกิน 200 ตัว และจำกัดขนาดรวมด้วย `RUNNER_MAX_FILES_MB` (ค่าเริ่มต้น 5) ไฟล์ส่งมาเป็นเนื้อหา จึงไม่มี symlink
4. รันทีละ step ตามข้อ 3.3 เก็บ stdout/stderr แยกกัน ตัดที่ `output_max_kb`
5. ลบโฟลเดอร์งาน แล้วคืนผล

### 3.3 การรัน container (ทดสอบแล้วบน Docker Engine 29.8.2 ดูภาคผนวก A)

```
timeout -s KILL <timeout_s+10> docker run --rm -i \
  --name runner-<job_id>-<n> \
  --network none \
  --cap-drop ALL --security-opt no-new-privileges \
  --user 1000:1000 \
  --memory 512m --memory-swap 512m --pids-limit 128 --cpus 1 \
  --read-only --tmpfs /tmp:rw,exec,size=64m \
  -v /var/runner/jobs/<job_id>:/job:<rw|ro> -w /job \
  <image@digest> timeout -s KILL <timeout_s> <argv...>
```

- **1 step = 1 container ใหม่** โปรแกรมที่ถูกฆ่าหรือ fork ทิ้งไว้จึงไม่ค้างไปถึง step ถัดไป
- **`mount: rw` ใช้กับขั้น compile เท่านั้น** ขั้นที่รันโปรแกรมของนักศึกษาใช้ `ro` เพื่อไม่ให้โปรแกรมแก้ไฟล์ที่ compile แล้วหรือทิ้งไฟล์ไว้ให้ test ถัดไป (ไฟล์ชั่วคราวเขียนได้ที่ `/tmp` ซึ่งหายเมื่อจบ container)
- stdin ส่งผ่าน `-i` จาก Runner โดยตรง
- อ่าน stdout/stderr แบบ stream ถ้าเกิน `output_max_kb` ให้ `docker kill` แล้วตั้ง `killed: "output"` (กันโปรแกรมพิมพ์ไม่หยุด)
- ถ้า `docker run` ค้างเกิน timeout ชั้นนอก ให้ `docker kill runner-<job_id>-<n>`
- **ห้าม** mount Docker socket, ความลับใด ๆ หรือโฟลเดอร์อื่นของ host เข้า container
- ไม่ต้องเพิ่ม `--cap-add SYS_PTRACE` สำหรับ ASan/LSan/Valgrind (ทดสอบแล้ว)
- ใช้ image ด้วย digest เท่านั้น ถ้า image build ในเครื่องและไม่ได้ push ขึ้น registry ให้ใช้ image ID (`docker image inspect --format '{{.Id}}' oop-cpp`) **[ตรวจก่อนใช้]** รูปแบบการอ้าง image ID ในคำสั่ง `docker run`
- Runner อ่าน `g++ --version` บรรทัดแรกจาก image ตอนเริ่ม service แล้วใส่ใน `compiler` ทุกผล

### 3.4 การแยกสาเหตุที่โปรแกรมถูกฆ่า

exit code 137 เกิดได้ทั้งจาก timeout และหน่วยความจำเกิน (ทดสอบแล้วทั้งสองแบบได้ 137) แยกด้วยเวลา: ถ้าใช้เวลาใกล้ `timeout_s` เป็น `"timeout"` ไม่อย่างนั้นเป็น `"memory"` ข้อความที่นักศึกษาเห็น:

| killed | ข้อความ |
|---|---|
| `timeout` | ใช้เวลานานเกิน <n> วินาที (loop ไม่จบ หรือรอ input ที่ไม่มี?) |
| `memory` | ใช้หน่วยความจำเกินที่กำหนด |
| `output` | พิมพ์ผลยาวเกิน <n> KB |

### 3.5 คิวและความเร็ว

- จำนวนงานพร้อมกัน `RUNNER_CONCURRENCY` ค่าเริ่มต้น 2, เครื่อง 4 core ขึ้นไปตั้ง 3–4 ได้
- ลำดับความสำคัญ: verify ข้อสอบของผู้สอน > งานที่นักศึกษาส่ง > regrade
- Lab 1 ใช้ 23 container ต่อ submission (compile 2, รัน 7×3) ถ้า container เริ่มช้า 0.5 วินาที จะใช้ราว 15–25 วินาทีต่อ submission นักศึกษา 100 คนส่งพร้อมกันตอนท้ายคาบ ที่ concurrency 4 รอนานสุดราว 10 นาที **[ตรวจก่อนใช้]** วัดเวลาเริ่ม container บนเครื่องจริง ถ้านานเกินให้ลดจำนวน case ที่รัน Valgrind ใน pack
- หน้าเว็บของนักศึกษาแสดงลำดับในคิว

### 3.6 ความปลอดภัยของ Runner

1. ฟังเฉพาะ `127.0.0.1` หรือ network ภายในของ Docker ไม่เปิดออกภายนอก
2. ต้องมี `RUNNER_TOKEN` ซึ่งอยู่ฝั่ง backend เท่านั้น ห้ามส่งไป browser
3. รันเฉพาะ image ใน allowlist
4. log ของ Runner ไม่เก็บเนื้อหาไฟล์ที่ส่งมา เก็บเฉพาะ job_id, image, step id, exit, เวลา

---

## 4. ลำดับการส่ง Lab (Student flow)

1. หน้า Lab แสดงชื่อ Lab, กำหนดส่ง และ **ช่องอัปโหลด 1 ช่องต่อ 1 ไฟล์ใน `files` ของ pack** (เช่น `lab1.cpp`)
2. ชื่อไฟล์ใน DB และในโฟลเดอร์ตรวจใช้ชื่อจาก pack เสมอ ไม่ใช้ชื่อที่นักศึกษาอัปโหลดมา (อัปโหลด `Lab1 (1).cpp` ก็ได้)
3. ตรวจก่อนรับ:
   1. ขนาดไม่เกิน `max_kb`
   2. เป็นข้อความ UTF-8 (ยอมรับ BOM แล้วตัดออก) ไม่ใช่ไฟล์ binary
   3. ส่งครบทุกไฟล์ที่ pack กำหนด
   4. ยังไม่เลยกำหนดส่ง หรือเปิดส่งช้าตามนโยบาย
4. บันทึก submission: เนื้อไฟล์, `sha256` ของแต่ละไฟล์, `submitted_at = เวลา server`
5. สร้าง run ในคิว หน้าเว็บ poll (หรือ SSE) จนได้ผล
6. ส่งซ้ำได้จนถึงกำหนดส่ง **submission ล่าสุดก่อนเวลาปิดคือตัวที่นับคะแนน** **[ต้องตัดสินใจ]** จำกัดจำนวนครั้งที่ส่งได้หรือไม่ (แนะนำไม่จำกัด แต่หน่วง 30 วินาทีระหว่างครั้ง)

### 4.1 หน้าผลของนักศึกษา

- ขั้น compile: ผ่าน/ไม่ผ่าน, จำนวน warning, ข้อความ warning/error 20 บรรทัดแรก
- ตาราง I/O test: label, ผ่าน/ไม่ผ่าน; ถ้าไม่ผ่านแสดง input, ผลที่ควรได้ และบรรทัดสุดท้ายที่โปรแกรมพิมพ์ (case ที่ `hidden: true` แสดงแค่ label และผ่าน/ไม่ผ่าน)
- sanitizer และ Valgrind: สะอาด หรือ case ที่พบปัญหาพร้อมข้อความ 10 บรรทัดแรก
- hint (ถ้า pack ตั้ง `hints_visible_to: "both"`)
- คะแนนอัตโนมัติ และรายการที่รอผู้สอนตรวจ
- output ทั้งหมดแสดงเป็น text เท่านั้น (escape HTML)

---

## 5. Lab pack (รูปแบบเดียวกับ GitHub Grader)

### 5.1 โครงสร้าง

```
packs/<pack_id>/v<version>/
  pack.json
  overlay/          (ไม่บังคับ) ไฟล์ของผู้สอนที่คัดลอกลงโฟลเดอร์งานก่อนตรวจ เช่น test program
  fixtures/         ไฟล์ตัวอย่างพร้อม expected.json สำหรับทดสอบ pack (ไม่อัปโหลดเข้า LMS)
```

- แก้ pack แล้วต้องขึ้น version ใหม่ ผลตรวจทุกครั้งบันทึก `pack_id`, `pack_version`, `image_digest`, `compiler`
- ตอนผู้สอนอัปโหลด pack ใหม่ ระบบต้องรัน `fixtures/` ทั้งหมดผ่าน Runner และเทียบกับ `expected.json` **ห้ามใช้ pack ที่ fixtures ไม่ผ่าน** (หลักเดียวกับ verify ข้อสอบ)

### 5.2 key ระดับบน

| key | ความหมาย |
|---|---|
| `format` | 1 |
| `id`, `version`, `title`, `max_points` | |
| `image` | `oop-cpp@sha256:<digest>` |
| `source` | `upload` (Lab) หรือ `github` (SPEC_GitHub_Grader) |
| `files` | ไฟล์ที่นักศึกษาส่ง `[{name, max_kb}]` (GitHub ใช้ `required_files` แทน) |
| `limits` | `build_timeout_s`, `run_timeout_s`, `valgrind_timeout_s`, `output_max_kb` |
| `steps` | ลำดับขั้นตรวจ (ข้อ 5.3) |
| `hints` | ข้อสังเกตจากการอ่านโค้ด ไม่มีคะแนนในตัว (ข้อ 5.5) |
| `hints_visible_to` | `instructor` หรือ `both` |
| `show_tail_comment` | แสดงคอมเมนต์ท้ายไฟล์ในหน้าตรวจของผู้สอน (ข้อ 7) |
| `rubric` | เกณฑ์คะแนน (ข้อ 5.6) |

### 5.3 ชนิดของ step

ทุก step มี `id`, `kind` และ `needs` (ไม่บังคับ: ถ้า step ที่อ้างไม่ `ok` ให้ข้ามและบันทึก `skipped`)

| kind | ทำอะไร | ผลที่บันทึก |
|---|---|---|
| `build` | รัน `cmd` ด้วย `bash -c` แบบ `mount: rw` | `ok` (exit 0), `warnings`, `errors` (parser `gcc-warnings`) ถ้า `count_warnings: false` ไม่นับ warning |
| `io` | รัน `bin` 1 container ต่อ case ส่ง `stdin` แล้วเทียบ stdout ตาม `match` | `passed`, `total`, `failed_ids`, รายละเอียดต่อ case |
| `io-check` | รัน case ชุดเดียวกับ step `io` ที่อ้าง (`cases: "<io step id>"`) ด้วย `bin` อื่น หรือมี `wrapper` เช่น Valgrind แล้วหาปัญหาตาม `detect` | `clean`, `report_cases` |
| `run` | รัน `argv` (หรือ `cmd` ด้วย `bash -c`) แบบ `mount: ro` แล้วอ่านผลด้วย `parse` | ตาม parser และ `exit` |

`detect` ของ `io-check`:

- `sanitizer`: stdout+stderr มี `ERROR: AddressSanitizer`, `ERROR: LeakSanitizer` หรือ `runtime error:`
- `exit-99`: exit code 99 (ใช้กับ `valgrind --error-exitcode=99`)

parser ของ `run`:

| parse | อ่านอะไร |
|---|---|
| `exit-code` | exit code และแยก timeout / memory / ปกติ (ข้อ 3.4) |
| `pass-lines` | บรรทัด `[PASS] <id> ...` / `[FAIL] <id> ...` และบรรทัดสรุป `passed N/M` (รูปแบบเดียวกับ `m1_check.cpp`) ข้อที่ไม่มีบรรทัด `[PASS]` (เช่นโปรแกรมหยุดกลางคัน) นับเป็น FAIL ได้ `passed`, `total`, `failed_ids`, `all_pass`, `no_sanitizer_report` |

parser ของ `build` (`gcc-warnings`): นับบรรทัด `: warning:` และ `: error:` ใน stderr

### 5.4 การเทียบผล I/O (`match`)

ปรับรูปก่อนเทียบ: CRLF → LF, ตัดช่องว่างหัวท้ายทุกบรรทัด, ช่องว่างหลายตัวในบรรทัดเหลือ 1, ตัดบรรทัดว่าง

| match | ผ่านเมื่อ |
|---|---|
| `last-line-endswith` | บรรทัดสุดท้ายเท่ากับ `expect` หรือลงท้ายด้วย `" " + expect` |
| `last-line-equals` | บรรทัดสุดท้ายเท่ากับ `expect` |
| `contains-line` | มีบรรทัดใดบรรทัดหนึ่งเท่ากับ `expect` |

Lab ที่ถามข้อมูลด้วย prompt แบบไม่ขึ้นบรรทัดใหม่ (เช่น `ID: `) ผลจะอยู่บรรทัดเดียวกับ prompt จึงใช้ `last-line-endswith` และ handout ต้องกำหนดรูปแบบบรรทัดผลไว้ชัดเจน (ข้อ 11.4)

### 5.5 hints

ตรวจด้วย regex กับ **โค้ดที่ตัดคอมเมนต์และ string literal ออกแล้ว** (คอมเมนต์ท้ายไฟล์ที่อธิบายว่า `scanf` ผิดอย่างไร จึงไม่ทำให้เกิด hint)

```json
{ "id": "printf",    "label": "ยังใช้ printf/scanf", "match": "\\b(printf|scanf)\\s*\\(" }
{ "id": "no-string", "label": "ไม่พบ std::string",  "absent": "\\bstring\\b(?!\\s*[>.])" }
{ "id": "no-tail-comment", "label": "ไม่พบคอมเมนต์ท้ายไฟล์", "special": "no-tail-comment" }
```

- `match`: เกิด hint เมื่อพบ, `absent`: เกิด hint เมื่อไม่พบ, `special`: กติกาที่เขียนไว้ในโค้ด (มีแค่ `no-tail-comment`)
- hint **ไม่ให้หรือหักคะแนนเอง** ใช้ช่วยผู้สอนตัดสินส่วน manual เท่านั้น เพราะ regex ผิดพลาดได้
- คอมเมนต์ท้ายไฟล์ = บล็อกคอมเมนต์ `//` หรือ `/* */` ที่อยู่หลังบรรทัดโค้ดสุดท้าย

### 5.6 rubric

```json
{ "id": "R2", "label": "...", "max": 2,
  "auto":   { "points": 1, "label": "...", "all": ["io.pass(T1,T2,T3)"] },
  "manual": { "points": 1, "label": "..." } }
```

- `auto.all`: ได้ `points` เมื่อเงื่อนไขทุกข้อเป็นจริง ไม่อย่างนั้นได้ 0 (ค่าเริ่มต้น `mode: "all"`)
- `mode: "ratio"`: ใช้ได้เมื่อ `all` มีเงื่อนไข `pass(...)` ข้อเดียว ได้ `points × ข้อที่ผ่าน / ข้อทั้งหมด` ปัดลงทีละ 0.5
- เงื่อนไขที่รองรับ: `<step>.ok`, `<step>.all_pass`, `<step>.clean`, `<step>.no_sanitizer_report`, `<step>.<field> == <n>`, `<step>.<field> >= <n>`, `<step>.pass(<id>,<id>,...)` (GitHub Grader เพิ่ม `commits.min_each`)
- step ที่ถูกข้าม (`skipped`) ทำให้เงื่อนไขที่อ้าง step นั้นเป็นเท็จ
- คะแนนรวม = auto + manual ของทุกข้อ ไม่เกิน `max` ของแต่ละข้อ

---

## 6. ผลตรวจ (result_json)

```json
{
  "pack": "lab1@1",
  "image_digest": "sha256:...",
  "compiler": "g++ (Ubuntu 13.3.0-6ubuntu2~24.04.1) 13.3.0",
  "steps": {
    "build":     { "ok": true, "warnings": 0, "errors": 0 },
    "io":        { "ok": true, "passed": 7, "total": 7, "failed_ids": [], "detail": {} },
    "build-san": { "ok": true, "errors": 0 },
    "san":       { "ok": true, "clean": true, "report_cases": [] },
    "valgrind":  { "ok": true, "clean": true, "report_cases": [] }
  },
  "hints": [],
  "tail_comment": "// ขั้นที่ 3: scanf(\"%s\") หยุดอ่านที่ช่องว่าง ...",
  "auto_score": { "R1": 2, "R2": 1 },
  "auto_total": 3,
  "manual_pending": ["R2", "R3"]
}
```

log เต็มของแต่ละ step เก็บเป็นไฟล์แยก (`log_ref`) ไม่ใส่ใน DB

---

## 7. หน้าตรวจของผู้สอน

ออกแบบให้ตรวจส่วน manual ของนักศึกษา 100 คนได้ในเวลาไม่นาน

**ตารางทั้งห้อง** (ต่อ Lab): รหัส, ชื่อ, เวลาส่ง (ติดป้ายส่งช้า), คะแนนอัตโนมัติ, จำนวน hint, คะแนน manual, สถานะ (ยังไม่ส่ง / รอตรวจ / ตรวจแล้ว)

- กรองได้: มี hint / ไม่มี hint / build ไม่ผ่าน / ยังไม่ตรวจ
- **ปุ่ม "ให้ manual เต็มกับรายการที่เลือก"** ใช้กับกลุ่มที่ไม่มี hint หลังผู้สอนเปิดดูตัวอย่างแล้ว บันทึกลง audit_log ว่าให้แบบกลุ่ม

**หน้าตรวจรายคน**

- ซ้าย: โค้ดที่ส่ง (แสดงแบบ text, มีเลขบรรทัด, highlight บรรทัดที่ทำให้เกิด hint)
- ขวาบน: ผลอัตโนมัติ (ข้อ 4.1) และ hint
- ขวากลาง: **คอมเมนต์ท้ายไฟล์** แยกกรอบไว้ (ถ้า `show_tail_comment`) ผู้สอนอ่านส่วนนี้แทนการเลื่อนหาท้ายไฟล์
- ขวาล่าง: ช่องคะแนน manual ต่อข้อ (ปุ่มเลือก 0 / ครึ่ง / เต็ม) และช่อง comment
- ปุ่มก่อนหน้า/ถัดไป และคีย์ลัด (`j`/`k` เลื่อนคน, `1`–`3` เลือกคะแนน)
- ดู submission ก่อนหน้าของคนเดียวกันได้

**อื่น ๆ**

- regrade ทั้ง Lab ด้วย pack version ใหม่ (คะแนน manual เดิมยังอยู่ แสดงเตือนถ้าข้อ rubric เปลี่ยน)
- ส่งออก CSV และส่งคะแนนเข้า gradebook (`gradebook_items` หมวด lab ตาม SPEC_Quiz_Online ข้อ 11)

---

## 8. ข้อมูล (Data model)

ปรับชื่อให้เข้ากับ DB ที่ LMS ใช้อยู่ได้ ตาราง `grader_*` ใช้ร่วมกับ GitHub Grader

```
grader_packs         (id, pack_id, version, json, overlay_ref, fixtures_ok_at, image_digest, created_at)
lab_assignments      (id, course_id, title, grader_pack_id, opens_at, deadline, late_policy,
                      gradebook_item_id)
lab_submissions      (id, assignment_id, user_id, submitted_at, is_late, files_ref, files_sha256_json)
grader_runs          (id, kind, submission_id, status, pack_id, pack_version, image_digest, compiler,
                      queued_at, started_at, finished_at, result_json, log_ref)
                      -- kind: lab | github ; status: queued | running | done | error
grader_manual_scores (kind, submission_id, rubric_id, points, comment, graded_by, graded_at, bulk)
audit_log            (มีแล้วจาก Quiz) ใครส่ง ใคร regrade ใครแก้คะแนน ใครให้คะแนนแบบกลุ่ม
```

- `manual_scores` ของ Quiz เป็นคนละตาราง (ผูกกับ attempt) ไม่ใช้ร่วมกัน
- ส่งช้า: `late_policy` แบบเดียวกับ GitHub Grader **[ต้องตัดสินใจ]** ปิดรับ / หักคะแนน / รับแต่ติดป้าย

---

## 9. API

ทุก endpoint ผ่าน session/สิทธิ์ของ LMS เดิม

| Method | Path | ใคร | ทำอะไร |
|---|---|---|---|
| GET | `/api/labs/:id` | นักศึกษา | ข้อมูล Lab, ไฟล์ที่ต้องส่ง, กำหนดส่ง, submission ของตัวเอง |
| POST | `/api/labs/:id/submit` | นักศึกษา | multipart ไฟล์ตาม pack → ตรวจตามข้อ 4 → คืน `{submission_id}` |
| GET | `/api/lab-submissions/:id` | เจ้าของ, ผู้สอน | สถานะ, ลำดับในคิว, ผล (ตัดส่วน hidden ตามสิทธิ์), คะแนน |
| GET | `/api/lab-submissions/:id/logs/:step` | เจ้าของ, ผู้สอน | log ของ step |
| GET | `/api/lab-submissions/:id/source/:file` | เจ้าของ, ผู้สอน | ไฟล์ที่ส่ง (text/plain) |
| PUT | `/api/lab-submissions/:id/manual-scores` | ผู้สอน | กรอกคะแนน manual |
| POST | `/api/labs/:id/manual-scores/bulk` | ผู้สอน | ให้ manual เต็มกับ submission ที่เลือก |
| POST | `/api/labs/:id/regrade` | ผู้สอน | สร้าง run ใหม่ทุก submission ที่นับคะแนน (เลือก pack version ได้) |
| POST | `/api/grader-packs` | ผู้สอน | อัปโหลด pack (zip) → ตรวจ schema → รัน fixtures → รายงาน |
| GET | `/api/labs/:id/results.csv` | ผู้สอน | คะแนนทั้งห้อง |

---

## 10. ชุดทดสอบการยอมรับ (Acceptance tests)

### 10.1 Runner (ย้ายมาจาก SPEC_GitHub_Grader ข้อ 11 เดิม)

| # | ทดสอบ | ผลที่ต้องได้ |
|---|---|---|
| R1 | loop ไม่จบ | ถูกฆ่า `killed: "timeout"` งานอื่นในคิวไม่ค้าง |
| R2 | fork bomb | ถูกจำกัดด้วย pids-limit และ timeout เครื่องไม่ช้าลง |
| R3 | จองหน่วยความจำไม่หยุด | `killed: "memory"` |
| R4 | พิมพ์ output 100 MB | `killed: "output"` ตัดที่ `output_max_kb` |
| R5 | ต่อเครือข่าย | ล้มด้วย `Network is unreachable` |
| R6 | step แบบ `ro` เขียนทับ `.grader/lab1` หรือสร้างไฟล์ใน `/job` | ล้ม (Read-only file system) step ถัดไปได้ไฟล์เดิม |
| R7 | ชื่อไฟล์ `/etc/x`, `../x`, `.grader/x` | ปฏิเสธ |
| R8 | image ที่ไม่อยู่ใน allowlist | ปฏิเสธ |
| R9 | ไม่มี token หรือ token ผิด | 401 |
| R10 | ส่งงานพร้อมกันเกิน concurrency | งานรอในคิว ไม่ล้ม |

### 10.2 Lab 1 (ไฟล์ใน `packs/lab1/v1/fixtures/` ผลตาม `expected.json`)

| ไฟล์ | ลักษณะ | ผลที่ต้องได้ |
|---|---|---|
| `00_solution.cpp` | เฉลย | 0 warning, I/O 7/7, sanitizer/Valgrind สะอาด, ไม่มี hint, auto 3/3 |
| `01_cin_word.cpp` | ใช้ `cin >> name` แทน getline | ไม่ผ่าน T2, T5, T7, hint no-getline, auto 2 |
| `02_no_validation.cpp` | ไม่ตรวจช่วงของ score | ไม่ผ่าน T5 (ได้ 100.0 A), auto 3 |
| `03_unused_var.cpp` | มี `int count;` ที่ไม่ได้ใช้ | warning 1, R1 = 0, auto 1 |
| `04_starter_as_cpp.cpp` | ส่งโปรแกรม C ตั้งต้นมาเป็น .cpp | warning 1, ผ่านแค่ T1, T4, Valgrind พบใน T2, T5, T6, T7, hint 6 รายการ, auto 0 |
| `05_pointer_param.cpp` | ใช้ `Student*` แทน reference | I/O 7/7, hint student-ptr (ผู้สอนให้ manual R2 = 0) |
| `06_compile_error.cpp` | ขาด `;` | build ไม่ผ่าน step อื่นถูกข้าม auto 0 |
| `07_no_comment.cpp` | ไม่มีคอมเมนต์ท้ายไฟล์ | hint no-tail-comment |

`packs/tools/pack_ref.py` เป็น reference interpreter ที่ผู้เขียนใช้ยืนยันตารางนี้บน g++ 13.3 และ Valgrind 3.22 (`python3 pack_ref.py lab1/v1/pack.json --fixtures lab1/v1/fixtures` ผ่านครบ 8 ไฟล์) รองรับเฉพาะสิ่งที่ Lab 1 ใช้ (`build`, `io`, `io-check`, rubric แบบ `all`) **สคริปต์นี้ไม่มี sandbox** ใช้อ้างอิงพฤติกรรมเท่านั้น ระบบจริงต้องผ่าน Runner

### 10.3 ระบบ Lab

| # | ทดสอบ | ผลที่ต้องได้ |
|---|---|---|
| L1 | อัปโหลดไฟล์ชื่อ `Lab1 (1).cpp` | เก็บเป็น `lab1.cpp` |
| L2 | อัปโหลดไฟล์ binary หรือเกิน `max_kb` | ปฏิเสธพร้อมข้อความ |
| L3 | ส่งหลังกำหนด | ตาม `late_policy` |
| L4 | ส่ง 3 ครั้ง | นับครั้งล่าสุดก่อนกำหนด |
| L5 | output ของโปรแกรมมี `<script>` | แสดงเป็น text |
| L6 | นักศึกษา A ขอผลหรือ source ของ B | 403 |
| L7 | อัปโหลด pack ที่ `expected.json` ไม่ตรง | ไม่ให้ใช้ pack นั้น |
| L8 | regrade ด้วย pack version ใหม่ | คะแนน manual เดิมยังอยู่ ผลบันทึก version ใหม่ |
| L9 | ส่ง 100 submission ของ `00_solution.cpp` พร้อมกัน | ได้ผลครบ บันทึกเวลารอนานสุด |

---

## 11. Lab 1 (pack แรก)

### 11.1 ไฟล์

- `LMS/packs/lab1/v1/pack.json`
- `LMS/packs/lab1/v1/fixtures/*.cpp` และ `expected.json`
- เฉลย: `W01/instructor/lab1_solution.cpp` (`fixtures/00_solution.cpp` คัดลอกมา) **โฟลเดอร์ `LMS/packs` ห้ามเผยแพร่ให้นักศึกษา**

### 11.2 I/O tests

| id | input (ID, Name, Score) | ผลที่ควรได้ (ท้ายบรรทัดสุดท้าย) | ทดสอบอะไร |
|---|---|---|---|
| T1 | 65010001, Somchai, 77 | `65010001 Somchai 82.0 A` | ขั้น 2 ของ handout |
| T2 | 65010002, Somchai Jaidee, 77 | `65010002 Somchai Jaidee 82.0 A` | ชื่อมีช่องว่าง (ขั้น 3) |
| T3 | 65010003, SomchaiJaideeVeryLongName, 77 | `65010003 SomchaiJaideeVeryLongName 82.0 A` | ชื่อยาวเกิน 16 ตัว ID ต้องไม่เปลี่ยน (ขั้น 4) |
| T4 | 65010004, Nid, 98 | `65010004 Nid 100.0 A` | bonus แล้วไม่เกิน 100 |
| T5 | 65010005, Nid Noi, 150 → -3 → 44 | `65010005 Nid Noi 49.0 F` | score นอกช่วงแล้วถามใหม่ |
| T6 | 65010006, Mana, abc → 55 | `65010006 Mana 60.0 C` | score ไม่ใช่ตัวเลขแล้วถามใหม่ |
| T7 | 65010007, Mana Jai, 45 | `65010007 Mana Jai 50.0 D` | ขอบเกรด D |

ข้อความถามซ้ำเมื่อ score ผิดเขียนแบบใดก็ได้ เพราะเทียบเฉพาะท้ายบรรทัดสุดท้าย

### 11.3 การแบ่ง rubric 7.4 (5 คะแนน)

| เกณฑ์ใน handout | คะแนน | อัตโนมัติ | ผู้สอน |
|---|---|---|---|
| compile ผ่านโดยไม่มี warning | 2 | 2 (build ผ่าน และ warning = 0) | – |
| ใช้ reference และ std::string ถูกต้อง รับชื่อที่มีช่องว่างได้ | 2 | 1 (ผ่าน T1, T2, T3) | 1 (ดู hint student-ptr, no-string, char-array) |
| อธิบายว่าทำไมขั้น 3 และ 4 ให้ผลผิด | 1 | – | 1 (อ่านกรอบคอมเมนต์ท้ายไฟล์) |

- T4–T7, sanitizer และ Valgrind แสดงผลให้นักศึกษาเห็นแต่ไม่มีคะแนน เพราะ rubric 7.4 ไม่ได้ให้คะแนนเรื่องตรวจช่วง score **[ต้องตัดสินใจ]** จะย้ายคะแนนบางส่วนมาที่ T5–T6 หรือไม่ (ถ้าย้ายต้องแก้ rubric ใน handout ด้วย)
- ผู้สอนอ่านเพียงกรอบคอมเมนต์และดู hint เฉลี่ยคนละไม่ถึงครึ่งนาที กลุ่มที่ไม่มี hint ให้ R2 manual แบบกลุ่มได้ (ข้อ 7)

### 11.4 สิ่งที่ handout ต้องกำหนด (แก้แล้วใน W01_Handout.docx หัวข้อ 7.3)

บรรทัดสุดท้ายที่โปรแกรมพิมพ์ต้องเป็นผลในรูปแบบเดียวกับโปรแกรมตั้งต้น คือ id ชื่อ score (ทศนิยม 1 ตำแหน่ง) เกรด คั่นด้วยช่องว่าง เช่น `65010001 Somchai Jaidee 82.0 A`

### 11.5 ข้อสังเกตจากการทดสอบ

- โปรแกรม C ตั้งต้นที่ได้ชื่อยาว 25 ตัว (T3) เขียนทับ `id` ใน struct เดียวกัน **ASan ไม่รายงาน** เพราะยังอยู่ในขอบเขตของ object (intra-object overflow) และ Valgrind ก็ไม่รายงาน สิ่งที่จับได้คือ I/O test T3 ที่ตรวจว่า ID ไม่เปลี่ยน
- Valgrind จับกรณีที่ `scanf("%lf")` อ่าน score ไม่สำเร็จแล้วใช้ค่าที่ไม่ได้ initialize (T2, T5, T6, T7)

---

## 12. Lab อื่นของวิชา: อะไรตรวจอัตโนมัติได้

pack ของ Lab อื่นทำทีละ Lab หลังตรวจกับ handout และเฉลยของ Lab นั้น ตารางนี้เป็นแผน

| Lab | อัตโนมัติ (pack) | ผู้สอน (มี hint ช่วย) | ย้ายไป Quiz ออนไลน์ได้ |
|---|---|---|---|
| Lab 1 (5) | warning, I/O | reference/string, คอมเมนต์ | คำอธิบายขั้น 3–4 → `mcq` |
| Lab 5 (10) | build ไม่มี -Wreorder, test program ของผู้สอนตรวจ member แบบค่า/แบบ reference, ASan สะอาดหลังแก้ | โครงสร้าง class | คำทำนายผล B1 → `trace` |
| Lab 8 (15) | test program: deep copy, self-assignment ด้วย copy-and-swap, `operator==`, `operator<<`, `= delete` (ทดสอบว่า compile ไม่ผ่าน), ASan | `operator<<` เป็น friend, ความเรียบร้อย | B1 → `fill` |
| Lab 11 (15) | แต่ละ `bug_x.cpp`: compile ด้วย sanitizer แล้วรัน input ที่ทำให้เกิดบั๊ก ต้องไม่มีรายงาน | `lab11_report.md` (ตำแหน่ง, CWE, หลักฐาน) | L1–L3 → `mcq` |

- **test program ของผู้สอน** ใส่ใน `overlay/` แล้ว compile ร่วมกับไฟล์ของนักศึกษา ถ้าไฟล์ของนักศึกษามี `main` ให้ compile ไฟล์นั้นด้วย `-Dmain=student_main` **[ตรวจก่อนใช้]** ต่อ Lab ว่าวิธีนี้ใช้กับโค้ดของ Lab นั้นได้
- **การย้ายส่วนอธิบายไป Quiz** ลดงานอ่านของผู้สอนมากที่สุด แต่ต้องแก้ rubric ใน handout ของ Lab นั้นด้วย **[ต้องตัดสินใจ]** ต่อ Lab

---

## 13. แผนการทำ (แนะนำลำดับ)

1. **Runner** (ข้อ 3) พร้อม acceptance R1–R10
2. **ย้าย Quiz Verifier มาใช้ Runner** ตาม `CHANGE_Quiz_Verifier_Runner.md` (งานเล็ก ได้ประโยชน์ทันที)
3. pack interpreter + fixtures runner ผ่านตาราง 10.2
4. Lab API, DB, หน้าส่งงาน และหน้าผลของนักศึกษา
5. หน้าตรวจของผู้สอน, ส่งคะแนนเข้า gradebook
6. ทดลองกับ Lab 1 จริง แล้วทำ pack ของ Lab 5, 8, 11
7. GitHub Grader (SPEC_GitHub_Grader.md) ใช้ Runner และ pack interpreter เดียวกัน

---

## 14. คำถามที่ต้องตอบก่อนเริ่ม

1. กำหนดส่ง Lab: ท้ายคาบ หรือท้ายวัน
2. นโยบายส่งช้า
3. จำกัดจำนวนครั้งที่ส่งหรือไม่
4. Lab 1: ให้คะแนนเรื่องตรวจช่วง score (T5–T6) หรือไม่ (ข้อ 11.3)
5. ย้ายส่วนอธิบายของ Lab ใดไป Quiz ออนไลน์ (ข้อ 12)
6. เครื่องที่จะรัน Runner มีกี่ core (กำหนด `RUNNER_CONCURRENCY`)

---

## ภาคผนวก A: ผลทดสอบ sandbox ที่ใช้ยืนยันข้อ 3.3

ทดสอบเมื่อ 16 ต.ค. 2026 บน Docker Engine 29.8.2 ด้วย image `oop-cpp` (Ubuntu 24.04, g++ 13.3.0, Valgrind 3.22) และตัวเลือกตามข้อ 3.3 (ยกเว้น `-i` และ mount แบบ `ro` ซึ่งเพิ่มในเอกสารนี้ **[ตรวจก่อนใช้]** acceptance R6)

| ทดสอบ | ผล |
|---|---|
| build โปรเจกต์ M1 (เฉลย) ใน tmpfs | ผ่าน 0 warning |
| ชุดทดสอบ M1 ด้วย `-fsanitize=address,undefined` | `passed 17/17` |
| โปรแกรมที่ leak หน่วยความจำ ด้วย ASan | รายงาน `ERROR: LeakSanitizer: detected memory leaks` (ไม่ต้องเพิ่ม SYS_PTRACE) |
| Valgrind `--error-exitcode=99` กับเฉลย | exit 0 |
| loop ไม่จบ + `timeout -s KILL 5` | ถูกฆ่าที่ 5 วินาที exit 137 |
| fork bomb + `--pids-limit 128` + timeout | ถูกฆ่า exit 137 เครื่องไม่ค้าง |
| จองหน่วยความจำไม่หยุด + `--memory 512m` | ถูกฆ่า exit 137 |
| เขียนไฟล์นอก /tmp และ /job (`/etc/x`) | ล้ม (filesystem อ่านอย่างเดียว) |
| ต่อเครือข่าย | `Network is unreachable` |

ผลของ Lab 1 ในข้อ 10.2 ทดสอบเมื่อ 1 ธ.ค. 2026 ด้วย g++ 13.3.0 และ Valgrind 3.22 นอก container (ใช้ `pack_ref.py`)

## ภาคผนวก B: ไฟล์อ้างอิงในโฟลเดอร์วิชา

- Dockerfile ของ image: `W01\starter\oop-cpp-examples.zip` → `.devcontainer/Dockerfile`
- Lab 1: handout `W01\W01_Handout.docx` หัวข้อ 7, ไฟล์ตั้งต้น `W01\code\lab1_starter.c`, เฉลย `W01\instructor\lab1_solution.cpp`
- pack: `LMS\packs\lab1\v1\`, reference interpreter `LMS\packs\tools\pack_ref.py`
