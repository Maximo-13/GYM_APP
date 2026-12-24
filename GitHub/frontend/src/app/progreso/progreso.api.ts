import { Injectable, inject } from '@angular/core';

import { ApiService, ErrorApi } from '../core/api.service';
import { CuentaService } from '../core/cuenta.service';

export interface Periodo {
  desde: string;
  hasta: string;
}

export interface SerieHistorica {
  sesionId: string;
  sesionEjercicioId: string;
  serieId: string;
  inicio: string;
  fin: string | null;
  numero: number;
  pesoKg: number | null;
  repeticiones: number | null;
  rir: number | null;
  notas: string | null;
}

export interface Historial extends Periodo {
  ejercicioId: string;
  pagina: number;
  limite: number;
  hayMas: boolean;
  series: SerieHistorica[];
}

export interface VolumenMusculo {
  musculoId: string;
  nombre: string;
  seriesDirectas: number;
  seriesEfectivas: number;
  seriesDirectasConTonelaje: number;
  tonelajeDirectoKg: number;
}

export interface Volumen extends Periodo {
  totales: {
    seriesCompletadas: number;
    repeticionesTotales: number;
    seriesConTonelaje: number;
    tonelajeKg: number;
  };
  musculos: VolumenMusculo[];
}

export const RECUPERACIONES = { BUENA: 'Bien', REGULAR: 'Regular', MALA: 'Mal', NO_SE: 'No sé' } as const;
export const AJUSTES = { MANTENER: 'Mantener', SUBIR: 'Subir', BAJAR: 'Bajar', NO_SE: 'Aún no lo sé' } as const;

export interface Eleccion {
  recuperacion: keyof typeof RECUPERACIONES;
  ajuste: keyof typeof AJUSTES;
}

export interface Respuesta extends Eleccion {
  version: number;
  seriesDirectasAlResponder: number;
}

export interface Seguimiento extends Periodo {
  musculoId: string;
  musculo: string;
  seriesDirectas: number;
  flujo: 'PRINCIPIANTE' | 'INTERMEDIO_AVANZADO';
  preguntaRecuperacion: string;
  preguntaAjuste: string;
  respuesta: Respuesta | null;
}

@Injectable({ providedIn: 'root' })
export class ProgresoApi {
  private readonly api = inject(ApiService);
  private readonly cuenta = inject(CuentaService);

  volumen(periodo: Periodo): Promise<Volumen> {
    return this.enSesion((token) => this.api.get(`/api/progreso/volumen?${this.consulta(periodo)}`, token));
  }

  historial(ejercicio: string, periodo: Periodo, pagina: number): Promise<Historial> {
    const query = this.consulta(periodo);
    query.set('pagina', String(pagina));
    return this.enSesion((token) =>
      this.api.get(`/api/progreso/ejercicios/${encodeURIComponent(ejercicio)}/historial?${query}`, token),
    );
  }

  seguimiento(musculo: string, periodo: Periodo): Promise<Seguimiento> {
    return this.enSesion((token) => this.api.get(this.rutaRecuperacion(musculo, periodo), token));
  }

  guardar(musculo: string, periodo: Periodo, cuerpo: Eleccion & { version: number }): Promise<Seguimiento> {
    return this.enSesion((token) => this.api.put(this.rutaRecuperacion(musculo, periodo), cuerpo, token));
  }

  private async enSesion<T>(pedir: (token: string) => Promise<T>): Promise<T> {
    const sesion = await this.cuenta.contextoSync();
    if (!sesion) throw new ErrorApi(401, 'Vuelve a iniciar sesión.');
    const datos = await pedir(sesion.token);
    const actual = await this.cuenta.contextoSync();
    if (actual?.epoch !== sesion.epoch || actual.usuarioId !== sesion.usuarioId) {
      throw new ErrorApi(401, 'La cuenta activa cambió.');
    }
    return datos;
  }

  private rutaRecuperacion(musculo: string, periodo: Periodo): string {
    return `/api/recuperacion/${encodeURIComponent(musculo)}?${this.consulta(periodo)}`;
  }

  private consulta({ desde, hasta }: Periodo): URLSearchParams {
    return new URLSearchParams({ desde, hasta });
  }
}

export function mensajeProgreso(error: unknown): string {
  if (error instanceof ErrorApi) {
    if (error.status === 401) return 'Vuelve a iniciar sesión para consultar tus datos.';
    return error.message;
  }
  return 'No se pudo cargar la información. Inténtalo de nuevo.';
}
