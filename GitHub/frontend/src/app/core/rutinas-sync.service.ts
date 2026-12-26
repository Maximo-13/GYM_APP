import { Injectable, inject, signal } from '@angular/core';
import type { capSQLiteSet } from '@capacitor-community/sqlite';

import { ApiService, ErrorApi } from './api.service';
import { CuentaService } from './cuenta.service';
import { DatabaseService } from './db/database.service';
import { ahora, nuevoId } from './db/util';
import { PerfilService } from './perfil.service';

export interface RutinaEjercicioRemoto {
  id: string;
  ejercicioId: string;
  seriesObjetivo: number | null;
  notas: string | null;
}

export interface RutinaRemota {
  id: string;
  version: number;
  eliminada: boolean;
  nombre: string;
  diaSemana: number | null;
  orden: number;
  ejercicios: RutinaEjercicioRemoto[];
}

export type EstadoSyncRutinas =
  'inactivo' | 'sincronizando' | 'ok' | 'sin_conexion' | 'sin_autorizacion' | 'conflicto' | 'error';

export interface ConflictoRutina {
  id: string;
  nombre: string;
  eliminadaLocal: boolean;
  eliminadaRemota: boolean;
  nombreRemoto: string;
  versionRemota: number;
  error: string | null;
}

export interface ResultadoSyncRutinas {
  estado: EstadoSyncRutinas;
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

interface FilaRutinaSync {
  id: string;
  usuario_id: string;
  nombre: string;
  dia_semana: number | null;
  orden: number;
  version: number;
  sync_rev: number;
  sync_ok_rev: number;
  sync_operacion: 'PUT' | 'DELETE' | null;
  sync_conflicto_json: string | null;
  deleted_at: string | null;
}

interface FilaEjercicioSync {
  id: string;
  ejercicio_id: string;
  series_objetivo: number | null;
  notas: string | null;
}

/**
 * Sincronización offline-first de rutinas por cuenta con `/api/rutinas` (G4).
 *
 * Sigue el contrato de `GitHub/RUTINAS.md`:
 * - Descarga primero sin pisar cambios locales pendientes.
 * - Envía los pendientes con la versión confirmada local.
 * - Usa `sync_rev` / `sync_ok_rev` para no perder ediciones hechas durante el envío.
 * - Ante 409 conserva el borrador, guarda la versión remota y no reintenta a ciegas.
 * - Verifica que la sesión activa siga siendo la misma cuenta en cada paso.
 */
@Injectable({ providedIn: 'root' })
export class RutinasSyncService {
  private readonly api = inject(ApiService);
  private readonly cuenta = inject(CuentaService);
  private readonly db = inject(DatabaseService);
  private readonly perfil = inject(PerfilService);

  readonly estado = signal<EstadoSyncRutinas>('inactivo');
  readonly mensaje = signal<string | null>(null);
  readonly conflictos = signal(0);
  readonly pendientes = signal(0);

  private enCurso?: Promise<ResultadoSyncRutinas>;
  private epochEnCurso?: number;

