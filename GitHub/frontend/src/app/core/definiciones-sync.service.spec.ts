import { TestBed } from '@angular/core/testing';
import type { capSQLiteSet } from '@capacitor-community/sqlite';
// @ts-expect-error sql.js no incluye definiciones de tipos (.d.ts) en devDependencies.
import initSqlJs from 'sql.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiService, ErrorApi } from './api.service';
import { ColumnasService } from './columnas.service';
import { CuentaService } from './cuenta.service';
import { DatabaseService } from './db/database.service';
import { MIGRACIONES } from './db/esquema';
import { type ColumnaRemota, DefinicionesSyncService, type EjercicioPropioRemoto } from './definiciones-sync.service';
import { EjerciciosPropiosService } from './ejercicios-propios.service';
import { EjerciciosService } from './ejercicios.service';
import { PerfilService } from './perfil.service';
import { type SesionRemota, SesionesSyncService } from './sesiones-sync.service';
import { SesionesService } from './sesiones.service';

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

interface FichaApi {
  [clave: string]: unknown;
}

class ApiFalsa {
  readonly llamadas: string[] = [];
  readonly ejercicios = new Map<string, EjercicioPropioRemoto>();
  readonly columnas = new Map<string, ColumnaRemota>();
  readonly sesiones = new Map<string, SesionRemota>();
  readonly valoresEnviados = new Map<
    string,
    SesionRemota['datos']['ejercicios'][number]['series'][number]['valoresColumnas']
  >();
  antesDeConfirmarSesion?: () => Promise<void>;

  get<T>(ruta: string): Promise<T> {
    this.llamadas.push(`GET ${ruta}`);
    if (ruta === '/api/ejercicios/propios') {
      return Promise.resolve([...this.ejercicios.values()].sort((a, b) => a.id.localeCompare(b.id)) as T);
    }
    if (ruta === '/api/columnas') {
      return Promise.resolve(
        [...this.columnas.values()].sort((a, b) => a.ficha.orden - b.ficha.orden || a.id.localeCompare(b.id)) as T,
      );
    }
    if (ruta.startsWith('/api/sesiones?')) {
      return Promise.resolve({ sesiones: [...this.sesiones.values()], siguienteCursor: null } as T);
    }
    throw new ErrorApi(404, `Ruta no simulada: ${ruta}`);
  }

  put<T>(ruta: string, cuerpo: FichaApi): Promise<T> {
    this.llamadas.push(`PUT ${ruta}`);
    if (ruta.startsWith('/api/ejercicios/propios/')) {
      const id = ruta.split('/').pop()!;
      const actual = this.ejercicios.get(id);
      this.comprobarVersion(actual?.version ?? 0, Number(cuerpo['version']), actual?.ficha, cuerpo['ficha'], id);
      const remota: EjercicioPropioRemoto = {
        id,
        version: (actual?.version ?? 0) + 1,
        eliminado: false,
        ficha: cuerpo['ficha'] as EjercicioPropioRemoto['ficha'],
      };
      this.ejercicios.set(id, remota);
      return Promise.resolve(remota as T);
    }
    if (ruta.startsWith('/api/columnas/')) {
      const id = ruta.split('/').pop()!;
      const actual = this.columnas.get(id);
      this.comprobarVersion(actual?.version ?? 0, Number(cuerpo['version']), actual?.ficha, cuerpo['ficha'], id);
      const remota: ColumnaRemota = {
        id,
        version: (actual?.version ?? 0) + 1,
        eliminada: false,
        ficha: cuerpo['ficha'] as ColumnaRemota['ficha'],
      };
      this.columnas.set(id, remota);
      return Promise.resolve(remota as T);
    }
    if (ruta.startsWith('/api/sesiones/')) {
      const id = ruta.split('/').pop()!;
      const actual = this.sesiones.get(id);
      this.comprobarVersion(actual?.datos.version ?? 0, Number(cuerpo['version']), undefined, undefined, id);
      const datos = structuredClone(cuerpo as unknown as SesionRemota['datos']);
      const valoresAnteriores = new Map<
        string,
        SesionRemota['datos']['ejercicios'][number]['series'][number]['valoresColumnas']
      >();
      for (const e of actual?.datos.ejercicios ?? []) {
        for (const sr of e.series) valoresAnteriores.set(sr.id, sr.valoresColumnas);
      }
      for (const e of datos.ejercicios ?? []) {
        for (const sr of e.series) {
          this.valoresEnviados.set(sr.id, sr.valoresColumnas);
          if (sr.valoresColumnas === undefined || sr.valoresColumnas === null) {
            sr.valoresColumnas = valoresAnteriores.get(sr.id) ?? [];
          }
        }
      }
      const remota: SesionRemota = {
        id,
        eliminada: false,
        datos: { ...datos, version: (actual?.datos.version ?? 0) + 1 },
      };
      this.sesiones.set(id, remota);
      const antesDeConfirmar = this.antesDeConfirmarSesion;
      this.antesDeConfirmarSesion = undefined;
      return Promise.resolve(antesDeConfirmar?.()).then(() => remota as T);
    }
    throw new ErrorApi(404, `Ruta no simulada: ${ruta}`);
  }

