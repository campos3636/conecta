# Campos Calls Accounts, Profiles and Friends Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entregar contas exclusivas, dez temas persistentes, fotos e amizades sem tornar o cadastro obrigatório nem interromper as chamadas existentes.

**Architecture:** Supabase exclusivo fornece Auth, Postgres com RLS e Storage; arquivos JavaScript pequenos estendem a página estática e o PeerJS atual. Preferências privadas nunca são distribuídas na sala; uma referência temporária verificável associa a identidade pública ao peer real. Falha de conta não encerra uma chamada já estabelecida.

**Tech Stack:** JavaScript sem bundler, CSS, Node test runner, Playwright, PeerJS 1.5.4, `@supabase/supabase-js` 2.119.2 (Node >=22; ambiente consultado: v26.13.0), CLI Supabase 3.4.0 em ambiente de testes com Docker.

**Spec:** `docs/superpowers/specs/2026-11-28-campos-calls-accounts-design.md` (aprovada pelo usuário em 2026-11-28).

## Global Constraints

- Preservar a conexão de mídia compartilhada por dupla, microfone/câmera/tela separados, volumes independentes, avatares, destaque, tela cheia e chat.
- Não adicionar Metered, TURN pago, gravação, novas conexões de mídia ou sincronização de chat antigo.
- @usuário com 3–24 caracteres ASCII, letras, números e sublinhado, normalizado para minúsculas; nome de exibição com até 30 caracteres.
- Verde padrão, roxo, azul, ciano, turquesa, amarelo, laranja, vermelho, rosa e cinza.
- Foto: JPEG, PNG ou WebP; entrada até 5 MiB; saída até 256 × 256 e 256 KiB; sem SVG ou animações.
- Apenas os envolvidos podem ler seus pedidos/amizades; intervalo de 24 horas após recusa/cancelamento antes de novo pedido da mesma dupla.
- Não colocar service-role/secret key no navegador; não importar contas ou configuração do cartão-fidelidade.
- Executar testes demorados em segundo plano e aguardar notificações, sem consultar repetidamente o processo.
- Sem infraestrutura ativa e testes reais, não anunciar contas/fotos/amigos como disponíveis em produção. Nenhuma contratação automática.

## Review Focus

- Resposta de gravação/login/upload da conta A chega depois da troca para B: não aplicar nem enviar dados de A para B (Tasks 2–4).
- localStorage bloqueado, corrompido ou sem espaço: modo convidado e chamadas continuam, sem carregar preferências de outra conta (Task 3).
- Participante entra após dez minutos ou recebe referência de identidade expirada/forjada: renovação válida ou indicação de convidado, nunca confiança no UUID alegado (Task 5).
- Cadastros ou solicitações cruzadas concorrentes e acesso direto por terceiro: unicidade transacional, aceite explícito e RLS continuam válidos (Tasks 1 e 6).
- PNG/WebP animado, imagem enorme, URL externa ou falha entre upload e gravação: rejeição/fallback e foto anterior preservada (Task 4).

---

## Entregas e isolamento

Este é o plano principal. Após ele, executar os planos independentes de [sons](2026-11-28-campos-calls-notifications-plan.md) e [qualidade](2026-11-28-campos-calls-quality-plan.md), que podem ser validados sem o Supabase de produção. Não separar a amizade do serviço de contas do qual ela depende.

A raiz atual contém vários aplicativos, não é um repositório Git e não há `git`, `docker` ou `supabase` disponíveis no PATH consultado. Antes da execução, usar a skill `using-git-worktrees` para estabelecer isolamento. Não inicializar Git nesta raiz nem importar os outros apps. Se não houver suporte nativo a worktree, usar uma cópia exclusiva dos arquivos do Campos Calls em `C:\Users\roger\AppData\Local\Temp\opencode\campos-calls-<identificador>` e registrar checkpoints por GitHub API em uma branch de trabalho nova, sem alterar `main`/Pages. Instalações ou acesso a painéis exigem a autorização apropriada.

**Protocolo de commit por tarefa:** em repositório isolado, adicionar somente os caminhos listados na tarefa e criar um commit. Sem Git local, criar árvore/commit na branch exclusiva via GitHub API, conferir o head esperado e atualizar a referência com `force:false`, como nas publicações anteriores. Nunca usar `git add .`, copiar toda a raiz ou publicar `main` antes do gate de entrega.

