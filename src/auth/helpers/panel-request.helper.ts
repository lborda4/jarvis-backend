/** Los paneles gestionan cuentas; la empresa se valida al entrar a la aplicación. */
export function isPanelRequest(request: { originalUrl?: string; url?: string }): boolean {
  const url = new URL(request.originalUrl ?? request.url ?? '/', 'http://localhost');
  return /^\/(admin|advisor)(\/|$)/.test(url.pathname)
    || url.pathname === '/auth/companies'
    || (url.pathname === '/auth/me' && url.searchParams.get('context') === 'panel');
}
