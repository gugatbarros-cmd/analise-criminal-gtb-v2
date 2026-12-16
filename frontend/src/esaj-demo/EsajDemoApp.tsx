import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { EsajTracking } from '../components/EsajTracking'
import { setApiOverride, type EsajStatus } from '../services/api'
import { esajDemoFetch, type EsajDemoData } from './demo-data'

const asset = (name: string) => `${import.meta.env.BASE_URL}${name}`
const idle: EsajStatus = { phase: 'idle', message: 'Demonstração com dados fictícios.', done: 0, total: 0, current: '', owner: '', list: '', session_active: false }

function Brand() {
  return <div className="demo-brand">
    <img src={asset('logo-10bpm-3d-ui.png')} alt="Brasão do 10º BPM" />
    <div><strong>Acompanhamento Judicial</strong><span>10º Batalhão de Polícia Militar · Alagoas</span></div>
  </div>
}

/** Demonstração aberta, sem login: só dados fictícios, gerados por scripts/gerar-demo-esaj.py. */
export function EsajDemoApp() {
  const data = useQuery({
    queryKey: ['esaj-demo-data'], staleTime: Infinity,
    queryFn: async () => {
      const response = await fetch(asset('esaj-demo/dados.json'), { cache: 'no-cache' })
      if (!response.ok) throw new Error('Não foi possível carregar os dados da demonstração.')
      return response.json() as Promise<EsajDemoData>
    },
  })
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!data.data) return
    setApiOverride(esajDemoFetch(data.data))
    setReady(true)
    return () => setApiOverride(undefined)
  }, [data.data])
  return <div className="demo-shell">
    <header className="demo-header"><Brand /></header>
    <p className="demo-banner" role="note"><strong>Demonstração com dados fictícios.</strong> Nenhum processo, pessoa ou ocorrência mostrado aqui é real.</p>
    <main className="demo-main">
      <section className="demo-intro">
        <article><h2>Acompanha sozinho</h2><p>Reúne os processos ligados às ocorrências da unidade (TCOs e materiais apreendidos) e lê cada um no eSAJ, registrando as movimentações novas.</p></article>
        <article><h2>Status real</h2><p>Mostra a fase em que o processo está de fato (audiência, concluso, transação, sentenciado, arquivado), pela movimentação mais recente.</p></article>
        <article><h2>Prazos e linha do tempo</h2><p>Calcula quanto tempo cada etapa leva, do fato ao arquivamento e à destinação do material apreendido, com relatório em PDF e Excel.</p></article>
      </section>
      {data.error && <p className="error" role="alert">{data.error.message}</p>}
      {!ready ? <p className="muted" role="status">Carregando os processos da demonstração…</p>
        : <section className="esaj demo-panel"><EsajTracking canOperate={false} status={idle} username="Demonstração" demo /></section>}
    </main>
    <footer className="demo-footer">Polícia Militar de Alagoas · 10º BPM · Análise Criminal · demonstração com dados fictícios</footer>
  </div>
}
