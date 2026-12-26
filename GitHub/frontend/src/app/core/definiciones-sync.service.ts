import { Injectable, inject, signal } from '@angular/core';
import type { capSQLiteSet } from '@capacitor-community/sqlite';

import { ApiService, ErrorApi } from './api.service';
import type { FichaColumna, TipoColumna } from './columnas.service';
import { CuentaService } from './cuenta.service';
import { DatabaseService } from './db/database.service';
import { ahora, nuevoId } from './db/util';
import { type Enfasis, EjerciciosPropiosService, type FichaEjercicioPropio } from './ejercicios-propios.service';
import { PerfilService } from './perfil.service';

export interface EjercicioPropioRemoto {
  id: string;
  version: number;
  eliminado: boolean;
  ficha: FichaEjercicioPropio;
}

export interface ColumnaRemota {
  id: string;
  version: number;
  eliminada: boolean;
  ficha: FichaColumna;
}

export type EstadoSyncDefiniciones =
  'inactivo' | 'sincronizando' | 'ok' | 'sin_conexion' | 'sin_autorizacion' | 'conflicto' | 'error';

export interface ConflictoDefinicion {
  id: string;
  nombre: string;
  tipo: 'ejercicio' | 'columna';
  eliminadaLocal: boolean;
  eliminadaRemota: boolean;
  versionRemota: number;
  error: string | null;
}

export interface ResultadoSyncDefiniciones {
  estado: EstadoSyncDefiniciones;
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

interface FilaEjercicioSync {
  id: string;
  usuario_id: string;
  nombre: string;
  musculo_id: string | null;
  patron_articular_id: string | null;
  enfasis: Enfasis | null;
  equipo: string | null;
  notas: string | null;
  version: number;
  sync_rev: number;
  sync_ok_rev: number;
  sync_operacion: 'PUT' | 'DELETE' | null;
  sync_conflicto_json: string | null;
  sync_error: string | null;
  deleted_at: string | null;
}

interface FilaColumnaSync {
  id: string;
  usuario_id: string;
  nombre: string;
  tipo: TipoColumna;
  unidad: string | null;
  orden: number;
  version: number;
  sync_rev: number;
  sync_ok_rev: number;
  sync_operacion: 'PUT' | 'DELETE' | null;
  sync_conflicto_json: string | null;
  sync_error: string | null;
  deleted_at: string | null;
}

const COLS_EJERCICIO = `id, usuario_id, nombre, musculo_id, patron_articular_id, enfasis, equipo, notas,
                       version, sync_rev, sync_ok_rev, sync_operacion, sync_conflicto_json, sync_error, deleted_at`;
const COLS_COLUMNA = `id, usuario_id, nombre, tipo, unidad, orden,
                      version, sync_rev, sync_ok_rev, sync_operacion, sync_conflicto_json, sync_error, deleted_at`;

/**
 * Sincronización offline-first de ejercicios propios y columnas personalizadas.
 * Se ejecuta antes de rutinas y sesiones para que sus referencias SQLite existan.
 */
@Injectable({ providedIn: 'root' })
export class DefinicionesSyncService {
  private readonly api = inject(ApiService);
  private readonly cuenta = inject(CuentaService);
  private readonly db = inject(DatabaseService);
  private readonly perfil = inject(PerfilService);
  private readonly ejerciciosPropios = inject(EjerciciosPropiosService);

  readonly estado = signal<EstadoSyncDefiniciones>('inactivo');
  readonly mensaje = signal<string | null>(null);
  readonly conflictos = signal(0);
  readonly pendientes = signal(0);

  private enCurso?: Promise<ResultadoSyncDefiniciones>;
  private epochEnCurso?: number;

