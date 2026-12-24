import { TestBed } from '@angular/core/testing';
import type { capSQLiteSet } from '@capacitor-community/sqlite';
// @ts-expect-error sql.js no incluye definiciones de tipos (.d.ts) en devDependencies.
import initSqlJs from 'sql.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiService, ErrorApi } from './api.service';
import { CuentaService } from './cuenta.service';
import { DatabaseService } from './db/database.service';
import { MIGRACIONES } from './db/esquema';
import { PerfilService } from './perfil.service';
import { type RutinaRemota, RutinasSyncService } from './rutinas-sync.service';
import { RutinasService } from './rutinas.service';

interface SqlJsStatement {
  bind(params?: (string | number | null)[]): void;
  step(): boolean;
  getAsObject(): Record<string, unknown>;
  free(): void;
}

interface SqlJsDatabase {
  exec(sql: string): void;
  run(sql: string, params?: (string | number | null)[]): void;
  prepare(sql: string): SqlJsStatement;
  close(): void;
}

const USUARIO_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USUARIO_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const EJ_1 = '11111111-1111-4111-8111-111111111111';
const EJ_2 = '22222222-2222-4222-8222-222222222222';
const RUTINA_1 = '3e82c1bf-e406-43ce-96bd-ac1d7672b39f';
const FILA_1 = 'aaec79dc-1851-4612-abc8-5ed9f9551483';
const FILA_2 = 'bbec79dc-1851-4612-abc8-5ed9f9551484';
const SESION_1 = '55555555-5555-4555-8555-555555555555';

class SqlJsDatabaseStub {
  constructor(private readonly sqlite: SqlJsDatabase) {}

  iniciar(): Promise<void> {
    return Promise.resolve();
  }

  consultar<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const stmt = this.sqlite.prepare(sql);
    try {
      stmt.bind(params as (string | number | null)[]);
      const filas: T[] = [];
      while (stmt.step()) {
        filas.push(stmt.getAsObject() as T);
      }
      return Promise.resolve(filas);
    } finally {
      stmt.free();
    }
  }

  ejecutar(sql: string, params: unknown[] = []): Promise<void> {
    this.sqlite.run(sql, params as (string | number | null)[]);
    return Promise.resolve();
  }

  lote(sentencias: capSQLiteSet[]): Promise<void> {
    this.sqlite.exec('BEGIN TRANSACTION;');
    try {
      for (const s of sentencias) {
        if (s.statement) {
          this.sqlite.run(s.statement, (s.values ?? []) as (string | number | null)[]);
        }
      }
      this.sqlite.exec('COMMIT;');
      return Promise.resolve();
    } catch (e) {
      this.sqlite.exec('ROLLBACK;');
      return Promise.reject(e);
    }
  }
}

