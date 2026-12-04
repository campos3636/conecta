# Entrega atual — social-ui-1

## Interface e convites

- Login/cadastro/recuperação em `login.html`, com botão explícito no cabeçalho.
- Configurações e amigos em janelas centrais independentes; seis fundos locais com prévia.
- Amigos aceitos veem o status de chamada e podem pedir entrada; qualquer participante com conta pode convidar/aprovar seus amigos, inclusive em salas de anfitrião convidado.
- O destinatário entra por botão. Códigos não são enumerados na lista de amigos; tickets temporários são conferidos pelo anfitrião contra o peer real.
- Migração aditiva aplicada no projeto exclusivo em 2026-12-04, sem alterar contas existentes. Teste real com duas contas segue sendo validação manual do usuário; testes isolados não o substituem.

## Disponível sem backend de contas

- Chamadas como convidado, dez temas locais e preferências separadas.
- Sons sintetizados de entrada/saída com volume independente, sem replay após desbloqueio.
- RTT por participante, resumo parcial e alertas de perda/jitter no transporte de mídia existente.

## Backend de contas provisionado — validação de e-mail pendente

O projeto exclusivo `campos-calls` foi criado em 2026-11-29. As quatro migrações foram aplicadas, a confirmação de e-mail está obrigatória e os retornos HTTPS foram configurados. `account-config.js` contém somente a URL e a chave publicável autorizadas. Nenhuma conta ou configuração de outro aplicativo foi reutilizada.

O teste manual com duas contas reais e entrega de e-mails ainda está pendente; siga [accounts-setup.md](accounts-setup.md). O remetente padrão do Supabase tem limitações; cadastro público amplo poderá exigir SMTP próprio. Não foi contratada infraestrutura de e-mail.

## Verificação e revisão

- Backend descartável: 12/12 casos de Auth/RLS/Storage/identidade/amizade, incluindo concorrência e cooldown.
- Suíte final combinada: 75/75 antes das correções da revisão.
- Revisão independente: nenhum problema crítico; corrigidos callbacks de sala antiga, ping obsoleto após fechamento e recuperação de referência de identidade expirada. Regressões focadas: 9/9.
- Logout agora identifica saída voluntária; gravações de preferências enviam apenas os campos alterados.

Timbres audíveis, captura física Chrome/Windows e qualidade da internet em dispositivos reais continuam dependendo de validação manual. Testes locais usam mídia gerada e não garantem esses comportamentos físicos.

## Decisões de execução

- Sem Git/Docker local, trabalho isolado e checkpoints por GitHub API em branch exclusiva; backend de testes descartável em Actions, nunca produção.
- Substitutos de Storage foram introduzidos junto aos testes de fotos; senha e Storage usam tokens capturados e validados por operação.
- Preferências são ativadas somente quando muda o dono; testes de corrida esperam o pedido de A chegar ao transporte antes de trocar para B.
- Fotos em sala só são apresentadas após resolver a identidade pública associada ao peer; o editor informa que a foto é pública.
- A pedido do usuário, a etapa final foi consolidada em um lote, uma suíte completa e uma revisão independente, com regressões focadas nas correções.
- A conexão ao backend exclusivo foi autorizada posteriormente pelo usuário. Isso não representa conclusão do smoke de produção nem garantia de envio público de e-mails.

Se essas decisões exigirem revisão, os respectivos limites permanecem: configurar serviços exige o gate manual, mudanças de API exigem atualizar contratos/testes e chamadas em redes restritivas podem precisar de infraestrutura não contratada por esta entrega.
