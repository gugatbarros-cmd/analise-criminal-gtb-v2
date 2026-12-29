# Andamento da implantação — 29/12/2026

> **Resumo atual (0.1.189).** Implementação funcional: 100% concluída no escopo validado. Validação operacional: 90% concluída; os 10% restantes dependem da conferência das bases com os totais oficiais, da operação em paralelo com o legado, do ensaio em duas máquinas, de uma execução completa da importação CAD na sessão oficial, da leitura completa do acompanhamento do eSAJ, do primeiro download real das folhas de incineração e dos termos de restituição pelo Chrome e do acesso ao módulo eSAJ a partir de outro computador da rede. A entrada no eSAJ com o certificado digital (token no pendrive) foi validada na sessão oficial do TJAL em 16/12/2026. As entradas abaixo seguem da versão mais recente para a mais antiga.


## Veículos apreendidos e recuperados pelo relato — 0.1.189

**Pedido.** Criar um indicador de veículos apreendidos e recuperados, analisando principalmente os relatos, para ter um número aproximado.

**Problema.** O CAD não tem campo próprio para o veículo apreendido, e a tipificação cobre só parte dos casos. A palavra "apreendido" ou "recolhido" também engana: muitas vezes é o escapamento que fica e a motocicleta que é liberada, ou o veículo não é recolhido por falta de guincho.

**Como ficou.** A nova tela **Veículos apreendidos e recuperados** (menu Análises criminais) e o cartão no dashboard leem o relato frase a frase. Cada ocorrência recebe um desfecho: recuperado, apreendido, não ficou apreendido ou a conferir; só os dois primeiros entram no total. A tela mostra evolução mensal, motivo da apreensão, tipo de veículo, municípios e a relação com o trecho do relato. O indicador também entra nos relatórios, comparativos e metas. O trecho do relato não vai para a cópia online. A regra está em `docs/REGRAS_VEICULOS.md`. Na primeira abertura, o GTB reclassifica as ocorrências já importadas, com cópia de segurança antes. A leitura dos textos ficou mais rápida, com o mesmo resultado, e o inicializador passou a esperar até 300 segundos.

**Validação.** Testes com relatos sintéticos dos quatro desfechos, das exclusões, da quantidade, da análise e da cópia online sem o trecho. Regra ajustada por amostragem numa cópia temporária da base local. Falta comparar o total com um número oficial de veículos.

## Conferência de homicídios: CAD × MVI CAD × NEAC — 0.1.188

**Pedido.** Conferir tudo o que se relaciona a homicídio no MVI CAD, poder reconfirmar e ter um dispositivo de acompanhamento, porque o número do MVI CAD não condiz com os homicídios.

**Problema.** O MVI CAD só conta a vítima com nome, óbito informado e tipificação de MVI. Ficavam fora, sem aviso, os homicídios com óbito em branco, vítima sem nome, pessoa ausente do arquivo ou tipificação divergente. Além disso, a importação comparava a linha nova completa com a ficha enxuta guardada e tratava a própria vítima como homônima, retendo a atualização; o óbito informado depois podia não entrar. Quando a pessoa vinha em duas linhas, valia a primeira, mesmo que só a segunda trouxesse o óbito.

**Como ficou.** A nova tela **Conferência de homicídios** (menu Visão geral, só no GTB local e para administradores) lista cada ocorrência letal do ano, a situação e o motivo de não fechar, com relato, pessoas e NEAC. O analista pode reconfirmar, incluir, retirar, incluir à mão a vítima que o CAD não trouxe, descartar a ocorrência ou reabrir. A tela mostra como o total se forma e a comparação mês a mês, e um aviso aparece no dashboard e no MVI CAD enquanto houver pendência. A inclusão à mão sai sozinha quando o CAD passa a trazer a vítima, para não contar duas vezes. As duas falhas de importação foram corrigidas.

**Validação.** Testes com dados sintéticos das situações, da contagem, da inclusão manual, da reabertura do GTB e das duas falhas de importação. Tela conferida no navegador com base sintética. Conciliação ensaiada em cópia temporária da base local, com o total igual ao do dashboard em 2025 e 2026.

## MVI CAD atualizado e mantido depois da confirmação — 0.1.187

**Pedido.** Depois de confirmar o óbito, atualizar o número no MVI CAD.

**Problema.** A confirmação somava a vítima, mas ficava presa à versão exata da linha. Quando o CAD reimportava a mesma vítima com qualquer campo alterado (por exemplo, o relato), a decisão não acompanhava a versão nova e o número voltava ao valor anterior.

**Como ficou.** A decisão, a classificação, a referência e a data do óbito acompanham a vítima nas importações seguintes. Decisões que já tinham sido desfeitas são recuperadas na abertura do GTB, com cópia de segurança antes. Caso reaberto não volta sozinho. O descarte também se mantém, mas cede se o CAD passar a informar o óbito. Ao decidir na Checagem de óbitos, a tela mostra o total do MVI CAD no ano da ocorrência. Confirmar um MVI já contado continua sem somar de novo.

**Validação.** Defeito reproduzido com dados sintéticos (1 → 2 → 1) e corrigido (1 → 2 → 2); testes de recuperação na abertura, reabertura, descarte e óbito informado depois. Mensagem do total conferida no navegador com base sintética temporária.

## Conferir o relato e confirmar o óbito à mão na checagem — 0.1.186

**Pedido.** Na checagem de óbitos, conferir o relato e os dados pertinentes e poder confirmar manualmente, mesmo que o caso ainda não esteja relacionado ao NEAC.

**Problema.** A checagem mostrava só a conclusão do IML e do NEAC. O relato ficava em outra tela, e o botão de confirmar só aparecia para a tentativa cujo óbito o IML ou o NEAC já tinha apontado. Além disso, a tentativa confirmada passava a ser tratada como MVI comum e sumia da nota de evolução.

**Como ficou.** Cada vítima tem o botão **Conferir relato e dados**, que abre o relato do MVI CAD, o da ocorrência de mesmo número e o do NEAC (quando existem), os dados principais, as outras pessoas da ocorrência e todos os campos da linha do CAD. Ali o analista informa a referência e a data do óbito e **confirma**, **descarta** ou **reabre**. A **tentativa** confirmada entra na contagem do MVI CAD e exige referência com pelo menos 12 caracteres. O **MVI já contado** recebe só a conferência (a mesma da tela “MVI do NEAC procuradas no CAD”), sem mudar a contagem. O caso confirmado à mão passa a “Óbito confirmado na conferência manual”; no MVI já contado, quando o IML e o NEAC trouxerem a vítima, a conclusão muda sozinha. A tentativa confirmada permanece na nota de evolução, que cita a conferência manual sem reproduzir a referência digitada; a descartada sai da nota. Tudo é restrito a administradores no GTB local.

**Validação.** Testes com dados sintéticos: confirmação sem NEAC de MVI e de tentativa, efeito na contagem, descarte, reabertura, data inválida, relatos das três fontes, nota de evolução e formulário. Tela conferida no navegador com base sintética temporária.

## Confirmar à mão os MVI CAD sem par no NEAC — 0.1.185

**Pedido.** Revisar os indicadores de MVI CAD (por ano, ex.: 2025) e confirmar os que estiverem pendentes, usando o NEAC para ajudar a encontrar as confirmações.

**Problema.** A tela “MVI do NEAC procuradas no CAD” já listava, no fim, os **MVI CAD sem vítima correspondente no NEAC** (os pendentes) e, quando havia, o par provável do NEAC — mas só para leitura. Não havia como o analista registrar a confirmação de cada caso, e nada ficava guardado.

**Como ficou.** Essa lista passa a ser **conferível**, no modo escolhido (candidatos para o analista decidir): para cada MVI CAD pendente, com o par provável do NEAC ao lado como apoio, o analista **confirma** (é MVI) ou **descarta**, e pode **reabrir**. A decisão fica guardada só neste computador (tabela `mvi_neac_confirmations`) e some dos pendentes; um filtro separa pendentes, conferidos e todos. A confirmação é **corroboração humana e não altera a contagem de MVI** — o caso já é contado pela regra. O recorte por ano e município permite revisar exatamente o período pedido (ex.: 2025). O endpoint de confirmação é de administrador, local, fora da sincronização online, como os demais recursos MVI/NEAC. Nenhuma base é alterada.

**Validação.** Testes com dados sintéticos: o MVI CAD sem par no NEAC aparece como pendente; confirmar grava a decisão e o revisor, zera os pendentes e **mantém o total de MVI**; reabrir volta a pendente; decisão inválida e caso inexistente são recusados; o endpoint é de administrador e fica bloqueado na demonstração. Interface: a tela lista pendentes/conferidos e aciona a confirmação; checagem de tipos e testes do componente aprovados. Suíte do backend e Ruff aprovados.

## Primeira abertura do dia mais rápida e MVI CAD revisado — 0.1.184

**Pedido.** Na primeira vez que ligar o sistema no dia, atualizar todos os indicadores do CAD e, principalmente, revisar e atualizar o MVI CAD — ver se houve casos novos e refleti-los no dashboard — mais rápido se possível.

**Problema.** Na entrada automática do dia o GTB fazia uma leitura ao vivo das ocorrências de hoje (consulta hoje→hoje) e, logo depois, importava as ocorrências do período (que também inclui hoje). As ocorrências do dia eram baixadas **duas vezes** do CAD, deixando o arranque mais lento sem ganho.

**Como ficou.** Quando as ocorrências entram no plano do dia (sem lote de hoje), a importação automática passa a **alimentar o painel ao vivo com as ocorrências de hoje a partir da mesma leitura** — uma consulta a menos ao CAD, sem carga extra e sem mexer no ritmo autorizado. A leitura ao vivo à parte só é feita quando não vamos reimportar as ocorrências. O MVI CAD continua logo após as ocorrências (base principal) e a mensagem de conclusão informa **quantos casos novos entraram no dashboard** e quantos foram atualizados, antes da checagem IML. NEAC segue manual e eSAJ segue por conta própria, conforme o escopo pedido.

**Validação.** Testes com dados sintéticos: a importação de ocorrências com `seed_live` alimenta o painel ao vivo só com as ocorrências de hoje (as de ontem ficam de fora), numa leitura única, enquanto a importação manual não toca o painel; a mensagem do MVI CAD informa os casos novos e atualizados; o trabalho automático dispensa a leitura ao vivo à parte quando vai reimportar as ocorrências. Suíte do backend (CAD, tempo real e IML) e Ruff aprovados.

## Resolver os meios “Não identificado” à mão — 0.1.183

**Pedido.** Fechar o que faltou na 0.1.182: os relatos cujo meio continuou “Não identificado” (16 tentativas e 8 MVI CAD de 2026) ficaram “para a leitura da IA local e a conferência”, mas não havia como o analista resolvê-los.

**Problema.** A conferência do meio só abria casos em que a IA **discordava** da regra (`ai_instrument <> rule_instrument`). O override humano (`narrative_instrument_overrides`) e o endpoint de decisão já existiam, mas eram inalcançáveis quando a regra não achava o meio e a IA concordava com “Não identificado” — ou quando o Ollama nem rodava. Esses casos ficavam contados como “Não identificado” para sempre, sem caminho manual.

**Como ficou.** O Motor de IA local ganha a fila **“Resolver não identificados”**, separada das divergências. Ela reúne MVI e tentativas ainda contados como “Não identificado” (sem meio em coluna própria, sem conferência humana e sem a regra resolver), inclusive os que a IA leu e também não identificou e os que nunca foram lidos. O analista lê o relato (quando há) e informa o meio à mão, com ou sem Ollama; escolher “Não identificado” registra que ele conferiu e tira o caso da lista. A contagem só muda com a decisão do analista, usando o mesmo override da fila de divergências. As divergências da IA continuam na fila própria, sem repetição entre as duas listas.

**Validação.** Testes com dados sintéticos: sem a IA rodar, os casos ainda “Não identificado” aparecem na fila (inclusive relato curto que a IA não leria); a decisão manual muda o indicador igual à divergência; quando a IA discorda, o caso sai da fila de não identificados e vai para a de conferência; filtro de fonte inválido recusado; endpoint restrito a administrador e bloqueado na demonstração. Suíte do backend e checagem de tipos do frontend aprovadas.

## Meio provável lido nos relatos das tentativas e dos homicídios — 0.1.182

**Pedido.** Ler os relatos das ocorrências para determinar o meio provável usado nas tentativas e nos homicídios.

**Problema.** O MVI CAD vem da grade de envolvidos do CAD, quase sempre sem relato: na base local, as 31 vítimas de 2026 ficavam sem meio identificado. As tentativas de homicídio têm relato na base de ocorrências, mas o painel não mostrava o meio, e a IA local só lia as MVI.

**Como ficou.** Sem meio em coluna própria nem no relato do próprio registro, o MVI CAD passa a ler o relato da ocorrência de mesmo número na base geral (o número vem colado à data, como já se fazia com a localidade). As tentativas de homicídio ganham o gráfico **Meio provável · lido no relato** e a coluna de meio na relação, no GTB local e no site. A IA local (Ollama) passa a ler também as tentativas e o MVI CAD com o relato ligado; como antes, só a conferência do analista muda a contagem quando a IA discorda da regra. A regra deixa de contar arma “apreendida”, “apreendeu” ou “apreenderam” como meio. Na base local: MVI CAD 2026 com 21 por arma de fogo, 2 por arma branca e 8 não identificados (antes 31 sem meio); tentativas 2026 com 19 por arma branca, 14 por arma de fogo, 4 por outros meios e 16 não identificados, que ficam para a leitura da IA local e a conferência.

**Validação.** Testes com dados sintéticos: relato da ocorrência ligada usado só quando o próprio registro não indica o meio; número colado à data reconhecido; tentativas com arma de fogo, arma branca e faca só apreendida (não identificado); gráfico só nas tentativas; lista do MVI CAD com o meio da ocorrência ligada; IA local recebe tentativas e MVI CAD com o relato ligado.

## MVI CAD volta a se atualizar sozinho — 0.1.182

**Pedido.** Explicar e corrigir por que o indicador MVI CAD não atualizava automaticamente.

**Problema.** A atualização automática do CAD lia as bases em fila (ocorrências, drogas, armas e MVI CAD) e parava inteira no primeiro erro. Desde 16/12/2026 a consulta de armas pedia um período sem nenhuma arma apreendida: a grade do CAD vinha vazia, sem botão Colunas, e a espera terminava em erro. O MVI CAD, último da fila, nunca chegava a ser lido; como armas seguia sem importação nova, o mesmo período era pedido e o erro se repetia todos os dias.

**Como ficou.** Cada base roda por conta própria: se uma falhar, as seguintes continuam e a mensagem final diz qual não foi concluída e por quê (a sessão expirada continua interrompendo tudo, para pedir o novo token). A consulta sem registros no período — reconhecida pelo aviso do CAD ou por um XLS sem linhas — conta como base conferida no dia, sem gravar lote, e fica anotada neste computador (`cad-consultas-vazias.json`) para a próxima atualização partir daí. O MVI CAD passa a ser lido logo depois das ocorrências. As ocorrências ao vivo e os materiais apreendidos também aceitam a consulta vazia.

**Validação.** Testes com dados sintéticos: uma base com falha não impede as outras e o MVI CAD com a checagem IML roda depois dela; todas falhando dá erro com o motivo; consulta sem registros não grava lote e tira a base da próxima atualização; aviso de grade vazia reconhecido e, sem aviso, a espera por Colunas continua até o prazo; ordem com o MVI CAD em segundo. A primeira atualização automática real na sessão oficial do CAD com a 0.1.182 confirma o aviso de grade vazia do CAD.

## Vários computadores processando e publicando — 0.1.181

**Pedido.** Instalar o sistema local em outras máquinas, com vários administradores, cada máquina processando localmente e enviando os indicadores para o site.

**Problema.** Cada máquina conectada substituía a cópia online inteira: a última a enviar vencia, mesmo com o CAD de dias atrás, e o site podia voltar a números antigos sem aviso. Por isso a orientação era ter um único computador de origem.

**Como ficou.** Cada cópia enviada leva a ficha de cada base (registros atuais, fato mais recente e última importação) e o nome do computador. Antes de enviar, a máquina compara a sua ficha com a da cópia publicada, que só é baixada quando muda. Se o site estiver à frente em qualquer base, o envio fica suspenso e a tela de Sincronização online mostra a tabela “no site × neste computador”; a suspensão sai sozinha ao importar o que falta. O botão **Publicar mesmo assim**, com confirmação e registro de atividade, permite ao administrador corrigir uma cópia errada. O site mostra “Publicado por <computador>”. As regras do Firestore não mudaram e o plano continua Spark. O passo a passo de instalação está em [contas e várias máquinas](CONTAS-E-MULTIPLAS-MAQUINAS.md).

**Validação.** Testes com dados sintéticos: máquina atrasada não substitui a cópia mais nova e mostra a base, a data e a máquina; a segunda conferência usa a ficha guardada, sem novo download; “Publicar mesmo assim” substitui; máquina atualizada publica sobre cópia mais antiga; cópias sem ficha são comparadas pelas tabelas; a cópia traz o nome do computador e a ficha de cada base; tabela da tela. O ensaio real com duas máquinas continua pendente na validação operacional.

## Total real de ocorrências e contagem por tipo — 0.1.180

**Pedido.** Fazer a contagem do total real das ocorrências e, na área de Ocorrências, poder filtrar os tipos para a contagem.

**Problema.** O cartão Ocorrências do dashboard descontava as de “Apoio ao judiciário/Fiscalização de medida protetiva” (regra herdada do legado): na base local, 834 em 2026 e 1.023 em 2025.

**Como ficou.** O cartão e os gráficos do painel geral passam a contar todas as naturezas dos 11 municípios do 10º BPM. A área de Ocorrências ganha o painel **Contagem por tipo de ocorrência**, com o total real, a soma dos tipos marcados, uma caixa de marcar por natureza com a sua quantidade, busca e os botões marcar e desmarcar todos (ou só os encontrados na busca). Os tipos desmarcados ficam lembrados neste navegador. Vale no GTB local e no site online, no mesmo recorte de ano e município dos cartões.

**Validação.** Testes com dados sintéticos (o recorte do 10º BPM agora inclui a fiscalização de medida protetiva, que aparece entre as naturezas; soma dos tipos marcados; tela com o total real e uma caixa por tipo) e build.

## Passagem do login mais lenta — 0.1.179

**Pedido.** Deixar a passagem do login para o sistema mais lenta, para ver melhor a animação.

**Como ficou.** A confirmação de acesso passa de 1,3 s para 2,8 s: o círculo, o sinal de confirmado, o nome e a mensagem aparecem cerca de duas vezes mais devagar, e a marca do GTB sai depois. Com a opção de reduzir movimento do Windows, a espera continua curta (0,45 s).

**Validação.** Teste da tela de login (duração até 3 s e espera reduzida menor que a normal) e build.

## Confirmação das MVI do NEAC no CAD — 0.1.178

**Pedido.** Com a comparação do NEAC, procurar no CAD cada MVI para confirmá-la de acordo com o NEAC.

**Problema.** A conferência CAD × NEAC exigia o mesmo número de ocorrência, mas o NEAC não traz esse número: nenhum par era encontrado.

**Como ficou.** No GTB local, a página MVI passa a mostrar **MVI do NEAC procuradas no CAD**. Cada vítima do NEAC do período coberto pelo CAD importado é procurada:
- **pelo nome**, nas pessoas do CAD de todas as naturezas (mesmo nome, nome com palavras a mais ou, no mesmo município, grafia muito próxima), de até 30 dias antes do óbito (180 dias para tentativas) a 2 dias depois. A situação fica **confirmada no MVI CAD**, **tentativa que evoluiu para óbito**, **natureza letal fora do MVI CAD** (morte a esclarecer, achado de cadáver, homicídio sem óbito confirmado ou com envolvimento diferente de vítima, com o motivo) ou **vítima em outra natureza** (para conferir);
- **sem o nome**: a ocorrência letal do mesmo município, do dia anterior ao seguinte, nas ocorrências gerais ou no MVI CAD com outro nome, sem reaproveitar a pessoa já ligada a outra vítima; a ocorrência já ligada aparece marcada (pode ser mais de uma vítima);
- o que sobra fica **não localizado**.

A tela abre nas pendências, com filtro por situação, e lista também o **MVI CAD sem vítima no NEAC**, com o par provável do mesmo dia e município. O número da ocorrência da base geral, que vem colado à data, é separado para casar com o MVI CAD. Usa nomes e dados do CAD: fica só no GTB local, fora do site online e bloqueada na demonstração, onde continua a conferência anterior.

**Validação.** Testes com dados sintéticos (confirmada, tentativa evoluída, morte a esclarecer, ocorrência sem nome com número colado à data, nome diferente com par provável, pessoa só como autor, vítima anterior ao CAD, filtros, rota e bloqueio na demonstração) e da tela. Conferência com a base local apenas neste computador: das 80 vítimas do NEAC de 2025 e 2026, 54 confirmadas no MVI CAD, 11 no CAD com outra natureza ou fora da regra, 13 com ocorrência provável do mesmo dia e 2 não localizadas.

## Reforço por repetição próxima e confirmação animada de acesso — 0.1.177

**Pedido.** Ligar a repetição próxima aos alertas (reforço de 48 horas no raio comprovado) e, na tela de login, confirmar a entrada com uma transição animada e leve.

**Como ficou.**
- **Reforço por repetição próxima.** O teste de Knox roda sobre violência letal e tentativas dos últimos 24 meses (todo o batalhão ou o município escolhido). Quando há padrão significativo, cada MVI CAD ou tentativa de homicídio com coordenadas das últimas 48 horas gera um alerta de reforço no raio do padrão de prazo mais curto, com prazo contado da hora do fato (sem hora, do fim do dia). Fatos no mesmo raio formam um só alerta. Sem padrão significativo não há alerta, porque a repetição próxima costuma ser superestimada. O alerta aparece no topo da faixa de alertas do dashboard, some sozinho ao vencer o prazo e também aparece na aba **Repetição próxima** da central.
- **Confirmação de acesso.** Com usuário e senha aceitos, o painel de login mostra um anel e um visto desenhados, “Acesso confirmado” e o nome do usuário (no acesso online, a parte do e-mail antes do @), e abre o sistema em cerca de 1,3 segundo. Com movimento reduzido no Windows, a confirmação aparece sem animação e a espera cai para 0,45 segundo.

**Validação.** Testes com dados sintéticos: reforço no raio e no prazo certos, agrupamento de fatos vizinhos, MVI vinda do CAD, fato sem hora, vencimento do prazo, ausência de alerta sem padrão significativo e renderização da confirmação de acesso.

## Ferramentas de análise criminal: motivação, operações, risco do terreno, repetição próxima, sinais, taxas, vínculos e risco doméstico — 0.1.176

**Pedido.** Implementar as sugestões de prioridade alta e média levantadas na pesquisa de tendências da análise criminal.

**Como ficou.**
- **Motivação e dinâmica.** As colunas do NEAC passam a alimentar a central: meio informado (PAF, BRANCA, ESPANCAMENTO), ambiente (via pública, residência, local ermo) e antecedente da vítima. A motivação provável (drogas ou facção, desentendimento, passional ou doméstica, patrimonial, vingança ou execução) vale para MVI e tentativas de homicídio, nesta ordem: decisão do analista, leitura da IA local (Ollama) com trecho literal comprovado e confiança de 70% ou mais, e regras por termos explícitos. Em **Motor de IA local**, a nova seção **Motivação provável e dinâmica** lê os relatos em segundo plano (também número de autores e uso de moto) e lista as divergências para conferência. O estudo de MVI ganhou as tabelas de meio, ambiente, motivação e antecedente.
- **Efeito de operações** (central): antes × durante na área (município ou bairro), comparado com os demais municípios do batalhão (diferença-em-diferenças com IC 95%), mesmo período do ano anterior e deslocamento para o restante do município (WDQ). Operações ficam salvas no navegador.
- **Risco do terreno** (central): células de cerca de 550 m nos últimos 24 meses; fatores da própria base (drogas, armas e disparos, sossego, brigas, roubos, doméstica) com influência na célula e vizinhas, ajustados juntos por regressão de Poisson; validação nos seis meses finais contra o mapa de pontos quentes.
- **Repetição próxima** (central): teste de Knox (até 250, 500 e 1.000 m × 7, 14, 30 e 60 dias, 99 permutações) e zonas de atenção ativas para fatos recentes.
- **Sinais antecedentes** (central): para tentativas, disparos, roubos, armas, drogas, sossego e doméstica, a defasagem de 1 a 8 semanas que melhor antecipa as MVI (Poisson com tendência, correção para múltiplas defasagens) e se o indicador está elevado agora.
- **Taxas por 100 mil**: população do Censo 2022 (IBGE, tabela 4709) no estudo de MVI e no relatório, por ano e por município, com a referência nacional de homicídios dolosos de 2025 (15,4).
- **Vínculos** (página MVI, só local e administrador): vítimas de MVI que aparecem como solicitantes ou citadas pelo nome em ocorrências até dois anos antes, e endereços ou ocorrências vinculadas com fatos violentos, drogas ou armas repetidos.
- **Risco em violência doméstica** (página Doméstica, só local e administrador): casos agrupados por endereço, solicitante ou telefone (ignorando chaves institucionais), com reincidência, escalada, fato recente, medida protetiva e fatores de risco do relato inspirados no Formulário Nacional de Avaliação de Risco.
- **Correção.** O meio “BRANCA” do NEAC passa a contar como arma branca (antes caía em “não identificado”).

