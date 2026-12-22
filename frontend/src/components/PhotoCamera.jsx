import { useEffect, useRef, useState } from "react";

export default function PhotoCamera({ onCapture, disabled }) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [photo, setPhoto] = useState(null);
  const [error, setError] = useState("");
  const video = useRef(null);

  useEffect(() => {
    if (!open || photo) return;
    let cancelled = false;
    let stream;
    setReady(false);
    setError("");
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        video.current.srcObject = stream;
        await video.current.play();
        if (!cancelled) setReady(true);
      } catch {
        stream?.getTracks().forEach((track) => track.stop());
        if (!cancelled) setError("Camera unavailable. Check camera permissions or select an existing photo.");
      }
    }
    start();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [open, photo]);

  function close() {
    setOpen(false);
    setPhoto(null);
  }

  function capture() {
    const { videoWidth, videoHeight } = video.current;
    if (!videoWidth || !videoHeight) return;
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1280 / Math.max(videoWidth, videoHeight));
    canvas.width = Math.max(1, Math.round(videoWidth * scale));
    canvas.height = Math.max(1, Math.round(videoHeight * scale));
    canvas.getContext("2d").drawImage(video.current, 0, 0, canvas.width, canvas.height);
    setPhoto(canvas.toDataURL("image/jpeg", 0.8));
  }

  const buttonClass = "btn btn-secondary btn-sm !normal-case";
  if (!open) return <button type="button" className={buttonClass} disabled={disabled} onClick={() => setOpen(true)}>Take photo</button>;

  return (
    <div className="w-full space-y-2 rounded-lg border border-token-border-subtle p-3">
      {photo ? (
        <img src={photo} alt="Captured photo preview" className="max-h-56 w-full rounded object-contain" />
      ) : (
        <video ref={video} muted playsInline aria-label="Camera preview" className={ready ? "max-h-56 w-full rounded object-contain" : "hidden"} />
      )}
      {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      {!photo && !ready && !error && <p role="status" className="text-sm">Waiting for camera access…</p>}
      <div className="flex flex-wrap gap-2">
        {photo ? (
          <>
            <button type="button" className={buttonClass} onClick={() => setPhoto(null)}>Retake</button>
            <button type="button" className="btn btn-primary btn-sm !normal-case" disabled={disabled} onClick={async () => {
              const blob = await (await fetch(photo)).blob();
              close();
              onCapture(new File([blob], "camera-photo.jpg", { type: blob.type }));
            }}>Use photo</button>
          </>
        ) : ready && <button type="button" className={buttonClass} onClick={capture}>Capture</button>}
        <button type="button" className={buttonClass} onClick={close}>Cancel camera</button>
      </div>
    </div>
  );
}
