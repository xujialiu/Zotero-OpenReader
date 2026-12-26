/** A settings value only. Provider requests always carry a concrete Model ID. */
export const ALL_MODELS = 'All models';

/** An empty Model field is the editable spelling of All models for Compatible. */
export function effectiveCompatibleModel(value: string): string {
  return value.trim() ? value : ALL_MODELS;
}

export interface ListedModel {
  id: string;
  name?: string;
  free?: boolean;
  speech?: boolean;
}

export function compareModels(a: ListedModel, b: ListedModel): number {
  return Number(b.free === true) - Number(a.free === true) ||
    (a.name ?? a.id).localeCompare(b.name ?? b.id, 'en') || a.id.localeCompare(b.id, 'en');
}

/** Missing, negative and malformed rates do not establish that speech is free. */
export function freePricing(pricing: unknown, required = ['prompt', 'completion']): boolean | undefined {
  if (!pricing || typeof pricing !== 'object' || !required.every(key => key in pricing)) return;
  const rates = Object.entries(pricing).filter(([key]) => key !== 'discount').map(([, value]) =>
    typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN);
  if (rates.some(rate => !Number.isFinite(rate) || rate < 0)) return;
  return rates.every(rate => rate === 0);
}