  async sincronizar(): Promise<ResultadoSyncDefiniciones> {
    const ctx = await this.cuenta.contextoSync();
    if (!ctx) {
      this.estado.set('sin_autorizacion');
      return { estado: 'sin_autorizacion', aplicadas: 0, enviadas: 0, conflictos: 0, errores: 0 };
    }
    if (this.enCurso && this.epochEnCurso === ctx.epoch) return this.enCurso;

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
    const [ej, col] = await Promise.all([
      this.db.consultar<{ pend: number; conf: number }>(
        `SELECT
            SUM(CASE WHEN sync_rev > sync_ok_rev AND sync_conflicto_json IS NULL THEN 1 ELSE 0 END) AS pend,
            SUM(CASE WHEN sync_conflicto_json IS NOT NULL THEN 1 ELSE 0 END) AS conf
           FROM ejercicio WHERE usuario_id = ?`,
        [usuarioId],
      ),
      this.db.consultar<{ pend: number; conf: number }>(
        `SELECT
            SUM(CASE WHEN sync_rev > sync_ok_rev AND sync_conflicto_json IS NULL THEN 1 ELSE 0 END) AS pend,
            SUM(CASE WHEN sync_conflicto_json IS NOT NULL THEN 1 ELSE 0 END) AS conf
           FROM columna_personalizada WHERE usuario_id = ?`,
        [usuarioId],
      ),
    ]);
    this.pendientes.set(Number(ej[0]?.pend ?? 0) + Number(col[0]?.pend ?? 0));
    this.conflictos.set(Number(ej[0]?.conf ?? 0) + Number(col[0]?.conf ?? 0));
  }

  async listarConflictos(): Promise<ConflictoDefinicion[]> {
    const usuarioId = this.perfil.perfil()?.id;
    if (!usuarioId) return [];
    const [ejercicios, columnas] = await Promise.all([
      this.db.consultar<{
        id: string;
        nombre: string;
        deleted_at: string | null;
        sync_conflicto_json: string;
        sync_error: string | null;
      }>(
        `SELECT id, nombre, deleted_at, sync_conflicto_json, sync_error
           FROM ejercicio
          WHERE usuario_id = ? AND sync_conflicto_json IS NOT NULL
          ORDER BY nombre`,
        [usuarioId],
      ),
      this.db.consultar<{
        id: string;
        nombre: string;
        deleted_at: string | null;
        sync_conflicto_json: string;
        sync_error: string | null;
      }>(
        `SELECT id, nombre, deleted_at, sync_conflicto_json, sync_error
           FROM columna_personalizada
          WHERE usuario_id = ? AND sync_conflicto_json IS NOT NULL
          ORDER BY orden, nombre`,
        [usuarioId],
      ),
    ]);
    return [
      ...ejercicios.map((f) => {
        const remota = JSON.parse(f.sync_conflicto_json) as EjercicioPropioRemoto;
        return {
          id: f.id,
          nombre: f.nombre,
          tipo: 'ejercicio' as const,
          eliminadaLocal: !!f.deleted_at,
          eliminadaRemota: remota.eliminado,
          versionRemota: remota.version,
          error: f.sync_error,
        };
      }),
      ...columnas.map((f) => {
        const remota = JSON.parse(f.sync_conflicto_json) as ColumnaRemota;
        return {
          id: f.id,
          nombre: f.nombre,
          tipo: 'columna' as const,
          eliminadaLocal: !!f.deleted_at,
          eliminadaRemota: remota.eliminada,
          versionRemota: remota.version,
          error: f.sync_error,
        };
      }),
    ];
  }

  async aceptarRemota(id: string, tipo: 'ejercicio' | 'columna'): Promise<void> {
    const usuarioId = this.usuarioIdActual();
    if (tipo === 'ejercicio') {
      const [fila] = await this.db.consultar<{ sync_conflicto_json: string }>(
        'SELECT sync_conflicto_json FROM ejercicio WHERE id = ? AND usuario_id = ?',
        [id, usuarioId],
      );
      if (!fila?.sync_conflicto_json) return;
      await this.aplicarEjercicioRemoto(usuarioId, JSON.parse(fila.sync_conflicto_json) as EjercicioPropioRemoto, true);
    } else {
      const [fila] = await this.db.consultar<{ sync_conflicto_json: string }>(
        'SELECT sync_conflicto_json FROM columna_personalizada WHERE id = ? AND usuario_id = ?',
        [id, usuarioId],
      );
      if (!fila?.sync_conflicto_json) return;
      await this.aplicarColumnaRemota(usuarioId, JSON.parse(fila.sync_conflicto_json) as ColumnaRemota, true);
    }
    await this.refrescarContadores();
  }

