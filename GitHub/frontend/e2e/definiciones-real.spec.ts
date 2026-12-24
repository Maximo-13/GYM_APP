import { expect, type Page, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const api = 'http://localhost:8080';
const nombre = 'Remo propio sin clasificar';
const descanso = 'Descanso de la serie';
const tempo = 'Tempo personalizado';
const rutasApi = '**/api/**';

test.use({ actionTimeout: 10_000 });
test.skip(!process.env.GYMAPP_E2E_REAL, 'Requiere Spring Boot con una base MySQL local de pruebas.');
test.setTimeout(120_000);

async function entrar(page: Page, email: string, password: string) {
  await page.goto('/entrar');
  await page.locator('ion-input[name="email"] input').fill(email);
  await page.locator('ion-input[name="password"] input').fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(/\/inicio$/);
}

async function mostrarValores(page: Page) {
  const tabla = page.getByRole('table', { name: `Series de ${nombre}` });
  await expect(tabla.getByRole('textbox', { name: descanso, exact: true }).first()).toHaveValue('90.5');
  await expect(tabla.getByRole('textbox', { name: tempo, exact: true }).first()).toHaveValue('3-1-1');
}

test('recupera ejercicios propios y columnas desde dos instalaciones y conserva el historial archivado', async ({
  browser,
  request,
}) => {
  const email = `definiciones-${randomUUID()}@example.org`;
  const password = randomUUID();
  const alta = await request.post(`${api}/api/auth/registro`, {
    data: { nombre: 'Prueba de definiciones', nivel: 'PRINCIPIANTE', email, password },
  });
  expect(alta.status()).toBe(201);
  const { token } = (await alta.json()) as { token: string };
  const headers = { Authorization: `Bearer ${token}` };
  const leer = async <T>(ruta: string): Promise<T> => {
    const respuesta = await request.get(`${api}/api/${ruta}`, { headers });
    expect(respuesta.status()).toBe(200);
    return respuesta.json() as Promise<T>;
  };
  const instalacionA = await browser.newContext();
  const instalacionB = await browser.newContext();
  try {
    const a = await instalacionA.newPage();
    await entrar(a, email, password);
    await instalacionA.route(rutasApi, (ruta) => ruta.abort('failed'));
    await a.getByRole('link', { name: 'Ejercicios propios', exact: true }).click();
    await a.getByRole('textbox', { name: 'Nombre del ejercicio', exact: true }).fill(nombre);
    await a.getByRole('button', { name: 'Crear ejercicio', exact: true }).click();
    await expect(a.getByRole('heading', { name: nombre })).toBeVisible();
    await expect(a.getByText(/Sin clasificar/)).toBeVisible();
    await a.goto('/columnas');
    const columna = a.getByRole('textbox', { name: 'Nombre de la columna', exact: true });
    await columna.fill(descanso);
    await a.getByRole('button', { name: 'Crear columna', exact: true }).click();
    await expect(a.getByRole('heading', { name: descanso })).toBeVisible();
    await columna.fill(tempo);
    await a.locator('ion-select[label="Tipo"]').click();
    await a.getByRole('radio', { name: 'Texto', exact: true }).click();
    await a.getByRole('button', { name: 'OK', exact: true }).click();
    await a.getByRole('button', { name: 'Crear columna', exact: true }).click();
    await expect(a.getByRole('heading', { name: tempo })).toBeVisible();

    await a.goto('/inicio');
    await a.getByRole('button', { name: 'Entrenamiento libre', exact: true }).click();
    await expect(a).toHaveURL(/\/sesion\/[^/]+$/);
    const sesionId = new URL(a.url()).pathname.split('/').at(-1)!;
    await a.getByRole('button', { name: /Añadir ejercicio/ }).click();
    const selector = a.locator('app-selector-ejercicios');
    await selector.locator('ion-item').filter({ hasText: nombre }).click();
    await selector.getByRole('button', { name: /Añadir.*1/ }).click();
    for (const [label, valor] of [
      [descanso, '90.5'],
      [tempo, '3-1-1'],
    ]) {
      const input = a.getByRole('textbox', { name: label, exact: true }).first();
      await input.fill(valor);
      await input.blur();
    }
    await a.getByRole('textbox', { name: 'Peso en kg', exact: true }).first().fill('20');
    await a.getByRole('textbox', { name: 'Peso en kg', exact: true }).first().blur();
    await mostrarValores(a);
    await a.close();
    const aReabierta = await instalacionA.newPage();
    await aReabierta.goto(`/sesion/${sesionId}`);
    await mostrarValores(aReabierta);
    expect(await leer('columnas')).toEqual([]);
    expect(await leer('ejercicios/propios')).toEqual([]);
    expect(await leer('sesiones')).toEqual([]);

    await instalacionA.unroute(rutasApi);
    const envios: { ruta: string; cuerpo: unknown; estado: number }[] = [];
    const rutaSesion = `/api/sesiones/${sesionId}`;
    await aReabierta.route(rutasApi, async (ruta) => {
      if (ruta.request().method() !== 'PUT') return ruta.continue();
      const path = new URL(ruta.request().url()).pathname;
      const respuesta = await ruta.fetch();
      const perderRespuesta = path === rutaSesion && !envios.some((envio) => envio.ruta === rutaSesion);
      envios.push({ ruta: path, cuerpo: ruta.request().postDataJSON(), estado: respuesta.status() });
      if (perderRespuesta) await ruta.abort('failed');
      else await ruta.fulfill({ response: respuesta });
    });
    await aReabierta.goto('/inicio');
    await expect.poll(() => envios.filter((envio) => envio.ruta === rutaSesion).length).toBe(1);
    await aReabierta.getByRole('button', { name: 'Reintentar sincronización', exact: true }).click();
    await expect.poll(() => envios.filter((envio) => envio.ruta === rutaSesion).length).toBe(2);
    const [primero, segundo] = envios.filter((envio) => envio.ruta === rutaSesion);
    expect(primero).toEqual(segundo);
    expect(primero.estado).toBe(200);
    const indice = envios.findIndex((envio) => envio.ruta === rutaSesion);
    expect(envios.slice(0, indice).filter((envio) => envio.ruta.startsWith('/api/columnas/'))).toHaveLength(2);
    expect(envios.slice(0, indice).filter((envio) => envio.ruta.startsWith('/api/ejercicios/propios/'))).toHaveLength(
      1,
    );

    const ejercicios = await leer<
      {
        id: string;
        version: number;
        eliminado: boolean;
        ficha: { nombre: string; musculoId: string | null; patronArticularId: string | null };
      }[]
    >('ejercicios/propios');
    const columnas =
      await leer<{ id: string; version: number; eliminada: boolean; ficha: { nombre: string; tipo: string } }[]>(
        'columnas',
      );
    expect(ejercicios).toHaveLength(1);
    expect(ejercicios[0]).toMatchObject({ version: 1, ficha: { nombre, musculoId: null, patronArticularId: null } });
    expect(columnas).toHaveLength(2);
    const colNumero = columnas.find((col) => col.ficha.nombre === descanso)!;
    const colTexto = columnas.find((col) => col.ficha.nombre === tempo)!;
    expect(colNumero).toMatchObject({ version: 1, ficha: { tipo: 'NUMERO' } });
    expect(colTexto).toMatchObject({ version: 1, ficha: { tipo: 'TEXTO' } });
    const sesiones = await leer<
      {
        id: string;
        datos: { version: number; ejercicios: { series: { id: string; valoresColumnas: unknown[] }[] }[] };
      }[]
    >('sesiones');
    expect(sesiones).toHaveLength(1);
    expect(sesiones[0]).toMatchObject({ id: sesionId, datos: { version: 1 } });
    const series = sesiones[0].datos.ejercicios[0].series;
    expect(new Set(series.map((serie) => serie.id)).size).toBe(series.length);
    expect(series[0].valoresColumnas).toHaveLength(2);
    expect(series[0].valoresColumnas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ columnaId: colNumero.id, valorNumero: 90.5 }),
        expect.objectContaining({ columnaId: colTexto.id, valorTexto: '3-1-1' }),
      ]),
    );

    const b = await instalacionB.newPage();
    await entrar(b, email, password);
    const enCurso = b.locator('ion-card.en-curso');
    await expect(enCurso).toBeVisible();
    await instalacionB.route(rutasApi, (ruta) => ruta.abort('failed'));
    await enCurso.click();
    await mostrarValores(b);
    await instalacionB.unroute(rutasApi);

    await aReabierta.goto('/ejercicios-propios');
    await aReabierta.getByRole('button', { name: 'Archivar', exact: true }).click();
    await aReabierta.getByRole('alertdialog').getByRole('button', { name: 'Archivar', exact: true }).click();
    await expect
      .poll(async () => (await leer<{ eliminado: boolean }>(`ejercicios/propios/${ejercicios[0].id}`)).eliminado)
      .toBe(true);
    await aReabierta.goto('/columnas');
    await aReabierta
      .locator('ion-item')
      .filter({ has: aReabierta.getByRole('heading', { name: descanso }) })
      .getByRole('button', { name: 'Archivar', exact: true })
      .click();
    await aReabierta.getByRole('alertdialog').getByRole('button', { name: 'Archivar', exact: true }).click();
    await expect
      .poll(async () => (await leer<{ eliminada: boolean }>(`columnas/${colNumero.id}`)).eliminada)
      .toBe(true);

    await b.goto('/columnas');
    await b.getByRole('button', { name: 'Sincronizar', exact: true }).click();
    const filaArchivada = b.locator('ion-item').filter({ has: b.getByRole('heading', { name: descanso }) });
    await expect(filaArchivada.getByText('Archivada', { exact: true })).toBeVisible();
    await b.getByRole('button', { name: 'Ocultar archivadas', exact: true }).click();
    await expect(filaArchivada).toHaveCount(0);
    await b.goto('/inicio');
    await enCurso.click();
    await mostrarValores(b);
    await expect(b.getByRole('textbox', { name: descanso, exact: true }).first()).toHaveAttribute('readonly', '');
    await b.getByRole('button', { name: /Añadir ejercicio/ }).click();
    const catalogo = b.locator('app-selector-ejercicios ion-item');
    await expect(catalogo.filter({ hasText: 'Abducción de cadera en polea' })).toBeVisible();
    await expect(catalogo.filter({ hasText: nombre })).toHaveCount(0);
  } finally {
    await instalacionA.close();
    await instalacionB.close();
    await request.delete(`${api}/api/cuenta`, { headers });
  }
});
