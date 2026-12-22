# Contas e operação em várias máquinas

## Situação da versão 0.1.100

O instalador executa o GTB 2.0 localmente. O banco operacional `gtb.duckdb`, as contas `auth.sqlite3`, os arquivos originais e os backups pertencem ao computador da instalação. A Central de Acesso local lista todas as contas desse banco, inclusive revogadas; o administrador pode alterar perfil, revogar ou reativar, e definir senha temporária. A senha inicial ou temporária deve ser entregue ao titular por canal seguro. No primeiro acesso, ele precisa trocá-la. O administrador não consegue ler a senha anterior. Contas antigas continuam aceitando a senha existente; novas contas e trocas exigem no mínimo 6 caracteres, maiúscula, minúscula e caractere especial.

As contas da página online são contas **Firebase separadas**. A Central de Acesso online permite ao administrador ver os perfis autorizados, alterar nome, posto e papel, revogar o acesso e enviar e-mail de recuperação de senha ao titular. O titular escolhe a nova senha pelo link do Firebase; o administrador não a vê. O plano Spark permite até [150 e-mails de redefinição por dia](https://firebase.google.com/docs/auth/limits); quando a cota acabar, o envio informa indisponibilidade e não ativa faturamento. A página online consulta uma cópia autenticada dos dados processados enviados a `sharedBases/gtb2-online`; os originais e backups não são enviados. Revogar uma conta local afeta somente aquele computador. O aplicativo anterior não participa do acesso ao GTB 2.0.

## Vários computadores que processam e publicam (desde a 0.1.181)

Cada computador processa as suas próprias bases e pode publicar os indicadores no site. Para que uma máquina desatualizada não apague dados mais novos, a cópia online só é substituída por outra que não esteja atrás dela em nenhuma base.

### Como instalar em outro computador

1. Baixe o `GTB2-Instalador` da [release mais recente](https://github.com/gugatbarros-cmd/analise-criminal-gtb-v2/releases/latest) e execute. Não é preciso ser administrador do Windows. Não copie `gtb.duckdb` nem `auth.sqlite3` de outra máquina.
2. Na primeira abertura, crie a conta local de administrador desse computador. As contas locais são de cada máquina: crie em cada uma as contas de quem vai usá-la.
3. Importe as bases. Para o CAD, cada usuário entra com o próprio CPF, senha e token no Chrome ou Edge desse computador. Para que a máquina possa publicar, ela precisa ter o histórico completo (todas as bases e todos os anos já publicados), não só os últimos dias.
4. Em **Administração → Sincronização online**, conecte a conta online do próprio administrador (administrador ou analista ativo no Firebase). Não compartilhe a conta online nem a senha.
5. A atualização de versão é automática em todas as máquinas.

### Como a publicação decide

- Cada cópia enviada leva a **ficha de cada base** (registros atuais, data do fato mais recente e data da última importação) e o **nome do computador** que publicou. A ficha fica dentro da própria cópia: as regras do Firestore não mudaram.
- Antes de enviar, a máquina lê a ficha da cópia publicada (baixa a cópia só quando ela muda e guarda a ficha) e compara base a base. Se o site tiver, em qualquer base, fato mais recente ou mais registros, o envio fica **suspenso** e a tela mostra a tabela do que falta. A suspensão sai sozinha depois de importar as bases que faltam.
- O administrador pode usar **Publicar mesmo assim** (com confirmação) para corrigir uma cópia errada no site. A ação entra no registro de atividades.
- O envio continua atômico: se duas máquinas enviarem ao mesmo tempo, a segunda é recusada pela precondição do Firestore e repete a conferência em até 5 minutos.
- O site mostra quem publicou: “Publicado por <computador>”. Cópias de versões anteriores, sem ficha, são comparadas pelas tabelas enviadas.

### Limites

- Contas locais continuam separadas por computador: revogar uma conta em uma máquina não a revoga nas outras.
- Revisões manuais (conferências de MVI, locais, IA) feitas em uma máquina não passam para as outras; a cópia online traz as da máquina que publicou por último.
- O Firestore continua no plano Spark. Cada conferência custa uma leitura do manifesto; a cópia só é baixada quando muda. Ao atingir uma cota, o envio fica indisponível, sem migração para serviço pago.
