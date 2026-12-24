// Reading a QR code or a barcode from the camera or a picture. Phones that have the browser's own reader use it; the rest
// (iPhones, when checked 2026-12-16) load a small reader of our own, only when a scan screen is opened.
type Read = (src: CanvasImageSource, w: number, h: number) => Promise<string>;
const WANT = ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'data_matrix'];
let reader: Promise<Read> | null = null;

async function builtIn(): Promise<Read | null> {
  const D = (globalThis as any).BarcodeDetector; if (!D) return null;
  try { const has: string[] = await D.getSupportedFormats(); if (!['qr_code', 'code_128', 'ean_13'].every(f => has.includes(f))) return null; const d = new D({ formats: WANT.filter(f => has.includes(f)) }); return async src => (await d.detect(src))[0]?.rawValue ?? ''; } catch { return null; }
}
async function ours(): Promise<Read> {
  const z = await import('@zxing/library'), B = z.BarcodeFormat;
  const hints = new Map<any, any>([[z.DecodeHintType.POSSIBLE_FORMATS, [B.QR_CODE, B.CODE_128, B.CODE_39, B.EAN_13, B.EAN_8, B.UPC_A, B.UPC_E, B.ITF, B.DATA_MATRIX]], [z.DecodeHintType.TRY_HARDER, true]]);
  const r = new z.MultiFormatReader(); r.setHints(hints);
  const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true })!;
  return async (src, w, h) => {
    const k = Math.min(1, 1000 / Math.max(w, h)); cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k)); cx.drawImage(src, 0, 0, cv.width, cv.height);
    const px = cx.getImageData(0, 0, cv.width, cv.height).data, grey = new Uint8ClampedArray(cv.width * cv.height);
    for (let i = 0, j = 0; i < px.length; i += 4) grey[j++] = (px[i] * 77 + px[i + 1] * 151 + px[i + 2] * 28) >> 8;
    const lum = new z.RGBLuminanceSource(grey, cv.width, cv.height);
    for (const bin of [new z.HybridBinarizer(lum), new z.GlobalHistogramBinarizer(lum)]) { try { return r.decodeWithState(new z.BinaryBitmap(bin)).getText(); } catch { /* nothing in this one */ } finally { r.reset(); } }
    return '';
  };
}
export const barcodeReader = () => reader ??= builtIn().then(b => b ?? ours()).catch(e => { reader = null; throw e; });
/** A picture someone took of the label, for when the live camera is blocked. */
export async function readPicture(file: File) {
  const read = await barcodeReader(), url = URL.createObjectURL(file);
  try { const img = new Image(); img.src = url; await img.decode(); return await read(img, img.naturalWidth, img.naturalHeight); } finally { URL.revokeObjectURL(url); }
}