## Mapa de arquivos

| Arquivo | Responsabilidade |
| --- | --- |
| `account-config.js` | URL/chave publicável vazias por padrão, sem segredo; configuração pública exclusiva deste app. |
| `account-client.js` | Carregamento não bloqueante do SDK, sessão, Auth, operações do próprio perfil e RPC autenticado. |
| `account-ui.js` | Painel acessível de conta/perfil, formulários, preferências e estados de salvamento. |
| `preferences.js`, `themes.css` | Preferências isoladas por dono e paletas; código puro exportável para Node e globals no browser, sem build. |
| `profile-image.js` | Validação/recodificação e validação de caminhos de avatar, sem Auth ou UI de amigos. |
| `call-identity.js` | Registro, renovação, resolução e descarte da associação conta/peer. |
| `friends.js` | Operações e painel de solicitações/amizades. |
| `supabase/config.toml`, `supabase/migrations/*.sql` | Configuração de desenvolvimento e migrações aditivas, políticas, funções e bucket. |
| `tests/helpers/calls.cjs`, `tests/helpers/accounts.cjs` | Harness compartilhado de chamadas e backend simulado, sem tocar serviços externos de conta. |
| `tests/accounts-*.test.cjs`, `tests/backend/accounts.integration.cjs` | Testes de cliente/UI e integração real isolada; backend não entra acidentalmente no glob padrão. |
| `.github/workflows/accounts-security.yml` | Testes com Supabase/Docker efêmeros em runner, sem credenciais de produção. |
| `app.js`, `index.html`, `sala.html`, `style.css`, `server.js` | Pontos de integração existentes; não reescrever a mídia. |

## Contratos compartilhados

Todos são JavaScript; os tipos abaixo documentam interfaces, não exigem TypeScript.

- `Preferences = {theme:string, soundsEnabled:boolean, soundVolume:number}`; defaults `{theme:'green',soundsEnabled:true,soundVolume:50}`. IDs: `green,purple,blue,cyan,teal,yellow,orange,red,pink,gray`.
- `PublicProfile = {id,username,displayName,avatar,avatarPath}`; `avatar` usa os oito IDs já existentes em `app.js`; `avatarPath` é nulo ou `<user-id>/<uuid>.webp`/`.jpg`/`.png`. E-mail não pertence a esse tipo.
- `AccountSnapshot = {status:'unconfigured'|'loading'|'guest'|'confirmation-required'|'authenticated'|'reauth-required'|'error', userId:string|null, profile:PublicProfile|null, preferences:Preferences|null}`. Não contém tokens/senhas; assinantes recebem cópia limitada.
- `CamposAccount.createService({config,loadClient?})` retorna `start()`, `getSnapshot()`, `subscribe(listener)->unsubscribe`, `signUp({email,password,username,displayName})`, `signIn({email,password})`, `requestPasswordReset(email)`, `finishPasswordReset(password)`, `signOut()`, `saveProfile(patch,{expectedUserId})`, `savePreferences(patch,{expectedUserId})`, `rpc(name,args,{expectedUserId}?)`, `uploadAvatar(path,blob,{expectedUserId})`, `deleteAvatar(path,{expectedUserId})`, `dispose()`. Operações assíncronas retornam Promise e recusam dono inesperado; erros expostos são sanitizados.
- `loadClient(config,{storageKey,redirectUrl})->Promise<SupabaseClient>` é a fronteira de injeção de testes; a implementação padrão carrega o SDK e chama `createClient` com PKCE, persistência/renovação de sessão e detecção de retorno habilitadas. O harness de conta pode substituir essa factory, nunca um hook global de produção que aceite sessão fictícia.
- `CamposPreferences.createStore({storage,writeRemote})` retorna `getSnapshot()->{owner:'guest'|string,values:Preferences,saveState:'idle'|'saving'|'saved'|'error'}`, `activateGuest()`, `activateAccount(userId,values)`, `set(patch)->Promise<{saved:boolean}>`, `subscribe(listener)->unsubscribe`. `writeRemote(userId,patch)->Promise<Preferences>` chama `savePreferences` com `expectedUserId` congelado. Geração de dono invalida respostas antigas.
- `CamposAccountUI.mount({account,preferences,beforeSignOut,onPublicProfileChanged})` retorna `{destroy()}`; `beforeSignOut` encerra a sala antes de limpar a sessão. As factories apenas definem APIs até serem montadas por `app.js`.

