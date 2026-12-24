import { TestBed } from '@angular/core/testing';
import { Preferences } from '@capacitor/preferences';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiService, ErrorApi } from '../api.service';
import { CuentaService } from '../cuenta.service';

import {
  construirPaqueteDesdeTabla,
  generarCsvDesdePaquete,
  leerArchivoTabular,
  generarXlsxDesdePaquete,
  leerWorkbookDesdeBuffer,
  parsearCsv,
  serializarCsv,
  sugerirMapeoColumnas,
} from './conversor-tabular';
import { PortabilidadService } from './portabilidad.service';
import type { CatalogoPortabilidad, PaquetePortabilidad, ResultadoImportacion } from './tipos';
import { validarPaquete } from './validador';

vi.mock('@capacitor/preferences', () => ({ Preferences: { get: vi.fn(), set: vi.fn(), remove: vi.fn() } }));

const MUSCULO_CUADRICEPS = '11111111-1111-4111-8111-111111111111';
const PATRON_RODILLA = '22222222-2222-4222-8222-222222222222';
const EJ_SENTADILLA = '33333333-3333-4333-8333-333333333333';

const CATALOGO: CatalogoPortabilidad = {
  musculos: [{ id: MUSCULO_CUADRICEPS, nombre: 'Cuádriceps' }],
  patrones: [{ id: PATRON_RODILLA, nombre: 'Extensión de rodilla' }],
  ejercicios: [
    {
      id: EJ_SENTADILLA,
      nombre: 'Sentadilla con barra',
      musculo_id: MUSCULO_CUADRICEPS,
      patron_articular_id: PATRON_RODILLA,
    },
  ],
};

