// Envoi de fichiers : l'API (fonction Vercel) refuse les requêtes de plus de 4,5 Mo.
// Les photos sont donc réduites dans le navigateur avant l'envoi.

export const UPLOAD_LIMIT_BYTES = 4 * 1024 * 1024;
export const UPLOAD_LIMIT_LABEL = "4 Mo";

const COMPRESSIBLE = ["image/jpeg", "image/png", "image/webp"];

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("image illisible")); };
    img.src = url;
  });
}

/**
 * Réduit une photo (côté le plus long ≤ maxSide, JPEG). Les PDF et les petits fichiers
 * sont renvoyés tels quels, ainsi que toute image que le navigateur ne sait pas lire.
 */
export async function compressImage(file, { maxSide = 1600, quality = 0.82, skipBelow = 400 * 1024 } = {}) {
  if (!file || !COMPRESSIBLE.includes(file.type) || file.size <= skipBelow) return file;
  try {
    const img = await loadImage(file);
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; // fond blanc pour les PNG transparents
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob || blob.size >= file.size) return file;
    const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
    return new File([blob], name, { type: "image/jpeg", lastModified: Date.now() });
  } catch {
    return file;
  }
}

/** Prépare un fichier pour l'envoi ; renvoie { file } ou { error } si trop lourd. */
export async function prepareUpload(file) {
  const ready = await compressImage(file);
  if (ready.size > UPLOAD_LIMIT_BYTES) {
    return {
      error: ready.type === "application/pdf"
        ? `Ce PDF dépasse ${UPLOAD_LIMIT_LABEL}. Envoyez plutôt une capture d'écran du paiement.`
        : `Ce fichier dépasse ${UPLOAD_LIMIT_LABEL} même après réduction.`,
    };
  }
  return { file: ready };
}
