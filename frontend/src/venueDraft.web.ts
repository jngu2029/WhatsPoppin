import type { ImagePickerAsset } from "expo-image-picker";

export type DraftPhoto = { file: File };

export function newSubmissionId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

async function openDrafts(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("whatspoppin-venue-drafts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function readDraft<T>(key: string): Promise<T | null> {
  const db = await openDrafts();
  try {
    return await new Promise<T | null>((resolve, reject) => {
      const request = db.transaction("drafts").objectStore("drafts").get(key);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export async function writeDraft<T>(key: string, value: T | null) {
  const db = await openDrafts();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("drafts", "readwrite");
      const store = transaction.objectStore("drafts");
      if (value === null) store.delete(key);
      else store.put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export async function keepPhoto(asset: ImagePickerAsset): Promise<DraftPhoto> {
  const file = asset.file;
  if (!file || !file.size || file.size > 10 * 1024 * 1024) {
    throw new Error("Choose a photo no larger than 10 MB.");
  }
  return { file };
}

export function previewPhoto(photo: DraftPhoto) {
  const uri = URL.createObjectURL(photo.file);
  return { uri, release: () => URL.revokeObjectURL(uri) };
}

export function hasPhoto(_photo: DraftPhoto) {
  // IndexedDB stores the file inside the draft record itself.
  return true;
}

export function appendPhoto(data: FormData, photo: DraftPhoto) {
  data.append("photo", photo.file, photo.file.name);
}

export function deleteDraftPhoto(_photo: DraftPhoto) {
  // IndexedDB drops the file when the draft record is replaced or removed.
}
