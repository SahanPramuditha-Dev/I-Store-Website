import { useState } from "react";
import { API_BASE_URL } from "../../lib/api";

export default function ProductImage({ imageUrl, className, fallback }) {
  const value = imageUrl?.trim();
  const src = value?.startsWith("/") && !value.startsWith("//")
    ? `${API_BASE_URL.replace(/\/$/, "")}${value}`
    : value;

  return src ? <Image key={src} src={src} className={className} fallback={fallback} /> : fallback;
}

function Image({ src, className, fallback }) {
  const [failed, setFailed] = useState(false);
  return failed ? fallback : (
    <img src={src} alt="" loading="lazy" decoding="async" className={className} onError={() => setFailed(true)} />
  );
}
