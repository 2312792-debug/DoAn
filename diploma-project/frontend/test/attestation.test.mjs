// Test kiem tra chu ky (frontend): doi chieu du 9 dong + so hieu ngau nhien.
import assert from "assert";
import { Wallet } from "ethers";
import { checkAttestationCore } from "../src/utils/attestation.js";
import {
  regionFromDrag,
  normalizeSelection,
  serializeSelection,
  describeSelection,
  loadSelection,
  DEFAULT_SELECTION,
} from "../src/utils/signatureRegion.js";

const signer = new Wallet("0x" + "11".repeat(32));
const other = new Wallet("0x" + "22".repeat(32));
const R = { chainId: 80002, contract: "0x" + "ab".repeat(20), diplomaId: "0x" + "cd".repeat(32), fileHash: "0x" + "ef".repeat(32), cid: "QmTest", issuer: "0x" + "12".repeat(20), status: "Valid", at: 1700000000 };
const msg = (o = {}) => { const r = { ...R, ...o }; return ["DIPLOMA-ATTESTATION v1", `chain:${r.chainId}`, `contract:${r.contract}`, `diplomaId:${r.diplomaId}`, `fileHash:${r.fileHash}`, `cid:${r.cid}`, `issuer:${r.issuer}`, `status:${r.status}`, `at:${r.at}`].join("\n"); };
const chain = { fileHash: R.fileHash, cid: R.cid, issuer: R.issuer, status: 1 };
const expected = { diplomaId: R.diplomaId, contract: R.contract, chainId: R.chainId };
const official = { address: signer.address, source: "contract" };
async function att(m, w = signer) { return { message: m, signature: await w.signMessage(m), signer: w.address }; }
function test(n, f) { return Promise.resolve().then(f).then(() => console.log("OK  -", n)).catch((e) => { console.log("FAIL-", n, "->", e.message); process.exitCode = 1; }); }

await test("ban ghi dung -> signatureOk, dataOk, contextOk, officialOk deu true", async () => {
  const c = checkAttestationCore(await att(msg()), chain, official, expected);
  assert.ok(c.signatureOk && c.dataOk && c.contextOk && c.officialOk);
});
await test("chu ky cua van bang KHAC (diplomaId khac) -> contextOk = false", async () => {
  const c = checkAttestationCore(await att(msg({ diplomaId: "0x" + "99".repeat(32) })), chain, official, expected);
  assert.ok(c.signatureOk && c.dataOk && c.contextOk === false);
});
await test("chu ky cua contract khac -> contextOk = false", async () => {
  const c = checkAttestationCore(await att(msg({ contract: "0x" + "cc".repeat(20) })), chain, official, expected);
  assert.strictEqual(c.contextOk, false);
});
await test("chu ky cua chain khac (vd 137) -> contextOk = false", async () => {
  const c = checkAttestationCore(await att(msg({ chainId: 137 })), chain, official, expected);
  assert.strictEqual(c.contextOk, false);
});
await test("thieu/them dong (khong du 9 dong) -> contextOk = false", async () => {
  const c = checkAttestationCore(await att(msg() + "\nextra:1"), chain, official, expected);
  assert.strictEqual(c.contextOk, false);
});
await test("tieu de phien ban sai -> contextOk = false", async () => {
  const c = checkAttestationCore(await att(msg().replace("v1", "v0")), chain, official, expected);
  assert.strictEqual(c.contextOk, false);
});
await test("cid tren chuoi khac thong diep -> dataOk = false", async () => {
  const c = checkAttestationCore(await att(msg({ cid: "QmGia" })), chain, official, expected);
  assert.strictEqual(c.dataOk, false);
});
await test("khong truyen expected -> contextOk = null (khong duoc bao xanh)", async () => {
  assert.strictEqual(checkAttestationCore(await att(msg()), chain, official).contextOk, null);
});
await test("ky bang khoa la -> officialOk = false", async () => {
  const c = checkAttestationCore(await att(msg(), other), chain, official, expected);
  assert.strictEqual(c.officialOk, false);
});
await test("khong co dia chi chinh thuc -> officialOk = null", async () => {
  assert.strictEqual(checkAttestationCore(await att(msg()), chain, { address: "", source: "none" }, expected).officialOk, null);
});
await test("keo chon vung chu ky: keo nguoc van dung, bi cat trong trang, vung qua nho -> null", () => {
  const r = regionFromDrag({ x: 0.9, y: 0.8 }, { x: 0.5, y: 0.6 });
  assert.deepStrictEqual(r, { x: 0.5, y: 0.6, w: 0.4, h: 0.2 });
  const c = regionFromDrag({ x: 0.7, y: 0.7 }, { x: 1.4, y: 1.3 });
  assert.deepStrictEqual(c, { x: 0.7, y: 0.7, w: 0.3, h: 0.3 });
  assert.strictEqual(regionFromDrag({ x: 0.5, y: 0.5 }, { x: 0.52, y: 0.9 }), null);
  assert.strictEqual(regionFromDrag({ x: 0.5, y: 0.5 }, { x: 0.9, y: 0.51 }), null);
});
await test("luu/gui vung chu ky: chuoi JSON dung dinh dang backend, gia tri hong -> mac dinh", () => {
  const sel = { page: "last", preset: null, x: 0.1, y: 0.7, w: 0.3, h: 0.2 };
  assert.deepStrictEqual(JSON.parse(serializeSelection(sel)), { page: "last", x: 0.1, y: 0.7, w: 0.3, h: 0.2 });
  assert.strictEqual(normalizeSelection({ x: 0.8, y: 0.1, w: 0.4, h: 0.2 }), null); // x + w > 1
  assert.strictEqual(normalizeSelection({ x: "a", y: 0, w: 1, h: 1 }), null);
  assert.deepStrictEqual(JSON.parse(serializeSelection({ x: 5 })), { page: "last", x: 0.5, y: 0.62, w: 0.42, h: 0.28 });
  assert.deepStrictEqual(loadSelection(), DEFAULT_SELECTION); // khong co localStorage (Node) -> mac dinh
  assert.match(describeSelection(DEFAULT_SELECTION), /Góc dưới bên phải/);
  assert.match(describeSelection(sel), /tự chọn/);
});
console.log("=== frontend attestation tests done ===");