### Task 1: Backend exclusivo com invariantes testáveis

**Files:** criar `supabase/config.toml`, `supabase/migrations/202611280001_accounts.sql`, `tests/backend/accounts.integration.cjs`, `.github/workflows/accounts-security.yml`; modificar `package.json`, `package-lock.json`, `.gitignore`, `README.md`.

**Interfaces:** criar `profiles(id,username,display_name,avatar,avatar_path,updated_at)` e `user_preferences(user_id,theme,sounds_enabled,sound_volume,updated_at)`. RPCs `save_my_profile(patch jsonb)->public-profile`, `save_my_preferences(patch jsonb)->preferences`, `find_profile(username text)->public-profile|null`, com `auth.uid()`/e-mail confirmado como autoridade. Reservar username no trigger de signup e manter atualizações parciais.

Fixture somente de teste: `createBackendFixture()->Promise<{A,B,C,anonymous,signup,countCanonicalPairs,cleanup}>`; clientes A/B/C expõem `readPreferences(userId)`, `patchPreferences(patch)` e `rpc(name,args)`. `signup(data)` retorna `{ok,userId,errorCode}` e `countCanonicalPairs(id1,id2)->Promise<number>` usa privilégio administrativo apenas no stack local. Preparar dados, limpar e capturar erros sem revelar chaves.

- [ ] **1. Escrever testes RED** de cadastro simultâneo com mesmo username, dono/terceiro/anon, campos excessivos, usuário não confirmado e defaults. Fixar, por exemplo, `assert.equal(results.filter(x=>x.ok).length,1)` para a colisão; `assert.equal(await B.readPreferences(A.id),null)`; `assert.deepEqual(await A.patchPreferences({theme:'purple'}),{theme:'purple',soundsEnabled:true,soundVolume:50})`. A fixture administra usuários exclusivamente em Supabase local, usa e-mails `.invalid` e não imprime tokens.
- [ ] **2. Executar RED**: criar `test:accounts-backend = node --test tests/backend/accounts.integration.cjs`; recusar URL não loopback antes de qualquer request. Em runner Ubuntu 24.04 com Docker, iniciar `npx --yes supabase@3.4.0 start` e rodar `npm run test:accounts-backend`. Sem migração, esperar tabelas/RPC ausentes; ausência de Docker local é bloqueio de infraestrutura, não RED funcional nem PASS.
- [ ] **3. Implementar** migração transacional/aditiva, unicidade case-insensitive, whitelist de campos, checks dos limites e RLS; consultas públicas somente por RPC com retorno limitado e sem enumeração. `find_profile` exige usuário confirmado, @ exato e limite de 30 consultas/minuto por usuário, controlado no servidor. Fixar `search_path`, revogar grants gerais e negar mutação em massa/dados de terceiros.
- [ ] **4. Verificar GREEN**: `npm run test:accounts-backend` no ambiente isolado; testar SQL como roles reais, não apenas inspecionar o texto da migração. Workflow permite branch `feature/campos-*` e execução manual; testa somente stack efêmera local, mascara segredos de teste, não usa GitHub Secrets de produção. Ignorar `.env.accounts.local`; não instalar Docker/Git sem autorização.
- [ ] **5. Commit** somente dos arquivos desta tarefa na branch de trabalho: `feat: add isolated account backend and security tests`.

### Task 2: Cliente de conta, autenticação e sessão sem bloquear convidados

**Files:** criar `account-config.js`, `account-client.js`, `tests/helpers/accounts.cjs`, `tests/accounts-auth.test.cjs`; modificar `package.json`, `package-lock.json`, `server.js`, `index.html`, `sala.html`.

**Interfaces:** produzir `CamposAccount` e `AccountSnapshot` do contrato; `window.CAMPOS_ACCOUNTS_CONFIG={url:'',publishableKey:''}` no template. SDK 2.119.2 como devDependency exata para testes; carregar o UMD dessa versão sob demanda no browser, com timeout de 4 s, sem `defer` remoto que bloqueie o boot do app.