  /** Sincroniza las rutinas de la cuenta activa; reutiliza la promesa si ya hay una en curso. */
  async sincronizar(): Promise<ResultadoSyncRutinas> {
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

  /** Actualiza los contadores locales de pendientes y conflictos de la cuenta actual. */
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
         FROM rutina
        WHERE usuario_id = ?`,
      [usuarioId],
    );
    this.pendientes.set(Number(fila?.pend ?? 0));
    this.conflictos.set(Number(fila?.conf ?? 0));
  }

  /** Lista los conflictos pendientes de la cuenta actual (incluidas rutinas borradas en local). */
  async listarConflictos(): Promise<ConflictoRutina[]> {
    const usuarioId = this.perfil.perfil()?.id;
    if (!usuarioId) return [];
    const filas = await this.db.consultar<{
      id: string;
      nombre: string;
      deleted_at: string | null;
      sync_conflicto_json: string;
      sync_error: string | null;
    }>(
      `SELECT id, nombre, deleted_at, sync_conflicto_json, sync_error
         FROM rutina
        WHERE usuario_id = ? AND sync_conflicto_json IS NOT NULL
        ORDER BY updated_at DESC`,
      [usuarioId],
    );
    return filas.map((f) => {
      const remota = JSON.parse(f.sync_conflicto_json) as RutinaRemota;
      return {
        id: f.id,
        nombre: f.nombre,
        eliminadaLocal: !!f.deleted_at,
        eliminadaRemota: !!remota.eliminada,
        nombreRemoto: remota.nombre,
        versionRemota: remota.version,
        error: f.sync_error,
      };
    });
  }

  /** Resolución de conflicto 1: descartar el borrador local y aplicar la versión del servidor. */
  async aceptarRemota(rutinaId: string): Promise<void> {
    const usuarioId = this.usuarioIdActual();
    const [fila] = await this.db.consultar<Pick<FilaRutinaSync, 'sync_conflicto_json'>>(
      'SELECT sync_conflicto_json FROM rutina WHERE id = ? AND usuario_id = ?',
      [rutinaId, usuarioId],
    );
    if (!fila?.sync_conflicto_json) return;
    const remota = JSON.parse(fila.sync_conflicto_json) as RutinaRemota;
    await this.aplicarRemota(usuarioId, remota, true);
    await this.refrescarContadores();
  }

  /** Resolución de conflicto 2: conservar el borrador local y reenviarlo con la versión remota actual. */
  async sobrescribirConLocal(rutinaId: string): Promise<void> {
    const usuarioId = this.usuarioIdActual();
    const [fila] = await this.db.consultar<Pick<FilaRutinaSync, 'sync_conflicto_json' | 'deleted_at'>>(
      'SELECT sync_conflicto_json, deleted_at FROM rutina WHERE id = ? AND usuario_id = ?',
      [rutinaId, usuarioId],
    );
    if (!fila?.sync_conflicto_json) return;
    const remota = JSON.parse(fila.sync_conflicto_json) as RutinaRemota;
    const operacion: 'PUT' | 'DELETE' = fila.deleted_at ? 'DELETE' : 'PUT';
    if (remota.eliminada && operacion === 'PUT') {
      throw new Error(
        'Esta rutina fue eliminada definitivamente en el servidor. Guarda una copia nueva o acepta la eliminación.',
      );
    }
    await this.db.ejecutar(
      `UPDATE rutina
          SET version = ?,
              sync_operacion = ?,
              sync_rev = CASE WHEN sync_rev > sync_ok_rev THEN sync_rev ELSE sync_ok_rev + 1 END,
              sync_conflicto_json = NULL,
              sync_error = NULL
        WHERE id = ? AND usuario_id = ?`,
      [remota.version, operacion, rutinaId, usuarioId],
    );
    await this.refrescarContadores();
  }

  /**
   * Resolución de conflicto 3: guardar el borrador local como una rutina nueva con UUID nuevos
   * y restaurar la versión del servidor en el UUID original.
   */
  async guardarCopiaLocal(rutinaId: string): Promise<string> {
    const usuarioId = this.usuarioIdActual();
    const [fila] = await this.db.consultar<FilaRutinaSync>(
      `SELECT id, usuario_id, nombre, dia_semana, orden, version, sync_rev, sync_ok_rev,
              sync_operacion, sync_conflicto_json, deleted_at
         FROM rutina
        WHERE id = ? AND usuario_id = ?`,
      [rutinaId, usuarioId],
    );
    if (!fila?.sync_conflicto_json) {
      throw new Error('No hay conflicto pendiente para guardar una copia');
    }

    const remota = JSON.parse(fila.sync_conflicto_json) as RutinaRemota;
    const ejerciciosLocales = await this.db.consultar<FilaEjercicioSync>(
      `SELECT id, ejercicio_id, series_objetivo, notas
         FROM rutina_ejercicio
        WHERE rutina_id = ? AND deleted_at IS NULL
        ORDER BY orden`,
      [rutinaId],
    );

    const t = ahora();
    const copiaId = nuevoId();
    const nombreCopia = this.nombreCopia(fila.nombre);
    const set: capSQLiteSet[] = [
      {
        statement: `INSERT INTO rutina (
                      id, usuario_id, nombre, dia_semana, orden,
                      version, sync_rev, sync_ok_rev, sync_operacion, sync_conflicto_json, sync_error,
                      created_at, updated_at, deleted_at
                    ) VALUES (?, ?, ?, ?, ?, 0, 1, 0, 'PUT', NULL, NULL, ?, ?, NULL)`,
        values: [copiaId, usuarioId, nombreCopia, fila.dia_semana, fila.orden, t, t],
      },
    ];
    ejerciciosLocales.forEach((e, orden) =>
      set.push({
        statement: `INSERT INTO rutina_ejercicio
                      (id, rutina_id, ejercicio_id, orden, series_objetivo, notas, created_at, updated_at, deleted_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        values: [nuevoId(), copiaId, e.ejercicio_id, orden, e.series_objetivo, e.notas, t, t],
      }),
    );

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

