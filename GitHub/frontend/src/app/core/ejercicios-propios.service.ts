import { Injectable, inject } from '@angular/core';
import type { capSQLiteSet } from '@capacitor-community/sqlite';

import { DatabaseService } from './db/database.service';
import { ahora, nuevoId } from './db/util';
import { PerfilService } from './perfil.service';

export type Enfasis = 'ESTIRADO' | 'ACORTADO' | 'NEUTRO';

export interface FichaEjercicioPropio {
  nombre: string;
  musculoId: string | null;
  patronArticularId: string | null;
  enfasis: Enfasis | null;
  equipo: string | null;
  notas: string | null;
}

export interface EjercicioPropio extends FichaEjercicioPropio {
  id: string;
  version: number;
  eliminado: boolean;
  pendiente: boolean;
  conflicto: boolean;
  error: string | null;
}

interface FilaEjercicioPropio {
  id: string;
  nombre: string;
  musculo_id: string | null;
  patron_articular_id: string | null;
  enfasis: Enfasis | null;
  equipo: string | null;
  notas: string | null;
  version: number;
  sync_rev: number;
  sync_ok_rev: number;
  sync_conflicto_json: string | null;
  sync_error: string | null;
  deleted_at: string | null;
}

const ENFASIS: readonly Enfasis[] = ['ESTIRADO', 'ACORTADO', 'NEUTRO'];

/** Alta, edición y archivado de ejercicios propios en SQLite, sin conexión. */
@Injectable({ providedIn: 'root' })
export class EjerciciosPropiosService {
  private readonly db = inject(DatabaseService);
  private readonly perfil = inject(PerfilService);

  private get usuarioId(): string {
    const id = this.perfil.perfil()?.id;
    if (!id) throw new Error('No hay perfil cargado');
    return id;
  }

  async listar(incluirArchivados = false): Promise<EjercicioPropio[]> {
    const filas = await this.db.consultar<FilaEjercicioPropio>(
      `SELECT id, nombre, musculo_id, patron_articular_id, enfasis, equipo, notas, version,
              sync_rev, sync_ok_rev, sync_conflicto_json, sync_error, deleted_at
         FROM ejercicio
        WHERE usuario_id = ? ${incluirArchivados ? '' : 'AND deleted_at IS NULL'}
        ORDER BY nombre COLLATE NOCASE, id`,
      [this.usuarioId],
    );
    return filas.map((f) => this.aDominio(f));
  }

  async crear(ficha: FichaEjercicioPropio): Promise<string> {
    const id = nuevoId();
    const validada = await this.validar(ficha);
    const t = ahora();
    const set: capSQLiteSet[] = [
      {
        statement: `INSERT INTO ejercicio
                      (id, usuario_id, codigo, nombre, musculo_id, patron_articular_id, enfasis, equipo, notas,
                       version, sync_rev, sync_ok_rev, sync_operacion, created_at, updated_at)
                    VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 0, 1, 0, 'PUT', ?, ?)`,
        values: [
          id,
          this.usuarioId,
          validada.nombre,
          validada.musculoId,
          validada.patronArticularId,
          validada.enfasis,
          validada.equipo,
          validada.notas,
          t,
          t,
        ],
      },
    ];
    if (validada.musculoId) {
      set.push({
        statement: 'INSERT INTO ejercicio_musculo (ejercicio_id, musculo_id, factor) VALUES (?, ?, 1.00)',
        values: [id, validada.musculoId],
      });
    }
    await this.db.lote(set);
    return id;
  }

