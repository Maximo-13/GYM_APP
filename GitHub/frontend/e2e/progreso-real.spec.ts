import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const api = 'http://localhost:8080';
const ejercicio = 'd0e8f175-b9e6-5e60-92d2-90c779418b43';
const limites = '?desde=2026-11-01T04%3A00%3A00.000Z&hasta=2026-11-02T05%3A00%3A00.000Z';

test.use({ timezoneId: 'America/New_York' });
test.skip(!process.env.GYMAPP_E2E_REAL, 'Requiere Spring Boot con una base MySQL local de pruebas.');

for (const nivel of ['PRINCIPIANTE', 'INTERMEDIO', 'AVANZADO'] as const) {
  test(`recupera progreso y guarda recuperación en MySQL (${nivel})`, async ({ page, request }) => {
    const email = `progreso-${randomUUID()}@example.org`;
    const password = randomUUID();
    const alta = await request.post(`${api}/api/auth/registro`, {
      data: { email, password, nombre: 'Prueba de progreso', nivel },
    });
    expect(alta.status()).toBe(201);
    const { token } = (await alta.json()) as { token: string };
    const headers = { Authorization: `Bearer ${token}` };

    try {
      const series = Array.from({ length: 52 }, (_, indice) => ({
        id: randomUUID(),
        numero: indice + 1,
        pesoKg: 20,
        repeticiones: 5,
        rir: 2,
        completada: indice < 51,
      }));
      for (const inicio of ['2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z']) {
        const sesion = await request.put(`${api}/api/sesiones/${randomUUID()}`, {
          headers,
          data: { version: 0, inicio, ejercicios: [{ id: randomUUID(), ejercicioId: ejercicio, series }] },
        });
        expect(sesion.status()).toBe(200);
        // Cada sesión usa UUID de serie propios.
        for (const serie of series) serie.id = randomUUID();
      }
      const volumen = await request.get(`${api}/api/progreso/volumen${limites}`, { headers });
      expect(volumen.status()).toBe(200);
      const { musculos } = (await volumen.json()) as {
        musculos: { musculoId: string; nombre: string; seriesDirectas: number }[];
      };
      const musculo = musculos.find((m) => m.seriesDirectas === 51)!;
      expect(musculo).toBeTruthy();

      await page.goto('/entrar');
      await page.locator('ion-input[name="email"] input').fill(email);
      await page.locator('ion-input[name="password"] input').fill(password);
      await page.getByRole('button', { name: 'Entrar' }).click();
      await expect(page).toHaveURL(/\/inicio$/);
      await page.getByRole('link', { name: 'Progreso' }).click();
      await expect(page.getByRole('heading', { name: 'Volumen del período' })).toBeVisible();
      await page.getByLabel('Desde', { exact: true }).fill('2026-11-01');
      await page.getByLabel('Hasta', { exact: true }).fill('2026-11-01');
      const volumenUi = page.waitForResponse((r) => r.url().includes(`/api/progreso/volumen${limites}`));
      await page.getByRole('button', { name: 'Consultar período' }).click();
      expect((await volumenUi).status()).toBe(200);
      await expect(page.getByText('51', { exact: true })).toBeVisible();
      await expect(page.getByText('255', { exact: true })).toBeVisible();
      await expect(page.getByText(/5[.,\s]?100 kg/).first()).toBeVisible();
      await expect(page.getByText(/51 series directas · 51 efectivas/).first()).toBeVisible();

      await page.getByLabel('Ejercicio', { exact: true }).selectOption(ejercicio);
      await expect(page.getByRole('listitem')).toHaveCount(50);
      await page.getByRole('button', { name: 'Ver más series' }).click();
      await expect(page.getByRole('listitem')).toHaveCount(51);
      await expect(page.getByText('Peso máximo: 20 kg')).toBeVisible();
      await page.getByRole('link', { name: `Recuperación de ${musculo.nombre}`, exact: true }).click();
      await expect(page.getByRole('heading', { name: musculo.nombre, exact: true })).toBeVisible();
      await expect(page.getByText(/51 series directas en este período/)).toBeVisible();
      await expect(
        page.getByText(nivel === 'PRINCIPIANTE' ? /sentiste la recuperación/ : /entre tus sesiones del período/),
      ).toBeVisible();
      await page.getByRole('radio', { name: 'Bien', exact: true }).check();
      await page.getByRole('radio', { name: 'Mantener', exact: true }).check();

      const ruta = `${api}/api/recuperacion/${musculo.musculoId}${limites}`;
      if (nivel === 'PRINCIPIANTE') {
        const cambio = await request.put(ruta, {
          headers,
          data: { version: 0, recuperacion: 'MALA', ajuste: 'BAJAR' },
        });
        expect(cambio.status()).toBe(200);
      }
      await page.getByRole('button', { name: 'Guardar respuesta', exact: true }).click();
      if (nivel === 'PRINCIPIANTE') {
        await expect(page.getByText('Respuesta del servidor: Mal · Bajar.')).toBeVisible();
        await expect(page.getByRole('radio', { name: 'Bien', exact: true })).toBeChecked();
        await page.getByRole('button', { name: 'Guardar mi respuesta' }).click();
      }
      await expect(page.getByText('Respuesta guardada.')).toBeVisible();
      const persistido = await request.get(ruta, { headers });
      expect(persistido.status()).toBe(200);
      expect(await persistido.json()).toMatchObject({
        respuesta: {
          version: nivel === 'PRINCIPIANTE' ? 2 : 1,
          recuperacion: 'BUENA',
          ajuste: 'MANTENER',
          seriesDirectasAlResponder: 51,
        },
      });
      await page.reload();
      await expect(page.getByRole('radio', { name: 'Bien', exact: true })).toBeChecked();
      await expect(page.getByRole('radio', { name: 'Mantener', exact: true })).toBeChecked();
    } finally {
      await request.delete(`${api}/api/cuenta`, { headers });
    }
  });
}
