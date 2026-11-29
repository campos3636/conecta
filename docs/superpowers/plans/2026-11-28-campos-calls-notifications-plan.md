# Campos Calls Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Avisar por som e texto quando o próprio usuário ou outros participantes entram e saem, com preferências independentes do áudio da conversa.

**Architecture:** Um emissor local sintetiza tons e um monitor de participação deduplica eventos da sala existente. Consome o store do plano de contas; funciona com as preferências locais de convidado mesmo sem backend configurado.

**Tech Stack:** JavaScript, Web Audio, Node test runner, Playwright e PeerJS existente; sem arquivos de áudio ou serviço novo.

**Spec:** `docs/superpowers/specs/2026-11-28-campos-calls-accounts-design.md`, seção 10 e restrições gerais; contrato de preferências em `2026-11-28-campos-calls-accounts-plan.md`.

## Global Constraints

- Preservar a conexão de mídia compartilhada por dupla, microfone/câmera/tela separados, volumes independentes, avatares, destaque, tela cheia e chat.
- Sons curtos e distintos de entrada e saída, sintetizados localmente, sem downloads ou serviço externo de áudio.
- Preferência de ativar/desativar e volume dos avisos (0–100%) separada dos volumes de voz/live.
- Não garantir som próprio se a aba for fechada abruptamente ou o processo terminar.
- Executar testes demorados em segundo plano e aguardar notificações, sem consultar repetidamente o processo.
- Usar isolamento e protocolo de commit definidos no plano de contas; nenhuma publicação de `main` sem o gate.

## Review Focus

- `error`, `close` e mensagem `left` repetidos: uma única saída audível (Task 2).
- Lista inicial com vários participantes ou duplicação de `welcome`: somente a própria entrada, sem sequência de chegadas antigas (Task 2).
- AudioContext suspenso ou `resume()` recusado: fallback visual e nenhum replay em lote ao liberar áudio (Tasks 1–2).
- Sair/cancelar antes da admissão ou confirmação de login atrasada: não emitir entrada nem saída fictícia (Task 2).
- Reentrada rápida na mesma sala: callbacks da sessão anterior não geram sons na nova participação (Task 2).

---

## Arquivos e contratos

- Criar `call-notifications.js`: APIs puras/instanciáveis, exportação Node e `window.CamposNotifications`; não mover a lógica de mídia de `app.js`.
- Criar `tests/call-notifications.test.cjs` e `tests/calls-notifications.test.cjs`; consumir `tests/helpers/calls.cjs` do plano principal.
- Modificar `app.js:418-501,576-592`, `style.css`, `index.html`, `sala.html`, `server.js`, `README.md`.
- `createPlayer({getPreferences,createContext,onBlocked})->{unlock(),play(kind),dispose()}`; `play('enter'|'leave')->boolean` só agenda som se contexto running e preferência habilitada. `unlock()->Promise<boolean>` exige gesto e captura rejeições.
- `createMembershipNotifier({player,onNotice})->{begin(sessionId,selfId),admitSelf(initialIds),memberJoined(id),memberLeft(id),end({explicit,reason}),dispose()}`. Usa Set por participação, não por nome; `end` limpa imediatamente o roster mas permite terminar um som já agendado. `reason` é `user|room-ended|cancelled|error`; não emitir saída própria antes de ter sido admitido.
- Preferências consumidas: `CamposPreferences` do plano principal, `.getSnapshot().values` com `{soundsEnabled,soundVolume}` e `.subscribe`. Sem backend, persistir no mesmo store de convidado, nunca criar um segundo sistema de preferências.

### Task 1: Emissor de tons com volume e bloqueio respeitados

**Files:** criar `call-notifications.js`, `tests/call-notifications.test.cjs`; modificar `server.js`, `index.html`, `sala.html`.

**Interfaces:** produzir `createPlayer` descrito acima; contexto próprio de avisos, ligado apenas à saída local, nunca a MediaStreamDestination/senders.

