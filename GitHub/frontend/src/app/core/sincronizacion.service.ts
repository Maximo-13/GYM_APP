import { Injectable, inject } from '@angular/core';

import { DefinicionesSyncService } from './definiciones-sync.service';
import { RutinasSyncService } from './rutinas-sync.service';
import { SesionesSyncService } from './sesiones-sync.service';

/** Orquesta la sincronización completa respetando el orden: definiciones → rutinas y sesiones. */
@Injectable({ providedIn: 'root' })
export class SincronizacionService {
  private readonly definiciones = inject(DefinicionesSyncService);
  private readonly rutinas = inject(RutinasSyncService);
  private readonly sesiones = inject(SesionesSyncService);

  async sincronizar(): Promise<void> {
    await this.definiciones.sincronizar();
    await Promise.all([this.rutinas.sincronizar(), this.sesiones.sincronizar()]);
  }
}