  private nombreCopia(nombre: string): string {
    const sufijo = ' (copia)';
    const base = nombre.trim().slice(0, 100 - sufijo.length);
    return `${base}${sufijo}`;
  }

  private async ejecutarSync(ctx: ContextoSync): Promise<ResultadoSyncRutinas> {
    this.estado.set('sincronizando');
    this.mensaje.set(null);
    let aplicadas = 0;
    let enviadas = 0;
    let conflictos = 0;
    let errores = 0;

    // 1. Descargar listado completo sin pisar cambios locales pendientes.
    let remotas: RutinaRemota[];
    try {
      remotas = await this.api.get<RutinaRemota[]>('/api/rutinas', ctx.token);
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

    // 2. Enviar cambios locales pendientes (no en conflicto) con su versión de partida.
    const pendientes = await this.db.consultar<FilaRutinaSync>(
      `SELECT id, usuario_id, nombre, dia_semana, orden, version, sync_rev, sync_ok_rev,
              sync_operacion, sync_conflicto_json, deleted_at
         FROM rutina
        WHERE usuario_id = ?
          AND sync_rev > sync_ok_rev
          AND sync_conflicto_json IS NULL
          AND sync_operacion IS NOT NULL
        ORDER BY updated_at`,
      [ctx.usuarioId],
    );

    const remotasPorId = new Set(remotas.map((rutina) => rutina.id));
    for (const fila of pendientes) {
      if (!this.cuenta.sesionCoincide(ctx)) {
        return { estado: 'sin_autorizacion', aplicadas, enviadas, conflictos, errores };
      }

      try {
        if (fila.sync_operacion === 'DELETE') {
          const ok = await this.enviarBorrado(ctx, fila, remotasPorId.has(fila.id));
          if (ok) enviadas += 1;
        } else {
          const ok = await this.enviarPut(ctx, fila);
          if (ok) enviadas += 1;
          else errores += 1;
        }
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
          if (corte) {
            return this.manejarErrorGlobal(corte, aplicadas, enviadas, conflictos, errores);
          }
          continue;
        }
        errores += 1;
        const msg = e instanceof Error ? e.message : 'No se pudo sincronizar la rutina';
        await this.db.ejecutar('UPDATE rutina SET sync_error = ? WHERE id = ? AND usuario_id = ?', [
          msg,
          fila.id,
          ctx.usuarioId,
        ]);
      }
    }

    await this.refrescarContadores();
    const totalConflictos = this.conflictos();
    const estado: EstadoSyncRutinas = totalConflictos > 0 ? 'conflicto' : errores > 0 ? 'error' : 'ok';
    const mensaje =
      totalConflictos > 0
        ? 'Hay rutinas con cambios en conflicto. Revisa qué versión conservar.'
        : errores > 0
          ? 'Algunas rutinas no se pudieron sincronizar.'
          : null;
    this.estado.set(estado);
    this.mensaje.set(mensaje);
    return { estado, aplicadas, enviadas, conflictos: totalConflictos, errores, mensaje: mensaje ?? undefined };
  }

  private async manejarErrorGlobal(
    e: unknown,
    aplicadas: number,
    enviadas: number,
    conflictos: number,
    errores: number,
  ): Promise<ResultadoSyncRutinas> {
    await this.refrescarContadores();
    if (e instanceof ErrorApi && e.status === 0) {
      this.estado.set('sin_conexion');
      this.mensaje.set('Sin conexión. Tus rutinas quedan guardadas en este teléfono y se enviarán al reconectar.');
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
      this.mensaje.set('Tu sesión caducó. Vuelve a iniciar sesión para sincronizar tus rutinas.');
      return {
        estado: 'sin_autorizacion',
        aplicadas,
        enviadas,
        conflictos,
        errores,
        mensaje: this.mensaje() ?? undefined,
      };
    }
    const mensaje = e instanceof Error ? e.message : 'Error al sincronizar rutinas';
    this.estado.set('error');
    this.mensaje.set(mensaje);
    return { estado: 'error', aplicadas, enviadas, conflictos, errores: errores + 1, mensaje };
  }

