import { Component, type OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardSubtitle,
  IonCardTitle,
  IonContent,
  IonHeader,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';

import {
  construirPaqueteDesdeTabla,
  leerArchivoTabular,
  sugerirMapeoColumnas,
} from '../core/portabilidad/conversor-tabular';
import { PortabilidadService } from '../core/portabilidad/portabilidad.service';
import type {
  CatalogoPortabilidad,
  MapeoColumnas,
  PaquetePortabilidad,
  ResultadoImportacion,
  ResultadoValidacion,
  TablaPlana,
  TipoColumnaPersonalizada,
} from '../core/portabilidad/tipos';
import { validarPaquete } from '../core/portabilidad/validador';

type CampoMapeo = Exclude<keyof MapeoColumnas, 'columnasExtra'>;

interface DefinicionCampoMapeo {
  clave: CampoMapeo;
  etiqueta: string;
}

const CAMPOS_MAPEO: DefinicionCampoMapeo[] = [
  { clave: 'inicio', etiqueta: 'Fecha / inicio' },
  { clave: 'fin', etiqueta: 'Fin' },
  { clave: 'sesionId', etiqueta: 'ID de sesión' },
  { clave: 'rutina', etiqueta: 'Rutina' },
  { clave: 'ejercicio', etiqueta: 'Ejercicio' },
  { clave: 'musculo', etiqueta: 'Músculo principal' },
  { clave: 'pesoKg', etiqueta: 'Peso (kg)' },
  { clave: 'repeticiones', etiqueta: 'Repeticiones' },
  { clave: 'rir', etiqueta: 'RIR' },
  { clave: 'completada', etiqueta: 'Completada' },
  { clave: 'serieNotas', etiqueta: 'Notas de serie' },
  { clave: 'ejercicioNotas', etiqueta: 'Notas de ejercicio' },
  { clave: 'sesionNotas', etiqueta: 'Notas de sesión' },
  { clave: 'energia', etiqueta: 'Energía (1-5)' },
  { clave: 'estres', etiqueta: 'Estrés (1-5)' },
  { clave: 'alimentacion', etiqueta: 'Alimentación (1-5)' },
];

/**
 * Asistente de importación y exportación Excel / CSV / JSON (GitHub/PORTABILIDAD.md).
 */
@Component({
  selector: 'app-portabilidad',
  templateUrl: 'portabilidad.page.html',
  styleUrls: ['portabilidad.page.scss'],
  imports: [
    FormsModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonBackButton,
    IonContent,
    IonCard,
    IonCardHeader,
    IonCardTitle,
    IonCardSubtitle,
    IonCardContent,
    IonButton,
    IonSpinner,
    IonList,
    IonItem,
    IonLabel,
    IonSelect,
    IonSelectOption,
    IonInput,
  ],
})
export class PortabilidadPage implements OnInit {
  private readonly portabilidad = inject(PortabilidadService);

  readonly camposMapeo = CAMPOS_MAPEO;
  readonly cargandoArchivo = signal(false);
  readonly importando = signal(false);
  readonly exportando = signal<'json' | 'csv' | 'xlsx' | null>(null);
  readonly error = signal<string | null>(null);
  readonly resultado = signal<ResultadoImportacion | null>(null);
  readonly pendienteId = signal<string | null>(null);

  readonly archivoActual = signal<File | null>(null);
  readonly tabla = signal<TablaPlana | null>(null);
  readonly mapeo = signal<MapeoColumnas | null>(null);
  readonly paqueteNativo = signal<PaquetePortabilidad | null>(null);
  readonly catalogo = signal<CatalogoPortabilidad | undefined>(undefined);

  readonly calculo = computed<{ paquete: PaquetePortabilidad; validacion: ResultadoValidacion } | null>(() => {
    const nativo = this.paqueteNativo();
    const cat = this.catalogo();
    if (nativo) {
      return { paquete: nativo, validacion: validarPaquete(nativo, cat) };
    }
    const tabla = this.tabla();
    const mapeo = this.mapeo();
    if (!tabla || !mapeo) return null;
    return construirPaqueteDesdeTabla(tabla, mapeo, cat);
  });

  readonly puedeImportar = computed(
    () => !!this.calculo()?.validacion.valido && !this.importando() && !this.pendienteId() && !this.cargandoArchivo(),
  );

  async ngOnInit(): Promise<void> {
    try {
      this.catalogo.set(await this.portabilidad.cargarCatalogo());
    } catch {
      // El validador funciona también sin catálogo local, aunque con validación de UUID más laxa.
    }
    const pend = await this.portabilidad.obtenerImportacionPendiente();
    this.pendienteId.set(pend?.importacionId ?? null);
  }

  async alElegirArchivo(evento: Event): Promise<void> {
    const input = evento.target as HTMLInputElement;
    const archivo = input.files?.[0];
    if (!archivo) return;

    this.error.set(null);
    this.resultado.set(null);
    this.paqueteNativo.set(null);
    this.tabla.set(null);
    this.mapeo.set(null);
    this.archivoActual.set(archivo);
    this.cargandoArchivo.set(true);

    try {
      const lower = archivo.name.toLowerCase();
      if (lower.endsWith('.json')) {
        const json = JSON.parse(await archivo.text()) as PaquetePortabilidad;
        this.paqueteNativo.set(json);
      } else {
        const tabla = await leerArchivoTabular(archivo);
        this.tabla.set(tabla);
        if (tabla.paqueteNativo) {
          this.paqueteNativo.set(tabla.paqueteNativo);
        } else {
          this.mapeo.set(sugerirMapeoColumnas(tabla.cabeceras, tabla.filas));
        }
      }
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'No se pudo leer el archivo seleccionado.');
    } finally {
      this.cargandoArchivo.set(false);
    }
  }

  async cambiarHoja(nombreHoja: string): Promise<void> {
    const archivo = this.archivoActual();
    if (!archivo) return;
    this.cargandoArchivo.set(true);
    try {
      const tabla = await leerArchivoTabular(archivo, nombreHoja);
      this.paqueteNativo.set(null);
      this.tabla.set(tabla);
      this.mapeo.set(sugerirMapeoColumnas(tabla.cabeceras, tabla.filas));
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'No se pudo leer la hoja seleccionada.');
    } finally {
      this.cargandoArchivo.set(false);
    }
  }

  actualizarCampoMapeo(clave: CampoMapeo, cabecera: string | null): void {
    const actual = this.mapeo();
    if (!actual) return;
    this.mapeo.set({ ...actual, [clave]: cabecera || null });
  }

  actualizarColumnaExtra(
    indice: number,
    cambios: { nombre?: string; tipo?: TipoColumnaPersonalizada; unidad?: string | null },
  ): void {
    const actual = this.mapeo();
    if (!actual) return;
    const extras = actual.columnasExtra.map((c, i) => (i === indice ? { ...c, ...cambios } : c));
    this.mapeo.set({ ...actual, columnasExtra: extras });
  }

  quitarColumnaExtra(indice: number): void {
    const actual = this.mapeo();
    if (!actual) return;
    this.mapeo.set({
      ...actual,
      columnasExtra: actual.columnasExtra.filter((_, i) => i !== indice),
    });
  }

  async importar(): Promise<void> {
    const c = this.calculo();
    if (!c || !this.puedeImportar()) return;
    this.importando.set(true);
    this.error.set(null);
    this.resultado.set(null);
    try {
      const res = await this.portabilidad.importarEnServidor(c.paquete);
      this.resultado.set(res);
      this.pendienteId.set(null);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'No se pudo completar la importación.');
      const pend = await this.portabilidad.obtenerImportacionPendiente();
      this.pendienteId.set(pend?.importacionId ?? null);
    } finally {
      this.importando.set(false);
    }
  }

  async reintentarPendiente(): Promise<void> {
    if (this.importando()) return;
    this.importando.set(true);
    this.error.set(null);
    try {
      const res = await this.portabilidad.reintentarPendiente();
      this.resultado.set(res);
      this.pendienteId.set(null);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'No se pudo reintentar la importación.');
      const pend = await this.portabilidad.obtenerImportacionPendiente();
      this.pendienteId.set(pend?.importacionId ?? null);
    } finally {
      this.importando.set(false);
    }
  }

  async descartarPendiente(): Promise<void> {
    await this.portabilidad.descartarImportacionPendiente();
    this.pendienteId.set(null);
  }

  async exportar(formato: 'json' | 'csv' | 'xlsx'): Promise<void> {
    if (this.exportando()) return;
    this.exportando.set(formato);
    this.error.set(null);
    try {
      const paquete = await this.portabilidad.exportarDesdeServidor();
      if (formato === 'json') this.portabilidad.descargarComoJson(paquete);
      else if (formato === 'csv') this.portabilidad.descargarComoCsv(paquete, this.catalogo());
      else this.portabilidad.descargarComoXlsx(paquete, this.catalogo());
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'No se pudo exportar tu historial.');
    } finally {
      this.exportando.set(null);
    }
  }
}
