import { Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';

import { environment } from '../../environments/environment';

/** Error de la API con un mensaje listo para mostrar al usuario. */
export class ErrorApi extends Error {
  constructor(
    readonly status: number,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

/** Llamadas al servidor (Spring Boot). Los errores llegan como {"mensaje": "..."}. */
@Injectable({ providedIn: 'root' })
export class ApiService {
  readonly base = Capacitor.isNativePlatform() ? environment.apiUrlTelefono : environment.apiUrl;

  get<T>(ruta: string, token?: string): Promise<T> {
    return this.pedir<T>('GET', ruta, undefined, token);
  }

  post<T>(ruta: string, cuerpo: unknown, token?: string): Promise<T> {
    return this.pedir<T>('POST', ruta, cuerpo, token);
  }

  put<T>(ruta: string, cuerpo: unknown, token?: string): Promise<T> {
    return this.pedir<T>('PUT', ruta, cuerpo, token);
  }

  delete<T = void>(ruta: string, token?: string): Promise<T> {
    return this.pedir<T>('DELETE', ruta, undefined, token);
  }

  private async pedir<T>(metodo: string, ruta: string, cuerpo?: unknown, token?: string): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (cuerpo !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers['Authorization'] = `Bearer ${token}`;

    let res: Response;
    try {
      res = await fetch(`${this.base}${ruta}`, {
        method: metodo,
        headers,
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      });
    } catch {
      throw new ErrorApi(0, 'No se pudo conectar con el servidor. Revisa tu conexión a internet.');
    }

    const texto = await res.text();
    let datos: { mensaje?: string } | null = null;
    if (texto) {
      try {
        datos = JSON.parse(texto) as { mensaje?: string };
      } catch {
        datos = null;
      }
    }
    if (!res.ok) {
      throw new ErrorApi(res.status, datos?.mensaje ?? this.mensajePorDefecto(res.status));
    }
    return datos as T;
  }

  private mensajePorDefecto(status: number): string {
    switch (status) {
      case 400:
        return 'Revisa los datos ingresados e inténtalo de nuevo.';
      case 401:
        return 'Correo o contraseña incorrectos.';
      case 409:
        return 'Ya existe una cuenta con ese correo.';
      default:
        return `Error del servidor (${status})`;
    }
  }
}