Vínculos e risco doméstico usam nomes, telefones e endereços: ficam só no GTB local, para administradores, bloqueados na demonstração e fora da sincronização. Os marcadores enviados à central são apenas categorias.

**Validação.** Testes do backend (regras, marcadores do NEAC, leitura de motivação com evidência, fila de conferência e rotas, risco doméstico, chaves institucionais, vínculos) e do frontend (taxas, efeito de operações, regressão de Poisson, risco do terreno, Knox, sinais antecedentes e renderização das abas) com dados sintéticos. Conferência com a base local apenas neste computador: 218 casos domésticos triados, 22 vítimas com contato anterior, risco do terreno com 61% de acerto nos seis meses finais contra 44% dos pontos quentes. A leitura de motivação com o modelo instalado fica para a primeira execução com o Ollama aberto.

## MVI NEAC: estudo criminal e projeção dos últimos cinco anos — 0.1.175

**Pedido.** No MVI NEAC, um estudo criminal e de projeção futura das MVI juntando os últimos cinco anos, mostrando redução ou aumento em relação a esses anos, com relatório feito pelas ferramentas de análise e previsão.

**Como ficou.** Na página MVI, com a aba **MVI NEAC** ativa, o painel **Estudo e projeção · MVI NEAC (5 anos)** usa os fatos agregados da central de inteligência (sem nomes nem relatos) e o filtro mestre de município. Compara os cinco últimos anos completos (variação ano a ano, índice com o primeiro ano = 100, taxa média anual composta, média e desvio), o ano corrente com o mesmo período de cada um desses anos e o quinquênio atual com o anterior. As ferramentas de tendência são regressão linear, inclinação de Theil-Sen, regressão de Poisson mensal com exposição em dias e correção de sobredispersão (variação anual com IC 95% e p) e teste de Mann-Kendall. O fechamento do ano corrente combina o ritmo do ano pela sazonalidade média de cinco anos e a tendência de Poisson nos dias restantes; o ano seguinte combina tendência de Poisson, Holt amortecido e média dos três anos recentes, com pesos dados pelo erro de cada método na validação retroativa (cada um dos cinco anos previsto só com os cinco anos anteriores) e faixa provável de 95%. O painel mostra síntese automática, tabelas por ano e por município e recomendações; **Gerar relatório (imprimir ou PDF)** abre o documento completo com gráfico, ferramentas, projeções, validação retroativa, sazonalidade, dia e horário, municípios, classificações, recomendações e limitações. Funciona no aplicativo local e na consulta online, pois usa a mesma base da central.

**Validação.** Testes do frontend com dados sintéticos (ferramentas estatísticas, comparações de cinco anos, mesmo período e quinquênio, projeções e validação retroativa, recorte por município e fora do batalhão, base curta sem quinquênio anterior, escape do relatório). Relatório conferido com a base local apenas neste computador, sem publicar dados.

## eSAJ: termo de restituição ou devolução, qualquer folha do processo e IA local — 0.1.174

**Pedido.** Na aba eSAJ, ao abrir o processo, ver se há termo de restituição ou de devolução de material, identificar quais processos já têm esse termo e poder abrir qualquer parte do processo; usar também a IA local para pesquisar.

**Como ficou.** A leitura de cada processo marca as movimentações com termo de restituição, devolução ou entrega de material (sem confundir com “devolução de mandado/autos” ou “restituição de prazo”) e baixa a folha vinculada, como já fazia com a incineração. Na lista, o selo **Termo de restituição/devolução** e o filtro **Com termo de restituição ou devolução** (em Processos, TCO e Acompanhamento) mostram quais processos já têm o termo; a contagem aparece no cartão da leitura e a coluna entra no CSV. Ao abrir um processo: links **Abrir processo no eSAJ** e **Abrir autos (pasta digital)**, e cada movimentação com documento tem **Abrir folha** (ou **Baixar e abrir folha**, que baixa pela sessão aberta e guarda neste computador) e **no eSAJ**; a opção “Só movimentações com documento” enxuga a lista. Folhas baixadas sob demanda continuam guardadas nas leituras seguintes. A extensão do Chrome recebe a nova leitura sozinha ao mudar de versão.

**IA local (Ollama).** No processo aberto, **Perguntar à IA local** responde só com base nas movimentações lidas e mostra as movimentações citadas, com a folha de cada uma; citações inexistentes são descartadas. Na lista, **Pesquisar com a IA local** transforma a pergunta em termos de busca e o GTB procura em todas as movimentações. O texto vai apenas para o Ollama deste computador; as folhas em PDF não são lidas pela IA. Disponível no computador do GTB (pela rede local o módulo segue só para consulta).

**Validação.** Testes do backend com dados sintéticos (identificação do termo, folhas sob demanda pela sessão, permanência das folhas avulsas, IA com cliente simulado, rotas e registro de atividades) e do frontend; a leitura real no TJAL e a resposta do modelo instalado ficam para a primeira consulta na sessão oficial. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## eSAJ: volta o login individual da demonstração, com a senha aparecendo — 0.1.173

**Pedido.** Manter o controle de acesso da demonstração (login e senha individuais e validade), para limitar quem vê e por quanto tempo.

**Causa do defeito da 0.1.171.** A conta era criada no Firebase, mas o registro de atividades do GTB recusava a ação “esaj_demo_conta”, que não estava na lista de ações conhecidas; a resposta saía com erro e a senha não chegava à tela. A ação entrou na lista e o teste passou a usar a mesma regra do registro real (o teste falha sem a correção).

**Como ficou.** Volta tudo o que a 0.1.171 trouxe: tela de login no site da demonstração, aba **Demonstração** no GTB com nome, login, validade de 1 a 365 dias, senha mostrada uma vez com a mensagem pronta para copiar, último acesso, **Nova senha**, **Desativar** e vencimento automático. A 0.1.172, sem login, foi desfeita.

**Validação.** Testes do backend e do frontend das contas e do login; ensaio pelo próprio GTB com o Firebase real usando conta temporária: criação com a senha devolvida, entrada no site com essa senha, registro de atividade e exclusão. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## eSAJ: demonstração aberta, sem login — 0.1.172

**Pedido.** Que a pessoa abra a demonstração sem senha; na 0.1.171, ao criar o acesso, a senha e a mensagem para copiar não apareciam na tela.

**Como ficou.** O site **Acompanhamento Judicial · 10º BPM** (`https://gugatbarros-cmd.github.io/analise-criminal-gtb-v2/esaj-demo/`) abre direto na aba de acompanhamento, sem tela de login, com a mesma faixa de dados fictícios. No GTB, a aba **Demonstração** do módulo eSAJ mostra o link com os botões **Copiar mensagem com o link**, **Copiar só o link** e **Abrir demonstração**. As contas individuais, a criação no Firebase Authentication e a rotina de vencimento foram retiradas; a conta de teste criada na 0.1.171 foi apagada do Firebase. A demonstração continua só com dados fictícios e não toca o Firebase nem o Firestore.

**Validação.** Testes do frontend (dados da demonstração, filtros, busca, ordem, recusa de alterações e mensagem com o link, sem login nem senha) e do backend (rotas de contas retiradas); site compilado conferido abrindo direto, sem login. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## eSAJ: demonstração à parte com login individual e dados fictícios — 0.1.171

**Pedido.** Um link próprio da aba do eSAJ, como um sistema à parte e com interface própria, para demonstrar a pessoas de fora do sistema, com login e senha individuais.

**Como ficou.** Novo site **Acompanhamento Judicial · 10º BPM** em `https://gugatbarros-cmd.github.io/analise-criminal-gtb-v2/esaj-demo/`, com tela de login própria, cabeçalho com o nome de quem entrou e a validade do acesso, faixa fixa “Demonstração com dados fictícios”, três quadros explicando o que o módulo faz e a mesma aba de acompanhamento do GTB (indicadores, filtros, busca, status real, detalhes com a linha do tempo, prazos medianos, CSV, relatório de prazos em PDF e Excel), em modo só consulta. O relatório e o Excel gerados na demonstração saem marcados “Demonstração · dados fictícios · nenhum processo é real”. Funciona no computador e no celular.

**Dados.** 320 processos **fictícios** gerados por `scripts/gerar-demo-esaj.py` com semente fixa, que passam pela mesma lógica do GTB (leitura da página, pedido de incineração, status real e marcos). Os números usam o foro 9999, que não existe no TJAL, as ocorrências têm o prefixo DEMO, as varas são “Comarca Fictícia” e não há nomes de pessoas. As proporções seguem a base real (mediana de 13 dias do fato ao peticionamento e de 65 dias até a audiência; 49 processos com destinação do material). Os dias em curso e sem movimentação são recalculados pela data de hoje.

**Contas.** No GTB, módulo eSAJ, nova aba **Demonstração** (só administrador, só no computador do GTB): nome, login (sugerido a partir do nome) e validade de 1 a 365 dias; o GTB cria a conta no Firebase Authentication do projeto, mostra a senha uma única vez e oferece a mensagem pronta com endereço, login, senha e validade para enviar. A lista mostra validade, vencidas e o último acesso de cada pessoa, com “Nova senha” e “Desativar” (apaga a conta no Firebase e o login para na hora). As contas vencidas são apagadas sozinhas ao abrir o GTB e a cada 6 horas; a validade também fica gravada na conta, e o site recusa o acesso vencido mesmo com o computador desligado. As contas não têm perfil ativo em `users/{uid}`: o Firestore recusa a elas qualquer base real (conferido no Firebase real: HTTP 403 em `sharedBases/gtb2-online`), e o site recusa contas que não sejam da demonstração. O GTB guarda só o token de renovação de cada conta, protegido pelo Windows (DPAPI); a senha não é gravada. Custo: R$ 0 (Firebase Spark, Authentication por e-mail e senha).

**Validação.** Testes do backend (criação com nome e validade, senha fora do disco, entradas recusadas, login repetido, troca de senha com o token novo, desativação, vencimento, conta apagada fora do GTB e API só para administrador) e do frontend (dados da demonstração, filtros, busca, ordem, dias pela data de hoje, recusa de alterações, login com conta válida, vencida, de fora da demonstração ou senha errada, sugestão de login e mensagem de convite). Ensaio com o Firebase real usando contas temporárias, apagadas em seguida: criação, login, recusa da base real, troca de senha, último acesso, exclusão; e o site compilado como no GitHub Pages, com login, senha errada recusada, lista, detalhes, filtro, relatório em PDF e saída, no computador e no celular, sem erros na página. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## eSAJ: relatório de prazos com a linha do tempo de cada processo — 0.1.170

**Pedido.** Relatório do eSAJ bem organizado com a data em que o processo foi peticionado, a data da audiência, a do julgamento e a da destinação do material, com uma linha do tempo para saber quanto tempo o processo está levando.

**Datas de cada etapa.** O GTB tira as datas das movimentações já lidas, pela primeira de cada tipo: **fato** (data da ocorrência no CAD ou na planilha de materiais); **peticionado**, a entrada do TCO no Judiciário (“Distribuído”, ou recebimento dos autos; sem elas, a primeira movimentação); **audiência** (primeira “Audiência Realizada”; transação homologada na abertura da audiência conta no mesmo dia; sem audiência realizada, mostra a data para a qual foi designada); **julgado** (homologação de transação, julgado procedente ou improcedente, extinção do processo ou da punibilidade, composição civil, suspensão condicional ou sentença, com o texto da decisão); **destinação do material** (primeira movimentação que cita incineração ou destruição, com o tipo); **trânsito em julgado** e **arquivamento** (“Arquivado Definitivamente” ou “Baixa Definitiva”). Os dias entre as etapas são corridos; etapa fora de ordem (decisão antes da audiência) fica fora da conta, e processo sem arquivamento nem trânsito conta como em curso até hoje.

**Na tela.** Na aba Acompanhamento, quatro quadros mostram as medianas do filtro escolhido (peticionado → julgado, → destinação, → arquivado e há quanto tempo os processos em curso esperam), e os detalhes de cada processo ganham a linha do tempo com as seis datas e os dias entre elas. Os botões **Relatório de prazos (PDF)** e **Prazos em Excel** usam o mesmo filtro da tela (origem, material, status, busca).

**Relatório.** Capa com o cabeçalho institucional, o recorte, seis indicadores e a linha do tempo mediana de um processo (barra com uma cor por etapa e a mediana em dias e em meses); tempo de cada etapa (processos com as duas datas, mediana, média, menor e maior), em sequência e acumulado desde o peticionamento; tabela de todos os processos lidos, do peticionamento mais recente para o mais antigo, com as datas de cada etapa, a decisão, o tipo de destinação, o tempo total e a linha do tempo de cada um em escala comum (trecho em curso hachurado e marca da destinação); e a explicação de como cada data foi identificada. O Excel traz a linha do tempo de cada processo (datas e dias por etapa), os prazos por etapa e a memória do cálculo.

**Resultado na base deste computador.** Com os 486 processos já lidos em 16/12/2026: mediana de 13 dias do fato ao peticionamento, 68 dias do peticionamento à audiência, 0 dia da audiência ao julgamento (a transação é homologada na própria audiência), 64 dias do peticionamento ao julgamento e 97 dias do peticionamento ao arquivamento; os 370 processos em curso esperam, na mediana, 176 dias. Só 2 processos já têm destinação do material registrada; o número cresce com a leitura completa.

**Validação.** Testes do backend para os marcos (processo completo com transação na audiência e destinação, processo em curso, decisão antes da audiência e processo sem leitura) e do frontend para mediana, resumo só dos processos lidos, ordem, datas no formato brasileiro, linha do tempo (trechos, trecho em curso, destinação e julgamento sem audiência) e relatório e planilha sem HTML injetado; relatório conferido com a cópia da base local. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## eSAJ: folha da incineração pelo visualizador da pasta digital e extensão que se atualiza sozinha — 0.1.169

**Problema.** No teste real de 16/12/2026, os dois primeiros processos com pedido de incineração ou destruição tinham o link da folha, mas nenhuma folha foi guardada. O link da movimentação (`/cpopg/abrirDocumentoVinculadoMovimentacao.do`) não entrega o PDF: abre o visualizador da pasta digital, e o GTB só procurava o PDF em iframes e links diretos. Além disso, o GTB regrava a extensão do Chrome ao abrir, mas o Chrome continuava usando os arquivos antigos até alguém recarregar a extensão à mão.

**O que mudou.** A busca da folha no visualizador passou a olhar também o parâmetro `file` do visualizador PDF.js, campos escondidos, o texto dos scripts da página e os iframes da mesma origem, tentando primeiro os endereços `getPDF.do` e repetindo a busca 2 segundos depois, para visualizadores que montam o PDF após carregar. Quando mesmo assim a folha não aparece, o GTB guarda em `data/esaj/diagnostico/documento-nao-encontrado.json` só a estrutura do visualizador (endereços sem os valores dos parâmetros, quadros e mensagens), sem texto do processo, para o próximo ajuste. Os processos com pedido, link da folha e nenhuma folha guardada voltam à fila do acompanhamento depois de 6 horas, em vez de esperar a releitura de 24 horas. A extensão GTB eSAJ recebe a versão do GTB a cada consulta e, quando parada, recarrega sozinha se a versão mudou (no máximo uma vez a cada 10 minutos), passando a usar os arquivos novos; nesta primeira vez é preciso recarregá-la à mão em `chrome://extensions`, porque a versão instalada ainda não tem esse recurso.

**Validação.** Testes do eSAJ (39): busca do PDF em quatro formas sintéticas de visualizador (iframe, PDF.js com `file`, script e campo escondido), retrato de diagnóstico sem os valores dos parâmetros, nova tentativa da folha depois de 6 horas só quando há link, versão do GTB entregue à extensão e recarga só com a extensão parada, e a extensão real no Chromium de testes lendo um eSAJ sintético cujo link abre o visualizador e baixando a folha pelo `getPDF.do`. Falta o primeiro download real de uma folha pelo Chrome. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## eSAJ: entrada com o certificado validada na sessão oficial e atualização que espera a leitura — 0.1.168

**Pedido.** Testar na prática a entrada no eSAJ com o token do certificado digital e registrar o resultado.

**Teste real (16/12/2026).** A extensão GTB eSAJ foi instalada pelo usuário no perfil do Chrome usado para o eSAJ (com o Web Signer) e se ligou ao GTB. Em “Entrar com certificado”, o GTB abriu a aba do eSAJ, o usuário entrou com o certificado e a senha do token, e o GTB reconheceu a entrada sozinho. Em seguida montou o acompanhamento com 2.814 processos (2.774 dos TCOs do CAD, 611 da planilha de materiais e 344 da lista principal, com processos em mais de uma fonte) e começou a lê-los sem nenhum clique. Nos primeiros 11 minutos, 169 processos foram lidos sem nenhuma falha, todos com movimentações (de 2 a 73), e todos receberam o status real (audiência, extinta a punibilidade, concluso ao juiz, arquivado, aguardando providência, transação penal/suspensão, com o Ministério Público, suspenso e outros). O ritmo é de cerca de 4 segundos por processo; a primeira leitura completa leva umas 3 horas e as seguintes só releem os processos novos ou com leitura vencida. Muitos processos em curso não trazem etiqueta de situação no eSAJ; para eles vale o status real, tirado das movimentações. A senha do token não passou pelo GTB.

**Correção.** A atualização automática esperava importações, a sessão do CAD e a IA, mas não a leitura do eSAJ: com o GTB parado 3 minutos, ela poderia reiniciar o sistema no meio da leitura e exigir nova entrada com o certificado. Agora a leitura do eSAJ (inclusive o cancelamento em curso) também segura a instalação, que acontece quando a leitura termina.

**Validação.** Teste do backend para a leitura do eSAJ segurando a atualização (e liberando com a sessão pronta, aguardando o certificado, fechada ou com erro); testes da atualização automática aprovados. Pendentes no eSAJ: o fim da primeira leitura completa, a conferência das folhas de incineração nos processos da planilha de materiais e o acesso pela rede local. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.


## eSAJ: acompanhamento automático dos processos do 10º BPM — 0.1.167

**Pedido.** Acompanhar tudo que tiver número de processo do eSAJ assim que o usuário entrar com o token: status e movimentação de cada processo ligado a materiais apreendidos, drogas e TCOs feitos no 10º BPM, organizado por data e com o status real de cada um.

**O que mudou.** Nova aba **Acompanhamento** (primeira do módulo eSAJ). Ela junta, sem importação manual: os TCOs elaborados pela PM no CAD (campo “E-SAJ” das ocorrências do 10º BPM, com tipificação e natureza para marcar drogas, armas, trânsito e som/sossego), a planilha de materiais apreendidos (coluna “ESAJ”, só número, ocorrência, data, categoria, descrição e situação; autor, CPF e demais dados pessoais são descartados) e as listas importadas no módulo. Os registros de drogas e armas do CAD não trazem número de processo; as drogas entram pelos TCOs da Lei de Drogas e pela planilha. Assim que a sessão do eSAJ fica pronta (Chrome com certificado ou CPF, senha e token), o GTB atualiza as fontes e lê sozinho os processos nunca lidos, com falha ou com leitura vencida (24 horas em curso; 7 dias encerrados). Cada leitura registra o que mudou (situação, movimentações novas e status) e marca “movimentação nova”. O **status real** vem da movimentação mais recente que define a fase (arquivado, trânsito em julgado, extinta a punibilidade, sentenciado, transação/suspensão, audiência, Ministério Público, concluso, aguardando providência, em andamento), com a data e o texto da movimentação. A lista sai em ordem da última movimentação (ou da data do fato), com filtros por origem, material, status real, novidades, encerrados, em curso e parados há mais de 180 dias, detalhes com origem, movimentações e histórico das leituras, exportação CSV, e entra também nos relatórios e na exportação Excel/PDF do módulo. Se a planilha estiver fora do ar, os processos já vindos dela são mantidos. Os dados ficam só neste computador (`data/esaj/acompanhamento.json`) e não entram na sincronização online.

**Validação.** Testes do backend com dados sintéticos para as fontes (só 10º BPM, sem dados pessoais da planilha), falha da planilha, regras do status real, histórico e releitura vencida, ordem e filtros, leitura automática ao ficar pronta a sessão (extensão simulada) e API; testes do frontend para status, origem e CSV. Falta o primeiro uso com o token na sessão oficial do TJAL. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## PELOPES sem cidade fixa — 0.1.166

**Pedido.** O PELOPES não pertence a Palmeira dos Índios: atua sem cidade fixa, como os táticos.

**O que mudou.** O PELOPES 01 saiu da sede (Palmeira dos Índios) e passou para a linha “Sem cidade fixa”, junto com Tático Rural 01 e 02 e Tático Urbano. Isso vale para a tela de municípios, o quadro “Guarnições por município” do relatório de guarnições, as notas do informe e do PDF do MVI NEAC e o cartão-programa, em que o PELOPES aparece como “PELOPES 01 · Sem cidade fixa” e começa com todas as cidades do 10º BPM marcadas. Em Palmeira dos Índios continuam RP 01, RP 02, Patrulha Maria da Penha, Ronda Comunitária, Ronda Escolar e PROERD.

**Validação.** Testes do frontend aprovados (45 arquivos, 191 testes), incluindo o PELOPES sem cidade fixa no cadastro de guarnições e no cartão-programa. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Cartão-programa: refeições, limite de horas na rua, cores de necessidade e fotos das áreas — 0.1.165

**Pedido.** Ligar o nome de cada guarnição à sua cidade; mostrar só as áreas, sem os motivos, com opção de marcar para ver as ocorrências frequentes nos horários; mover os horários do roteiro de forma interativa; mostrar em cores o nível de necessidade de patrulhamento; deixar o mapa mais legível, com ruas de referência e fotos das áreas que entram ou não no cartão por uma caixa de marcar; considerar almoço e jantar de 1 hora e lanche da tarde de 30 minutos e não deixar a guarnição mais de 6 horas seguidas na rua, com descansos de 1 hora ou do tempo escolhido no menu.

**O que mudou.** A guarnição aparece sempre com a sua cidade (por exemplo, “RP 07 · Igaci”; táticos como “Sem cidade fixa”), no seletor e no título do cartão impresso. O roteiro passou a ser calculado em minutos: almoço (12h, 1h), lanche da tarde (16h, 30 min) e jantar (19h, 1h) entram nos horários do menu, que podem ser alterados ou desligados; a guarnição nunca fica mais que o máximo escolhido seguido na rua (padrão 6h), e cada descanso da regra (padrão 1h, ajustável de 30 min a 2h) vai para o horário de menor necessidade do trecho; há ainda descanso extra opcional. O roteiro mostra horário, necessidade (baixa, média, alta, muito alta, em cores), atividade, área e ruas de referência; a coluna “Ocorrências frequentes no horário” e as ocorrências nos pontos do mapa só aparecem com a caixa marcada. Cada linha pode ser arrastada (ou movida pelas setas) para antecipar ou adiar a atividade, mantendo a duração e ajustando os horários; uma área da lista de pontos prioritários pode ser arrastada até um horário; se uma edição deixar a guarnição mais tempo que o máximo seguido na rua, o cartão avisa. Pinos e pontos do mapa ficam na cor da necessidade. A imagem de satélite traz os nomes das ruas e das localidades sobrepostos, e a caixa “Fotos das áreas” acrescenta à tela e ao PDF uma foto aproximada de cada área do roteiro, com o raio de patrulha, as ruas de referência e o nível de necessidade.

**Validação.** Testes do frontend aprovados (45 arquivos, 191 testes), incluindo refeições nos horários do menu, limite de horas seguidas na rua com regras diferentes, descanso extra, aviso de trecho longo, nível de necessidade, ocorrências por horário e movimentação de atividades; conferência no navegador com cópia da base local (RP 07 e RP 04): arrastar e setas, aviso de mais de 6h, caixas de ocorrências, fotos e satélite, e PDF com mapa, roteiro e fotos. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Cartão-programa das guarnições e guarnição de cada município — 0.1.164

**Pedido.** Identificar a guarnição de cada cidade (escala do batalhão, táticos sem cidade fixa) e criar uma aba interativa de cartão-programa, por guarnição e cidade, com locais e horários de patrulha e de descanso calculados pelas ocorrências e pelo peso de cada crime, serviço das 08h às 08h, mapa da cidade com os pontos e PDF para entregar às guarnições.

