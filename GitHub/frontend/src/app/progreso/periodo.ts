import type { Periodo } from './progreso.api';

export function fechaLocal(fecha: Date): string {
  const mes = String(fecha.getMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getDate()).padStart(2, '0');
  return `${fecha.getFullYear()}-${mes}-${dia}`;
}

/** Los dos días del formulario son inclusivos. En la API, el fin es exclusivo. */
export function periodoLocal(desde: string, hasta: string): Periodo | null {
  const inicio = new Date(`${desde}T00:00:00`);
  const ultimoDia = new Date(`${hasta}T00:00:00`);
  if (fechaLocal(inicio) !== desde || fechaLocal(ultimoDia) !== hasta || desde > hasta) return null;
  ultimoDia.setDate(ultimoDia.getDate() + 1);
  if (ultimoDia.getTime() - inicio.getTime() > 366 * 86_400_000) return null;
  return { desde: inicio.toISOString(), hasta: ultimoDia.toISOString() };
}