  async sobrescribirConLocal(id: string, tipo: 'ejercicio' | 'columna'): Promise<void> {
    const usuarioId = this.usuarioIdActual();
    const tabla = tipo === 'ejercicio' ? 'ejercicio' : 'columna_personalizada';
    const remotaJson = tipo === 'ejercicio' ? 'sync_conflicto_json' : 'sync_conflicto_json';
    const [fila] = await this.db.consultar<{ [remotaJson]: string; deleted_at: string | null }>(
      `SELECT sync_conflicto_json, deleted_at FROM ${tabla} WHERE id = ? AND usuario_id = ?`,
      [id, usuarioId],
    );
    if (!fila?.sync_conflicto_json) return;
    const version = (JSON.parse(fila.sync_conflicto_json) as { version: number }).version;
    const eliminadaRemota = JSON.parse(fila.sync_conflicto_json) as { eliminado?: boolean; eliminada?: boolean };
    const operacion: 'PUT' | 'DELETE' = fila.deleted_at ? 'DELETE' : 'PUT';
    if ((eliminadaRemota.eliminado || eliminadaRemota.eliminada) && operacion === 'PUT') {
      throw new Error('Esta definición fue archivada definitivamente en el servidor. Guarda una copia nueva.');
    }
    await this.db.ejecutar(
      `UPDATE ${tabla}
          SET version = ?, sync_operacion = ?,
              sync_rev = CASE WHEN sync_rev > sync_ok_rev THEN sync_rev ELSE sync_ok_rev + 1 END,
              sync_conflicto_json = NULL, sync_error = NULL
        WHERE id = ? AND usuario_id = ?`,
      [version, operacion, id, usuarioId],
    );
    await this.refrescarContadores();
  }