**O que mudou.** Novo cadastro de guarnições por município conforme a escala de serviço (RP 01 e RP 02, PELOPES e policiamento comunitário na sede, em Palmeira dos Índios; RP 03 Maribondo; RP 04 Belém e Tanque d'Arca; RP 05 Quebrangulo; RP 06 Paulo Jacinto e Mar Vermelho; RP 07 Igaci; RP 08 Estrela de Alagoas e Minador do Negrão; RP 09 Cacimbinhas; Tático Rural 01 e 02 e Tático Urbano sem cidade fixa), sem nome de policial. O informe MVI NEAC ao comando e o PDF do MVI NEAC mostram a RP da área ao lado de cada município, com o aviso de que não é a equipe que atendeu; a tela de municípios ganhou a coluna “Guarnição da área” e o relatório de guarnições, o quadro “Guarnições por município” e os vínculos por cidade da guarnição. A nova aba “Cartão-programa das guarnições” (Gestão operacional) calcula, para a guarnição e as cidades escolhidas, a faixa de risco hora a hora do serviço (08h → 08h, madrugada contada no serviço do dia anterior), sugere os blocos de descanso nos horários de menor peso e monta o roteiro com o bairro ou sítio de maior peso em cada bloco, sem repetir o anterior. Tudo é editável: atividade, local (lista, texto livre ou clique no mapa), observações, orientações, base de análise (30 a 365 dias), só o mesmo dia da semana, tamanho dos blocos, quantidade de descanso e pesos de cada crime. O mapa mostra os pontos do roteiro numerados e os demais pontos com ocorrências; o botão “Imprimir / salvar PDF” gera o cartão com cabeçalho, faixa de risco, mapa, roteiro e assinaturas. Os cartões e pesos ficam salvos no navegador deste computador.

**Validação.** Testes do frontend (cadastro de guarnições, informe MVI NEAC, horários do serviço, classificação e pesos, ranking de locais, descanso e roteiro) e do backend aprovados; conferência no navegador com cópia da base local (RP 01, RP 04 e RP 07), incluindo edição do roteiro e PDF com o mapa. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Informe MVI NEAC ao comando completo — 0.1.163

**Pedido.** No informe MVI NEAC ao comando (WhatsApp), listar todos os municípios com MVI e o número de vítimas de cada um, em vez dos 5 primeiros, e também todas as classificações, em vez das 3 primeiras.

**O que mudou.** A seção “Municípios com mais vítimas” virou “Vítimas por município” e traz todos os municípios do recorte com vítimas elegíveis, do maior para o menor total. A seção “Classificações mais frequentes” virou “Vítimas por classificação” e traz todas as classificações do recorte, na mesma ordem.

**Validação.** Testes do frontend (novo teste com 7 municípios e 5 classificações, todos presentes no informe) e do backend aprovados. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Mapa criminal mais claro: grupos, legenda e só locais confirmados — 0.1.162

**Pedido.** Publicar o mapa com ponto para todos os indicadores e aplicar as sugestões 1, 2 e 3: agrupar pontos próximos quando o mapa está afastado, legenda fixa com contagem nos botões das camadas e opção para ver só os locais confirmados.

**O que mudou.** Com o mapa afastado (abaixo do zoom 16), pontos próximos viram um círculo com o total, na cor da camada que predomina; o clique aproxima o mapa até separar os pontos e, ao passar o mouse, aparece o total por camada. O MVI nunca é agrupado e continua com ponto maior. Cada botão de camada mostra a quantidade de registros (por exemplo “CVP · 79”). A legenda fica fixa no canto do mapa, pode ser recolhida e mostra cores, totais, o significado de ponto na coordenada, ponto aproximado (borda tracejada), grupo de pontos e CAD hoje; também sai na impressão. O novo botão “Só locais confirmados” esconde os pontos aproximados pela rua, pelo bairro ou pelo município e informa na legenda quantos registros foram ocultados. A v0.1.161 (ponto para todos os indicadores) não chegou a ser distribuída porque o site recusou a formatação de um arquivo; ela segue nesta versão.

**Validação.** Testes do frontend (agrupamento por célula com a camada predominante, MVI fora dos grupos, totais por camada) e do backend aprovados; conferência visual num GTB temporário com 600 ocorrências fictícias (grupos, legenda, contagens e filtro de locais confirmados). Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Mapa criminal com ponto para todos os indicadores — 0.1.161

**Pedido.** No mapa criminal, fazer como no MVI CAD: todos os indicadores com ponto no mapa, pela coordenada da ocorrência ou, sem ela, pelo endereço mais próximo.

**O que estava errado.** A base geral do CAD traz a coordenada nas colunas “Latitude/Longitude (Pelo Quimera)” e “(Abertura de Ocor.)”, com até 10 casas decimais, mas o leitor do mapa não reconhecia esses nomes nem aceitava mais de 8 casas. Nas bases de 2026 deste computador, nenhuma ocorrência chegava ao mapa com coordenada; só o MVI ganhava ponto aproximado e as demais ocorrências ficavam no círculo do município. Drogas e armas não tinham local.

**Correção.** O mapa lê as duas colunas do CAD (primeiro o Quimera, depois a abertura, sempre o par da mesma origem). Drogas, armas e MVI sem coordenada própria usam o local da ocorrência de mesmo número na base geral (“local da ocorrência de mesmo número”). Todas as camadas — MVI NEAC, MVI CAD, CVP, tentativas, violência doméstica, TCO, mandados, drogas, armas e outras ocorrências — recebem ponto próprio; sem coordenada, o ponto é aproximado pela média das coordenadas conhecidas na mesma rua ou no mesmo bairro e, por último, pelo centro do município, com borda tracejada. A relação de locais informa quantos registros têm coordenada própria, emprestada, aproximada ou municipal. Nenhum endereço é enviado a serviço externo. O cálculo do mapa ficou mais rápido (de cerca de 20 s para 7 s na base deste computador), porque a normalização dos nomes de coluna passou a ser reaproveitada.

**Resultado na base deste computador (2026).** Coordenada no ponto: ocorrências 77%, MVI CAD 100%, drogas 82% e armas 74%; o restante tem a rua e fica aproximado. O MVI NEAC não traz endereço do fato nem número de ocorrência e segue no centro do município.

**Validação.** Testes do backend (leitura das colunas do CAD com 10 casas, preferência pelo Quimera, empréstimo pelo número da ocorrência e ausência de empréstimo sem correspondência) e do frontend (camadas de TCO, mandados, drogas e armas, posicionamento de todas as camadas) aprovados; conferência visual num GTB temporário com 600 ocorrências fictícias. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## CAD automático ao abrir: token, tempo real e bases atualizadas — 0.1.160

**Pedido.** Quando o token do CAD expirar, pedir o novo token; assim que o login aparecer no dashboard, verificar se todos os indicadores estão atualizados e, se não estiverem, atualizar automaticamente; ao entrar, deixar as ocorrências ao vivo ligadas; somente o NEAC continua na importação manual; ao abrir o sistema, conferir se o token ainda vale para não informá-lo de novo.

**Correção.** Ao abrir o aplicativo local, o GTB consulta a sessão do CAD guardada: se o token ainda vale (24 horas), entra sozinho, sem CPF, senha nem token; se não vale, o painel “Acesso ao CAD” do dashboard abre sozinho pedindo CPF e senha. Toda entrada pelo dashboard (automática ou manual) liga as ocorrências ao vivo (padrão 10 minutos, 7h às 19h) e confere o último lote de ocorrências, drogas, armas e MVI CAD: as bases sem importação hoje são baixadas do CAD do 7º dia antes da última importação até hoje (no máximo 180 dias), com a checagem do IML depois do MVI CAD; bases nunca importadas são apontadas para a primeira carga em Importações, e o NEAC fica de fora. Com a sessão aberta, a conferência se repete uma vez a cada novo dia. Quando o token vence no meio do uso, o GTB entra de novo com o CPF e a senha guardados só na memória (nunca gravados; apagados ao encerrar a sessão ou esquecer o token) e pede apenas o novo token — no painel do dashboard ou num aviso em qualquer outra tela —, retomando o tempo real sem fechar a sessão. Se a sessão foi reaberta pelo token guardado (sem senha na memória), o aviso pede CPF e senha.

**Validação.** Backend completo (345 testes, incluindo plano de atualização por base, entrada com o token guardado, conferência uma vez por dia, tempo real ligado na entrada e nova entrada com pedido de token) e testes do frontend aprovados. Primeiro uso com o CAD real pendente. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Token do CAD reaproveitado por 24 horas — 0.1.159

**Pedido.** Ao sair do CAD e abrir o sistema de novo, conferir se o token ainda vale, para não informar o token a toda hora, já que ele vale 24 horas.

**O que estava errado.** O GTB já guardava o perfil do navegador do CAD, mas a sessão autorizada pelo token fica em cookies que o navegador apaga ao fechar. Ao encerrar a sessão ou fechar o GTB, a próxima entrada voltava a pedir senha e token.

**Correção.** Depois de o CAD aceitar o token, o GTB guarda os cookies da sessão do CAD neste computador, criptografados pelo Windows (DPAPI) para a conta do Windows, e anota o horário do token. Ao entrar de novo dentro de 24 horas, o GTB devolve a sessão ao navegador e o CAD abre sem pedir senha nem token (basta o CPF). Passadas 24 horas, a sessão guardada é apagada e o CAD volta a pedir senha e token. O painel “Entrar no CAD” do dashboard e a tela de Importações mostram até quando o token vale, e o link “Esquecer este token” apaga a sessão guardada. Senha e token continuam sem ser gravados.

**Validação.** Testes do CAD (42, incluindo guarda e recuperação da sessão só com cookies do CAD, descarte depois de 24 horas, horário contado só quando um token foi enviado e criptografia real do Windows) e do frontend (168) aprovados. Primeiro uso com o CAD real pendente. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## eSAJ pelo Chrome do próprio usuário, com a extensão GTB eSAJ — 0.1.158

**Pedido.** Usar o Google Chrome do notebook, onde já estão o acesso e o Web Signer, em vez da janela separada aberta pela 0.1.156, que o usuário viu como navegador não seguro; o login pelo GTB ainda não funcionava.

**Por que uma extensão.** O Chrome não deixa outro programa controlar o perfil principal do usuário (proteção contra roubo de senhas e sessões). Por isso a janela da 0.1.156 usava um perfil próprio, sem o acesso nem o Web Signer. O caminho permitido é uma extensão instalada pelo próprio usuário.

**O que muda.** O cartão do eSAJ ganha “Entrar pelo meu Chrome (certificado digital)”. A extensão “GTB eSAJ” abre no Chrome do usuário uma aba com a página de login do eSAJ; o usuário entra como sempre (Identificar-se, Certificado digital e senha do token) e o GTB percebe a entrada sozinho (ou pelo botão “Já entrei no eSAJ”). Depois, cada processo é lido nessa aba, com a sessão do usuário, usando as mesmas leituras de antes, e a folha da incineração ou destruição é baixada pela própria aba. A janela separada da 0.1.156 foi retirada; o login com CPF e senha continua em “Entrar com CPF e senha”.

**Instalação da extensão (uma vez).** “Preparar a extensão” grava a extensão na pasta local do GTB e abre essa pasta e a página de extensões do Chrome; o usuário liga o Modo do desenvolvedor e usa “Carregar sem compactação”. A cada nova versão do GTB os arquivos da extensão são atualizados na mesma pasta.

**Segurança.** A extensão só abre e lê endereços do eSAJ e só fala com o GTB deste computador (127.0.0.1), identificada por um segredo gravado na pasta da extensão; pedidos sem o segredo ou vindos da rede local são recusados. O GTB não recebe a senha do token nem lê outras abas.

**Validação.** Testes do eSAJ (30): canal com a extensão (pedido, resposta, tempo esgotado e erro), sessão completa com extensão simulada (entrada, leitura e documento), rotas protegidas por segredo e recusadas pela rede e por quem só visualiza, arquivos da extensão (manifesto, segredo e sintaxe conferida no Node) e teste de ponta a ponta com a extensão real carregada no Chromium de testes, sem internet, lendo um eSAJ sintético até baixar a folha. Suíte completa e frontend aprovados. Primeiro uso no Chrome do usuário com o eSAJ real pendente. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Botão para entrar no CAD direto do dashboard — 0.1.157

**Pedido.** Criar botões pequenos para entrar no CAD sem ir à tela de Importações: clicar no dashboard e aparecer ali mesmo a tela de login.

**O que muda.** Ao lado da faixa do CAD no dashboard aparece o botão pequeno “Entrar no CAD”. Ao clicar, abre um painel com CPF e senha (a senha só é pedida se a sessão expirou) e, quando o CAD pedir, o campo do token, que também abre sozinho nesse momento. O GTB só entra no CAD e deixa a sessão aberta, sem baixar nada; se o tempo real estiver ligado, a leitura das ocorrências do dia volta sozinha. Com a sessão aberta, o botão vira “CAD conectado” e o painel oferece “Encerrar sessão do CAD”. Senha e token não são salvos; a sessão pertence ao perfil que entrou e o atalho não aparece para quem só visualiza nem pela rede.

**Validação.** Testes do CAD (29, incluindo a entrada sem consulta, reaproveitamento da sessão aberta, bloqueio de outro perfil e da conta que só visualiza), testes do frontend e suíte completa aprovados. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Entrada no eSAJ com certificado digital (token) — 0.1.156

**Pedido.** O usuário entra no eSAJ com certificado digital: um token no pendrive, escolhido na aba “Certificado digital” depois de “Identificar-se”, com a senha do token digitada numa janela do Windows. O login com CPF e senha feito pelo GTB em segundo plano não serve para esse caso.

**O que muda.** O cartão do eSAJ ganha o botão “Entrar com certificado digital (token)”. Ele abre a página de login do eSAJ, já na aba Certificado digital, numa janela visível do Chrome (ou do Edge) deste computador, com perfil próprio do GTB. O usuário escolhe o certificado, clica em Entrar e digita a senha do token na janela do Windows, como faz no navegador; o GTB não recebe essa senha. Quando a entrada termina, o GTB passa a ler os processos nessa mesma janela (pode ser minimizada, mas não fechada). Se o eSAJ pedir o Web Signer, o cartão explica como instalá-lo nessa janela (só na primeira vez, pois fica guardado no perfil do GTB). Fechar a janela encerra a sessão; o botão “Encerrar sessão” fecha a janela. O login com CPF e senha continua disponível em “Entrar com CPF e senha”.

**Segurança.** O GTB controla a janela por uma porta aberta só neste computador (127.0.0.1) enquanto a sessão dura, num perfil separado do navegador do usuário. A entrada por certificado não é aceita pela rede local nem pela conta que só visualiza.

**Validação.** Testes do eSAJ (28, incluindo espera da entrada com certificado em tela sintética, aviso do Web Signer, janela fechada, navegador ausente e bloqueio pela rede) e suíte completa aprovados; ensaio com o Chrome real deste computador (abrir a janela, conectar, salvar página em PDF e fechar) aprovado com página em branco, sem acesso ao TJAL. Primeiro teste com o certificado no eSAJ real pendente. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## CPF formatado no login do eSAJ e aviso de bloqueio — 0.1.155

**Pedido.** O login no eSAJ continuava sem funcionar pela tela do GTB.

**O que estava errado.** A tela capturada mostrou que o GTB já chegava à página de login certa, mas o eSAJ recusava as tentativas até bloquear o usuário por 1 hora (5 tentativas com falha). A página do eSAJ formata o CPF enquanto ele é digitado (000.000.000-00), e o GTB colava só os 11 números, sem essa formatação. O aviso do eSAJ, escrito abaixo do campo de senha, não era lido: o GTB esperava 60 segundos e mostrava só “o eSAJ não confirmou o login”.

**Correção.** O CPF é enviado já formatado como a página faz ao digitar; a aba CPF/CNPJ é selecionada antes de preencher; o aviso do eSAJ abaixo do CPF ou da senha (senha inválida, usuário bloqueado e outros) aparece na hora no cartão do GTB, que encerra a tentativa sem repetir o envio.

**Validação.** Testes do eSAJ (23, incluindo aviso de bloqueio em tela sintética) e suíte completa aprovados. Novo teste com o eSAJ real pendente, depois de terminado o bloqueio de 1 hora. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Entrada no eSAJ pela página de login do TJAL — 0.1.154

**Pedido.** O login do eSAJ não funcionava pela tela do GTB.

**O que estava errado.** A tela capturada pelo GTB mostrou que o endereço usado para entrar (`/esaj?servico=190090`) abre hoje a página inicial do Portal de Serviços, que só tem o botão “Identificar-se” e nenhum campo de CPF e senha. Além disso, no eSAJ o código de validação (token) abre numa janela sobre a própria página de login, com o campo de senha ainda na tela, e há um aviso “código inválido” escondido na página; o GTB não reconheceria essa janela e poderia tomar o aviso escondido como recusa do login.

**Correção.** O GTB abre direto a página de login do eSAJ (`/sajcas/login`, a mesma aberta pelo botão “Identificar-se”); se ainda cair no portal, clica em “Identificar-se”. A janela “Validação de identificação” passa a ser reconhecida como pedido do token, mesmo com a senha visível; só avisos visíveis contam como erro; o portal com “Identificar-se” não é tomado como sessão aberta. A mensagem do GTB avisa que o código é o enviado ao e-mail cadastrado no portal; se o eSAJ recusar o código, o aviso dele aparece no cartão e o GTB espera um novo.

**Validação.** Testes do eSAJ (22, incluindo telas sintéticas com a mesma estrutura da página de login e da janela do código, portal com “Identificar-se”, código recusado e aceito na segunda tentativa) e suíte completa aprovados. Novo teste com o eSAJ real pendente. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Correção do token do eSAJ e diagnóstico da tela — 0.1.153

**Pedido.** O token informado na tela do GTB deu erro no primeiro uso com o eSAJ real.

**O que estava errado.** Depois do token, o GTB só considerava a entrada feita se achasse um link “Sair” na página; e qualquer página com campo de texto e a palavra “código” (como uma busca no portal) era tomada como nova tela de token. Assim, um token aceito pelo eSAJ podia aparecer como “não aceito”. O campo também recusava tokens com espaços ou símbolos.

**Correção.** A entrada passa a ser reconhecida quando a página deixa as telas de login e token, com ou sem link “Sair”. A tela de token é identificada pelo próprio campo (nome com token, código, OTP ou verificação) ou pela tela de autenticação do eSAJ. Espaços no token são removidos e símbolos são aceitos (até 64 caracteres). Quando o eSAJ recusa o token, a mensagem dele aparece no cartão; se voltar à tela de login, o GTB avisa.

**Diagnóstico.** Em cada etapa da entrada que falhar (ou ao pedir o token), o GTB guarda em `data/esaj/diagnostico` uma imagem da tela do eSAJ e a lista dos campos e botões, com todos os valores digitados apagados antes da captura. O botão “Ver tela capturada do eSAJ” abre essa imagem; ela fica só neste computador e não é acessível pela conta Somente eSAJ nem pela rede.

**Validação.** Testes do eSAJ e de segurança (36, incluindo portal sem link “Sair”, busca por código, redirecionamento depois do token e token com espaços, em telas sintéticas) e do frontend (166) aprovados. Novo teste com o eSAJ real pendente. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## eSAJ: login na tela do GTB, folhas, painel TCO, relatórios e exportação — 0.1.152

**Pedido.** Fazer o login do eSAJ na própria tela do sistema; guardar em cada processo a folha da incineração ou destruição; criar relatórios sobre a situação depois da análise; criar uma aba para exportar em Excel e PDF com a mesma estrutura da importação, com cabeçalho e documento melhorados; e criar um painel com a situação dos processos de TCO da unidade.

**Login.** O cartão “Acesso ao eSAJ” pede CPF e senha; quando o eSAJ pede o token, o campo aparece no mesmo cartão. O navegador trabalha em segundo plano. A senha e o token ficam só na memória durante a entrada e não são gravados; o GTB guarda apenas o último CPF neste navegador. Senha ou token recusados aparecem na tela; se a sessão expirar durante a leitura, a consulta para e “Consultar pendentes” continua de onde parou.

**Folha do pedido.** Para cada movimentação de incineração ou destruição com documento vinculado, o GTB baixa o PDF do eSAJ (ou, se o eSAJ só mostrar o documento numa página, guarda a página em PDF, marcada como “captura”) em `data/esaj/documentos`. O processo mostra o botão “Folha” com a data; sem documento vinculado, aparece “Sem folha vinculada no eSAJ”.

**Painel TCO.** Aba própria com lista importada à parte (XLSX ou CSV), consulta no eSAJ, quadro com o total por situação (em andamento, arquivado, extinto, suspenso etc.), pendências e não encontrados, além dos mesmos filtros, busca e detalhe da lista principal.

**Relatórios.** Aba com os números da lista escolhida (principal ou TCO): processos, consultados, pedidos de incineração e de destruição, drogas e armas citadas, folhas salvas; distribuição por situação no eSAJ, andamento da consulta, vara e ano do processo; e a relação dos processos com pedido, com acesso à folha.

**Exportação.** Aba “Exportar Excel e PDF”. A lista sai com as mesmas colunas e a mesma ordem da planilha importada, mais situação, classe, vara, pedido, data e movimentação do pedido, folha salva e última movimentação. O Excel tem as abas Lista com situação, Com pedido, Resumo e Memória, com cabeçalho institucional. O PDF tem o cabeçalho da PM/AL e do 10º BPM, emissão, arquivo, importação e responsável, quadro-resumo, situação dos processos, relação dos pedidos e a lista na estrutura importada, em A4 paisagem. É possível exportar só os processos com pedido.

**Validação.** Testes do backend do eSAJ (17, incluindo login com CPF, senha e token numa tela sintética do eSAJ interceptada no navegador, sem acesso ao TJAL) e do frontend (166) aprovados; telas e relatório conferidos no navegador com dados sintéticos. O teste com o eSAJ real e o token continua pendente. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Acesso ao módulo eSAJ pela rede local — 0.1.151

**Pedido.** Liberar o módulo eSAJ também para outros computadores da rede local.

**Como funciona.** Na Central de Acesso, o administrador marca “Permitir acesso pela rede local” e fecha e abre o GTB. A partir daí o GTB escuta na rede e mostra o endereço (por exemplo, http://192.168.0.20:8000) para os outros computadores. Se o Windows perguntar, é preciso permitir o GTB em redes privadas. Desligar segue o mesmo caminho.

**Limites.** Pela rede só entram contas com perfil “Somente eSAJ (externo)”; administrador, analista e consulta continuam só no computador do GTB, e a API recusa qualquer outra conta ou rota vinda da rede. A conta da rede só consulta: vê a lista, a situação, as movimentações, filtra, seleciona e exporta em CSV. O login no eSAJ (com o token), a importação da lista e a leitura dos processos continuam no computador do GTB, porque a janela do eSAJ abre nele. A conexão na rede não é criptografada; o uso é indicado só na rede confiável da unidade. Ligar e desligar fica no registro de atividades.

**Validação.** Testes do backend do eSAJ e de segurança (30, com acesso simulado de outro computador) e do frontend (162) aprovados, ruff e prettier sem pendências. O teste a partir de outro computador da rede ainda está pendente. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Módulo eSAJ: processos com pedido de incineração — 0.1.150

**Pedido.** Módulo à parte para consultar no eSAJ do TJAL os processos de uma lista importada, mostrar a situação de cada um e indicar os que têm pedido de incineração ou destruição, com acesso pelo login do sistema criminal e por uma conta externa que veja só essa área.

**Acesso ao eSAJ.** Em “Processos eSAJ (incineração)”, o botão “Entrar no eSAJ” abre uma janela do Chrome (ou Edge) na tela de login do eSAJ. O próprio usuário digita login, senha e token nessa janela; o GTB não recebe nem guarda essas credenciais. A sessão fica pronta quando o GTB detecta a entrada (ou pelo botão “Já entrei”). Se a sessão expirar durante a leitura, o GTB volta a pedir o login e continua do mesmo processo.

**Lista e leitura.** A lista vem de planilha XLSX ou CSV; os números CNJ são lidos de qualquer coluna, com conferência do dígito verificador e sem repetição (até 2.000 por lista). Processos de outros tribunais ficam marcados “Fora do TJAL”. Para cada processo do TJAL, o GTB abre a consulta de 1º grau (e a de 2º grau quando não encontra), lê situação, classe, assunto, foro, vara e todas as movimentações, com pausa entre processos. “Consultar pendentes” lê só os ainda não consultados ou com falha; “Reconsultar todos” atualiza a lista inteira; a leitura pode ser interrompida.

**Pedido de incineração.** O processo é marcado quando alguma movimentação cita incineração ou destruição (com ou sem acento), e a tela indica se a movimentação fala de drogas ou armas. Filtros: com pedido, só incineração, só destruição, consultados sem pedido, não consultados e todos; filtro pela situação do processo; busca de qualquer termo nas movimentações. É possível selecionar os processos com pedido e exportar os selecionados em CSV.

**Contas.** A Central de Acesso ganhou o perfil “Somente eSAJ (externo)”: essa conta entra pelo mesmo login do GTB, mas só vê o módulo eSAJ; a API recusa qualquer outra rota. Administrador e analista também usam o módulo; o perfil de consulta só vê a lista. Importações e consultas ficam no registro de atividades.

**Dados.** Lista, situação e movimentações ficam só neste computador (`data/esaj`), fora da sincronização online, do Git e do site. O módulo não aparece no site online nem na demonstração.

**Validação.** Testes do backend (313, incluindo 9 do eSAJ com números e páginas sintéticos) e do frontend (160) aprovados, ruff e prettier sem pendências. O primeiro teste real com o token do eSAJ ainda está pendente. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Ocorrências do CAD ao vivo no mapa criminal — 0.1.149

**Mapa.** No aplicativo local, o mapa criminal ganhou a camada “CAD hoje”, com as ocorrências de hoje lidas pelo CAD ao vivo que têm coordenadas (do Quimera ou da abertura da ocorrência). As novas aparecem maiores, com borda amarela; o popup mostra hora, natureza, endereço, situação, guarnição e o atalho para a ocorrência na tela CAD ao vivo. O botão da camada informa quantas ocorrências de hoje têm ponto e respeita o filtro de município. Na tela CAD ao vivo, o quadro da ocorrência com coordenadas ganhou “Ver no mapa criminal”, que abre o mapa já na posição. Nada disso aparece no site online.

**Validação.** Testes do frontend (157) aprovados e mapa conferido no navegador com dados sintéticos. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.


## Cumprimento de mandados revisado, com desfecho de cada mandado — 0.1.148

**Pedido.** Rever a contagem de cumprimento de mandados, classificando quais foram executados e os demais desfechos.

**O que estava errado.** A regra antiga contava ocorrências com solução “fuga do infrator” e “duplicidade de ocorrência” e excluía cumprimentos só porque o relato citava “mandado expedido pela Vara” ou qualquer “não encontrado” (por exemplo, droga não encontrada numa busca). Os mandados não cumpridos simplesmente sumiam, sem aparecer como tentativa.

**Nova classificação.** Toda ocorrência que cita mandado recebe um desfecho: cumprido com prisão ou condução; cumprido sem condução; não cumprido por alvo não localizado (solução “nada constatado” ou “endereço não localizado”, ou relato de alvo ausente, que não reside mais ou casa fechada); não cumprido por fuga; pendente ou apenas expedido; sem confirmação; e descartado (cancelado, duplicado ou trote). A solução do CAD prevalece sobre o relato. Sinais de ausência no relato não valem quando houve prisão ou condução e, na busca e apreensão, não desfazem um cumprimento confirmado. Cada caso também recebe o tipo de mandado: prisão, busca e apreensão, internação de adolescente, medida protetiva, condução coercitiva ou intimação, reintegração de posse ou não especificado.

**Indicador e tela.** O indicador Mandados conta os cumpridos, com e sem condução. A tela mostra cumpridos, não cumpridos e a taxa de cumprimento (cumpridos ÷ tentativas), os sete desfechos (clicar filtra a relação) e a tabela por tipo, com cumpridos, tentativas e taxa. A evidência de cada caso informa desfecho, tipo e regra aplicada.

**Efeito na base local (contagem agregada, sem leitura de relatos).** 2025: de 151 para 157 mandados cumpridos; 2026: de 192 para 179. Ao instalar, o GTB reclassifica as ocorrências já salvas, com backup antes. A reprocessagem das ocorrências deixou de marcar MVI CAD e NEAC como desatualizados, o que provocava reprocessamentos e backups extras dessas bases.

**Validação.** Testes do backend e do frontend aprovados, com 14 casos sintéticos de desfecho e tipo; tela conferida no navegador com dados sintéticos. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.


## Som e notificação de ocorrência nova do CAD — 0.1.147

**Pedido.** Avisar com som e notificação quando chegar ocorrência nova no CAD ao vivo.

**Avisos.** No aplicativo local, em qualquer tela, cada ocorrência nova percebida pela leitura do CAD toca dois bipes curtos, gerados no próprio navegador, e abre uma notificação do Windows com hora, natureza, município e bairro (até três ocorrências e o total). Clicar na notificação abre a tela CAD ao vivo já na ocorrência. A primeira leitura após abrir o GTB ou ligar o tempo real não avisa o que já estava lá, e cada ocorrência avisa uma vez só. Na tela CAD ao vivo, os botões Som, Notificação e Testar aviso ligam e desligam cada aviso (a escolha fica guardada neste computador); a primeira vez pede a permissão de notificação ao navegador e, se ela estiver bloqueada, a tela explica como liberar. O som depende de um clique na página depois de abrir o GTB, exigência do navegador. Nada disso aparece no site online.

**Validação.** Testes do frontend (157) aprovados, com casos sintéticos de primeira leitura, aviso único e texto da notificação. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.


## Tela CAD ao vivo com detalhes das ocorrências — 0.1.146

**Pedido.** Clicar na faixa “CAD ao vivo” do dashboard e abrir uma tela com detalhes mais completos das ocorrências.

**Tela CAD ao vivo.** Nova tela no menu (Gestão operacional) e no selo da faixa do dashboard; clicar numa ocorrência da faixa abre a tela já com ela selecionada. Mostra a situação da leitura, a última e a próxima leitura, os totais de hoje (novas, em aberto e encerradas), o gráfico por hora, a distribuição por município, situação e natureza (clicar filtra), busca e filtros de só novas e só em aberto. Cada ocorrência abre um quadro com guarnição, status e tipo do despacho, unidade, natureza geral, tipificação no atendimento, solução, fechamento, tempo percorrido, endereço com número, complemento, ponto de referência, estabelecimento, ambiente, coordenadas, materiais informados (armas, drogas, veículos, objetos, animais), o texto para divulgação e a linha do tempo das mudanças de situação, despacho, solução, guarnição e fechamento percebidas entre as leituras. A conexão com o CAD (CPF, senha, token e intervalo) fica no fim da mesma tela.

**Privacidade.** A leitura continua sem solicitante, telefone, envolvidos, atendente, coordenador e matrículas; dos textos livres, só entra o texto para divulgação. Tudo fica na memória do aplicativo local e não entra na sincronização online. No site online, a tela informa que funciona só no aplicativo local.

**Validação.** Testes do frontend (155) e do backend aprovados, com caso sintético dos novos campos, do histórico e da exclusão de dados pessoais; tela conferida no navegador com dados sintéticos. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.


## Relação de locais do mapa com a precisão de cada MVI — 0.1.145

**Correção.** Na relação de locais abaixo do mapa, os MVI posicionados por aproximação apareciam como “Posição municipal” e “Sem coordenadas válidas na base”, embora já tivessem ponto no mapa. Agora cada um mostra “Aproximado pela rua”, “pelo bairro” ou “pelo centro do município” e tem o botão “Ampliar no mapa”. A faixa do CAD no dashboard e o mapa foram conferidos no navegador com dados sintéticos. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.


## Pontos de MVI no mapa e faixa do CAD no dashboard — 0.1.144

**Pedido.** No mapa criminal, marcar cada MVI no endereço respectivo e, sem endereço exato, por aproximação, mantendo os pontos no mapa. No dashboard, uma faixa de informação com as ocorrências do CAD em tempo real e a situação de cada uma.

**Mapa criminal.** Cada vítima de MVI CAD e MVI NEAC passa a ter ponto próprio. Com coordenada válida, o ponto fica no local exato (borda escura). Sem ela, o GTB usa a média das coordenadas já conhecidas na mesma rua do mesmo município, em qualquer camada e data; sem rua conhecida, a do mesmo bairro do fato; e, por último, o centro do município. Pontos aproximados têm borda tracejada, a precisão no popup e na relação de locais, e quem cai no mesmo lugar fica lado a lado em espiral, sem sobrepor. A posição é calculada sobre a base inteira e não muda com os filtros. O cálculo é feito no navegador: nenhum endereço vai a serviço de geocodificação. No NEAC, o bairro simples (que pode ser o domicílio da vítima) continua fora; só entra o bairro do fato. As demais ocorrências sem coordenada continuam no círculo municipal.

**Faixa do CAD no dashboard.** No aplicativo local, o dashboard abre com uma faixa que mostra a situação da leitura (ao vivo, lendo, aguardando login, fora do horário, desligada ou erro), o total de ocorrências de hoje, quantas são novas e, passando em letreiro, hora, natureza, município e bairro, situação e guarnição de cada ocorrência. A faixa usa a mesma leitura do painel “Ocorrências em tempo real” (aba Importações, autorização de 08/12/2026); o selo leva ao painel para logar no CAD. A rolagem para ao passar o mouse e fica estática para quem prefere menos movimento. Nada disso aparece no site online nem entra na sincronização.

**Validação.** Testes do frontend (153) e do backend (289) aprovados, com casos sintéticos de aproximação por rua, bairro e município e de estados da faixa. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.


## CAD em tempo real, mapa do menu e materiais apreendidos sincronizados — 0.1.143

**Pedido.** Entrar no CAD pelo GTB, acompanhar as ocorrências em tempo real e buscar os materiais apreendidos, sincronizando com a aba Materiais apreendidos. Autorização do usuário registrada no AGENTS.md em 08/12/2026.

**Ocorrências em tempo real.** Novo painel na aba Importações. Com a sessão do CAD aberta (CPF, senha e token, que não são salvos), o GTB relê as ocorrências de hoje do 10º BPM a cada 5, 10, 15, 30 ou 60 minutos (padrão: 10 minutos, só das 7h às 19h) e destaca as novas, com filtro por município, busca e contador no título da janela. A lista fica só na memória: não grava lote, não cria cópia de segurança a cada leitura, apaga o XLS temporário e não vai para o site online. Se a sessão expira, o painel pausa e pede novo login. Uma leitura que falha não derruba a sessão nem altera o andamento da importação.

**Mapa do menu.** O botão “Mapear menu do CAD” lê só os nomes e endereços das telas do menu (nenhum registro), destaca as ligadas a apreensões e permite escolher a grade de materiais apreendidos.

**Materiais apreendidos.** A aba ganhou a seção “Sincronização com o CAD” (aplicativo local). “Buscar no CAD” importa drogas e armas do período nas bases do GTB e, se escolhida no mapa, baixa a grade de materiais apreendidos, guardando só as colunas do bem e da ocorrência. O cruzamento com a planilha pelo número da ocorrência mostra o que está só no CAD, só na planilha e nas duas. A planilha continua somente leitura.

**Pendente.** Validar numa sessão oficial do CAD a leitura periódica, o mapeamento do menu e a grade de materiais apreendidos escolhida, que segue o padrão das grades de drogas e armas e informa o passo que divergir.

**Validação.** Testes sintéticos do painel ao vivo (novas só após a primeira leitura, troca de dia, horário e intervalo), do mapa do menu, da leitura da grade sem colunas pessoais, da consulta de drogas e armas apreendidas, dos endpoints e do cruzamento CAD × planilha; suítes completas do backend (289 testes) e do frontend (150 testes) aprovadas.
## Checagem IML: nomes com erro de digitação e publicação — 0.1.142

**Problema.** Na checagem do ano de 2026 (cópia temporária da base local, sessão oficial do CAD autorizada pelo usuário), vítimas do MVI CAD com nome digitado errado (letra trocada ou faltando, sobrenome diferente ou palavras em outra ordem) não eram encontradas no IML nem no NEAC. Uma tentativa só aparecia no NEAC com o nome em outra ordem, como homicídio no mesmo dia.

**Correção.** O cruzamento com o NEAC aceita nome aproximado (grafia ao menos 90% igual, inclusive com palavras em outra ordem, ou os dois primeiros nomes iguais com data a até 2 dias e idade informada), sempre no mesmo município e com a mesma idade quando as duas fontes a informam. O caso fica marcado como grafia diferente para conferência. A grafia do NEAC passa a ser pesquisada no IML quando o nome do CAD não traz cadáver compatível, e as entradas do IML com erro de digitação de até 10% também são comparadas. A nota mostra "no mesmo dia do fato" quando o óbito ocorre no dia da ocorrência.

**Resultado no ensaio.** Das 46 vítimas de 2026, 20 ficaram confirmadas nas três fontes (eram 16), 2 tentativas evoluíram para óbito (uma pelo IML 91 dias depois e outra pelo NEAC no mesmo dia), 4 óbitos do IML ainda não constam no NEAC, 4 MVI do NEAC não têm cadáver com o mesmo nome no IML e 1 tentativa tem cadáver de nome semelhante para conferência. Os óbitos do NEAC sem vítima no MVI CAD caíram de 9 para 4. Uma consulta que não respondeu a tempo fica pendente e volta à fila.

**Publicação.** A v0.1.141 foi enviada ao GitHub, mas o site não foi publicado porque a verificação de formatação do `main.tsx` falhou no GitHub Actions; ela não teve release. Esta versão inclui a formatação e publica site e instalador.

**Validação.** Testes sintéticos do cruzamento com nome aproximado (erro de digitação, ordem trocada, município ou idade diferentes recusados) aprovados, além das suítes completas do backend e do frontend no script de publicação.

## Checagem de óbitos MVI CAD × IML × NEAC e nota das tentativas que evoluíram — 0.1.141

**O que faz.** A nova aba **Checagem de óbitos (IML)** (menu Visão geral, somente no GTB local e para administradores) lista as vítimas de MVI e de tentativa de homicídio do MVI CAD no período escolhido. Com a sessão do CAD aberta (CPF, senha e token informados pelo usuário), o GTB abre a **Pesquisa de Pessoas Integrado** sem janela visível e, vítima por vítima, pesquisa o nome completo, abre a aba **PERICIA OFICIAL (IML)**, percorre todas as páginas da lista e abre o detalhe das entradas com o mesmo nome (mesmo primeiro nome) e data compatível, lendo código do óbito, tipo de entrada (cadáver ou lesão corporal), data e hora do óbito, idade, tipo da morte, mãe, pai e CPF. Quando o nome com acento não traz registro do IML, a pesquisa é repetida sem acentos. Homônimos com data fora da janela (30 dias para MVI, 180 para tentativas) ou idade divergente são descartados e listados.

**Sempre que aparecer homicídio ou tentativa.** Toda importação do MVI CAD pelo CAD executa a checagem IML logo em seguida, na mesma sessão, para as vítimas novas do período importado. A fila também traz de volta as tentativas sem óbito, a cada 3 dias por até 180 dias após o fato (podem evoluir para morte), e os MVI sem cadáver no IML, diariamente por 30 dias (o registro do IML pode atrasar). Óbito confirmado e identidade incerta não são consultados de novo; o botão da aba permite rechecar tudo.

**Cruzamento.** Cada vítima é cruzada com o NEAC (oficial) por nome, data do óbito, idade e município. As conclusões, da mais à menos urgente: tentativa que evoluiu para óbito; óbito no IML ausente no NEAC; MVI CAD sem óbito localizado no IML; MVI sem confirmação no IML nem no NEAC; identidade incerta; confirmado nas três fontes. A aba também mostra os óbitos do NEAC sem vítima compatível no MVI CAD. Nada muda no MVI automaticamente: a tentativa que evoluiu é incluída pelo botão **Confirmar como MVI**, que usa a revisão humana já existente com a referência do IML e do NEAC e a data do óbito.

**Nota para divulgação.** Quando há tentativas que evoluíram, a aba gera a **Nota informativa — evolução de tentativas de homicídio para óbito**: período, quantidade e a relação (ocorrência, data do fato, município, vítima, idade, data do óbito, dias após o fato, código do IML, NEAC e situação no MVI). As vítimas saem só com as iniciais por padrão. A nota pode ser copiada, impressa ou salva em PDF e enviada pelo WhatsApp; cada uso fica no registro de atividades.

**Privacidade.** Os resultados (com CPF e filiação de quem aparece no IML) ficam somente na base local, na tabela `cad_iml_checks`, que não entra na sincronização online. Cada checagem fica no registro de atividades.

**Validação.** Com autorização do usuário em 07/12/2026, a checagem rodou na sessão oficial do CAD sobre uma cópia temporária da base local: os MVI de outubro e novembro de 2026 foram confirmados no IML com data e idade (inclusive um nome comum com 345 entradas em 7 páginas), um MVI do NEAC não tem cadáver no IML com o mesmo nome e dois MVI com óbito no IML ainda não constam no NEAC. Testes sintéticos do backend (leitura do quadro do CAD, comparação de nomes, conclusões, cruzamento com o NEAC, execução da fila e permissões) e do frontend (nota, iniciais e escape do HTML) aprovados.

## MVI CAD automático validado na sessão oficial — 0.1.140

**Ensaio assistido.** Em 07/12/2026, com autorização do usuário, o login foi feito por ele numa janela visível e a automação percorreu a tela Pesquisar pessoas do CAD oficial com um período curto, importando num banco temporário. O ensaio mostrou dois ajustes: o formulário repete o botão **Filtrar** no topo e no rodapé, e a grade de envolvidos mostra **XLS** direto na barra (com Gerar PDF, WORD e CSV), sem o menu Exportação.

**Correção.** Filtrar repetido é aceito como Pesquisar já era, e a exportação clica em XLS quando ele está na barra, abrindo o menu Exportação só nas grades que o têm. Na segunda tentativa, todos os passos foram concluídos: datas, somente 10º BPM, Filtrar, todas as colunas, Aplicar, XLS, Baixar e importação do arquivo, com as linhas aceitas e uma em quarentena para revisão. O banco temporário, o arquivo baixado, o perfil do navegador e os registros do ensaio foram apagados em seguida.

**Validação.** Testes da automação CAD aprovados, incluindo a exportação com e sem o menu Exportação.

## Localidade da zona rural e unidade única no MVI CAD — 0.1.139

**Zona rural.** Cerca de um quarto das ocorrências e dos registros MVI CAD trazia apenas "ZONA RURAL" no bairro, o que juntava povoados distintos num único local. Quando o bairro é zona rural, o sistema procura a localidade no endereço, logradouro, complemento, ponto de referência e estabelecimento; depois nos textos do Quimera, do despachante, de divulgação, narrativa e relatos. Reconhece povoado, sítio, fazenda, assentamento, comunidade, vila, distrito, aldeia, agrovila, colônia e chácara, o nome do lugar escrito diretamente no endereço e, por último, a rodovia (AL/BR). O bairro passa a ser exibido como "Zona Rural – Povoado …" nos painéis, alertas, mapa e relatórios. Drogas e armas, que não têm endereço, usam a localidade da ocorrência de mesmo número; na base geral o número vem colado à data e é separado antes da comparação. Grafias do mesmo lugar no mesmo município (acentos, de/do, com ou sem o tipo, numeral romano) são unificadas pela forma mais frequente. Os dados originais, as chaves e as identidades dos registros não mudam; sem indicação, permanece "Zona Rural". O MVI NEAC não é alterado, porque seu bairro simples pode ser o domicílio da vítima.

**Conferência local (somente leitura, cópia apagada em seguida).** A localidade foi encontrada em 89% das ocorrências, 90% dos registros MVI CAD, 92% das drogas e 94% das armas em zona rural. O passo acrescenta cerca de 1,5 s ao cálculo dos painéis e relatórios nesta base.

**MVI CAD.** Na segunda execução oficial, o 10º BPM foi movido, mas a lista de unidades escolhidas continuou com outras unidades. A ação passa a identificar as listas pela posição (esquerda = disponíveis, direita = escolhidas), devolve à esquerda as unidades já escolhidas que não são o 10º BPM, nunca usa as setas de mover todas e, se ainda sobrar unidade, informa quais são e as setas vistas.

**Validação.** 271 testes do backend aprovados, incluindo 16 testes sintéticos de localidade rural e 62 da automação CAD. A confirmação do MVI CAD depende de nova execução na sessão oficial.

## MVI CAD: campo Unidade da tela Pesquisar pessoas — 0.1.138

**Problema.** Com o botão Filtrar reconhecido, a importação do MVI CAD avançou pelas datas e parou no filtro de unidade: "O filtro Unidade de Despacho não foi identificado; Não foi possível identificar as listas de Órgão". A tela Pesquisar pessoas não usa os rótulos Unidade de Despacho nem Órgão das outras grades.

**Correção.** Uma ação própria do MVI CAD procura o campo de unidade que oferece o 10º BPM, com o rótulo na mesma linha ou numa linha externa à tabela das listas, ou pelo nome técnico do campo. Aceita lista simples, lista de seleção múltipla, lista dupla com seta e caixas de seleção, além das grafias 10º, 10° e 10 BPM. Deixa somente o 10º BPM marcado e confere o resultado antes de filtrar. Se o campo não for encontrado ou houver mais de um candidato, a consulta para sem baixar dados, e a mensagem lista os rótulos de unidade e as listas com BPM vistos na tela (nomes de campos e unidades, sem registros).

**Validação.** 57 testes da automação CAD aprovados, incluindo 15 combinações sintéticas de layout e grafia e o teste da mensagem de diagnóstico. A confirmação final depende de nova execução na sessão oficial do CAD.

## MVI CAD: botão Filtrar da tela Pesquisar pessoas — 0.1.137

**Problema.** Na primeira execução no CAD oficial, a importação do MVI CAD parou com "O CAD não mostrou Pesquisa Avançada ou Pesquisar após a etapa anterior". A tela Pesquisar pessoas abre como formulário de filtro e o botão que executa a consulta é **Filtrar**, como no passo a passo manual.

**Correção.** Na base MVI CAD, a automação espera Filtrar, Pesquisa Avançada ou Pesquisar e clica no botão que a tela mostrar, depois de preencher as datas e o 10º BPM. As demais bases não mudam. Se um botão esperado não aparecer em qualquer etapa, a mensagem passa a listar os botões visíveis na tela (somente os rótulos, sem registros), para que o passo seja ajustado sem nova tentativa às cegas.

**Validação.** Testes com página sintética no navegador para o botão Filtrar, teste da ordem dos passos do MVI CAD (datas, unidade e Filtrar) e teste da mensagem com os botões visíveis. A confirmação final depende de nova execução na sessão oficial do CAD.

## Tela de Importações reorganizada e MVI CAD igual à exportação manual — 0.1.136

**Nova tela de Importações.** A tela foi reorganizada para o uso diário:

- **Situação das bases**, no topo: um cartão por base com a data da última importação, "Atualizado hoje", "Em dia" ou o aviso de dias sem atualizar a partir de 15 dias.
- **Importar do CAD**, em destaque logo abaixo: bases em cartões clicáveis com "Marcar todas", atalhos de período (últimos 7 dias, mês atual e mês anterior), datas e acesso lado a lado, resumo do que será baixado ao lado do botão e as quatro etapas visíveis (bases e período, acesso ao CAD, consulta e download, importação). As bases escolhidas ficam lembradas para a próxima vez.
- **Importar arquivo**: área para arrastar o arquivo ou clicar, base de destino reconhecida pelo nome do arquivo exportado (grades do CAD de ocorrências, drogas, armas e pessoas, e planilha CVLI do NEAC), conferência automática assim que o arquivo é escolhido e um único botão "Importar em <base>". O escopo parcial ou completo virou uma escolha em dois botões.
- Auditoria das importações ao lado do arquivo manual e restauração por indicador no fim da tela.


**O que mudou.** A opção **MVI CAD (envolvidos)** da tela Importar bases do CAD passou a repetir os passos da exportação manual informados pelo usuário: abre **Pesquisar pessoas** (grade `cad_grid_tb_ocor_despc_envl_envolvidos_pesquisa`, a mesma dos arquivos importados à mão), escolhe o intervalo de datas, seleciona a unidade **10º BPM**, pesquisa, marca **todas as colunas**, aplica, exporta em **XLS**, baixa e importa como MVI CAD.

**Filtro de tipificação removido.** A versão 0.1.130 marcava só as tipificações de MVI antes de pesquisar e interrompia a consulta quando não encontrava esse filtro. A exportação manual não usa esse filtro: o arquivo traz pessoas de todas as naturezas e as regras do GTB separam as vítimas de MVI na importação. Na base local, o arquivo manual tinha 16.443 pessoas, das quais 58 entram no indicador; as demais ficam fora com o motivo registrado (não é vítima, natureza fora da regra ou óbito a confirmar no relato). A automação continua interrompendo a consulta se não encontrar o filtro de unidade, para não baixar pessoas de outras unidades.

**Validação.** Testes da automação com páginas sintéticas (ordem dos passos, ausência do filtro de tipificação, unidade obrigatória, colunas nos dois layouts e importação), testes do frontend para o reconhecimento da base pelo nome do arquivo, os atalhos de período, as etapas do CAD e a situação das bases, e ensaio da tela em navegador com base sintética isolada (atalho de período, base lembrada, arquivo reconhecido como Drogas, conferência automática e importação concluída). A primeira execução na sessão oficial do CAD confirma os controles reais da tela.

## Navegação direta para a área clicada — 0.1.135

**O que mudou.** Ao clicar em um item do menu ou em um cartão de indicador do painel, o GTB passa a abrir direto na área do indicador. Por exemplo, Drogas abre na análise de drogas e TCO na análise de TCO. Antes, a tela abria no início, com os filtros de ano e município, e era preciso rolar até a análise. Os filtros continuam acima da área: basta rolar para cima para alterá-los.

**Detalhes.** Enquanto os gráficos acima terminam de carregar e empurram a área para baixo, o GTB reposiciona a tela por até 1 segundo, e para assim que o usuário rola, toca, clica ou digita. Boletim semanal e Metas e tendências abrem na Central de inteligência. Telas sem área própria (como Importações e Meu perfil) abrem no início do conteúdo.

**Validação.** Testes do frontend para a navegação direta (área do indicador, início do conteúdo quando não há área, nova tentativa durante o carregamento e interrupção quando o usuário rola ou faz outra navegação), verificação de tipos e Prettier.

## Drogas: filtro por tipo de ocorrência — 0.1.134

**O que mudou.** A análise de drogas ganhou o filtro "Tipo de ocorrência computado", com uma caixa de marcação para cada tipo encontrado (por exemplo NORMAL (COP), TCO, FLAGRANTE, CUMPRIMENTO DE MANDADO JUDICIAL, FEITO APENAS O BOLETIM DE OCORRÊNCIA, BOC). Com todos marcados, tudo entra no cálculo, como antes. Ao desmarcar um tipo, os registros, o peso, os rankings e a relação passam a considerar só os tipos marcados. A análise mostra o ranking "Tipo de ocorrência · registros", a relação ganhou a coluna "Ocorrência" e o relatório de drogas registra os tipos escolhidos.

**De onde vem o tipo.** A planilha de drogas não traz o tipo de procedimento. Ele vem da coluna "Tipo do Despacho no Geral" da base de ocorrências, ligada pela coluna "Boletim" da planilha de drogas, que corresponde aos 7 primeiros dígitos do "Nº Ocorrência" no CAD. Na base local, os 784 registros de drogas encontraram a ocorrência correspondente, todos com a mesma data e nenhum número ambíguo. Sem a base de ocorrências importada, os registros aparecem como "Ocorrência não encontrada"; ocorrência sem tipo aparece como "Sem tipo informado"; se o mesmo número apontar para tipos diferentes, o registro fica como "Tipo divergente". O peso continua contando só a linha do titular.

**Online e demonstração.** O filtro também funciona na consulta online após a próxima sincronização, porque o tipo passa a acompanhar cada registro de drogas.

**Validação.** Testes do backend com ocorrências e drogas sintéticas (ligação pelo boletim, filtro com um ou vários tipos, combinação com o tipo de droga, relação filtrada, base de ocorrências ausente e parâmetro repetido na API), testes do frontend para a demonstração e o relatório, ruff, verificação de tipos e Prettier. Na base real local, a análise completa respondeu em cerca de 1 segundo.

## Explicação dos alertas e análise do boletim — 0.1.133

Etapa 5 da frente de IA local. **Frente de IA concluída: etapas 1 a 5 de 5, 100% concluída e 0% restante.**

**Por que este alerta?** Cada alerta da Central de inteligência tem um botão que abre a explicação calculada pelo GTB, sem IA: compara a janela do alerta com a média das 12 janelas anteriores e mostra o que mais subiu em cada recorte — municípios (alerta do batalhão), bairros (alerta de município) ou ruas (alerta de bairro), naturezas, dias da semana, faixas do dia e marcadores dos relatos. Entram itens com 2 ou mais registros agora e pelo menos 1 acima da média. Quando nada se destaca, a tela informa que o aumento está espalhado. No aplicativo local, fora da demonstração e com o Ollama ativo, o botão "Explicar em texto (IA)" redige um parágrafo a partir desses números.

**Análise do boletim semanal.** O boletim ganhou o campo "Análise do boletim", que entra no PDF e na mensagem de WhatsApp quando preenchido. "Gerar resumo automático" monta a análise por regras (aumentos, quedas, indicadores sem variação, município e faixa de horário com mais crimes e alertas), com cada número junto do seu indicador. Com a IA local disponível, "Reescrever o resumo em texto corrido (IA)" transforma esse resumo em parágrafo. O texto pode ser editado antes de imprimir ou enviar.

**Proteções.** A IA recebe apenas números agregados já calculados, nunca relatos ou nomes. O rascunho é descartado se trouxer qualquer número que não esteja nos fatos, e o prompt proíbe apontar causas, suspeitos ou juntar recortes diferentes (por exemplo, "à noite na sexta-feira" quando dia e horário foram contados em separado). No teste com o qwen3.5:4b, a análise gerada a partir da tabela completa do boletim passou na conferência de números, mas atribuiu números ao indicador errado; por isso a IA passou a reescrever só o resumo automático, que deu texto correto. Em computador sem placa de vídeo, cada rascunho leva de 1 a 5 minutos.

**Validação.** Testes do backend para o rascunho (números inventados, tipo inválido, fatos longos demais, rota aberta a usuários logados e bloqueada na demonstração), testes do frontend para a explicação dos alertas, o resumo do boletim e a inclusão da análise no PDF e na mensagem, ruff, verificação de tipos, Prettier e teste com o modelo real sobre dados sintéticos.

## Casos parecidos e séries por modo de agir — 0.1.132

Etapa 4 da frente de IA local. **Etapas 1, 2, 3 e 4 de 5 concluídas: 80% da frente concluída e 20% restante** (rascunhos de relatório e explicação de alertas).

**Indexação local.** O painel "Casos parecidos e séries", em Soluções IA (somente administrador, no aplicativo local e fora da demonstração), transforma os relatos de ocorrências, MVI CAD e MVI NEAC em vetores com um modelo de embeddings do Ollama (recomendado: `ollama pull bge-m3`, cerca de 1,2 GB, multilíngue). O texto indexado é a natureza mais os primeiros 2.000 caracteres do relato; relatos com menos de 30 caracteres ficam de fora. A indexação roda em lotes de 8, salva a cada lote, pode ser interrompida e retomada, e só processa registros novos ou alterados: quando um registro é reimportado com outro conteúdo, o vetor antigo é descartado. Sem placa de vídeo, o bge-m3 indexa cerca de 4 relatos por segundo. Os vetores ficam só no banco local e não entram na sincronização online.

**Busca pelo modo de agir.** O analista descreve o caso com as próprias palavras ("dupla em motocicleta aborda vítima a pé e leva o celular") e recebe os 10 registros mais parecidos, com filtros de base, município e período. Em cada resultado, "Ver casos parecidos com este" usa o próprio relato como ponto de partida. A semelhança aparece em faixas (muito parecido a partir de 85%, parecido a partir de 70%) e serve para indicar onde olhar; a confirmação é sempre a leitura dos relatos.

**Possíveis séries de CVP.** Agrupa três ou mais CVP do mesmo município com relatos parecidos acima da exigência escolhida (75%, 80% ou 85%) e até 30 dias entre um caso e o próximo, nos últimos 30, 90, 180 ou 365 dias. Em teste com o bge-m3 e relatos sintéticos, relatos com o mesmo modo de agir ficaram entre 91% e 93%, e crimes diferentes, entre 53% e 73%; por isso a exigência padrão é 80%.

**Validação.** 232 testes do backend (7 novos para indexação, retomada, descarte de vetor antigo, filtros, séries, falha do Ollama e permissões das rotas `/ai/similar/*`, que exigem administrador e ficam bloqueadas na demonstração), 128 testes do frontend, ruff, verificação de tipos e teste de ponta a ponta com o bge-m3 real sobre dados sintéticos.

## Stiven: continuações, mais sinônimos e IA local opcional — 0.1.131

Etapa 3 da frente de IA local. **Etapas 1, 2 e 3 de 5 concluídas: 60% da frente concluída e 40% restante** (busca de casos parecidos e rascunhos de relatório).

**Continuações.** O Stiven agora entende perguntas que continuam a anterior, como "e em Igaci?", "e no mês anterior?" ou "agora só tentativas". Ele herda indicador, município, período e comparação da pergunta anterior e troca só o que foi dito. "Mês anterior" volta um mês civil, e "ano anterior", um ano civil. Isso é feito por regras, sem IA, e a resposta é imediata.

**Mais sinônimos.** As regras passaram a reconhecer assalto, arrombamento, matar, mortos, executado, latrocínio, feminicídio, briga de casal, companheiro, paredão, foragido, tráfico, revólver e pistola, entre outros. A resposta mostra o que foi entendido (indicador, município, período, comparação e tipo de pergunta) para o analista conferir.

**IA local opcional.** Quando as regras não identificam o indicador, o Stiven pode pedir ao Ollama que interprete a pergunta. O modelo só devolve parâmetros validados (indicador da lista, município do 10º BPM, datas válidas). O que as regras reconheceram explicitamente prevalece, e o cálculo continua sendo o das regras. Há também o botão **Reescrever em texto corrido (IA)**, que descarta a reescrita se ela trouxer qualquer número ausente da resposta calculada. A opção vem **desligada** e fica disponível para todos os perfis só no aplicativo local, nunca na consulta online nem na demonstração.

**Limite de hardware medido.** No computador do administrador (7,4 GB de RAM, sem placa de vídeo, com VS Code e navegador abertos), restavam 0,6 GB livres. O modelo `qwen3.5:4b` ficou quase todo fora da memória e respondeu a 1,4 token por segundo, levando de 1 a 5 minutos por pergunta e errando parte das interpretações. Por isso o ganho principal desta versão está nas regras e nas continuações. A janela de contexto do Ollama caiu de 8.192 para 4.096 tokens, reduzindo a memória reservada, inclusive na leitura de relatos. Para usar a IA com fluidez, o recomendado é um computador com 16 GB de RAM ou placa de vídeo, ou fechar outros programas durante o uso. Testes cobrem a validação da interpretação, a recusa de valores fora da lista, a reescrita sem números novos, as continuações, a prioridade das regras e os novos sinônimos. Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## MVI CAD pela importação automática do CAD — 0.1.130

A tela **Importar bases do CAD** ganhou a opção **MVI CAD (envolvidos)**. Ela abre a grade de envolvidos do CAD (`cad_grid_tb_ocor_despc_envl_envolvidos_pesquisa`), a mesma de onde saiu o arquivo de MVI CAD importado à mão em 25/11/2026. A automação preenche o intervalo de datas, restringe ao 10º BPM (pela Unidade de Despacho ou, se a grade usar outro formato, por Órgão e Unidade), marca somente as tipificações de homicídio, feminicídio, latrocínio e lesão corporal seguida de morte, incluindo tentativas e excluindo culposos e trânsito, seleciona todas as colunas, baixa o XLS e importa como MVI CAD. Como essa grade traz pessoas de todas as naturezas, a consulta **para com aviso** se não encontrar o filtro de tipificação ou de unidade, ou se o filtro já tiver opções fora de MVI, em vez de baixar envolvidos sem relação com MVI. Autores que vierem no arquivo continuam fora do indicador, como na importação manual.

Os nomes exatos dos filtros dessa grade ainda não foram conferidos na tela oficial: a primeira execução é o teste real. Se o CAD mostrar outro rótulo, a mensagem de erro indica qual filtro faltou. Testes cobrem o fluxo com os dois formatos de unidade, a interrupção sem filtro de unidade, a seleção só de MVI em lista dupla e em lista única, a recusa com filtro ausente ou com opções estranhas e os dois layouts de colunas. Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Drogas contam somente para o titular da ocorrência — 0.1.129

O CAD repete a mesma droga para cada guarnição envolvida na ocorrência, com a coluna "Titular ou Apoio na ocorrência?". A importação automática já marcava o filtro Titular no CAD, mas o adaptador aceitava linhas de apoio, por exemplo de uma planilha exportada sem esse filtro. Nesse caso, o peso e a quantidade de apreensões eram somados uma vez por guarnição. Agora a linha de apoio (AP ou Apoio) fica fora do indicador, com o motivo "Registro de apoio: drogas contam somente para o titular da ocorrência" na auditoria, e o cálculo do peso a ignora em todas as telas, relatórios e na consulta online. Uma migração única retira do indicador as linhas de apoio já gravadas. A base local conferida em 03/12/2026 (784 linhas, todas de titular) não muda de valor. Testes sintéticos cobrem titular, apoio e a migração da base antiga.

## Motor de IA local com Ollama — 0.1.129

Início da frente de IA local, planejada em cinco etapas: (1) base de integração com o Ollama, (2) classificação de relatos, (3) Stiven com IA, (4) busca de casos parecidos e séries por embeddings e (5) rascunhos de relatório e explicação de alertas. **Etapas 1 e 2 concluídas: 40% da frente concluída e 60% restante.**

**Base (etapa 1).** O pacote `gtb.ai` conversa com o Ollama apenas por endereço de loopback (`http://127.0.0.1:11434`, ajustável por `GTB_OLLAMA_HOST`), ignora o proxy do sistema e recusa qualquer outro endereço, para que nenhum relato saia do computador. O custo continua R$ 0. As respostas usam JSON com esquema fixo, temperatura 0 e semente fixa. A tela sugere automaticamente o maior modelo instalado que caiba com folga na memória (até 6 GB) e permite escolher outro. Sem o Ollama, o GTB funciona como antes, com as regras atuais.

**Classificação de relatos (etapa 2).** O novo painel **Motor de IA local**, em Soluções IA (somente administrador, no aplicativo local e fora da demonstração), lê em segundo plano os relatos de MVI CAD e NEAC elegíveis que não trazem o meio empregado em coluna própria. A leitura é salva caso a caso, pode ser interrompida e retomada, e o sistema não se atualiza sozinho enquanto ela roda. Quando a IA concorda com as regras, nada muda. Quando discorda, o caso entra na fila **Conferir divergências**, com as duas respostas, a confiança, o trecho citado e o relato. Se o trecho citado não existir no relato, a confiança cai para no máximo 30% e o caso recebe um aviso. **A sugestão da IA nunca altera indicador sozinha.** Só a confirmação do analista grava o meio, que passa a valer na análise MVI, na lista de registros, na Central de inteligência e na sincronização online. A decisão vale apenas para a versão conferida do registro: se a base for reimportada com o registro alterado, o caso volta para a IA e para a conferência.

Teste real nesta máquina (sem placa de vídeo, 7 GB de RAM) com 8 relatos sintéticos: `qwen3.5:4b` acertou 8 de 8, contra 5 de 8 das regras atuais, em cerca de 25 a 30 segundos por relato; `qwen2.5:1.5b` acertou 5 de 8, com erros de alta confiança, e não é recomendado. As regras atuais erraram "pauladas", "facadas" e "socos e chutes" (formas no plural ou sem termo previsto). Testes automatizados cobrem endereço somente local, Ollama ausente, citação inventada, fila só com divergências, decisão humana alterando e reabertura restaurando o indicador, e permissões das rotas `/ai/`. Implementação funcional do sistema: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Janela que recarregava sem parar após atualizar — 0.1.128

Depois da instalação automática da 0.1.127, a janela do GTB passou a recarregar a cada poucos segundos. O atualizador era iniciado pelo próprio GTB e herdava as variáveis internas do PyInstaller (`_PYI_*`). Ao reiniciar, o GTB novo reaproveitava a pasta temporária da versão antiga e servia a interface anterior; a página via que a versão instalada era mais nova que a sua, recarregava e recebia de novo a interface antiga.

Agora o GTB inicia o atualizador e o download antecipado sem essas variáveis e com `PYINSTALLER_RESET_ENVIRONMENT=1`, e o atualizador as remove antes de reabrir o GTB, que passa a extrair a versão nova numa pasta própria. Como proteção extra, se a página já recarregou pedindo a versão instalada e continua antiga, ela para de recarregar e mostra o aviso para fechar e abrir o GTB. Testes cobrem o ambiente limpo do atualizador e a detecção do laço. Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Atualizador que não trava — 0.1.127

No computador do administrador, um atualizador iniciado às 09:18 de 03/12/2026 ficou mais de duas horas com o download em 0 bytes. Ele segurava o bloqueio de "uma atualização por vez", e por isso todas as tentativas seguintes, inclusive a abertura pelo atalho, eram ignoradas sem aviso. O limite de 60 segundos sem dados dependia do cancelamento do .NET Framework, que pode ser ignorado em etapas como resolução de nome, proxy e TLS.

Agora cada etapa do download (conexão, início do arquivo e cada bloco de dados) tem o tempo máximo imposto pelo próprio atualizador: se não houver resposta, a conexão é abandonada e uma nova é aberta, retomando a parte já baixada. O atualizador também tem um prazo total de 45 minutos. Além disso, o GTB encerra qualquer atualizador ou download antecipado que passe de 60 minutos, liberando o bloqueio para uma nova tentativa. Testes cobrem servidor que aceita a conexão e nunca responde e o encerramento do atualizador preso. Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Atualização mais rápida — 0.1.126

Até a 0.1.125, uma versão nova levava de 30 minutos a horas para chegar aos computadores: o aplicativo consultava a publicação a cada 15 minutos, exigia 10 minutos seguidos sem nenhum movimento do mouse ou tecla (num computador usado o dia todo, isso podia não acontecer) e só então começava a baixar os 79 MB do instalador.

Agora o aplicativo consulta a cada 5 minutos e, ao encontrar versão nova, **baixa e confere o instalador em segundo plano** enquanto o sistema é usado (`-DownloadOnly` do atualizador, com retomada do download). A instalação acontece depois de **3 minutos sem uso**, levando cerca de um minuto, porque o arquivo já está pronto. Se a versão ficar pendente por mais de **2 horas** por uso contínuo, 1 minuto sem uso basta, e o aviso fica destacado em vermelho. **Qualquer usuário** pode clicar em **Instalar agora** no aviso de versão; a instalação continua esperando o fim de importações e da sessão do CAD. Se o administrador iniciar a atualização durante o download antecipado, o download é interrompido e a instalação retoma a parte já baixada. A consulta online recarrega com a versão nova após 3 minutos sem uso, em vez de 10. Uma nova tentativa após falha ocorre em 10 minutos, em vez de 30.

Os computadores com a 0.1.125 ainda recebem esta versão pelo método anterior; as próximas já usam o novo. Testes cobrem o download antecipado único, o prazo máximo, o pedido de instalação respeitando importações e CAD, a recusa fora do aplicativo instalado e a leitura do andamento do download. Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Central de inteligência, metas, boletim semanal e painel para TV — 0.1.125

Nova tela **Central de inteligência** (menu Inteligência), também aberta pelos itens **Metas e tendências**, **Boletim semanal** e **Painel para TV**. Os cálculos usam um novo conjunto de fatos (`/insights/dataset`) com data, hora informada, município, bairro, rua sem número, coordenadas, classificação e marcadores derivados do relato. Nomes, documentos, números de ocorrência e o texto dos relatos não entram nesse conjunto. A hora nunca é deduzida de uma data sem horário. Tudo funciona igual no aplicativo local, na consulta online (a cópia sincronizada passa a incluir os fatos) e na demonstração sintética.

- **Alertas.** Cada indicador criminal é comparado, no batalhão, em cada município e em cada bairro, com as 12 janelas anteriores de mesmo tamanho (7, 14 ou 28 dias). O alerta exige pelo menos 3 registros, 1,5 vez a média e 2 desvios acima dela (3 desvios = alta); o desvio nunca é menor que o esperado para contagens pequenas. Os três alertas mais fortes aparecem também no Dashboard criminal.
- **Dia × hora.** Quadro de 7 dias × 24 horas por indicador e período, com as faixas de 4 horas mais críticas para orientar a escala. Registros sem hora ficam fora do quadro e são informados.
- **Pontos quentes.** Bairros, ruas ou áreas de ~550 m com mais registros no período, comparados com o período anterior de mesmo tamanho, com os locais que mais aqueceram e esfriaram.
- **Possíveis séries.** Reúne 3 ou mais casos do mesmo indicador no mesmo bairro ou área, com horários próximos (até 4 horas) e intervalo curto entre eles, e mostra os marcadores em comum. É um indício para análise, não uma conclusão.
- **Leitura dos relatos.** Marcadores explícitos procurados no relato e no meio empregado: arma de fogo, arma branca, motocicleta, automóvel, residência, via pública, comércio, celular, dois ou mais autores e embriaguez.
- **Tendência e metas.** Projeção do ano pelo ritmo atual corrigido pela sazonalidade do ano anterior, com faixa provável de 95% e tabela mensal. O administrador define, no aplicativo local, metas em percentual sobre o ano anterior (negativas para reduzir crimes, positivas para aumentar ações) por indicador e município; o status compara a projeção com a meta (no rumo, atenção ou fora da meta). As metas ficam no banco local e são exibidas na consulta online.
- **Policiamento × crime.** Compara a parcela de crimes (CVP, tentativas e MVI CAD) com a parcela de atendimentos das guarnições da escala, por município ou faixa de 4 horas. Atendimento depende do acionamento e não mede patrulhamento preventivo.
- **Boletim semanal.** A última semana fechada (segunda a domingo) fica pronta a cada segunda-feira, com indicadores da semana, semana anterior e média de 4 semanas, municípios e bairros com mais crimes, faixa de maior incidência e alertas. Sai em PDF ou em mensagem para WhatsApp com emojis, sem dados pessoais; a geração entra na auditoria de relatórios do aplicativo local.
- **Painel para TV.** Tela cheia para a sala de situação, alternando a cada 15 segundos os acumulados do ano, os alertas e os municípios e horários mais críticos dos últimos 30 dias; atualiza a cada 5 minutos e fecha com Esc.

**Assistente.** O Stiven passou a interpretar perguntas em português por indicador, município, mês, ano, semana, "últimos N dias", comparação com o período anterior ou o ano passado, e perguntas de onde, quando, alertas, séries e projeção, sempre calculando no próprio computador.

**Materiais apreendidos.** Nova lista de providências para os itens ainda apreendidos cujo processo consta como arquivado, julgado ou devolvido no ESAJ: pendente, ofício enviado, restituído, destinado ou não se aplica, com observação. A situação fica somente no banco local do GTB (`seized_followups`), não vai para a consulta online e a planilha de controle continua sem qualquer alteração.

Testes com dados sintéticos cobrem a ausência de dados pessoais no novo conjunto, a hora não imputada, os marcadores, a validação de metas e providências, os alertas (inclusive cidades fora do batalhão e registros inelegíveis), o quadro dia × hora, os pontos quentes, as séries, a projeção, as metas, o policiamento × crime, o boletim e o assistente. As telas foram conferidas no navegador com a demonstração sintética. A conferência com bases operacionais depende do uso no aplicativo local. Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Caminhos do arquivo de sistemas antigos na documentação — 0.1.124

A pasta `D:\Projetos` foi organizada para separar o GTB 2.0 dos sistemas anteriores. O GTB 2.0 continua em `D:\Projetos\analise-criminal-gtb-v2`. O repositório legado `PROJETO TAVARES` e as cópias de recuperação `ARQUIVO-DADOS-LEGADO-2026-11-09` passaram para `D:\Projetos\_ARQUIVO-SISTEMAS-ANTIGOS`, sem alteração de conteúdo, e as cópias de trabalho já integradas à `main` foram removidas. `FIRESTORE_REGRAS.md` e `PLANO_MIGRACAO.md` agora indicam os novos caminhos. Não houve mudança no aplicativo. Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Relatório completo de materiais apreendidos, senha mínima de 6 caracteres e cache do atualizador — 0.1.123

**Relatório.** O PDF de materiais apreendidos foi refeito como relatório completo em A4 paisagem: capa institucional com os números principais; visão executiva com seis indicadores (itens, apreendidos, devolvidos, média e mediana de dias em depósito, item mais antigo e processos encerrados com bem apreendido) e leituras automáticas em texto; painel gráfico por categoria, comarca, situação, entradas no depósito por mês (18 meses), município do fato, andamento no ESAJ e tipicidade; página de pontos de atenção com os itens ainda apreendidos cujo processo consta como arquivado, julgado ou devolvido no ESAJ (candidatos a restituição ou destinação) e os itens há mais tempo em depósito; uma seção por depósito com indicadores, gráfico de categorias e a relação completa ordenada pelo tempo em depósito; e metodologia com campos de assinatura. As páginas são numeradas no rodapé. A planilha Excel ganhou as abas Resumo, Indicadores e Pontos de atenção, além de todos os itens e uma aba por depósito. Com os dados reais, o relatório apontou 129 itens apreendidos com processo encerrado no ESAJ.

**Senhas.** O mínimo para novas contas, senhas temporárias e trocas de senha passou de 12 para 6 caracteres, mantendo a exigência de letra maiúscula, letra minúscula e caractere especial, o bloqueio temporário após cinco tentativas e o limite de 256 caracteres. Senhas atuais continuam válidas.

**Atualizador.** Na instalação da 0.1.122, o Windows PowerShell recebeu de cache o redirecionamento de `releases/latest` e leu o manifesto da 0.1.121, concluindo que não havia versão nova. A consulta do manifesto passa a usar um parâmetro único por chamada e o cabeçalho `no-cache`, no atualizador do Windows e na verificação automática; a consulta real ao GitHub passou a identificar a 0.1.122. Aplicativos com a 0.1.121 ou a 0.1.122 ainda podem demorar a enxergar a versão nova até o cache do Windows expirar; a partir da 0.1.123 a consulta não depende do cache.

Testes cobrem os indicadores do relatório, a identificação de processo encerrado com bem apreendido, as seções do PDF, o relatório sem itens e a nova regra de senha (5 caracteres recusados, 6 aceitos). O PDF foi gerado e conferido com os dados reais. Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Materiais apreendidos no dashboard e filtro por comarca — 0.1.122

O **Dashboard criminal** passa a ter o bloco **Materiais apreendidos · 10º BPM**, com os cartões Geral, Depósito 10º BPM · CISP Palmeira e Depósito GCM Palmeira dos Índios (apreendidos, devolvidos e total) e o gráfico de apreendidos por comarca. Cada cartão e o botão do bloco abrem a aba completa. O bloco usa a mesma leitura somente de consulta da planilha que a aba, sem baixá-la duas vezes.

Na aba, há o filtro **Comarca** e o gráfico **Por comarca** no mini dashboard; a relação ganhou a coluna Comarca. No **Gerar relatório dos materiais apreendidos**, além dos depósitos e da situação, é possível marcar as comarcas (todas marcadas por padrão, com atalho para marcar ou desmarcar todas). O PDF e a planilha Excel trazem a coluna Comarca, e a seleção de comarcas aparece no cabeçalho e na memória do relatório.

Testes com planilha sintética cobrem o filtro por comarca, a seleção do relatório por comarca, inclusive sem nenhuma comarca marcada, e a coluna Comarca. A tela foi conferida no navegador com dados fictícios. Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Consulta de versão sem o limite da API do GitHub — 0.1.121

Na instalação da 0.1.120, o atualizador recebeu “403 Proibido”: a API do GitHub aceita só 60 consultas por hora por conexão sem login, e o limite se esgotou. Cada aplicativo instalado consulta a cada 15 minutos; vários computadores na mesma conexão do batalhão esgotariam o limite e atrasariam as atualizações.

Cada release passa a levar o arquivo `gtb2-atualizacao.json`, com versão, nome, tamanho e SHA-256 do instalador. O atualizador do Windows e a verificação automática do programa leem esse manifesto pelo endereço de download do GitHub (`releases/latest/download/`), que não tem o limite da API. A API fica apenas como alternativa para releases sem manifesto. Um manifesto com nome, tamanho ou SHA-256 inválidos é recusado antes do download, e o instalador continua conferido por tamanho e SHA-256. O publicador anexa o manifesto depois do instalador e, ao ser executado sem mudanças, anexa o manifesto que faltar na release atual.

A 0.1.121 ainda é encontrada pelos aplicativos anteriores por meio da API; as versões seguintes usam o manifesto. Testes com servidor local sintético cobrem o manifesto válido sem consulta à API, a release sem manifesto e o manifesto inválido, no atualizador do Windows e na verificação automática. Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Materiais apreendidos do 10º BPM — 0.1.120

Nova aba **Materiais apreendidos 10º BPM** (Gestão operacional), com endereço próprio para compartilhar: `…/analise-criminal-gtb-v2/#materiais-apreendidos`. Quem abre o link precisa entrar com a conta do GTB. A aba lê ao vivo a planilha de controle de materiais apreendidos (aba PLAN DADOS COMPLETOS do Google Sheets) somente para consulta: o sistema nunca grava na planilha e não copia os dados para o Git, o GitHub Pages ou o Firestore. Autor, CPF, RG, telefone, endereço e peticionador são descartados durante a leitura e não aparecem na tela, nos relatórios nem no cache.

A tela traz os cartões Geral, Depósito 10º BPM · CISP Palmeira e Depósito GCM Palmeira dos Índios, com apreendidos e devolvidos. Ao clicar em um cartão, o recorte é filtrado por aquele depósito. O mini dashboard mostra registros, apreendidos, devolvidos, a média de dias em depósito e o item apreendido mais antigo, além de gráficos por depósito, categoria, entradas por mês, tempo em depósito, município do fato e andamento no ESAJ. Há filtros por depósito, situação, categoria, município e busca por ocorrência, processo ou bem, e uma relação paginada.

O botão **Gerar relatório dos materiais apreendidos** permite escolher os depósitos e a situação (apreendidos e/ou devolvidos) e gerar PDF ou planilha Excel, com Nº do processo (ESAJ), data da ocorrência, Nº da ocorrência, categoria, bem apreendido, depósito, situação, andamento, data de depósito e dias em depósito. No aplicativo local, a geração fica registrada na auditoria de relatórios. A demonstração pública usa somente itens fictícios. Se a planilha deixar de estar compartilhada pelo link, a aba informa que a leitura não é possível.

Testes com planilha sintética cobrem a leitura de CSV com aspas e quebras de linha, o descarte das colunas pessoais, datas inválidas, a classificação dos depósitos, os filtros, a seleção do relatório, as séries do dashboard, o escape de HTML no PDF e a planilha sem compartilhamento. A leitura da planilha real conferiu 659 itens: 372 na CISP Palmeira, 286 na GCM Palmeira e 1 na CISP Maribondo. Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Retomada da publicação do instalador — 0.1.119

A versão 0.1.118 chegou ao site, mas a release com o instalador não foi criada porque o publicador foi interrompido depois do envio ao GitHub. Como o aplicativo instalado só se atualiza pela release, os computadores ficaram na 0.1.116 sem aviso de versão nova. A release 0.1.118 foi criada manualmente em 27/11/2026, com o instalador gerado para aquele commit.

Agora, quando não há mudanças novas, o `publicar-atualizacao.ps1` verifica se a versão atual tem release. Se não tiver, e o último commit for a publicação dessa versão, o script aguarda o GitHub Actions, confirma a versão no site e cria a release com o instalador de `dist`. Antes de publicar, confere se o instalador declara a mesma versão. Sem o instalador ou com outro commit no topo, o script para e informa o motivo. A release passa a apontar explicitamente para o commit publicado. Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Download da atualização com retomada — 0.1.118

Na instalação da 0.1.116, o servidor de downloads do GitHub oscilou entre 2 KB/s e 1,6 MB/s enquanto o restante da internet funcionava normalmente. O atualizador tinha prazo fixo de 5 minutos para os 79 MB e recomeçava do zero a cada tentativa; por isso falhou duas vezes, como já havia ocorrido com a 0.1.108 e a 0.1.113.

Agora o download continua de onde parou (cabeçalho `Range`), na mesma tentativa e nas seguintes, aproveitando a parte já baixada. O prazo fixo deu lugar a um limite de 1 minuto sem receber dados, com até 5 retomadas seguidas sem avanço por tentativa. Se o servidor não aceitar a retomada, o download recomeça do início. O instalador continua conferido por tamanho e SHA-256 antes de instalar, e um arquivo completo com SHA-256 divergente é descartado. Apenas um atualizador roda por vez: uma segunda chamada é ignorada sem alterar o andamento da primeira. Downloads parciais de versões antigas são removidos. Na interface, a espera pela atualização iniciada pelo administrador passou de 10 para 60 minutos.

Testes com servidor local sintético cobrem conexão derrubada no meio do download, download travado sem fechar a conexão, servidor sem suporte a retomada e segunda chamada simultânea. Um teste real baixou e conferiu o instalador 0.1.116 do GitHub em pasta temporária. A versão 0.1.117 não foi publicada: no GitHub Actions, o PowerShell do Windows chamado a partir do ambiente do PowerShell 7 não encontrou o comando `Get-FileHash`. O cálculo do SHA-256 passou a usar diretamente o .NET, sem depender desse comando. A própria 0.1.118 ainda é baixada pelo atualizador anterior; as versões seguintes já usam a retomada. Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Atualização e reinício automáticos sem uso — 0.1.116

O aplicativo local instalado passa a se atualizar sozinho. A cada 15 minutos, o próprio programa consulta a release estável mais recente no GitHub, considerando apenas versões com instalador publicado. Quando há versão nova, ele aguarda **10 minutos sem uso**, sem importação, sem sessão CAD em execução e sem outra atualização em andamento, e então instala e reinicia com o mesmo atualizador do botão “Atualizar agora”, que confere tamanho e SHA-256. Isso funciona com qualquer conta logada e também com a janela fechada.

Contam como uso os movimentos do mouse, cliques, teclas e rolagem na interface (informados ao programa no máximo uma vez por minuto), além de importações e consultas ao CAD. O aviso de versão mostra quanto falta para a instalação automática. Durante o reinício, a página mostra o andamento e recarrega sozinha na mesma tela com a versão nova. Na consulta online, a página recarrega com a versão nova após 10 minutos sem uso. Se a rede falhar, nova consulta ocorre no ciclo seguinte; se a instalação falhar, nova tentativa ocorre após 30 minutos. A espera anterior de 90 segundos, que exigia administrador com a janela aberta, foi substituída por esse mecanismo.

Testes automatizados cobrem a espera por ociosidade, o bloqueio durante importação ou CAD, versões iguais ou anteriores, a falha de rede e a nova tentativa após falha de instalação. A consulta real ao GitHub identificou a release 0.1.115. Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Telas próprias no menu e abertura com o sistema ocupado — 0.1.115

**Navegação.** Cada item do menu lateral abre uma tela própria com somente o seu conteúdo, já no início dele, logo abaixo do cabeçalho. Antes, todas as áreas ficavam numa única página longa e o menu apenas rolava até a seção. O painel inicial reúne o dashboard, os cartões de indicadores e a disponibilidade das bases; cada indicador, o mapa, os relatórios, os municípios, a tabela geral, o assistente, as importações e as áreas de administração têm tela separada. Os filtros de ano e município aparecem nas telas de análise e ficam ocultos em importações e administração. O botão Voltar do navegador e os endereços com `#` continuam levando à tela correspondente. A navegação foi conferida no navegador com a demonstração de dados fictícios.

**Atalho.** Ao abrir o atalho com o GTB já aberto e o computador ocupado, o inicializador podia exibir “O sistema não respondeu em 120 segundos”, embora o sistema estivesse funcionando. A verificação esperava só 1 segundo pela resposta da instância aberta; sem resposta, iniciava um segundo executável e continuava aguardando. Agora o atalho espera até 5 segundos, reconhece a instância aberta pela porta local 8000 e reabre a interface. Quando o segundo executável encontra a instância e encerra normalmente, isso deixa de ser tratado como falha, sem abrir duas janelas. A mensagem de erro permanece apenas quando nenhum GTB está aberto. A verificação de sintaxe e os casos de instância respondendo e instância ocupada foram testados no Windows. Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Mapa, auditoria de relatórios e manutenção — 0.1.114

**Mapa criminal.** Os pontos com coordenadas válidas podem ser filtrados pelo indicador original e ampliados até o nível de rua, pelo mapa ou pela relação de locais. A imagem de satélite é uma camada do próprio mapa (botão **Satélite** ou no popup do ponto), sem abrir serviço externo com a coordenada do fato; as camadas base recebem somente a área visível. **Imprimir ou salvar PDF** gera o mapa com o resumo dos filtros aplicados.

**Visão Executiva.** Quando uma fonte está há 15 dias ou mais sem importação, o cartão do indicador mostra “base desatualizada há N dias”.

**Auditoria de relatórios.** O aplicativo local registra quem gerou, imprimiu ou exportou relatórios, CSV, XLSX, mensagens de WhatsApp e o mapa, com o recorte usado. O administrador consulta o registro na Central de Acesso. Os eventos ficam no banco local de contas, não são sincronizados online e se limitam aos 5.000 mais recentes.

**Segurança.** As permissões de administrador e de escrita passaram das listas de caminhos do middleware para cada rota, e um teste falha se uma rota sob prefixo restrito não declarar a permissão. O login informa quando a conta está bloqueada temporariamente após cinco tentativas. As regras do Firestore e um risco de escrita de analistas em bases históricas foram documentados em [FIRESTORE_REGRAS.md](FIRESTORE_REGRAS.md); a regra proposta não foi publicada.

**Manutenção.** O `store.py` foi dividido em módulos por área (`store_schema`, `store_reviews`, `store_imports`, `store_analysis`, `store_records`), sem mudar a interface pública. `main.tsx` e `CrimeMap.tsx` passaram a ter formatação automática (Prettier). O GitHub Actions executa ruff, pytest em Windows, verificação de formato e vitest antes de publicar o site. As pastas temporárias de testes foram removidas e passaram a ser ignoradas.

Implementação funcional: **100% concluída**; validação operacional: **90% concluída, 10% restante**.

## Desempenho da abertura e dos relatórios — 0.1.113

As análises, comparativos, municípios, tabela geral e auditoria de importações passam a consultar seus dados ao entrar na área correspondente. A abertura prioriza o resumo do painel. A geração de relatórios registra tempos locais de consulta e montagem no painel Performance do navegador, sem dados operacionais nas marcas. A projeção local dos relatórios é reaproveitada enquanto a assinatura dos registros e lotes não muda e é recalculada após importações. Testes sintéticos verificam a invalidação do cache. Implementação funcional: **100% concluída** no escopo validado; validação operacional: **90% concluída, 10% restante** para paridade oficial e operação em duas máquinas. A medição de ganho em bases operacionais ainda depende de ensaio autorizado. Firebase Spark permanece sem custos.

## Perfil de pessoas e relatórios por indicador — 0.1.112

Os indicadores do GTB 2.0 apresentam, sob consulta, sexo e faixa etária das pessoas envolvidas quando a base contém campos estruturados. O vínculo informado separa vítimas, autores e outros envolvidos; campos sem vínculo ficam identificados sem atribuição à vítima. O sistema não deduz sexo pelo nome ou relato. Os relatórios individuais e consolidados incluem o perfil e cada seção de indicador oferece acesso direto à geração do seu relatório. Implementação funcional: **100% concluída** no escopo validado; validação operacional: **90% concluída, 10% restante** para paridade oficial e operação em duas máquinas. O Firebase Spark permanece sem custos.

## Importação MVI NEAC e publicação automática — 0.1.111

O relatório MDX NEAC também pode vir sem a coluna Ano. A data completa na célula anterior ao cabeçalho Data agora define o ano do fato; o campo Dia isolado não vira data de 1899/1900. A atualização reprocessa os registros NEAC já salvos com backup e transação, reconcilia as duas variantes de colunas de bairro e preserva o histórico. No ensaio com uma cópia do banco local, o painel, a análise, a série mensal e os relatórios foram conferidos para 2025 e 2026. A planilha de 17/11/2026 resultou em 48 vítimas elegíveis em 2025 e 29 em 2026. O publicador do GTB 2.0 identifica alterações, incrementa a versão, valida, gera o instalador e confirma site e release. Implementação funcional: **100% concluída** no escopo validado; validação operacional: **90% concluída, 10% restante** para paridade oficial e operação em duas máquinas.

## Importação CAD e andamento da atualização — 0.1.110

Após a pesquisa automática, o CAD pode exibir a grade de resultados em outra aba ou em uma janela interna. A automação agora procura os controles nessas páginas, usa a grade encontrada para configurar Colunas e exportar, e converte as coordenadas da seleção de colunas para a janela do navegador. O teste usa apenas páginas sintéticas. O instalador local informa o percentual real de bytes recebidos na janela de abertura e no aviso dentro do GTB; o SHA-256 é calculado durante o download, evitando outra leitura integral do arquivo. As etapas sem percentual mensurável continuam com indicador de atividade. Implementação funcional: **100% concluída** no escopo validado; validação operacional: **90% concluída, 10% restante** para conferir o CAD oficial e operar em duas máquinas.

## Correção da pesquisa de Drogas no CAD — 0.1.109

A captura da importação alternativa de Drogas mostrou a falha “O CAD não mostrou Pesquisa Avançada após a etapa anterior.” A automação exigia esse texto exato antes de preencher o período. Agora reconhece “Pesquisa Avançada” ou “Pesquisar”, inclusive quando o nome acessível vem de `aria-label` ou `title`, e aciona o controle encontrado depois de confirmar o intervalo, a Unidade de Despacho 10º BPM e Titular. O mesmo ajuste vale para Armas. Testes sintéticos cobrem as duas variantes e a importação de Drogas até a gravação do XLS. A confirmação na sessão oficial do CAD ainda depende de nova tentativa pelo operador. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante para conferência oficial das bases e operação em duas máquinas.

## Atualização com o sistema aberto — 0.1.107

O administrador pode iniciar a atualização pelo aviso de nova versão enquanto o aplicativo local está aberto. A atualização também inicia automaticamente após 90 segundos sem interação com o sistema. A interface acompanha verificação, download, instalação e reinício, e recarrega a nova versão após a API responder. A API recusa a atualização durante importação ou sessão CAD ativa, impede novas operações de dados durante o processo e executa o instalador em processo separado. O pacote continua sendo validado por tamanho e SHA-256. A primeira passagem de 0.1.106 para 0.1.107 ainda depende da abertura pelo atalho ou da instalação manual, pois a versão anterior não possui o comando de atualização em execução. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante para conferência oficial das bases e operação em duas máquinas.

## Correção do filtro de Armas no CAD — 0.1.106

A captura da importação real de Armas mostrou a falha “O filtro Unidade de Despacho não foi identificado.” A identificação anterior exigia rótulo idêntico ao usado na grade de Drogas. A automação agora aceita variações como dois-pontos e texto adicional, localiza a linha que contém a opção 10º BPM e, se o rótulo estiver em outra linha, usa o nome técnico do campo. A seleção continua restrita ao filtro Unidade Despacho, sem mudar outro filtro de Unidade. Testes com páginas sintéticas verificam as duas estruturas e o fluxo de Armas; a nova versão ainda precisa de uma execução completa na sessão oficial do CAD. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante para conferência oficial das bases e operação em duas máquinas.

## Status da atualização na abertura — 0.1.105

Ao abrir o GTB local, uma janela informa a verificação de versão, o download, a conferência SHA-256, a instalação e a abertura do sistema. O atualizador continua em segundo plano enquanto a janela responde normalmente; se a rede ou a instalação falhar, mostra a falha e abre a versão já instalada. A janela não apresenta percentual inventado: usa indicador de atividade para etapas cuja duração depende da rede ou do instalador. A primeira atualização a partir de uma versão anterior ainda usa o lançador antigo; a janela passa a aparecer nas aberturas posteriores à instalação da 0.1.105. A sequência de estados, a falha de atualização, os acentos no PowerShell do Windows e a instalação isolada do script de status foram verificados. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante para conferência oficial das bases e operação em duas máquinas.

## Importação alternativa de Armas no CAD — 0.1.104

A área de importações local agora oferece Armas junto de Ocorrências e Drogas. Para Armas, abre a grade oficial indicada pelo operador, filtra Unidade Despacho em 10º BPM e a Data da Ocorrência pelo intervalo informado, executa Pesquisa Avançada, move todas as colunas disponíveis à direita, aplica a seleção e exporta em XLS. O arquivo é validado e importado na base `armas`, com histórico, backup e sincronização da base processada. Testes sintéticos verificam o roteamento, os controles de colunas e a chamada de importação; a execução completa na sessão oficial do CAD ainda precisa de conferência operacional. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante para conferência oficial das bases e operação em duas máquinas.

## Consulta CAD em segundo plano e importação mais rápida — 0.1.103

O Chrome ou Edge usado para consultar o CAD agora roda sem janela visível, com o token informado na própria tela do GTB. A planilha baixada é validada durante a importação, evitando uma segunda leitura integral. O hash do arquivo também é consultado antes da leitura; quando o mesmo XLS já foi importado com o mesmo adaptador, o lote é reconhecido de imediato. A importação CAD continua recusando arquivos sem registros válidos. A geração do XLS e a resposta do portal oficial não têm tempo controlado pelo GTB. Os testes usam somente dados e páginas sintéticas; o fluxo completo no portal CAD ainda requer conferência operacional. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante para conferência oficial das bases e operação em duas máquinas.

## Correção da instalação com executável aberto — 0.1.102

Uma instalação real da 0.1.101 exibiu erro ao gravar `GTB2-Local.exe`: o instalador de 32 bits consultava processos de 64 bits por uma propriedade que vinha vazia. O encerramento e o atualizador agora usam o caminho do processo obtido pelo Windows CIM, inclusive quando chamados pelo PowerShell de 32 bits. O instalador grava o novo executável em arquivo temporário, substitui o anterior somente após liberá-lo e restaura a versão anterior caso a troca falhe. O marcador de versão só é escrito depois da substituição. A instalação em andamento foi recuperada após encerrar a instância antiga e escolher Repetir; a API e o arquivo instalado confirmaram 0.1.101. A instalação e reinstalação isoladas de 0.1.102 passaram, preservando um arquivo de controle; com o executável bloqueado, o instalador retornou erro, preservou o executável e manteve o marcador anterior. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante para conferência oficial das bases e operação em duas máquinas.

## Instalador menor e atualização automática — 0.1.101

O pacote Windows deixa de incluir Polars, uma biblioteca que não é importada pelo aplicativo. O instalador caiu de 132.369.095 para 79.378.319 bytes (40% menor). A instalação encerra as instâncias locais do executável e espera a liberação do arquivo antes de substituí-lo; em caso de falha, informa o problema. A partir desta versão, o atalho consulta a versão estável mais recente no GitHub quando o aplicativo está fechado, baixa o instalador, confere tamanho e SHA-256 publicados pela API de Releases e instala silenciosamente antes de abrir a interface. Se a rede estiver indisponível, a versão instalada continua abrindo e a tentativa ocorre na próxima abertura. O banco, contas e backups permanecem fora da pasta do programa. Para computadores na versão 0.1.100, esta versão precisa ser instalada uma vez; as atualizações seguintes passam a ser automáticas. A instalação e reinstalação silenciosas passaram em diretório isolado e preservaram um arquivo de controle, sem tocar as bases em uso. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante para conferência oficial das bases e operação em duas máquinas.

## Contas locais e retirada do aplicativo anterior — 0.1.100

A Central de Acesso local lista contas ativas e revogadas. O administrador pode alterar perfil, revogar sessões e redefinir uma senha temporária com troca obrigatória; novas senhas exigem 12 caracteres, sem impedir o login das contas existentes. A Central de Acesso online permite revisar e revogar perfis Firebase e enviar e-mail de recuperação para o titular definir nova senha. O aplicativo anterior saiu do fluxo de acesso; o Firebase Spark existente permanece necessário. As cópias de recuperação locais foram preservadas antes da tentativa de remoção da pasta antiga. Para instalações adicionais, recomenda-se um computador importador e consulta online autenticada nos demais; escrita simultânea exige protocolo de conflito e ensaio próprio. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante para conferência oficial das bases e operação em duas máquinas. Veja [contas e várias máquinas](CONTAS-E-MULTIPLAS-MAQUINAS.md).

## Relógio com segundos — 0.1.99

A faixa da saudação exibe a hora de Alagoas com horas, minutos e segundos em um cartão compacto, com ícone de relógio e números alinhados para leitura estável. O valor atualiza a cada segundo e quando a aba volta a ficar visível; no celular, o ícone se recolhe para preservar espaço.

## Organização do cabeçalho — 0.1.98

O brasão do 10º BPM fica centralizado na barra superior em telas largas. O nome da página permanece à esquerda e o ambiente, a versão e a conta ficam agrupados à direita. A hora de Alagoas passa para a faixa da saudação, junto à data, e continua atualizando automaticamente. Em telas pequenas, o brasão fica ao lado do menu para manter o título legível.

## Relógio na barra superior — 0.1.97

O cabeçalho compartilhado pelo site e pelo aplicativo local mostra a hora de Alagoas em formato de 24 horas. O relógio atualiza automaticamente, inclusive quando a aba volta a ficar visível, e permanece à vista em telas pequenas.

## Evolução de tentativas para MVI CAD — 0.1.96

A revisão local do MVI CAD agora oferece uma fila específica para tentativas de homicídio, feminicídio e latrocínio, inclusive quando a linha importada não contém relato. Relatos que mencionam morte permanecem em outra fila. Possíveis pares do NEAC, encontrados por nome completo, município, ano e data próxima, aparecem apenas como pistas de conferência; não alteram nenhum indicador. O administrador lê o relato e consulta a documentação oficial, registra a referência da confirmação e pode informar a data do óbito. Uma tentativa só entra na contagem CAD após confirmação humana com referência; descarte e reabertura permanecem auditáveis. A referência fica apenas no banco local, integra os pontos de restauração por fonte e não é enviada ao site. Testes sintéticos confirmam a exigência de evidência, a preservação do NEAC e a reversão da contagem ao reabrir. A conferência operacional caso a caso e a paridade oficial entre as fontes continuam pendentes. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Filtro Titular na importação alternativa de Drogas — 0.1.95

A tela oficial do CAD mostra duas listas para “Titular ou Apoio na ocorrência?”. O assistente agora reconhece a lista da direita, aceita quando apenas Titular já está nela e, quando necessário, move somente Titular da lista da esquerda. A seleção é conferida antes da pesquisa para impedir a inclusão de Apoio. O teste com uma grade sintética baseada na captura enviada passou para os dois estados. A execução automática completa no CAD ainda precisa de conferência operacional. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Mapa, conferência do MVI CAD e aviso de atualização — 0.1.94

O mapa usa coordenadas declaradas nas bases MVI CAD, MVI NEAC e Ocorrências, incluindo CVP, e mostra a rua quando ela está identificada. Endereços sem coordenadas aparecem numa fila local para o administrador conferir e informar latitude e longitude; o sistema valida a proximidade com o município e sincroniza somente a posição processada. Não há geocodificação externa nem envio de endereços a serviços de busca. Registros ainda sem ponto ficam no centro municipal, com indicação explícita de precisão. Relatos do MVI CAD que mencionam óbito ou homicídio sem confirmação estruturada entram na fila local de revisão; o administrador pode ler o texto, confirmar, descartar ou reabrir. Somente a confirmação humana acrescenta o caso à contagem CAD, preservando o NEAC independente. Cada cartão de indicador explica sua regra de cálculo e sugere uma ação quando a variação é desfavorável. Um indicador fixo na tela verifica a versão publicada a cada 30 segundos e ao voltar à aba: informa quando está atualizado, avisa sobre versão nova e oferece atualização da página online ou download do instalador local. O build gera o arquivo de versão e falha se frontend e backend divergirem. Implementação funcional: 100% concluída no escopo validado; validação operacional: 90% concluída e 10% restante.

## Recuperação de importações por base — 0.1.92

A área de importações do GTB 2.0 local mostra os pontos automáticos criados antes de cada lote da base selecionada. O administrador pode restaurar um ponto mediante confirmação escrita. A restauração altera somente a fonte escolhida, recalcula seus indicadores e preserva as demais bases. Antes de restaurar, o sistema guarda uma nova cópia de segurança, também disponível na interface para desfazer a operação. Os arquivos ficam no computador de origem, sem custo adicional nem publicação de dados reais. Testes sintéticos confirmam recuperação, isolamento de outra fonte e desfazimento. Implementação funcional: 100% concluída; validação operacional: 90% concluída e 10% restante.

## Acesso online e gestão de contas — 0.1.91

A entrada do GTB 2.0 ocupa toda a janela e adapta o conteúdo ao celular. O administrador pode entrar com e-mail ou com o login Tavares; os demais usuários entram com e-mail para preservar a privacidade do vínculo entre apelido e endereço. A Central de Acesso online lista contas autorizadas e permite alterar nome, posto e perfil ou revogar acesso. E-mail e senha continuam sob autenticação do Firebase. A interface usa as permissões já existentes no Firestore, sem ativar serviços pagos. Compilação e testes sintéticos validam o fluxo; a edição em uma conta administrativa real ainda requer conferência operacional. Implementação funcional: 100% concluída; validação operacional: 90% concluída e 10% restante.

## Unidade de Despacho na consulta de Drogas — 0.1.90

A página oficial de Drogas chama o filtro de `Unidade Despacho`, sem a palavra `de`. A automação agora reconhece esse rótulo e usa o botão do CAD que move somente a opção selecionada. Na sessão oficial, a lista de destino ficou com apenas `10º BPM`. Um teste sintético verifica o rótulo, o botão e a exclusão das outras unidades. A execução automática completa da importação ainda requer conferência operacional. Implementação funcional: 100% concluída; validação operacional: 90% concluída e 10% restante.

## Intervalo de datas da consulta de Drogas — 0.1.89

O filtro oficial de Data da Ocorrência na consulta de Drogas apresenta doze campos: dia, mês, ano, hora, minuto e segundo no início e no fim. O assistente aceitava somente dez campos e interrompia a busca antes de aplicar o período. Agora reconhece os dois formatos, confere os limites dos campos e preenche o intervalo completo de 00:00:00 a 23:59:59. A sessão oficial confirmou os valores no formulário; testes sintéticos cobrem ambos os formatos. A execução automática completa da importação ainda requer conferência operacional. Implementação funcional: 100% concluída; validação operacional: 90% concluída e 10% restante.

## Colunas da consulta de Drogas — 0.1.88

A grade oficial de Drogas usa as listas `sc_ui_fldsel_available` e `sc_ui_fldsel_selected`. A automação agora move cada coluna entre essas listas com tempo suficiente para o CAD confirmar o arraste. Na sessão oficial, a busca chegou aos resultados, as 11 colunas restantes foram movidas, Aplicar funcionou e o CAD gerou o XLS. Uma planilha de Drogas já baixada foi validada e importada em banco local de teste, com 748 linhas aceitas e nenhuma em quarentena. Os testes automatizados usam uma grade sintética com a mesma estrutura e verificam a seleção e a confirmação. A execução automática completa na sessão oficial ainda depende de novo acesso do operador. Implementação funcional: 100% concluída; validação operacional: 90% concluída e 10% restante.

## Seleção das bases CAD e retomada da sessão — 0.1.87

A alternativa de importação local permite marcar Ocorrências, Drogas ou ambas. Cada grade consulta o intervalo escolhido, aplica os filtros do 10º BPM, seleciona todas as colunas e importa seu XLS na base correspondente. O perfil local do navegador CAD preserva a sessão entre aberturas; quando o CAD exige novo token ou login, o operador o informa novamente. A última conta fica preenchida, enquanto senhas não são gravadas pelo GTB. A consulta online mostra onde a importação está disponível, mas não acessa o CAD do computador. Testes sintéticos cobrem a seleção, a sequência e o roteamento das bases; a execução oficial ainda depende de acesso do operador. Implementação funcional: 100% concluída; validação operacional: 90% concluída e 10% restante.

## Relato MVI CAD e busca pela rua — 0.1.86

O CAD pode classificar um homicídio consumado quando o despacho ou o campo de óbito está vazio ou genérico e o relato traz morte violenta afirmativa da vítima. Óbito explicitamente negado, envolvimento que não seja vítima, tentativa, morte incerta, acidente, suicídio e intervenção policial continuam excluídos. A reavaliação das versões CAD já importadas preserva o conteúdo original, cria backup antes de qualquer alteração derivada e identifica a classificação por relato para revisão. No mapa, coordenadas importadas só viram pontos quando ficam até 35 km do centro do município; sem ponto válido, o operador pode pedir busca da rua. O geocodificador recebe apenas rua sem número e município, respeita intervalo entre requisições e guarda o resultado aproximado no navegador. Quando não localiza a rua, permanece o centro municipal. Dados processados seguem exclusivamente na área autenticada. Implementação funcional: 100% concluída; validação operacional: 90% concluída e 10% restante para conferência oficial das bases.

## Envio em lotes menores — 0.1.85

Um envio da base processada maior que 8 MB expirou durante a escrita de um lote de 12 blocos. O envio agora usa no máximo três blocos de 400 KB por requisição e até 90 segundos para a operação de gravação; o manifesto online continua sendo trocado apenas após todos os blocos. O limite total de 20 MB e o plano Firebase Spark permanecem. Implementação funcional: 100% concluída; validação operacional: 90% concluída e 10% restante para conferência oficial das bases.

## Sincronização de bases maiores — 0.1.84

A base CAD local ultrapassou o limite operacional anterior de 8 MB na cópia processada. O envio agora grava blocos de até 400 KB em lotes menores que o limite de requisição do Firestore e só troca o manifesto online após todos estarem salvos. Se houver falha, a versão online anterior permanece consultável e os blocos novos são removidos quando possível. O limite operacional total é de 20 MB, com até 50 blocos, sem ativar cobrança ou alterar o plano Spark. Implementação funcional: 100% concluída; validação operacional: 90% concluída e 10% restante para conferência oficial das bases.

## MVI CAD no mapa criminal — 0.1.83

O mapa ganhou camada independente de MVI CAD. A projeção autenticada inclui endereço, bairro e coordenadas fornecidos na importação, sem nome da vítima ou número da ocorrência. Coordenadas válidas em Alagoas aparecem em pontos dourados, na lista de locais e no calor; os demais registros exibem o endereço disponível e posição aproximada no centro do município. O sistema não consulta geocodificadores externos e não inventa pontos precisos. Os filtros de ano, município, natureza e camada também se aplicam aos registros CAD. MVI CAD e MVI NEAC continuam fontes separadas e podem descrever o mesmo fato. Implementação funcional: 100% concluída; validação operacional: 90% concluída e 10% restante para conferência oficial das bases.

## Mapa criminal municipal — 0.1.82

Um novo mapa na área MVI NEAC, com atalho no dashboard e item no menu, mostra os registros processados por município. Camadas independentes distinguem MVI NEAC, CVP, tentativas de homicídio, violência doméstica e demais ocorrências; filtros de data, município e natureza, mapa de calor e ranking territorial atualizam a leitura. O recorte começa no ano atual até a última importação. Uma projeção exploratória de 30 dias usa a taxa observada nos últimos 90 dias somente quando existem pelo menos 12 registros em 180 dias e histórico no período anterior; a tendência compara os dois blocos de 90 dias. A tela informa o cálculo e não afirma prever casos individuais. Os círculos e o calor usam os centros dos municípios, porque a projeção autenticada não contém coordenadas dos fatos; bairros e endereços não são enviados a serviços externos. O mapa usa os arquivos locais Leaflet e Leaflet.heat já presentes no sistema e mostra crédito OpenStreetMap nas ruas quando há conexão. Implementação funcional: 100% concluída; validação operacional: 90% concluída e 10% restante para conferência oficial das bases.

## Período padrão e variação dos indicadores — 0.1.81

O painel abre no ano atual e limita seus totais à data da última importação concluída quando ela pertence a esse ano. O recorte aparece no dashboard. Os comparativos abrem com dois períodos equivalentes, de 1º de janeiro à data da última importação da fonte no ano selecionado, e o mesmo intervalo do ano anterior. Filtros próprios de ano também começam no ano atual. Sob cada indicador, a variação usa esse intervalo equivalente e mostra verde para movimento favorável, vermelho para desfavorável e tom neutro quando falta base comparável. Queda de indicadores criminais é favorável; aumento de apreensões e ações operacionais é favorável. Fontes permanecem separadas. Implementação funcional: 100% concluída; validação operacional: 90% concluída e 10% restante para conferência oficial das bases.

## Dashboard criminal e entrada do sistema — 0.1.80

A área inicial indicada na captura foi substituída por um dashboard criminal com recorte selecionado, ocorrências e MVI CAD/NEAC em cartões separados, além de atalhos para indicadores e análises. Os números vêm do resumo já calculado pelo sistema; ausência de base aparece como valor indisponível. A ressalva sobre a validação oficial permanece visível no painel. A tela de login e a abertura do sistema receberam animação discreta, respeitando a preferência por movimento reduzido. Implementação funcional: 100% concluída; validação operacional: 90% concluída e 10% restante para conferência oficial das bases.

## Espera de arquivos grandes do CAD — 0.1.79

A tentativa de importar o primeiro semestre de 2025 terminou com a mensagem de que o download não apareceu. O assistente aguardava somente dois minutos depois de pedir o XLS. Agora aguarda até 15 minutos, informa a cada minuto o tempo decorrido e mantém o cancelamento disponível. Se o prazo acabar, distingue entre o CAD não ter liberado o botão e o navegador não ter recebido o arquivo após o clique. A alteração não substitui nem apaga registros existentes. Implementação funcional: 100% concluída; validação operacional: 90% concluída, 10% restante para conferência oficial das bases.

## Exportação XLS no CAD — 0.1.78

A captura da tela oficial mostrou "Arquivo gerado com sucesso" e o botão "Baixar" visível, enquanto o assistente local informava que não o encontrara. O fluxo anterior verificava apenas os controles da página principal e passava a observar downloads depois dessa busca. A automação agora observa o download antes de selecionar XLS e procura "Baixar" também em abas e quadros do CAD, aceitando tanto o download iniciado diretamente quanto o iniciado pelo botão. Testes sintéticos cobrem os dois caminhos; a confirmação com uma consulta real ainda depende da próxima execução pelo usuário. Implementação funcional: 100% concluída; validação operacional: 90% concluída, 10% restante para conferência oficial das bases.

## Data inválida na importação CAD — 0.1.77

A captura da falha mostrou o período de 01/01/2025 a 31/06/2025. O último dia informado não existe em junho; o campo de data não gerava valor válido, e o botão "Consultar e importar" permanecia desativado sem explicar o motivo. A tela agora mantém o botão disponível quando não há consulta em andamento e exibe uma mensagem específica para data inexistente, data ausente ou intervalo invertido. O CPF e a senha digitados não são apagados quando a data precisa ser corrigida. Implementação funcional: 100% concluída; validação operacional: 90% concluída, 10% restante para conferência oficial das bases.

## Cancelamento e sessão CAD; emojis WhatsApp — 0.1.76

A consulta CAD pode ser cancelada antes da gravação no banco, inclusive enquanto aguarda o navegador ou o download. Após conclusão, cancelamento ou erro recuperável, a mesma janela autenticada permanece disponível para outro intervalo, sem novo CPF, senha ou token. O usuário pode encerrar a sessão; se o CAD redirecionar ao login, o sistema informa a expiração e solicita nova autenticação. A sessão pertence ao perfil local que a abriu, existe apenas na memória do processo e termina ao sair da conta ou fechar o aplicativo. Durante a gravação transacional do lote, o cancelamento informa que é necessário aguardar sua conclusão. O resumo MVI NEAC para WhatsApp usa emojis de um único caractere e separadores simples para evitar quadradinhos em aplicativos com suporte limitado. Implementação funcional: 100% concluída; validação operacional: 90% concluída, 10% restante para conferência oficial das bases.

## Mensagem MVI NEAC para WhatsApp — 0.1.75

A mensagem para WhatsApp ganhou seções curtas com emojis Unicode explícitos, cabeçalho, panorama, comparativo anual, meses lado a lado, municípios, classificações e fonte. A Central mostra a mensagem em uma prévia visual que renderiza negrito e emojis; o botão de compartilhamento usa o link de mensagem pronta documentado pelo WhatsApp e o botão de cópia preserva o texto completo, com um método alternativo para navegadores sem API de área de transferência. Um teste no navegador confirmou emojis visíveis, presentes no parâmetro do link e no texto copiado. A implementação funcional permanece 100% concluída; a validação operacional permanece 90% concluída e 10% restante para conferência oficial das bases.

## Comparativo MVI NEAC no informe e no WhatsApp — 0.1.74

O PDF do Comando e o resumo para WhatsApp apresentam as vítimas elegíveis NEAC do ano selecionado e do mesmo período do ano anterior, com datas de corte explícitas, diferença absoluta e variação percentual quando existe base anterior. Uma tabela mostra cada mês dos dois anos lado a lado, inclusive meses sem registro. A data exibida é a última importação da planilha NEAC, separada das atualizações das demais fontes; bases online anteriores sem esse metadado mostram que a data não está informada. O resumo para WhatsApp usa emojis nas seções e continua sem nomes de vítimas ou números de ocorrência. Os totais CAD não entram nessa comparação. A implementação funcional permanece 100% concluída; a validação operacional permanece 90% concluída e 10% restante para conferência oficial das bases.

## Geração individual de relatórios — 0.1.73

A Central de Relatórios abre sem consultar o conjunto completo de dados. O clique em um modelo gera sua prévia e inicia a consulta somente se os dados ainda não estiverem disponíveis; o resumo CSV consulta os dados ao ser solicitado. Uma importação invalida o cache e fecha prévias antigas para que a geração seguinte use os dados atualizados. O carregamento mostra o relatório em andamento. A implementação funcional permanece 100% concluída; a validação operacional permanece 90% concluída e 10% restante para conferência oficial das bases.

## Informe MVI NEAC para o Comando — 0.1.72

A Central de Relatórios gera um informe MVI NEAC com síntese para o Comando, evolução mensal, distribuição por município, classificações, perfil, cobertura de horários, relação auditável e memória da fonte. O botão de impressão permite salvar o documento em PDF. A mesma prévia oferece um texto agregado para WhatsApp, com link de compartilhamento e opção de copiar, sem nomes de vítimas nem números de ocorrência. O recorte respeita os filtros do relatório e usa exclusivamente vítimas elegíveis NEAC; CAD não é somado. A implementação funcional permanece 100% concluída; a validação operacional permanece 90% concluída e 10% restante para conferência oficial das bases.

## Central de Acesso e saudação — 0.1.71

A administração local ganhou a Central de Acesso, mantendo os perfis Administrador, Analista e Consulta. Novas senhas podem ter 8 a 256 caracteres e devem incluir letra maiúscula, letra minúscula e caractere especial; as contas antigas continuam válidas, pois a verificação de login usa a hash já armazenada. A entrada e a área principal mostram Bom dia, Boa tarde ou Boa noite conforme o relógio local, junto à data. A implementação funcional permanece 100% concluída; a validação operacional permanece 90% concluída e 10% restante para as conferências oficiais das bases.

## Carregamento dos relatórios sob demanda — 0.1.70

A Central de Relatórios e seu conjunto completo de dados são carregados somente quando a área é aberta pelo menu ou pelo botão da própria seção. O relatório detalhado do painel e os relatórios especializados também têm módulos separados e só carregam após o comando de geração. A página inicial mantém os indicadores e a navegação, sem iniciar a consulta de dados dos relatórios. O teste no navegador confirmou zero módulos da Central na abertura e carregamento após o clique no menu; os 50 testes de interface passaram. O instalador 0.1.70 foi aplicado e a aplicação instalada respondeu na mesma versão, preservando os arquivos locais de banco e contas. A implementação funcional permanece 100% concluída; a validação operacional permanece 90% concluída e 10% restante para as conferências oficiais das bases.

## Última atualização sob cada indicador — 0.1.69

Os cartões da Visão Executiva mostram a data da última importação concluída da fonte usada no cálculo. MVI CAD e NEAC são independentes; CVP, tentativas, TCO, mandados, visitas, sossego e violência doméstica seguem a base de ocorrências. Armas e drogas usam suas bases específicas quando disponíveis e a base geral no modo alternativo. A data vem do histórico completo de lotes, sem depender da página atual da auditoria ou dos filtros do painel. Sem lote, o cartão indica ausência de importação. A suíte passou com 111 testes de backend e 50 de interface; o instalador 0.1.69 foi aplicado e respondeu com a versão 0.1.69, preservando os arquivos locais de banco e contas. A implementação funcional permanece 100% concluída; a validação operacional permanece 90% concluída e 10% restante para as conferências oficiais das bases.

## Barra de andamento da importação CAD — 0.1.68

A tela local mostra uma barra e o percentual das etapas confirmadas, da abertura do CAD à gravação do lote. Durante a seleção das colunas, o percentual acompanha a quantidade transferida. A gravação no banco mantém o progresso abaixo de 100% até ser confirmada. Testes sintéticos verificam o contrato de progresso, a monotonicidade e a atualização ao selecionar colunas. O instalador 0.1.68 foi aplicado; a aplicação instalada respondeu com a versão 0.1.68 e os arquivos locais de banco e contas foram preservados. Implementação funcional: 100%; validação operacional: 90% concluída e 10% restante para as conferências oficiais das bases.

## Importação alternativa do CAD no sistema local — 0.1.67

O GTB 2.0 oferece uma segunda entrada para a base de ocorrências: consulta autorizada no CAD com intervalo escolhido, Polícia Militar e 10º BPM, seleção de todas as colunas, exportação XLS, validação e importação parcial auditável. A autenticação e o token são temporários; o arquivo fica no computador, fora do Git. O importador manual permanece disponível.

Os testes sintéticos cobrem a validação das datas, o controle de acesso e o contrato da API. A execução completa pela nova tela foi confirmada localmente, inclusive o download e o registro do lote, sem incluir dados reais neste repositório. O instalador 0.1.67 foi executado e a aplicação instalada respondeu com a versão 0.1.67; o banco local foi preservado. Implementação funcional: 100%; validação operacional: 90% concluída e 10% restante, incluindo a conferência oficial das bases.

## Comparativos em todos os indicadores — 0.1.66

Cada indicador oferece três modos: totais entre dois anos, dois intervalos personalizados e os doze meses de cada ano lado a lado. Seletores próprios permitem escolher os anos, a classificação e as medidas pertinentes. O município acompanha o filtro do painel; filtros das outras análises permanecem independentes e essa diferença aparece no quadro. Os comparativos incluem ocorrências, MVI CAD e NEAC separadamente, CVP, tentativas, TCO, mandados, visitas, sossego, violência doméstica, armas, drogas e guarnições.

Tabelas mostram diferença absoluta e percentual de B em relação a A; referência zero não gera infinito. A visão mensal também calcula a diferença e o percentual de cada mês em relação ao mês anterior na série de cada ano, incluindo dezembro do ano anterior como referência para janeiro quando importado. Ausência de registros da fonte é distinta de zero do indicador. Os totais são dos dados importados, com aviso de que meses e anos podem estar incompletos. O atalho de períodos equivalentes usa a última data registrada da fonte no ano B e ajusta 29/02; durações diferentes são explicitadas. Gráficos mensais se ajustam à largura e mantêm os valores completos na tabela. O CSV exporta medida, município, classificação, períodos e variações.

Armas somam unidades apreendidas. Drogas permitem registros ou kg reconhecidos, com cobertura do peso. Guarnições separam escala, força-tarefa e outros recursos e permitem vínculos ou pontos. A consulta autenticada usa uma projeção diária sem vítimas, ocorrências identificadas, relatos, policiais ou arquivos originais, disponível também ao perfil de consulta. Relatórios completos continuam exclusivos de administradores. A projeção é sincronizada no mesmo documento privado já autorizado; nenhuma base real é publicada no site público.

Validação da entrega: suíte de backend com 105 casos, 49 testes da interface, Ruff e as 102 verificações do projeto legado. Ensaio do executável com bases exclusivamente sintéticas de 2025 e 2026 confirmou os 13 destinos, totais e variações, doze meses, comparação com o mês anterior, intervalos inválidos, CSV, navegação por clique/teclado e larguras de 320, 390, 768 e 1440 px. As imagens do comparativo no computador e celular foram inspecionadas. A instalação preserva o banco e as contas, verificados por SHA-256.

Progresso funcional: 100% do escopo implementado. Validação operacional: 90% concluída e 10% restante, dependente da conferência oficial das bases. Firebase permanece Spark, sem novos serviços ou cobrança.

## Central de relatórios do legado — 0.1.65

O menu Relatórios e apresentações abre uma central com documentos executivos, folder, consolidado, institucional, painel geral, MVI CAD e NEAC, conferência entre fontes, CVP, tentativas, TCO, mandados, visitas, sossego, armas, drogas, violência doméstica, guarnições, horários críticos e planejamento. A prévia usa o recorte escolhido e permite imprimir/salvar PDF, exportar CSV e XLSX. O resumo CSV do painel também está disponível. Tabelas conservam todas as categorias; gráficos de ranking destacam oito categorias com indicação explícita, e séries temporais mantêm todos os períodos.

O editor temático de violência doméstica reaproveita os vetores, arte, paginação e exportação PowerPoint editável do legado. O tabuleiro original de planejamento foi isolado em sua própria página, com cenários privados no navegador, PDF e PNG esquemático. Bibliotecas e imagens são locais; mapas de ruas mantêm as camadas gratuitas já usadas no legado. Nenhuma base, conta ou cenário real é copiado para arquivos públicos.

Os relatórios recebem uma projeção de campos processados e decisões de inclusão já armazenadas. Não há nova classificação automática de ocorrências nem soma entre CAD e NEAC. A projeção exclui relatos, telefones e endereços completos. Importações invalidam a consulta dos relatórios e alterações dos dados fecham prévias antigas, evitando exportar números diferentes da tela. A sincronização autenticada inclui a projeção; snapshots anteriores exibem orientação para atualizar o sistema local. Somente administradores geram relatórios, como no legado, e o encerramento da sessão fecha o editor temático.

Comparações usam períodos equivalentes, com ajuste de 29/02 para o ano anterior e indicação de data de corte. Unidades, registros, peso e pontos têm medidas distintas. Datas/horários e perfis ausentes permanecem identificados. Conferências exatas de MVI são sugestões para revisão; ambiguidades não recebem vínculo automático. A conferência não importa decisões manuais de vínculo do legado.

Validação automatizada: 103 testes de backend, 44 de interface, Ruff, compilação TypeScript/Vite e 102 verificações do legado aprovados. No executável, o navegador criou os 21 PDFs e baixou XLSX com quatro abas, PowerPoint com 22 slides editáveis e PNG do tabuleiro, usando exclusivamente dados sintéticos. Também foram verificados cadastro, saída, nova entrada, atualização após importação, navegação e larguras de 320, 390 e 768 px. Respostas iniciadas antes do commit de uma importação são canceladas antes da nova consulta; dados privados são limpos ao sair e consultas do painel usam a sessão na chave, preservando somente a verificação pública de saúde. O instalador registrou 0.1.65 e preservou os hashes do banco e das contas. A projeção dos dados existentes foi conferida em leitura, sem alterar o arquivo original.

Implementação funcional: 100% do escopo inicial. Validação operacional: 90% concluída e 10% restante; a paridade oficial dos números e a cobertura das bases ainda exigem conferência. [Inventário dos modelos](RELATORIOS_LEGADO.md).

## Ícones dos indicadores e menu — 0.1.64

Os quadros da Visão Executiva recebem figuras vetoriais próprias: caveira em MVI CAD/NEAC, cannabis em drogas, peso no total em kg, arma em apreensões, saco de valores em CVP, coração com pulso em tentativas, escudo com casa em violência doméstica, martelo em mandados, casa com pessoa em visitas, documento conferido em TCO e alto-falante em sossego. As figuras usam traços e preenchimentos discretos, com cores por assunto e nitidez em telas de qualquer densidade.

Todos os itens do menu lateral substituem as siglas por ícones, incluindo guarnições, municípios, planejamento, inteligência, relatórios, importação, perfil, acesso e sincronização. O menu recolhido mantém figuras e títulos; a navegação por clique e teclado permanece disponível. Os desenhos são locais, funcionam sem conexão e não acrescentam serviços ou cobranças. Rótulos acessíveis continuam nos botões e os SVGs são decorativos, evitando leitura duplicada.

Implementação funcional: 100% do escopo inicial; validação operacional: 90% concluída e 10% restante, com conferência oficial das bases ainda pendente. Validação desta entrega: 39 testes de interface, quatro testes de saúde/versão da API, Ruff e 102 verificações do legado aprovados; compilação TypeScript/Vite concluída. O executável foi conferido em navegador com importações sintéticas, ícones nos 13 quadros e em todos os itens do menu, navegação por clique e teclado e larguras de 320, 390, 768 e 1440 px. As imagens de computador e celular foram inspecionadas. A instalação real registrou a versão 0.1.64 e manteve os hashes do banco e das contas idênticos.

## Modelo NEAC/MDX — 0.1.63

Leitura de XLS, XLSX e CSV do modelo com Cidade, Bairro, colunas auxiliares, Dia/Mês/Ano, Data, Hora, Nome Vítima, Idade/Sexo, Instrumento e Subjetividade Complementar. A data pode estar na coluna auxiliar adjacente; quando não informada, só é composta com dia, mês e ano válidos. Dia isolado não é tratado como serial Excel. Divergência entre ano e data exige revisão. Colunas sem nome com conteúdo são preservadas por posição, incluindo o campo adjacente ao IML; IML não é usado como identificador da vítima.

O adaptador NEAC 0.1.19 reconhece Subjetividade Complementar como classificação e o bairro auxiliar no contexto de identificação. Mantém CAD e NEAC separados e preserva as regras atuais de elegibilidade. Vítimas sem identidade confiável ficam em quarentena; naturezas fora da regra permanecem armazenadas sem compor o indicador.

Uma atualização com backup e transação corrige datas, classificação e chaves derivadas dos registros desse modelo já importados. Todas as versões e valores brutos são preservados. Colisões de identidade canônica são unificadas como versões, sem duplicar a vítima corrente. Outros layouts e fontes são preservados. Arquivos processados por adaptador anterior podem ser reimportados, e a nova leitura continua idempotente.

O modelo fornecido foi validado localmente, sem importá-lo em produção nem publicá-lo. Uma cópia privada do banco confirmou a recuperação dos anos corretos, com dados brutos e outras fontes idênticos. Arquivos e resultados reais permanecem locais; os testes versionados usam apenas exemplos sintéticos. Implementação funcional permanece em 100%; validação operacional em 90% concluída e 10% restante.

Validação: 101 testes do backend, 39 testes da interface, Ruff e 102 verificações do legado aprovados. Os testes do modelo cobrem XLS, XLSX e CSV, anos coexistentes, quarentena, conflito de datas, reimportação e migração com preservação de histórico e fontes independentes. O executável compilado passou por importações sintéticas e navegação dos 13 destinos, com responsividade em 320, 390, 768 e 1440 px. O instalador foi executado e preservou os hashes do banco e das contas; a migração posterior confirmou backup e igualdade dos originais e das outras fontes na instalação local. A conta online já está conectada; esta atualização solicita automaticamente uma nova sincronização.

## Brasão do sistema na distribuição Windows — 0.1.62

O brasão existente é convertido em ICO com sete resoluções (16 a 256 px), preservando sua imagem e transparência. O build incorpora esse ícone ao executável; o instalador e desinstalador recebem o mesmo brasão, e os atalhos usam o ICO instalado. O navegador também usa o brasão como favicon. A geração usa bibliotecas do próprio Windows, sem novo serviço ou dependência paga.

A configuração local foi inspecionada: não existe credencial Firebase conectada. A sincronização automática continua disponível, mas o envio real ainda depende de login em Administração → Sincronização online. Nenhum dado real foi colocado no Git ou na demonstração pública. Implementação funcional: 100% do escopo inicial; validação operacional: 90% concluída e 10% restante, sem novas fases declaradas concluídas.

Validação: 39 testes de interface, 11 testes de saúde/sincronização e 102 verificações do legado aprovados. O Windows reconheceu o ICO; os ícones foram extraídos dos executáveis do programa e do instalador e conferidos visualmente. O instalador foi executado e os atalhos e o registro de Aplicativos apontam para o brasão. Banco e contas mantiveram hashes idênticos após a instalação.

## Gráficos navegáveis e responsivos — 0.1.61

Gráficos de barras, linhas e anéis abrem a análise do indicador, mantendo filtros, foco e menu ativo. No gráfico mensal comparativo, barras e legendas de CAD/NEAC selecionam explicitamente a fonte; botões equivalentes oferecem acesso pelo teclado. Tabelas de conferência ficam fora dos botões dos gráficos. Relatórios sem destino de navegação continuam somente para consulta/impressão.

As grades se ajustam à largura disponível, as linhas medem o contêiner e distribuem rótulos para evitar sobreposição em telas pequenas; anéis, legendas e barras respeitam o contêiner. O gráfico ECharts acompanha o redimensionamento e contém seu tooltip. Implementação funcional permanece em 100%; validação operacional em 90% concluída e 10% restante, sem declarar novas fases concluídas.

Validação: 39 testes de interface, quatro testes de saúde/versão da API e 102 verificações do legado aprovados. No executável, o navegador real importou seis fontes sintéticas e confirmou os 13 destinos dos gráficos, clique físico na barra CAD, teclado, filtros e ajuste dos contêineres/escala em 320, 390, 768 e 1440 px. A imagem do gráfico CVP no celular foi conferida. O site compilado aprovou o clique de gráfico com autenticação Firebase simulada, atualização e logout sem erros de redimensionamento.

## Instalador completo e consulta online autenticada — 0.1.60

Instalador EXE com assistente em português, instalação no perfil do Windows, atalhos, registro em Aplicativos e desinstalação que preserva dados. A interface online passa a exigir conta autorizada no Firebase existente; a demonstração fictícia continua em `?demo=1`.

Sincronização configurável pela administração local. Mudanças de versão e importações enviam uma cópia consistente e comprimida de tabelas processadas, análises e histórico MVI; originais, contas, quarentena e divergências ficam locais. Publicação atômica com verificação de concorrência, hashes, credencial protegida por DPAPI, retomada após falha e cotas gratuitas sem upgrade. A página visível consulta o manifesto a cada minuto. A interface continua publicada automaticamente pelo GitHub Actions ao atualizar `main`.

Implementação funcional: 100% do escopo inicial. Validação operacional: 90% concluída e 10% restante. O primeiro envio real depende da conexão da conta Firebase pela interface local; não declarar a sincronização operacional concluída antes de validá-la.

Validações da entrega: suíte backend aprovada e sete testes específicos de sincronização/DPAPI/atomicidade/transporte aprovados; 38 testes de interface aprovados. O executável passou pelo navegador real com cadastro, login, importação e navegação dos 13 quadros. O site compilado passou por login, autorização, troca de geração, recarga e logout com Firebase simulado. Instalação, desinstalação e reinstalação reais verificaram o registro em Aplicativos do Windows e hashes idênticos para banco e contas. Uma cópia local das bases atuais confirmou os totais dos recortes e o limite de tamanho, sem envio remoto. A validação do legado concluiu 102 verificações sem erro.

## Navegação pelos quadros indicadores — 0.1.59

Os 13 quadros da Visão Executiva são botões acessíveis: clique, Enter ou Espaço levam à análise correspondente, com foco no destino, item do menu ativo e endereço identificando o indicador. Os quadros de MVI CAD e NEAC selecionam explicitamente sua própria fonte. Ocorrências abre os gráficos gerais; os dois quadros de drogas abrem a análise de drogas. Os filtros existentes são preservados e o botão Voltar do navegador restaura a análise anterior. A implementação funcional permanece em 100% do escopo inicial e a validação operacional em 90% concluída e 10% restante; nenhuma fase adicional foi declarada concluída.

Validação: 35 testes de interface e 4 testes do serviço de saúde aprovados. Ensaio do executável com navegador real e dados sintéticos aprovou os 13 destinos, seleção CAD/NEAC, preservação do ano, Enter, Espaço, Voltar e apresentação no celular. A instalação preservou os hashes do banco local e das contas de acesso.

## Aproximação visual e numérica do legado — 0.1.58

O painel inicia em 2026, usa os 11 municípios do 10º BPM e apresenta ocorrências, armas apreendidas em unidades, quantidade de registros de drogas e peso convertido separadamente. A fiscalização isolada de medida protetiva permanece registrada e auditável, mas fica fora dos totais operacionais da Visão Executiva. A cobertura informa quantos registros estão importados em cada fonte, para distinguir base ausente de ausência de casos no período.

Foram acrescentados gráficos gerais por mês, município e natureza; gráficos CVP e tentativas; linhas temporais, distribuições territoriais e anéis de classificação nas análises MVI, TCO, mandados, visitas, sossego, doméstica, armas, drogas e guarnições que utilizavam apenas rankings. Os gráficos preservam os valores de origem e oferecem tabela para conferência. CAD e NEAC continuam independentes. A demonstração usa somente dados sintéticos.

Os testes verificam igualdade entre soma dos gráficos e cartões no mesmo recorte, municípios, ano, observação excluída, unidades de armas, pesos sem unidade conhecida e independência entre fontes MVI. Esta entrega não declara identidade total com o legado: filtros detalhados, mapas, relatórios completos e conferência dos totais sobre as mesmas bases ainda exigem validação. A implementação funcional permanece em 100% do escopo inicial; a validação operacional continua em 90% concluída e 10% restante, sem novas fases aceitas como concluídas.

As colunas narrativas próprias do CAD, como Texto do Despachante, Texto para Divulgação, Boletim Resumido e Tipo do Despacho no Geral, participam das regras de tentativas e ações. A triagem doméstica foi alinhada à regra 4 do classificador do legado, inclusive negativas no relato, conflitos de perfil e identificação do sexo vinculada ao papel de vítima. A revisão dos dados derivados é transacional, em lote e precedida de backup; os registros originais e suas versões permanecem intactos.

Sem base específica de armas ou drogas, o painel reproduz a pesquisa textual na base geral, identificada como **ocorrências com menção**. Esse número não é apresentado como unidades apreendidas ou peso conhecido. Nomes e contatos isolados não confirmam uma visita; por isso uma correspondência antiga apenas no solicitante pode divergir. A auditoria de comparação operacional fica somente no computador, fora do Git e da demonstração.

## Correção do executável 0.1.57

A API rejeitava a origem da própria interface embutida, `http://127.0.0.1:8000`, inclusive nos pedidos dos arquivos JavaScript e CSS. O navegador recebia HTTP 403 antes de renderizar a tela, deixando a janela vazia. Cadastro, login e importação também eram rejeitados. O teste de disponibilidade da versão anterior não exercitava esse fluxo. A versão 0.1.57 aceita somente as origens locais previstas, nas portas 8000 e 5173, e mantém bloqueadas as origens externas. A logomarca da tela de login também pode ser carregada antes da autenticação. Novos testes exercitam os recursos estáticos, cadastro, login, importação sintética, indicador e encerramento da sessão com a origem real do executável.

Validação: 83 testes do backend, 31 testes da interface, Ruff e TypeScript/Vite aprovados. O teste `node scripts/test-desktop-browser.mjs` abre o executável compilado e o Chrome com perfil e banco isolados; passou por cadastro, saída, novo login, logomarca, pré-validação, importação e CVP. A repetição desse teste com o executável 0.1.56 instalado reproduziu os HTTP 403 do JavaScript e CSS e a tela vazia. O backup das bases locais do usuário foi criado antes da atualização.

A implementação funcional permanece em 100%. O progresso operacional permanece em 90% concluído e 10% restante; as bases restantes serão adicionadas posteriormente, sem impedir esta correção nem marcar conferências oficiais como concluídas.

**90% concluído · 10% restante na validação operacional.** A implementação funcional foi finalizada nas **Fases 0 e 1**. A versão 0.1.56 lê as exportações XLS antigas do CAD e mantém a fila local bloqueada até autorização de sincronização. As bases restantes poderão ser adicionadas depois pelo fluxo normal de importação; o backend novo permanece local e o sistema antigo segue em produção durante a conferência.

A prévia estática privada anterior, versão 0.1.55, está em `https://gtb-analise-criminal-v2-demo.gugatbarros628864.chatgpt.site`. A distribuição atual usa Releases e GitHub Pages. As demonstrações contêm apenas registros sintéticos, sem backend, banco DuckDB ou dados operacionais.

A interface 0.1.56 usa a moldura institucional do legado 4.6.256: logomarca do 10º BPM, cabeçalho operacional, menu lateral recolhível, busca de funções e os mesmos grupos e nomes de menus. Todos os itens do menu possuem destino funcional. O item Uso do Firebase apresenta o estado real da arquitetura local e confirma que o sistema novo não envia dados ao Firebase.

A importação local 0.1.56 está liberada para bases reais no executável. Antes de habilitar a gravação, o sistema exige uma pré-validação que lê CSV/XLS/XLSX sem guardar o arquivo e apresenta linhas aceitas, fora da regra e em quarentena com os principais motivos. A importação confirmada preserva o arquivo bruto apenas no computador, cria backup automático do banco anterior ao lote e mantém histórico e auditoria. As prévias online continuam somente leitura e nunca recebem bases reais.

O pacote Windows 0.1.56 inclui instalação sem privilégios administrativos em `%LOCALAPPDATA%\Programs\GTB2`, atalhos na Área de Trabalho e no Menu Iniciar e atualização segura do programa sem remover banco, contas, arquivos brutos, backups ou logs.

A implementação funcional está 100% concluída e foi empacotada para distribuição. O pacote `GTB2-0.1.56.zip` inclui o executável, o instalador e os scripts de inicialização e desinstalação. A validação operacional permanece em 90%; os 10% restantes dependem somente das bases, totais oficiais e operação paralela que serão fornecidos depois.

A versão 0.1.56 acrescenta a tabela geral consolidada e paginada das seis fontes, preservando a identificação de origem em vez de fundir casos; pesquisa por ocorrência, vítima, natureza ou classificação; painel de municípios com contagens separadas por fonte; e perfil local acessível a todos os papéis. Esses módulos funcionam tanto no executável quanto na demonstração sintética.

Soluções IA e Stiven agora abrem um assistente guiado inteiramente local. Ele responde sobre resumo, disponibilidade das seis bases, municípios, MVI, CVP, TCO e violência doméstica usando apenas agregados já calculados, bloqueia consultas individuais e não envia perguntas ou dados para serviços externos.

| Fase | Situação | Entregas | Progresso da fase | Peso no projeto |
| --- | --- | ---: | ---: | ---: |
| 0 — Inventário do legado | Concluída | 4/4 | 100% | 5% |
| 1 — Base local | Concluída | 4/4 | 100% | 10% |
| 2 — Importação e histórico | Em andamento | 4/5 | 80% | 20% |
| 3 — MVI CAD e NEAC | Em andamento | 9/10 | 90% | 25% |
| 4 — Demais módulos | Em andamento | 19/20 | 95% | 30% |
| 5 — Preparação para troca | Em andamento | 4/5 | 80% | 10% |

O cálculo soma `peso × entregas concluídas ÷ entregas planejadas` e arredonda o resultado total ao inteiro mais próximo: **90%**. O restante é `100 − 90 = 10%`. Os pesos refletem uma estimativa de esforço, não uma previsão de prazo. Uma fase só aparece como concluída quando todas as suas entregas foram implementadas e verificadas. O arquivo usado pela tela é [`frontend/src/project-progress.json`](../frontend/src/project-progress.json).

## Critérios restantes

O código da versão 0.1.56 possui publicação separada no GitHub. O GitHub Pages entrega apenas a demonstração estática com dados sintéticos e custo zero; bancos, planilhas, credenciais, logs e executáveis continuam excluídos do repositório.

O executável 0.1.56 usa um inicializador supervisionado no atalho da Área de Trabalho: inicia o processo separadamente, aguarda a API ficar pronta, solicita ao Windows a abertura do navegador, reabre uma instância existente e mostra erros numa janela com registro local. O atalho pode ser recriado pelo script versionado.

Na versão 0.1.56, a abertura visível foi reforçada nos dois caminhos de uso: o atalho instalado e o clique direto no executável solicitam explicitamente ao Windows a abertura de `http://127.0.0.1:8000`, com alternativa pelo navegador padrão e registro em `%LOCALAPPDATA%\GTB2\logs\launcher.log`.

A versão 0.1.56 abre a interface local prioritariamente em uma janela própria do Microsoft Edge (`--app`), evitando redirecionamentos, restauração de abas e associações defeituosas do navegador padrão. Se o Edge não estiver disponível, permanecem as alternativas do Windows e do navegador padrão.

Em 25/10/2026, quatro layouts fornecidos foram importados numa base local isolada: armas, drogas, envolvidos CAD e ocorrências. Os arquivos e seus dados não entraram no Git nem na prévia web. A leitura estrutural passou; a planilha de envolvidos manteve 13 linhas em quarentena para revisão conservadora. Faltam as duas fontes restantes e totais oficiais para comprovar paridade.

- **Fase 0:** os filtros principais de 12 áreas estão registrados no inventário e o contrato de indicadores do legado foi identificado. Faltam fluxos completos, gráficos, exportações, dependências de todas as abas e desempenho de referência do legado.
- **Fase 2:** ensaios sintéticos de 10 mil, 100 mil e um milhão de linhas passaram. A carga de um milhão em dez lotes levou 1.090,7001 segundos, com pico de memória amostrado de 420.069.376 bytes; as consultas finais ficaram abaixo de 0,09 segundo neste computador. O histórico permite localizar lotes antigos, e cada lote pode mostrar todas as páginas de linhas em quarentena e ausências de arquivo completo na interface, preservando registros originais. As ausências são calculadas por consulta no DuckDB. O comparador local importa as seis fontes em diretório temporário, confere SHA-256 e aponta diferenças de totais por filtro; passou em 13 verificações sintéticas. Falta executar esse comparador com layouts anonimizados e totais oficiais e comparar desempenho com o legado; não há paridade comprovada.
- **Fase 3:** perfis anuais, mensais, de dia da semana, municípios, classificações, meio declarado ou inferido do relato e faixas de horário são independentes para CAD e NEAC. As relações de vítimas agora filtram datas inicial/final além de ano, município e nome, sem cruzar fontes. A cobertura de horário e a concentração por município identificam dados faltantes sem imputação. A ficha individual abre os campos originais da versão atual ou de uma versão histórica na própria fonte. O comparativo aponta pares exatos potenciais e registra casos sem par ou ambíguos; não soma nem funde fontes. Ainda é preciso provar paridade MVI com casos oficiais, revisar inferências da narrativa com casos oficiais e completar os demais campos derivados.
- **Fase 4:** CVP e tentativas têm classificação e relação inicial de casos. TCO, mandados cumpridos, visitas realizadas e perturbação do sossego têm relação, evolução mensal e rankings, podendo coexistir com outros indicadores na mesma ocorrência. A triagem doméstica separa reconhecidas, pendentes, não configuradas no atendimento e fora do recorte feminino com evidências; ainda exige conferir versões conflitantes e revisão humana. O relatório geral oferece impressão/PDF dos perfis MVI e dos módulos principais no recorte selecionado, somente após carregar todas as consultas. Armas possui contagem provisória por unidade e item, apreensões, relação individual e filtros de mês, datas, tipo e situação; ainda faltam marcas/fabricantes. Drogas possui contagem inicial de registros, peso convertido quando a unidade é reconhecida, cobertura, relação individual e filtros de mês, datas e tipo. Guarnições possui pontuação inicial, ranking, separação de recursos fora da escala e filtros de mês, datas, equipe, policial por matrícula e natureza. As três áreas aceitam ano e município próprios e agora têm relatórios focados imprimíveis do recorte ativo. Ainda faltam detalhes operacionais do legado e paridade oficial em todas as áreas.
- **Fase 5:** contas locais, senhas derivadas, sessão temporária, perfis e restrição de importação para consulta estão implementados. O backup integral verificável reúne DuckDB, contas e arquivos brutos do projeto novo; a restauração verifica hashes e estrutura dos bancos antes de alterar dados, guarda cópia prévia e descarta sessões restauradas. Os testes cobrem bancos inválidos com manifesto e hash coerentes. O executável Windows com interface, importação sintética e backup/restauração foi testado em execução real. O bundle de código do legado foi verificado, mas não contém as bases operacionais nem os dados dos navegadores. As prévias sintéticas local e estática não equivalem à validação paralela. Ainda faltam backup operacional do legado, validação paralela, revisão do ambiente real e aprovação do plano de troca.

Cada entrega futura deve atualizar o arquivo de progresso, este registro e a versão no mesmo trabalho. A conclusão da implantação exige validação de paridade, segurança e dados, além do código pronto.

## Entrega 0.1.108 — 10/11/2026

O filtro **Unidade / Despacho** da consulta de Armas no CAD agora reconhece a barra exibida na tela e confirma que somente **10º BPM** está na lista da direita. O teste automatizado cobre a seleção nova e a opção já selecionada. A consulta autenticada no CAD ainda exige conferência operacional com uma sessão real.

No MVI CAD, o XLS original é mantido integralmente em arquivo local `.xls.gz`, com verificação SHA-256 na migração dos arquivos existentes. O leitor preserva o horário quando a planilha repete **Data da Ocorrência** com uma segunda coluna contendo somente a data. O JSON processado guarda até 19 grupos de campos necessários para estatísticas, revisão e localização; as fichas enviadas para consulta online passam pelo mesmo recorte, inclusive as NEAC. O Nº NIC permanece quando informado. Uma cópia do banco é criada antes de reduzir registros CAD antigos, e a redução é adiada se algum original não estiver íntegro. Identificadores, hashes de revisão e histórico de lotes permanecem os mesmos.

Testes sintéticos da importação, histórico, backup, sincronização e automação CAD: **87 aprovados**. A suíte completa encontrou uma incompatibilidade CSV NEAC, corrigida e revalidada com **45 testes** diretamente relacionados. O instalador 0.1.108 foi executado em diretório isolado e confirmou o executável e `version.txt` corretos. Implementação funcional: **100%**; validação operacional: **90% concluída, 10% restante**. Permanecem a paridade com totais oficiais, o ensaio em duas máquinas e a consulta CAD autenticada de Armas.

## Fechamento técnico 0.1.56 — 28/10/2026

A entrega conclui as alterações pendentes do executável sem console, direciona os logs do servidor para o arquivo local e impede que backup/restauração sejam ignorados quando outra instância está aberta. O instalador oferece o atalho **Encerrar GTB 2.0** para parar o servidor antes de atualizar ou restaurar; fechar apenas a janela do navegador mantém o servidor local ativo. Os dados operacionais não são publicados. O progresso operacional permanece em 90% concluído e 10% restante; nenhuma fase foi marcada como concluída sem as conferências oficiais.

Validação da entrega: 77 testes do backend, 31 testes da interface, Ruff e compilação TypeScript/Vite aprovados. O executável Windows gerado respondeu com a versão 0.1.56, serviu a interface embutida, recusou backup com o servidor aberto e criou o ZIP de backup depois de encerrado. O ensaio usou diretório isolado sem bases operacionais.
