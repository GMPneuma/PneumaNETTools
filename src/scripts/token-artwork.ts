export function isTokenVideo(src:string) {
  return /\.(?:webm|mp4|m4v|ogg|ogv|mov)$/i.test(src.split(/[?#]/,1)[0]!);
}

export function tokenArtwork(src:string, className="", label="") {
  const media = document.createElement(isTokenVideo(src) ? "video" : "img");
  media.className = className;
  if (media instanceof HTMLVideoElement) {
    media.muted = true;
    media.loop = true;
    media.playsInline = true;
    media.autoplay = true;
    if (label) media.setAttribute("aria-label",label);
    else media.setAttribute("aria-hidden","true");
  } else media.alt = label;
  media.src = src;
  return media;
}
