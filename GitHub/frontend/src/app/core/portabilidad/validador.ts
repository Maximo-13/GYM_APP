import type {
  CatalogoPortabilidad,
  PaquetePortabilidad,
  ProblemaValidacion,
  ResultadoValidacion,
  VistaPreviaPaquete,
} from './tipos';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_UTC_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const ENFASIS_VALIDOS = new Set(['ESTIRADO', 'ACORTADO', 'NEUTRO']);
const TIPOS_COLUMNA_VALIDOS = new Set(['NUMERO', 'TEXTO']);

export function esUuidValido(valor: unknown): valor is string {
  return typeof valor === 'string' && UUID_REGEX.test(valor);
}

function esFechaIsoValida(valor: unknown): valor is string {
  if (typeof valor !== 'string' || !ISO_UTC_REGEX.test(valor)) return false;
  const fecha = new Date(valor);
  return (
    Number.isFinite(fecha.getTime()) &&
    fecha.toISOString().slice(0, 19) === valor.slice(0, 19) &&
    Number(valor.slice(0, 4)) >= 1000
  );
}

function esObjeto(valor: unknown): boolean {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor);
}

function tieneMaxDosDecimales(numero: number): boolean {
  return Math.abs(numero * 100 - Math.round(numero * 100)) < 1e-7;
}

function esEnteroEnRango(valor: unknown, min: number, max: number): valor is number {
  return typeof valor === 'number' && Number.isInteger(valor) && valor >= min && valor <= max;
}

function vacioVistaPrevia(): VistaPreviaPaquete {
  return {
    ejerciciosPropios: 0,
    columnas: 0,
    rutinas: 0,
    sesiones: 0,
    series: 0,
    seriesCompletadas: 0,
    valoresColumna: 0,
    volumenTotalKg: 0,
    muestraSesiones: [],
  };
}

/**
 * Valida un paquete contra todas las reglas de `PORTABILIDAD.md`, `EJERCICIOS.md`,
 * `COLUMNAS.md`, `RUTINAS.md` y `SESIONES.md`, y calcula los totales de vista previa.
 */
