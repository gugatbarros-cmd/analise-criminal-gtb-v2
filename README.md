# Análise Criminal GTB 2.0

Sistema local com instalador Windows completo e consulta online autenticada. O instalador inclui programa e inicializador, cria atalhos e registra a desinstalação em Aplicativos do Windows, preservando contas e bases nas atualizações.

Em **Relatórios e apresentações → MVI NEAC · Informe para o Comando**, prepare a prévia com o período desejado. Use **Imprimir ou salvar PDF** para o documento completo e **Abrir no WhatsApp** para compartilhar o resumo sem dados pessoais.

O informe MVI NEAC e o texto para WhatsApp apresentam a comparação com o mesmo período do ano anterior, os meses dos dois anos lado a lado e a data da última importação da planilha NEAC. A versão para WhatsApp usa emojis para identificar as seções. Meses sem registros aparecem como zero, sem presumir que a planilha esteja completa.

Na prévia do WhatsApp, confira os emojis e use **Abrir WhatsApp com emojis** para preencher a mensagem ou **Copiar mensagem com emojis** para colá-la diretamente na conversa. A cópia oferece um método alternativo quando a área de transferência moderna não está disponível no navegador.

O aplicativo local instalado verifica novas versões a cada 5 minutos. Quando há uma, já baixa e confere o instalador em segundo plano, enquanto o sistema é usado, e instala e reinicia sozinho depois de 3 minutos sem uso, sem interromper importações ou consultas ao CAD; a página recarrega na mesma tela. Se a versão nova ficar pendente por mais de 2 horas por uso contínuo, 1 minuto sem uso basta. Qualquer usuário pode clicar em **Instalar agora** no aviso de versão para instalar na hora. A consulta online recarrega com a versão nova após 3 minutos sem uso.

Depois de instalar, entre com sua conta local e abra **Administração → Sincronização online**. Conecte uma conta online ativa de administrador ou analista do GTB 2.0. A identidade online continua no Firebase Spark existente, sem cobrança ou upgrade automático. A senha online não é guardada; o token de renovação é protegido pelo Windows DPAPI. Cada importação e mudança de versão agenda uma cópia consistente dos dados processados para `sharedBases/gtb2-online`, separada das bases históricas. Falhas mantêm os dados locais e tentam novamente em até cinco minutos. A página online consulta mudanças a cada minuto enquanto visível.

