// Downscale photos on the device before upload so they are small and fast.
const MAX = 900;

function drawToJpeg(source, width, height, { mirror = false, square = false } = {}) {
  let sx = 0;
  let sy = 0;
  let sw = width;
  let sh = height;
  if (square) {
    const s = Math.min(width, height);
    sx = (width - s) / 2;
    sy = (height - s) / 2;
    sw = sh = s;
  }
  const scale = Math.min(1, MAX / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  const g = canvas.getContext('2d');
  if (mirror) {
    g.translate(canvas.width, 0);
    g.scale(-1, 1);
  }
  g.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

export function fileToDataUrl(file, opts) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        resolve(drawToJpeg(img, img.naturalWidth, img.naturalHeight, opts));
      } catch (e) {
        reject(e);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read that image. Try another photo.'));
    };
    img.src = url;
  });
}

export function videoFrameToDataUrl(video, opts) {
  return drawToJpeg(video, video.videoWidth, video.videoHeight, opts);
}