- [ ] **1. Escrever RED**: testes unitários `accounts: missing config keeps guests usable`, `confirmation and recovery return to index.html`, `stale A login cannot replace B`, `expired session prevents writes without ending media`. Asserções: `assert.equal(snapshot.status,'unconfigured')`; nenhum request de conta com config vazia; nenhuma mensagem contém access/refresh token; retorno de A atrasado não altera `snapshot.userId===B.id`; expiração não chama nenhum encerramento de mídia no spy do consumidor. Mockar a factory de cliente somente no harness; abortar requests de conta externos não previstos. A integração real com a chamada será coberta pelo Task 5, sem depender de um helper que só será criado no Task 3.
- [ ] **2. Executar RED** em segundo plano: `node --test tests/accounts-auth.test.cjs`; esperar export inexistente ou comportamento ausente, não falha de rede externa.
- [ ] **3. Implementar** o contrato, validação de configuração, `auth.getUser()` para sessão validada, PKCE/redirect de recuperação em `index.html?account=recovery`, confirmação e atualização de senha. Namespace de sessão `campos-calls-auth-v1`; não confundir namespace com isolamento de segurança entre páginas do mesmo origin. Tokens ficam restritos ao SDK; snapshot público não é uma cópia do objeto de sessão. Requests/generation guard impedem respostas de dono anterior. Falha do SDK/serviço oferece erro e modo convidado.
- [ ] **4. Verificar GREEN** com o comando anterior e `npm.cmd test`; adicionar assets novos à allowlist explícita de `server.js`. Registrar rotas de Auth permitidas no guia, sem abrir o painel ou reutilizar URL/chave do outro app.
- [ ] **5. Commit** dos arquivos da tarefa: `feat: add independent account session and recovery client`.

### Task 3: Dez temas, preferências por dono e editor de perfil acessível

**Files:** criar `preferences.js`, `themes.css`, `account-ui.js`, `tests/helpers/calls.cjs`, `tests/accounts-preferences.test.cjs`; modificar `tests/calls.test.cjs`, `app.js:9-55,471-501,660-706`, `style.css`, `server.js`, `index.html`, `sala.html`.

**Interfaces:** produzir `CamposPreferences` e `CamposAccountUI.mount` dos contratos; `normalizePreferences(value)->Preferences`, `THEMES:[{id,label}]`, `applyTheme(id,root=document.documentElement)`. Extrair o harness existente sem mudar a semântica: `createCallHarness()->{start(),stop(),client(t,room,host?,name?,avatar?,options?),count(page,n),remoteScreenReady(page,id)}`.

- [ ] **1. Escrever RED**: `ten themes affect surfaces and remain local`, `confirmed save survives account reload`, `A completion after B login is ignored`, `storage corruption and quota do not break guests`, `failed remote save is not reported as saved`. Asserções: `THEMES.length===10`; desconhecido normaliza para green; roxo em um contexto não altera o verde de outro; alterar só tema preserva sons/nome/foto; snapshot de B não recebe gravação concluída de A. Trocar roxo→rosa rapidamente com salvamento lento mantém rosa no preview e no servidor após confirmar, sem resposta antiga retroceder a UI. Incluir navegação por teclado, contraste dos textos principais e viewport 390×844 sem overflow.
- [ ] **2. Executar RED** em segundo plano: `node --test tests/accounts-preferences.test.cjs`; verificar que falha pelo tema/store/UI inexistentes.
- [ ] **3. Implementar** store com cache de convidado `campos-calls-guest-preferences-v1`, leitura protegida e fallback em memória; conta carregada prevalece sem copiar preferências entre donos. Serializar gravações parciais de preferências por dono e manter preview da intenção mais recente, sem resposta de um save anterior fazê-lo retroceder; estado salvo só quando a última intenção estiver confirmada. Proteger também o getter de `localStorage` e a leitura/escrita de `browserId` nas linhas 9–10 de `app.js`, que hoje podem abortar todo o app: usar UUID em memória se não houver persistência, mantendo `navigator.locks`. Testar a página com getter bloqueado e quota excedida, não apenas o store isolado. Aplicar CSS vars a fundos, botões, chat, foco, destaque e avatares; manter estados semânticos independentes. Preservar o verde padrão atual, inclusive fundo computado do teste existente. Ícone de convidado e de conta têm donos separados.
- [ ] **4. Implementar** painel acessível (abrir/fechar, Escape, foco devolvido ao botão) com entrar/cadastrar/recuperar/alterar senha, editar nome/@/ícone, temas, sons e volume. Os formulários usam o Task 2; fechar painel não encerra chamada; logout chama `beforeSignOut`. Renderizar nome com `textContent`; nunca interpolar HTML do usuário. Assinar mudanças do store e exibir salvando/salvo/erro sem mentir sobre sincronização.
- [ ] **5. Verificar GREEN**: comando da tarefa e `npm.cmd test`; os 15 casos antigos devem continuar passando com o harness extraído. Configuração ausente não pode gerar dialogs inesperados nem impedir uma chamada.
- [ ] **6. Commit** dos caminhos da tarefa: `feat: add private profile preferences and ten local themes`.