  /** Genera otro UUID para la definición y reapunta las referencias locales pendientes. */
  async guardarCopia(id: string, tipo: 'ejercicio' | 'columna'): Promise<string> {
    const usuarioId = this.usuarioIdActual();
    const copiaId = nuevoId();
    const t = ahora();

    if (tipo === 'ejercicio') {
      const [fila] = await this.db.consultar<FilaEjercicioSync>(
        `SELECT ${COLS_EJERCICIO} FROM ejercicio WHERE id = ? AND usuario_id = ?`,
        [id, usuarioId],
      );
      if (!fila) throw new Error('No se encontró el ejercicio');
      await this.db.lote([
        {
          statement: `INSERT INTO ejercicio
                        (id, usuario_id, codigo, nombre, musculo_id, patron_articular_id, enfasis, equipo, notas,
                         version, sync_rev, sync_ok_rev, sync_operacion, sync_conflicto_json, sync_error,
                         created_at, updated_at)
                      VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 0, 1, 0, 'PUT', NULL, NULL, ?, ?)`,
          values: [
            copiaId,
            usuarioId,
            fila.nombre,
            fila.musculo_id,
            fila.patron_articular_id,
            fila.enfasis,
            fila.equipo,
            fila.notas,
            t,
            t,
          ],
        },
        {
          statement: `UPDATE rutina_ejercicio SET ejercicio_id = ?, updated_at = ?
                       WHERE ejercicio_id = ? AND rutina_id IN
                         (SELECT id FROM rutina WHERE usuario_id = ? AND sync_rev > sync_ok_rev)`,
          values: [copiaId, t, id, usuarioId],
        },
        {
          statement: `UPDATE sesion_ejercicio SET ejercicio_id = ?, updated_at = ?
                       WHERE ejercicio_id = ? AND sesion_id IN
                         (SELECT id FROM sesion WHERE usuario_id = ? AND sync_rev > sync_ok_rev)`,
          values: [copiaId, t, id, usuarioId],
        },
        {
          statement: `UPDATE rutina SET sync_rev = sync_rev + 1 WHERE usuario_id = ? AND deleted_at IS NULL
                       AND id IN (SELECT rutina_id FROM rutina_ejercicio WHERE ejercicio_id = ? AND deleted_at IS NULL)`,
          values: [usuarioId, copiaId],
        },
        {
          statement: `UPDATE sesion SET sync_rev = sync_rev + 1 WHERE usuario_id = ? AND deleted_at IS NULL
                       AND id IN (SELECT sesion_id FROM sesion_ejercicio WHERE ejercicio_id = ? AND deleted_at IS NULL)`,
          values: [usuarioId, copiaId],
        },
      ]);
      if (fila.musculo_id) await this.ejerciciosPropios.sincronizarMusculo(copiaId, fila.musculo_id);
    } else {
      const [fila] = await this.db.consultar<FilaColumnaSync>(
        `SELECT ${COLS_COLUMNA} FROM columna_personalizada WHERE id = ? AND usuario_id = ?`,
        [id, usuarioId],
      );
      if (!fila) throw new Error('No se encontró la columna');
      await this.db.lote([
        {
          statement: `INSERT INTO columna_personalizada
                        (id, usuario_id, nombre, tipo, unidad, orden, version, sync_rev, sync_ok_rev,
                         sync_operacion, sync_conflicto_json, sync_error, created_at, updated_at)
                      VALUES (?, ?, ?, ?, ?, ?, 0, 1, 0, 'PUT', NULL, NULL, ?, ?)`,
          values: [copiaId, usuarioId, fila.nombre, fila.tipo, fila.unidad, fila.orden, t, t],
        },
        {
          statement: `UPDATE valor_columna SET columna_id = ?, updated_at = ?
                       WHERE columna_id = ? AND serie_id IN
                         (SELECT sr.id FROM serie sr
                            JOIN sesion_ejercicio se ON se.id = sr.sesion_ejercicio_id
                            JOIN sesion s ON s.id = se.sesion_id
                           WHERE s.usuario_id = ? AND s.sync_rev > s.sync_ok_rev)`,
          values: [copiaId, t, id, usuarioId],
        },
        {
          statement: `UPDATE serie SET sync_valores = 1 WHERE deleted_at IS NULL
                       AND id IN (SELECT serie_id FROM valor_columna WHERE columna_id = ?)`,
          values: [copiaId],
        },
        {
          statement: `UPDATE sesion SET sync_rev = sync_rev + 1 WHERE usuario_id = ? AND deleted_at IS NULL
                       AND id IN (SELECT se.sesion_id FROM valor_columna vc JOIN serie sr ON sr.id = vc.serie_id
                                    JOIN sesion_ejercicio se ON se.id = sr.sesion_ejercicio_id
                                   WHERE vc.columna_id = ? AND sr.deleted_at IS NULL AND se.deleted_at IS NULL)`,
          values: [usuarioId, copiaId],
        },
      ]);
    }
    await this.aceptarRemota(id, tipo);
    return copiaId;
  }

  private usuarioIdActual(): string {
    const id = this.perfil.perfil()?.id;
    if (!id) throw new Error('No hay perfil cargado');
    return id;
  }

