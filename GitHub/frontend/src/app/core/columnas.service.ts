import { Injectable, inject } from '@angular/core';

import { DatabaseService } from './db/database.service';
import { ahora, nuevoId } from './db/util';
import { PerfilService } from './perfil.service';

export type TipoColumna = 'NUMERO' | 'TEXTO';

export interface FichaColumna {
  nombre: string;
  tipo: TipoColumna;
  unidad: string | null;
  orden: number;
}

export interface ColumnaPersonalizada extends FichaColumna {
  id: string;
  version: number;
  eliminada: boolean;
  pendiente: boolean;
  conflicto: boolean;
  error: string | null;
}

export interface ValorColumna {
  columnaId: string;
  valorNumero: number | null;
  valorTexto: string | null;
}

interface FilaColumna {
  id: string;
  nombre: string;
  tipo: TipoColumna;
  unidad: string | null;
  orden: number;
  version: number;
  sync_rev: number;
  sync_ok_rev: number;
  sync_conflicto_json: string | null;
  sync_error: string | null;
  deleted_at: string | null;
}

/** Definiciones de columnas personalizadas y valores por serie en SQLite. */
@Injectable({ providedIn: 'root' })
export class ColumnasService {
  private readonly db = inject(DatabaseService);
  private readonly perfil = inject(PerfilService);

  private get usuarioId(): string {
    const id = this.perfil.perfil()?.id;
    if (!id) throw new Error('No hay perfil cargado');
    return id;
  }

  async listar(incluirArchivadas = false): Promise<ColumnaPersonalizada[]> {
    const filas = await this.db.consultar<FilaColumna>(
      `SELECT id, nombre, tipo, unidad, orden, version, sync_rev, sync_ok_rev, sync_conflicto_json, sync_error,
              deleted_at
         FROM columna_personalizada
        WHERE usuario_id = ? ${incluirArchivadas ? '' : 'AND deleted_at IS NULL'}
        ORDER BY orden, id`,
      [this.usuarioId],
    );
    return filas.map((f) => this.aDominio(f));
  }

  /** Columnas que aparecen en una sesión: activas más las referenciadas por sus valores históricos. */
  async listarParaSesion(sesionId: string): Promise<ColumnaPersonalizada[]> {
    const filas = await this.db.consultar<FilaColumna>(
      `SELECT DISTINCT c.id, c.nombre, c.tipo, c.unidad, c.orden, c.version, c.sync_rev, c.sync_ok_rev,
                      c.sync_conflicto_json, c.sync_error, c.deleted_at
         FROM columna_personalizada c
         LEFT JOIN valor_columna vc ON vc.columna_id = c.id
         LEFT JOIN serie sr ON sr.id = vc.serie_id
         LEFT JOIN sesion_ejercicio se ON se.id = sr.sesion_ejercicio_id
        WHERE c.usuario_id = ?
          AND (c.deleted_at IS NULL OR (se.sesion_id = ? AND sr.deleted_at IS NULL AND se.deleted_at IS NULL))
        ORDER BY c.orden, c.id`,
      [this.usuarioId, sesionId],
    );
    return filas.map((f) => this.aDominio(f));
  }

  async crear(ficha: FichaColumna): Promise<string> {
    const validada = this.validar(ficha);
    const id = nuevoId();
    const t = ahora();
    await this.db.ejecutar(
      `INSERT INTO columna_personalizada
         (id, usuario_id, nombre, tipo, unidad, orden, version, sync_rev, sync_ok_rev, sync_operacion,
          created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 1, 0, 'PUT', ?, ?)`,
      [id, this.usuarioId, validada.nombre, validada.tipo, validada.unidad, validada.orden, t, t],
    );
    return id;
  }

  async editar(id: string, ficha: FichaColumna): Promise<void> {
    const [fila] = await this.db.consultar<Pick<FilaColumna, 'tipo' | 'deleted_at' | 'sync_conflicto_json'>>(
      'SELECT tipo, deleted_at, sync_conflicto_json FROM columna_personalizada WHERE id = ? AND usuario_id = ?',
      [id, this.usuarioId],
    );
    if (!fila) throw new Error('La columna no existe o no pertenece a tu cuenta');
    if (fila.sync_conflicto_json) {
      throw new Error('Resuelve primero el conflicto de sincronización de esta columna');
    }
    if (fila.deleted_at) throw new Error('Una columna archivada no se puede editar');

    const validada = this.validar({ ...ficha, tipo: fila.tipo });
    await this.db.ejecutar(
      `UPDATE columna_personalizada
          SET nombre = ?, unidad = ?, orden = ?, sync_rev = sync_rev + 1, sync_operacion = 'PUT',
              sync_error = NULL, updated_at = ?
        WHERE id = ? AND usuario_id = ?`,
      [validada.nombre, validada.unidad, validada.orden, ahora(), id, this.usuarioId],
    );
  }

  async archivar(id: string): Promise<void> {
    const t = ahora();
    await this.db.ejecutar(
      `UPDATE columna_personalizada
          SET deleted_at = ?, sync_rev = sync_rev + 1, sync_operacion = 'DELETE', sync_error = NULL, updated_at = ?
        WHERE id = ? AND usuario_id = ? AND deleted_at IS NULL`,
      [t, t, id, this.usuarioId],
    );
  }

