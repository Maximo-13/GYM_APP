import * as XLSX from 'xlsx';

import { nuevoId } from '../db/util';

import type {
  CatalogoPortabilidad,
  ColumnaExportada,
  ColumnaExtraMapeo,
  EjercicioPropioExportado,
  MapeoColumnas,
  PaquetePortabilidad,
  ProblemaValidacion,
  ResultadoValidacion,
  RutinaExportada,
  SerieExportada,
  SesionEjercicioExportado,
  SesionExportada,
  TablaPlana,
  TipoColumnaPersonalizada,
  ValorColumnaExportado,
} from './tipos';
import { esUuidValido, validarPaquete } from './validador';

const HOJA_ENTRENAMIENTOS = 'Entrenamientos';
const HOJA_EJERCICIOS = 'EjerciciosPropios';
const HOJA_COLUMNAS = 'Columnas';
const HOJA_RUTINAS = 'Rutinas';
const HOJA_META = '_gymapp_meta';
const CSV_PARTE = '__gymapp_parte';
const CSV_TOTAL = '__gymapp_total';
const CSV_CONTENIDO = '__gymapp_contenido';
const META_CSV = [CSV_PARTE, CSV_TOTAL, CSV_CONTENIDO];
// Los fragmentos se guardan como cadenas JSON. Así se conservan espacios y saltos de línea.
const MAX_FRAGMENTO_CSV = 10000;

const CABECERAS_BASE = [
  'sesion_id',
  'inicio',
  'fin',
  'rutina',
  'energia',
  'estres',
  'alimentacion',
  'sesion_notas',
  'ejercicio',
  'ejercicio_propio',
  'musculo',
  'ejercicio_notas',
  'serie_numero',
  'peso_kg',
  'repeticiones',
  'rir',
  'completada',
  'serie_notas',
];

function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function detectarDelimitador(texto: string): string {
  const primeraLinea = texto.split(/\r?\n/, 1)[0] ?? '';
  const candidatos = [';', ',', '\t'];
  let mejor = ',';
  let max = -1;
  for (const sep of candidatos) {
    let dentroComillas = false;
    let conteo = 0;
    for (let i = 0; i < primeraLinea.length; i++) {
      const c = primeraLinea[i];
      if (c === '"') {
        if (dentroComillas && primeraLinea[i + 1] === '"') i++;
        else dentroComillas = !dentroComillas;
      } else if (!dentroComillas && c === sep) {
        conteo++;
      }
    }
    if (conteo > max) {
      max = conteo;
      mejor = sep;
    }
  }
  return mejor;
}

/** Parser CSV RFC 4180 (soporta BOM UTF-8, comillas escapadas y autodetección de separador). */
export function parsearCsv(
  textoBruto: string,
  delimitadorForzado?: string,
): { cabeceras: string[]; filas: Record<string, string>[] } {
  const texto = textoBruto.replace(/^\uFEFF/, '');
  if (!texto.trim()) return { cabeceras: [], filas: [] };
  const sep = delimitadorForzado ?? detectarDelimitador(texto);

  const matriz: string[][] = [];
  let filaActual: string[] = [];
  let celda = '';
  let dentroComillas = false;

  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (dentroComillas) {
      if (c === '"') {
        if (texto[i + 1] === '"') {
          celda += '"';
          i++;
        } else {
          dentroComillas = false;
        }
      } else {
        celda += c;
      }
    } else if (c === '"') {
      dentroComillas = true;
    } else if (c === sep) {
      filaActual.push(celda);
      celda = '';
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      filaActual.push(celda);
      if (filaActual.some((v) => v.trim() !== '')) matriz.push(filaActual);
      filaActual = [];
      celda = '';
    } else {
      celda += c;
    }
  }
  if (dentroComillas) throw new Error('El CSV contiene una celda con comillas sin cerrar.');
  filaActual.push(celda);
  if (filaActual.some((v) => v.trim() !== '')) matriz.push(filaActual);

  if (matriz.length === 0) return { cabeceras: [], filas: [] };
  const cabecerasRaw = matriz[0].map((h, i) => h.trim() || `Columna_${i + 1}`);
  const vistos = new Map<string, number>();
  const cabeceras = cabecerasRaw.map((h) => {
    const n = (vistos.get(h) ?? 0) + 1;
    vistos.set(h, n);
    return n === 1 ? h : `${h}_${n}`;
  });

  const filas = matriz.slice(1).map((cols) => {
    const obj: Record<string, string> = {};
    cabeceras.forEach((h, idx) => {
      obj[h] = (cols[idx] ?? '').trim();
    });
    return obj;
  });

  return { cabeceras, filas };
}

