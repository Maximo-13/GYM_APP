import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonTitle, IonToolbar } from '@ionic/angular';

import { CuentaService } from '../core/cuenta.service';
import { DatabaseService } from '../core/db/database.service';

import { fechaLocal, periodoLocal } from './periodo';
import { mensajeProgreso, type Periodo, ProgresoApi, type SerieHistorica, type Volumen } from './progreso.api';

interface SesionHistorica {
  id: string;
  inicio: string;
  series: SerieHistorica[];
  pesoMaximo: number | null;
}

@Component({
  selector: 'app-progreso',
  templateUrl: 'progreso.page.html',
  styleUrl: 'progreso.page.scss',
  imports: [
    DatePipe,
    DecimalPipe,
    FormsModule,
    RouterLink,
    IonBackButton,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonTitle,
    IonToolbar,
  ],
})
export class ProgresoPage {
  private readonly api = inject(ProgresoApi);
  private readonly cuenta = inject(CuentaService);
  private readonly db = inject(DatabaseService);
  private generacion = 0;
  private generacionHistorial = 0;
  private pagina = 0;

  readonly desde = signal('');
  readonly hasta = signal('');
  readonly periodo = signal<Periodo | null>(null);
  readonly volumen = signal<Volumen | null>(null);
  readonly cargando = signal(false);
  readonly error = signal('');
  readonly ejercicios = signal<{ id: string; nombre: string; archivado: number }[]>([]);
  readonly musculos = signal<{ id: string; nombre: string }[]>([]);
  readonly ejercicio = signal('');
  readonly musculo = signal('');
  readonly errorCatalogo = signal('');
  readonly cargandoHistorial = signal(false);
  readonly errorHistorial = signal('');
  readonly historialConsultado = signal(false);
  readonly hayMas = signal(false);
  readonly series = signal<SerieHistorica[]>([]);

  readonly sesiones = computed(() => {
    const agrupadas = new Map<string, SesionHistorica>();
    for (const serie of this.series()) {
      let sesion = agrupadas.get(serie.sesionId);
      if (!sesion) {
        sesion = { id: serie.sesionId, inicio: serie.inicio, series: [], pesoMaximo: null };
        agrupadas.set(serie.sesionId, sesion);
      }
      sesion.series.push(serie);
      if (serie.pesoKg !== null) sesion.pesoMaximo = Math.max(sesion.pesoMaximo ?? 0, serie.pesoKg);
    }
    return [...agrupadas.values()];
  });
  readonly escalaPeso = computed(() => Math.max(1, ...this.sesiones().map((sesion) => sesion.pesoMaximo ?? 0)));

  async ionViewWillEnter(): Promise<void> {
    if (!this.desde()) {
      const hoy = new Date();
      this.hasta.set(fechaLocal(hoy));
      hoy.setDate(hoy.getDate() - 27);
      this.desde.set(fechaLocal(hoy));
    }
    await Promise.all([this.cargarCatalogo(), this.consultar()]);
  }

  ionViewWillLeave(): void {
    this.generacion++;
    this.generacionHistorial++;
  }

  async consultar(): Promise<void> {
    const generacion = ++this.generacion;
    this.error.set('');
    this.volumen.set(null);
    this.cargando.set(false);
    const periodo = periodoLocal(this.desde(), this.hasta());
    this.periodo.set(periodo);
    const historial = this.reiniciarHistorial();
    if (!periodo) {
      this.error.set('Elige fechas válidas para un período de hasta 366 días.');
      return;
    }
    this.cargando.set(true);
    try {
      const volumen = await this.api.volumen(periodo);
      if (generacion === this.generacion) this.volumen.set(volumen);
    } catch (error) {
      if (generacion === this.generacion) this.error.set(mensajeProgreso(error));
    } finally {
      if (generacion === this.generacion) this.cargando.set(false);
      await historial;
    }
  }

  elegirEjercicio(id: string): Promise<void> {
    this.ejercicio.set(id);
    return this.reiniciarHistorial();
  }

  async masSeries(): Promise<void> {
    const periodo = this.periodo();
    const ejercicio = this.ejercicio();
    if (!periodo || !ejercicio || this.cargandoHistorial()) return;
    const generacion = this.generacionHistorial;
    this.cargandoHistorial.set(true);
    this.errorHistorial.set('');
    try {
      const pagina = await this.api.historial(ejercicio, periodo, this.pagina);
      if (generacion !== this.generacionHistorial) return;
      this.series.update((previas) => {
        const unicas = new Map(previas.map((serie) => [serie.serieId, serie]));
        for (const serie of pagina.series) unicas.set(serie.serieId, serie);
        return [...unicas.values()];
      });
      this.pagina = pagina.pagina + 1;
      this.hayMas.set(pagina.hayMas);
      this.historialConsultado.set(true);
    } catch (error) {
      if (generacion === this.generacionHistorial) this.errorHistorial.set(mensajeProgreso(error));
    } finally {
      if (generacion === this.generacionHistorial) this.cargandoHistorial.set(false);
    }
  }

  async cargarCatalogo(): Promise<void> {
    this.errorCatalogo.set('');
    try {
      const sesion = await this.cuenta.contextoSync();
      if (!sesion) return;
      const [ejercicios, musculos] = await Promise.all([
        this.db.consultar<{ id: string; nombre: string; archivado: number }>(
          `SELECT id, nombre, (deleted_at IS NOT NULL) AS archivado FROM ejercicio
           WHERE (usuario_id IS NULL AND deleted_at IS NULL) OR usuario_id = ? ORDER BY nombre, id`,
          [sesion.usuarioId],
        ),
        this.db.consultar<{ id: string; nombre: string }>('SELECT id, nombre FROM musculo ORDER BY nombre, id'),
      ]);
      if ((await this.cuenta.contextoSync())?.epoch !== sesion.epoch) return;
      this.ejercicios.set(ejercicios);
      this.musculos.set(musculos);
    } catch (error) {
      this.errorCatalogo.set(mensajeProgreso(error));
    }
  }

  private reiniciarHistorial(): Promise<void> {
    this.generacionHistorial++;
    this.pagina = 0;
    this.series.set([]);
    this.hayMas.set(false);
    this.historialConsultado.set(false);
    this.errorHistorial.set('');
    this.cargandoHistorial.set(false);
    return this.masSeries();
  }
}