  async valoresDeSesion(sesionId: string): Promise<Record<string, Record<string, ValorColumna>>> {
    const filas = await this.db.consultar<{
      serie_id: string;
      columna_id: string;
      valor_numero: number | null;
      valor_texto: string | null;
    }>(
      `SELECT vc.serie_id, vc.columna_id, vc.valor_numero, vc.valor_texto
         FROM valor_columna vc
         JOIN serie sr ON sr.id = vc.serie_id
         JOIN sesion_ejercicio se ON se.id = sr.sesion_ejercicio_id
         JOIN sesion s ON s.id = se.sesion_id
         JOIN columna_personalizada c ON c.id = vc.columna_id AND c.usuario_id = s.usuario_id
        WHERE s.id = ? AND s.usuario_id = ? AND s.deleted_at IS NULL
          AND sr.deleted_at IS NULL AND se.deleted_at IS NULL`,
      [sesionId, this.usuarioId],
    );
    const resultado: Record<string, Record<string, ValorColumna>> = {};
    for (const f of filas) {
      (resultado[f.serie_id] ??= {})[f.columna_id] = {
        columnaId: f.columna_id,
        valorNumero: f.valor_numero,
        valorTexto: f.valor_texto,
      };
    }
    return resultado;
  }

  /** Guarda o borra el valor de una columna en una serie y marca la sesión como pendiente. */
  async guardarValor(serieId: string, columna: ColumnaPersonalizada, entrada: string): Promise<void> {
    const usuario = this.usuarioId;
    const [filaSerie] = await this.db.consultar<{ sesion_id: string; tipo: TipoColumna }>(
      `SELECT s.id AS sesion_id, c.tipo FROM serie sr JOIN sesion_ejercicio se ON se.id = sr.sesion_ejercicio_id
         JOIN sesion s ON s.id = se.sesion_id
         JOIN columna_personalizada c ON c.id = ? AND c.usuario_id = s.usuario_id AND c.deleted_at IS NULL
        WHERE sr.id = ? AND s.usuario_id = ? AND s.deleted_at IS NULL
          AND sr.deleted_at IS NULL AND se.deleted_at IS NULL`,
      [columna.id, serieId, usuario],
    );
    if (!filaSerie) throw new Error('La serie o columna no está disponible en tu cuenta.');

    let valorNumero: number | null = null;
    let valorTexto: string | null = null;
    const limpio = entrada.trim();
    if (limpio !== '') {
      if (filaSerie.tipo === 'NUMERO') {
        const numero = Number(limpio.replace(',', '.'));
        if (
          !/^[+-]?(?:\d+(?:[.,]\d{1,2})?|[.,]\d{1,2})$/.test(limpio) ||
          numero < -99999999.99 ||
          numero > 99999999.99
        ) {
          throw new Error('Escribe un número entre -99999999.99 y 99999999.99, con hasta dos decimales.');
        }
        valorNumero = Number(numero.toFixed(2));
      } else {
        if (limpio.length > 255) throw new Error('El texto admite hasta 255 caracteres.');
        valorTexto = limpio;
      }
    }

    const t = ahora();
    await this.db.lote([
      { statement: 'DELETE FROM valor_columna WHERE serie_id = ? AND columna_id = ?', values: [serieId, columna.id] },
      ...(limpio !== ''
        ? [
            {
              statement: `INSERT INTO valor_columna
                             (serie_id, columna_id, valor_numero, valor_texto, updated_at)
                           VALUES (?, ?, ?, ?, ?)`,
              values: [serieId, columna.id, valorNumero, valorTexto, t],
            },
          ]
        : []),
      { statement: 'UPDATE serie SET sync_valores = 1, updated_at = ? WHERE id = ?', values: [t, serieId] },
      {
        statement: `UPDATE sesion
                       SET sync_rev = sync_rev + 1, sync_operacion = 'PUT', sync_error = NULL, updated_at = ?
                     WHERE id = ? AND usuario_id = ? AND deleted_at IS NULL`,
        values: [t, filaSerie.sesion_id, usuario],
      },
    ]);
  }

  private validar(ficha: FichaColumna): FichaColumna {
    const nombre = ficha.nombre.trim();
    if (nombre.length === 0 || nombre.length > 50) {
      throw new Error('Escribe un nombre de entre 1 y 50 caracteres.');
    }
    if (ficha.tipo !== 'NUMERO' && ficha.tipo !== 'TEXTO') throw new Error('El tipo indicado no es válido.');
    const unidad = ficha.unidad?.trim() || null;
    if (unidad && unidad.length > 20) throw new Error('La unidad admite hasta 20 caracteres.');
    const orden = Number(ficha.orden);
    if (!Number.isInteger(orden) || orden < 0 || orden > 32767) {
      throw new Error('El orden debe ser un entero entre 0 y 32767.');
    }
    return { nombre, tipo: ficha.tipo, unidad, orden };
  }

  private aDominio(f: FilaColumna): ColumnaPersonalizada {
    return {
      id: f.id,
      nombre: f.nombre,
      tipo: f.tipo,
      unidad: f.unidad,
      orden: f.orden,
      version: f.version,
      eliminada: !!f.deleted_at,
      pendiente: f.sync_rev > f.sync_ok_rev && !f.sync_conflicto_json,
      conflicto: !!f.sync_conflicto_json,
      error: f.sync_error,
    };
  }
}
