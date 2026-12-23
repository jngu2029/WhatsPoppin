import AsyncStorage from "@react-native-async-storage/async-storage";
import { File, Paths } from "expo-file-system";
import { randomUUID } from "expo-crypto";
import type { ImagePickerAsset } from "expo-image-picker";

export const newSubmissionId = randomUUID;

export type DraftPhoto = { uri: string; name: string; mimeType: string };

export async function readDraft<T>(key: string): Promise<T | null> {
  const value = await AsyncStorage.getItem(key);
  return value ? JSON.parse(value) : null;
}

export async function writeDraft<T>(key: string, value: T | null) {
  if (value === null) await AsyncStorage.removeItem(key);
  else await AsyncStorage.setItem(key, JSON.stringify(value));
}

export async function keepPhoto(asset: ImagePickerAsset): Promise<DraftPhoto> {
  const source = new File(asset.uri);
  if (!source.size || source.size > 10 * 1024 * 1024) {
    throw new Error("Choose a photo no larger than 10 MB.");
  }
  const extension = (asset.fileName ?? asset.uri).match(/\.(jpe?g|png|webp)$/i)?.[0] ?? ".jpg";
  const destination = new File(Paths.document, `venue-draft-${randomUUID()}${extension}`);
  source.copy(destination);
  return { uri: destination.uri, name: asset.fileName ?? destination.name, mimeType: asset.mimeType ?? "image/jpeg" };
}

export function previewPhoto(photo: DraftPhoto) {
  return { uri: photo.uri, release: () => {} };
}

export function hasPhoto(photo: DraftPhoto) {
  return new File(photo.uri).exists;
}

export function appendPhoto(data: FormData, photo: DraftPhoto) {
  data.append("photo", { uri: photo.uri, name: photo.name, type: photo.mimeType } as unknown as Blob);
}

export function deleteDraftPhoto(photo: DraftPhoto) {
  const file = new File(photo.uri);
  if (file.exists) file.delete();
}
