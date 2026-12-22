import { useEffect, useState } from "react";
import api from "../lib/api";
import PhotoCamera from "./PhotoCamera";

export default function RepairPhotos({ photos, onChange, repairId, readOnly = false }) {
  const [gallery, setGallery] = useState(null);
  const [stage, setStage] = useState("completion");
  const [draft, setDraft] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = repairId ? draft : photos;
  const update = repairId ? setDraft : onChange;
  useEffect(() => {
    if (!repairId) return;
    const controller = new AbortController();
    api.get(`/repairs/${repairId}/photos`, { signal: controller.signal })
      .then(({ data }) => setGallery(data))
      .catch(() => { if (!controller.signal.aborted) setError("Couldn’t load ticket photos."); });
    return () => controller.abort();
  }, [repairId]);

  async function addFiles(files) {
    if (!files.length) return;
    if (files.length + pending.length + (gallery?.[stage]?.length || 0) > 6 ||
        files.some((file) => !/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 1_000_000)) {
      setError("Choose up to six JPEG, PNG, or WebP photos per stage, up to 1 MB each.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const images = await Promise.all(files.map((file) => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ url: reader.result, caption: "", shared: false });
        reader.onerror = reject;
        reader.readAsDataURL(file);
      })));
      update((previous) => [...previous, ...images]);
    } catch {
      setError("Couldn’t read the selected photos.");
    } finally {
      setBusy(false);
    }
  }

  async function savePhotos() {
    setBusy(true);
    setError("");
    try {
      for (const photo of draft) {
        const { data } = await api.post(`/repairs/${repairId}/photos`, {
          photo_type: stage, photo_url: photo.url, caption: photo.caption, shared: photo.shared,
        });
        setGallery((previous) => ({ ...previous, [stage]: [...previous[stage], data.photo] }));
        setDraft((previous) => previous.slice(1));
      }
    } catch {
      setError("Couldn’t save the remaining photos. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-token-border-subtle p-3 md:col-span-2">
      <h3 className="text-sm font-semibold">Device photos</h3>
      {repairId && ["intake", "completion"].map((key) => (
        <div key={key}>
          <h4 className="mb-1 text-xs font-medium">{key === "intake" ? "At intake" : "After repair"}</h4>
          <div className="flex flex-wrap gap-2">
            {gallery?.[key]?.map((photo, index) => (
              <figure key={index} className="w-24">
                <img src={photo.url} alt={photo.caption || "Device condition"} className="h-20 w-full rounded-lg object-contain bg-surface-ground" />
                <figcaption className="break-words text-xs">{photo.caption}</figcaption>
              </figure>
            ))}
          </div>
        </div>
      ))}
      {repairId && gallery && !readOnly && (
        <label className="block text-xs">Photo stage
          <select className="ml-2 rounded border border-token-border-subtle bg-surface-input p-2" value={stage} disabled={busy || pending.length > 0} onChange={(event) => setStage(event.target.value)}>
            <option value="intake">At intake</option><option value="completion">After repair</option>
          </select>
        </label>
      )}
      {!readOnly && (!repairId || gallery) && <div className="flex flex-wrap gap-2">
        <label className="btn btn-secondary btn-sm relative cursor-pointer !normal-case focus-within:ring-2 focus-within:ring-indigo-500">
          Upload photos
          <input type="file" className="absolute inset-0 h-full w-full cursor-pointer opacity-0" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={(event) => {
            const files = Array.from(event.target.files || []);
            event.target.value = "";
            addFiles(files);
          }} />
        </label>
        <PhotoCamera disabled={busy} onCapture={(file) => addFiles([file])} />
      </div>}
      {pending.map((photo, index) => (
        <div key={index} className="flex flex-wrap items-center gap-2">
          <img src={photo.url} alt={`Device photo ${index + 1}`} className="size-16 rounded-lg object-cover" />
          <input aria-label={`Caption for photo ${index + 1}`} placeholder="Caption (optional)" maxLength={160} disabled={busy} className="min-w-0 flex-1 rounded border border-token-border-subtle bg-surface-input p-2 text-sm" value={photo.caption}
            onChange={(event) => { const caption = event.target.value; update((items) => items.map((item, i) => i === index ? { ...item, caption } : item)); }} />
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={photo.shared} disabled={busy}
            onChange={(event) => { const shared = event.target.checked; update((items) => items.map((item, i) => i === index ? { ...item, shared } : item)); }} /> Share on tracking page</label>
          <button type="button" className="text-xs underline" disabled={busy} onClick={() => update((items) => items.filter((_, i) => i !== index))}>Remove</button>
        </div>
      ))}
      {repairId && draft.length > 0 && <button type="button" className="btn btn-primary btn-sm !normal-case" disabled={busy} onClick={savePhotos}>{busy ? "Saving…" : "Save photos"}</button>}
      {error && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{error}</p>}
    </section>
  );
}