- [ ] **1. Escrever RED**: som desligado/volume 0 agenda zero notas; volume 100 usa ganho limitado; contexto suspenso recusa play e chama onBlocked uma vez; desbloqueio não repete sons antigos; dispose não deixa osciladores/listeners ativos. Fixar `assert.equal(eventsAfterUnlock,0)` e `assert.equal(senderConnections.length,0)` em spies separados da saída local.
- [ ] **2. Executar RED**: `node --test tests/call-notifications.test.cjs` em segundo plano; esperar módulo/API ausentes, não uma falha de dispositivo.
- [ ] **3. Implementar** entrada com duas notas senoidais 660→880 Hz e saída 660→440 Hz; duração total <=350 ms, envelope suave, ganho máximo 0,12 multiplicado por `soundVolume/100`. Preferências são lidas no evento, não congeladas no login. Capturar erros de AudioContext; desbloqueio após gesto, sem fila retroativa; finalizar osciladores e permitir fechamento do contexto após os tons pendentes.
- [ ] **4. Verificar GREEN** com o comando anterior; controles de sons já presentes no editor usam o store único, sem mudar o volume de `audioNodes` ou os filtros de microfone.
- [ ] **5. Commit**: `feat: synthesize local membership cues with independent volume`.

### Task 2: Eventos reais e uma única confirmação por participação

**Files:** modificar `call-notifications.js`, `app.js:418-501,576-592`, `style.css`, `README.md`; criar `tests/calls-notifications.test.cjs`.

**Interfaces:** produzir `createMembershipNotifier`; integrar hooks em `showMeeting`, admissão do anfitrião, mensagens `member`/`left` e `leave({explicit=false,reason='error'}={})`. Botão sair e logout informado chamam `leave({explicit:true,reason:'user'})`; fim real da sala usa `reason:'room-ended'` e avisa uma vez o usuário já admitido; cancelamentos/erros anteriores à admissão não tocam saída.

- [ ] **1. Escrever RED** para os cinco casos de Review Focus. Com dois guests já presentes, um terceiro deve ouvir `['enter']`, enquanto os antigos ouvem uma única entrada; fechar um guest produz uma saída por receptor, mesmo repetindo close/error/left. Anfitrião encerra a sala: cada participante já admitido ouve uma saída própria, sem segundo som pelo mesmo encerramento. `assert.equal(micEnabledBefore,micEnabledAfter)`; `assert.equal(mediaCallsBefore,mediaCallsAfter)` por aviso duplicado; atrasar welcome da sessão antiga após `leave` não toca nada.
- [ ] **2. Executar RED**: `node --test tests/calls-notifications.test.cjs` em segundo plano; observar ausência de eventos antes da integração.
- [ ] **3. Integrar** um notifier por `callSessionId` (UUID por participação, separado do `screenSession`), emissão a partir da mudança real do Set/roster e geração da sessão. `welcome` semeia roster silenciosamente e admite self uma vez; duplicata não reinicia mídia nem chama novamente `peer.call`. `removeMember` só anuncia se existia. Oscilação de sinalização enquanto mídia continua não equivale a saída. Mensagem visual `#membership-status` com `aria-live=polite`, fora da seção de chamada, identifica entrada/saída e permanece visível ao sair; bloqueio de áudio oferece ativar sons por clique, sem limpar o aviso de captura de tela atual nem interromper mídia. Liberação de dispositivos é imediata, sem await do som de saída.
- [ ] **4. Verificar GREEN**: comando da tarefa e `npm.cmd test`, em segundo plano; validar manualmente os timbres e bloqueio de autoplay no Chrome/Edge, anotando que fechar uma aba não garante som próprio. Aplicar versão `call-notifications-1` em páginas/assets/relatório somente para a entrega aprovada.
- [ ] **5. Commit/revisar/publicar** pelos mesmos gates do Task 7 do plano principal: nenhuma falha de regressão, nenhuma conexão nova de mídia, somente arquivos explícitos e Pages conferido. Se a entrega for combinada à de qualidade, publicar apenas a versão final conjunta, nunca versões intermediárias quebradas.

## Autorrevisão

Spec 10 coberta por Tasks 1–2, incluindo saída própria, convidados, preferências da conta, mensagens duplicadas, autoplay e encerramento de recursos. O som não é ligado ao envio de mídia, mas áudio do sistema/alto-falantes ainda pode recapturá-lo; não prometer isolamento físico. Não criar alarmes de perda de sinalização ou outros eventos não aprovados.
