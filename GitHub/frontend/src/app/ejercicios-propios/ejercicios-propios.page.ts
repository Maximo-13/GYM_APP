import { Component, type OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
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
  IonTextarea,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';

import { DatabaseService } from '../core/db/database.service';
import { type EjercicioPropio, type Enfasis, EjerciciosPropiosService } from '../core/ejercicios-propios.service';
import { SincronizacionService } from '../core/sincronizacion.service';

interface OpcionCatalogo {
  id: string;
  nombre: string;
}

/** Alta, edición y archivado de ejercicios propios, disponibles sin conexión. */
@Component({
  selector: 'app-ejercicios-propios',
  templateUrl: 'ejercicios-propios.page.html',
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
    IonTextarea,
    IonLabel,
    IonSelect,
    IonSelectOption,
  ],
})
export class EjerciciosPropiosPage implements OnInit {
  private readonly ejercicios = inject(EjerciciosPropiosService);
  private readonly sincronizacion = inject(SincronizacionService);
  private readonly db = inject(DatabaseService);
  private readonly alertas = inject(AlertController);
  private readonly ruta = inject(ActivatedRoute);

  readonly musculos = signal<OpcionCatalogo[]>([]);
  readonly patrones = signal<OpcionCatalogo[]>([]);
  readonly lista = signal<EjercicioPropio[]>([]);
  readonly mostrarArchivados = signal(true);
  readonly editando = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly guardando = signal(false);

  readonly nombre = signal('');
  readonly musculoId = signal<string | null>(null);
  readonly patronArticularId = signal<string | null>(null);
  readonly enfasis = signal<Enfasis | null>(null);
  readonly equipo = signal('');
  readonly notas = signal('');
  readonly enfasisOpciones: { valor: Enfasis | null; texto: string }[] = [
    { valor: null, texto: 'No sé' },
    { valor: 'NEUTRO', texto: 'Neutro' },
    { valor: 'ESTIRADO', texto: 'Estirado' },
    { valor: 'ACORTADO', texto: 'Acortado' },
  ];

  readonly visibles = computed(() =>
    this.mostrarArchivados() ? this.lista() : this.lista().filter((e) => !e.eliminado),
  );
  readonly volver = this.ruta.snapshot.queryParamMap.get('volver');

  async ngOnInit(): Promise<void> {
    const [musculos, patrones] = await Promise.all([
      this.db.consultar<OpcionCatalogo>('SELECT id, nombre FROM musculo ORDER BY nombre'),
      this.db.consultar<OpcionCatalogo>('SELECT id, nombre FROM patron_articular ORDER BY orden, nombre'),
    ]);
    this.musculos.set(musculos);
    this.patrones.set(patrones);
    await this.cargar();
  }

  private async cargar(): Promise<void> {
    this.lista.set(await this.ejercicios.listar(true));
  }

  empezarNuevo(): void {
    this.editando.set(null);
    this.nombre.set('');
    this.musculoId.set(null);
    this.patronArticularId.set(null);
    this.enfasis.set(null);
    this.equipo.set('');
    this.notas.set('');
    this.error.set(null);
  }

  seleccionar(e: EjercicioPropio): void {
    if (e.eliminado) return;
    this.editando.set(e.id);
    this.nombre.set(e.nombre);
    this.musculoId.set(e.musculoId);
    this.patronArticularId.set(e.patronArticularId);
    this.enfasis.set(e.enfasis);
    this.equipo.set(e.equipo ?? '');
    this.notas.set(e.notas ?? '');
    this.error.set(null);
  }

  async guardar(): Promise<void> {
    if (this.guardando()) return;
    this.guardando.set(true);
    this.error.set(null);
    try {
      const ficha = {
        nombre: this.nombre(),
        musculoId: this.musculoId(),
        patronArticularId: this.patronArticularId(),
        enfasis: this.enfasis(),
        equipo: this.equipo(),
        notas: this.notas(),
      };
      if (this.editando()) await this.ejercicios.editar(this.editando()!, ficha);
      else await this.ejercicios.crear(ficha);
      this.empezarNuevo();
      await this.cargar();
      void this.sincronizacion.sincronizar();
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'No se pudo guardar el ejercicio');
    } finally {
      this.guardando.set(false);
    }
  }

  async archivar(id: string): Promise<void> {
    const alerta = await this.alertas.create({
      header: '¿Archivar ejercicio?',
      message: 'Desaparecerá del selector, pero el historial seguirá mostrando su nombre y valores.',
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        { text: 'Archivar', role: 'destructive' },
      ],
    });
    await alerta.present();
    if ((await alerta.onDidDismiss()).role !== 'destructive') return;
    await this.ejercicios.archivar(id);
    if (this.editando() === id) this.empezarNuevo();
    await this.cargar();
    void this.sincronizacion.sincronizar();
  }

  async sincronizar(): Promise<void> {
    await this.sincronizacion.sincronizar();
    await this.cargar();
  }
}
