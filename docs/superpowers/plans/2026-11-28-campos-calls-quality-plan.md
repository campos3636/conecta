# Campos Calls Connection Quality Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Exibir ping e qualidade por participante e um resumo honesto da chamada sem abrir outra conexão nem atribuir culpa à internet de uma pessoa.

**Architecture:** `CamposMediaLink` fornece métricas sanitizadas da conexão já existente; um monitor por link calcula deltas, validade e classificação. A UI usa estados textuais e cores semânticas fixas, independentes do tema escolhido. Probes limitados no canal de controle existente cobrem ausência de RTT nativo recente.

**Tech Stack:** JavaScript, WebRTC getStats/DataChannel existentes, Node test runner e Playwright.

**Spec:** `docs/superpowers/specs/2026-11-28-campos-calls-accounts-design.md`, seção 11 e restrições gerais; integração de conta/temas conforme plano principal.

## Global Constraints

- Preservar a conexão de mídia compartilhada por dupla, microfone/câmera/tela separados, volumes independentes, avatares, destaque, tela cheia e chat.
- Medir na conexão de mídia existente; não medir o GitHub Pages, DNS, servidor PeerJS ou outra conexão como se fossem a latência da voz.
- Atualizar aproximadamente a cada dois segundos; uma única coleta por conexão, sem sobrepor consultas. Encerrar timers e mensagens pendentes ao sair.
- RTT: até 150 ms bom; acima de 150 até 300 ms atenção; acima de 300 ms atraso elevado.
- Perda por intervalo acima de 1% ou jitter acima de 30 ms elevam para atenção; acima de 5% ou 60 ms elevam para ruim.
- Dados ausentes, inválidos ou antigos não viram zero nem continuam verdes indefinidamente.
- Diagnósticos não incluem candidatos ICE, IPs, tokens ou dados privados do perfil; testes demorados rodam em segundo plano.
- Usar isolamento e protocolo de commit do plano principal. Não mudar o protocolo de mídia 3 para adicionar uma mensagem opcional retrocompatível.

## Review Focus

- Reinício ICE/troca de SSRC zera contadores: não exibir perda negativa ou pico falso (Task 1).
- Estatísticas sem par selecionado, com RTT antigo ou sem campo RTT: probe válido ou indisponível, nunca zero de fallback (Task 1).
- Métricas NaN/Infinity/negativas e echo falso/atrasado: descartar, sem travar a chamada ou validar medição forjada (Task 1).
- Consulta pendente termina após dispose/reentrada: não atualizar tiles da sessão seguinte ou deixar timers (Tasks 1–2).
- Grupo com um vínculo ruim/sem medição e outros bons: resumo não pode afirmar boa conexão completa (Task 2).

---

## Arquivos e contratos

- Criar `connection-quality.js`, `tests/connection-quality.test.cjs`, `tests/calls-quality.test.cjs`.
- Modificar `media-link.js:21-56,190-250`, `app.js:282-380,576-592,615-627`, `style.css`, `index.html`, `sala.html`, `server.js`, `README.md`.
- `MediaLink.connectionStats()->Promise<RawQuality>` retorna `{connection,rttMs:number|null,rttSource:'ice'|'rtcp'|null,rttRevision:string|null,packetsReceived:number|null,packetsLost:number|null,jitterMs:number|null,rtpCounterKey:string|null,timestamp:number}`. Somente campos agregados; identifica o par ICE via `transport.selectedCandidatePairId`, nunca soma todos os pares. RTP é a faixa de microfone remota, não screenAudio/câmera.
- `MediaLink.probeRTT(timeoutMs=6000)->Promise<number|null>` limita a um probe pendente, mede ida e volta em relógio monotônico local e descarta eco desconhecido. Protocolo opcional `{type:'quality-probe'|'quality-echo',nonce:uuid}` usa o envelope já existente e não transmite horário/IP.
- `CamposConnectionQuality.createMonitor({link,clock,onUpdate,setInterval,clearInterval})->{start(),getSnapshot(),dispose()}`; `QualitySnapshot={state,rttMs,lossPercent,jitterMs,source:'ice'|'rtcp'|'datachannel'|null,updatedAt}`. Estados `measuring|good|attention|poor|disconnected|unavailable`; `summarize(snapshots)->{state,rttMs,measured,total}` adiciona `waiting` sem peers e `partial` se faltar medição de algum vínculo sem estado ruim mais grave.
- `classify({rttMs,lossPercent,jitterMs})->'good'|'attention'|'poor'|'unavailable'` é pura e exportada para testes, assim como `summarize`; os demais módulos usam globals em browser sem bundler.

### Task 1: Métricas do transporte correto, probes e classificação robusta

**Files:** criar `connection-quality.js`, `tests/connection-quality.test.cjs`; modificar `media-link.js`.

**Interfaces:** produzir os contratos acima, com callbacks independentes do watchdog de vídeo. Cada monitor mantém apenas uma leitura própria em andamento; não alterar a lógica de contadores/handshake de tela para instalar a medição.

