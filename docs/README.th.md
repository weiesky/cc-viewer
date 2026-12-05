# CC-Viewer

🌐 **เว็บไซต์และทัวร์ฟีเจอร์: [weiesky.github.io/cc-viewer](https://weiesky.github.io/cc-viewer/)** — รองรับ 18 ภาษา.


เครื่องมือ Vibe Coding ที่สร้างบน Claude Code ซึ่งกลั่นกรองจากประสบการณ์การพัฒนาของผู้เขียนเอง:

1. ยกระดับเพดานความสามารถ — สามารถรัน /ultraPlan และ /ultraReview แบบโลคัล พร้อมหลีกเลี่ยงไม่ให้โค้ดโปรเจกต์ถูกเปิดเผยต่อคลาวด์ของ Claude ทั้งหมด
2. รองรับหลายอุปกรณ์พร้อมกัน — สามารถเขียนโปรแกรมบนอุปกรณ์มือถือ (ภายในเครือข่ายภายใน) เวอร์ชันเว็บปรับตัวเข้ากับสถานการณ์ต่าง ๆ ฝังในส่วนขยายเบราว์เซอร์หรือแบ่งหน้าจอของระบบปฏิบัติการได้ง่าย และยังมีแพ็กเกจติดตั้งแบบเนทีฟให้บริการ
3. บันทึก log อย่างครบถ้วน — ให้ความสามารถดักจับและวิเคราะห์ payload เต็มรูปแบบของ claude code เหมาะสำหรับการบันทึก log, วิเคราะห์ปัญหา, เรียนรู้และศึกษา, และวิศวกรรมย้อนกลับ
4. แบ่งปันประสบการณ์การเรียนรู้ — รวบรวมเอกสารการเรียนรู้และประสบการณ์การพัฒนาไว้มากมาย (ดูได้ที่ไอคอน "?" ตามจุดต่าง ๆ ในระบบ)
5. คงประสบการณ์เดิมไว้ — เพียงเสริมความสามารถของ claude code โดยไม่แก้ไขแกนกลางในเชิงสาระ คงประสบการณ์เนทีฟไว้
6. รองรับโมเดลของบุคคลที่สาม — รองรับ deepseek-v4-\*, GLM 5.1, Kimi K2.6 มาพร้อมความสามารถ cc-switch ในตัว สามารถสลับเครื่องมือของบุคคลที่สามได้ตลอดเวลา นอกจากนี้ การสลับแบบ hot-switch ยังรองรับแหล่งตามบทบาท — Main Agent, Sub-Agents และ Teammates สามารถใช้โปรไฟล์พร็อกซีที่แตกต่างกันได้ (ค่าเริ่มต้น: ทำตาม Main Agent) เมื่อ Main Agent ใช้ Default ในตัวกับ endpoint อย่างเป็นทางการ การกำหนดบทบาทจะถูกซ่อนและอยู่ในสถานะพัก

<img width="860" alt="cc-viewer — deploy once, share with every device" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-share.svg" />

[English](../README.md) | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [한국어](./README.ko.md) | [日本語](./README.ja.md) | [Deutsch](./README.de.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Italiano](./README.it.md) | [Dansk](./README.da.md) | [Polski](./README.pl.md) | [Русский](./README.ru.md) | [العربية](./README.ar.md) | [Norsk](./README.no.md) | [Português (Brasil)](./README.pt-BR.md) | ไทย | [Türkçe](./README.tr.md) | [Українська](./README.uk.md)

## Config Convergence & Cloud Sync (design doc)

How local config maps to a cloud database and the cloud-sync model (cloud-authoritative, local read-only fallback) is described in [Config Convergence & Cloud-Sync Advisory](./config-cloud-sync.md) ([中文](./config-cloud-sync.zh.md)). This is a proposal, not yet implemented.

Reverse-proxy base URL (CCV_BASE_URL): [docs/base-url.md](./base-url.md) ([中文](./base-url.zh.md)) — serve cc-viewer under a public URL path prefix (Host allowlist, WS upgrades, share/QR links follow automatically).

Remote prompt injection (POST /api/remote-prompt): [docs/remote-prompt.md](./remote-prompt.md) ([中文](./remote-prompt.zh.md)) — let an external script/agent write a prompt into a running session by project / sessionId / instanceKey, queued (btw) or interrupting (force).
* **Assistant-text stream (SSE):** `GET /api/external/assistant-stream?session=<uuid>` or `?project=<name>` lets a third party subscribe to mainAgent assistant text in real time (history replay then live). See [Assistant stream](./assistant-stream.md) ([中文](./assistant-stream.zh.md)).
* **Create workspace:** `POST /api/workspaces/create` (the HTTP mirror of `ccv --cwd`) creates a folder `${projectName}` under the workspace base (`CCV_WORKSPACES_ROOT`, default `~/cc-viewer-workspaces`), registers it, and spawns a child with that folder as its cwd — create + open, broadcasting `workspace_started`. See [Create workspace](./workspace-create.md) ([中文](./workspace-create.zh.md)).

## วิธีใช้งาน

### ข้อกำหนดเบื้องต้น

* ตรวจสอบให้แน่ใจว่าติดตั้ง nodejs 22.19.0+ แล้ว; [ดาวน์โหลดและติดตั้ง](https://nodejs.org)
* ตรวจสอบให้แน่ใจว่าติดตั้ง claude code แล้ว; [คู่มือการติดตั้ง](https://github.com/anthropics/claude-code)

### ติดตั้ง ccv

#### ติดตั้งผ่าน npm

```bash
npm install -g cc-viewer --registry=https://registry.npmjs.org
```

#### ติดตั้งผ่าน Homebrew (แนะนำสำหรับ macOS / Linux)

```bash
brew tap weiesky/cc-viewer
brew install cc-viewer
brew upgrade cc-viewer   # ใช้คำสั่งนี้ในการอัปเกรด — ccv ที่ติดตั้งผ่าน brew ห้ามอัปเกรดด้วย npm install -g
```

#### ติดตั้งผ่าน pnpm (global)

```bash
pnpm add -g cc-viewer
pnpm add -g cc-viewer@latest   # ใช้คำสั่งนี้ในการอัปเกรด — ccv ที่ติดตั้งผ่าน pnpm ห้ามอัปเกรดด้วย npm install -g
```

### วิธีเริ่มใช้งาน

ccv คือตัวแทนของ claude โดยตรง พารามิเตอร์ทั้งหมดจะถูกส่งต่อให้ claude พร้อมกับเปิด Web Viewer

```bash
ccv                    # == claude (โหมดโต้ตอบ)
```

คำสั่งที่ผู้เขียนใช้บ่อยที่สุดคือ

```
ccv -c --d             # == claude --continue --dangerously-skip-permissions
                       # ccv ส่งต่อพารามิเตอร์เริ่มต้นทั้งหมดของ claude code คุณสามารถผสมผสานใช้ได้ตามใจชอบ
```

หากต้องการเริ่มในโฟลเดอร์ที่กำหนด — จะถูกสร้างขึ้นหากยังไม่มี — ใช้ `--cwd`:

```bash
ccv --cwd my-project     # mkdir -p ./my-project แล้วเข้าไปเริ่มทำงาน
```

หลังจากเริ่มโหมดเขียนโปรแกรมแล้ว เว็บเพจจะเปิดขึ้นโดยอัตโนมัติ

cc-viewer มีเวอร์ชันไคลเอนต์ให้บริการด้วย: [ลิงก์ดาวน์โหลด](https://github.com/weiesky/cc-viewer/releases)

### โหมด SDK (headless, `ccv --sdk`)

`ccv --sdk` รันเซสชันผ่าน Agent SDK แทนเทอร์มินัลแบบโต้ตอบ — ไม่มี PTY หลัก ข้อความจะถูกส่งจาก UI ของเว็บ และอย่างอื่นทั้งหมด (log เซสชัน, การพิมพ์แบบสตรีมมิ่ง, สถิติการใช้งาน) ทำงานเหมือนกับในโหมดเทอร์มินัล ส่วนหัวยังคงมีปุ่ม **Terminal** แต่ปุ่มนั้นจะเปิดเชลล์ scratch หลายแท็บแบบสแตนด์อโลน (ไม่เกี่ยวข้องกับเซสชัน SDK) ไม่ใช่ PTY ของโปรเจกต์

```bash
ccv --sdk                # เซสชันแบบ headless; แชทจากเบราว์เซอร์
ccv --sdk -c             # ดำเนินเซสชันล่าสุดต่อ
ccv --sdk --model sonnet # เลือกโมเดล
```

การอนุมัติ (Bash/Edit/Write/WebFetch/…) จะปรากฏในเบราว์เซอร์ พร้อมตัวเลือกอนุญาต / ปฏิเสธ / อนุญาตสำหรับเซสชัน และพรอมต์ของ `AskUserQuestion` / แผนจะแสดงเป็นโมดอล คำสั่งเสี่ยงสูงเช่น `rm -rf` (ลบไฟล์) และ `npm publish` ถูกบล็อกเป็นค่าเริ่มต้น — แม้จะใช้ `--d` มีเพียงระดับสิทธิ์ **อนุมัติอัตโนมัติเต็มรูปแบบ** ที่เลือกโดยชัดเจนเท่านั้นที่ปลดล็อกนี้ (สำหรับคอนเทนเนอร์ที่แยกส่วน) ต้องใช้แพ็กเกจ `@anthropic-ai/claude-agent-sdk` (รวมมากับ cc-viewer) หากไม่มีจะกลับไปใช้โหมดเทอร์มินัลแทน

### การอัปเกรดเป็น 1.7.0 (รูปแบบ log v2)

ตั้งแต่เวอร์ชัน 1.7.0 เป็นต้นไป log จะถูกจัดเก็บในรูปแบบไดเรกทอรีต่อเซสชัน (wire-format v2) แทนไฟล์ `.jsonl` เดี่ยว ๆ ซึ่งใช้พื้นที่ดิสก์น้อยลงประมาณ 90% ไฟล์ `.jsonl` v1 ที่มีอยู่เดิมจะไม่ถูกแก้ไขหรือลบ กล่องโต้ตอบ log จะแสดงเซสชัน v2 เป็นค่าเริ่มต้น และมีรายการเล็ก ๆ ชื่อ “ดู log รุ่นเก่า (v1)” (แสดงตราบเท่าที่ยังมีไฟล์เก่าอยู่) ซึ่งเปิดมุมมอง v1 ที่สามารถดู ย้ายข้อมูล หรือลบได้ เมื่อเริ่มทำงาน cc-viewer จะเสนอการย้ายข้อมูลด้วยคลิกเดียวเมื่อพบ log รุ่นเก่า (แนะนำอย่างยิ่งเมื่อสนทนาต่อจากบทสนทนาเก่าด้วย `claude -c` ซึ่งครึ่งแรกอยู่ในไฟล์เก่า) คุณยังสามารถย้ายข้อมูลจากเทอร์มินัลได้ด้วย:

```bash
ccv convert <project>   # ย้ายข้อมูลหนึ่งโปรเจกต์
ccv convert --all       # ย้ายข้อมูลทุกโปรเจกต์
ccv verify <v1-file>    # ตรวจสอบไฟล์ v1 เทียบกับเซสชันที่แปลงแล้ว
```

หากเซสชันไม่ผ่านการตรวจสอบ golden ระบบจะพักไว้ใน `sessions-quarantine/` เพื่อตรวจสอบ แทนที่จะทำให้การย้ายทั้งหมดล้มเหลว — เซสชันอื่น ๆ ยังคงย้ายตามปกติ

### โหมด Logger

หากคุณยังคุ้นเคยกับการใช้เครื่องมือเนทีฟของ claude หรือปลั๊กอินของ VS code โปรดใช้โหมดนี้

ในโหมดนี้ การเริ่ม `claude`

จะเปิดโพรเซส log โดยอัตโนมัติ และบันทึก log คำขอไปยังไดเรกทอรีต่อเซสชันภายใต้ \~/.claude/cc-viewer/*yourproject*/sessions/ (wire-format v2)

เริ่มโหมด logger:

```bash
ccv -logger
```

เมื่อคอนโซลไม่สามารถพิมพ์พอร์ตเฉพาะได้ พอร์ตเริ่มต้นแรกคือ 127.0.0.1:7008 หากมีหลายอินสแตนซ์พร้อมกันจะใช้พอร์ตถัดไปเรื่อย ๆ เช่น 7009, 7010

ถอนการติดตั้งโหมด logger:

```bash
ccv --uninstall
```

### การแก้ปัญหาที่พบบ่อย (Troubleshooting)

หากคุณพบปัญหาที่ไม่สามารถเริ่มได้ มีวิธีตรวจสอบขั้นสูงสุดดังนี้:
ขั้นที่ 1: เปิด claude code ในไดเรกทอรีใดก็ได้
ขั้นที่ 2: ให้คำสั่งกับ claude code ดังนี้:

```
我已经安装了cc-viewer这个npm包，但是执行ccv以后仍然无法有效运行。查看cc-viewer的cli.js 和 findcc.js，根据具体的环境，适配本地的claude code的部署方式。适配的时候修改范围尽量约束在findcc.js中。
```

การให้ Claude Code ตรวจสอบข้อผิดพลาดด้วยตัวเองนั้นมีประสิทธิภาพมากกว่าการปรึกษาใครหรืออ่านเอกสารใด ๆ!

หลังจากดำเนินการคำสั่งข้างต้นเสร็จแล้ว findcc.js จะได้รับการอัปเดต หากโปรเจกต์ของคุณจำเป็นต้องดีพลอยแบบโลคัลบ่อยครั้ง หรือโค้ดที่ fork ออกไปต้องแก้ปัญหาการติดตั้งบ่อย ๆ การเก็บไฟล์นี้ไว้จะมีประโยชน์ ครั้งต่อไปก็คัดลอกไฟล์ไปใช้ได้เลย ในปัจจุบันโปรเจกต์และบริษัทจำนวนมากที่ใช้ claude code ไม่ได้ดีพลอยบน mac แต่ดีพลอยแบบโฮสต์บนเซิร์ฟเวอร์ ผู้เขียนจึงแยก findcc.js ออกมาเป็นไฟล์ต่างหาก เพื่อให้ติดตามการอัปเดตซอร์สโค้ดของ cc-viewer ต่อไปได้สะดวก

หมายเหตุ: แอปพลิเคชันนี้ขัดแย้งกับ claude-code-switch และ claude-code-router เนื่องจากปัญหาการแย่ง proxy ดังนั้นเมื่อใช้งานต้องปิด claude-code-switch และ claude-code-router อย่างแน่นอน ภายใน cc-viewer มีฟังก์ชันการอัปเดต proxy แบบ hot-reload ให้ใช้แทนได้

### คำสั่งช่วยเหลืออื่น ๆ

ดู:

```bash
ccv -h
```

### โหมดเงียบ (Silent Mode)

โดยค่าเริ่มต้น `ccv` อยู่ในโหมดเงียบเมื่อห่อหุ้ม `claude` ทำให้เอาต์พุตของเทอร์มินัลยังคงเรียบร้อยและสอดคล้องกับประสบการณ์เนทีฟ log ทั้งหมดจะถูกจับในเบื้องหลังและสามารถดูได้ที่ `http://localhost:7008`

หลังจากตั้งค่าเสร็จแล้ว ใช้คำสั่ง `claude` ตามปกติได้เลย เข้าชม `http://localhost:7008` เพื่อดูอินเทอร์เฟซการมอนิเตอร์

## คุณสมบัติ

### งานที่ตั้งเวลา

เปิด **งานที่ตั้งเวลา** จากเมนู (+) (แถบป้อนข้อความแชทหรือแถบเครื่องมือเทอร์มินัล) เพื่อเรียกใช้พรอมป์ตามกำหนดเวลา: ค่าที่ตั้งไว้ล่วงหน้า (ทุกชั่วโมง/รายวัน/วันทำงาน/รายสัปดาห์) cron 5 ฟิลด์แบบกำหนดเอง หรือเวลาครั้งเดียว งานจะแทรกพรอมป์เข้าไปในเซสชันปัจจุบันหรือเริ่มเซสชัน headless แยกใหม่ (เฉพาะโหมด SDK) งานจะถูกจัดเก็บต่อโปรเจกต์และกำหนดเวลาตามเขตเวลาของเซิร์ฟเวอร์พร้อมจิตเตอร์เล็กน้อย; การล็อกไฟล์ข้ามโปรเซสป้องกันการทำงานซ้ำ และหลังจากรีสตาร์ทหรือสลีป งานที่พลาดล่าสุดจะถูกทดแทนภายใน 7 วัน คุณสามารถ **เรียกใช้ตอนนี้** หยุดชั่วคราว/ทำต่อ ลบ และดู 20 รันล่าสุดได้ หมายเหตุ: งานจะทำงานเฉพาะขณะที่ `ccv` กำลังทำงานเท่านั้น พรอมป์ของงานใช้แผงป้อนข้อมูล UltraPlan ร่วมกัน: เลือกแท็บเทมเพลตผู้เชี่ยวชาญ (ค่าเริ่มต้น «เทมเพลตว่าง» ไม่มีตัวห่อ) และวาง/อัปโหลดไฟล์แนบ — ตัวห่อและเส้นทางจะถูกประกอบขึ้น ณ เวลาที่ทำงาน

### โหมดเขียนโปรแกรม

หลังจากเริ่มใช้งานด้วย ccv คุณจะเห็น:

<img height="765" width="1500" alt="image" src="https://github.com/user-attachments/assets/ab353a2b-f101-409d-a28c-6a4e41571ea2" />

คุณสามารถดู diff ของโค้ดได้ทันทีหลังจากแก้ไขเสร็จ:

<img height="728" width="1500" alt="image" src="https://github.com/user-attachments/assets/2a4acdaa-fc5f-4dc0-9e5f-f3273f0849b2" />

แม้คุณจะเปิดไฟล์และเขียนโปรแกรมด้วยตัวเองได้ แต่ไม่แนะนำให้เขียนเอง นั่นคือการเขียนโปรแกรมแบบโบราณ!

### การเขียนโปรแกรมบนมือถือ

คุณยังสามารถสแกน QR เพื่อเขียนโปรแกรมบนอุปกรณ์มือถือได้:

<img height="1460" width="3018" alt="image" src="https://github.com/user-attachments/assets/8debf48e-daec-420c-b37a-609f8b81cd20" />

<img height="790" width="1700" alt="image" src="https://github.com/user-attachments/assets/da3e519f-ff66-4cd2-81d1-f4e131215f6c" />

ตอบโจทย์จินตนาการเกี่ยวกับการเขียนโปรแกรมบนมือถือของคุณ นอกจากนี้ยังมีกลไกปลั๊กอิน หากคุณต้องการปรับแต่งให้ตรงกับนิสัยการเขียนโปรแกรมของตัวเอง สามารถติดตามการอัปเดต hooks ของปลั๊กอินต่อไปได้

### พรอมต์ระบบเฉพาะโมเดล

โมดัล **แก้ไขพรอมต์ระบบ** (เมนูแฮมเบอร์เกอร์ → แก้ไขพรอมต์ระบบ) ถูกแบ่งเป็นแท็บ:

* แท็บ **ค่าเริ่มต้น**: เขียนไฟล์ `CC_SYSTEM.md` (เขียนทับ) หรือ `CC_APPEND_SYSTEM.md` (ต่อท้าย) ลงในเวิร์กสเปซ และจะถูกฉีดในการเปิด ccv ครั้งถัดไป
* **แท็บโมเดล**: เพิ่มโมเดลตามชื่อ (`opus`, `Gemini3`, …) พร้อมขอบเขต **ส่วนกลาง** (`~/.claude/cc-viewer/system_prompt/`) หรือ **เวิร์กสเปซ** (`<project>/system_prompt/`) แต่ละแท็บมีสวิตช์ ต่อท้าย/เขียนทับ และตัวอย่างของตัวเอง การจับคู่จะล็อกตระกูลโมเดลในรหัสโมเดลที่แปลงมาก่อน (ชื่อต้องตรงกับตระกูล โดยไม่สนใจตัวพิมพ์และคำนำหน้าผู้ผลิตเช่น `vendor/`) ส่วนเวอร์ชันใช้เพียงจัดลำดับรายการภายในตระกูลเดียวกันและไม่เคยทำให้จับคู่ไม่สำเร็จ — `opus` จับคู่กับ `claude-opus-4-8[1m]` และรายการ `deepseek-v4-flash` ก็ใช้กับ `vendor/DeepSeek-V4.1-Flash-1017` ได้ เวิร์กสเปซชนะส่วนกลาง ชื่อที่ยาวที่สุดชนะ และรายการที่จับคู่ได้จะแทนที่ไฟล์ค่าเริ่มต้นทั้งหมด
* **พรีเซ็ตในตัว**: system prompt ที่ปรับแต่งแล้ว เข้ากันอย่างลึกซึ้งกับตระกูลโมเดล Kimi, DeepSeek, Qwen และ GLM — ฉีดโดยอัตโนมัติเมื่อโมเดลที่แปลงมาตรงกันและไม่มีรายการของคุณตรงกัน (ไฟล์ของคุณชนะเสมอ) ปิดใช้งานได้ผ่าน × บนแท็บ
* ข้อความ system จะตามการสลับโมเดลหลักแบบ hot ระหว่างเซสชัน ตรึงไว้ต่อ (เซสชัน, โมเดล) (KV-cache ถูกทำลายเพียงครั้งเดียวตอนสลับ) การบันทึกแท็บว่างจะลบรายการนั้น ตั้งค่า `CCV_DISABLE_AUTO_SYSTEM_PROMPT=1` เพื่อปิดการฉีดอัตโนมัติทั้งหมด หรือ `CCV_DISABLE_LIVE_SYSTEM_PROMPT=1` เพื่อปิดเฉพาะการติดตามระหว่างเซสชัน

### โหมด Logger (ดูเซสชันที่สมบูรณ์ของ claude code)

<img width="860" alt="cc-viewer — wire-level capture and packet decomposition" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-proxy.svg" />

* ดักจับคำขอ API ทั้งหมดที่ Claude Code ส่งออกแบบเรียลไทม์ รับรองว่าเป็นข้อความต้นฉบับ ไม่ใช่ log ที่ถูกตัดทอน (สิ่งนี้สำคัญมาก!!!)
* ระบุและทำเครื่องหมายคำขอของ Main Agent และ Sub Agent โดยอัตโนมัติ (ชนิดย่อย: Plan, Search, Bash)
* คำขอของ MainAgent รองรับ Body Diff JSON แสดงผลต่างจากคำขอ MainAgent ก่อนหน้าแบบพับเก็บไว้ (แสดงเฉพาะฟิลด์ที่เปลี่ยน/เพิ่มใหม่)
* แต่ละคำขอแสดงสถิติการใช้ Token แบบ inline (Token อินพุต/เอาต์พุต, การสร้าง/อ่านแคช, อัตราการ hit)
* รองรับ Claude Code Router (CCR) และสถานการณ์พร็อกซีอื่น ๆ — ใช้การจับคู่รูปแบบเส้นทาง API เป็นแนวสำรอง

<a href="https://www.star-history.com/?repos=weiesky%2Fcc-viewer&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&theme=dark&legend=top-left" />

    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left" />

    ![Star History Chart](https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left)
  </picture>
</a>

## License

MIT
