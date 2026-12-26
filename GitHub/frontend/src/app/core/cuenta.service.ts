import { Injectable, inject, signal } from '@angular/core';
import { Preferences } from '@capacitor/preferences';
import { type GoogleLoginResponseOnline, SocialLogin } from '@capgo/capacitor-social-login';

import { environment } from '../../environments/environment';

import { ApiService, ErrorApi } from './api.service';
import { type DatosPerfil, type Nivel, PerfilService } from './perfil.service';
import { claveImportacionPendiente } from './portabilidad/preferencias';

export interface UsuarioServidor {
  id: string;
  nombre: string;
  email: string;
  nivel: Nivel;
  pesoCorporalKg: number | null;
  objetivo: string | null;
  diasPorSemana: number | null;
  tienePassword: boolean;
  vinculadoGoogle: boolean;
}

interface RespuestaAuth {
  token: string;
  usuario: UsuarioServidor;
  nueva: boolean;
}

export interface DatosRegistro {
  nombre: string;
  email: string;
  password: string;
  nivel: Nivel;
}

const CLAVE_TOKEN = 'sesion.token';
const CLAVE_USUARIO = 'sesion.usuario';
/** Cambios del perfil hechos sin internet, pendientes de enviar al servidor. */
const CLAVE_PERFIL_PENDIENTE = 'sesion.perfilPendiente';

/**
 * Sesión de la cuenta (RF-01). El token se guarda en el almacenamiento de la app,
 * así la sesión sigue abierta al cerrar y volver a abrir, incluso sin internet.
 */
@Injectable({ providedIn: 'root' })
export class CuentaService {
  private readonly api = inject(ApiService);
  private readonly perfil = inject(PerfilService);

  readonly usuario = signal<UsuarioServidor | null>(null);
  private token: string | null = null;
  private sesionEpoch = 0;
  private cargada?: Promise<void>;
  private googleIniciado?: Promise<void>;

  readonly googleDisponible = !!environment.googleWebClientId;

  /** Lee la sesión guardada una sola vez. */
  cargar(): Promise<void> {
    this.cargada ??= (async () => {
      this.token = (await Preferences.get({ key: CLAVE_TOKEN })).value;
      const guardado = (await Preferences.get({ key: CLAVE_USUARIO })).value;
      this.usuario.set(this.token && guardado ? (JSON.parse(guardado) as UsuarioServidor) : null);
      // Si quedaron cambios sin enviar, se intenta en segundo plano.
      void this.enviarPerfilPendiente().catch(() => undefined);
    })();
    return this.cargada;
  }

  async haySesion(): Promise<boolean> {
    await this.cargar();
    return !!this.token;
  }

  /** Indica si existen cambios del perfil guardados localmente pendientes de enviar al servidor. */
  async tienePerfilPendiente(): Promise<boolean> {
    return !!(await Preferences.get({ key: CLAVE_PERFIL_PENDIENTE })).value;
  }

  /** Contexto atómico de sesión para evitar cruzar datos entre cuentas durante una sincronización. */
  async contextoSync(): Promise<{ usuarioId: string; token: string; epoch: number } | null> {
    await this.cargar();
    const usuarioId = this.usuario()?.id;
    if (!this.token || !usuarioId) return null;
    return { usuarioId, token: this.token, epoch: this.sesionEpoch };
  }

  sesionCoincide(ctx: { usuarioId: string; token: string; epoch: number }): boolean {
    return this.sesionEpoch === ctx.epoch && this.token === ctx.token && this.usuario()?.id === ctx.usuarioId;
  }

  async registrar(datos: DatosRegistro): Promise<void> {
    const id = await this.perfil.idLocalPrevio();
    const res = await this.api.post<RespuestaAuth>('/api/auth/registro', { ...datos, id });
    await this.guardarSesion(res);
  }

  async entrar(email: string, password: string): Promise<void> {
    const res = await this.api.post<RespuestaAuth>('/api/auth/login', { email, password });
    await this.guardarSesion(res);
  }

  /**
   * Entrar con Google: Google confirma la identidad y nuestro servidor crea
   * o vincula la cuenta. `nivel` solo se usa si la cuenta es nueva.
   */
  async entrarConGoogle(nivel: Nivel | null): Promise<boolean> {
    const idToken = await this.tokenDeGoogle();
    const id = await this.perfil.idLocalPrevio();
    const res = await this.api.post<RespuestaAuth>('/api/auth/google', { idToken, id, nivel });
    await this.guardarSesion(res);
    return res.nueva;
  }

  /** Vincula Google a la cuenta con la sesión iniciada. */
  async vincularGoogle(): Promise<void> {
    const idToken = await this.tokenDeGoogle();
    const usuario = await this.api.post<UsuarioServidor>('/api/cuenta/google', { idToken }, this.token ?? undefined);
    this.usuario.set(usuario);
    await Preferences.set({ key: CLAVE_USUARIO, value: JSON.stringify(usuario) });
  }