  private async enviarPut(ctx: ContextoSync, fila: FilaRutinaSync): Promise<boolean> {
    const ejercicios = await this.db.consultar<FilaEjercicioSync>(
      `SELECT id, ejercicio_id, series_objetivo, notas
         FROM rutina_ejercicio
        WHERE rutina_id = ? AND deleted_at IS NULL
        ORDER BY orden`,
      [fila.id],
    );
    if (ejercicios.length === 0) {
      await this.db.ejecutar('UPDATE rutina SET sync_error = ? WHERE id = ? AND usuario_id = ?', [
        'La rutina debe tener al menos un ejercicio.',
        fila.id,
        ctx.usuarioId,
      ]);
      return false;
    }

    const payload = {
      version: fila.version,
      nombre: fila.nombre,
      diaSemana: fila.dia_semana,
      orden: fila.orden,
      ejercicios: ejercicios.map((e) => ({
        id: e.id,
        ejercicioId: e.ejercicio_id,
        seriesObjetivo: e.series_objetivo,
        notas: e.notas,
      })),
    };

    const remota = await this.api.put<RutinaRemota>(`/api/rutinas/${fila.id}`, payload, ctx.token);
    if (!this.cuenta.sesionCoincide(ctx)) return false;

    // Solo limpia la marca pendiente si el usuario no siguió editando mientras se enviaba.
    await this.db.ejecutar(
      `UPDATE rutina
          SET version = ?,
              sync_ok_rev = CASE WHEN sync_rev = ? THEN ? ELSE sync_ok_rev END,
              sync_operacion = CASE WHEN sync_rev = ? THEN NULL ELSE sync_operacion END,
              sync_error = NULL,
              sync_conflicto_json = NULL
        WHERE id = ? AND usuario_id = ?`,
      [remota.version, fila.sync_rev, fila.sync_rev, fila.sync_rev, fila.id, ctx.usuarioId],
    );
    return true;
  }

  private async enviarBorrado(ctx: ContextoSync, fila: FilaRutinaSync, existeRemota: boolean): Promise<boolean> {
    if (fila.version === 0 && !existeRemota) {
      await this.db.ejecutar(
        `UPDATE rutina
            SET sync_ok_rev = sync_rev, sync_operacion = NULL, sync_error = NULL, sync_conflicto_json = NULL
          WHERE id = ? AND usuario_id = ?`,
        [fila.id, ctx.usuarioId],
      );
      return false;
    }

    // El alta pudo confirmarse como v1 aunque se perdiera su respuesta.
    const remota = await this.api.delete<RutinaRemota>(
      `/api/rutinas/${fila.id}?version=${fila.version || 1}`,
      ctx.token,
    );
    if (!this.cuenta.sesionCoincide(ctx)) return false;

    const t = ahora();
    await this.db.ejecutar(
      `UPDATE rutina
          SET version = ?,
              deleted_at = COALESCE(deleted_at, ?),
              sync_ok_rev = CASE WHEN sync_rev = ? THEN ? ELSE sync_ok_rev END,
              sync_operacion = CASE WHEN sync_rev = ? THEN NULL ELSE sync_operacion END,
              sync_error = NULL,
              sync_conflicto_json = NULL
        WHERE id = ? AND usuario_id = ?`,
      [remota.version, t, fila.sync_rev, fila.sync_rev, fila.sync_rev, fila.id, ctx.usuarioId],
    );
    return true;
  }

  private async registrarConflicto(
    ctx: ContextoSync,
    rutinaId: string,
    mensajeError: string,
  ): Promise<ErrorApi | null> {
    try {
      const remota = await this.api.get<RutinaRemota>(`/api/rutinas/${rutinaId}`, ctx.token);
      if (!this.cuenta.sesionCoincide(ctx)) return null;
      await this.db.ejecutar(
        'UPDATE rutina SET sync_conflicto_json = ?, sync_error = ? WHERE id = ? AND usuario_id = ?',
        [JSON.stringify(remota), mensajeError, rutinaId, ctx.usuarioId],
      );
      return null;
    } catch (e) {
      if (!this.cuenta.sesionCoincide(ctx)) return null;
      if (e instanceof ErrorApi && (e.status === 0 || e.status === 401)) {
        return e;
      }
      const msg = e instanceof Error ? e.message : mensajeError;
      await this.db.ejecutar('UPDATE rutina SET sync_error = ? WHERE id = ? AND usuario_id = ?', [
        msg,
        rutinaId,
        ctx.usuarioId,
      ]);
      return null;
    }
  }

