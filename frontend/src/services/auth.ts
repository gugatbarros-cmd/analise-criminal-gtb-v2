import { cloudLogin, cloudLogout, cloudUser, isCloud } from './cloud'
import { localApiBase } from './local-api'
export type LocalUser = { username: string; role: 'admin' | 'analyst' | 'viewer' | 'esaj'; expires_at: string; status?: 'active' | 'revoked'; must_change_password?: boolean }
export type LocalSession = LocalUser & { token: string }

const baseUrl = localApiBase()
const STORAGE_KEY = 'gtb-v2-session'

export function getSessionToken(): string {
  try { return localStorage.getItem(STORAGE_KEY) || sessionStorage.getItem(STORAGE_KEY) || '' } catch { return '' }
}

export function saveSession(token: string): void {
  localStorage.setItem(STORAGE_KEY, token)
  sessionStorage.removeItem(STORAGE_KEY)
}

export function clearSession(): void {
  if (isCloud) cloudLogout()
  localStorage.removeItem(STORAGE_KEY)
  sessionStorage.removeItem(STORAGE_KEY)
}

async function read<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { detail?: string }
    throw new Error(body.detail || `Falha HTTP ${response.status}`)
  }
  return response.json() as Promise<T>
}

export function login(username: string, password: string): Promise<LocalSession> {
  if (isCloud) return cloudLogin(username, password)
  return fetch(`${baseUrl}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  }).then(response => read<LocalSession>(response))
}

export function createFirstUser(username: string, password: string): Promise<LocalSession> {
  return fetch(`${baseUrl}/auth/setup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  }).then(response => read<LocalSession>(response))
}

export function getMe(token: string): Promise<LocalUser> {
  if (isCloud) return cloudUser()
  return fetch(`${baseUrl}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  }).then(response => read<LocalUser>(response))
}

export async function logout(token: string): Promise<void> {
  if (isCloud) { cloudLogout(); return }
  await fetch(`${baseUrl}/auth/logout`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` },
  })
}

export async function getUsers(token: string): Promise<LocalUser[]> {
  return (await read<{ items: LocalUser[] }>(await fetch(`${baseUrl}/auth/users`, {
    headers: { Authorization: `Bearer ${token}` },
  }))).items
}

export async function createUser(token: string, username: string, password: string,
                                 role: LocalUser['role']): Promise<void> {
  await read(await fetch(`${baseUrl}/auth/users`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password, role }),
  }))
}

export async function updateUser(token: string, username: string, role: LocalUser['role'], status: 'active' | 'revoked'): Promise<void> {
  await read(await fetch(`${baseUrl}/auth/users/${encodeURIComponent(username)}/profile`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, status }),
  }))
}

export async function resetUserPassword(token: string, username: string, password: string): Promise<void> {
  await read(await fetch(`${baseUrl}/auth/users/${encodeURIComponent(username)}/reset`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  }))
}

export async function changePassword(token: string, currentPassword: string, newPassword: string): Promise<void> {
  await read(await fetch(`${baseUrl}/auth/password`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
  }))
}
