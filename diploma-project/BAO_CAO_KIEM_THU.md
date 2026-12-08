# Báo cáo kiểm thử — Hệ thống xác thực văn bằng (Smart Contract + Backend + Frontend)

Cập nhật theo phiên bản mã nguồn hiện tại (có xác thực ví cho API ghi, giới hạn tốc độ, ký số PDF X.509, chữ ký EIP-191 đối chiếu đủ 9 dòng).

## Tổng hợp

| Tầng | Lệnh chạy | Số test | Kết quả |
|---|---|---|---|
| Smart Contract | `npx hardhat test` | 17 | ✅ 17/17 PASS |
| Backend | `cd backend && npm test` | 33 (mã hoá 6 + chữ ký EIP-191 4 + ký số PDF 12 + xác thực ví/rate limit 11) | ✅ 33/33 PASS |
| Frontend | `cd frontend && npm test` | 12 (đối chiếu chữ ký 10 + chọn vùng chữ ký 2) | ✅ 12/12 PASS |
| Build frontend | `cd frontend && npm run build` | — | ✅ build thành công |
| **Tổng** | | **62** | ✅ |

Ghi chú: `hardhat test` chạy trên mạng Hardhat cục bộ (EVM mô phỏng đầy đủ, không cần testnet).

## 1. Smart Contract — 17/17 PASS (`test/DiplomaRegistry.test.js`)

| # | Kịch bản | Mục tiêu kiểm thử | Kết quả |
|---|---|---|---|
| 1 | Phát hành văn bằng thành công | `issueDiploma` lưu đúng hash/CID, bắn đúng event `DiplomaIssued`, `verify` trả về hợp lệ | ✅ PASS |
| 2 | Phát hiện file bị sửa | File có nội dung khác (hash khác) → `verify` trả về **không khớp**, dù cùng `diplomaId` | ✅ PASS |
| 3 | Chặn tài khoản không có quyền | Ví không có `ISSUER_ROLE` gọi `issueDiploma` → revert `AccessControlUnauthorizedAccount` | ✅ PASS |
| 4 | Chặn phát hành trùng | Phát hành 2 lần cùng `diplomaId` → lần 2 revert `AlreadyIssued` | ✅ PASS |
| 5 | Thu hồi văn bằng | `revokeDiploma` đổi trạng thái → `verify` trả về không hợp lệ, trạng thái "Đã thu hồi" | ✅ PASS |
| 6 | Cập nhật văn bằng | `updateDiploma` ghi hash/CID mới → hash mới khớp, hash cũ không còn khớp | ✅ PASS |
| 7 | Cấp quyền `ISSUER_ROLE` | Tài khoản mới bị chặn khi chưa có quyền; admin `grantIssuer`; sau đó phát hành được | ✅ PASS |
| 8 | Xác minh công khai | Tài khoản bất kỳ (không có role) vẫn gọi `verify` được | ✅ PASS |
| 9 | Phát hành lại sau khi thu hồi | `diplomaId` đã Revoked có thể `issueDiploma` lại, quay về Hợp lệ | ✅ PASS |
| 10 | `issueBatch` — nhiều văn bằng 1 giao dịch | 3 văn bằng mới → cả 3 `true`, `totalDiplomas()` tăng đúng 3 | ✅ PASS |
| 11 | `issueBatch` — bỏ qua phần tử trùng, không revert cả lô | 1 `diplomaId` đã Hợp lệ + 2 mới → phần tử trùng trả `false` và giữ nguyên dữ liệu cũ | ✅ PASS |
| 12 | `issueBatch` — mảng lệch độ dài | Revert `ArrayLengthMismatch` | ✅ PASS |
| 13 | `issueBatch` — mảng rỗng; không có quyền | Revert `EmptyBatch`; ví không có `ISSUER_ROLE` revert `AccessControlUnauthorizedAccount` | ✅ PASS |
| 14 | `diplomaIdAt` / `getDiplomasPage` | Thứ tự đúng, phân trang đúng, `offset` vượt tổng trả mảng rỗng | ✅ PASS |
| 15 | `setAttestationSigner` — admin đặt địa chỉ ký | Mặc định là địa chỉ 0; admin đặt được, bắn `AttestationSignerSet`, đổi được | ✅ PASS |
| 16 | `setAttestationSigner` — chặn không phải admin | Ví không role và ví chỉ có `ISSUER_ROLE` đều revert; giá trị không đổi | ✅ PASS |
| 17 | `setAttestationSigner` — từ chối địa chỉ 0 | Revert `InvalidSigner` | ✅ PASS |

