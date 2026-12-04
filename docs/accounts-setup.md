# Configuração de contas exclusivas do Campos Calls

As contas exigem um projeto Supabase **novo e exclusivo deste app**. Não reutilize URL, chave, usuários ou tabelas do cartão-fidelidade. Enquanto `account-config.js` estiver vazio, as chamadas como convidado continuam disponíveis; não existe cadastro local fingindo ser uma conta online.

## Dados públicos de configuração

Após autorização e criação do projeto separado, `account-config.js` recebe somente:

- URL HTTPS do projeto, no formato `https://<referencia>.supabase.co`.
- Chave **publicável** (`sb_publishable_...`) ou a chave antiga com papel `anon`.

Nunca use `sb_secret_...`, `service_role`, senha do banco, access token ou refresh token nesse arquivo, no GitHub ou em mensagens da sala. Não envie a senha administrativa pelo chat. As chaves de teste em `supabase status` também não devem ser publicadas.

## Retornos de autenticação

No projeto exclusivo, as URLs de produção a permitir são:

- Site URL e confirmação: `https://campos3636.github.io/conecta/index.html`
- Recuperação: `https://campos3636.github.io/conecta/index.html?account=recovery`
- Página dedicada de login/confirmação: `https://campos3636.github.io/conecta/login.html`
- Recuperação pela página dedicada: `https://campos3636.github.io/conecta/login.html?account=recovery`

O login usa e-mail e senha. A confirmação de e-mail permanece obrigatória. O @usuário é reservado de forma única no banco e não é uma forma de descobrir o e-mail de alguém.

O SDK usa PKCE e sessão com namespace `campos-calls-auth-v1`. Abra o retorno no mesmo navegador em que iniciou o fluxo; se abrir a confirmação em outro dispositivo, volte ao site e faça login normalmente após confirmar o e-mail. Para recuperação de senha com retorno em outro navegador, inicie um novo pedido no navegador em que vai concluir a troca. Não prometer que um namespace de localStorage isola scripts hospedados sob o mesmo origin.

## Antes de ativar em produção

1. Conferir cota disponível de projetos, Auth, envio de e-mails, fotos e tráfego; não contratar automaticamente um serviço.
2. Aplicar as migrações do Campos Calls antes de criar os primeiros usuários. A migração inicial recusa uma base com contas existentes; atualizações posteriores devem usar o histórico de migrações, não repetir a instalação inicial.
3. Habilitar confirmação/recuperação de e-mail e conferir as URLs de retorno acima. Usar somente a configuração do projeto exclusivo.
4. Conferir RLS, privilégios e políticas de Storage com usuários diferentes e um cliente anônimo, conforme os testes isolados.
5. Testar cadastro, confirmação, login e recuperação com dois usuários reais autorizados, depois fotos e solicitações de amizade.

O frontend, o schema e os testes são entregas distintas. Testes com servidor temporário ou endpoints simulados não provam que o projeto de produção está configurado, que há cota ou que os e-mails serão entregues.

## Migrações e Storage

Aplicar em ordem, somente no projeto exclusivo vazio na primeira instalação:

1. `202611280001_accounts.sql`: perfis, preferências privadas e confirmação obrigatória.
2. `202611280002_avatars.sql`: bucket público `calls-avatars`, limite de 256 KiB, MIME JPEG/PNG/WebP e escrita/exclusão na própria pasta. A listagem não é pública; a visibilidade SQL necessária à exclusão é restrita à operação de excluir.
3. `202611280003_call_identity.sql`: referências de apresentação ligadas ao peer, renovação a cada cinco minutos e validade de dez minutos.
4. `202611280004_friends.sql`: solicitações explícitas, acesso somente aos envolvidos e intervalo de 24 horas após recusa/cancelamento.
5. `202612030001_social_calls.sql`: fundos por conta, presença privada entre amigos e convites/pedidos de entrada temporários. Aprovada para implantação adicional no projeto existente, sem reaplicar as quatro anteriores.

Fotos são públicas por URL conhecida. O cliente rejeita animações, limita a entrada a 5 MiB e recodifica para até 256×256/256 KiB. Isso não transforma o bucket em armazenamento privado.

## Gate manual de produção

- [x] Projeto exclusivo `campos-calls` criado no plano Free, sem contratação automática.
- [x] Quatro migrações aplicadas e URLs HTTPS de retorno configuradas.
- [ ] Duas contas reais autorizadas: cadastro, entrega/abertura de confirmação, login e recuperação de senha.
- [ ] Foto: envio, troca, remoção e apresentação pública para um convidado.
- [ ] Amigos: busca exata, pedido, aceite, recusa/cancelamento e exclusão, com bloqueio de terceiro.
- [ ] Dois contextos com temas diferentes; chamada e compartilhamento sem conexão de mídia adicional.

Não marcar os testes manuais com base em testes automatizados. O projeto `xhdgalyuibrfjlzodtnx` foi provisionado em 2026-11-29; o arquivo público contém apenas URL e chave publicável. Verificação de leitura: e-mail habilitado, confirmação obrigatória, nenhum dado acessível anonimamente em perfis/preferências/amizades. A validação real de cadastro/recuperação e dois usuários continua pendente.

O serviço de e-mail padrão do Supabase é limitado e pode restringir destinatários aos e-mails autorizados da organização. Para cadastros públicos gerais, configurar SMTP próprio e testar a entrega; isso não foi contratado nem configurado automaticamente. Não desativar confirmação de e-mail para contornar essa limitação.

As quatro migrações foram executadas pelo SQL Editor do projeto novo. Não reaplicá-las: alterações futuras precisam de novas migrações aditivas.

A quinta migração foi aplicada em 2026-12-04. Verificação: cinco tabelas novas privadas com RLS e doze funções de fundos/presença/convites. As quatro URLs de retorno acima foram preservadas/configuradas. A chamada atual não é gravada e sua mídia não passa pelo Supabase. Convites/pedidos expiram em dez minutos, tickets em dois minutos e presença em até 90 segundos sem renovação.