  private async ejecutarSync(ctx: ContextoSync): Promise<ResultadoSyncDefiniciones> {
    this.estado.set('sincronizando');
    this.mensaje.set(null);
    let aplicadas = 0;
    let enviadas = 0;
    let conflictos = 0;
    let errores = 0;

    // 1. Descargar definiciones antes de aplicar rutinas o sesiones remotas.
    let ejerciciosRemotos: EjercicioPropioRemoto[];
    let columnasRemotas: ColumnaRemota[];
    try {
      [ejerciciosRemotos, columnasRemotas] = await Promise.all([
        this.api.get<EjercicioPropioRemoto[]>('/api/ejercicios/propios', ctx.token),
        this.api.get<ColumnaRemota[]>('/api/columnas', ctx.token),
      ]);
      if (!Array.isArray(ejerciciosRemotos) || !Array.isArray(columnasRemotas)) {
        throw new Error('Respuesta de definiciones inesperada');
      }
    } catch (e) {
      if (!this.cuenta.sesionCoincide(ctx)) {
        return { estado: 'sin_autorizacion', aplicadas, enviadas, conflictos, errores };
      }
      return this.manejarErrorGlobal(e, aplicadas, enviadas, conflictos, errores);
    }

    if (!this.cuenta.sesionCoincide(ctx)) {
      return { estado: 'sin_autorizacion', aplicadas, enviadas, conflictos, errores };
    }

    for (const r of ejerciciosRemotos) {
      const resultado = await this.aplicarEjercicioRemoto(ctx.usuarioId, r, false);
      if (resultado === 'aplicada') aplicadas += 1;
      else if (resultado === 'error') errores += 1;
    }
    for (const r of columnasRemotas) {
      const resultado = await this.aplicarColumnaRemota(ctx.usuarioId, r, false);
      if (resultado === 'aplicada') aplicadas += 1;
    }

    // 2. Subir definiciones pendientes antes de las rutinas y sesiones que las referencian.
    const pendientesEj = await this.db.consultar<FilaEjercicioSync>(
      `SELECT ${COLS_EJERCICIO}
         FROM ejercicio
        WHERE usuario_id = ? AND sync_rev > sync_ok_rev
          AND sync_conflicto_json IS NULL AND sync_operacion IS NOT NULL
        ORDER BY nombre`,
      [ctx.usuarioId],
    );
    const ejerciciosPorId = new Set(ejerciciosRemotos.map((ejercicio) => ejercicio.id));
    for (const fila of pendientesEj) {
      if (!this.cuenta.sesionCoincide(ctx)) {
        return { estado: 'sin_autorizacion', aplicadas, enviadas, conflictos, errores };
      }
      const res = await this.enviarFila(ctx, 'ejercicio', fila, ejerciciosPorId.has(fila.id));
      if (res === 'enviada') enviadas += 1;
      else if (res === 'conflicto') conflictos += 1;
      else if (res === 'error') errores += 1;
      else if (res === 'global') {
        return this.manejarErrorGlobal(this.ultimoError, aplicadas, enviadas, conflictos, errores);
      }
    }

    const pendientesCol = await this.db.consultar<FilaColumnaSync>(
      `SELECT ${COLS_COLUMNA}
         FROM columna_personalizada
        WHERE usuario_id = ? AND sync_rev > sync_ok_rev
          AND sync_conflicto_json IS NULL AND sync_operacion IS NOT NULL
        ORDER BY orden, id`,
      [ctx.usuarioId],
    );
    const columnasPorId = new Set(columnasRemotas.map((columna) => columna.id));
    for (const fila of pendientesCol) {
      if (!this.cuenta.sesionCoincide(ctx)) {
        return { estado: 'sin_autorizacion', aplicadas, enviadas, conflictos, errores };
      }
      const res = await this.enviarFila(ctx, 'columna', fila, columnasPorId.has(fila.id));
      if (res === 'enviada') enviadas += 1;
      else if (res === 'conflicto') conflictos += 1;
      else if (res === 'error') errores += 1;
      else if (res === 'global') {
        return this.manejarErrorGlobal(this.ultimoError, aplicadas, enviadas, conflictos, errores);
      }
    }

    await this.refrescarContadores();
    const totalConflictos = this.conflictos();
    const estado: EstadoSyncDefiniciones = totalConflictos > 0 ? 'conflicto' : errores > 0 ? 'error' : 'ok';
    const mensaje =
      totalConflictos > 0
        ? 'Hay ejercicios o columnas con cambios en conflicto. Revisa qué versión conservar.'
        : errores > 0
          ? 'Algunas definiciones no se pudieron sincronizar.'
          : null;
    this.estado.set(estado);
    this.mensaje.set(mensaje);
    return { estado, aplicadas, enviadas, conflictos: totalConflictos, errores, mensaje: mensaje ?? undefined };
  }