/** Serializador CSV RFC 4180 con BOM UTF-8 para abrir correctamente en Excel en español. */
export function serializarCsv(cabeceras: string[], filas: Record<string, unknown>[], sep = ','): string {
  const escapar = (val: unknown): string => {
    if (val === null || val === undefined) return '';
    const s = String(val);
    if (s.includes('"') || s.includes(sep) || s.includes('\n') || s.includes('\r')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const lineas = [cabeceras.map(escapar).join(sep)];
  for (const fila of filas) {
    lineas.push(cabeceras.map((h) => escapar(fila[h])).join(sep));
  }
  return `\uFEFF${lineas.join('\r\n')}\r\n`;
}

function leerHojaComoTabla(wb: XLSX.WorkBook, nombreHoja: string, nombreArchivo: string): TablaPlana {
  const hoja = wb.Sheets[nombreHoja];
  const matriz = XLSX.utils.sheet_to_json<unknown[]>(hoja, { header: 1, raw: false, defval: '' });
  const noVacias = matriz.filter((r) => Array.isArray(r) && r.some((v) => String(v ?? '').trim() !== ''));
  if (noVacias.length === 0) {
    return {
      cabeceras: [],
      filas: [],
      origen: 'xlsx',
      nombreArchivo,
      hojasDisponibles: wb.SheetNames.filter((n) => n !== HOJA_META),
      hojaSeleccionada: nombreHoja,
      paqueteNativo: extraerPaqueteMeta(wb),
    };
  }
  const cabecerasRaw = noVacias[0].map((v, i) => String(v ?? '').trim() || `Columna_${i + 1}`);
  const vistos = new Map<string, number>();
  const cabeceras = cabecerasRaw.map((h) => {
    const n = (vistos.get(h) ?? 0) + 1;
    vistos.set(h, n);
    return n === 1 ? h : `${h}_${n}`;
  });
  const filas = noVacias.slice(1).map((cols) => {
    const obj: Record<string, string> = {};
    cabeceras.forEach((h, i) => {
      obj[h] = String(cols[i] ?? '').trim();
    });
    return obj;
  });
  return {
    cabeceras,
    filas,
    origen: 'xlsx',
    nombreArchivo,
    hojasDisponibles: wb.SheetNames.filter((n) => n !== HOJA_META),
    hojaSeleccionada: nombreHoja,
    paqueteNativo: extraerPaqueteMeta(wb),
  };
}

function extraerPaqueteMeta(wb: XLSX.WorkBook): PaquetePortabilidad | null {
  const hojaMeta = wb.Sheets[HOJA_META];
  if (!hojaMeta) return null;
  const filas = XLSX.utils.sheet_to_json<unknown[]>(hojaMeta, { header: 1, defval: '' });
  const filasMeta = filas.slice(1).map((fila) => ({
    [CSV_PARTE]: String(fila[0] ?? ''),
    [CSV_TOTAL]: String(fila[1] ?? ''),
    [CSV_CONTENIDO]: String(fila[2] ?? ''),
  }));
  return leerPaqueteCsv(filasMeta);
}

function leerPaqueteNativo(contenido: string): PaquetePortabilidad {
  try {
    const parsed = JSON.parse(contenido) as PaquetePortabilidad;
    if (parsed?.formato === 1) return parsed;
  } catch {
    // Un archivo nativo incompleto no se debe importar como tabla plana.
  }
  throw new Error('El archivo de GymApp tiene metadatos dañados o de un formato no compatible.');
}

function leerPaqueteCsv(filas: Record<string, string>[]): PaquetePortabilidad {
  const partes = new Map<number, string>();
  let total = 0;
  for (const fila of filas) {
    if (!META_CSV.some((clave) => fila[clave])) continue;
    const parte = Number(fila[CSV_PARTE]);
    const cantidad = Number(fila[CSV_TOTAL]);
    if (
      !Number.isSafeInteger(cantidad) ||
      cantidad < 1 ||
      cantidad > filas.length ||
      (total && total !== cantidad) ||
      !Number.isSafeInteger(parte) ||
      parte < 1 ||
      parte > cantidad ||
      partes.has(parte)
    ) {
      throw new Error('El respaldo CSV tiene fragmentos de GymApp incompletos o repetidos.');
    }
    let contenido: unknown;
    try {
      contenido = JSON.parse(fila[CSV_CONTENIDO]);
    } catch {
      /* Se valida debajo. */
    }
    if (typeof contenido !== 'string' || !contenido) {
      throw new Error('El respaldo CSV contiene un fragmento de GymApp dañado.');
    }
    total = cantidad;
    partes.set(parte, contenido);
  }
  if (!total || partes.size !== total) throw new Error('El respaldo CSV está incompleto.');
  return leerPaqueteNativo(Array.from({ length: total }, (_, i) => partes.get(i + 1)).join(''));
}

/** Lee un archivo CSV o Excel (.xlsx/.xls) en memoria (sin conexión). */
export async function leerArchivoTabular(archivo: File, hojaPreferida?: string): Promise<TablaPlana> {
  const nombre = archivo.name;
  const lower = nombre.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
    const texto = await archivo.text();
    const { cabeceras, filas } = parsearCsv(texto, lower.endsWith('.tsv') ? '\t' : undefined);
    if (!META_CSV.some((clave) => cabeceras.includes(clave))) {
      return { cabeceras, filas, origen: 'csv', nombreArchivo: nombre };
    }
    if (!META_CSV.every((clave) => cabeceras.includes(clave))) {
      throw new Error('Faltan columnas de metadatos del respaldo CSV.');
    }
    const visibles = cabeceras.filter((clave) => !META_CSV.includes(clave));
    return {
      cabeceras: visibles,
      filas: filas.filter((fila) => visibles.some((clave) => fila[clave])),
      origen: 'csv',
      nombreArchivo: nombre,
      paqueteNativo: leerPaqueteCsv(filas),
    };
  }
  const buffer = await archivo.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
  const visibles = wb.SheetNames.filter((n) => n !== HOJA_META);
  const elegida =
    hojaPreferida && visibles.includes(hojaPreferida)
      ? hojaPreferida
      : visibles.includes(HOJA_ENTRENAMIENTOS)
        ? HOJA_ENTRENAMIENTOS
        : (visibles[0] ?? wb.SheetNames[0]);
  return leerHojaComoTabla(wb, elegida, nombre);
}

/** Lee un buffer XLSX (útil en pruebas unitarias y Node). */
export function leerWorkbookDesdeBuffer(
  buffer: ArrayBuffer | Uint8Array,
  nombreArchivo = 'importacion.xlsx',
): TablaPlana {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
  const visibles = wb.SheetNames.filter((n) => n !== HOJA_META);
  const elegida = visibles.includes(HOJA_ENTRENAMIENTOS) ? HOJA_ENTRENAMIENTOS : (visibles[0] ?? wb.SheetNames[0]);
  return leerHojaComoTabla(wb, elegida, nombreArchivo);
}

function etiquetaColumna(col: ColumnaExportada): string {
  return col.ficha.unidad ? `col:${col.ficha.nombre} (${col.ficha.unidad})` : `col:${col.ficha.nombre}`;
}

/** Convierte un PaquetePortabilidad a tabla plana (para exportar a CSV o mostrar en hoja Excel). */
export function paqueteATabla(
  paquete: PaquetePortabilidad,
  catalogo?: CatalogoPortabilidad,
): { cabeceras: string[]; filas: Record<string, string | number | boolean>[] } {
  const nombresEj = new Map<string, { nombre: string; propio: boolean; musculo: string }>();
  const nombresMusculo = new Map<string, string>();

  for (const m of catalogo?.musculos ?? []) nombresMusculo.set(m.id, m.nombre);
  for (const e of catalogo?.ejercicios ?? []) {
    nombresEj.set(e.id, {
      nombre: e.nombre,
      propio: false,
      musculo: e.musculo_id ? (nombresMusculo.get(e.musculo_id) ?? '') : '',
    });
  }
  for (const ep of paquete.ejerciciosPropios) {
    nombresEj.set(ep.id, {
      nombre: ep.ficha.nombre,
      propio: true,
      musculo: ep.ficha.musculoId ? (nombresMusculo.get(ep.ficha.musculoId) ?? '') : '',
    });
  }

  const rutinasMap = new Map<string, string>(paquete.rutinas.map((r) => [r.id, r.nombre]));
  const columnasOrdenadas = [...paquete.columnas].sort(
    (a, b) => a.ficha.orden - b.ficha.orden || a.id.localeCompare(b.id),
  );
  const cabecerasCol = new Map<string, string>();
  const usadas = new Set(CABECERAS_BASE);
  for (const c of columnasOrdenadas) {
    let label = etiquetaColumna(c);
    let idx = 2;
    while (usadas.has(label)) {
      label = `${etiquetaColumna(c)} #${idx++}`;
    }
    usadas.add(label);
    cabecerasCol.set(c.id, label);
  }

  const cabeceras = [...CABECERAS_BASE, ...columnasOrdenadas.map((c) => cabecerasCol.get(c.id)!)];
  const filas: Record<string, string | number | boolean>[] = [];

  for (const ses of paquete.sesiones) {
    const baseSesion = {
      sesion_id: ses.id,
      inicio: ses.datos.inicio,
      fin: ses.datos.fin ?? '',
      rutina: ses.datos.rutinaId ? (rutinasMap.get(ses.datos.rutinaId) ?? ses.datos.rutinaId) : '',
      energia: ses.datos.energia ?? '',
      estres: ses.datos.estres ?? '',
      alimentacion: ses.datos.alimentacion ?? '',
      sesion_notas: ses.datos.notas ?? '',
    };

    if (ses.datos.ejercicios.length === 0) {
      filas.push({
        ...baseSesion,
        ejercicio: '',
        ejercicio_propio: '',
        musculo: '',
        ejercicio_notas: '',
        serie_numero: '',
        peso_kg: '',
        repeticiones: '',
        rir: '',
        completada: '',
        serie_notas: '',
      });
      continue;
    }

    for (const ej of ses.datos.ejercicios) {
      const metaEj = nombresEj.get(ej.ejercicioId);
      const baseEj = {
        ...baseSesion,
        ejercicio: metaEj?.nombre ?? ej.ejercicioId,
        ejercicio_propio: metaEj ? (metaEj.propio ? 'SI' : 'NO') : '',
        musculo: metaEj?.musculo ?? '',
        ejercicio_notas: ej.notas ?? '',
      };

      if (ej.series.length === 0) {
        filas.push({
          ...baseEj,
          serie_numero: '',
          peso_kg: '',
          repeticiones: '',
          rir: '',
          completada: '',
          serie_notas: '',
        });
        continue;
      }

      for (const sr of ej.series) {
        const fila: Record<string, string | number | boolean> = {
          ...baseEj,
          serie_numero: sr.numero,
          peso_kg: sr.pesoKg ?? '',
          repeticiones: sr.repeticiones ?? '',
          rir: sr.rir ?? '',
          completada: sr.completada ? 'SI' : 'NO',
          serie_notas: sr.notas ?? '',
        };
        for (const vc of sr.valoresColumnas ?? []) {
          const colHeader = cabecerasCol.get(vc.columnaId);
          if (!colHeader) continue;
          if (vc.valorNumero !== null && vc.valorNumero !== undefined) fila[colHeader] = vc.valorNumero;
          else if (vc.valorTexto !== null && vc.valorTexto !== undefined) fila[colHeader] = vc.valorTexto;
        }
        filas.push(fila);
      }
    }
  }

  return { cabeceras, filas };
}

/** Genera el CSV listo para descargar desde un paquete de portabilidad. */
export function generarCsvDesdePaquete(paquete: PaquetePortabilidad, catalogo?: CatalogoPortabilidad): string {
  const { cabeceras, filas } = paqueteATabla(paquete, catalogo);
  const contenido = JSON.stringify(paquete);
  const partes: string[] = [];
  for (let i = 0; i < contenido.length; i += MAX_FRAGMENTO_CSV) {
    partes.push(JSON.stringify(contenido.slice(i, i + MAX_FRAGMENTO_CSV)));
  }
  // La vista plana se puede abrir en una hoja de cálculo. Los metadatos preservan el texto original.
  const textoSeguro = (valor: unknown): unknown =>
    typeof valor === 'string' && /^[\s\uFEFF]*[=+\-@]/.test(valor) ? `'${valor}` : valor;
  const tabla = Array.from({ length: Math.max(filas.length, partes.length) }, (_, i) => ({
    ...Object.fromEntries(Object.entries(filas[i] ?? {}).map(([clave, valor]) => [clave, textoSeguro(valor)])),
    ...(partes[i] ? { [CSV_PARTE]: i + 1, [CSV_TOTAL]: partes.length, [CSV_CONTENIDO]: partes[i] } : {}),
  }));
  return serializarCsv([...cabeceras, ...META_CSV], tabla);
}

/**
 * Genera un libro Excel (.xlsx) con:
 * - Entrenamientos (tabla plana legible y editable)
 * - EjerciciosPropios, Columnas, Rutinas (resumen legible)
 * - _gymapp_meta (JSON exacto para ida y vuelta sin pérdida)
 */
export function generarXlsxDesdePaquete(paquete: PaquetePortabilidad, catalogo?: CatalogoPortabilidad): Uint8Array {
  const wb = XLSX.utils.book_new();
  const { cabeceras, filas } = paqueteATabla(paquete, catalogo);

  const wsEntr = XLSX.utils.json_to_sheet(filas, { header: cabeceras });
  XLSX.utils.book_append_sheet(wb, wsEntr, HOJA_ENTRENAMIENTOS);

  const wsEj = XLSX.utils.json_to_sheet(
    paquete.ejerciciosPropios.map((e) => ({
      id: e.id,
      eliminado: e.eliminado ? 'SI' : 'NO',
      nombre: e.ficha.nombre,
      musculo_id: e.ficha.musculoId ?? '',
      patron_id: e.ficha.patronArticularId ?? '',
      enfasis: e.ficha.enfasis ?? '',
      equipo: e.ficha.equipo ?? '',
      factores: e.factores.map((f) => `${f.musculoId}:${f.factor}`).join(';'),
      notas: e.ficha.notas ?? '',
    })),
    { header: ['id', 'eliminado', 'nombre', 'musculo_id', 'patron_id', 'enfasis', 'equipo', 'factores', 'notas'] },
  );
  XLSX.utils.book_append_sheet(wb, wsEj, HOJA_EJERCICIOS);

  const wsCols = XLSX.utils.json_to_sheet(
    paquete.columnas.map((c) => ({
      id: c.id,
      eliminada: c.eliminada ? 'SI' : 'NO',
      nombre: c.ficha.nombre,
      tipo: c.ficha.tipo,
      unidad: c.ficha.unidad ?? '',
      orden: c.ficha.orden,
    })),
    { header: ['id', 'eliminada', 'nombre', 'tipo', 'unidad', 'orden'] },
  );
  XLSX.utils.book_append_sheet(wb, wsCols, HOJA_COLUMNAS);

  const wsRut = XLSX.utils.json_to_sheet(
    paquete.rutinas.map((r) => ({
      id: r.id,
      eliminada: r.eliminada ? 'SI' : 'NO',
      nombre: r.nombre,
      dia_semana: r.diaSemana ?? '',
      orden: r.orden,
      ejercicios: r.ejercicios.length,
    })),
    { header: ['id', 'eliminada', 'nombre', 'dia_semana', 'orden', 'ejercicios'] },
  );
  XLSX.utils.book_append_sheet(wb, wsRut, HOJA_RUTINAS);

  const json = JSON.stringify(paquete);
  const total = Math.ceil(json.length / MAX_FRAGMENTO_CSV);
  const metaRows: (string | number)[][] = [META_CSV];
  for (let i = 0; i < json.length; i += MAX_FRAGMENTO_CSV) {
    metaRows.push([metaRows.length, total, JSON.stringify(json.slice(i, i + MAX_FRAGMENTO_CSV))]);
  }
  const wsMeta = XLSX.utils.aoa_to_sheet(metaRows);
  XLSX.utils.book_append_sheet(wb, wsMeta, HOJA_META);

  return new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
}

function parsearNumeroFlexible(valor: string | undefined): number | null {
  if (!valor) return null;
  const limpio = valor.trim().replace(',', '.');
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(limpio)) return null;
  const num = Number(limpio);
  return Number.isFinite(num) ? num : null;
}