describe('RutinasService y RutinasSyncService (G4)', () => {
  let sqlite: SqlJsDatabase;
  let dbStub: SqlJsDatabaseStub;
  let rutinas: RutinasService;
  let sync: RutinasSyncService;
  let perfil: PerfilService;
  let sesionActual: { usuarioId: string; token: string; epoch: number } | null;

  const apiMock = {
    get: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  };

  const cuentaMock = {
    contextoSync: vi.fn(() => Promise.resolve(sesionActual)),
    sesionCoincide: vi.fn(
      (ctx: { usuarioId: string; token: string; epoch: number }) =>
        !!sesionActual &&
        sesionActual.usuarioId === ctx.usuarioId &&
        sesionActual.token === ctx.token &&
        sesionActual.epoch === ctx.epoch,
    ),
  };

  function activarUsuario(usuarioId: string, token: string, epoch: number): void {
    sesionActual = { usuarioId, token, epoch };
    perfil.perfil.set({
      id: usuarioId,
      email: usuarioId === USUARIO_A ? 'a@ejemplo.com' : 'b@ejemplo.com',
      nombre: usuarioId === USUARIO_A ? 'Usuario A' : 'Usuario B',
      nivel: 'PRINCIPIANTE',
      pesoCorporalKg: null,
      objetivo: null,
      diasPorSemana: null,
    });
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    const SQL = await initSqlJs();
    sqlite = new SQL.Database();
    sqlite.exec('PRAGMA foreign_keys = ON;');
    for (const m of MIGRACIONES) {
      sqlite.exec(`${m.sql}\nPRAGMA user_version = ${m.version};`);
    }
    sqlite.run(
      `INSERT INTO usuario (id, email, nombre, nivel) VALUES (?, 'a@ejemplo.com', 'Usuario A', 'PRINCIPIANTE'),
                                                             (?, 'b@ejemplo.com', 'Usuario B', 'PRINCIPIANTE')`,
      [USUARIO_A, USUARIO_B],
    );
    sqlite.run(`INSERT INTO ejercicio (id, nombre) VALUES (?, 'Sentadilla'), (?, 'Curl femoral')`, [EJ_1, EJ_2]);

    dbStub = new SqlJsDatabaseStub(sqlite);
    TestBed.configureTestingModule({
      providers: [
        RutinasService,
        RutinasSyncService,
        PerfilService,
        { provide: DatabaseService, useValue: dbStub },
        { provide: ApiService, useValue: apiMock },
        { provide: CuentaService, useValue: cuentaMock },
      ],
    });

    perfil = TestBed.inject(PerfilService);
    rutinas = TestBed.inject(RutinasService);
    sync = TestBed.inject(RutinasSyncService);
    activarUsuario(USUARIO_A, 'token-a', 1);
  });

  afterEach(() => {
    sqlite.close();
  });

  it('aísla rutinas entre cuentas al consultar, editar y eliminar por UUID', async () => {
    await rutinas.guardar({
      id: RUTINA_1,
      nombre: 'Pierna A',
      dia_semana: 1,
      ejercicios: [
        { id: FILA_1, ejercicio_id: EJ_1, nombre: 'Sentadilla', patron: null, series_objetivo: 3, notas: null },
      ],
    });

    activarUsuario(USUARIO_B, 'token-b', 2);
    expect(await rutinas.obtener(RUTINA_1)).toBeNull();
    await expect(
      rutinas.guardar({
        id: RUTINA_1,
        nombre: 'Hackeada',
        dia_semana: 2,
        ejercicios: [{ id: FILA_2, ejercicio_id: EJ_2, nombre: 'Curl', patron: null, series_objetivo: 3, notas: null }],
      }),
    ).rejects.toThrow();

    await rutinas.eliminar(RUTINA_1);
    activarUsuario(USUARIO_A, 'token-a', 3);
    expect((await rutinas.obtener(RUTINA_1))?.nombre).toBe('Pierna A');
  });

  it('sincroniza creación, conserva orden/UUID al reordenar y protege sesiones al borrar', async () => {
    await rutinas.guardar({
      id: RUTINA_1,
      nombre: 'Pierna A',
      dia_semana: 1,
      ejercicios: [
        { id: FILA_1, ejercicio_id: EJ_1, nombre: 'Sentadilla', patron: null, series_objetivo: 3, notas: null },
        { id: FILA_2, ejercicio_id: EJ_2, nombre: 'Curl', patron: null, series_objetivo: 4, notas: 'Lento' },
      ],
    });
    // Registrar sesión asociada a la rutina
    sqlite.run(`INSERT INTO sesion (id, usuario_id, rutina_id, inicio) VALUES (?, ?, ?, '2026-12-20T10:00:00.000Z')`, [
      SESION_1,
      USUARIO_A,
      RUTINA_1,
    ]);

    apiMock.get.mockResolvedValueOnce([]);
    apiMock.put.mockResolvedValueOnce({
      id: RUTINA_1,
      version: 1,
      eliminada: false,
      nombre: 'Pierna A',
      diaSemana: 1,
      orden: 0,
      ejercicios: [
        { id: FILA_1, ejercicioId: EJ_1, seriesObjetivo: 3, notas: null },
        { id: FILA_2, ejercicioId: EJ_2, seriesObjetivo: 4, notas: 'Lento' },
      ],
    } satisfies RutinaRemota);

    const res1 = await sync.sincronizar();
    expect(res1.estado).toBe('ok');
    expect(res1.enviadas).toBe(1);
    expect(apiMock.put).toHaveBeenCalledWith(
      `/api/rutinas/${RUTINA_1}`,
      expect.objectContaining({ version: 0, nombre: 'Pierna A' }),
      'token-a',
    );

    // Reordenar conservando UUID de filas
    const actual = (await rutinas.obtener(RUTINA_1))!;
    await rutinas.guardar({ ...actual, ejercicios: [actual.ejercicios[1], actual.ejercicios[0]] });

    apiMock.get.mockResolvedValueOnce([]);
    apiMock.put.mockResolvedValueOnce({
      id: RUTINA_1,
      version: 2,
      eliminada: false,
      nombre: 'Pierna A',
      diaSemana: 1,
      orden: 0,
      ejercicios: [
        { id: FILA_2, ejercicioId: EJ_2, seriesObjetivo: 4, notas: 'Lento' },
        { id: FILA_1, ejercicioId: EJ_1, seriesObjetivo: 3, notas: null },
      ],
    } satisfies RutinaRemota);

    await sync.sincronizar();
    const putPayload = apiMock.put.mock.calls[1][1] as RutinaRemota;
    expect(putPayload.version).toBe(1);
    expect(putPayload.ejercicios.map((e) => e.id)).toEqual([FILA_2, FILA_1]);

    // Borrado lógico envía DELETE y conserva la sesión
    await rutinas.eliminar(RUTINA_1);
    apiMock.get.mockResolvedValueOnce([]);
    apiMock.delete.mockResolvedValueOnce({
      id: RUTINA_1,
      version: 3,
      eliminada: true,
      nombre: 'Pierna A',
      diaSemana: 1,
      orden: 0,
      ejercicios: [],
    } satisfies RutinaRemota);

    await sync.sincronizar();
    expect(apiMock.delete).toHaveBeenCalledWith(`/api/rutinas/${RUTINA_1}?version=2`, 'token-a');
    expect(await rutinas.obtener(RUTINA_1)).toBeNull();
    const [ses] = await dbStub.consultar<{ id: string }>('SELECT id FROM sesion WHERE id = ?', [SESION_1]);
    expect(ses?.id).toBe(SESION_1);
  });

  it('descarta en local una rutina nunca enviada (version 0) sin llamar DELETE', async () => {
    await rutinas.guardar({
      id: RUTINA_1,
      nombre: 'Temporal',
      dia_semana: null,
      ejercicios: [
        { id: FILA_1, ejercicio_id: EJ_1, nombre: 'Sentadilla', patron: null, series_objetivo: 3, notas: null },
      ],
    });
    await rutinas.eliminar(RUTINA_1);

    apiMock.get.mockResolvedValueOnce([]);
    await sync.sincronizar();
    expect(apiMock.put).not.toHaveBeenCalled();
    expect(apiMock.delete).not.toHaveBeenCalled();
  });

  it('conserva cola ante falta de red (0) y no limpia cambios editados durante el envío', async () => {
    await rutinas.guardar({
      id: RUTINA_1,
      nombre: 'Pierna v1',
      dia_semana: 1,
      ejercicios: [
        { id: FILA_1, ejercicio_id: EJ_1, nombre: 'Sentadilla', patron: null, series_objetivo: 3, notas: null },
      ],
    });

    apiMock.get.mockRejectedValueOnce(new ErrorApi(0, 'Sin conexión'));
    const sinRed = await sync.sincronizar();
    expect(sinRed.estado).toBe('sin_conexion');
    expect(sync.pendientes()).toBe(1);

    // Simula edición del usuario mientras el PUT está en vuelo
    apiMock.get.mockResolvedValueOnce([]);
    apiMock.put.mockImplementationOnce(async () => {
      await rutinas.guardar({
        id: RUTINA_1,
        nombre: 'Pierna v2 en vuelo',
        dia_semana: 1,
        ejercicios: [
          { id: FILA_1, ejercicio_id: EJ_1, nombre: 'Sentadilla', patron: null, series_objetivo: 4, notas: null },
        ],
      });
      return {
        id: RUTINA_1,
        version: 1,
        eliminada: false,
        nombre: 'Pierna v1',
        diaSemana: 1,
        orden: 0,
        ejercicios: [{ id: FILA_1, ejercicioId: EJ_1, seriesObjetivo: 3, notas: null }],
      } satisfies RutinaRemota;
    });

    await sync.sincronizar();
    const [fila] = await dbStub.consultar<{ nombre: string; version: number; sync_rev: number; sync_ok_rev: number }>(
      'SELECT nombre, version, sync_rev, sync_ok_rev FROM rutina WHERE id = ?',
      [RUTINA_1],
    );
    expect(fila.nombre).toBe('Pierna v2 en vuelo');
    expect(fila.version).toBe(1);
    expect(fila.sync_rev).toBeGreaterThan(fila.sync_ok_rev);
  });

  it('ante 409 conserva el borrador, guarda la remota y permite guardar copia con UUID nuevos', async () => {
    await rutinas.guardar({
      id: RUTINA_1,
      nombre: 'Local',
      dia_semana: 1,
      ejercicios: [
        { id: FILA_1, ejercicio_id: EJ_1, nombre: 'Sentadilla', patron: null, series_objetivo: 3, notas: null },
      ],
    });

    const remota: RutinaRemota = {
      id: RUTINA_1,
      version: 2,
      eliminada: false,
      nombre: 'Servidor',
      diaSemana: 3,
      orden: 0,
      ejercicios: [{ id: FILA_2, ejercicioId: EJ_2, seriesObjetivo: 5, notas: null }],
    };

    apiMock.get.mockResolvedValueOnce([]);
    apiMock.put.mockRejectedValueOnce(new ErrorApi(409, 'Conflicto de versión'));
    apiMock.get.mockResolvedValueOnce(remota);

    const res = await sync.sincronizar();
    expect(res.estado).toBe('conflicto');
    expect(sync.conflictos()).toBe(1);
    expect((await rutinas.obtener(RUTINA_1))?.nombre).toBe('Local');

    // Opción 3: guardar copia con UUID nuevos y restaurar la remota en el original
    const copiaId = await sync.guardarCopiaLocal(RUTINA_1);
    expect(copiaId).not.toBe(RUTINA_1);

    const original = (await rutinas.obtener(RUTINA_1))!;
    const copia = (await rutinas.obtener(copiaId))!;
    expect(original.nombre).toBe('Servidor');
    expect(original.ejercicios[0].id).toBe(FILA_2);
    expect(copia.nombre).toBe('Local (copia)');
    expect(copia.ejercicios[0].id).not.toBe(FILA_1);
    expect(copia.version).toBe(0);
    expect(sync.conflictos()).toBe(0);
  });

  it('detiene sincronización ante 401 y ante cambio de cuenta en vuelo', async () => {
    await rutinas.guardar({
      id: RUTINA_1,
      nombre: 'De A',
      dia_semana: 1,
      ejercicios: [
        { id: FILA_1, ejercicio_id: EJ_1, nombre: 'Sentadilla', patron: null, series_objetivo: 3, notas: null },
      ],
    });

    apiMock.get.mockRejectedValueOnce(new ErrorApi(401, 'Sesión expirada'));
    expect((await sync.sincronizar()).estado).toBe('sin_autorizacion');
    expect(sync.pendientes()).toBe(1);

    // Cambio a cuenta B mientras GET de A está en vuelo: no aplica nada de A en B ni toca filas
    apiMock.get.mockImplementationOnce(async () => {
      activarUsuario(USUARIO_B, 'token-b', 2);
      return [
        {
          id: RUTINA_1,
          version: 9,
          eliminada: false,
          nombre: 'De otro lado',
          diaSemana: 2,
          orden: 0,
          ejercicios: [{ id: FILA_2, ejercicioId: EJ_2, seriesObjetivo: 3, notas: null }],
        } satisfies RutinaRemota,
      ];
    });
    const resCambio = await sync.sincronizar();
    expect(resCambio.estado).toBe('sin_autorizacion');
    activarUsuario(USUARIO_A, 'token-a', 3);
    expect((await rutinas.obtener(RUTINA_1))?.nombre).toBe('De A');
  });

  it('permite aceptar remota, sobrescribir con local y registra error 400 sin perder borrador', async () => {
    await rutinas.guardar({
      id: RUTINA_1,
      nombre: 'Local conflicto',
      dia_semana: 1,
      ejercicios: [
        { id: FILA_1, ejercicio_id: EJ_1, nombre: 'Sentadilla', patron: null, series_objetivo: 3, notas: null },
      ],
    });

    const remota: RutinaRemota = {
      id: RUTINA_1,
      version: 4,
      eliminada: false,
      nombre: 'Remota v4',
      diaSemana: 4,
      orden: 0,
      ejercicios: [{ id: FILA_2, ejercicioId: EJ_2, seriesObjetivo: 5, notas: null }],
    };

    // 409 -> sobrescribirConLocal reenvía con version 4
    apiMock.get.mockResolvedValueOnce([]);
    apiMock.put.mockRejectedValueOnce(new ErrorApi(409, 'Conflicto'));
    apiMock.get.mockResolvedValueOnce(remota);
    await sync.sincronizar();

    await sync.sobrescribirConLocal(RUTINA_1);
    apiMock.get.mockResolvedValueOnce([]);
    apiMock.put.mockRejectedValueOnce(new ErrorApi(400, 'Datos inválidos'));
    const res400 = await sync.sincronizar();
    expect(res400.estado).toBe('error');
    expect((apiMock.put.mock.calls[1][1] as { version: number }).version).toBe(4);
    expect((await rutinas.obtener(RUTINA_1))?.sync_error).toBe('Datos inválidos');

    // Nuevo 409 -> aceptarRemota reemplaza borrador local y limpia conflicto
    apiMock.get.mockResolvedValueOnce([]);
    apiMock.put.mockRejectedValueOnce(new ErrorApi(409, 'Conflicto'));
    apiMock.get.mockResolvedValueOnce(remota);
    await sync.sincronizar();
    await sync.aceptarRemota(RUTINA_1);
    const final = (await rutinas.obtener(RUTINA_1))!;
    expect(final.nombre).toBe('Remota v4');
    expect(final.version).toBe(4);
    expect(sync.conflictos()).toBe(0);
    expect(sync.pendientes()).toBe(0);
  });

  it('no pisa cambios locales pendientes al descargar el listado remoto ni mezcla cuentas al descargar', async () => {
    await rutinas.guardar({
      id: RUTINA_1,
      nombre: 'Local pendiente de A',
      dia_semana: 1,
      ejercicios: [
        { id: FILA_1, ejercicio_id: EJ_1, nombre: 'Sentadilla', patron: null, series_objetivo: 3, notas: null },
      ],
    });

    // Descarga en cuenta A contiene versión remota más nueva: no debe pisar el borrador pendiente
    apiMock.get.mockResolvedValueOnce([
      {
        id: RUTINA_1,
        version: 5,
        eliminada: false,
        nombre: 'Remota no debe pisar',
        diaSemana: 2,
        orden: 0,
        ejercicios: [{ id: FILA_2, ejercicioId: EJ_2, seriesObjetivo: 5, notas: null }],
      } satisfies RutinaRemota,
    ]);
    apiMock.put.mockRejectedValueOnce(new ErrorApi(0, 'Se cortó antes del PUT'));
    await sync.sincronizar();
    expect((await rutinas.obtener(RUTINA_1))?.nombre).toBe('Local pendiente de A');

    // Cuenta B recibe el mismo UUID desde su listado: no debe tocar la fila de A
    activarUsuario(USUARIO_B, 'token-b', 2);
    apiMock.get.mockResolvedValueOnce([
      {
        id: RUTINA_1,
        version: 9,
        eliminada: true,
        nombre: 'Intento B',
        diaSemana: null,
        orden: 0,
        ejercicios: [],
      } satisfies RutinaRemota,
    ]);
    await sync.sincronizar();

    activarUsuario(USUARIO_A, 'token-a', 3);
    expect((await rutinas.obtener(RUTINA_1))?.nombre).toBe('Local pendiente de A');
  });

  it('impide sobrescribir una rutina eliminada en servidor y permite listar conflictos de borrado local', async () => {
    await rutinas.guardar({
      id: RUTINA_1,
      nombre: 'Editada local',
      dia_semana: 1,
      ejercicios: [
        { id: FILA_1, ejercicio_id: EJ_1, nombre: 'Sentadilla', patron: null, series_objetivo: 3, notas: null },
      ],
    });

    const remotaEliminada: RutinaRemota = {
      id: RUTINA_1,
      version: 3,
      eliminada: true,
      nombre: 'Editada local',
      diaSemana: 1,
      orden: 0,
      ejercicios: [],
    };

    apiMock.get.mockResolvedValueOnce([]);
    apiMock.put.mockRejectedValueOnce(new ErrorApi(409, 'Eliminada en servidor'));
    apiMock.get.mockResolvedValueOnce(remotaEliminada);
    expect((await sync.sincronizar()).estado).toBe('conflicto');

    const lista = await sync.listarConflictos();
    expect(lista).toHaveLength(1);
    expect(lista[0].eliminadaRemota).toBe(true);
    expect(lista[0].eliminadaLocal).toBe(false);
    await expect(sync.sobrescribirConLocal(RUTINA_1)).rejects.toThrow();

    const copiaId = await sync.guardarCopiaLocal(RUTINA_1);
    expect(await rutinas.obtener(RUTINA_1)).toBeNull();
    expect((await rutinas.obtener(copiaId))?.nombre).toBe('Editada local (copia)');
  });

  it('corta la sincronización si falla GET de detalle tras un 409 por red o sesión', async () => {
    await rutinas.guardar({
      id: RUTINA_1,
      nombre: 'Local',
      dia_semana: 1,
      ejercicios: [
        { id: FILA_1, ejercicio_id: EJ_1, nombre: 'Sentadilla', patron: null, series_objetivo: 3, notas: null },
      ],
    });

    apiMock.get.mockResolvedValueOnce([]);
    apiMock.put.mockRejectedValueOnce(new ErrorApi(409, 'Conflicto'));
    apiMock.get.mockRejectedValueOnce(new ErrorApi(401, 'Expirada'));

    expect((await sync.sincronizar()).estado).toBe('sin_autorizacion');
  });
});
