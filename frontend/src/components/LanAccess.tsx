import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getLanStatus, setLanAccess } from '../services/api'

/** Liga ou desliga o acesso de outros computadores da rede local (só contas Somente eSAJ, só consulta). */
export function LanAccess() {
  const client = useQueryClient()
  const status = useQuery({ queryKey: ['lan-status'], queryFn: getLanStatus })
  const change = useMutation({ mutationFn: setLanAccess, onSuccess: data => client.setQueryData(['lan-status'], data) })
  const data = status.data
  return <section className="panel" aria-label="Acesso pela rede local">
    <p className="eyebrow">Rede local</p>
    <h3>Acesso de outros computadores ao módulo eSAJ</h3>
    <p className="muted">Ligado, quem estiver na mesma rede abre o GTB pelo endereço abaixo. Só entram contas com perfil “Somente eSAJ (externo)”, e
      apenas para ver a lista, filtrar, selecionar e exportar. O login no eSAJ, a importação e a leitura continuam só neste computador.
      A conexão na rede não é criptografada: use apenas em rede confiável da unidade.</p>
    {status.error && <p className="error" role="alert">{status.error.message}</p>}
    {data && <>
      <label className="iml-recheck"><input type="checkbox" checked={data.enabled} disabled={change.isPending}
        onChange={event => change.mutate(event.target.checked)} /> Permitir acesso pela rede local</label>
      {data.restart_needed && <p className="notice" role="status">Feche e abra o GTB novamente para {data.enabled ? 'ligar' : 'desligar'} o acesso pela rede.
        {data.enabled && ' Se o Windows perguntar, permita o GTB em redes privadas.'}</p>}
      {data.enabled && <p>Endereço para os outros computadores: {data.addresses.length
        ? data.addresses.map(address => <strong key={address} className="lan-address">{address} </strong>)
        : <em>nenhuma rede local encontrada neste computador</em>}</p>}
    </>}
    {change.error && <p className="error" role="alert">{change.error.message}</p>}
  </section>
}
