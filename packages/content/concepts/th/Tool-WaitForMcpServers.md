# WaitForMcpServers

รอ MCP server ที่ยังเชื่อมต่ออยู่ เพื่อให้ tool ของมันพร้อมใช้งานก่อนที่คุณจะดำเนินการต่อ tool นี้มีไว้สำหรับเซสชันที่ tool search ถูกปิด — เมื่อ tool search เปิดอยู่ การโหลดแบบ deferred จัดการ server ที่มาถึงช้าให้อยู่แล้ว

## เมื่อใดควรใช้

- เซสชันที่ tool search ถูกปิดต้องใช้ tool ของ MCP server และ server ยังเชื่อมต่ออยู่ตอนเริ่มเซสชัน
- คุณต้องการ block จนกว่าการเชื่อมต่อ MCP ที่ค้างอยู่ทั้งหมดจะ settle แทนที่จะล้มเหลวเพราะ tool หายไป

## การเปิดใช้งาน

- ปรากฏเฉพาะเมื่อ tool search ถูกปิด — tool search เปิดตามค่าเริ่มต้น ดังนั้น tool นี้จะปรากฏในเซสชันที่ `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` ทำให้ tool search ปิด หรือ `ENABLE_TOOL_SEARCH` ถูกตั้งเป็น off
- ไม่เกี่ยวข้องเมื่อไม่ได้กำหนดค่า MCP server ใด ๆ

## พารามิเตอร์

- ไม่มีพารามิเตอร์ที่จำเป็น ฟิลด์ที่ไม่บังคับ (เช่น wait timeout) อธิบายโดย schema ที่ advertise ในเซสชันของคุณ

## หมายเหตุ

- เมื่อ tool search เปิดอยู่ (ค่าเริ่มต้น) ให้ใช้ `ToolSearch` แทน — deferred tool จะผุดขึ้นตามต้องการโดยไม่ต้อง block
- หาก server เชื่อมต่อไม่สำเร็จ การรอไม่ช่วยแก้ได้ ตรวจสอบ configuration ของ server และผลลัพธ์สถานะ `/mcp`
