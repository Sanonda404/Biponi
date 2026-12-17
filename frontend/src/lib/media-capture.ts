/**
 * Browser-only helpers for media: a video's poster image and length, made on the device so the
 * server never has to decode video (no heavy processing inside an API request).
 */

/** The length of an audio or video file in seconds, or null if the browser cannot tell. */
export function mediaDuration(blob: Blob, kind: "audio" | "video"): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const element = document.createElement(kind);
    let settled = false;
    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      element.removeAttribute("src");
      resolve(value);
    };
    element.preload = "metadata";
    element.onloadedmetadata = () => {
      // Chrome reports Infinity for fresh MediaRecorder WebM files until it seeks to the end.
      if (element.duration === Infinity) {
        element.ontimeupdate = () => {
          element.ontimeupdate = null;
          finish(Number.isFinite(element.duration) ? element.duration : null);
        };
        element.currentTime = 1e7;
        return;
      }
      finish(Number.isFinite(element.duration) ? element.duration : null);
    };
    element.onerror = () => finish(null);
    setTimeout(() => finish(null), 8000);
    element.src = url;
  });
}

/** A JPEG poster from a frame near the start of a video, and the video's length. */
export function videoPoster(file: Blob): Promise<{ poster: Blob | null; duration: number | null }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let settled = false;
    const finish = (poster: Blob | null) => {
      if (settled) return;
      settled = true;
      const duration = Number.isFinite(video.duration) ? video.duration : null;
      URL.revokeObjectURL(url);
      video.removeAttribute("src");
      resolve({ poster, duration });
    };
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      video.currentTime = Math.min(1, (Number.isFinite(video.duration) ? video.duration : 2) / 4);
    };
    video.onseeked = () => {
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!width || !height) return finish(null);
      const scale = Math.min(1, 960 / Math.max(width, height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const context = canvas.getContext("2d");
      if (!context) return finish(null);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => finish(blob), "image/jpeg", 0.8);
    };
    video.onerror = () => finish(null);
    setTimeout(() => finish(null), 10000);
    video.src = url;
  });
}
