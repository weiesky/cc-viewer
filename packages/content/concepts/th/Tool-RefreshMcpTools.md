# RefreshMcpTools

สอบถามรายการ tool ของ MCP server ที่เชื่อมต่ออีกครั้งและนำการเปลี่ยนแปลงไปใช้ — tool ที่ server เพิ่ม ลบ หรือเปลี่ยนชื่อตั้งแต่เริ่มเซสชัน

## เมื่อใดควรใช้

- MCP server ถูก deploy (หรือ redeploy) กลางเซสชันด้วยชุด tool ที่เปลี่ยนไป และคุณต้องการ definition ใหม่
- tool ของ server ดู stale — การเรียกใช้ล้มเหลวด้วย "unknown tool" หรือ error พารามิเตอร์ที่ล้าสมัย

## การเปิดใช้งาน

- ปิดตามค่าเริ่มต้น; ต้องใช้ `CLAUDE_CODE_ENABLE_REFRESH_MCP_TOOLS=1` และต้องมี MCP server ที่เชื่อมต่ออย่างน้อยหนึ่งตัว
- ต้องใช้ Claude Code ≥ 2.1.211

## พารามิเตอร์

- ไม่มีพารามิเตอร์ที่จำเป็น; การ refresh มีผลกับ server ที่เชื่อมต่ออยู่ ฟิลด์ขอบเขตที่ไม่บังคับอธิบายโดย schema ที่ advertise ในเซสชันของคุณ

## หมายเหตุ

- การ refresh อ่าน *definition* ของ tool ใหม่; ไม่ได้เชื่อมต่อ server ที่ตายแล้วใหม่ และไม่ re-authenticate credential ที่หมดอายุ
- หลังการ refresh schema ที่ดึงมาก่อนหน้าอาจ stale — เรียก tool ตาม definition ที่อัปเดตแล้ว
