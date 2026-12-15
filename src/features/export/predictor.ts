/**
 * Prédicteurs PNG et TIFF des filtres FlateDecode et LZWDecode (ISO 32000, 7.4.4.4). pdf-lib
 * décompresse ces flux sans appliquer le prédicteur : il faut l'annuler après coup.
 */
import { PDFArray, PDFDict, PDFName, PDFNumber, type PDFStream } from "pdf-lib";

const int = (dict: PDFDict, key: string, fallback: number): number => {
  const v = dict.lookup(PDFName.of(key));
  return v instanceof PDFNumber ? v.asNumber() : fallback;
};

/** Paramètres du dernier filtre (celui qui produit les données finales). */
function lastParams(dict: PDFDict): PDFDict | null {
  const params = dict.lookup(PDFName.of("DecodeParms")) ?? dict.lookup(PDFName.of("DP"));
  if (params instanceof PDFDict) return params;
  if (params instanceof PDFArray && params.size() > 0) {
    const last = params.lookup(params.size() - 1);
    return last instanceof PDFDict ? last : null;
  }
  return null;
}

function undoPng(data: Uint8Array, rowBytes: number, bpp: number): Uint8Array {
  const rows = Math.ceil(data.length / (rowBytes + 1));
  const out = new Uint8Array(rows * rowBytes);
  let prev = new Uint8Array(rowBytes);
  for (let y = 0; y < rows; y++) {
    const at = y * (rowBytes + 1);
    const type = data[at];
    const src = data.subarray(at + 1, at + 1 + rowBytes);
    const row = out.subarray(y * rowBytes, (y + 1) * rowBytes);
    for (let i = 0; i < src.length; i++) {
      const left = i >= bpp ? row[i - bpp] : 0;
      const up = prev[i];
      const upLeft = i >= bpp ? prev[i - bpp] : 0;
      let predicted = 0;
      if (type === 1) predicted = left;
      else if (type === 2) predicted = up;
      else if (type === 3) predicted = (left + up) >> 1;
      else if (type === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      row[i] = src[i] + predicted;
    }
    prev = row;
  }
  return out;
}

function undoTiff(data: Uint8Array, rowBytes: number, colors: number, bpc: number): Uint8Array {
  const out = data.slice();
  for (let at = 0; at < out.length; at += rowBytes) {
    const row = out.subarray(at, at + rowBytes);
    if (bpc === 8) {
      for (let i = colors; i < row.length; i++) row[i] += row[i - colors];
    } else if (bpc === 16) {
      for (let i = 2 * colors; i + 1 < row.length; i += 2) {
        const v = ((row[i] << 8) | row[i + 1]) + ((row[i - 2 * colors] << 8) | row[i + 1 - 2 * colors]);
        row[i] = v >> 8;
        row[i + 1] = v;
      }
    } else {
      throw new Error(`Prédicteur TIFF sur ${bpc} bits non pris en charge`);
    }
  }
  return out;
}

/** Annule le prédicteur d'un flux déjà décompressé. */
export function undoPredictor(stream: PDFStream, data: Uint8Array): Uint8Array {
  const params = lastParams(stream.dict);
  const predictor = params ? int(params, "Predictor", 1) : 1;
  if (!params || predictor <= 1) return data;
  const colors = int(params, "Colors", 1);
  const bpc = int(params, "BitsPerComponent", 8);
  const columns = int(params, "Columns", 1);
  const rowBytes = Math.ceil((colors * bpc * columns) / 8);
  if (predictor === 2) return undoTiff(data, rowBytes, colors, bpc);
  return undoPng(data, rowBytes, Math.max(1, Math.ceil((colors * bpc) / 8)));
}
