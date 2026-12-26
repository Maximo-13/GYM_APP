import { Injectable, inject, signal } from '@angular/core';
import type { capSQLiteSet } from '@capacitor-community/sqlite';

import { ApiService, ErrorApi } from './api.service';
import { CuentaService } from './cuenta.service';
import { DatabaseService } from './db/database.service';
import { ahora, nuevoId } from './db/util';
import { PerfilService } from './perfil.service';

export interface ValorColumnaRemoto {
  columnaId: string;
  valorNumero: number | null;
  valorTexto: string | null;
}

export interface SerieRemota {
  id: string;
  numero: number;
  pesoKg: number | null;
  repeticiones: number | null;
  rir: number | null;
  completada: boolean;
  notas: string | null;
  valoresColumnas?: ValorColumnaRemoto[] | null;
}

export interface EjercicioRemoto {
  id: string;
  ejercicioId: string;
  notas: string | null;
  series: SerieRemota[];
}

export interface DatosSesionRemota {
  version: number;
  rutinaId: string | null;
  inicio: string;
  fin: string | null;
  energia: number | null;
  estres: number | null;
  alimentacion: number | null;
  notas: string | null;
  ejercicios: EjercicioRemoto[];
}

export interface SesionRemota {
  id: string;
  eliminada: boolean;
  datos: DatosSesionRemota;
}

export interface PaginaSesiones {
  sesiones: SesionRemota[];
  siguienteCursor: string | null;
}

export type EstadoSyncSesiones =
  'inactivo' | 'sincronizando' | 'ok' | 'sin_conexion' | 'sin_autorizacion' | 'conflicto' | 'error';

export interface ConflictoSesion {
  id: string;
  inicio: string;
  eliminadaLocal: boolean;
  eliminadaRemota: boolean;
  versionRemota: number;
  error: string | null;
}

export interface ResultadoSyncSesiones {
  estado: EstadoSyncSesiones;
  aplicadas: number;
  enviadas: number;
  conflictos: number;
  errores: number;
  mensaje?: string;
}

interface ContextoSync {
  usuarioId: string;
  token: string;
  epoch: number;
}

interface FilaSesionSync {
  id: string;
  usuario_id: string;
  rutina_id: string | null;
  inicio: string;
  fin: string | null;
  energia: number | null;
  estres: number | null;
  alimentacion: number | null;
  notas: string | null;
  version: number;
  sync_rev: number;
  sync_ok_rev: number;
  sync_operacion: 'PUT' | 'DELETE' | null;
  sync_conflicto_json: string | null;
  sync_error: string | null;
  deleted_at: string | null;
}

interface FilaEjercicioSync {
  id: string;
  sesion_id: string;
  ejercicio_id: string;
  orden: number;
  notas: string | null;
}

interface FilaSerieSync {
  id: string;
  sesion_ejercicio_id: string;
  numero: number;
  peso_kg: number | null;
  repeticiones: number | null;
  rir: number | null;
  completada: number;
  notas: string | null;
  sync_valores: number;
}

interface FilaValorColumnaSync {
  serie_id: string;
  columna_id: string;
  valor_numero: number | null;
  valor_texto: string | null;
}

const LIMITE_PAGINA = 50;
const MAX_PAGINAS = 1000;

/**
 * Sincronización offline-first de sesiones y series por cuenta con `/api/sesiones`.
 *
 * Sigue el contrato de `GitHub/SESIONES.md`: descarga paginada del historial,
 * PUT del entrenamiento completo con captura de la revisión local, reintentos
 * idempotentes con los mismos UUID y versión, y resolución explícita de 409.
 */
@Injectable({ providedIn: 'root' })
export class SesionesSyncService {
  private readonly api = inject(ApiService);
  private readonly cuenta = inject(CuentaService);
  private readonly db = inject(DatabaseService);
  private readonly perfil = inject(PerfilService);

  readonly estado = signal<EstadoSyncSesiones>('inactivo');
  readonly mensaje = signal<string | null>(null);
  readonly conflictos = signal(0);
  readonly pendientes = signal(0);

  private enCurso?: Promise<ResultadoSyncSesiones>;
  private epochEnCurso?: number;

