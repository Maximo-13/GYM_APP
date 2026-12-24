import { Injectable, inject } from '@angular/core';
import type { capSQLiteSet } from '@capacitor-community/sqlite';

import { DatabaseService } from './db/database.service';
import { ahora, nuevoId } from './db/util';
import { PerfilService } from './perfil.service';

export interface RutinaResumen {
  id: string;
  nombre: string;
  dia_semana: number | null;
  orden: number;
  version: number;
  num_ejercicios: number;
  ultima_sesion: string | null;
  pendiente_sync: number;
  tiene_conflicto: number;
  sync_error: string | null;
}

export interface RutinaEjercicio {
  id: string;
  ejercicio_id: string;
  nombre: string;
  patron: string | null;
  series_objetivo: number | null;
  notas: string | null;
}

export interface Rutina {
  id: string;
  nombre: string;
  dia_semana: number | null;
  orden?: number;
  version?: number;
  sync_error?: string | null;
  sync_conflicto_json?: string | null;
  ejercicios: RutinaEjercicio[];
}

export const DIAS_SEMANA = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

export const MAX_ORDEN_RUTINA = 32767;
export const MAX_EJERCICIOS_RUTINA = 32768;
export const MAX_NOMBRE_RUTINA = 100;
export const MAX_NOTAS_EJERCICIO = 16000;

/** Rutinas o plantillas ("Pierna A") con sus ejercicios en orden (RF-08). */
@Injectable({ providedIn: 'root' })
export class RutinasService {
  private readonly db = inject(DatabaseService);
  private readonly perfil = inject(PerfilService);

  private get usuarioId(): string {
    const id = this.perfil.perfil()?.id;
    if (!id) throw new Error('No hay perfil cargado');
    return id;
  }

  listar(): Promise<RutinaResumen[]> {
    return this.db.consultar<RutinaResumen>(
      `SELECT r.id, r.nombre, r.dia_semana, r.orden, r.version,
              (SELECT COUNT(*) FROM rutina_ejercicio re
                WHERE re.rutina_id = r.id AND re.deleted_at IS NULL) AS num_ejercicios,
              (SELECT MAX(s.inicio) FROM sesion s
                WHERE s.rutina_id = r.id AND s.usuario_id = r.usuario_id AND s.deleted_at IS NULL) AS ultima_sesion,
              CASE WHEN r.sync_rev > r.sync_ok_rev THEN 1 ELSE 0 END AS pendiente_sync,
              CASE WHEN r.sync_conflicto_json IS NOT NULL THEN 1 ELSE 0 END AS tiene_conflicto,
              r.sync_error
         FROM rutina r
        WHERE r.usuario_id = ? AND r.deleted_at IS NULL
        ORDER BY COALESCE(r.dia_semana, 8), r.orden, r.nombre`,
      [this.usuarioId],
    );
  }

  async obtener(id: string): Promise<Rutina | null> {
    const [r] = await this.db.consultar<Omit<Rutina, 'ejercicios'>>(
      `SELECT id, nombre, dia_semana, orden, version, sync_error, sync_conflicto_json
         FROM rutina
        WHERE id = ? AND usuario_id = ? AND deleted_at IS NULL`,
      [id, this.usuarioId],
    );
    if (!r) return null;
    const ejercicios = await this.db.consultar<RutinaEjercicio>(
      `SELECT re.id, re.ejercicio_id, e.nombre, p.nombre AS patron, re.series_objetivo, re.notas
         FROM rutina_ejercicio re
         JOIN ejercicio e             ON e.id = re.ejercicio_id
         LEFT JOIN patron_articular p ON p.id = e.patron_articular_id
        WHERE re.rutina_id = ? AND re.deleted_at IS NULL
        ORDER BY re.orden`,
      [id],
    );
    return { ...r, ejercicios };
  }