export function validarPaquete(entrada: unknown, catalogo?: CatalogoPortabilidad): ResultadoValidacion {
  const errores: ProblemaValidacion[] = [];
  const advertencias: ProblemaValidacion[] = [];
  const agregar = (ruta: string, mensaje: string) => errores.push({ ruta, mensaje });

  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) {
    return {
      valido: false,
      errores: [{ ruta: 'raiz', mensaje: 'El archivo debe contener un objeto JSON válido.' }],
      advertencias,
      vistaPrevia: vacioVistaPrevia(),
    };
  }

  const p = entrada as Record<string, unknown>;
  if (p['formato'] !== 1) {
    agregar('formato', 'El campo formato debe ser 1.');
  }

  const listas = ['ejerciciosPropios', 'columnas', 'rutinas', 'sesiones'] as const;
  for (const clave of listas) {
    if (!Array.isArray(p[clave])) {
      agregar(clave, `El campo ${clave} es obligatorio y debe ser un array.`);
    }
  }
  if (errores.length > 0) {
    return { valido: false, errores, advertencias, vistaPrevia: vacioVistaPrevia() };
  }

  const paquete = entrada as PaquetePortabilidad;
  const musculosCatalogo = catalogo ? new Set(catalogo.musculos.map((m) => m.id)) : null;
  const patronesCatalogo = catalogo ? new Set(catalogo.patrones.map((pt) => pt.id)) : null;
  const ejerciciosCatalogo = catalogo ? new Set(catalogo.ejercicios.map((e) => e.id)) : null;

  // 1. Ejercicios propios
  const idsEjerciciosPropios = new Set<string>();
  paquete.ejerciciosPropios.forEach((ej, i) => {
    const ruta = `ejerciciosPropios[${i}]`;
    if (!esObjeto(ej)) {
      agregar(ruta, 'Debe ser un objeto.');
      return;
    }
    if (!esUuidValido(ej.id)) {
      agregar(`${ruta}.id`, 'UUID inválido.');
    } else if (idsEjerciciosPropios.has(ej.id)) {
      agregar(`${ruta}.id`, `UUID duplicado: ${ej.id}.`);
    } else if (ejerciciosCatalogo?.has(ej.id)) {
      agregar(`${ruta}.id`, 'El UUID coincide con un ejercicio del catálogo global.');
    } else {
      idsEjerciciosPropios.add(ej.id);
    }

    if (typeof ej.eliminado !== 'boolean') {
      agregar(`${ruta}.eliminado`, 'Debe ser booleano.');
    }

    const f = ej.ficha;
    if (!f || typeof f !== 'object') {
      agregar(`${ruta}.ficha`, 'La ficha es obligatoria.');
    } else {
      const nombre = typeof f.nombre === 'string' ? f.nombre.trim() : '';
      if (!nombre || nombre.length > 150) {
        agregar(`${ruta}.ficha.nombre`, 'El nombre es obligatorio y admite hasta 150 caracteres.');
      }
      if (f.musculoId !== null && f.musculoId !== undefined) {
        if (!esUuidValido(f.musculoId)) {
          agregar(`${ruta}.ficha.musculoId`, 'UUID de músculo inválido.');
        } else if (musculosCatalogo && !musculosCatalogo.has(f.musculoId)) {
          agregar(`${ruta}.ficha.musculoId`, 'El músculo no existe en el catálogo.');
        }
      }
      if (f.patronArticularId !== null && f.patronArticularId !== undefined) {
        if (!esUuidValido(f.patronArticularId)) {
          agregar(`${ruta}.ficha.patronArticularId`, 'UUID de patrón articular inválido.');
        } else if (patronesCatalogo && !patronesCatalogo.has(f.patronArticularId)) {
          agregar(`${ruta}.ficha.patronArticularId`, 'El patrón articular no existe en el catálogo.');
        }
      }
      if (f.enfasis !== null && f.enfasis !== undefined && !ENFASIS_VALIDOS.has(f.enfasis)) {
        agregar(`${ruta}.ficha.enfasis`, 'Énfasis inválido (usa ESTIRADO, ACORTADO, NEUTRO o null).');
      }
      if (f.equipo !== null && f.equipo !== undefined && (typeof f.equipo !== 'string' || f.equipo.length > 50)) {
        agregar(`${ruta}.ficha.equipo`, 'El equipo admite hasta 50 caracteres.');
      }
      if (f.notas !== null && f.notas !== undefined && (typeof f.notas !== 'string' || f.notas.length > 16000)) {
        agregar(`${ruta}.ficha.notas`, 'Las notas admiten hasta 16000 caracteres.');
      }
    }

    if (!Array.isArray(ej.factores)) {
      agregar(`${ruta}.factores`, 'Debe ser un array.');
    } else {
      const vistos = new Set<string>();
      ej.factores.forEach((fm, j) => {
        if (!esObjeto(fm)) {
          agregar(`${ruta}.factores[${j}]`, 'Debe ser un objeto.');
          return;
        }
        const rf = `${ruta}.factores[${j}]`;
        if (!esUuidValido(fm.musculoId)) {
          agregar(`${rf}.musculoId`, 'UUID de músculo inválido.');
        } else if (vistos.has(fm.musculoId)) {
          agregar(`${rf}.musculoId`, 'Músculo repetido en factores.');
        } else {
          vistos.add(fm.musculoId);
          if (musculosCatalogo && !musculosCatalogo.has(fm.musculoId)) {
            agregar(`${rf}.musculoId`, 'El músculo del factor no existe en el catálogo.');
          }
        }
        if (
          typeof fm.factor !== 'number' ||
          !Number.isFinite(fm.factor) ||
          fm.factor < 0.01 ||
          fm.factor > 1.0 ||
          !tieneMaxDosDecimales(fm.factor)
        ) {
          agregar(`${rf}.factor`, 'El factor debe estar entre 0.01 y 1.00 con hasta dos decimales.');
        }
      });
    }
  });

  // 2. Columnas personalizadas
  const idsColumnas = new Set<string>();
  const tiposPorColumna = new Map<string, string>();
  paquete.columnas.forEach((col, i) => {
    const ruta = `columnas[${i}]`;
    if (!esObjeto(col)) {
      agregar(ruta, 'Debe ser un objeto.');
      return;
    }
    if (!esUuidValido(col.id)) {
      agregar(`${ruta}.id`, 'UUID inválido.');
    } else if (idsColumnas.has(col.id)) {
      agregar(`${ruta}.id`, `UUID duplicado: ${col.id}.`);
    } else {
      idsColumnas.add(col.id);
    }

    if (typeof col.eliminada !== 'boolean') {
      agregar(`${ruta}.eliminada`, 'Debe ser booleano.');
    }

    const f = col.ficha;
    if (!f || typeof f !== 'object') {
      agregar(`${ruta}.ficha`, 'La ficha es obligatoria.');
    } else {
      const nombre = typeof f.nombre === 'string' ? f.nombre.trim() : '';
      if (!nombre || nombre.length > 50) {
        agregar(`${ruta}.ficha.nombre`, 'El nombre es obligatorio y admite hasta 50 caracteres.');
      }
      if (!TIPOS_COLUMNA_VALIDOS.has(f.tipo)) {
        agregar(`${ruta}.ficha.tipo`, 'Tipo inválido (usa NUMERO o TEXTO).');
      } else if (esUuidValido(col.id)) {
        tiposPorColumna.set(col.id, f.tipo);
      }
      if (f.unidad !== null && f.unidad !== undefined && (typeof f.unidad !== 'string' || f.unidad.length > 20)) {
        agregar(`${ruta}.ficha.unidad`, 'La unidad admite hasta 20 caracteres.');
      }
      if (!esEnteroEnRango(f.orden, 0, 32767)) {
        agregar(`${ruta}.ficha.orden`, 'El orden debe ser un entero entre 0 y 32767.');
      }
    }
  });

  const ejercicioResolvible = (ejercicioId: string): boolean => {
    if (idsEjerciciosPropios.has(ejercicioId)) return true;
    if (ejerciciosCatalogo) return ejerciciosCatalogo.has(ejercicioId);
    return true;
  };

  // 3. Rutinas
  const idsRutinas = new Set<string>();
  const nombresRutinaPorId = new Map<string, string>();
  const idsRutinaEj = new Set<string>();
  paquete.rutinas.forEach((rut, i) => {
    const ruta = `rutinas[${i}]`;
    if (!esObjeto(rut)) {
      agregar(ruta, 'Debe ser un objeto.');
      return;
    }
    if (!esUuidValido(rut.id)) {
      agregar(`${ruta}.id`, 'UUID inválido.');
    } else if (idsRutinas.has(rut.id)) {
      agregar(`${ruta}.id`, `UUID duplicado: ${rut.id}.`);
    } else {
      idsRutinas.add(rut.id);
      nombresRutinaPorId.set(rut.id, rut.nombre);
    }

    if (typeof rut.eliminada !== 'boolean') {
      agregar(`${ruta}.eliminada`, 'Debe ser booleano.');
    }

    const nombre = typeof rut.nombre === 'string' ? rut.nombre.trim() : '';
    if (!nombre || nombre.length > 100) {
      agregar(`${ruta}.nombre`, 'El nombre es obligatorio y admite hasta 100 caracteres.');
    }
    if (rut.diaSemana !== null && rut.diaSemana !== undefined && !esEnteroEnRango(rut.diaSemana, 1, 7)) {
      agregar(`${ruta}.diaSemana`, 'diaSemana debe estar entre 1 y 7 o ser null.');
    }
    if (!esEnteroEnRango(rut.orden, 0, 32767)) {
      agregar(`${ruta}.orden`, 'orden debe estar entre 0 y 32767.');
    }

    if (!Array.isArray(rut.ejercicios)) {
      agregar(`${ruta}.ejercicios`, 'Debe ser un array.');
    } else if (rut.eliminada && rut.ejercicios.length > 0) {
      agregar(`${ruta}.ejercicios`, 'Una rutina archivada debe tener ejercicios vacíos ([]).');
    } else if (!rut.eliminada && rut.ejercicios.length === 0) {
      agregar(`${ruta}.ejercicios`, 'Una rutina activa debe incluir al menos un ejercicio.');
    } else if (rut.ejercicios.length > 32768) {
      agregar(`${ruta}.ejercicios`, 'Máximo 32768 ejercicios por rutina.');
    } else {
      rut.ejercicios.forEach((re, j) => {
        if (!esObjeto(re)) {
          agregar(`${ruta}.ejercicios[${j}]`, 'Debe ser un objeto.');
          return;
        }
        const rr = `${ruta}.ejercicios[${j}]`;
        if (!esUuidValido(re.id)) {
          agregar(`${rr}.id`, 'UUID inválido.');
        } else if (idsRutinaEj.has(re.id)) {
          agregar(`${rr}.id`, `UUID duplicado de rutina_ejercicio: ${re.id}.`);
        } else {
          idsRutinaEj.add(re.id);
        }
        if (!esUuidValido(re.ejercicioId)) {
          agregar(`${rr}.ejercicioId`, 'UUID de ejercicio inválido.');
        } else if (!ejercicioResolvible(re.ejercicioId)) {
          agregar(
            `${rr}.ejercicioId`,
            `Ejercicio no encontrado en catálogo ni en ejerciciosPropios: ${re.ejercicioId}.`,
          );
        }
        if (
          re.seriesObjetivo !== null &&
          re.seriesObjetivo !== undefined &&
          !esEnteroEnRango(re.seriesObjetivo, 1, 10)
        ) {
          agregar(`${rr}.seriesObjetivo`, 'seriesObjetivo debe estar entre 1 y 10 o ser null.');
        }
        if (re.notas !== null && re.notas !== undefined && (typeof re.notas !== 'string' || re.notas.length > 16000)) {
          agregar(`${rr}.notas`, 'Las notas admiten hasta 16000 caracteres.');
        }
      });
    }
  });

  // 4. Sesiones y series
  const idsSesiones = new Set<string>();
  const idsSesionEj = new Set<string>();
  const idsSeries = new Set<string>();
  let totalSeries = 0;
  let totalSeriesCompletadas = 0;
  let totalValoresColumna = 0;
  let volumenTotalKg = 0;
  const muestraSesiones: VistaPreviaPaquete['muestraSesiones'] = [];

  paquete.sesiones.forEach((ses, i) => {
    const ruta = `sesiones[${i}]`;
    if (!esObjeto(ses)) {
      agregar(ruta, 'Debe ser un objeto.');
      return;
    }
    if (!esUuidValido(ses.id)) {
      agregar(`${ruta}.id`, 'UUID inválido.');
    } else if (idsSesiones.has(ses.id)) {
      agregar(`${ruta}.id`, `UUID duplicado: ${ses.id}.`);
    } else {
      idsSesiones.add(ses.id);
    }

    const d = ses.datos;
    if (!d || typeof d !== 'object') {
      agregar(`${ruta}.datos`, 'Los datos de la sesión son obligatorios.');
      return;
    }

    if (d.version !== 0) {
      agregar(`${ruta}.datos.version`, 'En formato de importación version debe ser 0.');
    }
    if (d.rutinaId !== null && d.rutinaId !== undefined) {
      if (!esUuidValido(d.rutinaId)) {
        agregar(`${ruta}.datos.rutinaId`, 'UUID de rutina inválido.');
      } else if (!idsRutinas.has(d.rutinaId)) {
        agregar(`${ruta}.datos.rutinaId`, `La rutina ${d.rutinaId} debe incluirse en el array rutinas.`);
      }
    }
    if (!esFechaIsoValida(d.inicio)) {
      agregar(`${ruta}.datos.inicio`, 'inicio debe ser una fecha ISO 8601 UTC válida (máximo milisegundos).');
    }
    if (d.fin !== null && d.fin !== undefined) {
      if (!esFechaIsoValida(d.fin)) {
        agregar(`${ruta}.datos.fin`, 'fin debe ser una fecha ISO 8601 UTC válida o null.');
      } else if (esFechaIsoValida(d.inicio) && Date.parse(d.fin) < Date.parse(d.inicio)) {
        agregar(`${ruta}.datos.fin`, 'fin no puede ser anterior a inicio.');
      }
    }

    for (const campo of ['energia', 'estres', 'alimentacion'] as const) {
      const val = d[campo];
      if (val !== null && val !== undefined && !esEnteroEnRango(val, 1, 5)) {
        agregar(`${ruta}.datos.${campo}`, `${campo} debe estar entre 1 y 5 o ser null.`);
      }
    }
    if (d.notas !== null && d.notas !== undefined && (typeof d.notas !== 'string' || d.notas.length > 16000)) {
      agregar(`${ruta}.datos.notas`, 'Las notas admiten hasta 16000 caracteres.');
    }

    let seriesSesion = 0;
    let volumenSesion = 0;

    if (!Array.isArray(d.ejercicios)) {
      agregar(`${ruta}.datos.ejercicios`, 'Debe ser un array.');
    } else if (d.ejercicios.length > 32768) {
      agregar(`${ruta}.datos.ejercicios`, 'Máximo 32768 ejercicios por sesión.');
    } else {
      d.ejercicios.forEach((ej, j) => {
        const re = `${ruta}.datos.ejercicios[${j}]`;
        if (!esObjeto(ej)) {
          agregar(re, 'Debe ser un objeto.');
          return;
        }
        if (!esUuidValido(ej.id)) {
          agregar(`${re}.id`, 'UUID inválido.');
        } else if (idsSesionEj.has(ej.id)) {
          agregar(`${re}.id`, `UUID duplicado de sesion_ejercicio: ${ej.id}.`);
        } else {
          idsSesionEj.add(ej.id);
        }
        if (!esUuidValido(ej.ejercicioId)) {
          agregar(`${re}.ejercicioId`, 'UUID de ejercicio inválido.');
        } else if (!ejercicioResolvible(ej.ejercicioId)) {
          agregar(
            `${re}.ejercicioId`,
            `Ejercicio no encontrado en catálogo ni en ejerciciosPropios: ${ej.ejercicioId}.`,
          );
        }
        if (ej.notas !== null && ej.notas !== undefined && (typeof ej.notas !== 'string' || ej.notas.length > 16000)) {
          agregar(`${re}.notas`, 'Las notas admiten hasta 16000 caracteres.');
        }

        if (!Array.isArray(ej.series)) {
          agregar(`${re}.series`, 'Debe ser un array.');
        } else {
          ej.series.forEach((sr, k) => {
            if (!esObjeto(sr)) {
              agregar(`${re}.series[${k}]`, 'Debe ser un objeto.');
              return;
            }
            const rs = `${re}.series[${k}]`;
            totalSeries += 1;
            seriesSesion += 1;
            if (!esUuidValido(sr.id)) {
              agregar(`${rs}.id`, 'UUID inválido.');
            } else if (idsSeries.has(sr.id)) {
              agregar(`${rs}.id`, `UUID duplicado de serie: ${sr.id}.`);
            } else {
              idsSeries.add(sr.id);
            }
            if (!esEnteroEnRango(sr.numero, 1, 127) || sr.numero !== k + 1) {
              agregar(`${rs}.numero`, `numero debe ser consecutivo desde 1 (esperado ${k + 1}).`);
            }
            if (sr.pesoKg !== null && sr.pesoKg !== undefined) {
              if (
                typeof sr.pesoKg !== 'number' ||
                !Number.isFinite(sr.pesoKg) ||
                sr.pesoKg < 0 ||
                sr.pesoKg > 9999.99 ||
                !tieneMaxDosDecimales(sr.pesoKg)
              ) {
                agregar(`${rs}.pesoKg`, 'pesoKg debe estar entre 0 y 9999.99 con hasta dos decimales.');
              }
            }
            if (
              sr.repeticiones !== null &&
              sr.repeticiones !== undefined &&
              !esEnteroEnRango(sr.repeticiones, 0, 32767)
            ) {
              agregar(`${rs}.repeticiones`, 'repeticiones debe ser un entero entre 0 y 32767.');
            }
            if (sr.rir !== null && sr.rir !== undefined && !esEnteroEnRango(sr.rir, 0, 10)) {
              agregar(`${rs}.rir`, 'rir debe ser un entero entre 0 y 10.');
            }
            if (typeof sr.completada !== 'boolean') {
              agregar(`${rs}.completada`, 'completada debe ser booleano.');
            } else if (sr.completada) {
              totalSeriesCompletadas += 1;
              if (typeof sr.pesoKg === 'number' && typeof sr.repeticiones === 'number') {
                const vol = sr.pesoKg * sr.repeticiones;
                volumenSesion += vol;
                volumenTotalKg += vol;
              }
            }
            if (
              sr.notas !== null &&
              sr.notas !== undefined &&
              (typeof sr.notas !== 'string' || sr.notas.length > 16000)
            ) {
              agregar(`${rs}.notas`, 'Las notas admiten hasta 16000 caracteres.');
            }

            if (sr.valoresColumnas !== undefined && sr.valoresColumnas !== null) {
              if (!Array.isArray(sr.valoresColumnas)) {
                agregar(`${rs}.valoresColumnas`, 'Debe ser un array.');
              } else {
                const columnasVistas = new Set<string>();
                sr.valoresColumnas.forEach((vc, m) => {
                  if (!esObjeto(vc)) {
                    agregar(`${re}.series[${k}].valoresColumnas[${m}]`, 'Debe ser un objeto.');
                    return;
                  }
                  const rv = `${rs}.valoresColumnas[${m}]`;
                  totalValoresColumna += 1;
                  if (!esUuidValido(vc.columnaId)) {
                    agregar(`${rv}.columnaId`, 'UUID de columna inválido.');
                  } else if (columnasVistas.has(vc.columnaId)) {
                    agregar(`${rv}.columnaId`, 'Columna duplicada en la misma serie.');
                  } else {
                    columnasVistas.add(vc.columnaId);
                    if (!idsColumnas.has(vc.columnaId)) {
                      agregar(`${rv}.columnaId`, `La columna ${vc.columnaId} debe incluirse en columnas.`);
                    }
                  }

                  const tieneNum = vc.valorNumero !== null && vc.valorNumero !== undefined;
                  const tieneTxt = vc.valorTexto !== null && vc.valorTexto !== undefined;
                  if (tieneNum === tieneTxt) {
                    agregar(rv, 'Cada valor debe definir exactamente uno de valorNumero o valorTexto.');
                  } else if (tieneNum) {
                    if (
                      typeof vc.valorNumero !== 'number' ||
                      !Number.isFinite(vc.valorNumero) ||
                      vc.valorNumero < -99999999.99 ||
                      vc.valorNumero > 99999999.99 ||
                      !tieneMaxDosDecimales(vc.valorNumero)
                    ) {
                      agregar(`${rv}.valorNumero`, 'valorNumero fuera de rango o con más de 2 decimales.');
                    }
                    if (tiposPorColumna.get(vc.columnaId) === 'TEXTO') {
                      agregar(`${rv}.valorNumero`, 'La columna es de tipo TEXTO, no NUMERO.');
                    }
                  } else if (tieneTxt) {
                    if (typeof vc.valorTexto !== 'string' || vc.valorTexto.length > 255) {
                      agregar(`${rv}.valorTexto`, 'valorTexto admite hasta 255 caracteres.');
                    }
                    if (tiposPorColumna.get(vc.columnaId) === 'NUMERO') {
                      agregar(`${rv}.valorTexto`, 'La columna es de tipo NUMERO, no TEXTO.');
                    }
                  }
                });
              }
            }
          });
        }
      });
    }

    if (muestraSesiones.length < 10) {
      muestraSesiones.push({
        inicio: typeof d.inicio === 'string' ? d.inicio : '',
        rutina: d.rutinaId ? (nombresRutinaPorId.get(d.rutinaId) ?? d.rutinaId) : null,
        ejercicios: Array.isArray(d.ejercicios) ? d.ejercicios.length : 0,
        series: seriesSesion,
        volumenKg: Math.round(volumenSesion * 100) / 100,
      });
    }
  });

  if (paquete.ejerciciosPropios.length > 0) {
    const sinFactor = paquete.ejerciciosPropios.filter((e) => e.ficha?.musculoId && e.factores.length === 0).length;
    if (sinFactor > 0) {
      advertencias.push({
        ruta: 'ejerciciosPropios',
        mensaje: `${sinFactor} ejercicio(s) propio(s) tienen músculo principal pero no incluyen factor muscular.`,
      });
    }
  }

  return {
    valido: errores.length === 0,
    errores,
    advertencias,
    vistaPrevia: {
      ejerciciosPropios: paquete.ejerciciosPropios.length,
      columnas: paquete.columnas.length,
      rutinas: paquete.rutinas.length,
      sesiones: paquete.sesiones.length,
      series: totalSeries,
      seriesCompletadas: totalSeriesCompletadas,
      valoresColumna: totalValoresColumna,
      volumenTotalKg: Math.round(volumenTotalKg * 100) / 100,
      muestraSesiones,
    },
  };
}