### Task 4: Fotos públicas opcionais com substituição segura

**Files:** criar `profile-image.js`, `supabase/migrations/202611280002_avatars.sql`, `tests/accounts-avatar.test.cjs`; modificar `account-client.js`, `account-ui.js`, `app.js:30-49,282-342`, `style.css`, `server.js`, `index.html`, `sala.html`, `tests/backend/accounts.integration.cjs`.

**Interfaces:** `CamposProfileImage.prepareAvatar(file)->Promise<Blob>`, `avatarURL(config,path)->string|null`, `replaceAvatar({account,file,expectedUserId})->Promise<PublicProfile>`, `removeAvatar({account,expectedUserId})->Promise<PublicProfile>`. Bucket público `calls-avatars`; path `<uid>/<uuid>.webp` ou fallback JPEG/PNG.

- [ ] **1. Escrever RED**: rejeitar SVG/GIF/APNG/WebP animado, extensão/MIME enganosa, arquivo ilegível, >5 MiB e imagem com >40 milhões de pixels antes do canvas; saída deve satisfazer `size<=256*1024`, largura/altura `<=256`, sem EXIF original. Falhar upload/gravação mantém avatar anterior; logout/troca A→B durante processamento cancela a publicação em B. `avatarURL` recusa path externo/traversal. Falha de `<img>` volta ao ícone, sem trocar a faixa da câmera.
- [ ] **2. Executar RED**: `node --test tests/accounts-avatar.test.cjs` em segundo plano; esperar recurso ausente. Usar fixtures locais minúsculas para animação/headers e dimensões simuladas, sem baixar fotos reais.
- [ ] **3. Implementar** validação/recodificação, revogação de object URLs e upload versionado. Bucket permite só JPEG/PNG/WebP e até 256 KiB; inserts/deletes só em pasta própria, sem updates públicos/listagem geral. `save_my_profile` só aceita `avatar_path` nulo ou objeto existente no bucket e na pasta do próprio usuário; testar tentativa direta de apontar para arquivo alheio/URL externa. Atualizar `avatar_path` somente após upload; erro posterior faz limpeza best-effort do arquivo novo, nunca do antigo válido; remover foto limpa primeiro referência e depois blob. Avisar que a foto do perfil é pública.
- [ ] **4. Verificar GREEN**: testes da tarefa, `npm.cmd test` e gate backend (escrita/exclusão de outro dono negadas, leitura pública por URL conhecida, listagem anônima negada). Não usar foto alegada por pacote PeerJS antes do Task 5; perfil próprio pode mostrar preview confirmado no editor.
- [ ] **5. Commit**: `feat: add validated public profile avatars with safe replacement`.

### Task 5: Associar conta verificada ao peer real e integrar a sala

**Files:** criar `call-identity.js`, `supabase/migrations/202611280003_call_identity.sql`, `tests/accounts-call-identity.test.cjs`; modificar `app.js:30-55,360-395,418-501,576-592`, `tests/helpers/calls.cjs`, `tests/backend/accounts.integration.cjs`, `server.js`, `index.html`, `sala.html`.