  /**
   * Crea o actualiza la rutina con sus ejercicios en el orden dado,
   * validando propiedad por usuario y marcando revisión local pendiente de sincronizar.
   * Los ejercicios que ya no están se marcan como borrados (borrado lógico, para sincronizar).
   */
  async guardar(rutina: Rutina): Promise<string> {
    const usuarioId = this.usuarioId;
    const nombre = rutina.nombre.trim();
    if (!nombre) throw new Error('Escribe un nombre para la rutina');
    if (nombre.length > MAX_NOMBRE_RUTINA) {
      throw new Error(`El nombre de la rutina no puede superar los ${MAX_NOMBRE_RUTINA} caracteres`);
    }
    if (
      rutina.dia_semana !== null &&
      (!Number.isInteger(rutina.dia_semana) || rutina.dia_semana < 1 || rutina.dia_semana > 7)
    ) {
      throw new Error('El día de la semana debe estar entre 1 y 7');
    }
    if (rutina.ejercicios.length === 0) {
      throw new Error('La rutina debe tener al menos un ejercicio');
    }
    if (rutina.ejercicios.length > MAX_EJERCICIOS_RUTINA) {
      throw new Error(`La rutina no puede superar los ${MAX_EJERCICIOS_RUTINA} ejercicios`);
    }
    for (const e of rutina.ejercicios) {
      if (
        e.series_objetivo !== null &&
        (!Number.isInteger(e.series_objetivo) || e.series_objetivo < 1 || e.series_objetivo > 10)
      ) {
        throw new Error('Las series objetivo deben estar entre 1 y 10');
      }
      if (e.notas !== null && e.notas.length > MAX_NOTAS_EJERCICIO) {
        throw new Error(`Las notas de un ejercicio no pueden superar los ${MAX_NOTAS_EJERCICIO} caracteres`);
      }
    }

    const ordenRutina = Math.min(MAX_ORDEN_RUTINA, Math.max(0, Math.trunc(rutina.orden ?? 0)));
    const t = ahora();
    const id = rutina.id || nuevoId();

    const [existente] = await this.db.consultar<{ usuario_id: string; deleted_at: string | null }>(
      'SELECT usuario_id, deleted_at FROM rutina WHERE id = ?',
      [id],
    );
    if (existente && existente.usuario_id !== usuarioId) {
      throw new Error('No tienes permiso para modificar esta rutina');
    }

    const set: capSQLiteSet[] = [
      {
        statement: `INSERT INTO rutina (
                      id, usuario_id, nombre, dia_semana, orden,
                      version, sync_rev, sync_ok_rev, sync_operacion, sync_conflicto_json, sync_error,
                      created_at, updated_at, deleted_at
                    )
                    VALUES (?, ?, ?, ?, ?, 0, 1, 0, 'PUT', NULL, NULL, ?, ?, NULL)
                    ON CONFLICT (id) DO UPDATE SET
                      nombre = excluded.nombre,
                      dia_semana = excluded.dia_semana,
                      orden = excluded.orden,
                      sync_rev = rutina.sync_rev + 1,
                      sync_operacion = 'PUT',
                      sync_conflicto_json = NULL,
                      sync_error = NULL,
                      updated_at = excluded.updated_at,
                      deleted_at = NULL
                    WHERE rutina.usuario_id = excluded.usuario_id`,
        values: [id, usuarioId, nombre, rutina.dia_semana, ordenRutina, t, t],
      },
    ];

    const ids = rutina.ejercicios.map((e) => e.id || nuevoId());
    if (new Set(ids).size !== ids.length) {
      throw new Error('Hay ejercicios con identificador duplicado en la rutina');
    }

    // Verifica que ningún UUID de fila existente pertenezca a una rutina de otra cuenta.
    for (const filaId of ids) {
      const [fila] = await this.db.consultar<{ usuario_id: string }>(
        `SELECT r.usuario_id
           FROM rutina_ejercicio re
           JOIN rutina r ON r.id = re.rutina_id
          WHERE re.id = ?`,
        [filaId],
      );
      if (fila && fila.usuario_id !== usuarioId) {
        throw new Error('No tienes permiso para reutilizar el identificador de ese ejercicio');
      }
    }

    set.push({
      statement: `UPDATE rutina_ejercicio SET deleted_at = ?, updated_at = ?
                   WHERE rutina_id = ?
                     AND EXISTS (SELECT 1 FROM rutina r WHERE r.id = ? AND r.usuario_id = ?)
                     AND deleted_at IS NULL
                     AND id NOT IN (${ids.map(() => '?').join(', ') || "''"})`,
      values: [t, t, id, id, usuarioId, ...ids],
    });
    rutina.ejercicios.forEach((e, orden) =>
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
        values: [ids[orden], id, e.ejercicio_id, orden, e.series_objetivo, e.notas, t, t],
      }),
    );

    await this.db.lote(set);
    return id;
  }

  /**
   * Elimina lógicamente la rutina del usuario actual conservando las sesiones.
   * Si nunca se envió al servidor (version === 0), se descarta solo en local sin encolar DELETE.
   */
  async eliminar(id: string): Promise<void> {
    const usuarioId = this.usuarioId;
    const [existente] = await this.db.consultar<{ version: number; sync_rev: number }>(
      'SELECT version, sync_rev FROM rutina WHERE id = ? AND usuario_id = ?',
      [id, usuarioId],
    );
    if (!existente) return;

    const t = ahora();
    const nuncaEnviada = existente.version === 0;
    const sentenciaRutina: capSQLiteSet = nuncaEnviada
      ? {
          statement: `UPDATE rutina
                         SET deleted_at = ?, updated_at = ?,
                             sync_ok_rev = sync_rev,
                             sync_operacion = NULL,
                             sync_conflicto_json = NULL,
                             sync_error = NULL
                       WHERE id = ? AND usuario_id = ?`,
          values: [t, t, id, usuarioId],
        }
      : {
          statement: `UPDATE rutina
                         SET deleted_at = ?, updated_at = ?,
                             sync_rev = sync_rev + 1,
                             sync_operacion = 'DELETE',
                             sync_conflicto_json = NULL,
                             sync_error = NULL
                       WHERE id = ? AND usuario_id = ?`,
          values: [t, t, id, usuarioId],
        };

    await this.db.lote([
      sentenciaRutina,
      {
        statement: `UPDATE rutina_ejercicio SET deleted_at = ?, updated_at = ?
                     WHERE rutina_id = ?
                       AND EXISTS (SELECT 1 FROM rutina r WHERE r.id = ? AND r.usuario_id = ?)
                       AND deleted_at IS NULL`,
        values: [t, t, id, id, usuarioId],
      },
    ]);
  }
}