  private ultimoError: unknown = null;

  private async enviarFila(
    ctx: ContextoSync,
    tipo: 'ejercicio' | 'columna',
    fila: FilaEjercicioSync | FilaColumnaSync,
    existeRemota: boolean,
  ): Promise<'enviada' | 'omitida' | 'conflicto' | 'error' | 'global'> {
    const tabla = tipo === 'ejercicio' ? 'ejercicio' : 'columna_personalizada';
    const ruta = tipo === 'ejercicio' ? `/api/ejercicios/propios/${fila.id}` : `/api/columnas/${fila.id}`;
    try {
      if (fila.sync_operacion === 'DELETE') {
        if (fila.version === 0 && !existeRemota) {
          await this.db.ejecutar(
            `UPDATE ${tabla}
                SET sync_ok_rev = sync_rev, sync_operacion = NULL, sync_error = NULL, sync_conflicto_json = NULL
              WHERE id = ? AND usuario_id = ?`,
            [fila.id, ctx.usuarioId],
          );
          return 'omitida';
        }
        const remota = await this.api.delete<EjercicioPropioRemoto | ColumnaRemota>(
          `${ruta}?version=${fila.version || 1}`,
          ctx.token,
        );
        if (!this.cuenta.sesionCoincide(ctx)) return 'global';
        await this.confirmar(ctx, tabla, fila, remota, true);
        return 'enviada';
      }

      const ej = fila as FilaEjercicioSync;
      const col = fila as FilaColumnaSync;
      const ficha =
        tipo === 'ejercicio'
          ? {
              nombre: ej.nombre,
              musculoId: ej.musculo_id,
              patronArticularId: ej.patron_articular_id,
              enfasis: ej.enfasis,
              equipo: ej.equipo,
              notas: ej.notas,
            }
          : {
              nombre: col.nombre,
              tipo: col.tipo,
              unidad: col.unidad,
              orden: col.orden,
            };
      const remota = await this.api.put<EjercicioPropioRemoto | ColumnaRemota>(
        ruta,
        { version: fila.version, ficha },
        ctx.token,
      );
      if (!this.cuenta.sesionCoincide(ctx)) return 'global';
      const eliminada = 'eliminado' in remota ? remota.eliminado : remota.eliminada;
      await this.confirmar(ctx, tabla, fila, remota, eliminada);
      return 'enviada';
    } catch (e) {
      if (!this.cuenta.sesionCoincide(ctx)) return 'global';
      if (e instanceof ErrorApi && (e.status === 0 || e.status === 401)) {
        this.ultimoError = e;
        return 'global';
      }
      if (e instanceof ErrorApi && e.status === 409) {
        const corte = await this.registrarConflicto(ctx, tipo, fila.id, e.message);
        if (corte) {
          this.ultimoError = corte;
          return 'global';
        }
        return 'conflicto';
      }
      const msg = e instanceof Error ? e.message : 'No se pudo sincronizar la definición';
      await this.db.ejecutar(`UPDATE ${tabla} SET sync_error = ? WHERE id = ? AND usuario_id = ?`, [
        msg,
        fila.id,
        ctx.usuarioId,
      ]);
      return 'error';
    }
  }