  async sincronizar(): Promise<ResultadoSyncSesiones> {
    const ctx = await this.cuenta.contextoSync();
    if (!ctx) {
      this.estado.set('sin_autorizacion');
      return { estado: 'sin_autorizacion', aplicadas: 0, enviadas: 0, conflictos: 0, errores: 0 };
    }
    if (this.enCurso && this.epochEnCurso === ctx.epoch) {
      return this.enCurso;
    }

    this.epochEnCurso = ctx.epoch;
    this.enCurso = this.ejecutarSync(ctx).finally(() => {
      if (this.epochEnCurso === ctx.epoch) {
        this.enCurso = undefined;
        this.epochEnCurso = undefined;
      }
    });
    return this.enCurso;
  }

  async refrescarContadores(): Promise<void> {
    const usuarioId = this.perfil.perfil()?.id;
    if (!usuarioId) {
      this.pendientes.set(0);
      this.conflictos.set(0);
      return;
    }
    const [fila] = await this.db.consultar<{ pend: number; conf: number }>(
      `SELECT
          SUM(CASE WHEN sync_rev > sync_ok_rev AND sync_conflicto_json IS NULL THEN 1 ELSE 0 END) AS pend,
          SUM(CASE WHEN sync_conflicto_json IS NOT NULL THEN 1 ELSE 0 END) AS conf
         FROM sesion
        WHERE usuario_id = ?`,
      [usuarioId],
    );
    this.pendientes.set(Number(fila?.pend ?? 0));
    this.conflictos.set(Number(fila?.conf ?? 0));
  }

  async listarConflictos(): Promise<ConflictoSesion[]> {
    const usuarioId = this.perfil.perfil()?.id;
    if (!usuarioId) return [];
    const filas = await this.db.consultar<{
      id: string;
      inicio: string;
      deleted_at: string | null;
      sync_conflicto_json: string;
      sync_error: string | null;
    }>(
      `SELECT id, inicio, deleted_at, sync_conflicto_json, sync_error
         FROM sesion
        WHERE usuario_id = ? AND sync_conflicto_json IS NOT NULL
        ORDER BY inicio DESC`,
      [usuarioId],
    );
    return filas.map((f) => {
      const remota = JSON.parse(f.sync_conflicto_json) as SesionRemota;
      return {
        id: f.id,
        inicio: f.inicio,
        eliminadaLocal: !!f.deleted_at,
        eliminadaRemota: remota.eliminada,
        versionRemota: remota.datos.version,
        error: f.sync_error,
      };
    });
  }

  async aceptarRemota(sesionId: string): Promise<void> {
    const usuarioId = this.usuarioIdActual();
    const [fila] = await this.db.consultar<Pick<FilaSesionSync, 'sync_conflicto_json'>>(
      'SELECT sync_conflicto_json FROM sesion WHERE id = ? AND usuario_id = ?',
      [sesionId, usuarioId],
    );
    if (!fila?.sync_conflicto_json) return;
    await this.aplicarRemota(usuarioId, JSON.parse(fila.sync_conflicto_json) as SesionRemota, true);
    await this.refrescarContadores();
  }

  async sobrescribirConLocal(sesionId: string): Promise<void> {
    const usuarioId = this.usuarioIdActual();
    const [fila] = await this.db.consultar<Pick<FilaSesionSync, 'sync_conflicto_json' | 'deleted_at'>>(
      'SELECT sync_conflicto_json, deleted_at FROM sesion WHERE id = ? AND usuario_id = ?',
      [sesionId, usuarioId],
    );
    if (!fila?.sync_conflicto_json) return;
    const remota = JSON.parse(fila.sync_conflicto_json) as SesionRemota;
    const operacion: 'PUT' | 'DELETE' = fila.deleted_at ? 'DELETE' : 'PUT';
    if (remota.eliminada && operacion === 'PUT') {
      throw new Error('Esta sesión fue eliminada definitivamente en el servidor. Guarda una copia nueva.');
    }
    await this.db.ejecutar(
      `UPDATE sesion
          SET version = ?,
              sync_operacion = ?,
              sync_rev = CASE WHEN sync_rev > sync_ok_rev THEN sync_rev ELSE sync_ok_rev + 1 END,
              sync_conflicto_json = NULL,
              sync_error = NULL
        WHERE id = ? AND usuario_id = ?`,
      [remota.datos.version, operacion, sesionId, usuarioId],
    );
    await this.refrescarContadores();
  }