function parsearBooleano(valor: string): boolean | null {
  if (!valor.trim()) return true;
  const n = normalizar(valor);
  if (['0', 'no', 'false', 'falso', 'pendiente', 'incompleta', 'incompleto'].includes(n)) return false;
  if (['1', 'si', 's', 'true', 'verdadero', 'hecha', 'completada', 'ok', 'x'].includes(n)) return true;
  return null;
}

function parsearFechaIso(valor: string | undefined): string | null {
  if (!valor || !valor.trim()) return null;
  const texto = valor.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(texto)) {
    return Number.isFinite(Date.parse(texto)) ? texto : null;
  }
  // YYYY-MM-DD (opcional hora)
  const ymd = texto.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (ymd) {
    const [, y, m, d, h = '12', min = '00', seg = '00'] = ymd;
    return fechaTabular(y, m, d, h, min, seg);
  }
  // DD/MM/YYYY (habitual en Excel en español)
  const dmy = texto.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (dmy) {
    const [, d, m, y, h = '12', min = '00', seg = '00'] = dmy;
    return fechaTabular(y, m, d, h, min, seg);
  }
  const ms = Date.parse(texto);
  if (Number.isFinite(ms)) return new Date(ms).toISOString();
  return null;
}

function fechaTabular(y: string, m: string, d: string, h: string, min: string, seg: string): string | null {
  const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}T${h.padStart(2, '0')}:${min}:${seg}`;
  const fecha = new Date(`${iso}Z`);
  return Number.isFinite(fecha.getTime()) && fecha.toISOString().slice(0, 19) === iso ? fecha.toISOString() : null;
}

function inferirTipoColumnaExtra(valores: string[]): TipoColumnaPersonalizada {
  const noVacios = valores.map((v) => v.trim()).filter(Boolean);
  if (noVacios.length === 0) return 'TEXTO';
  return noVacios.every((v) => parsearNumeroFlexible(v) !== null) ? 'NUMERO' : 'TEXTO';
}

function parsearEtiquetaColumnaExtra(cabecera: string): { nombre: string; unidad: string | null } {
  const sinPrefijo = cabecera.replace(/^col:/i, '').trim();
  const matchUnidad = sinPrefijo.match(/^(.+?)\s*\(([^()]+)\)$/);
  if (matchUnidad) {
    return {
      nombre: matchUnidad[1].trim().slice(0, 50),
      unidad: matchUnidad[2].trim().slice(0, 20) || null,
    };
  }
  return { nombre: sinPrefijo.slice(0, 50), unidad: null };
}

/** Sugiere automáticamente el mapeo de columnas para hojas CSV o Excel externas o propias. */
export function sugerirMapeoColumnas(cabeceras: string[], filas: Record<string, string>[]): MapeoColumnas {
  const buscar = (patrones: string[], usadas: Set<string>): string | null => {
    for (const p of patrones) {
      const encontrado = cabeceras.find((h) => !usadas.has(h) && normalizar(h) === p);
      if (encontrado) {
        usadas.add(encontrado);
        return encontrado;
      }
    }
    for (const p of patrones) {
      const encontrado = cabeceras.find((h) => !usadas.has(h) && normalizar(h).includes(p));
      if (encontrado) {
        usadas.add(encontrado);
        return encontrado;
      }
    }
    return null;
  };

  const usadas = new Set<string>();
  const mapeo: MapeoColumnas = {
    sesionId: buscar(['sesion id', 'session id', 'id sesion'], usadas),
    inicio: buscar(['inicio', 'fecha', 'date', 'start', 'dia'], usadas),
    fin: buscar(['fin', 'end', 'fecha fin'], usadas),
    rutina: buscar(['rutina', 'routine', 'plantilla', 'workout', 'entrenamiento'], usadas),
    energia: buscar(['energia', 'energy'], usadas),
    estres: buscar(['estres', 'stress'], usadas),
    alimentacion: buscar(['alimentacion', 'comida', 'nutrition'], usadas),
    sesionNotas: buscar(['sesion notas', 'notas sesion', 'session notes'], usadas),
    ejercicio: buscar(['ejercicio', 'exercise', 'movimiento'], usadas),
    musculo: buscar(['musculo', 'muscle', 'grupo muscular'], usadas),
    ejercicioNotas: buscar(['ejercicio notas', 'notas ejercicio', 'exercise notes'], usadas),
    serieNumero: buscar(['serie numero', 'serie', 'set', 'num serie', 'numero serie'], usadas),
    pesoKg: buscar(['peso kg', 'peso', 'kg', 'weight', 'carga'], usadas),
    repeticiones: buscar(['repeticiones', 'reps', 'rep'], usadas),
    rir: buscar(['rir'], usadas),
    completada: buscar(['completada', 'hecha', 'done', 'completed', 'estado'], usadas),
    serieNotas: buscar(['serie notas', 'notas serie', 'notas', 'notes', 'observaciones'], usadas),
    columnasExtra: [],
  };

  // Ignora la columna informativa `ejercicio_propio` al autodetectar extras.
  const extras = cabeceras.filter((h) => !usadas.has(h) && normalizar(h) !== 'ejercicio propio');
  const columnasExtra: ColumnaExtraMapeo[] = extras.map((cabecera) => {
    const { nombre, unidad } = parsearEtiquetaColumnaExtra(cabecera);
    const tipo = inferirTipoColumnaExtra(filas.map((f) => f[cabecera] ?? ''));
    return { cabecera, nombre: nombre || cabecera.slice(0, 50), tipo, unidad };
  });
  mapeo.columnasExtra = columnasExtra;
  return mapeo;
}

/**
 * Convierte una tabla CSV/Excel mapeada en un `PaquetePortabilidad` válido (`formato: 1`)
 * y ejecuta la validación completa con totales de vista previa.
 */
export function construirPaqueteDesdeTabla(
  tabla: TablaPlana,
  mapeo: MapeoColumnas,
  catalogo?: CatalogoPortabilidad,
): { paquete: PaquetePortabilidad; validacion: ResultadoValidacion } {
  const erroresTabla: ProblemaValidacion[] = [];
  const ejerciciosCatalogoPorId = new Set((catalogo?.ejercicios ?? []).map((e) => e.id));
  const ejerciciosCatalogoPorNombre = new Map<string, string>();
  for (const e of catalogo?.ejercicios ?? []) {
    ejerciciosCatalogoPorNombre.set(normalizar(e.nombre), e.id);
  }
  const musculosPorNombre = new Map<string, string>();
  for (const m of catalogo?.musculos ?? []) {
    musculosPorNombre.set(normalizar(m.nombre), m.id);
  }

  const ejerciciosPropios: EjercicioPropioExportado[] = [];
  const ejerciciosPropiosPorNombre = new Map<string, string>();

  const extras = mapeo.columnasExtra.filter((c) => c.cabecera && c.nombre.trim());
  const columnas: ColumnaExportada[] = extras.map((c, idx) => ({
    id: nuevoId(),
    eliminada: false,
    ficha: {
      nombre: c.nombre.trim(),
      tipo: c.tipo,
      unidad: c.unidad?.trim() || null,
      orden: idx,
    },
  }));
  const colIdPorCabecera = new Map<string, string>();
  extras.forEach((c, idx) => {
    colIdPorCabecera.set(c.cabecera, columnas[idx].id);
  });

  const rutinas: RutinaExportada[] = [];
  const rutinasPorNombre = new Map<string, RutinaExportada>();
  const ejerciciosEnRutina = new Map<string, Set<string>>();

  const resolverEjercicio = (nombreRaw: string, musculoRaw: string): string => {
    const limpio = nombreRaw.trim();
    if (esUuidValido(limpio) && ejerciciosCatalogoPorId.has(limpio)) return limpio;
    const key = normalizar(limpio);
    const idCat = ejerciciosCatalogoPorNombre.get(key);
    if (idCat) return idCat;
    const idPropio = ejerciciosPropiosPorNombre.get(key);
    if (idPropio) return idPropio;

    const musculoId = musculoRaw.trim() ? (musculosPorNombre.get(normalizar(musculoRaw)) ?? null) : null;
    const nuevo: EjercicioPropioExportado = {
      id: nuevoId(),
      eliminado: false,
      ficha: {
        nombre: limpio,
        musculoId,
        patronArticularId: null,
        enfasis: null,
        equipo: null,
        notas: null,
      },
      // PORTABILIDAD.md: si creas un ejercicio propio con músculo principal, incluye factor 1.00.
      factores: musculoId ? [{ musculoId, factor: 1.0 }] : [],
    };
    ejerciciosPropios.push(nuevo);
    ejerciciosPropiosPorNombre.set(key, nuevo.id);
    return nuevo.id;
  };

  const resolverRutina = (nombreRaw: string): string | null => {
    const limpio = nombreRaw.trim();
    if (!limpio) return null;
    const key = normalizar(limpio);
    const existente = rutinasPorNombre.get(key);
    if (existente) return existente.id;
    const rutina: RutinaExportada = {
      id: nuevoId(),
      eliminada: false,
      nombre: limpio,
      diaSemana: null,
      orden: rutinas.length,
      ejercicios: [],
    };
    rutinas.push(rutina);
    rutinasPorNombre.set(key, rutina);
    ejerciciosEnRutina.set(rutina.id, new Set<string>());
    return rutina.id;
  };

  const sesiones: SesionExportada[] = [];
  const sesionPorClave = new Map<string, SesionExportada>();
  const ejercicioActualPorSesion = new Map<string, Map<string, SesionEjercicioExportado>>();

  for (const [indice, fila] of tabla.filas.entries()) {
    const ruta = `fila ${indice + 2}`;
    const leer = (col: string | null) => (col ? (fila[col] ?? '').trim() : '');
    const leerNumero = (col: string | null): number | null => {
      const texto = leer(col);
      const numero = parsearNumeroFlexible(texto);
      if (texto && numero === null) erroresTabla.push({ ruta, mensaje: `Valor numérico inválido en ${col}.` });
      return numero;
    };
    const inicioStr = leer(mapeo.inicio);
    const finStr = leer(mapeo.fin);
    const rutinaStr = leer(mapeo.rutina);
    const sesionIdRaw = leer(mapeo.sesionId);
    const inicioIso = parsearFechaIso(inicioStr);
    const finIso = parsearFechaIso(finStr);
    if (!inicioIso || (finStr && !finIso)) {
      erroresTabla.push({
        ruta,
        mensaje: !inicioIso ? 'Fecha de inicio inválida o ausente.' : 'Fecha de fin inválida.',
      });
      continue;
    }

    const claveSesion = sesionIdRaw || `${inicioIso}|${normalizar(rutinaStr)}`;
    let sesion = sesionPorClave.get(claveSesion);
    if (!sesion) {
      const rutinaId = resolverRutina(rutinaStr);
      sesion = {
        id: esUuidValido(sesionIdRaw) ? sesionIdRaw : nuevoId(),
        datos: {
          version: 0,
          rutinaId,
          inicio: inicioIso,
          fin: finIso,
          energia: leerNumero(mapeo.energia),
          estres: leerNumero(mapeo.estres),
          alimentacion: leerNumero(mapeo.alimentacion),
          notas: leer(mapeo.sesionNotas) || null,
          ejercicios: [],
        },
      };
      sesiones.push(sesion);
      sesionPorClave.set(claveSesion, sesion);
      ejercicioActualPorSesion.set(sesion.id, new Map());
    }

    const ejercicioStr = leer(mapeo.ejercicio);
    if (!ejercicioStr) {
      if (
        [
          mapeo.serieNumero,
          mapeo.pesoKg,
          mapeo.repeticiones,
          mapeo.rir,
          mapeo.completada,
          mapeo.serieNotas,
          ...extras.map((extra) => extra.cabecera),
        ].some((col) => leer(col))
      ) {
        erroresTabla.push({ ruta, mensaje: 'Hay datos de serie sin ejercicio.' });
      }
      continue;
    }

    const ejercicioId = resolverEjercicio(ejercicioStr, leer(mapeo.musculo));
    if (sesion.datos.rutinaId) {
      const setEj = ejerciciosEnRutina.get(sesion.datos.rutinaId)!;
      if (!setEj.has(ejercicioId)) {
        setEj.add(ejercicioId);
        const rut = rutinas.find((r) => r.id === sesion!.datos.rutinaId)!;
        rut.ejercicios.push({
          id: nuevoId(),
          ejercicioId,
          seriesObjetivo: null,
          notas: null,
        });
      }
    }

    const mapaEj = ejercicioActualPorSesion.get(sesion.id)!;
    let sesionEj = mapaEj.get(ejercicioId);
    if (!sesionEj) {
      sesionEj = {
        id: nuevoId(),
        ejercicioId,
        notas: leer(mapeo.ejercicioNotas) || null,
        series: [],
      };
      sesion.datos.ejercicios.push(sesionEj);
      mapaEj.set(ejercicioId, sesionEj);
    }

    const valoresColumnas: ValorColumnaExportado[] = [];
    for (const extra of extras) {
      const raw = (fila[extra.cabecera] ?? '').trim();
      if (!raw) continue;
      const columnaId = colIdPorCabecera.get(extra.cabecera);
      if (!columnaId) continue;
      if (extra.tipo === 'NUMERO') {
        const num = parsearNumeroFlexible(raw);
        if (num !== null) valoresColumnas.push({ columnaId, valorNumero: num });
        else valoresColumnas.push({ columnaId, valorTexto: raw }); // Deja que el validador reporte el error de tipo.
      } else {
        valoresColumnas.push({ columnaId, valorTexto: raw });
      }
    }

    const completada = parsearBooleano(leer(mapeo.completada));
    if (completada === null) erroresTabla.push({ ruta, mensaje: 'Estado de serie desconocido. Usa Sí o No.' });
    const numero = leerNumero(mapeo.serieNumero) ?? sesionEj.series.length + 1;
    const serie: SerieExportada = {
      id: nuevoId(),
      numero,
      pesoKg: leerNumero(mapeo.pesoKg),
      repeticiones: leerNumero(mapeo.repeticiones),
      rir: leerNumero(mapeo.rir),
      completada: completada ?? false,
      notas: leer(mapeo.serieNotas) || null,
      ...(valoresColumnas.length > 0 ? { valoresColumnas } : {}),
    };
    sesionEj.series.push(serie);
  }

  const paquete: PaquetePortabilidad = {
    formato: 1,
    ejerciciosPropios,
    columnas,
    rutinas,
    sesiones,
  };

  const validacion = validarPaquete(paquete, catalogo);
  return {
    paquete,
    validacion: {
      ...validacion,
      valido: validacion.valido && erroresTabla.length === 0,
      errores: [...erroresTabla, ...validacion.errores],
    },
  };
}