- [ ] **1. Escrever RED**: fixar limites com `assert.equal(classify({rttMs:150}),'good')`, `151→attention`, `300→attention`, `301→poor`, `lossPercent:1.01→attention`, `5.01→poor`, `jitterMs:30.01→attention`, `60.01→poor`; null/NaN/Infinity/negativos não viram zero. Métricas auxiliares boas sem RTT ainda não autorizam declarar ping/qualidade boa; métricas auxiliares ruins podem alertar sem RTT. Relatório com dois pares seleciona só o transport ativo; contador zerado/SSRC novo reinicia baseline; jitter é convertido de segundos para ms. Fixture local de RTCDataChannel verifica nonce desconhecido, spam, timeout, múltiplos callers e dispose.
- [ ] **2. Executar RED**: `node --test tests/connection-quality.test.cjs` em segundo plano; esperar APIs ausentes, não erro de rede real.
- [ ] **3. Implementar** `connectionStats` com leitura nativa e fallback de RTT RTCP do microfone quando associável sem ambiguidade. Usar `rttRevision` baseada em contador de respostas/medições ou mudança de valor para detectar frescor; não assumir timestamp de relatório fresco como prova de RTT recém-medido. Uma medição nativa expira após 20 s sem progresso verificável. Se ausente/antiga, tentar probe no canal já aberto, no máximo um a cada 2 s; receptor responde no máximo uma vez por segundo e só a nonce UUID/string limitada. Não fazer retry de permissões ou `peer.call`.
- [ ] **4. Implementar** monitor a cada 2 s, mediana dos últimos cinco RTTs válidos, perda por delta `lost/(received+lost)*100`, baseline separado por `rtpCounterKey` e reset de contadores. Probe sem resposta expira em 6 s; quando conexão falhar/fechar, invalidar imediatamente. Primeira consulta/sem dados é medindo/indisponível, não green. `dispose` invalida geração, resolve pendências como null e remove listeners/timers.
- [ ] **5. Verificar GREEN** com o comando da tarefa e `npm.cmd test` em segundo plano. Testar compartilhamentos/recovery ainda no mesmo RTCPeerConnection; mensagens opcionais desconhecidas continuam sendo ignoradas pelo protocolo antigo.
- [ ] **6. Commit**: `feat: measure existing media transport quality without extra calls`.

### Task 2: Ping por participante, resumo parcial e diagnóstico seguro

**Files:** criar `tests/calls-quality.test.cjs`; modificar `app.js`, `style.css`, `server.js`, `index.html`, `sala.html`, `README.md`.

**Interfaces:** criar `connectionMonitors:Map<peerId,monitor>` e callbacks de render por participação; `renderConnectionQuality(id,snapshot)` aplica só se o link monitorado ainda for o atual; `renderConnectionSummary()` usa `summarize`. Relatório adiciona `connections:[{participant,state,rttMs,lossPercent,jitterMs,source}]` sem relatório WebRTC bruto.

- [ ] **1. Escrever RED**: UI remota mostra `42 ms`, `280 ms · Atenção`, `Atraso elevado` e `<1 ms` quando legítimo; nenhuma medida mostra `Medindo…`/`Indisponível`. Sem peers mostra `Aguardando participantes`; par bom+indisponível dá resumo parcial e par bom+ruim dá ruim. Tema roxo/vermelho não altera cores semânticas. Consulta atrasada da participação antiga não recria tile/indicador; fechar sala limpa o Map. Assertar `samePC===true`, `newMediaCalls===0`, flags de mic e streams de telas intactos durante atualização de ping.
- [ ] **2. Executar RED**: `node --test tests/calls-quality.test.cjs` em segundo plano; esperar ausência dos indicadores.
- [ ] **3. Integrar** monitor após `setupCall`, manter atualização pendente até existir tile e descartá-la se o peer sair. Texto acessível junto ao nome e resumo no cabeçalho, visíveis mesmo sem compartilhamento de tela; não depender do painel de screen diagnostics estar aberto. Explicar RTT de ida/volta e fatores de voz por ajuda textual; não culpar automaticamente um usuário. O resumo considera todos os participantes esperados, incluindo conexões ainda não medidas. Limpar monitors em `clearMediaLink`, `removeMember` e `leave`, sem duplicar sons de saída.
- [ ] **4. Verificar GREEN**: testes da tarefa, `npm.cmd test`, revisão independente final e smoke de dois navegadores. Conferir diagnóstico contra regex de IP/candidatos/tokens e medir em dois dispositivos reais quando disponíveis; simulação local não prova a qualidade da internet do usuário. Aplicar versão final `connection-quality-1` às páginas/assets/relatório e manter compatibilidade de mídia.
- [ ] **5. Commit/revisar/publicar** pelo protocolo do plano principal: head remoto esperado e `force:false`, arquivos explícitos, Pages aguardado em segundo plano e conteúdo/versão conferidos. Se contas ainda dependerem de configuração, informar o estado real de cada entrega, sem anunciar tudo como finalizado.

## Autorrevisão

Spec 11 coberta por Tasks 1–2; cinco riscos de Review Focus têm testes atribuídos. RTT, jitter e perda têm unidades e thresholds explícitos; ausência/frescor não se confundem com zero. Nenhum ping usa servidor HTTP, cria transporte adicional, altera permissões de captura ou substitui os watchdogs de vídeo já testados.
