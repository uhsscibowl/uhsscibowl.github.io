// Image upload (spec §11): scale in the browser, PNG unless that exceeds 400 KB (then JPEG 85).
import { ApiErr, api } from "./api.js";

const MAX = 20 * 1024 * 1024;

export async function scaleImage(file, longSide) {
  if (file.size > MAX) throw new ApiErr(413, "too_large");
  const bmp = await createImageBitmap(file).catch(() => { throw new ApiErr(400, "bad_image"); });
  const k = Math.min(1, longSide / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k)), hgt = Math.max(1, Math.round(bmp.height * k));
  const c = document.createElement("canvas");
  c.width = w; c.height = hgt;
  c.getContext("2d").drawImage(bmp, 0, 0, w, hgt);
  let blob = await new Promise((r) => c.toBlob(r, "image/png"));
  if (blob.size > 400 * 1024) {
    const x = c.getContext("2d");
    // JPEG has no transparency: paint white behind
    const tmp = document.createElement("canvas");
    tmp.width = w; tmp.height = hgt;
    const t = tmp.getContext("2d");
    t.fillStyle = "#fff"; t.fillRect(0, 0, w, hgt); t.drawImage(c, 0, 0);
    void x;
    blob = await new Promise((r) => tmp.toBlob(r, "image/jpeg", 0.85));
  }
  return blob;
}

export async function uploadImage(file, longSide = 1920) {
  const blob = await scaleImage(file, longSide);
  const fd = new FormData();
  fd.append("file", blob, blob.type === "image/png" ? "image.png" : "image.jpg");
  return api.post("/api/images", fd);
}