function paqueteEjemplo(): PaquetePortabilidad {
  return {
    formato: 1,
    ejerciciosPropios: [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        eliminado: false,
        ficha: {
          nombre: 'Prensa inclinada',
          musculoId: MUSCULO_CUADRICEPS,
          patronArticularId: PATRON_RODILLA,
          enfasis: 'ESTIRADO',
          equipo: 'Máquina',
          notas: 'Bajar controlado',
        },
        factores: [{ musculoId: MUSCULO_CUADRICEPS, factor: 1.0 }],
      },
    ],
    columnas: [
      {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        eliminada: false,
        ficha: { nombre: 'Descanso', tipo: 'NUMERO', unidad: 's', orden: 0 },
      },
      {
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        eliminada: false,
        ficha: { nombre: 'Tempo', tipo: 'TEXTO', unidad: null, orden: 1 },
      },
    ],
    rutinas: [
      {
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        eliminada: false,
        nombre: 'Pierna A',
        diaSemana: 1,
        orden: 0,
        ejercicios: [
          {
            id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
            ejercicioId: EJ_SENTADILLA,
            seriesObjetivo: 3,
            notas: 'Rango completo',
          },
        ],
      },
    ],
    sesiones: [
      {
        id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
        datos: {
          version: 0,
          rutinaId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          inicio: '2026-12-23T12:00:00.000Z',
          fin: '2026-12-23T13:05:00.000Z',
          energia: 4,
          estres: 2,
          alimentacion: 5,
          notas: 'Buen entrenamiento',
          ejercicios: [
            {
              id: '12121212-1212-4121-8121-121212121212',
              ejercicioId: EJ_SENTADILLA,
              notas: 'Calentar bien',
              series: [
                {
                  id: '34343434-3434-4343-8343-343434343434',
                  numero: 1,
                  pesoKg: 100,
                  repeticiones: 8,
                  rir: 2,
                  completada: true,
                  notas: 'Sólida',
                  valoresColumnas: [
                    { columnaId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', valorNumero: 120 },
                    { columnaId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', valorTexto: '3-1-1' },
                  ],
                },
                {
                  id: '56565656-5656-4565-8565-565656565656',
                  numero: 2,
                  pesoKg: 100,
                  repeticiones: 6,
                  rir: 1,
                  completada: false,
                  notas: null,
                  valoresColumnas: [],
                },
              ],
            },
          ],
        },
      },
    ],
  };
}

describe('Portabilidad Excel / CSV / JSON', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parsea y serializa CSV RFC 4180 con punto y coma, comillas y BOM UTF-8', () => {
    const csv = serializarCsv(
      ['Fecha', 'Ejercicio', 'Notas'],
      [{ Fecha: '23/12/2026', Ejercicio: 'Sentadilla con barra', Notas: 'Dura; "muy buena"\nsegunda línea' }],
      ';',
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const { cabeceras, filas } = parsearCsv(csv);
    expect(cabeceras).toEqual(['Fecha', 'Ejercicio', 'Notas']);
    expect(filas).toHaveLength(1);
    expect(filas[0]['Notas']).toBe('Dura; "muy buena"\nsegunda línea');
  });

  it('construye un paquete válido desde CSV detectando ejercicio propio, factor 1.00 y columnas personalizadas', () => {
    const csv = [
      'Fecha;Rutina;Ejercicio;Músculo;Peso (kg);Reps;RIR;Completada;Notas;Descanso (s);Tempo',
      '23/12/2026;Pierna A;Sentadilla con barra;Cuádriceps;80,5;10;2;SI;Profunda;90;3-1-1',
      '23/12/2026;Pierna A;Hack squat casera;Cuádriceps;60;12;1;SI;Controlada;120;2-0-2',
    ].join('\n');

    const { cabeceras, filas } = parsearCsv(csv);
    const mapeo = sugerirMapeoColumnas(cabeceras, filas);
    expect(mapeo.inicio).toBe('Fecha');
    expect(mapeo.pesoKg).toBe('Peso (kg)');
    expect(mapeo.columnasExtra.map((c) => c.nombre)).toEqual(['Descanso', 'Tempo']);
    expect(mapeo.columnasExtra.map((c) => c.tipo)).toEqual(['NUMERO', 'TEXTO']);

    const { paquete, validacion } = construirPaqueteDesdeTabla(
      { cabeceras, filas, origen: 'csv', nombreArchivo: 'entreno.csv' },
      mapeo,
      CATALOGO,
    );

    expect(validacion.valido).toBe(true);
    expect(validacion.errores).toEqual([]);
    expect(paquete.ejerciciosPropios).toHaveLength(1);
    expect(paquete.ejerciciosPropios[0].ficha.nombre).toBe('Hack squat casera');
    expect(paquete.ejerciciosPropios[0].factores).toEqual([{ musculoId: MUSCULO_CUADRICEPS, factor: 1.0 }]);
    expect(paquete.columnas).toHaveLength(2);
    expect(paquete.rutinas).toHaveLength(1);
    expect(validacion.vistaPrevia.sesiones).toBe(1);
    expect(validacion.vistaPrevia.series).toBe(2);
    expect(validacion.vistaPrevia.valoresColumna).toBe(4);
    expect(validacion.vistaPrevia.volumenTotalKg).toBe(1525);
  });

  it('exporta e importa Excel (.xlsx) sin pérdida conservando definiciones, notas, valores y volumen', () => {
    const original = paqueteEjemplo();
    const xlsxBytes = generarXlsxDesdePaquete(original, CATALOGO);
    const leido = leerWorkbookDesdeBuffer(xlsxBytes, 'gymapp-entrenamientos.xlsx');

    expect(leido.paqueteNativo).toEqual(original);
    const validacion = validarPaquete(leido.paqueteNativo, CATALOGO);
    expect(validacion.valido).toBe(true);
    expect(validacion.vistaPrevia.volumenTotalKg).toBe(800);
    expect(validacion.vistaPrevia.series).toBe(2);
    expect(validacion.vistaPrevia.seriesCompletadas).toBe(1);
    expect(validacion.vistaPrevia.valoresColumna).toBe(2);
  });

  it('exporta CSV con columnas dinámicas y filas completas', () => {
    const csv = generarCsvDesdePaquete(paqueteEjemplo(), CATALOGO);
    const { cabeceras, filas } = parsearCsv(csv);
    expect(cabeceras).toContain('col:Descanso (s)');
    expect(cabeceras).toContain('col:Tempo');
    expect(filas).toHaveLength(2);
    expect(filas[0]['peso_kg']).toBe('100');
    expect(filas[0]['col:Descanso (s)']).toBe('120');
    expect(filas[0]['col:Tempo']).toBe('3-1-1');
    expect(filas[1]['completada']).toBe('NO');
  });

  it('recupera el paquete CSV completo con Unicode, notas largas y texto que parece fórmula', async () => {
    const original = paqueteEjemplo();
    const sesion = original.sesiones[0];
    sesion.datos.notas = '  =texto de prueba\n' + 'ñ🏋️'.repeat(3100);
    const archivo = new File([generarCsvDesdePaquete(original, CATALOGO)], 'gymapp.csv');
    const leido = await leerArchivoTabular(archivo);
    expect(leido.paqueteNativo).toEqual(original);
    expect(leido.filas[0]['sesion_notas']).toMatch(/^'/);
    expect(leido.cabeceras).not.toContain('__gymapp_contenido');
    const excel = generarXlsxDesdePaquete(original, CATALOGO);
    expect(leerWorkbookDesdeBuffer(excel).paqueteNativo).toEqual(original);
  });

  it('recupera un CSV vacío y rechaza un respaldo con un fragmento perdido', async () => {
    const vacio: PaquetePortabilidad = { formato: 1, sesiones: [], rutinas: [], ejerciciosPropios: [], columnas: [] };
    expect((await leerArchivoTabular(new File([generarCsvDesdePaquete(vacio)], 'gymapp.csv'))).paqueteNativo).toEqual(
      vacio,
    );
    const { cabeceras } = parsearCsv(generarCsvDesdePaquete(paqueteEjemplo(), CATALOGO));
    await expect(leerArchivoTabular(new File([serializarCsv(cabeceras, [])], 'incompleto.csv'))).rejects.toThrow(
      'incompleto',
    );
  });

  it('detecta errores de validación según el contrato', () => {
    const invalido = paqueteEjemplo();
    invalido.rutinas[0].eliminada = true; // Una rutina eliminada no puede tener ejercicios.
    invalido.sesiones[0].datos.version = 2; // Debe ser 0 al importar.
    invalido.sesiones[0].datos.ejercicios[0].series[0].valoresColumnas![0] = {
      columnaId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      valorTexto: 'no es numero',
    };
    const res = validarPaquete(invalido, CATALOGO);
    expect(res.valido).toBe(false);
    expect(res.errores.length).toBeGreaterThanOrEqual(3);
  });

  it('muestra errores en fechas imposibles, decimales de más y objetos nulos', () => {
    const { cabeceras, filas } = parsearCsv(
      'Fecha,Ejercicio,Peso (kg),Reps\n30/02/2026,Sentadilla con barra,20,10\n23/12/2026,Sentadilla con barra,12.345,2.5',
    );
    const resultado = construirPaqueteDesdeTabla(
      { cabeceras, filas, origen: 'csv', nombreArchivo: 'inválido.csv' },
      sugerirMapeoColumnas(cabeceras, filas),
      CATALOGO,
    );
    expect(resultado.validacion.valido).toBe(false);
    expect(resultado.validacion.errores.some((error) => error.ruta === 'fila 2')).toBe(true);
    expect(resultado.validacion.errores.some((error) => error.ruta.endsWith('.pesoKg'))).toBe(true);
    expect(resultado.validacion.errores.some((error) => error.ruta.endsWith('.repeticiones'))).toBe(true);
    expect(validarPaquete({ ...paqueteEjemplo(), sesiones: [null] }, CATALOGO).valido).toBe(false);
  });

  it('conserva el UUID de importación para reintento idempotente ante error de red', async () => {
    const apiMock = { get: vi.fn(), put: vi.fn() };
    const ctx = { usuarioId: 'user-1', token: 'jwt-1', epoch: 1 };
    const cuentaMock = {
      contextoSync: vi.fn().mockResolvedValue(ctx),
      sesionCoincide: vi.fn().mockReturnValue(true),
    };
    const store = new Map<string, string>();
    vi.spyOn(Preferences, 'set').mockImplementation(async ({ key, value }) => {
      store.set(key, value);
    });
    vi.spyOn(Preferences, 'get').mockImplementation(async ({ key }) => ({
      value: store.get(key) ?? null,
    }));
    vi.spyOn(Preferences, 'remove').mockImplementation(async ({ key }) => {
      store.delete(key);
    });

    TestBed.configureTestingModule({
      providers: [
        PortabilidadService,
        { provide: ApiService, useValue: apiMock },
        { provide: CuentaService, useValue: cuentaMock },
      ],
    });
    const service = TestBed.inject(PortabilidadService);
    const paquete = paqueteEjemplo();

    apiMock.put.mockRejectedValueOnce(new ErrorApi(0, 'Sin conexión'));
    await expect(service.importarEnServidor(paquete, '99999999-9999-4999-8999-999999999999')).rejects.toMatchObject({
      status: 0,
    });
    expect((await service.obtenerImportacionPendiente())?.importacionId).toBe('99999999-9999-4999-8999-999999999999');
    await expect(service.importarEnServidor(paquete)).rejects.toThrow('importación pendiente');
    apiMock.put.mockRejectedValueOnce(new ErrorApi(502, 'Respuesta de proxy perdida'));
    await expect(service.reintentarPendiente()).rejects.toMatchObject({ status: 502 });
    expect((await service.obtenerImportacionPendiente())?.importacionId).toBe('99999999-9999-4999-8999-999999999999');
    cuentaMock.sesionCoincide.mockReturnValueOnce(false);
    await expect(service.reintentarPendiente()).rejects.toMatchObject({ status: 401 });
    expect(apiMock.put).toHaveBeenCalledTimes(2);

    const ok: ResultadoImportacion = {
      importacionId: '99999999-9999-4999-8999-999999999999',
      repetida: true,
      ejerciciosPropios: 1,
      columnas: 2,
      rutinas: 1,
      sesiones: 1,
      series: 2,
      valoresColumna: 2,
    };
    apiMock.put.mockResolvedValueOnce(ok);
    const res = await service.reintentarPendiente();
    expect(res.repetida).toBe(true);
    expect(apiMock.put).toHaveBeenLastCalledWith(
      '/api/entrenamientos/importaciones/99999999-9999-4999-8999-999999999999',
      paquete,
      'jwt-1',
    );
    expect(await service.obtenerImportacionPendiente()).toBeNull();
  });
});