  private async aplicarRemota(
    usuarioId: string,
    remota: RutinaRemota,
    forzar: boolean,
  ): Promise<'aplicada' | 'omitida' | 'error'> {
    const [local] = await this.db.consultar<Pick<FilaRutinaSync, 'usuario_id' | 'sync_rev' | 'sync_ok_rev'>>(
      'SELECT usuario_id, sync_rev, sync_ok_rev FROM rutina WHERE id = ?',
      [remota.id],
    );

    // Nunca mezclar ni sobrescribir datos de otra cuenta.
    if (local && local.usuario_id !== usuarioId) {
      return 'omitida';
    }
    // No pisar cambios locales pendientes durante una descarga normal.
    if (!forzar && local && local.sync_rev > local.sync_ok_rev) {
      return 'omitida';
    }

    const t = ahora();
    if (remota.eliminada) {
      if (!local) {
        await this.db.ejecutar(
          `INSERT INTO rutina (
             id, usuario_id, nombre, dia_semana, orden,
             version, sync_rev, sync_ok_rev, sync_operacion, sync_conflicto_json, sync_error,
             created_at, updated_at, deleted_at
           ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, NULL, NULL, NULL, ?, ?, ?)`,
          [remota.id, usuarioId, remota.nombre, remota.diaSemana, remota.orden, remota.version, t, t, t],
        );
      } else {
        await this.db.lote([
          {
            statement: `UPDATE rutina
                           SET version = ?,
                               deleted_at = COALESCE(deleted_at, ?),
                               updated_at = ?,
                               sync_ok_rev = sync_rev,
                               sync_operacion = NULL,
                               sync_conflicto_json = NULL,
                               sync_error = NULL
                         WHERE id = ? AND usuario_id = ?`,
            values: [remota.version, t, t, remota.id, usuarioId],
          },
          {
            statement: `UPDATE rutina_ejercicio
                           SET deleted_at = ?, updated_at = ?
                         WHERE rutina_id = ? AND deleted_at IS NULL`,
            values: [t, t, remota.id],
          },
        ]);
      }
      return 'aplicada';
    }

    // Verificar que los ejercicios existan localmente (evita violar FK con ejercicios propios aún no sincronizados).
    for (const e of remota.ejercicios) {
      const [existeEj] = await this.db.consultar<{ id: string }>('SELECT id FROM ejercicio WHERE id = ?', [
        e.ejercicioId,
      ]);
      if (!existeEj) {
        return 'error';
      }
      const [otraFila] = await this.db.consultar<{ usuario_id: string }>(
        `SELECT r.usuario_id
           FROM rutina_ejercicio re
           JOIN rutina r ON r.id = re.rutina_id
          WHERE re.id = ?`,
        [e.id],
      );
      if (otraFila && otraFila.usuario_id !== usuarioId) {
        return 'omitida';
      }
    }

    const ids = remota.ejercicios.map((e) => e.id);
    const set: capSQLiteSet[] = [
      {
        statement: `INSERT INTO rutina (
                      id, usuario_id, nombre, dia_semana, orden,
                      version, sync_rev, sync_ok_rev, sync_operacion, sync_conflicto_json, sync_error,
                      created_at, updated_at, deleted_at
                    ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, NULL, NULL, NULL, ?, ?, NULL)
                    ON CONFLICT (id) DO UPDATE SET
                      nombre = excluded.nombre,
                      dia_semana = excluded.dia_semana,
                      orden = excluded.orden,
                      version = excluded.version,
                      sync_ok_rev = rutina.sync_rev,
                      sync_operacion = NULL,
                      sync_conflicto_json = NULL,
                      sync_error = NULL,
                      updated_at = excluded.updated_at,
                      deleted_at = NULL
                    WHERE rutina.usuario_id = excluded.usuario_id`,
        values: [remota.id, usuarioId, remota.nombre, remota.diaSemana, remota.orden, remota.version, t, t],
      },
      {
        statement: `UPDATE rutina_ejercicio SET deleted_at = ?, updated_at = ?
                     WHERE rutina_id = ? AND deleted_at IS NULL
                       AND id NOT IN (${ids.map(() => '?').join(', ') || "''"})`,
        values: [t, t, remota.id, ...ids],
      },
    ];

    remota.ejercicios.forEach((e, orden) =>
      set.push({
        statement: `INSERT INTO rutina_ejercicio
                      (id, rutina_id, ejercicio_id, orden, series_objetivo, notas, created_at, updated_at, deleted_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
                    ON CONFLICT (id) DO UPDATE SET
                      ejercicio_id = excluded.ejercicio_id,
                      orden = excluded.orden,
                      series_objetivo = excluded.series_objetivo,
                      notas = excluded.notas,
                      updated_at = excluded.updated_at,
                      deleted_at = NULL
                    WHERE rutina_ejercicio.rutina_id = excluded.rutina_id`,
        values: [e.id, remota.id, e.ejercicioId, orden, e.seriesObjetivo, e.notas, t, t],
      }),
    );

    await this.db.lote(set);
    return 'aplicada';
  }
}
