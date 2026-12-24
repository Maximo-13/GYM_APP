import { describe, expect, it } from 'vitest';

import { periodoLocal } from './periodo';

describe('período de progreso', () => {
  it('convierte el final inclusivo del formulario en una medianoche local exclusiva', () => {
    expect(periodoLocal('2026-11-01', '2026-11-01')).toEqual({
      desde: new Date(2026, 10, 1).toISOString(),
      hasta: new Date(2026, 10, 2).toISOString(),
    });
  });

  it('rechaza fechas imposibles, invertidas o fuera del límite', () => {
    expect(periodoLocal('2026-02-30', '2026-03-01')).toBeNull();
    expect(periodoLocal('', '2026-03-01')).toBeNull();
    expect(periodoLocal('2026-03-02', '2026-03-01')).toBeNull();
    expect(periodoLocal('2025-01-01', '2026-03-01')).toBeNull();
  });
});