### Chi phí giao dịch (gas) — đo trên mạng Hardhat cục bộ (lần đo gần nhất)

| Hàm | Gas đã dùng | Ghi chú |
|---|---|---|
| Deploy contract | 1,576,393 | Chỉ trả 1 lần |
| `issueDiploma` | 208,343 | Gồm ghi danh sách `_allIds` để liệt kê on-chain |
| `updateDiploma` | 44,313 | |
| `revokeDiploma` | 33,291 | |
| `issueBatch` (1 / 3 / 10 văn bằng) | 193,996 / 520,650 / 1,663,937 | 10 văn bằng: batch 1,663,937 so với 1,912,406 khi phát hành riêng lẻ (tiết kiệm ≈ 13%) |
| `grantIssuer` | 51,379 | |
| `setAttestationSigner` | 47,974 | |
| `verify`, `getDiploma` | 0 (miễn phí) | Hàm `view` |

Trên Polygon Amoy testnet, gas price thấp nên chi phí quy đổi gần như không đáng kể; con số thực tế có thể chênh nhẹ theo gas price lúc gửi.

## 2. Backend

### 2.1 Unit test (33/33 PASS)

- `test/crypto.test.js` (6): mã hoá/giải mã AES-256-GCM đúng `diplomaId`; 2 lần mã hoá cùng nội dung cho ciphertext khác nhau (IV ngẫu nhiên); sai `diplomaId` → lỗi, không trả dữ liệu rác; sửa 1 byte → bị phát hiện; thiếu `FILE_ENC_MASTER_KEY` → lỗi cấu hình rõ ràng; `diplomaId` sai định dạng → lỗi rõ ràng.
- `test/signature.test.js` (4): chữ ký hợp lệ khớp địa chỉ chính thức; đổi 1 trường của thông điệp (CID) → không còn khớp; khoá ký khác → không khớp địa chỉ chính thức; trạng thái Revoked cho thông điệp khác Valid.
- `test/pdfSigner.test.js` (12): PDF gốc chưa ký → `hasSignature=false`; ký PKCS#7 → toàn vẹn (`intact=true`); sửa 1 byte sau khi ký → `intact=false`; chọn vị trí ký (trái/phải/tuỳ chỉnh) vẫn nguyên vẹn; vị trí sai (ngoài trang, preset lạ, trang không có) bị từ chối rõ ràng; quy đổi toạ độ khi trang xoay; **từ chối ký lại PDF đã có chữ ký**; PDF hỏng → lỗi 400 thân thiện; danh sách chứng thư tin cậy (chứng thư hiện tại + `trusted-certs/`); cờ `isCurrentCert`/`certExpiredNow`; thông tin chữ ký tuỳ chỉnh (bỏ dấu, cắt độ dài, mặc định); chứng thư mới lấy tên/tổ chức/quốc gia/thời hạn từ biến môi trường.
- `test/auth.test.js` (11) — **mới**: không gửi header → 401; ví có `ISSUER_ROLE` + chữ ký đúng → 200; ví không có quyền → 403; giả danh (địa chỉ issuer, chữ ký của người khác) → 401; sửa timestamp sau khi ký → 401; chữ ký quá hạn (>10 phút) → 401; timestamp tương lai xa → 401; chữ ký cho contract/chain khác → 401; kết quả `hasRole` được cache (không gọi RPC mỗi request); rate limit vượt ngưỡng → 429 kèm `Retry-After`; sang cửa sổ thời gian mới thì dùng lại được.