- Instalação: baixe o instalador da [release mais recente](https://github.com/gugatbarros-cmd/analise-criminal-gtb-v2/releases/latest).
- Para várias máquinas, siga [contas e operação em várias máquinas](docs/CONTAS-E-MULTIPLAS-MAQUINAS.md).
- Sistema online: https://gugatbarros-cmd.github.io/analise-criminal-gtb-v2/ — usa as contas online autorizadas no Firebase existente.
- Demonstração fictícia: https://gugatbarros-cmd.github.io/analise-criminal-gtb-v2/?demo=1 — sem importações reais.

Arquivos originais, backups, contas locais, quarentena e divergências permanecem locais. Tabelas processadas, análises e histórico MVI são consultáveis online depois do primeiro envio. Nenhum dado real entra no Git ou nos arquivos públicos do GitHub Pages. Veja [sincronização](docs/SYNC_LOCAL.md) e [instalador](docs/EMPACOTAMENTO_WINDOWS.md).

### Central de inteligência

Em **Inteligência → Central de inteligência**, o sistema mostra alertas de aumento fora do padrão por batalhão, município e bairro, o quadro dia × hora, os pontos quentes comparados com o período anterior, possíveis séries de casos semelhantes, os marcadores lidos nos relatos, a projeção do ano com as metas do comando e a comparação entre policiamento e crime. **Relatórios e dados → Boletim semanal** gera o boletim da última semana fechada em PDF ou WhatsApp, e **Painel para TV** abre a tela cheia para a sala de situação. As metas são definidas pelo administrador no aplicativo local. Os cálculos não usam nomes, documentos nem o texto dos relatos e indicam onde olhar, sem substituir a análise humana.

Em **Materiais apreendidos**, a lista de providências registra, no banco local, o que foi feito com os itens apreendidos cujo processo já foi encerrado no ESAJ. A planilha de controle não é alterada.

### Importação alternativa do CAD

Na aplicação **local**, em Importações, use **Importar bases do CAD**. Marque Ocorrências, Drogas ou ambas e escolha as datas. O navegador oficial do CAD abre no computador e baixa cada XLS para a base correspondente, após selecionar o 10º BPM e todas as colunas. Para drogas, a consulta usa Unidade de Despacho 10º BPM e Titular. O perfil local do navegador preserva a sessão CAD válida entre aberturas; quando ela expira, informe novamente a senha e o token solicitado. A última conta fica preenchida, sem guardar senha no GTB. Os XLS ficam em `data/cad-downloads`, fora do Git. O Chrome ou Edge precisa estar instalado. A consulta online informa que a importação é feita no aplicativo local. A conferência oficial das bases permanece pendente.

Na Visão Executiva, cada indicador mostra abaixo do valor a data da última importação concluída da fonte usada no cálculo. Quando ainda não há lote dessa fonte, aparece “sem importação”; com 15 dias ou mais sem nova importação, o cartão avisa que a base está desatualizada.

O aplicativo local registra quem gerou, imprimiu ou exportou relatórios e o mapa. O administrador consulta esse registro em **Central de Acesso → Relatórios e exportações**; ele não é sincronizado online.

### Restaurar uma importação

No aplicativo **local**, entre como administrador e abra **Importações**. Escolha a fonte da base, selecione em **Restaurar** o ponto criado antes do lote incorreto e confirme digitando `RESTAURAR`. A operação recupera somente essa fonte e desfaz os lotes posteriores dela; indicadores derivados são atualizados. Antes da recuperação, o sistema cria outra cópia local que permite desfazer a restauração. A página online recebe os valores corrigidos na próxima sincronização do aplicativo local.

A Central de Relatórios abre sem buscar a base completa. Os dados são consultados quando você clica no modelo para gerar o relatório ou em **Exportar resumo CSV**. Dados já consultados são reaproveitados até uma nova importação.

## Requisitos

- Python 3.12 ou superior
- Node.js 20 ou superior

## Iniciar no Windows

Na pasta deste projeto, execute `scripts\iniciar-backend.cmd` e `scripts\iniciar-frontend.cmd` em dois terminais. Na primeira execução, os scripts criam o ambiente Python e instalam dependências gratuitas do PyPI/npm. A API fica em `http://127.0.0.1:8000/health`; a interface em `http://127.0.0.1:5173`. Crie a primeira conta administradora pela interface e importe as seis planilhas em `fixtures/synthetic/` para conferir os cartões e o gráfico. O administrador pode criar perfis de analista ou consulta; o perfil de consulta não importa arquivos.

Para criar um executável independente do ambiente de desenvolvimento, siga [o empacotamento Windows](docs/EMPACOTAMENTO_WINDOWS.md). O `GTB2-Local.exe` abre a interface e a API na mesma porta local e oferece comandos de backup e restauração dos dados do projeto novo.

O instalador pronto fica em **Releases**. Baixe e execute o `GTB2-Instalador` da versão mais recente; não é necessário extrair ZIP nem executar comandos. A instalação não exige privilégios administrativos e preserva os dados locais durante atualizações.

### Ver a demonstração

Na pasta deste projeto, execute `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\iniciar-demonstracao.ps1` e abra `http://127.0.0.1:5173/` no mesmo computador. A prévia usa exclusivamente `fixtures/synthetic/` e seu banco fica em `data/demo/`, separado do banco local normal. Ela bloqueia importações via API e mostra um aviso de dados fictícios. As portas 8000 e 5173 precisam estar livres. Para encerrar apenas os processos iniciados pela demonstração, execute `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\parar-demonstracao.ps1`. Os dados sintéticos permanecem em `data/demo/` para a próxima abertura.

Para gerar a prévia estática com as mesmas planilhas fictícias, execute `.venv\Scripts\python.exe scripts\export-demo-snapshot.py` e, na pasta `frontend`, defina `VITE_STATIC_DEMO=1` antes de `npm.cmd run build`. O resultado em `frontend/dist/` funciona sem API e bloqueia importações. `frontend/public/demo-data.json` contém somente dados sintéticos e é recriado pelo exportador. A prévia estática permite testar a interface; o backend completo permanece local.

A prévia privada anterior, versão 0.1.55, está em `https://gtb-analise-criminal-v2-demo.gugatbarros628864.chatgpt.site`. Ela contém apenas a interface estática e 31 registros sintéticos. Para a distribuição atual, utilize o pacote da página Releases e a demonstração do GitHub Pages.

A demonstração do acompanhamento do eSAJ fica em `https://gugatbarros-cmd.github.io/analise-criminal-gtb-v2/esaj-demo/`, aberta, sem login (o link pode ser copiado no GTB, em módulo eSAJ → Demonstração), e com somente dados fictícios; para refazer os dados, execute `python scripts/gerar-demo-esaj.py`.

O código está em `https://github.com/gugatbarros-cmd/analise-criminal-gtb-v2`. Ao concluir uma alteração, execute `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\publicar-atualizacao.ps1`: o script detecta as mudanças, atualiza a versão, executa os testes, gera o instalador, publica a interface no GitHub Pages e confirma a release. Se a publicação for interrompida depois do envio, executar o script novamente cria a release que faltou. O endereço principal exige autenticação para consultar as bases sincronizadas no Firestore; `?demo=1` abre exclusivamente `frontend/public/demo-data.json`, com exemplos fictícios. Os arquivos públicos nunca contêm dados reais.

Para conferir, execute `scripts\testar.cmd`. O GitHub Actions executa as mesmas verificações (ruff, pytest em Windows, formatação e vitest) antes de publicar o site. As regras do Firestore estão descritas em [docs/FIRESTORE_REGRAS.md](docs/FIRESTORE_REGRAS.md). Se a instalação de pacotes estiver bloqueada, consulte `docs/ARQUITETURA.md` e rode ao menos `python -m compileall backend/src`. A verificação TypeScript depende da instalação das dependências do frontend. Para comparar seis amostras anonimizadas com totais oficiais sem publicá-las, siga [a comparação local](docs/COMPARACAO_REFERENCIA.md). Para copiar e restaurar **todos os dados do sistema novo**, siga [o procedimento local](docs/BACKUP_LOCAL.md). O backup antigo de um único banco DuckDB continua disponível em `scripts\restore-local.py`.

## Estado

A implementação funcional está 100% concluída. A validação operacional está em 90% porque ainda depende das duas bases restantes, dos totais oficiais e da operação paralela com o legado. Esses itens podem ser adicionados depois pelo fluxo de importação e não impedem o uso desta versão. Fases 2, 3, 4 e 5 permanecem em validação: CSV/XLS/XLSX com versões, quarentena, backup antes do lote, filtros e indicadores provisórios. O arquivo bruto e o banco ficam em `data/`, ignorados pelo Git. A API oferece `/sources`, `/imports`, `/imports/{id}/divergences`, `/indicators/summary`, `/indicators/operations/{kind}/analysis` e `/records/{source}`. O upload usa `POST /imports/{source}` com corpo binário, cabeçalho `X-Filename` e `scope=partial|complete`. O limite é 64 MB. Arquivos completos sinalizam ausentes sem apagar registros. Quatro layouts fornecidos foram conferidos apenas no ambiente local; faltam duas fontes e os totais oficiais.

As regras foram extraídas do legado, mas não há paridade comprovada com bases reais. As seis fontes têm adaptadores e análises iniciais; armas, drogas e guarnições ainda exigem validação de layout e paridade oficial. A autenticação local usa senhas derivadas, sessões de oito horas e perfis; o backup integral valida os bancos antes da troca e invalida sessões restauradas. Ainda faltam validação do ambiente operacional, conexão operacional ao Firebase e detalhes completos do legado. Use apenas dados sintéticos até a análise das amostras anonimizadas. As decisões pendentes estão em `docs/DECISOES_PENDENTES.md`.

O [andamento por fase](docs/STATUS_IMPLEMENTACAO.md) também aparece na tela inicial. A implementação funcional está **100% concluída** e a validação operacional está **90% concluída, com 10% dependente das bases e conferências futuras**; as Fases 0 e 1 estão concluídas. O [benchmark local](docs/BENCHMARKS.md) registra os ensaios sintéticos de 10 mil, 100 mil e um milhão de ocorrências.

O aplicativo anterior foi retirado do fluxo de uso. O Firebase Spark existente continua necessário para as contas online e para a cópia autenticada do GTB 2.0. As cópias de recuperação do sistema anterior foram preservadas fora da pasta do aplicativo.
