/**
 * Endereço da API local. Na interface embutida no GTB (porta 8000) usa o próprio endereço da página,
 * para funcionar também quando aberta de outro computador da rede local.
 */
export function localApiBase(location: Pick<Location, 'origin' | 'port'> | undefined = globalThis.location): string {
  if (import.meta.env.VITE_API_URL) return import.meta.env.VITE_API_URL
  return location?.port === '8000' ? location.origin : 'http://127.0.0.1:8000'
}

/** Página aberta de outro computador da rede (não neste em que o GTB está instalado). */
export function isRemoteAccess(location: Pick<Location, 'hostname' | 'port'> | undefined = globalThis.location): boolean {
  return !!location && location.port === '8000' && !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
}
