import { SaveBarcodeMappingDTO } from '../models/data-models/barcode.model.ts';

const BARCODE_PATTERN = /^[A-Za-z0-9-]{4,64}$/;

export function isValidBarcodeFormat(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  return BARCODE_PATTERN.test(raw.trim());
}

export function isValidSaveBarcodeMappingDTO(data: unknown): data is SaveBarcodeMappingDTO {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return false;
  }

  const body = data as Record<string, unknown>;
  if (!isValidBarcodeFormat(body.barcode)) {
    return false;
  }

  if (body.defaultQuantity !== undefined && body.defaultQuantity !== null) {
    if (
      typeof body.defaultQuantity !== 'number' ||
      !Number.isFinite(body.defaultQuantity) ||
      body.defaultQuantity <= 0
    ) {
      return false;
    }
  }

  if (body.defaultUnitId !== undefined && body.defaultUnitId !== null) {
    if (
      typeof body.defaultUnitId !== 'number' ||
      !Number.isInteger(body.defaultUnitId) ||
      body.defaultUnitId <= 0
    ) {
      return false;
    }
  }

  if (body.productName !== undefined && body.productName !== null) {
    if (typeof body.productName !== 'string' || body.productName.trim().length > 200) {
      return false;
    }
  }

  return true;
}
