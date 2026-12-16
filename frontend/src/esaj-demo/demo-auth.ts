/**
 * Login da demonstração do eSAJ: contas individuais do Firebase Authentication criadas pelo administrador
 * no GTB. O nome exibido da conta traz "Nome|AAAA-MM-DD" (validade); conta sem esse formato não é da
 * demonstração e é recusada, assim como a conta vencida. A demonstração só mostra dados fictícios.
 */
const KEY = 'AIzaSyCh4pw9HsXVEz7RbIq_Ee5v7oGWxC66qnM'
export const DEMO_LOGIN_DOMAIN = 'demo-esaj.gtb2.invalid'
const STORAGE = 'gtb-esaj-demo-session'
const SESSION_HOURS = 12

export type DemoSession = { login: string; nome: string; validade: string; expira: number }

export function loginEmail(login: string): string {
  const value = login.trim().toLowerCase()
  return value.includes('@') ? value : `${value}@${DEMO_LOGIN_DOMAIN}`
}

/** Nome e validade gravados pelo GTB no perfil da conta; null quando a conta não é da demonstração. */
export function parseProfile(displayName: string | undefined): { nome: string; validade: string } | null {
  const match = /^(.{3,80})\|(\d{4}-\d{2}-\d{2})$/.exec(displayName || '')
  return match ? { nome: match[1], validade: match[2] } : null
}

const today = () => new Date().toLocaleDateString('sv-SE')

export function currentSession(): DemoSession | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(STORAGE) || 'null') as DemoSession | null
    if (!value || value.expira < Date.now() || value.validade < today()) return null
    return value
  } catch {
    return null
  }
}

export function logout(): void {
  sessionStorage.removeItem(STORAGE)
}

export async function login(user: string, password: string, request: typeof fetch = fetch): Promise<DemoSession> {
  if (!user.trim() || !password) throw new Error('Informe o login e a senha.')
  const response = await request('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + KEY, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: loginEmail(user), password, returnSecureToken: true }),
  })
  if (response.status === 429) throw new Error('Muitas tentativas. Aguarde alguns minutos e tente de novo.')
  if (!response.ok) throw new Error('Login ou senha incorretos.')
  const body = await response.json() as { displayName?: string; email?: string }
  const profile = parseProfile(body.displayName)
  if (!profile) throw new Error('Esta conta não tem acesso à demonstração.')
  if (profile.validade < today()) throw new Error('Este acesso venceu. Peça um novo ao responsável pelo GTB.')
  const session: DemoSession = { login: (body.email || '').split('@')[0], ...profile, expira: Date.now() + SESSION_HOURS * 3600000 }
  sessionStorage.setItem(STORAGE, JSON.stringify(session))
  return session
}
