import { DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonTitle, IonToolbar } from '@ionic/angular';

import { ErrorApi } from '../core/api.service';

import {
  AJUSTES,
  type Eleccion,
  mensajeProgreso,
  type Periodo,
  ProgresoApi,
  RECUPERACIONES,
  type Seguimiento,
} from './progreso.api';

@Component({
  selector: 'app-recuperacion',
  templateUrl: 'recuperacion.page.html',
  styles: [
    'main { max-width: 38rem; margin-inline: auto; } fieldset { margin-block: 1rem; border: 1px solid var(--ion-color-medium); border-radius: 0.5rem; } label { display: block; padding: 0.45rem; }',
  ],
  imports: [DatePipe, FormsModule, IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonTitle, IonToolbar],
})
export class RecuperacionPage {
  private readonly api = inject(ProgresoApi);
  private readonly ruta = inject(ActivatedRoute);
  private generacion = 0;
  readonly datos = signal<Seguimiento | null>(null);
  readonly remoto = signal<Seguimiento | null>(null);
  readonly conflicto = signal(false);
  readonly cargando = signal(false);
  readonly guardando = signal(false);
  readonly confirmacion = signal('');
  readonly error = signal('');
  readonly recuperacion = signal<Eleccion['recuperacion'] | null>(null);
  readonly ajuste = signal<Eleccion['ajuste'] | null>(null);
  readonly recuperaciones = RECUPERACIONES;
  readonly ajustes = AJUSTES;
  readonly opcionesRecuperacion = Object.keys(RECUPERACIONES) as Eleccion['recuperacion'][];
  readonly opcionesAjuste = Object.keys(AJUSTES) as Eleccion['ajuste'][];

  ionViewWillEnter(): Promise<void> {
    this.guardando.set(false);
    this.datos.set(null);
    this.remoto.set(null);
    this.conflicto.set(false);
    this.confirmacion.set('');
    return this.cargar();
  }

  ionViewWillLeave(): void {
    this.generacion++;
  }

  async cargar(): Promise<void> {
    const generacion = ++this.generacion;
    this.error.set('');
    const { paramMap, queryParamMap } = this.ruta.snapshot;
    const musculo = paramMap.get('musculo');
    const desde = queryParamMap.get('desde');
    const hasta = queryParamMap.get('hasta');
    if (!musculo || !desde || !hasta) {
      this.error.set('Vuelve a Progreso y elige el músculo y el período.');
      return;
    }
    this.cargando.set(true);
    try {
      const remoto = await this.api.seguimiento(musculo, { desde, hasta });
      if (generacion !== this.generacion) return;
      if (this.conflicto()) this.remoto.set(remoto);
      else this.aplicar(remoto);
    } catch (error) {
      if (generacion === this.generacion) this.error.set(mensajeProgreso(error));
    } finally {
      if (generacion === this.generacion) this.cargando.set(false);
    }
  }

  guardar(): Promise<void> {
    return this.enviar(this.conflicto() ? null : this.datos());
  }

  guardarMiRespuesta(): Promise<void> {
    return this.enviar(this.remoto());
  }

  usarRespuestaGuardada(): void {
    const remoto = this.remoto();
    if (remoto) this.aplicar(remoto);
  }

  private async enviar(base: Seguimiento | null): Promise<void> {
    const recuperacion = this.recuperacion();
    const ajuste = this.ajuste();
    if (!base || !recuperacion || !ajuste || this.guardando()) return;
    const generacion = this.generacion;
    this.guardando.set(true);
    this.error.set('');
    this.confirmacion.set('');
    const periodo: Periodo = { desde: base.desde, hasta: base.hasta };
    try {
      const guardado = await this.api.guardar(base.musculoId, periodo, {
        recuperacion,
        ajuste,
        version: base.respuesta?.version ?? 0,
      });
      if (generacion !== this.generacion) return;
      this.aplicar(guardado);
      this.confirmacion.set('Respuesta guardada.');
    } catch (error) {
      if (generacion !== this.generacion) return;
      if (error instanceof ErrorApi && error.status === 409) {
        this.conflicto.set(true);
        this.remoto.set(null);
        this.guardando.set(false);
        await this.cargar();
      } else {
        this.error.set(mensajeProgreso(error));
      }
    } finally {
      if (generacion === this.generacion) this.guardando.set(false);
    }
  }

  private aplicar(seguimiento: Seguimiento): void {
    this.datos.set(seguimiento);
    this.recuperacion.set(seguimiento.respuesta?.recuperacion ?? null);
    this.ajuste.set(seguimiento.respuesta?.ajuste ?? null);
    this.conflicto.set(false);
    this.remoto.set(null);
    this.error.set('');
  }
}
