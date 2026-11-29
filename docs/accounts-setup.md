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

O login usa e-mail e senha. A confirmação de e-mail permanece obrigatória. O @usuário é reservado de forma única no banco e não é uma forma de descobrir o e-mail de alguém.

O SDK usa PKCE e sessão com namespace `campos-calls-auth-v1`. Abra o retorno no mesmo navegador em que iniciou o fluxo; se abrir a confirmação em outro dispositivo, volte ao site e faça login normalmente após confirmar o e-mail. Para recuperação de senha com retorno em outro navegador, inicie um novo pedido no navegador em que vai concluir a troca. Não prometer que um namespace de localStorage isola scripts hospedados sob o mesmo origin.

## Antes de ativar em produção

1. Conferir cota disponível de projetos, Auth, envio de e-mails, fotos e tráfego; não contratar automaticamente um serviço.
2. Aplicar as migrações do Campos Calls antes de criar os primeiros usuários. A migração inicial recusa uma base com contas existentes; atualizações posteriores devem usar o histórico de migrações, não repetir a instalação inicial.
3. Habilitar confirmação/recuperação de e-mail e conferir as URLs de retorno acima. Usar somente a configuração do projeto exclusivo.
4. Conferir RLS, privilégios e políticas de Storage com usuários diferentes e um cliente anônimo, conforme os testes isolados.
5. Testar cadastro, confirmação, login e recuperação com dois usuários reais autorizados, depois fotos e solicitações de amizade.

O frontend, o schema e os testes são entregas distintas. Testes com servidor temporário ou endpoints simulados não provam que o projeto de produção está configurado, que há cota ou que os e-mails serão entregues.
