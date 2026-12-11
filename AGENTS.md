# Projeto GTB 2.0

- Manter execução local e custo de serviços em R$ 0.
- Usar apenas dados sintéticos em testes e arquivos versionados.
- Não acessar ou modificar o legado, Firebase ou CAD a partir deste projeto sem autorização específica.
- Em 08/12/2026 o usuário autorizou, na sessão CAD aberta por ele com CPF, senha e token, a leitura periódica das ocorrências do dia (intervalo mínimo de 5 minutos, padrão 10 minutos das 7h às 19h), o mapeamento do menu (somente nomes e endereços das telas) e a busca de materiais apreendidos (drogas, armas e a tela escolhida no mapa). Esses dados ficam só no computador local e não entram na sincronização online.
- Em 11/12/2026 o usuário autorizou o módulo eSAJ (TJAL): a janela do eSAJ é aberta para o próprio usuário digitar login, senha e token (o GTB não recebe nem guarda essas credenciais) e o GTB lê a situação e as movimentações dos processos da lista importada. Esses dados ficam só no computador local (`data/esaj`) e não entram na sincronização online. A conta com perfil `esaj` acessa somente esse módulo.
- Não publicar dados reais no Git, GitHub Pages ou demonstrações. O usuário autorizou em 29/10/2026 a sincronização dos dados processados para consulta online autenticada, usando exclusivamente `sharedBases/gtb2-online` no Firebase Spark existente. Originais, contas locais e backups permanecem locais. Não alterar as bases do legado.
- Atualizar a versão do novo projeto ao alterar funcionalidades ou documentação.
- Em toda entrega, manter a mesma versão no frontend, backend, instalador local e site online. O build deve gerar `frontend/public/app-version.json` a partir de `frontend/package.json` e falhar se `backend/pyproject.toml` ou a API estiverem divergentes. Conferir a versão publicada no site e no instalador antes de concluir.
- A cada entrega, atualizar `frontend/src/project-progress.json` e `docs/STATUS_IMPLEMENTACAO.md` com fases concluídas, percentual concluído e percentual restante. Marcar fase concluída apenas após validar todas as suas entregas.
