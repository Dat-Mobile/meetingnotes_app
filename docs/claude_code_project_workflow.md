# Claude Code — Project Workflow Guide

> Mục đích: đọc lại nhanh trước khi bắt đầu bất kỳ project nào với Claude Code.

---

## 1. Chuẩn bị: Đọc spec và tách phases

**Bước 1 — Cho Claude đọc spec và tự tách phases**

Mở session mới, chọn đúng project folder, rồi dùng prompt sau:

```
Đọc file [tên_spec.pdf] và tách thành các phases hợp lý để implement project này.
Với mỗi phase:
- Xác định mục tiêu rõ ràng
- Xác định input cần từ phase trước
- Xác định output/artifact cần ghi lại
- Đề xuất model và effort phù hợp (dựa trên độ phức tạp và rubric weight)
- Viết master prompt đầy đủ, self-contained cho phase đó

Sau đó ghi toàn bộ master prompts ra docs/master_prompts.md
```

**Tại sao:** Claude suy luận tốt hơn khi được giao toàn quyền tách phases thay vì bạn định sẵn số lượng. Nó cũng căn được rubric weight vào model choice.

---

## 2. Nguyên tắc Master Prompt

Mỗi master prompt phải **self-contained** — Claude không nhớ gì từ session trước.

Một master prompt đầy đủ gồm:

```
[1] Read các handoff files từ phases trước (nếu có)
[2] Context đủ để hiểu project (không cần toàn bộ spec, chỉ cần phần liên quan)
[3] Yêu cầu cụ thể của phase này
[4] Constraints quan trọng (security, idempotency, platform limitations...)
[5] Lệnh kiểm tra phải chạy (typecheck, lint, compile...)
[6] Lệnh ghi handoff file khi xong
```

**Không bao giờ** chỉ nói `"Thực hiện phase X"` trong new session — Claude không có context.

---

## 3. Handoff System — Bộ nhớ giữa các sessions

Đây là cơ chế duy nhất giúp phases sau hiểu phases trước.

**Cơ chế:**
- Mỗi phase kết thúc → Claude ghi `docs/phaseN_handoff.md` ra disk thật
- Phase sau bắt đầu → master prompt có lệnh `Read` các file đó
- File nằm trong project folder → tồn tại vĩnh viễn, không phụ thuộc session

**Format handoff file nên có:**
```markdown
## Locked Decisions        ← không được thay đổi ở phase sau
## Files Created           ← path + purpose
## Key Interfaces/Types    ← contracts phase sau phải follow
## Constraints Discovered  ← edge cases, platform limits
## Hook Points             ← chỗ phase sau cần plug vào
```

**Điều kiện bắt buộc:** Khi mở new session, phải chọn **đúng project folder** — nếu sai folder, Claude không tìm thấy handoff files.

---

## 4. Model & Effort — Chọn đúng trước khi paste prompt

Claude Code **không tự đổi model hay effort**. Phải set thủ công trước khi chạy mỗi phase.

| Khi nào dùng | Model | Effort |
|---|---|---|
| Architecture, planning, complex reasoning | Opus 4.7 | High (Extended Thinking) |
| Implementation, code gen, well-defined tasks | Sonnet 4.6 | Medium |
| Review, hardening, security audit | Opus 4.7 | High |

**Cách set:**
- Model: `/model claude-opus-4-7` hoặc `/model claude-sonnet-4-6`
- Extended Thinking: bật từ UI (toggle trong Claude Code)

**Tip:** Thêm dòng này vào đầu mỗi master prompt file làm reminder cho chính bạn:
```
⚠️ MODEL: Opus 4.7 + Extended Thinking
```
Claude bỏ qua dòng này, nhưng bạn thấy trước khi paste.

---

## 5. Mỗi phase 1 session hay all-in-1?

### So sánh nhanh

| | All-in-1 session | Mỗi phase 1 session |
|---|---|---|
| Setup | Đơn giản | Phải mở session mới, set model |
| Context | Tự động carry-over | Qua handoff files |
| Giới hạn | ~200k tokens, gần chạm với 6 phases code gen | Không giới hạn |
| Rủi ro | Context bị compress → mất chi tiết phase đầu | Handoff file thiếu → phase sau thiếu context |
| Model per phase | Không đổi được giữa chừng dễ dàng | Tự do chọn đúng model/effort |
| Debug | Khó isolate phase nào gây lỗi | Dễ — mỗi phase độc lập |

**Kết luận: Mỗi phase 1 session là đúng** cho project lớn (4+ phases, code gen nhiều file).  
All-in-1 chỉ hợp lý cho project nhỏ 2-3 phases, ít code.

---

## 6. Checklist trước khi chạy mỗi phase

```
[ ] Đã chọn đúng project folder
[ ] Đã set đúng model
[ ] Đã bật/tắt Extended Thinking theo yêu cầu phase
[ ] Handoff files từ phases trước đã tồn tại trên disk
[ ] Paste TOÀN BỘ master prompt, không rút gọn
```

---

## 7. Checklist khi viết master prompt

```
[ ] Bắt đầu bằng Read handoff files (nếu phase > 0)
[ ] Có đủ context về project/rubric/constraints
[ ] Yêu cầu cụ thể, không mơ hồ
[ ] Có lệnh verify bắt buộc (tsc, lint, compile)
[ ] Kết thúc bằng lệnh ghi phaseN_handoff.md với format rõ ràng
[ ] Không có thông tin nhạy cảm (API keys, passwords)
```

---

## 8. Cấu trúc folder khuyến nghị

```
/project_root
  docs/
    master_prompts.md        ← tất cả 6 master prompts
    claude_code_workflow.md  ← file này
    phase0_handoff.md
    phase1_handoff.md
    ...
  [source code folders]
  README.md
```

---

## 9. Những lỗi phổ biến cần tránh

| Lỗi | Hậu quả | Fix |
|---|---|---|
| Nói "thực hiện phase X" trong new session | Claude không hiểu | Paste full master prompt |
| Sai project folder khi mở session | Không đọc được handoff files | Kiểm tra folder trước |
| Quên set model/effort | Phase quan trọng chạy model yếu | Set trước khi paste prompt |
| Handoff file thiếu thông tin | Phase sau implement sai | Dùng format handoff có Locked Decisions + Constraints |
| All-in-1 session cho project lớn | Context bị compress ở phase cuối | Tách thành nhiều sessions |
| README nói "works in Expo Go" nếu cần native build | Bị trừ điểm rubric | Enforce trong master prompt Phase 1 và Phase 6 |