### 2.2 Kiểm thử thủ công tầng HTTP (chạy lại trên bản hiện tại)

| Kịch bản | Kỳ vọng | Kết quả thực tế |
|---|---|---|
| `POST /api/upload` / `sign-and-upload` không có chữ ký ví | Từ chối | ✅ HTTP 401 |
| Upload file không phải PDF (đã xác thực) | Từ chối, không crash | ✅ HTTP 400 |
| Upload không kèm file | Từ chối rõ ràng | ✅ HTTP 400 |
| Upload file > 15MB | Từ chối theo giới hạn | ✅ HTTP 400 |
| Giả mạo `Content-Type: application/pdf` cho file rác (không có magic bytes `%PDF-`) | Từ chối | ✅ HTTP 400 |
| PDF hợp lệ nhưng Pinata từ chối (JWT giả) | Không lộ thông điệp lỗi nội bộ của thư viện, mã 502 | ✅ HTTP 502 (đã sửa lỗi cũ: trước đây thông điệp/mã của axios bị trả thẳng ra client) |
| `diplomaId` sai định dạng | Từ chối | ✅ HTTP 400 |
| Gọi `verify-pdf-signature` liên tiếp 22 lần/phút | 20 lần đầu qua, sau đó chặn | ✅ 20 × 200 rồi 429 |
| `/health` sau toàn bộ các thử nghiệm | Server vẫn sống | ✅ HTTP 200 |

`multer` dùng bản 2.x (đã vá lỗi bảo mật của nhánh 1.x).

## 3. Frontend (12/12 PASS + build)

`frontend/test/attestation.test.mjs` kiểm thử hàm đối chiếu chữ ký EIP-191 **đủ 9 dòng** và bộ sinh số hiệu:

- bản ghi đúng → `signatureOk`, `dataOk`, `contextOk`, `officialOk` cùng true;
- chữ ký của văn bằng khác (`diplomaId` khác) / contract khác / chain khác / thừa dòng / sai tiêu đề phiên bản → `contextOk=false`;
- CID trên chuỗi khác thông điệp → `dataOk=false`;
- không truyền ngữ cảnh → `contextOk=null` (giao diện không được báo xanh);
- ký bằng khoá lạ → `officialOk=false`; không có địa chỉ chính thức → `officialOk=null` (cảnh báo vàng);
- Kéo chọn vùng chữ ký (kéo ngược chiều vẫn đúng, bị cắt trong trang, vùng quá nhỏ bị bỏ); chuỗi JSON gửi Backend đúng định dạng, giá trị lưu hỏng thì về mặc định.

`npm run build` (Vite) thành công.

## 4. Giới hạn về quyền riêng tư (privacy)

`diplomaId` được tính từ mã sinh viên + mã ngành + năm tốt nghiệp + loại văn bằng + số hiệu văn bằng. Trừ số hiệu văn bằng, 4 giá trị còn lại là thông tin công khai hoặc có thể đoán được (mã SV thường có quy luật). Hệ quả:

- `verify()` / `getDiploma()` là hàm `view` công khai trên blockchain công khai: ai cũng gọi được qua PolygonScan; người dò được `diplomaId` sẽ biết trạng thái (Hợp lệ/Thu hồi), CID và ví phát hành. Đây là đánh đổi thật giữa "ai cũng xác minh được" và "riêng tư", không phải lỗi giao diện.
- Nội dung PDF **không** lộ qua CID: file được mã hoá AES-256-GCM (khoá suy ra từ `diplomaId` + `FILE_ENC_MASTER_KEY`) trước khi lên IPFS; chỉ endpoint `GET /api/diplomas/:diplomaId/file` giải mã được, và chỉ khi biết đúng `diplomaId`.
- **Số hiệu văn bằng đóng vai trò salt**: nếu đặt tuần tự (001, 002…) thì kẻ biết 4 trường kia dò được khá nhanh; nếu ngẫu nhiên (~40 bit) thì dò vét cạn không thực tế.

