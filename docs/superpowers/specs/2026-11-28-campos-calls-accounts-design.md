# Campos Calls — contas exclusivas, perfis e qualidade da chamada

Data: 2026-11-28. Estado: desenho e planos aprovados; execução própria na sessão, em cópia isolada e branch exclusiva.

## 1. Intenção e decisões

O usuário quer tornar o Campos Calls pessoal: uma conta própria, cor e preferências salvas, foto de perfil e possibilidade de adicionar amigos. Também quer perceber entradas e saídas sem olhar para a tela e identificar conexões com atraso durante a conversa.

**Decisão expressa do usuário:** as contas serão exclusivas do Campos Calls, sem compartilhar cadastro ou login com o outro aplicativo.

**Requisitos já pedidos:** dez cores, avisos sonoros para entradas/saídas de outras pessoas e do próprio usuário, ping visível, perfil persistente por conta, foto e amigos.

**Propostas técnicas aprovadas pelo usuário:** Supabase em um projeto exclusivo; login por e-mail e senha; convidados continuam permitidos; amigos por solicitação e aceite; navegação e limites descritos abaixo. A aprovação do desenho não substitui autorizações de infraestrutura ou contratação.

## 2. Abordagens consideradas

1. **Projeto Supabase exclusivo do Campos Calls — recomendação técnica.** Auth para contas, Postgres para perfis/amigos e Storage para fotos. Mantém o site no GitHub Pages e separa usuários, sessões e dados do cartão-fidelidade. Exige configurar um novo projeto e respeitar as cotas do serviço.
2. **Compartilhar a base de autenticação do outro app.** Menos configuração inicial, mas acopla identidades e recuperação de acesso. Foi descartado pela escolha de contas exclusivas.
3. **Criar e hospedar um servidor próprio de contas.** Dá mais controle, porém adiciona manutenção de senhas, e-mails, backups e hospedagem. Não é necessário para o escopo atual.

A implementação usará a primeira abordagem se o desenho for aprovado. Nenhum serviço pago, projeto remoto, configuração de autenticação ou alteração no outro aplicativo será criado/executado sem a autorização correspondente. Preparar arquivos de configuração e SQL não equivale a provisionar a infraestrutura.

## 3. Preservar e não fazer

- Preservar a conexão de mídia compartilhada por dupla, microfone/câmera/tela separados, volumes independentes, avatares, destaque, tela cheia e chat.
- Não adicionar Metered, TURN pago, gravação, novas conexões de mídia ou sincronização de chat antigo.
- Não transformar a lista de amigos em mensagens privadas, chamadas automáticas, presença global, convites automáticos ou acesso irrestrito a salas. Na primeira versão, o convite da sala continua sendo compartilhado pelo botão existente.
- Não guardar senhas no JavaScript, em tabelas próprias, nos diagnósticos ou no GitHub. Não colocar service-role/secret key no navegador.
- Não prometer recuperação geral da chamada, confidencialidade contra um anfitrião malicioso ou que ping equivale ao atraso exato da voz.
- Alterar somente arquivos do Campos Calls e documentação/testes correspondentes. Os demais aplicativos da pasta não fazem parte desta mudança.

## 4. Conta e acesso

- A página oferece criar conta, entrar, recuperar senha e continuar como convidado. Não será obrigatório ter conta para participar de uma sala.
- Cadastro: e-mail, senha, nome de usuário único e nome de exibição. Login inicial por e-mail e senha; o @usuário serve para identificação e amigos, não para descobrir e-mails.
- @usuário com 3–24 caracteres ASCII, letras, números e sublinhado, normalizado para minúsculas; reserva única no banco, na transação de criação do usuário. Nome de exibição com até 30 caracteres.
- Confirmar e-mail antes de liberar as funções de conta. Recuperação e confirmação usam os fluxos do Supabase, com retorno para uma URL permitida em `index.html`; não dependem de rotas que o GitHub Pages não serve.
- Usar a sessão gerenciada pelo SDK, armazenamento de sessão exclusivo deste app e políticas de acesso no servidor. Validar sessão e tratar logout, expiração e falhas sem apagar alterações silenciosamente.
- Sair da conta durante uma chamada encerra primeiro a participação na sala, evitando continuar anunciando a identidade anterior. Expiração temporária/falha do serviço de contas não derruba por si só a mídia já conectada; a interface informa a pendência e bloqueia gravações até reautenticar.
- O limite atual de uma chamada por perfil de navegador continua; não prometer, nesta etapa, um bloqueio global de chamadas simultâneas por conta em aparelhos diferentes.

## 5. Perfil e preferências