  delete<T>(ruta: string): Promise<T> {
    this.llamadas.push(`DELETE ${ruta}`);
    const [base, query] = ruta.split('?');
    const version = Number(new URLSearchParams(query ?? '').get('version'));
    if (base.startsWith('/api/ejercicios/propios/')) {
      const id = base.split('/').pop()!;
      const actual = this.ejercicios.get(id);
      if (!actual) throw new ErrorApi(404, 'No existe');
      if (version !== actual.version) throw new ErrorApi(409, 'Versión en conflicto');
      const remota: EjercicioPropioRemoto = { ...actual, version: version + 1, eliminado: true };
      this.ejercicios.set(id, remota);
      return Promise.resolve(remota as T);
    }
    if (base.startsWith('/api/columnas/')) {
      const id = base.split('/').pop()!;
      const actual = this.columnas.get(id);
      if (!actual) throw new ErrorApi(404, 'No existe');
      if (version !== actual.version) throw new ErrorApi(409, 'Versión en conflicto');
      const remota: ColumnaRemota = { ...actual, version: version + 1, eliminada: true };
      this.columnas.set(id, remota);
      return Promise.resolve(remota as T);
    }
    throw new ErrorApi(404, `Ruta no simulada: ${ruta}`);
  }

  private comprobarVersion(
    esperada: number,
    recibida: number,
    fichaAnterior: unknown,
    fichaNueva: unknown,
    id: string,
  ): void {
    if (recibida === esperada) return;
    if (recibida < esperada && JSON.stringify(fichaAnterior) === JSON.stringify(fichaNueva)) return;
    throw new ErrorApi(409, `Versión en conflicto para ${id}`);
  }
}

const USUARIO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

async function crearSqlite(): Promise<{ sqlite: SqlJsDatabase; stub: SqlJsDatabaseStub }> {
  const SQL = await initSqlJs();
  const sqlite = new SQL.Database();
  sqlite.exec('PRAGMA foreign_keys = ON;');
  for (const m of MIGRACIONES) sqlite.exec(`${m.sql}\nPRAGMA user_version = ${m.version};`);
  sqlite.run(`INSERT INTO usuario (id, email, nombre, nivel) VALUES (?, 'a@ejemplo.com', 'A', 'PRINCIPIANTE')`, [
    USUARIO,
  ]);
  return { sqlite, stub: new SqlJsDatabaseStub(sqlite) };
}