Các biện pháp giảm thiểu đã làm trong bản này:

- ✅ Chọn vùng chữ ký bằng cách kéo trên bản xem trước PDF + nhập lý do ký; chứng thư đổi thông tin bằng `.env`.
- ✅ **Rate limit** theo IP: 60 lượt/phút cho `/api/diplomas/*` (gồm tải file giải mã), 30/phút cho ký số/tải lên, 20/phút cho kiểm tra chữ ký PDF, 300/phút toàn bộ `/api`.
- Chưa làm (cần khi triển khai thật): rate limit ở tầng RPC/gateway; chính sách bắt buộc số hiệu ngẫu nhiên ở phía phòng đào tạo; tra cứu dữ liệu on-chain trực tiếp vẫn không thể giới hạn.

## 5. Chữ ký số — các giới hạn còn lại

- **Chữ ký EIP-191 (ECDSA secp256k1):** trình duyệt tự khôi phục địa chỉ ký, đối chiếu với `attestationSigner()` lưu trên contract (do admin đặt), và đối chiếu đủ 9 dòng thông điệp (diplomaId, contract, chain, fileHash, CID, issuer, status). Website giả không có khoá riêng nên không tạo được chữ ký khớp địa chỉ chính thức; tuy nhiên website giả vẫn có thể trỏ tới contract giả — nhà trường phải công bố địa chỉ contract + địa chỉ ký ở kênh độc lập.
- **Chữ ký X.509/PKCS#7 trong PDF:** chứng thư **tự cấp**, không có CA công cộng bảo chứng và **chưa có dấu thời gian TSA**. Đây là giới hạn không thể "sửa bằng code": cần chứng thư từ CA tin cậy (AATL/EUTL hoặc CA nội bộ được đưa vào danh sách tin cậy) khi triển khai thật. Trong đồ án đã bổ sung: endpoint `GET /api/pdf-cert/fingerprint` (dấu vân tay SHA-256), hướng dẫn cài `.cer` vào Trusted Certificates (README mục "Cài chứng thư tin cậy") và ghi chú ngay trên giao diện Phát hành.
- **Xác thực API ghi:** `POST /api/upload`, `POST /api/sign-and-upload` yêu cầu chữ ký MetaMask của ví `ISSUER_ROLE`/admin (hiệu lực 10 phút, bind chain + contract); đã kiểm thử 401/403/200 như trên.

## 6. Giới hạn của báo cáo này

- Test hợp đồng chạy trên mạng Hardhat cục bộ, **chưa phải giao dịch thật trên Polygon Amoy**. Sau khi deploy testnet, nên chạy lại tối thiểu: phát hành, xác minh, `issueBatch` để có tx hash thật minh chứng.
- Chưa đo thời gian phản hồi/độ trễ thật của Pinata và RPC testnet.
- Round-trip thật qua Pinata (upload → pin → tải lại → giải mã) **chưa test được trong môi trường phát triển** (không có JWT thật và mạng ra ngoài bị chặn); cần tự kiểm tra: phát hành 1 văn bằng, bấm tải bản gốc ở trang Xác minh, mở PDF tải về.
- Luồng xác thực bằng MetaMask ở frontend (popup ký, tự ký lại khi 401) đã viết và build thành công nhưng chưa chạy tương tác với MetaMask thật; phần backend (kiểm tra chữ ký, vai trò, hết hạn) đã có test tự động.
- Contract đã thay đổi so với bản deploy cũ (thêm `issueBatch`, `totalDiplomas`, `diplomaIdAt`, `getDiplomasPage`, `setAttestationSigner`): contract cũ trên Amoy không có các hàm này → cần `npm run deploy:amoy` lại để dùng đầy đủ.
