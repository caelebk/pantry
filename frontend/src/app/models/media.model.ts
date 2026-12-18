export type AllowedMediaMimeType = 'image/jpeg' | 'image/png' | 'image/webp';

export interface MediaUploadResult {
  id: string;
  url: string;
  mimeType: AllowedMediaMimeType | string;
  byteSize: number;
  width?: number | null;
  height?: number | null;
  createdAt: string;
}

export interface PhotoSelectionChange {
  photoId: string | null;
  photoUrl: string | null;
}
