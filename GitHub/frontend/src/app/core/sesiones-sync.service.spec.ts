import { TestBed } from '@angular/core/testing';
import type { capSQLiteSet } from '@capacitor-community/sqlite';
// @ts-expect-error sql.js no incluye definiciones de tipos (.d.ts) en devDependencies.
import initSqlJs from 'sql.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiService, ErrorApi } from './api.service';
import { compararSerie } from './comparativa';
import { CuentaService } from './cuenta.service';
import { DatabaseService } from './db/database.service';
import { MIGRACIONES } from './db/esquema';
import { PerfilService } from './perfil.service';
import { type SesionRemota, SesionesSyncService } from './sesiones-sync.service';
import { type Serie, SesionesService } from './sesiones.service';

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
const SESION_1 = '55555555-5555-4555-8555-555555555555';
const SESION_2 = '66666666-6666-4666-8666-666666666666';
const EJERCICIO_SESION_1 = 'aaaa1111-1111-4111-8111-111111111111';
const EJERCICIO_SESION_2 = 'aaaa2222-2222-4222-8222-222222222222';
const SERIE_1 = 'bbbb1111-1111-4111-8111-111111111111';
const SERIE_2 = 'bbbb2222-2222-4222-8222-222222222222';
const SERIE_3 = 'bbbb3333-3333-4333-8333-333333333333';
const SERIE_4 = 'bbbb4444-4444-4444-8444-444444444444';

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
      while (stmt.step()) filas.push(stmt.getAsObject() as T);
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
        if (s.statement) this.sqlite.run(s.statement, (s.values ?? []) as (string | number | null)[]);
      }
      this.sqlite.exec('COMMIT;');
      return Promise.resolve();
    } catch (e) {
      this.sqlite.exec('ROLLBACK;');
      return Promise.reject(e);
    }
  }
}

function remota(
  id: string,
  version: number,
  inicio: string,
  peso: number,
  repeticiones: number,
  ids: { ejercicio: string; series: [string, string] } = { ejercicio: EJERCICIO_SESION_1, series: [SERIE_1, SERIE_2] },
): SesionRemota {
  return {
    id,
    eliminada: false,
    datos: {
      version,
      rutinaId: null,
      inicio,
      fin: inicio,
      energia: null,
      estres: null,
      alimentacion: null,
      notas: null,
      ejercicios: [
        {
          id: ids.ejercicio,
          ejercicioId: EJ_1,
          notas: null,
          series: [
            {
              id: ids.series[0],
              numero: 1,
              pesoKg: peso,
              repeticiones,
              rir: 2,
              completada: true,
              notas: null,
              valoresColumnas: [],
            },
            {
              id: ids.series[1],
              numero: 2,
              pesoKg: peso + 5,
              repeticiones: repeticiones - 1,
              rir: 3,
              completada: true,
              notas: null,
              valoresColumnas: [],
            },
          ],
        },
      ],
    },
  };
}

