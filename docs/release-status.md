# Entrega combinada — connection-quality-1

## Disponível sem backend de contas

- Chamadas como convidado, dez temas locais e preferências separadas.
- Sons sintetizados de entrada/saída com volume independente, sem replay após desbloqueio.
- RTT por participante, resumo parcial e alertas de perda/jitter no transporte de mídia existente.

## Implementado, mas desativado online

Contas exclusivas, preferências por conta, fotos e amizades exigem um projeto Supabase exclusivo. `account-config.js` permanece vazio. O teste manual com duas contas reais e entrega de e-mails está pendente; siga [accounts-setup.md](accounts-setup.md). Nenhuma conta ou configuração de outro aplicativo foi reutilizada.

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
- Publicação estática permite convidados/sons/indicadores; não representa ativação das contas online nem conclusão do smoke de produção.

Se essas decisões exigirem revisão, os respectivos limites permanecem: configurar serviços exige o gate manual, mudanças de API exigem atualizar contratos/testes e chamadas em redes restritivas podem precisar de infraestrutura não contratada por esta entrega.
