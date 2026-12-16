"""Canal entre o GTB e a extensão "GTB eSAJ" instalada no Chrome do próprio usuário.

O Chrome não deixa outro programa controlar o perfil principal do usuário. Por isso o login no
eSAJ é feito pelo usuário no Chrome dele (com o certificado e o Web Signer de sempre) e a extensão
busca no GTB, por este computador (127.0.0.1), o próximo pedido: abrir uma página do eSAJ numa aba,
ler a página ou baixar um documento. A extensão só aceita endereços do eSAJ e só fala com o GTB
local, identificada por um segredo gravado na pasta da extensão.
"""

from __future__ import annotations

import hmac
import json
import secrets
import threading
import time
import uuid
from pathlib import Path

GTB_LOCAL_URL = "http://127.0.0.1:8000"
POLL_SECONDS = 20
# Sem nenhum contato da extensão neste prazo, o Chrome foi fechado ou a extensão parou.
CONNECTED_SECONDS = 75


class BridgeUnavailable(Exception):
    """A extensão não respondeu ao pedido."""


class EsajBridge:
    def __init__(self, folder: Path, version: str = "0.0.0"):
        self.folder = folder
        self.version = version
        self.secret_file = folder.parent / "extensao-segredo.txt"
        self.condition = threading.Condition()
        self.pending: dict | None = None
        self.taken = False
        self.results: dict[str, dict] = {}
        self.last_seen = 0.0
        self._secret = ""

    @property
    def secret(self) -> str:
        if not self._secret:
            try:
                self._secret = self.secret_file.read_text(encoding="utf-8").strip()
            except OSError:
                self._secret = ""
            if len(self._secret) < 32:
                self._secret = secrets.token_urlsafe(32)
                self.secret_file.parent.mkdir(parents=True, exist_ok=True)
                self.secret_file.write_text(self._secret, encoding="utf-8")
        return self._secret

    def valid(self, presented: str | None) -> bool:
        return bool(presented) and hmac.compare_digest(presented.encode(), self.secret.encode())

    def connected(self) -> bool:
        return time.monotonic() - self.last_seen < CONNECTED_SECONDS

    def next_command(self, wait: float | None = None) -> dict:
        """Chamado pela extensão: devolve o próximo pedido ou {"op": "idle"} depois de `wait` segundos."""
        self.last_seen = time.monotonic()
        deadline = time.monotonic() + (POLL_SECONDS if wait is None else wait)
        with self.condition:
            while self.pending is None or self.taken:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return {"op": "idle", "gtb": self.version}
                self.condition.wait(remaining)
            self.taken = True
            return {**self.pending, "gtb": self.version}

    def submit_result(self, payload: dict) -> bool:
        self.last_seen = time.monotonic()
        with self.condition:
            if not self.pending or payload.get("id") != self.pending["id"]:
                return False
            self.results[self.pending["id"]] = payload
            self.condition.notify_all()
            return True

    def call(self, op: str, timeout: float = 90, stop: threading.Event | None = None, **args) -> dict:
        """Entrega um pedido à extensão e espera a resposta."""
        command = {"id": uuid.uuid4().hex, "op": op, **args}
        deadline = time.monotonic() + timeout
        with self.condition:
            self.pending, self.taken = command, False
            self.condition.notify_all()
            try:
                while command["id"] not in self.results:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0 or (stop is not None and stop.is_set()):
                        raise BridgeUnavailable("A extensão GTB eSAJ não respondeu. Confira se o Chrome está aberto.")
                    self.condition.wait(min(remaining, 1))
                result = self.results.pop(command["id"])
            finally:
                self.pending, self.taken = None, False
        if not result.get("ok"):
            raise BridgeUnavailable(str(result.get("error") or "A extensão não concluiu o pedido.")[:300])
        return result

    def write_extension(self, scripts: dict[str, str], url: str = GTB_LOCAL_URL) -> Path:
        """Grava (ou atualiza) a extensão do Chrome na pasta local do GTB."""
        self.folder.mkdir(parents=True, exist_ok=True)
        manifest = {
            "manifest_version": 3,
            "name": "GTB eSAJ",
            "version": self.version,
            "description": "Lê no eSAJ (TJAL), com o login do próprio usuário, os processos pedidos pelo GTB deste computador.",
            "permissions": ["scripting", "tabs", "alarms", "storage"],
            "host_permissions": ["https://www2.tjal.jus.br/*", "http://127.0.0.1/*"],
            "background": {"service_worker": "background.js"},
        }
        files = {
            "manifest.json": json.dumps(manifest, ensure_ascii=False, indent=2),
            "config.js": "// Gerado pelo GTB: endereço local e segredo desta instalação. Não compartilhe.\n"
                         f"self.GTB = {json.dumps({'url': url, 'secret': self.secret})};\n",
            "scripts.js": "// Leituras de página do eSAJ, as mesmas usadas pelo GTB.\nself.GTB_SCRIPTS = {\n"
                          + ",\n".join(f"  {json.dumps(name)}: {source}" for name, source in scripts.items())
                          + "\n};\n",
            "background.js": BACKGROUND_JS,
        }
        for name, content in files.items():
            (self.folder / name).write_text(content, encoding="utf-8")
        return self.folder