describe('SesionesService y SesionesSyncService (C3–C7)', () => {
  let sqlite: SqlJsDatabase;
  let dbStub: SqlJsDatabaseStub;
  let sesiones: SesionesService;
  let sync: SesionesSyncService;
  let perfil: PerfilService;
  let sesionActual: { usuarioId: string; token: string; epoch: number } | null;

  const apiMock = { get: vi.fn(), put: vi.fn(), delete: vi.fn() };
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

  function pagina(sesionesRemotas: SesionRemota[], siguienteCursor: string | null = null) {
    return { sesiones: sesionesRemotas, siguienteCursor };
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    const SQL = await initSqlJs();
    sqlite = new SQL.Database();
    sqlite.exec('PRAGMA foreign_keys = ON;');
    for (const m of MIGRACIONES) sqlite.exec(`${m.sql}\nPRAGMA user_version = ${m.version};`);
    sqlite.run(
      `INSERT INTO usuario (id, email, nombre, nivel) VALUES (?, 'a@ejemplo.com', 'Usuario A', 'PRINCIPIANTE'),
                                                             (?, 'b@ejemplo.com', 'Usuario B', 'PRINCIPIANTE')`,
      [USUARIO_A, USUARIO_B],
    );
    sqlite.run(`INSERT INTO ejercicio (id, nombre) VALUES (?, 'Sentadilla'), (?, 'Curl femoral')`, [EJ_1, EJ_2]);

    dbStub = new SqlJsDatabaseStub(sqlite);
    TestBed.configureTestingModule({
      providers: [
        SesionesService,
        SesionesSyncService,
        PerfilService,
        { provide: DatabaseService, useValue: dbStub },
        { provide: ApiService, useValue: apiMock },
        { provide: CuentaService, useValue: cuentaMock },
      ],
    });
    perfil = TestBed.inject(PerfilService);
    sesiones = TestBed.inject(SesionesService);
    sync = TestBed.inject(SesionesSyncService);
    activarUsuario(USUARIO_A, 'token-a', 1);
  });

  afterEach(() => {
    sqlite.close();
  });

  it('envía un entrenamiento creado sin conexión, confirma sin duplicar series en el reintento', async () => {
    const id = await sesiones.iniciar(null);
    await sesiones.agregarEjercicio(id, EJ_1, 0);
    const cargada = await sesiones.obtener(id);
    const serie = cargada!.ejercicios[0].series[0];
    await sesiones.guardarSerie({ ...serie, peso_kg: 50, repeticiones: 10, completada: true });
    await sesiones.finalizar(id);

    const payloads: unknown[] = [];
    apiMock.get.mockResolvedValue(pagina([]));
    apiMock.put.mockImplementation((_ruta: string, cuerpo: Record<string, unknown>) => {
      payloads.push(cuerpo);
      return Promise.resolve({ id, eliminada: false, datos: { ...cuerpo, version: 1 } });
    });

    const res = await sync.sincronizar();
    expect(res.estado).toBe('ok');
    expect(res.enviadas).toBe(1);
    expect(payloads).toHaveLength(1);
    const enviado = payloads[0] as { version: number; ejercicios: { series: Serie[] }[] };
    expect(enviado.version).toBe(0);
    expect(enviado.ejercicios[0].series[0]).toMatchObject({
      id: serie.id,
      numero: 1,
      pesoKg: 50,
      repeticiones: 10,
      completada: true,
    });
    const [fila] = await dbStub.consultar<{
      version: number;
      sync_rev: number;
      sync_ok_rev: number;
      sync_operacion: string | null;
    }>('SELECT version, sync_rev, sync_ok_rev, sync_operacion FROM sesion WHERE id = ?', [id]);
    expect(fila.version).toBe(1);
    expect(fila.sync_ok_rev).toBe(fila.sync_rev);
    expect(fila.sync_operacion).toBeNull();

    const confirmada = { id, eliminada: false, datos: { ...enviado, version: 1 } } as unknown as SesionRemota;
    apiMock.get.mockResolvedValue(pagina([confirmada]));
    const res2 = await sync.sincronizar();
    expect(res2.enviadas).toBe(0);
    expect(apiMock.put).toHaveBeenCalledTimes(1);
    expect(
      (await dbStub.consultar<{ n: number }>('SELECT COUNT(*) AS n FROM serie WHERE deleted_at IS NULL')).at(0)?.n,
    ).toBe(3);
  });

  it('descarga el historial paginado sin pisar pendientes y reconstruye la comparativa', async () => {
    const inicioVieja = '2026-12-20T10:00:00.000Z';
    const inicioRemota = '2026-12-22T10:00:00.000Z';
    sqlite.run(
      `INSERT INTO sesion (id, usuario_id, inicio, fin, version, sync_rev, sync_ok_rev, sync_operacion,
                           created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, 1, 1, NULL, ?, ?)`,
      [SESION_1, USUARIO_A, inicioVieja, inicioVieja, inicioVieja, inicioVieja],
    );
    sqlite.run(
      `INSERT INTO sesion_ejercicio (id, sesion_id, ejercicio_id, orden, created_at, updated_at)
       VALUES (?, ?, ?, 0, ?, ?)`,
      [EJERCICIO_SESION_1, SESION_1, EJ_1, inicioVieja, inicioVieja],
    );
    sqlite.run(
      `INSERT INTO serie (id, sesion_ejercicio_id, numero, peso_kg, repeticiones, completada, created_at, updated_at)
       VALUES (?, ?, 1, 40, 10, 1, ?, ?)`,
      [SERIE_1, EJERCICIO_SESION_1, inicioVieja, inicioVieja],
    );

    // Otra instalación subió una sesión más reciente; el listado viene en dos páginas.
    const nueva = remota(SESION_2, 1, inicioRemota, 50, 10, {
      ejercicio: EJERCICIO_SESION_2,
      series: [SERIE_3, SERIE_4],
    });
    apiMock.get
      .mockResolvedValueOnce(pagina([nueva], `${inicioRemota},${SESION_2}`))
      .mockResolvedValueOnce(pagina([remota(SESION_1, 1, inicioVieja, 40, 10)]));

    const res = await sync.sincronizar();
    expect(res.estado).toBe('ok');
    expect(res.aplicadas).toBe(2);
    expect(apiMock.get.mock.calls[0][0]).toBe('/api/sesiones?limite=50');
    expect(apiMock.get.mock.calls[1][0]).toBe(
      `/api/sesiones?cursor=${encodeURIComponent(`${inicioRemota},${SESION_2}`)}`,
    );
    expect(apiMock.put).not.toHaveBeenCalled();

    const descargada = await sesiones.obtener(SESION_2);
    expect(descargada?.ejercicios[0].series.map((s) => s.id)).toEqual([SERIE_3, SERIE_4]);
    expect(
      (
        await dbStub.consultar<{ n: number }>('SELECT COUNT(*) AS n FROM serie WHERE sesion_ejercicio_id = ?', [
          EJERCICIO_SESION_2,
        ])
      ).at(0)?.n,
    ).toBe(2);

    // La comparativa de una sesión posterior usa las series recién descargadas.
    const idPosterior = await sesiones.iniciar(null);
    await sesiones.agregarEjercicio(idPosterior, EJ_1, 0);
    const posterior = await sesiones.obtener(idPosterior);
    const anterior = posterior!.ejercicios[0].anteriores[1];
    expect(anterior).toMatchObject({ peso_kg: 50, repeticiones: 10 });
    expect(compararSerie({ peso_kg: 52, repeticiones: 10 }, anterior)).toBe('SUPERADO');
  });

  it('detecta 409, conserva el borrador y permite guardar una copia con UUID nuevos', async () => {
    const inicio = '2026-12-22T09:00:00.000Z';
    const id = await sesiones.iniciar(null);
    await sesiones.agregarEjercicio(id, EJ_1, 0);
    const cargada = await sesiones.obtener(id);
    const serie = cargada!.ejercicios[0].series[0];
    await sesiones.guardarSerie({ ...serie, peso_kg: 60, repeticiones: 8, completada: true });

    const remotaConflicto = remota(id, 3, inicio, 45, 12);
    apiMock.put.mockRejectedValue(new ErrorApi(409, 'Conflicto de versión o identificador de sesión'));
    apiMock.get.mockResolvedValueOnce(pagina([])).mockResolvedValueOnce(remotaConflicto);

    const res = await sync.sincronizar();
    expect(res.estado).toBe('conflicto');
    expect(res.conflictos).toBe(1);
    const [conflicto] = await sync.listarConflictos();
    expect(conflicto.versionRemota).toBe(3);
    expect((await sesiones.obtener(id))!.ejercicios[0].series[0].peso_kg).toBe(60);

    const copiaId = await sync.guardarCopiaLocal(id);
    const copia = await sesiones.obtener(copiaId);
    expect(copia?.ejercicios[0].series[0]).toMatchObject({ peso_kg: 60, repeticiones: 8, completada: true });
    expect(copia?.ejercicios[0].series[0].id).not.toBe(serie.id);
    expect((await sesiones.obtener(id))!.ejercicios[0].series[0].peso_kg).toBe(45);
    expect(await sync.listarConflictos()).toEqual([]);
  });

  it('propaga borrados con versión y nunca aplica sesiones de otra cuenta', async () => {
    const inicio = '2026-12-21T10:00:00.000Z';
    sqlite.run(
      `INSERT INTO sesion (id, usuario_id, inicio, fin, version, sync_rev, sync_ok_rev, sync_operacion,
                           created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, 1, 1, NULL, ?, ?)`,
      [SESION_1, USUARIO_A, inicio, inicio, inicio, inicio],
    );
    await sesiones.descartar(SESION_1);
    apiMock.get.mockResolvedValue(pagina([]));
    apiMock.delete.mockResolvedValue({ id: SESION_1, eliminada: true, datos: { version: 2 } });

    const res = await sync.sincronizar();
    expect(res.estado).toBe('ok');
    expect(apiMock.delete).toHaveBeenCalledWith(`/api/sesiones/${SESION_1}?version=1`, 'token-a');
    const [fila] = await dbStub.consultar<{ deleted_at: string | null; version: number; sync_ok_rev: number }>(
      'SELECT deleted_at, version, sync_ok_rev FROM sesion WHERE id = ?',
      [SESION_1],
    );
    expect(fila.deleted_at).not.toBeNull();
    expect(fila.version).toBe(2);
    expect(fila.sync_ok_rev).toBe(2);

    apiMock.get.mockResolvedValue(pagina([remota(SESION_2, 1, inicio, 70, 5)]));
    sqlite.run(
      `INSERT INTO sesion (id, usuario_id, inicio, version, sync_rev, sync_ok_rev, sync_operacion,
                           created_at, updated_at)
       VALUES (?, ?, ?, 0, 1, 0, 'PUT', ?, ?)`,
      [SESION_2, USUARIO_B, inicio, inicio, inicio],
    );
    await sync.sincronizar();
    expect(apiMock.put).not.toHaveBeenCalled();
    const [ajena] = await dbStub.consultar<{ usuario_id: string }>('SELECT usuario_id FROM sesion WHERE id = ?', [
      SESION_2,
    ]);
    expect(ajena.usuario_id).toBe(USUARIO_B);
  });
});
