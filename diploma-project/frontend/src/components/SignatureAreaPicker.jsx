import { useEffect, useRef, useState } from "react";
import { MousePointerClick } from "lucide-react";
import { renderPdfPage } from "../utils/pdfPreview";
import { INFO_FIELDS, loadInfo, saveInfo, cleanInfo } from "../utils/signatureInfo";
import {
  SIGNATURE_PRESETS,
  regionFromDrag,
  describeSelection,
  loadSelection,
  saveSelection,
} from "../utils/signatureRegion";

/**
 * Chọn vùng bấm của chữ ký số bằng cách KÉO CHUỘT trên bản xem trước của chính file PDF.
 * Vùng này trong suốt (không vẽ gì lên văn bằng); kéo đúng chỗ con dấu / chữ ký hiệu trưởng để người xem
 * bấm vào đó là hiện Signature Properties. Chữ ký có hiệu lực trên toàn bộ file bất kể vùng đặt ở đâu.
 */
export default function SignatureAreaPicker({ file, disabled, batch = false }) {
  const [selection, setSelection] = useState(loadSelection);
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(selection.page);
  const [draft, setDraft] = useState(selection);
  const [info, setInfo] = useState(loadInfo);
  const [state, setState] = useState({ loading: false, error: "", pages: 0 });
  const canvasRef = useRef(null);
  const overlayRef = useRef(null);
  const startRef = useRef(null);

  useEffect(() => {
    if (!open || !file || !canvasRef.current) return undefined;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: "" }));
    renderPdfPage(file, page, canvasRef.current, 600)
      .then(({ pages }) => !cancelled && setState({ loading: false, error: "", pages }))
      .catch(() => !cancelled && setState({ loading: false, error: "Không xem trước được file PDF này.", pages: 0 }));
    return () => {
      cancelled = true;
    };
  }, [open, file, page]);

  const openPicker = () => {
    setDraft(selection);
    setPage(selection.page);
    setOpen(true);
  };
  const confirm = () => {
    const next = { ...draft, page };
    saveSelection(next);
    saveInfo(info);
    setInfo(cleanInfo(info));
    setSelection(next);
    setOpen(false);
  };

  const pointAt = (e) => {
    const r = overlayRef.current.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const onDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    startRef.current = pointAt(e);
  };
  const onMove = (e) => {
    if (!startRef.current) return;
    const r = regionFromDrag(startRef.current, pointAt(e));
    if (r) setDraft({ ...r, page, preset: null });
  };
  const onUp = () => {
    startRef.current = null;
  };

  const pct = (v) => `${v * 100}%`;
  const label = { fontSize: "0.88rem" };

  return (
    <div style={{ margin: "0 0 14px 28px", fontSize: "0.88rem" }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <span>
          Vùng bấm chữ ký: <b>{describeSelection(selection)}</b>
          {Object.keys(info).length > 0 && <span style={{ opacity: 0.7 }}> · đã nhập lý do ký</span>}
        </span>
        <button
          type="button"
          className="outline-action"
          disabled={disabled || !file}
          title={file ? "Xem trước PDF, kéo chọn vùng và nhập lý do ký" : "Hãy chọn file PDF trước"}
          onClick={openPicker}
        >
          <MousePointerClick size={14} strokeWidth={2} /> Chọn vùng &amp; lý do ký
        </button>
      </div>
      {!file && <div style={{ opacity: 0.65, marginTop: 4 }}>Chọn file PDF trước để xem trước và kéo chọn vùng.</div>}
      {batch && file && (
        <div style={{ opacity: 0.65, marginTop: 4 }}>Vùng này áp dụng cho cả lô (xem trước bằng file PDF đầu tiên).</div>
      )}

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.55)", zIndex: 1000, overflow: "auto", padding: 16 }}
        >
          <div style={{ background: "#fff", maxWidth: 660, margin: "0 auto", borderRadius: 12, padding: 18, color: "#0f172a" }}>
            <h3 style={{ margin: "0 0 4px" }}>Vùng bấm &amp; lý do ký</h3>
            <p style={{ margin: "0 0 10px", opacity: 0.75, ...label }}>
              Kéo chuột trên văn bằng để vẽ khung đúng chỗ con dấu / chữ ký hiệu trưởng. Khung này trong suốt, không vẽ gì lên
              văn bằng; chữ ký có hiệu lực trên toàn bộ file.
            </p>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10, ...label }}>
              <span>Trang:</span>
              <select value={page} onChange={(e) => setPage(e.target.value)}>
                <option value="last">Trang cuối</option>
                <option value="first">Trang đầu</option>
              </select>
              <span style={{ marginLeft: 8 }}>Chọn nhanh:</span>
              {Object.entries(SIGNATURE_PRESETS).map(([k, p]) => (
                <button
                  key={k}
                  type="button"
                  className="outline-action"
                  onClick={() => setDraft({ x: p.x, y: p.y, w: p.w, h: p.h, page, preset: k })}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div style={{ position: "relative", width: "100%", maxWidth: 600, margin: "0 auto", border: "1px solid #cbd5e1" }}>
              <canvas ref={canvasRef} style={{ display: "block", width: "100%", height: "auto", background: "#f1f5f9" }} />
              <div
                ref={overlayRef}
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={onUp}
                style={{ position: "absolute", inset: 0, cursor: "crosshair", touchAction: "none" }}
              >
                <div
                  style={{
                    position: "absolute",
                    left: pct(draft.x),
                    top: pct(draft.y),
                    width: pct(draft.w),
                    height: pct(draft.h),
                    border: "2px dashed #2563eb",
                    background: "rgba(37,99,235,.15)",
                    pointerEvents: "none",
                    fontSize: 11,
                    color: "#1d4ed8",
                    padding: 2,
                  }}
                >
                  Vùng chữ ký
                </div>
              </div>
              {state.loading && (
                <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", background: "rgba(255,255,255,.7)" }}>
                  Đang tải bản xem trước…
                </div>
              )}
            </div>
            {state.error && <p style={{ color: "#b91c1c", ...label }}>{state.error}</p>}

            <h4 style={{ margin: "16px 0 4px" }}>Lý do ký (hiện trong Signature Properties)</h4>
            <p style={{ margin: "0 0 8px", opacity: 0.75, ...label }}>
              Để trống = dùng mặc định. Hệ thống tự bỏ dấu tiếng Việt khi ký. Tên người ký, nơi ký, liên hệ và thông tin trong{" "}
              <b>chứng thư</b> là cố định, đổi ở backend (file <code>.env</code>), không đổi theo từng lần ký.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 10 }}>
              {INFO_FIELDS.map((f) => (
                <label key={f.key} style={{ display: "grid", gap: 4, ...label }}>
                  {f.label}
                  <input
                    type="text"
                    maxLength={120}
                    placeholder={f.placeholder}
                    value={info[f.key] || ""}
                    onChange={(e) => setInfo({ ...info, [f.key]: e.target.value })}
                  />
                </label>
              ))}
            </div>

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 14 }}>
              <button type="button" className="outline-action" onClick={() => setOpen(false)}>
                Huỷ
              </button>
              <button type="button" className="outline-action" onClick={confirm} disabled={state.loading || !!state.error}>
                Dùng vùng này
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
