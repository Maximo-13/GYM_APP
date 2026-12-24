import { Component, type OnInit, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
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
  IonModal,
  IonReorder,
  IonReorderGroup,
  IonSelect,
  IonSelectOption,
  IonTitle,
  IonToolbar,
  type ReorderEndCustomEvent,
} from '@ionic/angular';

import { SelectorEjerciciosComponent } from '../compartido/selector-ejercicios.component';
import type { EjercicioResumen } from '../core/ejercicios.service';
import { RutinasSyncService } from '../core/rutinas-sync.service';
import type { RutinaRemota } from '../core/rutinas-sync.service';
import { DIAS_SEMANA, type Rutina, type RutinaEjercicio, RutinasService } from '../core/rutinas.service';
import { SincronizacionService } from '../core/sincronizacion.service';

/** Crear o editar una rutina: nombre, día y ejercicios en orden con sus series objetivo (RF-08). */
@Component({
  selector: 'app-rutina',
  templateUrl: 'rutina.page.html',
  styleUrls: ['rutina.page.scss'],
  imports: [
    FormsModule,
    SelectorEjerciciosComponent,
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
    IonReorderGroup,
    IonReorder,
    IonModal,
  ],
})
export class RutinaPage implements OnInit {
  private readonly rutinas = inject(RutinasService);
  private readonly rutinasSync = inject(RutinasSyncService);
  private readonly sincronizacion = inject(SincronizacionService);
  private readonly router = inject(Router);
  private readonly alertas = inject(AlertController);

  /** Parámetro de la ruta: un id o "nueva". */
  readonly id = input.required<string>();

  readonly dias = DIAS_SEMANA;
  readonly nueva = signal(true);
  readonly nombre = signal('');
  readonly dia = signal<number | null>(null);
  readonly ejercicios = signal<RutinaEjercicio[]>([]);
  readonly selectorAbierto = signal(false);
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);
  readonly tieneConflicto = signal(false);
  readonly remotaEliminada = signal(false);
  readonly syncError = signal<string | null>(null);
  private rutinaId = '';
  private orden = 0;

  async ngOnInit(): Promise<void> {
    if (this.id() === 'nueva') return;
    await this.cargarRutina(this.id());
  }

  private async cargarRutina(id: string): Promise<void> {
    const r = await this.rutinas.obtener(id);
    if (!r) {
      await this.router.navigateByUrl('/inicio', { replaceUrl: true });
      return;
    }
    this.nueva.set(false);
    this.rutinaId = r.id;
    this.orden = r.orden ?? 0;
    this.nombre.set(r.nombre);
    this.dia.set(r.dia_semana);
    this.ejercicios.set(r.ejercicios);
    this.tieneConflicto.set(!!r.sync_conflicto_json);
    const remota = r.sync_conflicto_json ? (JSON.parse(r.sync_conflicto_json) as RutinaRemota) : null;
    this.remotaEliminada.set(!!remota?.eliminada);
    this.syncError.set(r.sync_error ?? null);
  }

  agregar(elegidos: EjercicioResumen[]): void {
    this.selectorAbierto.set(false);
    this.ejercicios.update((lista) => [
      ...lista,
      ...elegidos.map((e) => ({
        id: '',
        ejercicio_id: e.id,
        nombre: e.nombre,
        patron: e.patron,
        series_objetivo: 3,
        notas: null,
      })),
    ]);
  }

  async crearEjercicioPropio(): Promise<void> {
    this.selectorAbierto.set(false);
    const volver = this.id() === 'nueva' ? '/rutina/nueva' : `/rutina/${this.id()}`;
    await this.router.navigate(['/ejercicios-propios'], { queryParams: { volver } });
  }

  cambiarSeries(indice: number, delta: number): void {
    this.ejercicios.update((lista) =>
      lista.map((e, i) =>
        i === indice ? { ...e, series_objetivo: Math.min(10, Math.max(1, (e.series_objetivo ?? 3) + delta)) } : e,
      ),
    );
  }

  quitar(indice: number): void {
    this.ejercicios.update((lista) => lista.filter((_, i) => i !== indice));
  }

  reordenar(ev: ReorderEndCustomEvent): void {
    this.ejercicios.set(ev.detail.complete(this.ejercicios()));
  }

  puedeGuardar(): boolean {
    return this.nombre().trim().length > 0 && this.ejercicios().length > 0 && !this.guardando();
  }

  async guardar(): Promise<void> {
    if (!this.puedeGuardar()) return;
    this.guardando.set(true);
    this.error.set(null);
    try {
      const rutina: Rutina = {
        id: this.rutinaId,
        nombre: this.nombre(),
        dia_semana: this.dia(),
        orden: this.orden,
        ejercicios: this.ejercicios(),
      };
      await this.rutinas.guardar(rutina);
      void this.sincronizacion.sincronizar();
      await this.router.navigateByUrl('/inicio', { replaceUrl: true });
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'No se pudo guardar la rutina');
    } finally {
      this.guardando.set(false);
    }
  }

  async usarVersionServidor(): Promise<void> {
    await this.rutinasSync.aceptarRemota(this.rutinaId);
    if (this.remotaEliminada()) {
      await this.router.navigateByUrl('/inicio', { replaceUrl: true });
      return;
    }
    await this.cargarRutina(this.rutinaId);
  }

  async conservarMisCambios(): Promise<void> {
    try {
      await this.rutinasSync.sobrescribirConLocal(this.rutinaId);
      void this.sincronizacion.sincronizar();
      await this.router.navigateByUrl('/inicio', { replaceUrl: true });
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'No se pudieron conservar tus cambios sobre este UUID');
    }
  }

  async guardarCopia(): Promise<void> {
    const copiaId = await this.rutinasSync.guardarCopiaLocal(this.rutinaId);
    void this.sincronizacion.sincronizar();
    await this.router.navigate(['/rutina', copiaId], { replaceUrl: true });
  }

  async eliminar(): Promise<void> {
    const alerta = await this.alertas.create({
      header: '¿Eliminar rutina?',
      message: `"${this.nombre()}" desaparecerá de tu lista. Las sesiones que ya registraste se conservan.`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        { text: 'Eliminar', role: 'destructive' },
      ],
    });
    await alerta.present();
    const { role } = await alerta.onDidDismiss();
    if (role !== 'destructive') return;
    await this.rutinas.eliminar(this.rutinaId);
    void this.sincronizacion.sincronizar();
    await this.router.navigateByUrl('/inicio', { replaceUrl: true });
  }
}
