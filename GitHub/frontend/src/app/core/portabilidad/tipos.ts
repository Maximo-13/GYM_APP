/**
 * Tipos del contrato JSON de importación y exportación (GitHub/PORTABILIDAD.md).
 * Formato 1 versionado. Sin identificador de propietario.
 */

export type EnfasisEjercicio = 'ESTIRADO' | 'ACORTADO' | 'NEUTRO';
export type TipoColumnaPersonalizada = 'NUMERO' | 'TEXTO';

export interface FactorMusculoExportado {
  musculoId: string;
  factor: number;
}

export interface FichaEjercicioPropioExportada {
  nombre: string;
  musculoId: string | null;
  patronArticularId: string | null;
  enfasis: EnfasisEjercicio | null;
  equipo: string | null;
  notas: string | null;
}

export interface EjercicioPropioExportado {
  id: string;
  eliminado: boolean;
  ficha: FichaEjercicioPropioExportada;
  factores: FactorMusculoExportado[];
}

export interface FichaColumnaExportada {
  nombre: string;
  tipo: TipoColumnaPersonalizada;
  unidad: string | null;
  orden: number;
}

export interface ColumnaExportada {
  id: string;
  eliminada: boolean;
  ficha: FichaColumnaExportada;
}

export interface RutinaEjercicioExportado {
  id: string;
  ejercicioId: string;
  seriesObjetivo: number | null;
  notas: string | null;
}

export interface RutinaExportada {
  id: string;
  eliminada: boolean;
  nombre: string;
  diaSemana: number | null;
  orden: number;
  ejercicios: RutinaEjercicioExportado[];
}

export interface ValorColumnaExportado {
  columnaId: string;
  valorNumero?: number | null;
  valorTexto?: string | null;
}

export interface SerieExportada {
  id: string;
  numero: number;
  pesoKg: number | null;
  repeticiones: number | null;
  rir: number | null;
  completada: boolean;
  notas: string | null;
  valoresColumnas?: ValorColumnaExportado[];
}

export interface SesionEjercicioExportado {
  id: string;
  ejercicioId: string;
  notas: string | null;
  series: SerieExportada[];
}

export interface DatosSesionExportada {
  version: number;
  rutinaId: string | null;
  inicio: string;
  fin: string | null;
  energia?: number | null;
  estres?: number | null;
  alimentacion?: number | null;
  notas?: string | null;
  ejercicios: SesionEjercicioExportado[];
}

export interface SesionExportada {
  id: string;
  datos: DatosSesionExportada;
}

export interface PaquetePortabilidad {
  formato: 1;
  ejerciciosPropios: EjercicioPropioExportado[];
  columnas: ColumnaExportada[];
  rutinas: RutinaExportada[];
  sesiones: SesionExportada[];
}

export interface ResultadoImportacion {
  importacionId: string;
  repetida: boolean;
  ejerciciosPropios: number;
  columnas: number;
  rutinas: number;
  sesiones: number;
  series: number;
  valoresColumna: number;
}

export interface CatalogoPortabilidad {
  musculos: { id: string; nombre: string; codigo?: string }[];
  patrones: { id: string; nombre: string; codigo?: string }[];
  ejercicios: { id: string; nombre: string; musculo_id?: string | null; patron_articular_id?: string | null }[];
}

export interface TablaPlana {
  cabeceras: string[];
  filas: Record<string, string>[];
  origen: 'csv' | 'xlsx';
  nombreArchivo: string;
  hojasDisponibles?: string[];
  hojaSeleccionada?: string;
  /** Cuando el archivo Excel exportado por GymApp trae hojas auxiliares completas. */
  paqueteNativo?: PaquetePortabilidad | null;
}

export interface ColumnaExtraMapeo {
  cabecera: string;
  nombre: string;
  tipo: TipoColumnaPersonalizada;
  unidad: string | null;
}

export interface MapeoColumnas {
  sesionId: string | null;
  inicio: string | null;
  fin: string | null;
  rutina: string | null;
  energia: string | null;
  estres: string | null;
  alimentacion: string | null;
  sesionNotas: string | null;
  ejercicio: string | null;
  musculo: string | null;
  ejercicioNotas: string | null;
  serieNumero: string | null;
  pesoKg: string | null;
  repeticiones: string | null;
  rir: string | null;
  completada: string | null;
  serieNotas: string | null;
  columnasExtra: ColumnaExtraMapeo[];
}

export interface ProblemaValidacion {
  ruta: string;
  mensaje: string;
}

export interface VistaPreviaPaquete {
  ejerciciosPropios: number;
  columnas: number;
  rutinas: number;
  sesiones: number;
  series: number;
  seriesCompletadas: number;
  valoresColumna: number;
  volumenTotalKg: number;
  muestraSesiones: {
    inicio: string;
    rutina: string | null;
    ejercicios: number;
    series: number;
    volumenKg: number;
  }[];
}

export interface ResultadoValidacion {
  valido: boolean;
  errores: ProblemaValidacion[];
  advertencias: ProblemaValidacion[];
  vistaPrevia: VistaPreviaPaquete;
}