  async guardarCopiaLocal(sesionId: string): Promise<string> {
    const usuarioId = this.usuarioIdActual();
    const [fila] = await this.db.consultar<FilaSesionSync>(
      `SELECT id, usuario_id, rutina_id, inicio, fin, energia, estres, alimentacion, notas,
              version, sync_rev, sync_ok_rev, sync_operacion, sync_conflicto_json, sync_error, deleted_at
         FROM sesion
        WHERE id = ? AND usuario_id = ?`,
      [sesionId, usuarioId],
    );
    if (!fila?.sync_conflicto_json) {
      throw new Error('No hay conflicto pendiente para guardar una copia');
    }

    const remota = JSON.parse(fila.sync_conflicto_json) as SesionRemota;
    const ejercicios = await this.db.consultar<FilaEjercicioSync>(
      `SELECT id, sesion_id, ejercicio_id, orden, notas
         FROM sesion_ejercicio
        WHERE sesion_id = ? AND deleted_at IS NULL
        ORDER BY orden`,
      [sesionId],
    );
    const series = await this.db.consultar<FilaSerieSync>(
      `SELECT sr.id, sr.sesion_ejercicio_id, sr.numero, sr.peso_kg, sr.repeticiones, sr.rir, sr.completada, sr.notas,
              sr.sync_valores
         FROM serie sr JOIN sesion_ejercicio se ON se.id = sr.sesion_ejercicio_id
        WHERE se.sesion_id = ? AND sr.deleted_at IS NULL AND se.deleted_at IS NULL
        ORDER BY sr.numero`,
      [sesionId],
    );

    const t = ahora();
    const copiaId = nuevoId();
    const set: capSQLiteSet[] = [
      {
        statement: `INSERT INTO sesion (
                      id, usuario_id, rutina_id, inicio, fin, energia, estres, alimentacion, notas,
                      version, sync_rev, sync_ok_rev, sync_operacion, sync_conflicto_json, sync_error,
                      created_at, updated_at, deleted_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 0, 'PUT', NULL, NULL, ?, ?, NULL)`,
        values: [
          copiaId,
          usuarioId,
          fila.rutina_id,
          fila.inicio,
          fila.fin,
          fila.energia,
          fila.estres,
          fila.alimentacion,
          fila.notas,
          t,
          t,
        ],
      },
    ];
    for (const e of ejercicios) {
      const nuevoEjId = nuevoId();
      set.push({
        statement: `INSERT INTO sesion_ejercicio
                      (id, sesion_id, ejercicio_id, orden, notas, created_at, updated_at, deleted_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
        values: [nuevoEjId, copiaId, e.ejercicio_id, e.orden, e.notas, t, t],
      });
      for (const sr of series.filter((s) => s.sesion_ejercicio_id === e.id)) {
        const copiaSerieId = nuevoId();
        set.push({
          statement: `INSERT INTO serie
                        (id, sesion_ejercicio_id, numero, peso_kg, repeticiones, rir, completada, notas,
                         sync_valores, created_at, updated_at, deleted_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)`,
          values: [
            copiaSerieId,
            nuevoEjId,
            sr.numero,
            sr.peso_kg,
            sr.repeticiones,
            sr.rir,
            sr.completada,
            sr.notas,
            t,
            t,
          ],
        });
        const valores = await this.db.consultar<FilaValorColumnaSync>(
          'SELECT serie_id, columna_id, valor_numero, valor_texto FROM valor_columna WHERE serie_id = ?',
          [sr.id],
        );
        for (const v of valores) {
          set.push({
            statement: `INSERT INTO valor_columna
                          (serie_id, columna_id, valor_numero, valor_texto, updated_at)
                        VALUES (?, ?, ?, ?, ?)`,
            values: [copiaSerieId, v.columna_id, v.valor_numero, v.valor_texto, t],
          });
        }
      }
    }

    await this.db.lote(set);
    await this.aplicarRemota(usuarioId, remota, true);
    await this.refrescarContadores();
    return copiaId;
  }

  private usuarioIdActual(): string {
    const id = this.perfil.perfil()?.id;
    if (!id) throw new Error('No hay perfil cargado');
    return id;
  }

  private async ejecutarSync(ctx: ContextoSync): Promise<ResultadoSyncSesiones> {
    this.estado.set('sincronizando');
    this.mensaje.set(null);
    let aplicadas = 0;
    let enviadas = 0;
    let conflictos = 0;
    let errores = 0;

    // 1. Descargar el historial paginado sin pisar cambios locales pendientes.
    let remotas: SesionRemota[];
    try {
      remotas = await this.descargarHistorial(ctx.token);
    } catch (e) {
      if (!this.cuenta.sesionCoincide(ctx)) {
        return { estado: 'sin_autorizacion', aplicadas, enviadas, conflictos, errores };
      }
      return this.manejarErrorGlobal(e, aplicadas, enviadas, conflictos, errores);
    }

    if (!this.cuenta.sesionCoincide(ctx)) {
      return { estado: 'sin_autorizacion', aplicadas, enviadas, conflictos, errores };
    }

    for (const r of remotas) {
      const resultado = await this.aplicarRemota(ctx.usuarioId, r, false);
      if (resultado === 'aplicada') aplicadas += 1;
      else if (resultado === 'error') errores += 1;
    }

    // 2. Enviar cambios locales pendientes (no en conflicto) con su versión confirmada.
    const pendientes = await this.db.consultar<FilaSesionSync>(
      `SELECT id, usuario_id, rutina_id, inicio, fin, energia, estres, alimentacion, notas,
              version, sync_rev, sync_ok_rev, sync_operacion, sync_conflicto_json, sync_error, deleted_at
         FROM sesion
        WHERE usuario_id = ?
          AND sync_rev > sync_ok_rev
          AND sync_conflicto_json IS NULL
          AND sync_operacion IS NOT NULL
        ORDER BY inicio`,
      [ctx.usuarioId],
    );

    const remotasPorId = new Set(remotas.map((sesion) => sesion.id));
    for (const fila of pendientes) {
      if (!this.cuenta.sesionCoincide(ctx)) {
        return { estado: 'sin_autorizacion', aplicadas, enviadas, conflictos, errores };
      }

      try {
        const ok =
          fila.sync_operacion === 'DELETE'
            ? await this.enviarBorrado(ctx, fila, remotasPorId.has(fila.id))
            : await this.enviarPut(ctx, fila);
        if (ok) enviadas += 1;
        else if (fila.sync_operacion !== 'DELETE' || fila.version > 0) errores += 1;
      } catch (e) {
        if (!this.cuenta.sesionCoincide(ctx)) {
          return { estado: 'sin_autorizacion', aplicadas, enviadas, conflictos, errores };
        }
        if (e instanceof ErrorApi && (e.status === 0 || e.status === 401)) {
          return this.manejarErrorGlobal(e, aplicadas, enviadas, conflictos, errores);
        }
        if (e instanceof ErrorApi && e.status === 409) {
          conflictos += 1;
          const corte = await this.registrarConflicto(ctx, fila.id, e.message);
          if (corte) return this.manejarErrorGlobal(corte, aplicadas, enviadas, conflictos, errores);
          continue;
        }
        errores += 1;
        const msg = e instanceof Error ? e.message : 'No se pudo sincronizar la sesión';
        await this.db.ejecutar('UPDATE sesion SET sync_error = ? WHERE id = ? AND usuario_id = ?', [
          msg,
          fila.id,
          ctx.usuarioId,
        ]);
      }
    }

    await this.refrescarContadores();
    const totalConflictos = this.conflictos();
    const estado: EstadoSyncSesiones = totalConflictos > 0 ? 'conflicto' : errores > 0 ? 'error' : 'ok';
    const mensaje =
      totalConflictos > 0
        ? 'Hay entrenamientos con cambios en conflicto. Revisa qué versión conservar.'
        : errores > 0
          ? 'Algunos entrenamientos no se pudieron sincronizar.'
          : null;
    this.estado.set(estado);
    this.mensaje.set(mensaje);
    return { estado, aplicadas, enviadas, conflictos: totalConflictos, errores, mensaje: mensaje ?? undefined };
  }

  private async descargarHistorial(token: string): Promise<SesionRemota[]> {
    const todas: SesionRemota[] = [];
    let cursor: string | null = null;
    for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
      const ruta: string =
        cursor === null
          ? `/api/sesiones?limite=${LIMITE_PAGINA}`
          : `/api/sesiones?cursor=${encodeURIComponent(cursor)}`;
      const res: PaginaSesiones = await this.api.get<PaginaSesiones>(ruta, token);
      if (!Array.isArray(res.sesiones) || !res.sesiones) {
        throw new Error('Respuesta de historial inesperada');
      }
      todas.push(...res.sesiones);
      cursor = res.siguienteCursor ?? null;
      if (!cursor) break;
    }
    return todas;
  }

  private async manejarErrorGlobal(
    e: unknown,
    aplicadas: number,
    enviadas: number,
    conflictos: number,
    errores: number,
  ): Promise<ResultadoSyncSesiones> {
    await this.refrescarContadores();
    if (e instanceof ErrorApi && e.status === 0) {
      this.estado.set('sin_conexion');
      this.mensaje.set(
        'Sin conexión. Tus entrenamientos quedan guardados en este teléfono y se enviarán al reconectar.',
      );
      return {
        estado: 'sin_conexion',
        aplicadas,
        enviadas,
        conflictos,
        errores,
        mensaje: this.mensaje() ?? undefined,
      };
    }
    if (e instanceof ErrorApi && e.status === 401) {
      this.estado.set('sin_autorizacion');
      this.mensaje.set('Tu sesión caducó. Vuelve a iniciar sesión para sincronizar tus entrenamientos.');
      return {
        estado: 'sin_autorizacion',
        aplicadas,
        enviadas,
        conflictos,
        errores,
        mensaje: this.mensaje() ?? undefined,
      };
    }
    const mensaje = e instanceof Error ? e.message : 'Error al sincronizar entrenamientos';
    this.estado.set('error');
    this.mensaje.set(mensaje);
    return { estado: 'error', aplicadas, enviadas, conflictos, errores: errores + 1, mensaje };
  }

  private async enviarPut(ctx: ContextoSync, fila: FilaSesionSync): Promise<boolean> {
    const revision = fila.sync_rev;
    const ejercicios = await this.db.consultar<FilaEjercicioSync>(
      `SELECT id, sesion_id, ejercicio_id, orden, notas
         FROM sesion_ejercicio
        WHERE sesion_id = ? AND deleted_at IS NULL
        ORDER BY orden`,
      [fila.id],
    );
    const series = await this.db.consultar<FilaSerieSync>(
      `SELECT sr.id, sr.sesion_ejercicio_id, sr.numero, sr.peso_kg, sr.repeticiones, sr.rir, sr.completada, sr.notas,
              sr.sync_valores
         FROM serie sr JOIN sesion_ejercicio se ON se.id = sr.sesion_ejercicio_id
        WHERE se.sesion_id = ? AND sr.deleted_at IS NULL AND se.deleted_at IS NULL
        ORDER BY sr.numero`,
      [fila.id],
    );
    const valores = await this.db.consultar<FilaValorColumnaSync>(
      `SELECT vc.serie_id, vc.columna_id, vc.valor_numero, vc.valor_texto
         FROM valor_columna vc
         JOIN serie sr ON sr.id = vc.serie_id
         JOIN sesion_ejercicio se ON se.id = sr.sesion_ejercicio_id
        WHERE se.sesion_id = ? AND sr.deleted_at IS NULL AND se.deleted_at IS NULL`,
      [fila.id],
    );

    const payload = {
      version: fila.version,
      rutinaId: fila.rutina_id,
      inicio: fila.inicio,
      fin: fila.fin,
      energia: fila.energia,
      estres: fila.estres,
      alimentacion: fila.alimentacion,
      notas: fila.notas,
      ejercicios: ejercicios.map((e) => ({
        id: e.id,
        ejercicioId: e.ejercicio_id,
        notas: e.notas,
        series: series
          .filter((s) => s.sesion_ejercicio_id === e.id)
          .map((s, i) => {
            const serie: Record<string, unknown> = {
              id: s.id,
              numero: i + 1,
              pesoKg: s.peso_kg === null ? null : Number(Number(s.peso_kg).toFixed(2)),
              repeticiones: s.repeticiones,
              rir: s.rir,
              completada: !!s.completada,
              notas: s.notas,
            };
            if (s.sync_valores === 1) {
              serie['valoresColumnas'] = valores
                .filter((v) => v.serie_id === s.id)
                .map((v) => ({
                  columnaId: v.columna_id,
                  valorNumero: v.valor_numero === null ? null : Number(Number(v.valor_numero).toFixed(2)),
                  valorTexto: v.valor_texto,
                }));
            }
            return serie;
          }),
      })),
    };

    const remota = await this.api.put<SesionRemota>(`/api/sesiones/${fila.id}`, payload, ctx.token);
    if (!this.cuenta.sesionCoincide(ctx)) return false;

    await this.db.lote([
      {
        statement: `UPDATE sesion
                       SET version = ?,
                           sync_ok_rev = CASE WHEN sync_rev = ? THEN ? ELSE sync_ok_rev END,
                           sync_operacion = CASE WHEN sync_rev = ? THEN NULL ELSE sync_operacion END,
                           sync_error = NULL,
                           sync_conflicto_json = NULL
                     WHERE id = ? AND usuario_id = ?`,
        values: [remota.datos.version, revision, revision, revision, fila.id, ctx.usuarioId],
      },
      {
        statement: `UPDATE serie SET sync_valores = 0
                     WHERE sync_valores = 1 AND sesion_ejercicio_id IN
                       (SELECT se.id FROM sesion_ejercicio se JOIN sesion s ON s.id = se.sesion_id
                         WHERE s.id = ? AND s.usuario_id = ? AND s.sync_rev = ? AND s.sync_ok_rev = ?)`,
        values: [fila.id, ctx.usuarioId, revision, revision],
      },
    ]);
    return true;
  }

  private async enviarBorrado(ctx: ContextoSync, fila: FilaSesionSync, existeRemota: boolean): Promise<boolean> {
    if (fila.version === 0 && !existeRemota) {
      await this.db.ejecutar(
        `UPDATE sesion
            SET sync_ok_rev = sync_rev, sync_operacion = NULL, sync_error = NULL, sync_conflicto_json = NULL
          WHERE id = ? AND usuario_id = ?`,
        [fila.id, ctx.usuarioId],
      );
      return false;
    }

    const revision = fila.sync_rev;
    // El alta pudo confirmarse como v1 aunque se perdiera su respuesta.
    const remota = await this.api.delete<SesionRemota>(
      `/api/sesiones/${fila.id}?version=${fila.version || 1}`,
      ctx.token,
    );
    if (!this.cuenta.sesionCoincide(ctx)) return false;

    const t = ahora();
    await this.db.ejecutar(
      `UPDATE sesion
          SET version = ?,
              deleted_at = COALESCE(deleted_at, ?),
              sync_ok_rev = CASE WHEN sync_rev = ? THEN ? ELSE sync_ok_rev END,
              sync_operacion = CASE WHEN sync_rev = ? THEN NULL ELSE sync_operacion END,
              sync_error = NULL,
              sync_conflicto_json = NULL
        WHERE id = ? AND usuario_id = ?`,
      [remota.datos.version, t, revision, revision, revision, fila.id, ctx.usuarioId],
    );
    return true;
  }

  private async registrarConflicto(
    ctx: ContextoSync,
    sesionId: string,
    mensajeError: string,
  ): Promise<ErrorApi | null> {
    try {
      const remota = await this.api.get<SesionRemota>(`/api/sesiones/${sesionId}`, ctx.token);
      if (!this.cuenta.sesionCoincide(ctx)) return null;
      await this.db.ejecutar(
        'UPDATE sesion SET sync_conflicto_json = ?, sync_error = ? WHERE id = ? AND usuario_id = ?',
        [JSON.stringify(remota), mensajeError, sesionId, ctx.usuarioId],
      );
      return null;
    } catch (e) {
      if (!this.cuenta.sesionCoincide(ctx)) return null;
      if (e instanceof ErrorApi && (e.status === 0 || e.status === 401)) return e;
      const msg = e instanceof Error ? e.message : mensajeError;
      await this.db.ejecutar('UPDATE sesion SET sync_error = ? WHERE id = ? AND usuario_id = ?', [
        msg,
        sesionId,
        ctx.usuarioId,
      ]);
      return null;
    }
  }

  private async aplicarRemota(
    usuarioId: string,
    remota: SesionRemota,
    forzar: boolean,
  ): Promise<'aplicada' | 'omitida' | 'error'> {
    const [local] = await this.db.consultar<
      Pick<FilaSesionSync, 'usuario_id' | 'sync_rev' | 'sync_ok_rev' | 'sync_conflicto_json'>
    >('SELECT usuario_id, sync_rev, sync_ok_rev, sync_conflicto_json FROM sesion WHERE id = ?', [remota.id]);
    if (local && local.usuario_id !== usuarioId) return 'omitida';
    if (!forzar && local && (local.sync_rev > local.sync_ok_rev || local.sync_conflicto_json)) return 'omitida';

    const datos = remota.datos;
    if (datos.rutinaId) {
      const [rutina] = await this.db.consultar<{ id: string }>(
        'SELECT id FROM rutina WHERE id = ? AND usuario_id = ?',
        [datos.rutinaId, usuarioId],
      );
      if (!rutina) return 'error';
    }
    const columnas = new Set<string>();
    for (const e of datos.ejercicios) {
      const [existeEj] = await this.db.consultar<{ id: string }>('SELECT id FROM ejercicio WHERE id = ?', [
        e.ejercicioId,
      ]);
      if (!existeEj) return 'error';
      const [otraFila] = await this.db.consultar<{ usuario_id: string }>(
        `SELECT s.usuario_id FROM sesion_ejercicio se JOIN sesion s ON s.id = se.sesion_id WHERE se.id = ?`,
        [e.id],
      );
      if (otraFila && otraFila.usuario_id !== usuarioId) return 'omitida';
      for (const serie of e.series) {
        for (const valor of serie.valoresColumnas ?? []) columnas.add(valor.columnaId);
      }
    }
    for (const columnaId of columnas) {
      const [existe] = await this.db.consultar<{ id: string }>(
        'SELECT id FROM columna_personalizada WHERE id = ? AND usuario_id = ?',
        [columnaId, usuarioId],
      );
      if (!existe) return 'error';
    }

    const t = ahora();
    const set: capSQLiteSet[] = [];
    if (remota.eliminada) {
      if (!local) {
        set.push({
          statement: `INSERT INTO sesion (
                        id, usuario_id, rutina_id, inicio, fin, energia, estres, alimentacion, notas,
                        version, sync_rev, sync_ok_rev, sync_operacion, sync_conflicto_json, sync_error,
                        created_at, updated_at, deleted_at
                      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, NULL, NULL, ?, ?, ?)`,
          values: [
            remota.id,
            usuarioId,
            datos.rutinaId,
            datos.inicio,
            datos.fin,
            datos.energia,
            datos.estres,
            datos.alimentacion,
            datos.notas,
            datos.version,
            t,
            t,
            t,
          ],
        });
      } else {
        set.push({
          statement: `UPDATE sesion
                         SET version = ?, fin = ?, energia = ?, estres = ?, alimentacion = ?, notas = ?,
                             deleted_at = COALESCE(deleted_at, ?), updated_at = ?,
                             sync_ok_rev = sync_rev, sync_operacion = NULL,
                             sync_conflicto_json = NULL, sync_error = NULL
                       WHERE id = ? AND usuario_id = ?`,
          values: [
            datos.version,
            datos.fin,
            datos.energia,
            datos.estres,
            datos.alimentacion,
            datos.notas,
            t,
            t,
            remota.id,
            usuarioId,
          ],
        });
      }
      set.push(
        {
          statement: `UPDATE sesion_ejercicio SET deleted_at = ?, updated_at = ?
                       WHERE sesion_id = ? AND deleted_at IS NULL`,
          values: [t, t, remota.id],
        },
        {
          statement: `UPDATE serie SET deleted_at = ?, sync_valores = 0, updated_at = ?
                       WHERE deleted_at IS NULL AND sesion_ejercicio_id IN
                         (SELECT id FROM sesion_ejercicio WHERE sesion_id = ?)`,
          values: [t, t, remota.id],
        },
      );
      await this.db.lote(set);
      return 'aplicada';
    }

    set.push({
      statement: `INSERT INTO sesion (
                    id, usuario_id, rutina_id, inicio, fin, energia, estres, alimentacion, notas,
                    version, sync_rev, sync_ok_rev, sync_operacion, sync_conflicto_json, sync_error,
                    created_at, updated_at, deleted_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, NULL, NULL, ?, ?, NULL)
                  ON CONFLICT (id) DO UPDATE SET
                    rutina_id = excluded.rutina_id,
                    inicio = excluded.inicio,
                    fin = excluded.fin,
                    energia = excluded.energia,
                    estres = excluded.estres,
                    alimentacion = excluded.alimentacion,
                    notas = excluded.notas,
                    version = excluded.version,
                    sync_ok_rev = sesion.sync_rev,
                    sync_operacion = NULL,
                    sync_conflicto_json = NULL,
                    sync_error = NULL,
                    updated_at = excluded.updated_at,
                    deleted_at = NULL
                  WHERE sesion.usuario_id = excluded.usuario_id`,
      values: [
        remota.id,
        usuarioId,
        datos.rutinaId,
        datos.inicio,
        datos.fin,
        datos.energia,
        datos.estres,
        datos.alimentacion,
        datos.notas,
        datos.version,
        t,
        t,
      ],
    });

    // Marca todo lo anterior como borrado y reincorpora las filas presentes en el servidor.
    set.push(
      {
        statement: `UPDATE sesion_ejercicio SET deleted_at = ?, updated_at = ?
                     WHERE sesion_id = ? AND deleted_at IS NULL`,
        values: [t, t, remota.id],
      },
      {
        statement: `UPDATE serie SET deleted_at = ?, sync_valores = 0, updated_at = ?
                     WHERE deleted_at IS NULL AND sesion_ejercicio_id IN
                       (SELECT id FROM sesion_ejercicio WHERE sesion_id = ?)`,
        values: [t, t, remota.id],
      },
    );

    datos.ejercicios.forEach((e, orden) => {
      set.push({
        statement: `INSERT INTO sesion_ejercicio
                      (id, sesion_id, ejercicio_id, orden, notas, created_at, updated_at, deleted_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
                    ON CONFLICT (id) DO UPDATE SET
                      sesion_id = excluded.sesion_id,
                      ejercicio_id = excluded.ejercicio_id,
                      orden = excluded.orden,
                      notas = excluded.notas,
                      updated_at = excluded.updated_at,
                      deleted_at = NULL
                    WHERE sesion_ejercicio.sesion_id = excluded.sesion_id`,
        values: [e.id, remota.id, e.ejercicioId, orden, e.notas ?? null, t, t],
      });
      e.series.forEach((sr) => {
        set.push({
          statement: `INSERT INTO serie
                        (id, sesion_ejercicio_id, numero, peso_kg, repeticiones, rir, completada, notas,
                         sync_valores, created_at, updated_at, deleted_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL)
                      ON CONFLICT (id) DO UPDATE SET
                        sesion_ejercicio_id = excluded.sesion_ejercicio_id,
                        numero = excluded.numero,
                        peso_kg = excluded.peso_kg,
                        repeticiones = excluded.repeticiones,
                        rir = excluded.rir,
                        completada = excluded.completada,
                        notas = excluded.notas,
                        sync_valores = 0,
                        updated_at = excluded.updated_at,
                        deleted_at = NULL
                      WHERE serie.sesion_ejercicio_id = excluded.sesion_ejercicio_id`,
          values: [
            sr.id,
            e.id,
            sr.numero,
            sr.pesoKg,
            sr.repeticiones,
            sr.rir,
            sr.completada ? 1 : 0,
            sr.notas ?? null,
            t,
            t,
          ],
        });
        if (Array.isArray(sr.valoresColumnas)) {
          set.push({
            statement: 'DELETE FROM valor_columna WHERE serie_id = ?',
            values: [sr.id],
          });
          for (const v of sr.valoresColumnas) {
            set.push({
              statement: `INSERT INTO valor_columna
                            (serie_id, columna_id, valor_numero, valor_texto, updated_at)
                          VALUES (?, ?, ?, ?, ?)`,
              values: [sr.id, v.columnaId, v.valorNumero ?? null, v.valorTexto ?? null, t],
            });
          }
        }
      });
    });

    await this.db.lote(set);
    return 'aplicada';
  }
}