  async editar(id: string, ficha: FichaEjercicioPropio): Promise<void> {
    const validada = await this.validar(ficha);
    const [fila] = await this.db.consultar<Pick<FilaEjercicioPropio, 'sync_conflicto_json' | 'deleted_at'>>(
      'SELECT sync_conflicto_json, deleted_at FROM ejercicio WHERE id = ? AND usuario_id = ?',
      [id, this.usuarioId],
    );
    if (!fila) throw new Error('El ejercicio no existe o no pertenece a tu cuenta');
    if (fila.sync_conflicto_json) {
      throw new Error('Resuelve primero el conflicto de sincronización de este ejercicio');
    }
    if (fila.deleted_at) throw new Error('Un ejercicio archivado no se puede editar');

    const t = ahora();
    const set: capSQLiteSet[] = [
      {
        statement: `UPDATE ejercicio
                       SET nombre = ?, musculo_id = ?, patron_articular_id = ?, enfasis = ?, equipo = ?, notas = ?,
                           sync_rev = sync_rev + 1, sync_operacion = 'PUT', sync_error = NULL, updated_at = ?
                     WHERE id = ? AND usuario_id = ?`,
        values: [
          validada.nombre,
          validada.musculoId,
          validada.patronArticularId,
          validada.enfasis,
          validada.equipo,
          validada.notas,
          t,
          id,
          this.usuarioId,
        ],
      },
      {
        statement: 'DELETE FROM ejercicio_musculo WHERE ejercicio_id = ?',
        values: [id],
      },
    ];
    if (validada.musculoId) {
      set.push({
        statement: 'INSERT INTO ejercicio_musculo (ejercicio_id, musculo_id, factor) VALUES (?, ?, 1.00)',
        values: [id, validada.musculoId],
      });
    }
    await this.db.lote(set);
  }

  async archivar(id: string): Promise<void> {
    const t = ahora();
    await this.db.ejecutar(
      `UPDATE ejercicio
          SET deleted_at = ?, sync_rev = sync_rev + 1, sync_operacion = 'DELETE', sync_error = NULL, updated_at = ?
        WHERE id = ? AND usuario_id = ? AND deleted_at IS NULL`,
      [t, t, id, this.usuarioId],
    );
  }

  async sincronizarMusculo(id: string, musculoId: string | null): Promise<void> {
    await this.db.lote([
      { statement: 'DELETE FROM ejercicio_musculo WHERE ejercicio_id = ?', values: [id] },
      ...(musculoId
        ? [
            {
              statement:
                'INSERT OR IGNORE INTO ejercicio_musculo (ejercicio_id, musculo_id, factor) VALUES (?, ?, 1.00)',
              values: [id, musculoId],
            },
          ]
        : []),
    ]);
  }

  private async validar(ficha: FichaEjercicioPropio): Promise<FichaEjercicioPropio> {
    const nombre = ficha.nombre.trim();
    if (nombre.length === 0 || nombre.length > 150) {
      throw new Error('Escribe un nombre de entre 1 y 150 caracteres.');
    }
    const equipo = ficha.equipo?.trim() || null;
    if (equipo && equipo.length > 50) throw new Error('El equipo admite hasta 50 caracteres.');
    const notas = ficha.notas?.trim() || null;
    if (notas && notas.length > 16000) throw new Error('Las notas admiten hasta 16 000 caracteres.');
    const enfasis = ficha.enfasis ?? null;
    if (enfasis && !ENFASIS.includes(enfasis)) throw new Error('El énfasis indicado no es válido.');

    for (const [campo, tabla, valor] of [
      ['músculo', 'musculo', ficha.musculoId],
      ['patrón articular', 'patron_articular', ficha.patronArticularId],
    ] as const) {
      if (!valor) continue;
      const [existe] = await this.db.consultar<{ id: string }>(`SELECT id FROM ${tabla} WHERE id = ?`, [valor]);
      if (!existe) throw new Error(`El ${campo} del catálogo no existe.`);
    }

    return {
      nombre,
      musculoId: ficha.musculoId ?? null,
      patronArticularId: ficha.patronArticularId ?? null,
      enfasis,
      equipo,
      notas,
    };
  }

  private aDominio(f: FilaEjercicioPropio): EjercicioPropio {
    return {
      id: f.id,
      nombre: f.nombre,
      musculoId: f.musculo_id,
      patronArticularId: f.patron_articular_id,
      enfasis: f.enfasis,
      equipo: f.equipo,
      notas: f.notas,
      version: f.version,
      eliminado: !!f.deleted_at,
      pendiente: f.sync_rev > f.sync_ok_rev && !f.sync_conflicto_json,
      conflicto: !!f.sync_conflicto_json,
      error: f.sync_error,
    };
  }
}
