import type { ImageAsset } from "../state/types";
import { uid } from "./id";

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47];
const JPG_SIG = [0xff, 0xd8, 0xff];

function startsWith(bytes: Uint8Array, sig: number[]) {
  return sig.every((b, i) => bytes[i] === b);
}

async function decodeSize(blob: Blob): Promise<{ width: number; height: number; bitmap: ImageBitmap }> {
  const bitmap = await createImageBitmap(blob);
  return { width: bitmap.width, height: bitmap.height, bitmap };
}

/**
 * Prépare une image pour l'insertion : PNG et JPEG sont conservés tels quels, les autres
 * formats (WebP, GIF, BMP...) sont convertis en PNG pour pdf-lib.
 */
export async function imageAssetFromBytes(bytes: Uint8Array): Promise<ImageAsset> {
  const isPng = startsWith(bytes, PNG_SIG);
  const isJpg = startsWith(bytes, JPG_SIG);
  const blob = new Blob([bytes as BlobPart]);
  const { width, height, bitmap } = await decodeSize(blob);
  if (isPng || isJpg) {
    bitmap.close();
    return { id: uid("img-"), mime: isPng ? "image/png" : "image/jpeg", bytes, width, height };
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const png = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG"))), "image/png"),
  );
  return { id: uid("img-"), mime: "image/png", bytes: new Uint8Array(await png.arrayBuffer()), width, height };
}

const urlCache = new Map<string, string>();

/** URL blob mise en cache pour afficher une image de l'onglet. */
export function assetUrl(asset: ImageAsset): string {
  let url = urlCache.get(asset.id);
  if (!url) {
    url = URL.createObjectURL(new Blob([asset.bytes as BlobPart], { type: asset.mime }));
    urlCache.set(asset.id, url);
  }
  return url;
}
