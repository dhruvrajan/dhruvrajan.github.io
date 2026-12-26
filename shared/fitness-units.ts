/** Weight / distance normalization for PR comparisons. */

const LB_PER_KG = 2.2046226218;
const M_PER_MI = 1609.344;
const M_PER_KM = 1000;

export type WeightUnit = 'lb' | 'kg';
export type DistanceUnit = 'mi' | 'km' | 'm';

export function toLb(weight: number, unit: WeightUnit | null | undefined): number | null {
  if (!Number.isFinite(weight)) return null;
  if (unit === 'kg') return weight * LB_PER_KG;
  if (unit === 'lb' || !unit) return weight;
  return null;
}

export function fromLb(weightLb: number, unit: WeightUnit): number {
  if (unit === 'kg') return weightLb / LB_PER_KG;
  return weightLb;
}

export function toMeters(
  distance: number,
  unit: DistanceUnit | null | undefined,
): number | null {
  if (!Number.isFinite(distance)) return null;
  if (unit === 'mi') return distance * M_PER_MI;
  if (unit === 'km') return distance * M_PER_KM;
  if (unit === 'm' || !unit) return distance;
  return null;
}

export function preferWeightUnit(
  preferred: WeightUnit | null | undefined,
): WeightUnit {
  return preferred === 'kg' ? 'kg' : 'lb';
}
