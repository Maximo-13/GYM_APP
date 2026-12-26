import { expect, type Page, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const api = 'http://localhost:8080/api';

test.skip(!process.env.GYMAPP_E2E_REAL, 'Requiere Spring Boot con una base MySQL local de pruebas.');
test.use({ actionTimeout: 10_000 });
test.setTimeout(120_000);

async function entrar(page: Page, email: string, password: string) {
  await page.goto('/entrar');
  await page.locator('ion-input[name="email"] input').fill(email);
  await page.locator('ion-input[name="password"] input').fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(/\/inicio$/);
}

test('propaga el borrado tras perder la confirmación del alta y rechaza la edición offline de otro dispositivo', async ({
  browser,
  request,
}) => {
  const email = `eliminacion-${randomUUID()}@example.org`;
  const password = randomUUID();
  const cuenta = await request.post(`${api}/auth/registro`, {
    data: { email, password, nombre: 'Prueba de eliminación' },
  });
  expect(cuenta.status()).toBe(201);
  const { token } = (await cuenta.json()) as { token: string };
  const headers = { Authorization: `Bearer ${token}` };
  const origen = await browser.newContext();
  const otro = await browser.newContext();
  try {
    const a = await origen.newPage();
    await entrar(a, email, password);
    let confirmada = false;
    await a.route('**/api/sesiones/*', async (ruta) => {
      if (ruta.request().method() !== 'PUT') return ruta.continue();
      if (!confirmada) {
        expect((await ruta.fetch()).status()).toBe(200);
        confirmada = true;
      }
      await ruta.abort('failed');
    });
    await a.getByRole('button', { name: 'Entrenamiento libre', exact: true }).click();
    await expect(a).toHaveURL(/\/sesion\/[^/]+$/);
    const id = new URL(a.url()).pathname.split('/').at(-1)!;
    const leerSesion = async () => {
      const respuesta = await request.get(`${api}/sesiones/${id}`, { headers });
      expect(respuesta.status()).toBe(200);
      return respuesta.json();
    };
    await expect.poll(() => confirmada).toBe(true);
    expect(await leerSesion()).toMatchObject({ id, eliminada: false, datos: { version: 1 } });

    const b = await otro.newPage();
    await entrar(b, email, password);
    const enCurso = b.locator('ion-card.en-curso');
    await expect(enCurso).toBeVisible();
    await otro.route('**/api/**', (ruta) => ruta.abort('failed'));
    await enCurso.click();
    await b.getByRole('button', { name: /Añadir ejercicio/ }).click();
    const selector = b.locator('app-selector-ejercicios');
    await selector.locator('ion-searchbar input').fill('Sentadilla con barra');
    await selector.locator('ion-item').filter({ hasText: 'Sentadilla con barra' }).click();
    await selector.getByRole('button', { name: /Añadir.*1/ }).click();
    await expect(b.getByRole('table', { name: 'Series de Sentadilla con barra' })).toBeVisible();
    await b.getByRole('button', { name: 'Inicio', exact: true }).click();
    await expect(b.getByText(/entrenamiento\(s\) pendiente/)).toBeVisible();

    await a.getByRole('button', { name: 'Descartar sesión', exact: true }).click();
    await a.getByRole('alertdialog').getByRole('button', { name: 'Descartar', exact: true }).click();
    await expect(a).toHaveURL(/\/inicio$/);
    await expect.poll(leerSesion).toMatchObject({ id, eliminada: true, datos: { version: 2, ejercicios: [] } });

    await otro.unroute('**/api/**');
    const rechazo = b.waitForResponse(
      (res) => res.request().method() === 'PUT' && res.url().endsWith(`/sesiones/${id}`),
    );
    await b.getByRole('button', { name: 'Reintentar sincronización', exact: true }).click();
    expect((await rechazo).status()).toBe(409);
    await b.getByRole('button', { name: 'Aceptar eliminación', exact: true }).click();
    await expect(enCurso).toHaveCount(0);
    await b.reload();
    await expect(b.getByText('Todavía no tienes rutinas.')).toBeVisible();
    await expect(enCurso).toHaveCount(0);
    expect(await leerSesion()).toMatchObject({ id, eliminada: true, datos: { version: 2, ejercicios: [] } });
    const exportacion = await request.get(`${api}/entrenamientos/exportacion`, { headers });
    expect(exportacion.status()).toBe(200);
    expect(await exportacion.json()).toMatchObject({ sesiones: [] });
  } finally {
    await Promise.all([origen.close(), otro.close()]);
    await request.delete(`${api}/cuenta`, { headers });
  }
});
