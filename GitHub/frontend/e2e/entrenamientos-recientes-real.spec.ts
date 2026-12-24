import { expect, type Page, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const api = 'http://localhost:8080/api';
const nombreRutina = 'Rutina de prueba Android';
const nombreEjercicio = 'Sentadilla con barra';

test.skip(!process.env.GYMAPP_E2E_REAL, 'Requiere Spring Boot con una base MySQL local de pruebas.');
test.use({ actionTimeout: 10_000 });
test.setTimeout(120_000);

async function entrar(page: Page, email: string, password: string) {
  await page.locator('ion-input[name="email"] input').fill(email);
  await page.locator('ion-input[name="password"] input').fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(/\/inicio$/);
}

test('guarda una rutina y su entrenamiento finalizado y los recupera tras cambiar de cuenta', async ({
  browser,
  request,
}) => {
  const cuentas = await Promise.all(
    ['Primera cuenta', 'Segunda cuenta'].map(async (nombre) => {
      const email = `entrenamiento-${randomUUID()}@example.org`;
      const password = randomUUID();
      const alta = await request.post(`${api}/auth/registro`, { data: { nombre, email, password } });
      expect(alta.status()).toBe(201);
      const { token } = (await alta.json()) as { token: string };
      return { email, password, headers: { Authorization: `Bearer ${token}` } };
    }),
  );
  const [principal, otra] = cuentas;
  const primera = await browser.newContext();
  const segunda = await browser.newContext();
  try {
    const a = await primera.newPage();
    await a.goto('/entrar');
    await entrar(a, principal.email, principal.password);
    await primera.route('**/api/**', (ruta) => ruta.abort('failed'));
    await a.getByRole('link', { name: 'Crear rutina', exact: true }).click();
    await a.getByRole('textbox', { name: 'Nombre', exact: true }).fill(nombreRutina);
    await a.getByRole('button', { name: '+ Añadir', exact: true }).click();
    const selector = a.locator('app-selector-ejercicios');
    await selector.locator('ion-searchbar input').fill(nombreEjercicio);
    await selector.locator('ion-item').filter({ hasText: nombreEjercicio }).click();
    await selector.getByRole('button', { name: /Añadir.*1/ }).click();
    await a.getByRole('button', { name: 'Guardar', exact: true }).click();
    await a.getByRole('button', { name: 'Empezar', exact: true }).click();
    await expect(a).toHaveURL(/\/sesion\/[^/]+$/);
    const sesionId = new URL(a.url()).pathname.split('/').at(-1)!;
    const peso = a.getByRole('textbox', { name: 'Peso en kg', exact: true }).first();
    await peso.fill('23.75');
    await peso.blur();
    await a.getByRole('button', { name: 'Terminar entrenamiento', exact: true }).click();
    const confirmacion = a.getByRole('alertdialog');
    await expect(confirmacion).toContainText('sin marcar como hechas');
    await confirmacion.getByRole('button', { name: 'Terminar', exact: true }).click();
    const recientesA = a.getByLabel('Entrenamientos recientes', { exact: true });
    await expect(recientesA).toContainText('Pendiente de sincronizar');
    const leerSesion = () => request.get(`${api}/sesiones/${sesionId}`, { headers: principal.headers });
    expect((await leerSesion()).status()).toBe(404);

    await primera.unroute('**/api/**');
    await a.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(recientesA).toContainText('Sincronizado');
    const confirmada = await leerSesion();
    expect(confirmada.ok()).toBeTruthy();
    expect(await confirmada.json()).toMatchObject({
      datos: {
        fin: expect.any(String),
        rutinaId: expect.any(String),
        ejercicios: [{ series: [{ pesoKg: 23.75, completada: false }, {}, {}] }],
      },
    });

    const b = await segunda.newPage();
    await b.goto('/entrar');
    await entrar(b, otra.email, otra.password);
    await expect(b.getByText('Todavía no tienes rutinas.')).toBeVisible();
    await expect(b.getByLabel('Entrenamientos recientes', { exact: true })).toHaveCount(0);
    await b.getByRole('link', { name: 'Mi cuenta', exact: true }).click();
    await b.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
    await expect(b).toHaveURL(/\/entrar$/);
    await entrar(b, principal.email, principal.password);
    await b.getByRole('link', { name: 'Mi cuenta', exact: true }).click();
    await b.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
    await expect(b).toHaveURL(/\/entrar$/);
    await entrar(b, principal.email, principal.password);
    const reciente = b.getByLabel('Entrenamientos recientes', { exact: true }).getByText(nombreRutina, { exact: true });
    await expect(reciente).toBeVisible();
    await segunda.route('**/api/**', (ruta) => ruta.abort('failed'));
    await reciente.click();
    await expect(b).toHaveURL(`/sesion/${sesionId}`);
    await expect(b.getByRole('textbox', { name: 'Peso en kg', exact: true }).first()).toHaveValue('23.75');
  } finally {
    await Promise.all([primera.close(), segunda.close()]);
    await Promise.all(cuentas.map(({ headers }) => request.delete(`${api}/cuenta`, { headers })));
  }
});
