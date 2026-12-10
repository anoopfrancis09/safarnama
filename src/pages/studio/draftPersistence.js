import { authenticatedFetch } from "../../auth.js";

export const draftKey = (id) => `safarnama:studio-draft:${id}`;

export function readLocalDraft(id) {
  try { return JSON.parse(localStorage.getItem(draftKey(id)) || "null"); }
  catch { return null; }
}

export function serializableDraft(draft) {
  return JSON.parse(JSON.stringify(draft, (key, value) => {
    if (["file", "localSrc"].includes(key)) return undefined;
    if (typeof value === "string" && value.startsWith("blob:")) return "";
    return value;
  }));
}

export async function loadDraft(id, apiUrl) {
  const local = readLocalDraft(id);
  try {
    const response = await authenticatedFetch(apiUrl(`/api/design-draft?id=${encodeURIComponent(id)}`), { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) {
      const error = new Error(data.error || "Could not load the saved design.");
      error.status = response.status;
      throw error;
    }
    const remote = data.draft;
    return local && (!remote || Date.parse(local.modifiedAt || local.savedAt) > Date.parse(remote.modifiedAt || remote.savedAt)) ? local : remote;
  } catch (error) {
    if (local && error.status !== 401 && error.status !== 403) return local;
    throw error; // Never overwrite a cloud draft we could not read.
  }
}

// One request at a time; edits during a save replace the pending snapshot.
export function createDraftSaver(id, apiUrl, onStatus) {
  let pending = null;
  let running = false;
  let latest = null;
  let localError = "";
  async function flush() {
    if (running || !pending) return;
    running = true;
    while (pending) {
      const draft = pending;
      pending = null;
      onStatus({ state: "saving", localError });
      try {
        const response = await authenticatedFetch(apiUrl(`/api/design-draft?id=${encodeURIComponent(id)}`), {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ draft }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not save the design.");
        if (!pending) onStatus({ state: "saved", savedAt: data.savedAt, localError });
      } catch (error) {
        // Preserve the newest pending edit for retry rather than reporting a false save.
        pending = pending || latest;
        onStatus({ state: "error", error: error.message, localError });
        break;
      }
    }
    running = false;
  }
  return {
    save(draft) {
      latest = serializableDraft(draft);
      localError = "";
      try { localStorage.setItem(draftKey(id), JSON.stringify(latest)); }
      catch { localError = "Local recovery copy could not be saved."; }
      pending = latest;
      void flush();
    },
    retry: flush,
  };
}

export async function refreshDraftPhotos(draft, apiUrl) {
  if (!draft) return draft;
  const urls = new Map();
  const refresh = async (photo) => {
    if (!photo?.storagePath) return photo;
    const key = `${photo.storageBucket || "album-photos"}/${photo.storagePath}`;
    if (!urls.has(key)) {
      const query = new URLSearchParams({ bucket: photo.storageBucket || "album-photos", path: photo.storagePath });
      urls.set(key, authenticatedFetch(apiUrl(`/api/photo-url?${query}`)).then(async (response) => {
        const data = await response.json();
        if (!response.ok || !data.signedUrl) throw new Error("Could not restore an uploaded photo.");
        return data.signedUrl;
      }));
    }
    return { ...photo, src: await urls.get(key), uploading: false, uploaded: true, uploadError: undefined };
  };
  return {
    ...draft,
    photoLibrary: await Promise.all((draft.photoLibrary || []).filter((photo) => photo.storagePath || photo.src).map(refresh)),
    spreads: await Promise.all(draft.spreads.map(async (spread) => ({ ...spread, items: await Promise.all((spread.items || []).map(refresh)) }))),
  };
}