**Interfaces:** `CamposCallIdentity.create({account,clock,setInterval,clearInterval})->{begin(peerId),resolve(reference,actualPeerId),refresh(peerId),end(),dispose()}`; begin/refresh retornam `Promise<string|null>`, resolve retorna `Promise<PublicProfile|null>`. RPCs `register_call_identity(peer_id text,reference uuid default null)->{reference,expires_at}`, `resolve_call_identity(reference uuid,peer_id text)->public-profile|null`, `revoke_my_call_identity(reference uuid)->void`.

- [ ] **1. Escrever RED**: conta forjada por `user_id`/foto no pacote não é exibida; referência de outro peer/expirada retorna null; logout encerra participação; sessão expirada/falha do backend não para tela/voz; resposta de resolução após saída/reentrada é ignorada. Relógio simulado: renovar vínculo a cada 5 min, TTL servidor 10 min; quem entra depois de 11 min vê o perfil correto após renovação. Nenhum pacote/diagnóstico contém e-mail, tokens ou preferências privadas.
- [ ] **2. Executar RED**: `node --test tests/accounts-call-identity.test.cjs` em segundo plano; confirmar falha pela ausência de verificação, sem criar contas reais.
- [ ] **3. Implementar** tabela privada e RPCs: UUID aleatório, peer ID até 200 caracteres, TTL de 10 min do servidor, referência/peer imutáveis na renovação do dono, usuário confirmado, registro até 12/minuto por dono; resolução até 120/minuto por referência, resposta pública limitada. Revogar na saída; limpeza limitada de expirados no registro; ninguém lista vínculos por RPC. Renovação mantém a mesma referência apenas enquanto aquele peer permanece na sala.
- [ ] **4. Integrar** referência em join/welcome/member/profile sem mudar o protocolo RTP 3. `verifiedProfiles:Map<peerId,PublicProfile>` é separado dos estados de câmera/microfone. Usar `conn.peer`/`call.peer` real para a resolução; no anfitrião, descartar IDs de remetente fornecidos pelo cliente. Resolver sem bloquear a admissão/mídia: mostrar validando/convidado inicialmente, timeout 3 s e aviso, depois aplicar identidade somente se a participação ainda for a mesma. Nas mensagens, enviar só referência, ícone e flags de sessão. Login de um convidado durante a chamada registra a identidade do peer atual, sem refazer a mídia; renovação do token não recria a participação. Edições públicas são buscadas novamente usando a referência válida; mudanças de foto não chamam `replaceTrack` nem `peer.call`.
- [ ] **5. Verificar GREEN**: teste da tarefa, `npm.cmd test` e backend real; testar simultaneidade, entrada tardia, serviço indisponível e descarte de timers. Não anunciar selo de conta baseado apenas em dados enviados pelo anfitrião.
- [ ] **6. Commit**: `feat: bind public account identity to an admitted media peer`.

### Task 6: Amizades privadas com solicitações transacionais

**Files:** criar `friends.js`, `supabase/migrations/202611280004_friends.sql`, `tests/accounts-friends.test.cjs`; modificar `account-ui.js`, `style.css`, `server.js`, `index.html`, `sala.html`, `tests/backend/accounts.integration.cjs`.

**Interfaces:** RPCs `list_my_friends()->{friends,incoming,outgoing}`, `request_friend(target_username text)->{status,relationship_id}`, `respond_friend(relationship_id uuid,action text)->void` (`accept|decline|cancel|remove`). `CamposFriends.create({account})->{search(username),list(),request(username),respond(id,action)}`; `mount({container,account})->{destroy()}` para UI de amigos.

