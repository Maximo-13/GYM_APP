import { DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardSubtitle,
  IonCardTitle,
  IonContent,
  IonHeader,
  IonItem,
  IonLabel,
  IonList,
  IonTitle,
  IonToolbar,
  type ViewDidLeave,
  type ViewWillEnter,
} from '@ionic/angular';

import { type ConflictoDefinicion, DefinicionesSyncService } from '../core/definiciones-sync.service';
import { type ConflictoRutina, RutinasSyncService } from '../core/rutinas-sync.service';
import { DIAS_SEMANA, type RutinaResumen, RutinasService } from '../core/rutinas.service';
import { type ConflictoSesion, SesionesSyncService } from '../core/sesiones-sync.service';
import { type EntrenamientoReciente, SesionesService } from '../core/sesiones.service';
import { SincronizacionService } from '../core/sincronizacion.service';

/** Inicio: rutinas del usuario, la de hoy primero, y la sesión en curso si la hay. */
@Component({
  selector: 'app-inicio',
  templateUrl: 'inicio.page.html',
  styleUrls: ['inicio.page.scss'],
  host: {
    '(window:online)': 'alVolver()',
    '(document:visibilitychange)': 'alVolver()',
  },
  imports: [
    DatePipe,
    RouterLink,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
    IonButton,
    IonButtons,
    IonCard,
    IonCardHeader,
    IonCardTitle,
    IonCardSubtitle,
    IonCardContent,
    IonList,
    IonItem,
    IonLabel,
  ],
})
export class InicioPage implements ViewWillEnter, ViewDidLeave {
  private readonly rutinasService = inject(RutinasService);
  private readonly rutinasSync = inject(RutinasSyncService);
  private readonly sesionesSync = inject(SesionesSyncService);
  private readonly definicionesSync = inject(DefinicionesSyncService);
  private readonly sincronizacion = inject(SincronizacionService);
  private readonly sesiones = inject(SesionesService);
  private readonly router = inject(Router);

  readonly rutinas = signal<RutinaResumen[]>([]);
  readonly enCurso = signal<{ id: string; rutina: string | null; inicio: string } | null>(null);
  readonly recientes = signal<EntrenamientoReciente[]>([]);
  readonly cargado = signal(false);
  readonly iniciando = signal(false);
  readonly syncEstado = this.rutinasSync.estado;
  readonly syncMensaje = this.rutinasSync.mensaje;
  readonly syncPendientes = this.rutinasSync.pendientes;
  readonly syncConflictos = this.rutinasSync.conflictos;
  readonly conflictosDetalle = signal<ConflictoRutina[]>([]);
  readonly syncSesionesEstado = this.sesionesSync.estado;
  readonly syncSesionesMensaje = this.sesionesSync.mensaje;
  readonly syncSesionesPendientes = this.sesionesSync.pendientes;
  readonly syncSesionesConflictos = this.sesionesSync.conflictos;
  readonly conflictosSesionesDetalle = signal<ConflictoSesion[]>([]);
  readonly syncDefinicionesEstado = this.definicionesSync.estado;
  readonly syncDefinicionesMensaje = this.definicionesSync.mensaje;
  readonly syncDefinicionesPendientes = this.definicionesSync.pendientes;
  readonly syncDefinicionesConflictos = this.definicionesSync.conflictos;
  readonly conflictosDefinicionesDetalle = signal<ConflictoDefinicion[]>([]);

  /** 1 = lunes … 7 = domingo, como en la base de datos. */
  readonly hoy = ((new Date().getDay() + 6) % 7) + 1;
  readonly dias = DIAS_SEMANA;
  private visible = false;

  async ionViewWillEnter(): Promise<void> {
    this.visible = true;
    await this.cargarLocal();
    void this.sincronizar();
  }

  ionViewDidLeave(): void {
    this.visible = false;
  }

  alVolver(): void {
    if (this.visible && document.visibilityState === 'visible') void this.sincronizar();
  }

  async sincronizar(): Promise<void> {
    await this.sincronizacion.sincronizar();
    await this.cargarLocal();
  }

  async aceptarRemota(id: string): Promise<void> {
    await this.rutinasSync.aceptarRemota(id);
    await this.cargarLocal();
  }

  async reintentarBorradoLocal(id: string): Promise<void> {
    await this.rutinasSync.sobrescribirConLocal(id);
    await this.sincronizar();
  }

  async aceptarSesionRemota(id: string): Promise<void> {
    await this.sesionesSync.aceptarRemota(id);
    await this.cargarLocal();
  }

  async sobrescribirSesionConLocal(id: string): Promise<void> {
    await this.sesionesSync.sobrescribirConLocal(id);
    await this.sincronizar();
  }

  async guardarCopiaSesion(id: string): Promise<void> {
    await this.sesionesSync.guardarCopiaLocal(id);
    await this.sincronizar();
  }

  async aceptarDefinicionRemota(c: ConflictoDefinicion): Promise<void> {
    await this.definicionesSync.aceptarRemota(c.id, c.tipo);
    await this.sincronizar();
  }

  async sobrescribirDefinicionConLocal(c: ConflictoDefinicion): Promise<void> {
    try {
      await this.definicionesSync.sobrescribirConLocal(c.id, c.tipo);
      await this.sincronizar();
    } catch (e) {
      this.definicionesSync.mensaje.set(e instanceof Error ? e.message : 'No se pudo conservar el cambio local');
    }
  }

  async guardarCopiaDefinicion(c: ConflictoDefinicion): Promise<void> {
    await this.definicionesSync.guardarCopia(c.id, c.tipo);
    await this.sincronizar();
  }

  private async cargarLocal(): Promise<void> {
    const [rutinas, enCurso, recientes, conflictosDetalle, , conflictosSesionesDetalle, , conflictosDef] =
      await Promise.all([
        this.rutinasService.listar(),
        this.sesiones.enCurso(),
        this.sesiones.recientes(),
        this.rutinasSync.listarConflictos(),
        this.rutinasSync.refrescarContadores(),
        this.sesionesSync.listarConflictos(),
        this.sesionesSync.refrescarContadores(),
        this.definicionesSync.listarConflictos(),
        this.definicionesSync.refrescarContadores(),
      ]);
    this.rutinas.set(rutinas);
    this.enCurso.set(enCurso);
    this.recientes.set(recientes);
    this.conflictosDetalle.set(conflictosDetalle);
    this.conflictosSesionesDetalle.set(conflictosSesionesDetalle);
    this.conflictosDefinicionesDetalle.set(conflictosDef);
    this.cargado.set(true);
  }

  rutinaDeHoy(): RutinaResumen | undefined {
    return this.rutinas().find((r) => r.dia_semana === this.hoy);
  }

  async empezar(rutinaId: string | null): Promise<void> {
    if (this.iniciando()) return;
    this.iniciando.set(true);
    try {
      const id = await this.sesiones.iniciar(rutinaId);
      await this.router.navigate(['/sesion', id]);
    } finally {
      this.iniciando.set(false);
    }
  }

  haceCuanto(fecha: string | null): string {
    if (!fecha) return 'Sin registros todavía';
    const dias = Math.floor((Date.now() - new Date(fecha).getTime()) / 86_400_000);
    if (dias <= 0) return 'Última vez: hoy';
    if (dias === 1) return 'Última vez: ayer';
    return `Última vez: hace ${dias} días`;
  }
}
