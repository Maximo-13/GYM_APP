import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

import type { PaquetePortabilidad } from '../src/app/core/portabilidad/tipos';

const api = 'http://localhost:8080';
const catalogo = 'd0e8f175-b9e6-5e60-92d2-90c779418b43';
const nombreCatalogo = 'Abducción de cadera en polea';
const inicio = '2026-12-23T12:00:00.123Z';
const rango = '?desde=2026-12-23T00:00:00Z&hasta=2026-12-25T00:00:00Z';

test.skip(!process.env.GYMAPP_E2E_REAL, 'Antes de ejecutar, inicia Spring Boot sobre MySQL de pruebas.');
test.setTimeout(90_000);

async function cuenta(request: APIRequestContext) {
  const email = `portabilidad-${randomUUID()}@example.org`;
  const password = randomUUID();
  const alta = await request.post(`${api}/api/auth/registro`, {
    data: { email, password, nombre: 'Prueba', nivel: 'INTERMEDIO' },
  });
  expect(alta.status()).toBe(201);
  const { token } = (await alta.json()) as { token: string };
  return { email, password, headers: { Authorization: `Bearer ${token}` } };
}

type Cuenta = Awaited<ReturnType<typeof cuenta>>;

async function abrir(page: Page, datos: Cuenta) {
  await page.goto('/entrar');
  await page.locator('ion-input[name="email"] input').fill(datos.email);
  await page.locator('ion-input[name="password"] input').fill(datos.password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(/\/inicio$/);
}

async function portabilidad(page: Page) {
  await page.getByRole('link', { name: 'Mi cuenta', exact: true }).click();
  await page.getByRole('link', { name: 'Importar y exportar', exact: true }).click();
  await expect(page).toHaveURL(/\/portabilidad$/);
}

async function exportar(request: APIRequestContext, datos: Cuenta): Promise<PaquetePortabilidad> {
  const respuesta = await request.get(`${api}/api/entrenamientos/exportacion`, { headers: datos.headers });
  expect(respuesta.status()).toBe(200);
  return respuesta.json() as Promise<PaquetePortabilidad>;
}

async function preparar(request: APIRequestContext, datos: Cuenta) {
  const [propio, rutina, numero, texto] = Array.from({ length: 4 }, () => randomUUID());
  const guardar = async (ruta: string, data: unknown) => {
    const respuesta = await request.put(`${api}/api/${ruta}`, { headers: datos.headers, data });
    expect(respuesta.status()).toBe(200);
  };
  await guardar(`ejercicios/propios/${propio}`, { version: 0, ficha: { nombre: 'Remo propio', notas: 'Técnica' } });
  await guardar(`columnas/${numero}`, {
    version: 0,
    ficha: { nombre: 'Descanso', tipo: 'NUMERO', unidad: 's', orden: 0 },
  });
  await guardar(`columnas/${texto}`, { version: 0, ficha: { nombre: 'Tempo', tipo: 'TEXTO', orden: 1 } });
  await guardar(`rutinas/${rutina}`, {
    version: 0,
    nombre: 'Espalda',
    orden: 0,
    ejercicios: [{ id: randomUUID(), ejercicioId: propio, seriesObjetivo: 3 }],
  });
  await guardar(`sesiones/${randomUUID()}`, {
    version: 0,
    rutinaId: rutina,
    inicio,
    fin: '2026-12-23T13:00:00.456Z',
    notas: 'Con columnas',
    ejercicios: [
      {
        id: randomUUID(),
        ejercicioId: propio,
        notas: 'Ejercicio propio',
        series: [
          {
            id: randomUUID(),
            numero: 1,
            pesoKg: 20.25,
            repeticiones: 8,
            rir: 2,
            completada: true,
            notas: 'Serie especial',
            valoresColumnas: [
              { columnaId: numero, valorNumero: 90.5 },
              { columnaId: texto, valorTexto: '3-1-1' },
            ],
          },
          { id: randomUUID(), numero: 2, completada: false },
        ],
      },
      { id: randomUUID(), ejercicioId: catalogo, series: [] },
    ],
  });
  await guardar(`sesiones/${randomUUID()}`, {
    version: 0,
    inicio: '2026-12-24T12:00:00Z',
    notas: 'Libre restaurada',
    ejercicios: [
      {
        id: randomUUID(),
        ejercicioId: catalogo,
        series: [{ id: randomUUID(), numero: 1, pesoKg: 33.5, repeticiones: 7, completada: true }],
      },
    ],
  });
}

for (const formato of ['csv', 'xlsx'] as const) {
  test(`descarga e importa ${formato} con la API real y reintenta sin duplicar`, async ({ browser, request }, info) => {
    const origen = await cuenta(request);
    const destino = await cuenta(request);
    const instalacionA = await browser.newContext();
    const instalacionB = await browser.newContext();
    try {
      await preparar(request, origen);
      const original = await exportar(request, origen);
      const a = await instalacionA.newPage();
      await abrir(a, origen);
      await portabilidad(a);
      const descarga = a.waitForEvent('download');
      await a.getByRole('button', { name: formato === 'csv' ? 'CSV' : 'Excel (.xlsx)', exact: true }).click();
      const archivo = info.outputPath(`gymapp.${formato}`);
      await (await descarga).saveAs(archivo);

      const b = await instalacionB.newPage();
      await abrir(b, destino);
      await portabilidad(b);
      await b.locator('input[type="file"]').setInputFiles(archivo);
      await expect(b.getByText('Listo para importar')).toBeVisible();

      const envios: { url: string; paquete: unknown; status: number }[] = [];
      await b.route('**/api/entrenamientos/importaciones/*', async (route) => {
        if (route.request().method() !== 'PUT') return route.continue();
        const respuesta = await route.fetch();
        envios.push({
          url: route.request().url(),
          paquete: route.request().postDataJSON(),
          status: respuesta.status(),
        });
        if (envios.length === 1) await route.abort('failed');
        else await route.fulfill({ response: respuesta });
      });
      await b.getByRole('button', { name: 'Importar a mi cuenta', exact: true }).click();
      await expect(b.getByText('Hay una importación sin confirmar')).toBeVisible();
      await b.reload();
      await b.getByRole('button', { name: 'Reintentar envío' }).click();
      await expect(b.getByText('Confirmada previamente (sin duplicar)')).toBeVisible();
      expect(envios).toEqual([
        { url: envios[0].url, paquete: original, status: 200 },
        { url: envios[0].url, paquete: original, status: 200 },
      ]);

      const copia = await exportar(request, destino);
      expect(copia.sesiones).toHaveLength(2);
      const historica = copia.sesiones.find((s) => s.datos.inicio === inicio)!;
      const propia = historica.datos.ejercicios[0];
      expect(historica.datos.rutinaId).toBe(copia.rutinas[0].id);
      expect(propia.ejercicioId).toBe(copia.ejerciciosPropios[0].id);
      expect(copia.rutinas[0].ejercicios[0].ejercicioId).toBe(propia.ejercicioId);
      expect(historica.datos.ejercicios[1].ejercicioId).toBe(catalogo);
      expect(propia.series[1].completada).toBe(false);
      expect(propia.series[0].valoresColumnas).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ columnaId: copia.columnas[0].id, valorNumero: 90.5 }),
          expect.objectContaining({ columnaId: copia.columnas[1].id, valorTexto: '3-1-1' }),
        ]),
      );
      const volumenA = await request.get(`${api}/api/progreso/volumen${rango}`, { headers: origen.headers });
      const volumenB = await request.get(`${api}/api/progreso/volumen${rango}`, { headers: destino.headers });
      expect(await volumenB.json()).toEqual(await volumenA.json());

      const libre = copia.sesiones.find((s) => s.datos.notas === 'Libre restaurada')!;
      // Un contexto nuevo garantiza que la sesión se descarga en una SQLite vacía.
      const limpia = await browser.newContext();
      try {
        const pagina = await limpia.newPage();
        const descargada = pagina.waitForResponse((r) => r.url().includes('/api/sesiones?limite=50') && r.ok());
        await abrir(pagina, destino);
        await descargada;
        const enCurso = pagina.locator('ion-card.en-curso');
        await expect(enCurso).toBeVisible({ timeout: 15_000 });
        const reciente = pagina
          .getByLabel('Entrenamientos recientes', { exact: true })
          .getByText('Espalda', { exact: true });
        await expect(reciente).toBeVisible();
        await pagina.route('**/api/**', (route) => route.abort('failed'));
        await enCurso.click();
        await expect(pagina).toHaveURL(`/sesion/${libre.id}`);
        await expect(pagina.locator('app-sesion ion-content')).toContainText(nombreCatalogo);

        // El entrenamiento finalizado debe abrir desde SQLite, incluso si la API sigue bloqueada.
        await pagina.getByRole('button', { name: 'Inicio', exact: true }).click();
        await reciente.click();
        await expect(pagina).toHaveURL(`/sesion/${historica.id}`);
        const tabla = pagina.getByRole('table', { name: 'Series de Remo propio' });
        await expect(tabla.getByRole('textbox', { name: 'Descanso', exact: true }).first()).toHaveValue('90.5');
        await expect(tabla.getByRole('textbox', { name: 'Tempo', exact: true }).first()).toHaveValue('3-1-1');
        await expect(tabla.getByRole('textbox', { name: 'Peso en kg', exact: true }).first()).toHaveValue('20.25');
        await expect(tabla.getByRole('button', { name: 'Desmarcar serie', exact: true })).toHaveCount(1);
        await expect(tabla.getByRole('button', { name: 'Marcar serie como hecha', exact: true })).toHaveCount(1);
      } finally {
        await limpia.close();
      }
    } finally {
      await instalacionA.close();
      await instalacionB.close();
      await request.delete(`${api}/api/cuenta`, { headers: origen.headers });
      await request.delete(`${api}/api/cuenta`, { headers: destino.headers });
    }
  });
}
