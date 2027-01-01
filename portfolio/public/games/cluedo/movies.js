// The static host can reply to a Range request with the entire MP4.
// WebKit's movie controls then need a locally seekable source on iPad.
// Other players can stream the large fast-start file as it arrives.
export function localPlayback(video) {
  return 'webkitPresentationMode' in video || 'webkitSupportsFullscreen' in video ||
    window.navigator.vendor === 'Apple Computer, Inc.' || /^iP(ad|hone|od)/.test(window.navigator.platform);
}

export async function startMovie(video, src, signal, local = localPlayback(video)) {
  if (signal.aborted) return;
  if (local) {
    const response = await fetch(src, { signal, priority: 'high' });
    if (!response.ok) throw new Error('Movie unavailable');
    const file = await response.blob();
    // The next scene can already own this element when the download ends.
    if (signal.aborted) return;
    src = URL.createObjectURL(file);
  }
  video.muted = true;
  video.src = src;
  await video.play();
}

export function releaseMovie(video) {
  const src = video.getAttribute('src');
  if (!src) return;
  video.pause();
  video.removeAttribute('src');
  video.load();
  if (src.startsWith('blob:')) URL.revokeObjectURL(src);
}