- Perfil contém @usuário, nome de exibição, foto opcional, ícone alternativo, tema e preferências dos sons de aviso.
- E-mail e preferências não são expostos na busca ou nos pacotes da chamada. Nome de exibição, @usuário e foto são dados de apresentação e poderão ser vistos por quem encontrar o perfil pelo @usuário e pelos participantes da sala. Informar isso ao escolher a foto.
- Convidados mantêm tema/sons/ícone apenas no navegador, em chaves separadas das preferências da conta.
- No login, a preferência salva da conta prevalece sobre a configuração de convidado. Uma conta nova começa em verde, permitindo escolher outro tema no editor de perfil. Não importar ou sobrescrever dados de outra conta.
- A troca de cor é imediata neste dispositivo. A interface distingue salvando, salvo e falha ao salvar. Não dizer que sincronizou se o servidor recusou. Recarregar não deve perder uma preferência que foi confirmada como salva.
- A sincronização entre dispositivos ocorre ao entrar/carregar o perfil; não é necessário propagar em tempo real uma troca de cor para sessões já abertas. A última gravação confirmada vence, com atualizações parciais para não sobrescrever foto/sons ao mudar só o tema.
- Nunca gravar preferências privadas na mensagem de perfil distribuída aos participantes.

## 6. Dez cores e aparência

- Verde padrão, roxo, azul, ciano, turquesa, amarelo, laranja, vermelho, rosa e cinza.
- Manter o visual escuro, com texto legível e contraste adequado. Adaptar botões, fundos tonalizados, contornos, seleção, destaques e chat por variáveis de estilo; não apenas mudar um botão enquanto o restante continua verde.
- As cores semânticas dos estados da conexão e dos erros continuam consistentes: um tema vermelho não significa conexão ruim e um tema verde não significa conexão boa.
- Preferências ficam acessíveis antes e durante a chamada. Os controles devem funcionar no teclado e em telas pequenas, com rótulos de cor e seleção anunciada, sem depender apenas do tom visual.

## 7. Foto de perfil

- Foto é opcional; o ícone atual continua disponível como alternativa e como fallback de erro.
- Aceitar JPEG, PNG ou WebP; rejeitar SVG, animações e arquivos que não possam ser decodificados como imagem. Limite inicial de entrada: 5 MiB; reduzir no cliente para até 256 × 256 e no máximo 256 KiB antes do envio.
- Ao recodificar, descartar metadados do arquivo original. Sem importação por URLs arbitrárias e sem HTML fornecido pelo usuário.
- Bucket exclusivo de avatares com leitura pública para permitir exibição na sala, inclusive para convidados. Esclarecer no editor que a foto é de apresentação pública, não armazenamento privado. Não permitir listagem pública desnecessária.
- Escrita/exclusão somente na pasta do próprio usuário autenticado, com restrições também no Storage. Usar nomes versionados; atualizar o perfil após o upload confirmado e depois limpar o arquivo substituído, sem remover a foto válida se o envio falhar.
- Ao remover a foto, voltar ao ícone. Na chamada, foto aparece quando a câmera está desligada; não substituir a imagem da câmera nem gerar uma nova faixa de vídeo por causa da foto.

## 8. Identidade na chamada

Uma conta salva não pode ser simulada apenas enviando `user_id` pelo PeerJS.

- O usuário autenticado registra no backend um vínculo temporário entre a conta e seu peer ID real. O registro recebe identificador aleatório e validade curta, calculada pelo servidor.
- Enviar aos outros participantes somente a referência desse vínculo, nunca access token, refresh token, e-mail ou senha.
- O anfitrião e os receptores resolvem a referência por uma operação de leitura restrita que exige correspondência com o peer ID real da conexão e validade na admissão. Ela retorna apenas a identidade pública confirmada e os dados necessários do perfil.
- Políticas e funções impedem criar ou alterar um vínculo em nome de outra conta. A tabela não permite enumeração pública dos vínculos. Convidados podem resolver uma referência recebida sem ganhar acesso ao restante da tabela.
- A identidade verificada é mantida apenas naquela participação. Encerramento do peer/sala descarta a identidade local; registros expirados são ignorados e removidos por manutenção limitada. Um vínculo de outra participação não autentica um peer novo.
- Se não houver validação, mostrar explicitamente convidado/não verificado, sem carregar foto ou @usuário autenticado reivindicado pelo pacote. Continuar possível entrar como convidado com aviso, sem inventar sucesso de login.
- Perfil editado durante a chamada usa o mesmo vínculo e busca novamente os campos públicos no backend; estados de microfone/câmera continuam sendo mensagens de sessão, não dados persistentes de perfil.
- Isso autentica a associação do perfil ao peer, não cria senha de sala nem transforma o anfitrião em entidade confiável para todas as mensagens.

## 9. Amigos

