import type { Routes } from '@angular/router';

import { conSesion, sinSesion } from './core/perfil.guard';

export const routes: Routes = [
  {
    path: 'entrar',
    canActivate: [sinSesion],
    loadComponent: () => import('./cuenta/entrar.page').then((m) => m.EntrarPage),
  },
  {
    path: 'crear-cuenta',
    canActivate: [sinSesion],
    loadComponent: () => import('./cuenta/crear-cuenta.page').then((m) => m.CrearCuentaPage),
  },
  {
    path: '',
    canActivateChild: [conSesion],
    children: [
      { path: 'inicio', loadComponent: () => import('./inicio/inicio.page').then((m) => m.InicioPage) },
      { path: 'rutina/:id', loadComponent: () => import('./rutina/rutina.page').then((m) => m.RutinaPage) },
      { path: 'sesion/:id', loadComponent: () => import('./sesion/sesion.page').then((m) => m.SesionPage) },
      { path: 'cuenta', loadComponent: () => import('./cuenta/mi-cuenta.page').then((m) => m.MiCuentaPage) },
      {
        path: 'portabilidad',
        loadComponent: () => import('./portabilidad/portabilidad.page').then((m) => m.PortabilidadPage),
      },
      { path: 'patrones', loadComponent: () => import('./patrones/patrones.page').then((m) => m.PatronesPage) },
      {
        path: 'ejercicios-propios',
        loadComponent: () =>
          import('./ejercicios-propios/ejercicios-propios.page').then((m) => m.EjerciciosPropiosPage),
      },
      { path: 'columnas', loadComponent: () => import('./columnas/columnas.page').then((m) => m.ColumnasPage) },
      {
        path: 'progreso/recuperacion/:musculo',
        loadComponent: () => import('./progreso/recuperacion.page').then((m) => m.RecuperacionPage),
      },
      { path: 'progreso', loadComponent: () => import('./progreso/progreso.page').then((m) => m.ProgresoPage) },
      { path: '', redirectTo: 'inicio', pathMatch: 'full' },
    ],
  },
  { path: '**', redirectTo: 'inicio' },
];
