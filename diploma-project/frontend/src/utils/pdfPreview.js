// Ve 1 trang cua file PDF len <canvas> (pdf.js, nap khi can) de nguoi phat hanh keo chon vung chu ky.
export async function renderPdfPage(file, which, canvas, cssWidth) {
  const pdfjs = await import("pdfjs-dist/build/pdf.mjs");
  const { default: workerSrc } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data }).promise;
  try {
    const page = await pdf.getPage(which === "first" ? 1 : pdf.numPages);
    const base = page.getViewport({ scale: 1 }); // da tinh goc xoay cua trang
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const viewport = page.getViewport({ scale: (cssWidth / base.width) * dpr });
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
    return { pages: pdf.numPages };
  } finally {
    pdf.destroy();
  }
}
