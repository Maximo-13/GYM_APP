export function claveImportacionPendiente(usuarioId: string): string {
  return `portabilidad.pendiente.${usuarioId}`;
}