- Disponível somente para usuários autenticados com e-mail confirmado.
- Buscar por @usuário exato normalizado. Não oferecer listagem geral de usuários ou busca por e-mail. O retorno contém somente identidade pública; a busca não revela preferências ou dados de acesso.
- Enviar solicitação, listar enviadas/recebidas, cancelar a enviada, aceitar ou recusar a recebida, listar amizades e remover uma amizade.
- Uma única relação por dupla não ordenada de usuários. Impedir autoamizade, duplicatas, solicitações cruzadas simultâneas e aceite por pessoa que não seja a destinatária. Solicitação cruzada deve abrir o pedido recebido existente, não aceitar silenciosamente.
- Recusa/cancelamento não resulta em amizade. Preservar um intervalo de 24 horas antes de novo pedido da mesma dupla para reduzir insistência; isso não exige exibir um histórico de recusas.
- Apenas os envolvidos podem ler seus pedidos/amizades. Operações com concorrência são transacionais no banco, com RLS e/ou funções restritas a `auth.uid()`; não confiar na filtragem da interface.
- Atualização inicial da lista ao abrir o painel e após cada ação, com botão atualizar. Presença online global, bloqueios e notificações push ficam fora desta primeira versão.

## 10. Sons de aviso

- Sons curtos e distintos de entrada e saída, sintetizados localmente, sem downloads ou serviço externo de áudio.
- O próprio usuário ouve confirmação ao ser admitido na sala e ao sair pelo botão. Os demais ouvem uma vez quando um novo participante é admitido ou removido.
- Não emitir vários sons pelas pessoas que já estavam na sala quando alguém entra; mensagens duplicadas e os callbacks `error`/`close` não podem duplicar o aviso.
- Entrada confirma admissão na sala, não a garantia de que o microfone remoto já está reproduzindo. Saída inesperada é anunciada quando a participação é efetivamente encerrada, não apenas porque a sinalização oscilou enquanto a mídia continua funcionando.
- Preferência de ativar/desativar e volume dos avisos (0–100%) separada dos volumes de voz/live. O som não é conectado aos senders WebRTC. Captura de áudio do sistema ou microfone em alto-falantes ainda pode captar sons locais; não prometer impedir isso.
- Preparar o contexto de áudio após interação do usuário e respeitar bloqueios de reprodução. Não repetir sons atrasados em sequência quando o navegador finalmente liberar o áudio. Aviso visual continua disponível se o som estiver bloqueado.
- Não garantir som próprio se a aba for fechada abruptamente ou o processo terminar. O som de saída explícita deve terminar sem atrasar a liberação da câmera/microfone.

## 11. Ping e qualidade

- Indicador por participante remoto com valor em ms e estado textual, mais um resumo da conexão da chamada. O resumo reflete o pior vínculo medido, não um diagnóstico definitivo de qual pessoa tem internet ruim.
- Medir na conexão de mídia existente: RTT do transporte ICE selecionado e, quando disponíveis, perda de pacotes e jitter da faixa de microfone. Não medir o GitHub Pages, DNS, servidor PeerJS ou outra conexão como se fossem a latência da voz.
- Preferir estatísticas nativas do WebRTC; a implementação pode usar uma pequena mensagem de ida/volta no canal de controle já existente quando faltarem dados de RTT, identificando a origem da estimativa. Nunca criar outra conexão para medir.
- Atualizar aproximadamente a cada dois segundos; uma única coleta por conexão, sem sobrepor consultas. Suavizar variações curtas para evitar piscar a cada amostra. Encerrar timers e mensagens pendentes ao sair.
- Faixas propostas para RTT: até 150 ms bom; acima de 150 até 300 ms atenção; acima de 300 ms atraso elevado. Se disponíveis, perda por intervalo acima de 1% ou jitter acima de 30 ms elevam para atenção; acima de 5% ou 60 ms elevam para ruim. Perda deve usar deltas, não contadores acumulados da chamada inteira.
- Estados explícitos: aguardando participante, conectando/medindo, bom, atenção, ruim, desconectado e indisponível. Dados ausentes, inválidos ou antigos não viram zero nem continuam verdes indefinidamente. RTT legítimo muito baixo pode ser exibido como menor que 1 ms.
- Mostrar explicação de que RTT é ida e volta e pode refletir ambos os lados; jitter, perda, dispositivo e buffers também afetam a voz. As faixas são orientação, não uma garantia de qualidade.
- Diagnósticos podem incluir os valores agregados e a origem da medição, mas não candidatos ICE, IPs, tokens ou dados privados do perfil.

## 12. Backend e separação de dados

Estruturas lógicas propostas, com nomes finais e SQL deixados ao implementador:

