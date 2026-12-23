import { expect, test } from '@playwright/test';

const usuarioMock = {
  id: '11111111-1111-4111-8111-111111111111',
  nombre: 'Ana Prueba',
  email: 'ana@ejemplo.com',
  nivel: 'PRINCIPIANTE',
  pesoCorporalKg: null,
  objetivo: null,
  diasPorSemana: null,
  tienePassword: true,
  vinculadoGoogle: false,
};

test.describe('Acceso por correo (G2)', () => {
  test('redirige a /entrar cuando no hay sesión', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/entrar$/);
    await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible();
  });

  test('muestra error de correo duplicado (409) y permite registrar (201)', async ({ page }) => {
    let intento = 0;
    await page.route('**/api/auth/registro', async (route) => {
      intento += 1;
      if (intento === 1) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ mensaje: 'Ya existe una cuenta con ese correo' }),
        });
        return;
      }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ token: 'jwt-prueba', usuario: usuarioMock, nueva: true }),
      });
    });

    await page.goto('/crear-cuenta');
    await page.locator('ion-input[name="nombre"] input').fill('Ana Prueba');
    await page.locator('ion-input[name="email"] input').fill('ana@ejemplo.com');
    await page.locator('ion-input[name="password"] input').fill('secreto123');
    await page.getByRole('radio', { name: /Principiante/i }).click();

    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(page.getByRole('alert')).toContainText('Ya existe una cuenta con ese correo');

    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(page).toHaveURL(/\/inicio$/);
  });

  test('login inválido (401), error de red (0) y login válido (200)', async ({ page }) => {
    let paso = 0;
    await page.route('**/api/auth/login', async (route) => {
      paso += 1;
      if (paso === 1) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ mensaje: 'Correo o contraseña incorrectos' }),
        });
        return;
      }
      if (paso === 2) {
        await route.abort('failed');
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ token: 'jwt-prueba', usuario: usuarioMock, nueva: false }),
      });
    });

    await page.goto('/entrar');
    await page.locator('ion-input[name="email"] input').fill('ana@ejemplo.com');
    await page.locator('ion-input[name="password"] input').fill('incorrecta');

    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page.getByRole('alert')).toContainText('Correo o contraseña incorrectos');

    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page.getByRole('alert')).toContainText('No se pudo conectar');

    await page.locator('ion-input[name="password"] input').fill('secreto123');
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page).toHaveURL(/\/inicio$/);
  });
});
