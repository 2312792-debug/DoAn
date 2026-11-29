import { verifyMessage } from "ethers";

/**
 * Kiem tra chu ky NGAY TRONG TRINH DUYET (khong tin Backend): khoi phuc dia chi ky tu chu ky + thong diep.
 * officialInfo = ket qua cua getOfficialSigner(); neu bo trong thi chi dung VITE_SIGNER_ADDRESS (hanh vi cu).
 * officialOk === null nghia la KHONG co dia chi chinh thuc nao de doi chieu (giao dien phai canh bao, khong bao xanh).
 *
 * Doi chieu DAY DU 9 dong cua thong diep:
 *  - dataOk    : fileHash, cid, issuer, status khop du lieu dang co tren chuoi;
 *  - contextOk : tieu de phien ban, diplomaId, contract, chain khop ngu canh dang xem (tham so `expected`).
 * Khong truyen `expected` thi contextOk = null (khong kiem tra duoc) - giao dien khong duoc bao xanh.
 */
export function checkAttestationCore(att, chainData, officialInfo, expected, envOfficial = "") {
  const recovered = verifyMessage(att.message, att.signature);
  const signatureOk = recovered.toLowerCase() === String(att.signer).toLowerCase();
  const official = (officialInfo ? officialInfo.address : envOfficial || "").trim();
  const officialSource = officialInfo ? officialInfo.source : official ? "env" : "none";
  const officialOk = official ? recovered.toLowerCase() === official.toLowerCase() : null;
  const statusText = Number(chainData.status) === 1 ? "Valid" : Number(chainData.status) === 2 ? "Revoked" : "Unknown";
  const lines = att.message.split("\n");
  const has = (l) => lines.includes(l);
  const dataOk =
    has(`fileHash:${String(chainData.fileHash).toLowerCase()}`) &&
    has(`cid:${chainData.cid}`) &&
    has(`issuer:${String(chainData.issuer).toLowerCase()}`) &&
    has(`status:${statusText}`);
  let contextOk = null;
  if (expected) {
    contextOk =
      lines.length === 9 &&
      lines[0] === "DIPLOMA-ATTESTATION v1" &&
      has(`diplomaId:${String(expected.diplomaId).toLowerCase()}`) &&
      has(`contract:${String(expected.contract).toLowerCase()}`) &&
      has(`chain:${expected.chainId}`);
  }
  return { recovered, signatureOk, officialOk, officialSource, dataOk, contextOk, official };
}
