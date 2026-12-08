# Controladoria — réplica local

Este repositório contém o código da réplica de desenvolvimento. Ele inclui as telas, o banco, os convites, a configuração visual da MCP e o código das rotinas de sincronização. A réplica usa um banco Supabase local e armazena suas configurações em um arquivo SQLite local.

Para trabalhar no Codex, crie um fork deste repositório no seu GitHub e abra o fork no Codex. Faça as mudanças em uma branch e abra um pull request para enviar as alterações ao projeto da réplica. O código das rotinas de sincronização está em `src/lib/conta-azul-scheduler.server.ts` e `infrastructure/conta-azul-scheduler/`.

Ao adicionar ou remover um arquivo, inclua a alteração no Git e execute `node scripts/gerar-indice-codigo.mjs` para atualizar a lista de arquivos que a MCP mostra no chat.

## Como iniciar

1. Instale Node.js 24 e abra o Docker Desktop com contêineres Linux.
2. Execute `npm ci` e depois `npm run replica`.
3. Abra `http://127.0.0.1:5175`. O terminal mostra o login gerado para esta instalação.

O primeiro uso carrega dados fictícios no banco local em `http://127.0.0.1:55421`. Se você tiver um pacote privado autorizado, use uma instalação separada e coloque a pasta `dados/` na raiz antes de iniciar. Nas execuções seguintes, suas alterações ficam no banco local.

Edite somente este repositório e trabalhe no ambiente local. A sincronização com a Conta Azul fica desativada. Mantenha os dados, as credenciais e o arquivo protegido fora dos commits, das issues e dos anexos do GitHub.
