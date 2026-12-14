# PowerShell

รันคำสั่ง PowerShell แบบ native นี่คือ tool shell หลักบน Windows และเป็นทางเลือกแบบ opt-in แทน `Bash` บน Linux, macOS และ WSL (ต้องใช้ PowerShell 7 ขึ้นไป)

## เมื่อใดควรใช้

- การรันคำสั่ง shell บน Windows ซึ่ง PowerShell คือสภาพแวดล้อม native
- สคริปต์ที่พึ่งพา cmdlet, object หรือไฟล์ `.ps1` ของ PowerShell
- **ไม่ใช้** สำหรับ pipeline สไตล์ Unix บน macOS/Linux เว้นแต่คุณได้ opt-in อย่างชัดเจน — `Bash` ยังคงเป็นค่าเริ่มต้นที่นั่น

## การเปิดใช้งาน

- Windows ที่ไม่มี Git Bash: เปิดใช้งานอัตโนมัติ
- Windows ที่มี Git Bash: เปิดตามค่าเริ่มต้นสำหรับบัญชี claude.ai และ Console
- Linux, macOS, WSL: opt-in ผ่าน `CLAUDE_CODE_USE_POWERSHELL_TOOL=1` และต้องติดตั้ง PowerShell 7 หรือใหม่กว่า

## พารามิเตอร์

- `command` (สตริง, จำเป็น): คำสั่งหรือสคริปต์ PowerShell ที่จะรัน
- พารามิเตอร์อื่น ๆ (description, timeout, การรันเบื้องหลัง) สะท้อนโมเดลของ tool `Bash`; ดู schema ที่ advertise ในเซสชันของคุณ

## หมายเหตุ

- Output, exit code และการรันเบื้องหลังทำงานเหมือน tool `Bash` แต่ interpreter คือ `pwsh`/`powershell` — การ quote, escape และตัวคั่น path เป็นไปตามกฎของ PowerShell
- เมื่อมีทั้ง `Bash` และ `PowerShell` ให้เลือกตัวที่ตรงกับภาษาของสคริปต์; อย่าห่อ shell หนึ่งไว้ในอีกตัวหนึ่ง