- `profiles`: ID ligado a `auth.users`, @usuário único, nome de exibição, foto/ícone e datas. Só o dono altera; consultas públicas passam por retornos limitados, sem lista completa.
- `user_preferences`: tema, sons e volume, acessíveis apenas ao dono.
- `friendships`: dupla canônica, solicitante, destinatário, estado e datas; operações transacionais restritas aos envolvidos.
- `call_identities`: vínculo temporário de conta/peer, com acesso próprio e resolução por referência exata, sem exposição de tokens.
- Bucket exclusivo de fotos do perfil, com regras descritas na seção 7.

Habilitar RLS e privilégios mínimos em todas as tabelas. Funções privilegiadas validam o chamador, fixam `search_path`, limitam retornos e não aceitam IDs de proprietário como substituto de `auth.uid()`. Testar acesso anônimo, de outro usuário e do dono. Aplicar limites de frequência/tamanho para busca, vínculos e solicitações; usar os limites/antiabuso do provedor sem prometer proteção ilimitada.

URL do projeto e chave publicável podem ficar na configuração pública; segredos administrativos não. Usar namespace exclusivo de sessão do Campos Calls. Não importar contas, tabelas, fotos ou configurações do cartão-fidelidade. Uma conta nova no Campos Calls não concede acesso ao outro app.

## 13. Falhas e configuração externa

- Sem backend configurado, o modo convidado e as chamadas existentes continuam funcionando; funções de conta exibem indisponibilidade/configuração pendente, não um cadastro fictício local.
- Se a gravação falhar, manter a última versão válida e informar a falha. Não acoplar indisponibilidade de amigos/perfil à continuidade de voz/tela.
- A configuração de produção exige projeto Supabase exclusivo, URLs de retorno de Auth, confirmação/recuperação por e-mail, schema/RLS e bucket. Será necessário acesso autorizado ao painel ou execução dos passos pelo usuário.
- Pode-se começar no plano gratuito se houver cota disponível, mas limites de projetos, autenticação, e-mails, armazenamento e tráfego precisam ser conferidos. Não prometer gratuidade ilimitada nem contratar automaticamente um plano ou serviço de e-mail.
- Sem a infraestrutura ativa e testes reais de dois usuários, não anunciar contas, fotos e amigos como prontos para uso na internet. Testes locais com substitutos não provam RLS ou entrega de e-mail em produção.

## 14. Verificação e publicação

- Manter os 15 testes existentes de layout, erros/permissões de captura e WebRTC, ajustando somente expectativas de visual justificadas.
- Adicionar testes de persistência e isolamento entre convidado/contas, dez temas, login/logout/recuperação, falhas de salvamento, validação/substituição de fotos, fallback de imagem, amizade/concorrência e identidade de peer forjada.
- Testar RLS/Storage e funções contra dois usuários distintos e um cliente anônimo em ambiente isolado, sem contas reais do outro app. Testes não podem enviar e-mails ou criar usuários em produção por acidente.
- Testar sons por evento, deduplicação, mute/volume, bloqueio de autoplay e limpeza; verificar que não são ligados aos senders. Validar manualmente a audição no Chrome/Edge sem afirmar que testes sintéticos cobrem alto-falantes reais.
- Para ping, simular RTT alto, jitter, perda por intervalo, ausência/expiração de dados, timeout e encerramento. A medição não deve chamar `peer.call` nem interromper transmissões simultâneas.
- Executar testes demorados em segundo plano, conforme preferência já expressa pelo usuário, e aguardar notificações sem consultar repetidamente o processo.
- Publicar apenas o conjunto explícito de arquivos do Campos Calls, com versão nova dos assets e preservação de alterações remotas concorrentes. Nunca enviar segredos, arquivos de outros projetos ou resultados de teste.
- A aprovação deste documento libera o planejamento; configuração externa, implementação e publicação devem seguir o plano aprovado e as autorizações de acesso/custo disponíveis.

## 15. Estado do planejamento

- [x] Explorar o código atual e o cadastro do outro aplicativo, sem alterá-los.
- [x] Confirmar a preferência por contas exclusivas do Campos Calls.
- [x] Registrar alternativas e desenho integrado.
- [x] Revisão do desenho por um implementador independente: nenhuma questão importante pendente para planejar a construção.
- [x] Aprovação do desenho pelo usuário: “aprovado, podemos continuar”.
- [x] Elaborar plano de implementação com dependências, testes e configuração externa: planos de contas, sons e qualidade em `docs/superpowers/plans/`.
- [x] Revisão dos planos pelo usuário e escolha do método de execução: implementação própria nesta sessão, com revisão independente ao final.

Detalhes de organização interna dos módulos, rótulos finais, paletas exatas, timbres, índices e implementação dos limites ficam a cargo do implementador, desde que respeitem os comportamentos e limites acima. Mudanças de escopo, novas cobranças ou troca da arquitetura de mídia exigem nova conversa.
