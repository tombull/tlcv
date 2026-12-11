export interface PdfRenderResult {
  pdf: Uint8Array;
  pageCount: number;
}

export interface PdfRenderer {
  renderHtmlToPdf(html: string): Promise<PdfRenderResult>;
}
