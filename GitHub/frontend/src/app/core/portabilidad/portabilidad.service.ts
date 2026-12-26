import { Injectable, inject } from '@angular/core';
import { Preferences } from '@capacitor/preferences';

import { ApiService, ErrorApi } from '../api.service';
import { CuentaService } from '../cuenta.service';
import { nuevoId } from '../db/util';

import { generarCsvDesdePaquete, generarXlsxDesdePaquete } from './conversor-tabular';
import { claveImportacionPendiente } from './preferencias';
import type { CatalogoPortabilidad, PaquetePortabilidad, ResultadoImportacion } from './tipos';

interface ImportacionPendiente {
  importacionId: string;
  paquete: PaquetePortabilidad;
  creadaEn: string;
}

type Contexto = NonNullable<Awaited<ReturnType<CuentaService['contextoSync']>>>;

/**
 * Cliente HTTP y reintento idempotente para importación/exportación (GitHub/PORTABILIDAD.md).
 *
 * - `GET /api/entrenamientos/exportacion`
 * - `PUT /api/entrenamientos/importaciones/{uuid}`
 *
 * Guarda por cuenta el paquete pendiente con su UUID de operación para poder reenviar
 * exactamente el mismo contenido si se pierde la respuesta de red.
 */
@Injectable({ providedIn: 'root' })
export class PortabilidadService {
  private readonly api = inject(ApiService);
  private readonly cuenta = inject(CuentaService);
  private importando = false;

  async cargarCatalogo(): Promise<CatalogoPortabilidad> {
    const res = await fetch('assets/catalogo.json');
    if (!res.ok) throw new Error('No se pudo cargar el catálogo de ejercicios.');
    const data = (await res.json()) as {
      musculos?: { id: string; nombre: string; codigo?: string }[];
      patrones?: { id: string; nombre: string; codigo?: string }[];
      ejercicios?: { id: string; nombre: string; musculo_id?: string | null; patron_articular_id?: string | null }[];
    };
    return {
      musculos: data.musculos ?? [],
      patrones: data.patrones ?? [],
      ejercicios: data.ejercicios ?? [],
    };
  }

  async exportarDesdeServidor(): Promise<PaquetePortabilidad> {
    const ctx = await this.cuenta.contextoSync();
    if (!ctx) throw new ErrorApi(401, 'Inicia sesión para exportar tus entrenamientos.');
    const paquete = await this.api.get<PaquetePortabilidad>('/api/entrenamientos/exportacion', ctx.token);
    if (!this.cuenta.sesionCoincide(ctx)) {
      throw new ErrorApi(401, 'La sesión cambió durante la exportación.');
    }
    return paquete;
  }

  async obtenerImportacionPendiente(): Promise<ImportacionPendiente | null> {
    const ctx = await this.cuenta.contextoSync();
    if (!ctx) return null;
    const pendiente = await this.leerPendiente(ctx);
    return this.cuenta.sesionCoincide(ctx) ? pendiente : null;
  }

  private async leerPendiente(ctx: Contexto): Promise<ImportacionPendiente | null> {
    const raw = (await Preferences.get({ key: claveImportacionPendiente(ctx.usuarioId) })).value;
    if (!raw) return null;
    try {
      return JSON.parse(raw) as ImportacionPendiente;
    } catch {
      return null;
    }
  }

  async descartarImportacionPendiente(): Promise<void> {
    const ctx = await this.cuenta.contextoSync();
    if (!ctx || this.importando) return;
    await Preferences.remove({ key: claveImportacionPendiente(ctx.usuarioId) });
  }

  /**
   * Envía un paquete JSON (`formato: 1`) al servidor con un UUID de operación estable.
   * Si ocurre un error de red (`status: 0`), conserva el paquete para reintento idempotente.
   */
  async importarEnServidor(
    paquete: PaquetePortabilidad,
    importacionIdOpcional?: string,
  ): Promise<ResultadoImportacion> {
    return this.conOperacion(async (ctx) => {
      if (await this.leerPendiente(ctx)) throw new Error('Reintenta o descarta primero la importación pendiente.');
      const pendiente = {
        importacionId: importacionIdOpcional ?? nuevoId(),
        paquete,
        creadaEn: new Date().toISOString(),
      };
      return this.enviar(ctx, pendiente);
    });
  }

  private async enviar(ctx: Contexto, pendiente: ImportacionPendiente): Promise<ResultadoImportacion> {
    const { importacionId, paquete } = pendiente;
    const clave = claveImportacionPendiente(ctx.usuarioId);
    if (!this.cuenta.sesionCoincide(ctx)) throw new ErrorApi(401, 'La cuenta activa cambió antes de la importación.');
    await Preferences.set({ key: clave, value: JSON.stringify(pendiente) });
    if (!this.cuenta.sesionCoincide(ctx)) throw new ErrorApi(401, 'La cuenta activa cambió antes de la importación.');

    try {
      const resultado = await this.api.put<ResultadoImportacion>(
        `/api/entrenamientos/importaciones/${importacionId}`,
        paquete,
        ctx.token,
      );
      if (!this.cuenta.sesionCoincide(ctx)) throw new ErrorApi(401, 'La cuenta activa cambió durante la importación.');
      await Preferences.remove({ key: clave });
      return resultado;
    } catch (e) {
      // Una respuesta ambigua (por ejemplo, 502) puede llegar después de confirmar la transacción.
      if (e instanceof ErrorApi && [400, 409].includes(e.status) && this.cuenta.sesionCoincide(ctx)) {
        await Preferences.remove({ key: clave });
      }
      throw e;
    }
  }

  /** Reintenta la importación pendiente usando exactamente el mismo UUID y paquete original. */
  async reintentarPendiente(): Promise<ResultadoImportacion> {
    return this.conOperacion(async (ctx) => {
      const pendiente = await this.leerPendiente(ctx);
      if (!pendiente) throw new Error('No hay ninguna importación pendiente.');
      return this.enviar(ctx, pendiente);
    });
  }

  private async conOperacion(
    ejecutar: (ctx: Contexto) => Promise<ResultadoImportacion>,
  ): Promise<ResultadoImportacion> {
    if (this.importando) throw new Error('Ya hay una importación en curso.');
    this.importando = true;
    try {
      const ctx = await this.cuenta.contextoSync();
      if (!ctx) throw new ErrorApi(401, 'Inicia sesión para importar entrenamientos.');
      return await ejecutar(ctx);
    } finally {
      this.importando = false;
    }
  }

  descargarArchivo(nombre: string, contenido: BlobPart, tipoMime: string): void {
    const blob = new Blob([contenido], { type: tipoMime });
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = nombre;
    enlace.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  descargarComoJson(paquete: PaquetePortabilidad, nombre = 'gymapp-entrenamientos.json'): void {
    this.descargarArchivo(nombre, JSON.stringify(paquete, null, 2), 'application/json;charset=utf-8');
  }

  descargarComoCsv(
    paquete: PaquetePortabilidad,
    catalogo?: CatalogoPortabilidad,
    nombre = 'gymapp-entrenamientos.csv',
  ): void {
    this.descargarArchivo(nombre, generarCsvDesdePaquete(paquete, catalogo), 'text/csv;charset=utf-8');
  }

  descargarComoXlsx(
    paquete: PaquetePortabilidad,
    catalogo?: CatalogoPortabilidad,
    nombre = 'gymapp-entrenamientos.xlsx',
  ): void {
    const bytes = generarXlsxDesdePaquete(paquete, catalogo);
    this.descargarArchivo(
      nombre,
      new Uint8Array(bytes),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  }
}
