import { Component, type OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  AlertController,
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonSelect,
  IonSelectOption,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';

import { type ColumnaPersonalizada, ColumnasService, type TipoColumna } from '../core/columnas.service';
import { SincronizacionService } from '../core/sincronizacion.service';

/** Definiciones de columnas personalizadas para las series, disponibles sin conexión. */
@Component({
  selector: 'app-columnas',
  templateUrl: 'columnas.page.html',
  imports: [
    FormsModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonBackButton,
    IonButton,
    IonContent,
    IonList,
    IonItem,
    IonInput,
    IonLabel,
    IonSelect,
    IonSelectOption,
  ],
})
export class ColumnasPage implements OnInit {
  private readonly columnas = inject(ColumnasService);
  private readonly sincronizacion = inject(SincronizacionService);
  private readonly alertas = inject(AlertController);

  readonly lista = signal<ColumnaPersonalizada[]>([]);
  readonly mostrarArchivadas = signal(true);
  readonly editando = signal<string | null>(null);
  readonly nombre = signal('');
  readonly tipo = signal<TipoColumna>('NUMERO');
  readonly unidad = signal('');
  readonly orden = signal(0);
  readonly error = signal<string | null>(null);
  readonly guardando = signal(false);

  readonly visibles = computed(() =>
    this.mostrarArchivadas() ? this.lista() : this.lista().filter((c) => !c.eliminada),
  );
  readonly siguienteOrden = computed(() => Math.min(32767, Math.max(0, ...this.lista().map((c) => c.orden + 1))));

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  private async cargar(): Promise<void> {
    this.lista.set(await this.columnas.listar(true));
  }

  empezarNuevo(): void {
    this.editando.set(null);
    this.nombre.set('');
    this.tipo.set('NUMERO');
    this.unidad.set('');
    this.orden.set(this.siguienteOrden());
    this.error.set(null);
  }

  seleccionar(c: ColumnaPersonalizada): void {
    if (c.eliminada) return;
    this.editando.set(c.id);
    this.nombre.set(c.nombre);
    this.tipo.set(c.tipo);
    this.unidad.set(c.unidad ?? '');
    this.orden.set(c.orden);
    this.error.set(null);
  }

  cambiarOrden(valor: unknown): void {
    this.orden.set(Math.trunc(Number(valor ?? 0)) || 0);
  }

  async guardar(): Promise<void> {
    if (this.guardando()) return;
    this.guardando.set(true);
    this.error.set(null);
    try {
      const ficha = {
        nombre: this.nombre(),
        tipo: this.tipo(),
        unidad: this.unidad(),
        orden: this.orden(),
      };
      if (this.editando()) await this.columnas.editar(this.editando()!, ficha);
      else await this.columnas.crear(ficha);
      this.empezarNuevo();
      await this.cargar();
      void this.sincronizacion.sincronizar();
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'No se pudo guardar la columna');
    } finally {
      this.guardando.set(false);
    }
  }

  async archivar(id: string): Promise<void> {
    const alerta = await this.alertas.create({
      header: '¿Archivar columna?',
      message: 'Desaparecerá al elegir nuevas columnas, pero el historial seguirá mostrando sus valores anteriores.',
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        { text: 'Archivar', role: 'destructive' },
      ],
    });
    await alerta.present();
    if ((await alerta.onDidDismiss()).role !== 'destructive') return;
    await this.columnas.archivar(id);
    if (this.editando() === id) this.empezarNuevo();
    await this.cargar();
    void this.sincronizacion.sincronizar();
  }

  async sincronizar(): Promise<void> {
    await this.sincronizacion.sincronizar();
    await this.cargar();
  }
}