  private async confirmar(
    ctx: ContextoSync,
    tabla: 'ejercicio' | 'columna_personalizada',
    fila: FilaEjercicioSync | FilaColumnaSync,
    remota: EjercicioPropioRemoto | ColumnaRemota,
    eliminada: boolean,
  ): Promise<void> {
    const revision = fila.sync_rev;
    const t = ahora();
    await this.db.ejecutar(
      `UPDATE ${tabla}
          SET version = ?,
              deleted_at = CASE WHEN ? THEN COALESCE(deleted_at, ?) ELSE deleted_at END,
              sync_ok_rev = CASE WHEN sync_rev = ? THEN ? ELSE sync_ok_rev END,
              sync_operacion = CASE WHEN sync_rev = ? THEN NULL ELSE sync_operacion END,
              sync_error = NULL,
              sync_conflicto_json = NULL,
              updated_at = ?
        WHERE id = ? AND usuario_id = ?`,
      [remota.version, eliminada ? 1 : 0, t, revision, revision, revision, t, fila.id, ctx.usuarioId],
    );
  }

  private async registrarConflicto(
    ctx: ContextoSync,
    tipo: 'ejercicio' | 'columna',
    id: string,
    mensajeError: string,
  ): Promise<ErrorApi | null> {
    const tabla = tipo === 'ejercicio' ? 'ejercicio' : 'columna_personalizada';
    const ruta = tipo === 'ejercicio' ? `/api/ejercicios/propios/${id}` : `/api/columnas/${id}`;
    try {
      const remota = await this.api.get<EjercicioPropioRemoto | ColumnaRemota>(ruta, ctx.token);
      if (!this.cuenta.sesionCoincide(ctx)) return null;
      await this.db.ejecutar(
        `UPDATE ${tabla} SET sync_conflicto_json = ?, sync_error = ? WHERE id = ? AND usuario_id = ?`,
        [JSON.stringify(remota), mensajeError, id, ctx.usuarioId],
      );
      return null;
    } catch (e) {
      if (!this.cuenta.sesionCoincide(ctx)) return null;
      if (e instanceof ErrorApi && (e.status === 0 || e.status === 401)) return e;
      const msg = e instanceof Error ? e.message : mensajeError;
      await this.db.ejecutar(`UPDATE ${tabla} SET sync_error = ? WHERE id = ? AND usuario_id = ?`, [
        msg,
        id,
        ctx.usuarioId,
      ]);
      return null;
    }
  }

  private async aplicarEjercicioRemoto(
    usuarioId: string,
    remota: EjercicioPropioRemoto,
    forzar: boolean,
  ): Promise<'aplicada' | 'omitida' | 'error'> {
    const [local] = await this.db.consultar<
      Pick<FilaEjercicioSync, 'usuario_id' | 'sync_rev' | 'sync_ok_rev' | 'sync_conflicto_json'>
    >('SELECT usuario_id, sync_rev, sync_ok_rev, sync_conflicto_json FROM ejercicio WHERE id = ?', [remota.id]);
    if (local && local.usuario_id !== usuarioId) return 'omitida';
    if (!forzar && local && (local.sync_rev > local.sync_ok_rev || local.sync_conflicto_json)) return 'omitida';

    const f = remota.ficha;
    const t = ahora();
    const set: capSQLiteSet[] = [
      {
        statement: `INSERT INTO ejercicio
                      (id, usuario_id, codigo, nombre, musculo_id, patron_articular_id, enfasis, equipo, notas,
                       version, sync_rev, sync_ok_rev, sync_operacion, sync_conflicto_json, sync_error,
                       created_at, updated_at, deleted_at)
                    VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, NULL, NULL, ?, ?, ?)
                    ON CONFLICT (id) DO UPDATE SET
                      nombre = excluded.nombre,
                      musculo_id = excluded.musculo_id,
                      patron_articular_id = excluded.patron_articular_id,
                      enfasis = excluded.enfasis,
                      equipo = excluded.equipo,
                      notas = excluded.notas,
                      version = excluded.version,
                      sync_ok_rev = ejercicio.sync_rev,
                      sync_operacion = NULL,
                      sync_conflicto_json = NULL,
                      sync_error = NULL,
                      updated_at = excluded.updated_at,
                      deleted_at = CASE WHEN excluded.deleted_at IS NOT NULL
                                        THEN COALESCE(ejercicio.deleted_at, excluded.deleted_at)
                                        ELSE NULL END
                    WHERE ejercicio.usuario_id = excluded.usuario_id`,
        values: [
          remota.id,
          usuarioId,
          f.nombre,
          f.musculoId ?? null,
          f.patronArticularId ?? null,
          f.enfasis ?? null,
          f.equipo ?? null,
          f.notas ?? null,
          remota.version,
          t,
          t,
          remota.eliminado ? t : null,
        ],
      },
    ];
    await this.db.lote(set);
    if (!remota.eliminado || !local) {
      await this.ejerciciosPropios.sincronizarMusculo(remota.id, f.musculoId ?? null);
    }
    return 'aplicada';
  }

