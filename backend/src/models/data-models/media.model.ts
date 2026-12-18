export type AllowedMediaMimeType = 'image/jpeg' | 'image/png' | 'image/webp';

export interface MediaUploadResponseDTO {
  id: string;
  url: string;
  mimeType: AllowedMediaMimeType;
  byteSize: number;
  width?: number | null;
  height?: number | null;
  createdAt: string;
}

export interface MediaAssetFile {
  id: string;
  mimeType: string;
  byteSize: number;
  bytes: Uint8Array;
}
