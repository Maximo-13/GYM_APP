import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiService, ErrorApi } from './api.service';

describe('ApiService', () => {
  const api = new ApiService();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('devuelve el campo mensaje del servidor cuando el error trae JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ mensaje: 'El correo ya está registrado' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    await expect(api.post('/api/auth/registro', {})).rejects.toMatchObject({
      status: 409,
      message: 'El correo ya está registrado',
    });
  });

  it('usa mensajes por defecto para 400, 401 y 409 cuando el cuerpo no es JSON', async () => {
    const casos: [number, string][] = [
      [400, 'Revisa los datos ingresados e inténtalo de nuevo.'],
      [401, 'Correo o contraseña incorrectos.'],
      [409, 'Ya existe una cuenta con ese correo.'],
    ];

    for (const [status, mensaje] of casos) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Error plano', { status })));
      await expect(api.post('/api/auth/login', {})).rejects.toMatchObject({
        status,
        message: mensaje,
      });
    }
  });

  it('devuelve ErrorApi con status 0 cuando no hay conexión', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    let capturado: unknown;
    try {
      await api.get('/api/cuenta');
    } catch (e) {
      capturado = e;
    }

    expect(capturado).toBeInstanceOf(ErrorApi);
    expect((capturado as ErrorApi).status).toBe(0);
    expect((capturado as ErrorApi).message).toContain('No se pudo conectar');
  });
});
