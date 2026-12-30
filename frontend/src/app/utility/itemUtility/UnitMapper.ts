import { Unit, UnitDTO, UnitType } from '@models/unit.model';

function normalizeUnitType(raw: string): UnitType {
  switch ((raw || '').toLowerCase()) {
    case 'weight':
      return UnitType.Weight;
    case 'volume':
      return UnitType.Volume;
    case 'count':
      return UnitType.Count;
    default:
      return raw as UnitType;
  }
}

export function mapUnitDTOToUnit(dto: UnitDTO): Unit {
  return {
    id: dto.id,
    name: dto.name,
    shortName: dto.shortName,
    type: normalizeUnitType(dto.type),
    toBaseFactor: dto.toBaseFactor,
  };
}