  /**
   * Guarda el perfil primero en el teléfono (funciona sin internet) y luego lo
   * envía al servidor. Si no hay conexión, queda pendiente y se envía más tarde.
   * Devuelve true si ya quedó guardado también en el servidor.
   */
  async guardarPerfil(datos: DatosPerfil): Promise<boolean> {
    const actual = this.usuario();
    if (!actual) throw new ErrorApi(401, 'No hay sesión iniciada');
    const usuario: UsuarioServidor = { ...actual, ...datos };
    this.usuario.set(usuario);
    await Preferences.set({ key: CLAVE_USUARIO, value: JSON.stringify(usuario) });
    await this.perfil.establecer({ id: usuario.id, email: usuario.email, ...datos });
    await Preferences.set({ key: CLAVE_PERFIL_PENDIENTE, value: JSON.stringify(datos) });
    return this.enviarPerfilPendiente();
  }

  /** Envía al servidor el perfil pendiente, si lo hay. Sin conexión no falla: lo deja para luego. */
  async enviarPerfilPendiente(): Promise<boolean> {
    const pendiente = (await Preferences.get({ key: CLAVE_PERFIL_PENDIENTE })).value;
    if (!pendiente || !this.token) return !pendiente;
    try {
      const usuario = await this.api.put<UsuarioServidor>('/api/cuenta/perfil', JSON.parse(pendiente), this.token);
      await Preferences.remove({ key: CLAVE_PERFIL_PENDIENTE });
      this.usuario.set(usuario);
      await Preferences.set({ key: CLAVE_USUARIO, value: JSON.stringify(usuario) });
      return true;
    } catch (e) {
      if (e instanceof ErrorApi && e.status === 0) return false; // sin conexión: se reintenta luego
      await Preferences.remove({ key: CLAVE_PERFIL_PENDIENTE });
      throw e;
    }
  }

  /** Borra la cuenta en el servidor y todos sus datos del teléfono (RNF-07). Requiere internet. */
  async borrarCuenta(): Promise<void> {
    const id = this.usuario()?.id;
    if (!this.token || !id) return;
    await this.api.delete('/api/cuenta', this.token);
    await this.cerrarSesion();
    await this.perfil.borrarDatosLocales(id);
    await Preferences.remove({ key: claveImportacionPendiente(id) });
  }

  async cerrarSesion(): Promise<void> {
    if (this.googleDisponible && this.usuario()?.vinculadoGoogle) {
      await SocialLogin.logout({ provider: 'google' }).catch(() => undefined);
    }
    await Preferences.remove({ key: CLAVE_TOKEN });
    await Preferences.remove({ key: CLAVE_USUARIO });
    await Preferences.remove({ key: CLAVE_PERFIL_PENDIENTE });
    this.sesionEpoch += 1;
    this.token = null;
    this.usuario.set(null);
    await this.perfil.olvidarActual();
  }

  private async guardarSesion(res: RespuestaAuth): Promise<void> {
    const { id, nombre, email, nivel, pesoCorporalKg, objetivo, diasPorSemana } = res.usuario;
    try {
      const idAnterior = await this.perfil.idLocalPrevio();
      await this.perfil.establecer({ id, nombre, email, nivel, pesoCorporalKg, objetivo, diasPorSemana });
      // Lo registrado en el teléfono antes de tener cuenta pasa a esta cuenta.
      if (idAnterior) await this.perfil.adoptarDatosSinCuenta(idAnterior, id);
    } catch {
      throw new Error('La cuenta se verificó, pero este teléfono no pudo abrir el perfil local. Vuelve a intentarlo.');
    }
    await Preferences.set({ key: CLAVE_USUARIO, value: JSON.stringify(res.usuario) });
    await Preferences.set({ key: CLAVE_TOKEN, value: res.token });
    this.sesionEpoch += 1;
    this.token = res.token;
    this.usuario.set(res.usuario);
  }

  private async tokenDeGoogle(): Promise<string> {
    if (!this.googleDisponible) {
      throw new ErrorApi(503, 'El inicio de sesión con Google todavía no está configurado');
    }
    this.googleIniciado ??= SocialLogin.initialize({ google: { webClientId: environment.googleWebClientId } });
    await this.googleIniciado;
    const { result } = await SocialLogin.login({ provider: 'google', options: { scopes: ['email', 'profile'] } });
    const idToken = (result as GoogleLoginResponseOnline).idToken;
    if (!idToken) throw new ErrorApi(401, 'Google no devolvió tu identidad. Inténtalo de nuevo.');
    return idToken;
  }
}