  private async aplicarColumnaRemota(
    usuarioId: string,
    remota: ColumnaRemota,
    forzar: boolean,
  ): Promise<'aplicada' | 'omitida'> {
    const [local] = await this.db.consultar<
      Pick<FilaColumnaSync, 'usuario_id' | 'sync_rev' | 'sync_ok_rev' | 'sync_conflicto_json'>
    >('SELECT usuario_id, sync_rev, sync_ok_rev, sync_conflicto_json FROM columna_personalizada WHERE id = ?', [
      remota.id,
    ]);
    if (local && local.usuario_id !== usuarioId) return 'omitida';
    if (!forzar && local && (local.sync_rev > local.sync_ok_rev || local.sync_conflicto_json)) return 'omitida';

    const f = remota.ficha;
    const t = ahora();
    await this.db.ejecutar(
      `INSERT INTO columna_personalizada
         (id, usuario_id, nombre, tipo, unidad, orden, version, sync_rev, sync_ok_rev, sync_operacion,
          sync_conflicto_json, sync_error, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, NULL, NULL, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         nombre = excluded.nombre,
         unidad = excluded.unidad,
         orden = excluded.orden,
         version = excluded.version,
         sync_ok_rev = columna_personalizada.sync_rev,
         sync_operacion = NULL,
         sync_conflicto_json = NULL,
         sync_error = NULL,
         updated_at = excluded.updated_at,
         deleted_at = CASE WHEN excluded.deleted_at IS NOT NULL
                           THEN COALESCE(columna_personalizada.deleted_at, excluded.deleted_at)
                           ELSE NULL END
       WHERE columna_personalizada.usuario_id = excluded.usuario_id`,
      [
        remota.id,
        usuarioId,
        f.nombre,
        f.tipo,
        f.unidad ?? null,
        f.orden,
        remota.version,
        t,
        t,
        remota.eliminada ? t : null,
      ],
    );
    return 'aplicada';
  }

  private async manejarErrorGlobal(
    e: unknown,
    aplicadas: number,
    enviadas: number,
    conflictos: number,
    errores: number,
  ): Promise<ResultadoSyncDefiniciones> {
    await this.refrescarContadores();
    if (e instanceof ErrorApi && e.status === 0) {
      this.estado.set('sin_conexion');
      this.mensaje.set(
        'Sin conexión. Tus ejercicios y columnas quedan guardados en este teléfono y se enviarán al reconectar.',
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
      this.mensaje.set('Tu sesión caducó. Vuelve a iniciar sesión para sincronizar tus definiciones.');
      return {
        estado: 'sin_autorizacion',
        aplicadas,
        enviadas,
        conflictos,
        errores,
        mensaje: this.mensaje() ?? undefined,
      };
    }
    const mensaje = e instanceof Error ? e.message : 'Error al sincronizar definiciones';
    this.estado.set('error');
    this.mensaje.set(mensaje);
    return { estado: 'error', aplicadas, enviadas, conflictos, errores: errores + 1, mensaje };
  }
}
