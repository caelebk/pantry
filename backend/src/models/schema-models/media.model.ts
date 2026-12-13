export interface MediaAssetRow {
  id: string;
  kitchen_id: string;
  storage_key: string;
  mime_type: string;
  byte_size: number;
  width: number | null;
  height: number | null;
  created_by: string | null;
  created_at: string;
}