describe('Ejercicios propios, columnas personalizadas y orden de sincronización', () => {
  let api: ApiFalsa;
  let sqliteA: SqlJsDatabase;
  let stubA: SqlJsDatabaseStub;
  let perfil: PerfilService;
  let propios: EjerciciosPropiosService;
  let columnas: ColumnasService;
  let definiciones: DefinicionesSyncService;
  let sesiones: SesionesService;
  let sesionesSync: SesionesSyncService;
  let ejerciciosService: EjerciciosService;

  async function montar(stub: SqlJsDatabaseStub): Promise<void> {
    const cuentaMock = {
      contextoSync: vi.fn(() => Promise.resolve({ usuarioId: USUARIO, token: 'token-a', epoch: 1 })),
      sesionCoincide: vi.fn(() => true),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        PerfilService,
        EjerciciosPropiosService,
        EjerciciosService,
        ColumnasService,
        DefinicionesSyncService,
        SesionesService,
        SesionesSyncService,
        { provide: DatabaseService, useValue: stub },
        { provide: ApiService, useValue: api },
        { provide: CuentaService, useValue: cuentaMock },
      ],
    });
    perfil = TestBed.inject(PerfilService);
    propios = TestBed.inject(EjerciciosPropiosService);
    columnas = TestBed.inject(ColumnasService);
    definiciones = TestBed.inject(DefinicionesSyncService);
    sesiones = TestBed.inject(SesionesService);
    sesionesSync = TestBed.inject(SesionesSyncService);
    ejerciciosService = TestBed.inject(EjerciciosService);
    perfil.perfil.set({
      id: USUARIO,
      email: 'a@ejemplo.com',
      nombre: 'A',
      nivel: 'PRINCIPIANTE',
      pesoCorporalKg: null,
      objetivo: null,
      diasPorSemana: null,
    });
  }

  beforeEach(async () => {
    api = new ApiFalsa();
    ({ sqlite: sqliteA, stub: stubA } = await crearSqlite());
    await montar(stubA);
  });

  afterEach(() => {
    sqliteA.close();
  });

  it('sube definiciones antes de sesiones, conserva valores y respeta omisión vs []', async () => {
    const ejercicioId = await propios.crear({
      nombre: 'Remo con banda',
      musculoId: null,
      patronArticularId: null,
      enfasis: null,
      equipo: 'Banda',
      notas: null,
    });
    const descansoId = await columnas.crear({ nombre: 'Descanso', tipo: 'NUMERO', unidad: 's', orden: 0 });
    const tempoId = await columnas.crear({ nombre: 'Tempo', tipo: 'TEXTO', unidad: null, orden: 1 });
    const sesionId = await sesiones.iniciar(null);
    await sesiones.agregarEjercicio(sesionId, ejercicioId, 0);
    const s = (await sesiones.obtener(sesionId))!;
    const serie = s.ejercicios[0].series[0];

    await columnas.guardarValor(
      serie.id,
      (await columnas.listar()).find((c) => c.id === descansoId)!,
      '90.5',
    );
    await columnas.guardarValor(
      serie.id,
      (await columnas.listar()).find((c) => c.id === tempoId)!,
      '3-1-1',
    );

    await definiciones.sincronizar();
    await sesionesSync.sincronizar();

    const idxPropio = api.llamadas.findIndex((l) => l === `PUT /api/ejercicios/propios/${ejercicioId}`);
    const idxDescanso = api.llamadas.findIndex((l) => l === `PUT /api/columnas/${descansoId}`);
    const idxTempo = api.llamadas.findIndex((l) => l === `PUT /api/columnas/${tempoId}`);
    const idxSesion = api.llamadas.findIndex((l) => l === `PUT /api/sesiones/${sesionId}`);
    expect(idxPropio).toBeGreaterThanOrEqual(0);
    expect(idxDescanso).toBeGreaterThanOrEqual(0);
    expect(idxTempo).toBeGreaterThanOrEqual(0);
    expect(idxSesion).toBeGreaterThan(idxPropio);
    expect(idxSesion).toBeGreaterThan(idxDescanso);
    expect(idxSesion).toBeGreaterThan(idxTempo);

    const remota = api.sesiones.get(sesionId)!;
    expect(remota.datos.ejercicios[0].series[0].valoresColumnas).toEqual(
      expect.arrayContaining([
        { columnaId: descansoId, valorNumero: 90.5, valorTexto: null },
        { columnaId: tempoId, valorNumero: null, valorTexto: '3-1-1' },
      ]),
    );
    expect(remota.datos.version).toBe(1);
    expect(api.ejercicios.get(ejercicioId)!.version).toBe(1);
    expect(api.columnas.get(descansoId)!.version).toBe(1);

    const llamadasAntesDelReintento = api.llamadas.length;
    await definiciones.sincronizar();
    await sesionesSync.sincronizar();
    expect(api.llamadas.slice(llamadasAntesDelReintento)).toEqual([
      'GET /api/ejercicios/propios',
      'GET /api/columnas',
      'GET /api/sesiones?limite=50',
    ]);
    expect(api.sesiones.get(sesionId)!.datos.version).toBe(1);

    await sesiones.guardarSerie({ ...serie, peso_kg: 40 });
    await sesionesSync.sincronizar();
    expect(api.valoresEnviados.get(serie.id)).toBeUndefined();
    expect(api.sesiones.get(sesionId)!.datos.ejercicios[0].series[0].valoresColumnas).toHaveLength(2);

    const activas = await columnas.listar();
    await columnas.guardarValor(
      serie.id,
      activas.find((c) => c.id === descansoId)!,
      '',
    );
    await columnas.guardarValor(
      serie.id,
      activas.find((c) => c.id === tempoId)!,
      '',
    );
    expect(await stubA.consultar('SELECT sync_valores FROM serie WHERE id = ?', [serie.id])).toEqual([
      { sync_valores: 1 },
    ]);
    expect(await sesionesSync.sincronizar()).toMatchObject({ estado: 'ok', enviadas: 1 });
    expect(api.valoresEnviados.get(serie.id)).toEqual([]);
    expect(api.sesiones.get(sesionId)!.datos.ejercicios[0].series[0].valoresColumnas).toEqual([]);

    const descenso = activas.find((c) => c.id === descansoId)!;
    await columnas.guardarValor(serie.id, descenso, '100');
    api.antesDeConfirmarSesion = () => columnas.guardarValor(serie.id, descenso, '110');
    await sesionesSync.sincronizar();
    expect(api.valoresEnviados.get(serie.id)).toEqual([{ columnaId: descansoId, valorNumero: 100, valorTexto: null }]);
    expect(await sesionesSync.sincronizar()).toMatchObject({ estado: 'ok', enviadas: 1 });
    expect(api.valoresEnviados.get(serie.id)).toEqual([{ columnaId: descansoId, valorNumero: 110, valorTexto: null }]);
  });

  it('descarga definiciones antes que sesiones y conserva el historial tras archivar', async () => {
    const ejercicioId = await propios.crear({
      nombre: 'Remo con banda',
      musculoId: null,
      patronArticularId: null,
      enfasis: null,
      equipo: null,
      notas: null,
    });
    const columnaId = await columnas.crear({ nombre: 'Descanso', tipo: 'NUMERO', unidad: 's', orden: 0 });
    const sesionId = await sesiones.iniciar(null);
    await sesiones.agregarEjercicio(sesionId, ejercicioId, 0);
    const serie = (await sesiones.obtener(sesionId))!.ejercicios[0].series[0];
    await columnas.guardarValor(serie.id, (await columnas.listar())[0], '90.5');
    await definiciones.sincronizar();
    await sesionesSync.sincronizar();

    await propios.archivar(ejercicioId);
    await columnas.archivar(columnaId);
    await definiciones.sincronizar();
    expect(api.ejercicios.get(ejercicioId)!.eliminado).toBe(true);
    expect(api.columnas.get(columnaId)!.eliminada).toBe(true);

    const { sqlite: sqliteB, stub: stubB } = await crearSqlite();
    await montar(stubB);
    api.llamadas.length = 0;
    await definiciones.sincronizar();
    await sesionesSync.sincronizar();
    expect(api.llamadas.findIndex((l) => l === 'GET /api/ejercicios/propios')).toBeLessThan(
      api.llamadas.findIndex((l) => l === 'GET /api/sesiones?limite=50'),
    );
    expect(api.llamadas.findIndex((l) => l === 'GET /api/columnas')).toBeLessThan(
      api.llamadas.findIndex((l) => l === 'GET /api/sesiones?limite=50'),
    );

    expect((await ejerciciosService.listar()).map((e) => e.id)).not.toContain(ejercicioId);
    expect((await columnas.listar()).map((c) => c.id)).not.toContain(columnaId);
    const historial = (await sesiones.obtener(sesionId))!;
    expect(historial.ejercicios[0].nombre).toBe('Remo con banda');
    expect((await columnas.listarParaSesion(sesionId)).map((c) => c.id)).toContain(columnaId);
    expect((await columnas.valoresDeSesion(sesionId))[serie.id][columnaId].valorNumero).toBe(90.5);
    sqliteB.close();
  });
});
