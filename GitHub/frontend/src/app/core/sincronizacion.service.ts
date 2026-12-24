import { Injectable, inject } from '@angular/core';

import { DefinicionesSyncService } from './definiciones-sync.service';
import { RutinasSyncService } from './rutinas-sync.service';
import { SesionesSyncService } from './sesiones-sync.service';

/** Las sesiones necesitan que sus ejercicios, columnas y rutinas ya existan en SQLite. */
@Injectable({ providedIn: 'root' })
export class SincronizacionService {
  private readonly definiciones = inject(DefinicionesSyncService);
  private readonly rutinas = inject(RutinasSyncService);
  private readonly sesiones = inject(SesionesSyncService);
  private enCurso?: Promise<void>;
  private siguiente?: Promise<void>;

  sincronizar(): Promise<void> {
    if (!this.enCurso) return this.ejecutar();
    this.siguiente ??= this.enCurso
      .catch(() => undefined)
      .then(() => {
        this.siguiente = undefined;
        return this.ejecutar();
      });
    return this.siguiente;
  }

  private ejecutar(): Promise<void> {
    this.enCurso = this.sincronizarDatos().finally(() => {
      this.enCurso = undefined;
    });
    return this.enCurso;
  }

  private async sincronizarDatos(): Promise<void> {
    await this.definiciones.sincronizar();
    await this.rutinas.sincronizar();
    await this.sesiones.sincronizar();
  }
}