- [ ] **1. Escrever RED**: autoamizade, duplicata, pedidos cruzados simultâneos, terceiro tentando aceitar/excluir, limites de frequência e cooldown. Fixar `assert.equal(await countCanonicalPairs(A,B),1)`; pedido cruzado retorna pedido recebido sem aceitar; somente destinatário aceita; após recusa/cancelamento antes de 24 h retorna `COOLDOWN`. Busca por e-mail/listagem de todos deve falhar; guest não acessa amigos.
- [ ] **2. Executar RED**: `node --test tests/accounts-friends.test.cjs` em segundo plano e testes backend isolados; esperar recurso ausente, nunca efetuar requests ao banco do outro app.
- [ ] **3. Implementar** dupla canônica única, transições com bloqueio/transaction e RLS; negar writes diretos e usar RPC validada por `auth.uid()`. Máximo 20 pedidos/hora por dono; manter cooldown sem expor histórico. Busca exata usa `find_profile` do Task 1. Painel carrega ao abrir, após ações e pelo botão atualizar; descarta respostas de conta anterior. Sem presença global, mensagens privadas ou convites automáticos.
- [ ] **4. Verificar GREEN**: comando anterior, backend real e `npm.cmd test`; cobrir corrida de request/respond/remove no servidor, não só stub de UI. Mostrar falha do serviço sem fechar a chamada atual.
- [ ] **5. Commit**: `feat: add explicit friend requests with private access rules`.

### Task 7: Ativação controlada, revisão e gate de publicação

**Files:** criar `docs/accounts-setup.md`, `tests/accounts-release.test.cjs`; modificar `README.md`, `account-config.js` somente com dados publicáveis autorizados, `index.html`, `sala.html`, `app.js` (versão do diagnóstico), e os planos conforme progresso.

**Interfaces:** pacote estático completo e documentado; `account-config.js` vazio continua sendo uma configuração válida de modo convidado. Versões de publicação: `accounts-1`, depois `call-notifications-1`, depois `connection-quality-1`; sempre a mesma versão em scripts/CSS relevantes e no relatório de diagnóstico de cada entrega. Não publicar versões antes dos gates.

- [ ] **1. Escrever teste RED de release** em `tests/accounts-release.test.cjs`: todos os módulos referenciados existem/retornam 200, versão coerente nas duas páginas, config sem segredo, modo convidado inicia com SDK indisponível, relatórios/pacotes não expõem tokens ou dados de outros apps. Registrar manualmente requisitos de envio de confirmação/recuperação e dois usuários reais, sem marcar como já testados.
- [ ] **2. Rodar RED** em segundo plano: `node --test tests/accounts-release.test.cjs`; falhar em dependência/versão realmente ausente, não por exigir configuração de produção no teste comum.
- [ ] **3. Documentar e preparar ativação**: projeto exclusivo, revisão de cota/preço, aplicação das quatro migrações, URLs de retorno em HTTPS, confirmação/recuperação de e-mail, bucket e limites. Só configurar o projeto depois de acesso/autorização; não pedir senha administrativa no chat e não tocar no cartão-fidelidade. CI com Docker efêmero deve ter passado mesmo que não exista Docker no PC. Se o backend não estiver provisionado, deixar funções online explicitamente indisponíveis e explicar o bloqueio em vez de fingir conclusão.
- [ ] **4. Rodar gate GREEN**: `npm.cmd test` em segundo plano, workflow de segurança com `gh run watch` em segundo plano e smoke manual autorizado de cadastro/confirmar/login/recuperação, foto e amizade entre dois usuários exclusivos. Validar também nome/foto pública para convidado, cores diferentes entre contextos, e WebRTC sem conexões adicionais. Fazer a revisão independente adequada ao método de execução escolhido e corrigir bloqueadores antes do merge.
- [ ] **5. Commit e publicar** somente arquivos explícitos do Campos Calls, docs, migrações e lockfiles; comparar head remoto, preservar alterações concorrentes e usar `force:false`. Aguardar Pages em segundo plano; conferir os arquivos servidos e a versão no navegador. Não enviar `.env`, resultados de teste, `node_modules` ou arquivos de outros projetos. Não declarar pronta a parte online se o smoke real estiver pendente.

## Autorrevisão do plano

- Cobertura: spec 1–9/12–14 → Tasks 1–7; spec 10 → plano de sons; spec 11 → plano de qualidade. Convites da sala, chat e arquitetura de mídia ficam preservados, não reimplementados.
- Consistência: `Preferences`, `AccountSnapshot`, paths do bucket e nomes de RPC definidos acima são os contratos dos planos seguintes; testar migração e cliente juntos. Ausência de configuração é um estado suportado, não um sucesso simulado.
- Execução pendente: o usuário aprovou o desenho, mas ainda deve revisar os planos e escolher execução própria na sessão ou por subagentes antes do primeiro código de produto.
