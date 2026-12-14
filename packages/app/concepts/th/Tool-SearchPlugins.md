# SearchPlugins

ค้นหา catalog ของ plugin บน claude.ai ด้วย keyword เพื่อค้นหา plugin ที่ผู้ใช้ติดตั้งได้

## เมื่อใดควรใช้

- ผู้ใช้ถามว่ามี plugin อะไรบ้างสำหรับ tool หรือ workflow หนึ่ง ("มี plugin สำหรับ Slack ไหม?")
- คุณต้องการแนะนำ plugin ก่อนจะแสดงการ์ดติดตั้งผ่าน `SuggestPluginInstall`

## การเปิดใช้งาน

- เฉพาะใน cloud session หรือแอป Desktop (เซสชันเดียวกับที่ expose `ListPlugins`)
- ไม่พร้อมใช้งานบน third-party provider หรือในเซสชัน terminal ปกติ

## พารามิเตอร์

- `query` / `keywords` (ไม่บังคับ): คำค้นเพื่อกรอง catalog ชื่อฟิลด์ที่แน่นอนอธิบายโดย schema ที่ advertise ในเซสชันของคุณ

## ตัวอย่าง

### ตัวอย่างที่ 1: ค้นหา plugin ที่เกี่ยวกับ Slack

```
SearchPlugins(query="slack")
```

## หมายเหตุ

- นี่ค้นหาใน *catalog*; ใช้ `ListPlugins` สำหรับ plugin ที่เปิดใช้งานอยู่แล้ว
- ใช้คู่กับ `SuggestPluginInstall` เพื่อแสดงการ์ดติดตั้ง plugin ที่คุณพบ