BACKGROUND_JS = r"""// Extensão GTB eSAJ: busca no GTB local o próximo pedido e o executa numa aba do eSAJ.
importScripts('config.js', 'scripts.js')

const ESAJ = 'https://www2.tjal.jus.br/'
const MAX_BYTES = 30 * 1024 * 1024
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
let running = false

async function savedTab() {
  const saved = (await chrome.storage.session.get('tabId')).tabId
  if (!saved) return null
  try { return await chrome.tabs.get(saved) } catch { return null }  // aba fechada pelo usuário
}

// Espera a aba terminar de carregar, lendo o estado dela (sem depender de eventos perdidos).
async function settled(tabId) {
  const deadline = Date.now() + 60000
  await sleep(300)
  while (Date.now() < deadline) {
    const tab = await chrome.tabs.get(tabId)
    if (tab.status === 'complete' && !tab.pendingUrl) return tab
    await sleep(250)
  }
  return chrome.tabs.get(tabId)
}

// Abre o endereço na aba do GTB (criada na primeira vez); `active` traz a aba para a frente.
async function open(url, active) {
  let tab = await savedTab()
  if (!tab) {  // primeira vez: cria a aba vazia e só depois abre o eSAJ nela
    tab = await chrome.tabs.create({ url: 'about:blank', active: !!active })
    await chrome.storage.session.set({ tabId: tab.id })
    await settled(tab.id)
  }
  await chrome.tabs.update(tab.id, active ? { url, active: true } : { url })
  if (active) await chrome.windows.update(tab.windowId, { focused: true })
  return settled(tab.id)
}

function esaj(url) {
  if (typeof url !== 'string' || !url.startsWith(ESAJ)) throw new Error('Endereço fora do eSAJ recusado.')
  return url
}

// Baixa um documento dentro da aba do eSAJ, com a sessão do usuário.
async function download(url, maxBytes) {
  const response = await fetch(url, { credentials: 'include' })
  const buffer = await response.arrayBuffer()
  if (buffer.byteLength > maxBytes) return { status: response.status, body: '', tooBig: true }
  const bytes = new Uint8Array(buffer)
  let text = ''
  for (let start = 0; start < bytes.length; start += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(start, start + 0x8000))
  return { status: response.status, body: btoa(text) }
}

async function run(command) {
  if (command.op === 'goto') {
    const tab = await open(esaj(command.url), command.active)
    await sleep(1000)
    return { url: tab.url || '' }
  }
  const tab = await savedTab()
  if (!tab) throw new Error('A aba do eSAJ do GTB foi fechada.')
  const tabId = tab.id
  const url = tab.url || ''
  if (command.op === 'eval') {
    const script = self.GTB_SCRIPTS[command.name]
    if (!script) throw new Error('Leitura desconhecida.')
    if (!url.startsWith(ESAJ)) return { url, value: null }
    const [result] = await chrome.scripting.executeScript({ target: { tabId }, func: script })
    return { url, value: result ? result.result : null }
  }
  if (command.op === 'fetch') {
    if (!url.startsWith(ESAJ)) throw new Error('A aba do eSAJ não está aberta.')
    const [result] = await chrome.scripting.executeScript({ target: { tabId }, func: download, args: [esaj(command.url), MAX_BYTES] })
    return result.result
  }
  throw new Error('Pedido desconhecido.')
}

// No máximo uma recarga a cada 10 minutos, para não repetir se os arquivos não forem regravados.
async function mayReload() {
  const last = (await chrome.storage.local.get('reloadedAt')).reloadedAt || 0
  if (Date.now() - last < 10 * 60 * 1000) return false
  await chrome.storage.local.set({ reloadedAt: Date.now() })
  return true
}

async function loop() {
  if (running) return
  running = true
  try {
    for (;;) {
      chrome.runtime.getPlatformInfo(() => {})  // mantém a extensão ativa enquanto o Chrome está aberto
      let command
      try {
        const response = await fetch(self.GTB.url + '/esaj/bridge/next', { headers: { 'X-GTB-Bridge': self.GTB.secret } })
        if (!response.ok) { await sleep(5000); continue }
        command = await response.json()
      } catch { await sleep(5000); continue }
      if (command && command.op === 'idle' && command.gtb && command.gtb !== chrome.runtime.getManifest().version && await mayReload()) {
        chrome.runtime.reload()  // o GTB mudou de versão e regravou a extensão: passa a usar os arquivos novos
        return
      }
      if (!command || command.op === 'idle') continue
      let result
      try { result = { ok: true, ...(await run(command)) } } catch (error) { result = { ok: false, error: String((error && error.message) || error) } }
      try {
        await fetch(self.GTB.url + '/esaj/bridge/result', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GTB-Bridge': self.GTB.secret },
          body: JSON.stringify({ ...result, id: command.id }),
        })
      } catch { /* GTB fechado: o pedido expira do lado do GTB */ }
    }
  } finally {
    running = false
  }
}

chrome.alarms.create('gtb-esaj', { periodInMinutes: 0.5 })
chrome.alarms.onAlarm.addListener(loop)
chrome.runtime.onStartup.addListener(loop)
chrome.runtime.onInstalled.addListener(loop)
loop()
"""
