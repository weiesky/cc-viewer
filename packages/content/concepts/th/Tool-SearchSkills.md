# SearchSkills

ค้นหา catalog ของ skill บน claude.ai สำหรับ skill ที่ผู้ใช้เปิดใช้งานได้ ด้วย keyword

## เมื่อใดควรใช้

- ผู้ใช้ถามว่ามี skill อะไรบ้างสำหรับงานหนึ่ง ("มี skill สำหรับ X ไหม?")
- คุณต้องการแนะนำ skill ก่อนจะเสนอผ่าน `SuggestSkills`

## การเปิดใช้งาน

- เฉพาะใน cloud session หรือแอป Desktop (เซสชันเดียวกับที่ expose `ListPlugins` / `ListSkills`)
- ไม่พร้อมใช้งานบน third-party provider หรือในเซสชัน terminal ปกติ

## พารามิเตอร์

- `query` / `keywords` (ไม่บังคับ): คำค้นเพื่อกรอง catalog ชื่อฟิลด์ที่แน่นอนอธิบายโดย schema ที่ advertise ในเซสชันของคุณ

## ตัวอย่าง

### ตัวอย่างที่ 1: ค้นหา skill ที่เกี่ยวกับการ review

```
SearchSkills(query="code review")
```

## หมายเหตุ

- นี่ค้นหาใน *catalog* ของ skill ที่เพิ่มได้; ใช้ `ListSkills` สำหรับ skill ที่เปิดใช้งานในเซสชันอยู่แล้ว
- ใช้คู่กับ `SuggestSkills` เพื่อแสดงการ์ดเพิ่ม skill ที่คุณพบ
