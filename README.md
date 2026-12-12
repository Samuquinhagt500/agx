# AGX — Controle de Escala de Obras (Eletricista)

Aplicação cliente-servidor com visual dark glassmorphism, rodando em Docker na porta **8088**.

## Estrutura de arquivos

| Arquivo | Função |
|---------|--------|
| `server.js` | Backend Node.js + Express + SQLite (`sql.js`) |
| `lib/db.js` | Abertura do banco, esquema base, migrações e integridade |
| `lib/migrations.js` | Lista numerada de migrações (fonte da versão do esquema) |
| `lib/backups.js` | Backup consistente, manifesto/hash, retenção e restauração |
| `lib/scheduler.js` | Agendamento do backup diário |
| `lib/zip.js` | ZIP mínimo sem dependências (download/restauração) |
| `lib/version.js` | Leitura de `version.json` (fonte única da versão) |
| `lib/logger.js` | Log com data/hora |
| `version.json` | **Fonte única** da versão do app (`app`) e do esquema (`schema`) |
| `tests/fase1.test.js` | Testes automatizados da Fase 1 |
| `tests/fase2a.test.js` | Testes da fila offline, idempotência, conflito e exclusão |
| `tests/fase2b.test.js` | Testes de modelos de serviço |
| `Dockerfile` | Imagem Docker do AGX |
| `docker-compose.yml` | Orquestração (porta 8088, volumes de dados e backups, healthcheck) |
| `package.json` | Dependências e scripts |
| `index.html` | Interface principal (PWA) |
| `glass.css` | Estilos dark glassmorphism |
| `api.js` | Camada HTTP e sincronização em lote |
| `offline.js` | Fila IndexedDB, fotos offline e cópia local |
| `app.js` | Lógica da aplicação, status, fila, modelos e ditado |
| `export.js` | Exportação PDF/Excel (local → CDN fallback) |
| `db.js` | Mantido para compatibilidade |
| `manifest.json`, `sw.js`, `icons/*.svg` | PWA |
| `vendor/` | Bibliotecas locais (preenchido via `install-vendor.ps1`) |

## Versão única

A versão do aplicativo e a versão do esquema ficam somente em **`version.json`**:

```json
{ "app": "1.3.1", "schema": 3 }
```

- O servidor lê esse arquivo no boot e injeta a versão em `index.html` e `sw.js`.
- `/api/health` devolve `appVersion`, `schemaVersion` e `schemaTargetVersion`.
- O nome do cache do Service Worker é `agx-<versão>`; caches antigos são apagados na ativação.
- O schema declarado precisa ser igual à maior migração em `lib/migrations.js`; se não for, o servidor não inicia (proteção contra versões trocadas).

Ao publicar uma mudança de esquema: crie uma nova migração numerada em `lib/migrations.js`, aumente `schema` em `version.json` e aumente `app` também. **Nunca edite uma migração já publicada.**

## Variáveis de ambiente

| Variável | Padrão | Descrição |
|----------|--------|-----------|
| `PORT` | `3000` | Porta interna do servidor |
| `DATA_DIR` | `/data` | Banco (`agx.db`) e fotos (`uploads/`) |
| `BACKUP_DIR` | `<DATA_DIR>/backups` | Destino dos pacotes de backup |
| `BACKUP_TIME` | `03:30` | Horário local do backup automático diário (`HH:MM`) |
| `TZ` | fuso do container | Ex.: `America/Sao_Paulo` para o horário do backup seguir o horário local |
| `BACKUP_RETENTION_DAILY` | `7` | Quantos backups automáticos diários manter |
| `BACKUP_RETENTION_WEEKLY` | `4` | Quantos semanais manter |
| `BACKUP_RETENTION_MONTHLY` | `6` | Quantos mensais manter |

No `docker-compose.yml` o destino padrão é o volume **`agx_backups`** montado em `/backups`, fora do volume de dados `agx_data`.

## 1. Enviar a pasta para o servidor OpenMediaVault (100.86.109.110)

Via SSH (a partir de qualquer máquina com acesso Tailscale):

```bash
# No servidor, crie a pasta do projeto
mkdir -p ~/agx

# Envie a pasta do Windows para o servidor (exemplo via scp)
scp -r C:\Users\seuusuario\AGX\* usuario@100.86.109.110:~/agx/
```

Ou copie via SFTP / painel do OpenMediaVault.

## 2. Rodar com Docker

Na janela SSH do servidor (`100.86.109.110`):

```bash
cd ~/agx
docker compose up -d --build
```

O AGX ficará disponível em: **http://100.86.109.110:8088**

O Compose agora tem `healthcheck` e os volumes `agx_data` (dados) e `agx_backups` (backups).

## 3. Verificar logs

```bash
docker logs -f agx
```

O log registra com data/hora: inicialização e versão, migrações aplicadas, backups concluídos/falhados, restaurações, retenção e erros da API.

## 4. Parar / reiniciar

```bash
docker compose stop
docker compose start
docker compose down
```

## 5. Instalar no celular (PWA)

1. Abra o Chrome no celular e acesse: `http://100.86.109.110:8088`
2. Toque no menu ⋮ → **"Adicionar à tela inicial"**
3. O AGX abrirá como um aplicativo standalone.

## 6. Status do servidor

Na sidebar, uma bolinha indica o status:
- 🟢 Verde = servidor online e respondendo
- 🔴 Vermelho = servidor offline / sem conexão / Tailscale desligado

A verificação ocorre a cada 15 segundos e também ao carregar/salvar dados.

## 7. Persistência de dados

Os dados ficam no volume Docker `agx_data`, mapeado para `/data` dentro do container. O banco é SQLite (`agx.db`) e as fotos ficam em `/data/uploads`. O container tem `restart: unless-stopped`.

## 8. Backup, download e restauração

### Como funciona

- O backup usa uma cópia consistente do banco em memória (`sql.js`), nunca cópia do arquivo com o sistema escrevendo.
- Cada pacote contém: `agx.db`, a pasta `uploads/` (fotos) e `manifest.json` com versão do app, versão do esquema, data/hora, contagens de obras/lançamentos/fotos, tamanho e **SHA-256 de cada arquivo**.
- Antes de aplicar migrações e antes de qualquer restauração, um backup é criado automaticamente (`pre-migration` / `pre-restore`).
- A rotina de retenção remove apenas backups automáticos (`scheduled`) excedentes: 7 diários, 4 semanais e 6 mensais. Backups manuais, pré-migração e pré-restauração **não** são apagados por ela (remova manualmente, pela pasta de backups, se necessário).
- Falha de backup fica registrada no log e visível na tela **Dados** até um novo backup concluir.

### Pela interface (recomendado)

1. Abra **Dados**.
2. **Fazer backup agora** cria um pacote manual no servidor.
3. **Baixar último backup** ou o botão **Baixar** de um item da lista gera um `.zip`.
4. **Restaurar backup...** aceita um `.zip` baixado; ou use **Restaurar** em um backup que já está no servidor.
5. A interface mostra a data do backup e o que será substituído antes de confirmar. O servidor valida manifesto, hash, `PRAGMA integrity_check` e versão do esquema; se algo estiver inválido, nada é alterado.

### Destino dos arquivos

- No Docker: volume `agx_backups` (`/backups` dentro do container). Para guardar em outro disco do host, troque no Compose por um bind mount, por exemplo `- /srv/agx-backups:/backups`.
- Fora do Docker: `BACKUP_DIR` ou `<DATA_DIR>/backups`.

### Restauração de emergência (sem interface)

Baixe o `.zip` pela interface, pare o container e preserve o estado atual:

```bash
docker compose stop
docker compose cp agx:/data/. ./data-antes-restauracao
```

Depois descompacte o `.zip` em uma pasta com `agx.db`, `uploads/` e `manifest.json` e copie o conteúdo para o container:

```bash
docker compose cp ./backup-extraido/. agx:/data
docker compose start
```

Confira `/api/health` e a tela **Dados**. Prefira a restauração pela interface, que valida hash/integridade e já cria o backup pré-restauração automaticamente.

## 9. Atualizar e voltar uma versão

### Antes de atualizar (obrigatório)

Faça uma cópia manual de segurança do volume de dados, além dos backups automáticos:

```bash
cd ~/agx
docker compose stop
mkdir -p ~/agx-copias
docker compose cp agx:/data/. ./agx-data-antes-atualizacao
tar czf ~/agx-copias/agx-data-$(date +%Y%m%d-%H%M).tar.gz -C ./agx-data-antes-atualizacao .
rm -rf ./agx-data-antes-atualizacao
ls -lh ~/agx-copias/
docker compose start
```

> Copiar com o container parado evita pegar o banco no meio de uma escrita.

Baixe também um backup pela interface (Dados → Baixar último backup). Guarde o `.zip` fora do servidor.

### Atualizar

```bash
cd ~/agx
docker compose up -d --build
docker compose logs --tail=40
docker compose ps
```

O healthcheck deve ficar `healthy`. Se o servidor recusar iniciar por esquema incompatível (log: `Banco de dados na versão de esquema ... este código conhece até ...`), **não** force nem edite o banco: restaure o código anterior ou um backup compatível.

### Voltar uma versão

1. Pare o container: `docker compose stop`.
2. Restaure o código anterior da pasta `~/agx` (cópia de segurança/versão anterior).
3. Restaure o banco pelo pacote `pre-migration` gerado automaticamente ou pelo `.zip` baixado antes da atualização (interface **Dados → Restaurar backup...**).
4. Suba com `docker compose up -d --build`.
5. Confirme `/api/health` e os totais na tela **Dados**.

Se precisar voltar o volume inteiro, extraia o `~/agx-copias/agx-data-*.tar.gz` e use `docker compose cp` para copiar de volta para `agx:/data` com o container parado.

## 10. Testes automatizados

```bash
npm test
```

Cobrem: migração única/segunda inicialização; banco mais novo que o código; pacote de backup com manifesto/hash/totais e fotos; restauração válida; pacote adulterado recusado sem alterar dados; backups pré-migração/pré-restauração; retenção; `/api/health` com versões; migração das colunas offline preservando lançamentos antigos; criação idempotente por `client_id` e `op_id`; reenvio sem duplicar; conflito de revisão sem sobrescrever; exclusão em lápide que não ressuscita; foto offline idempotente; validação de lote; modelos de serviço persistentes.

Os testes usam diretórios temporários (`DATA_DIR`/`BACKUP_DIR` próprios) e **nunca** tocam no banco real.

## 11. Exportação offline

As bibliotecas `jsPDF`, `jspdf-autotable` e `xlsx` são carregadas primeiro da pasta `vendor/` e, se ausentes, fazem fallback para CDN. Sem internet e sem arquivos em `vendor/`, a exportação exibe um aviso claro em vez de falhar silenciosamente.

## 12. Trabalho offline (Fase 2A)

- Lan�amentos criados, editados ou exclu�dos sem conex�o v�o para uma fila no **IndexedDB** (n�o `localStorage`), com tipo, dados, data, tentativas e �ltimo erro.
- Cada lan�amento tem um `client_id` UUID pr�prio. O servidor usa esse identificador e o `op_id` do lote para responder `accepted`, `duplicated`, `conflict` ou `error` sem duplicar dados.
- A sincroniza��o acontece ao reconectar, ao salvar e pelo bot�o **Dados ? Fila offline ? Sincronizar agora**. Uma opera��o s� sai da fila depois da confirma��o do servidor.
- Se o servidor j� mudou o mesmo lan�amento, a fila mostra **Conflito** com a escolha **Usar aparelho** ou **Usar servidor**. Nada � sobrescrito em sil�ncio.
- Exclus�o offline grava uma l�pide (`deleted_at`) no servidor; uma sincroniza��o atrasada n�o recria o lan�amento.
- Fotos ficam no IndexedDB com um identificador pr�prio (`client_photo_id`), limite de **5 MB por foto** e envio uma �nica vez ao lan�amento correto. Falta de espa�o gera aviso claro.
- O topo mostra **Sincronizado / Offline / Pendente / Conflito**. A tela **Dados** tem o bloco **Fila offline** com reenvio, descarte, resolu��o de conflito e **Exportar pend�ncias** (JSON com opera��es e fotos em base64).
- O app mant�m uma c�pia local de obras, lan�amentos recentes, modelos e contagem de fotos para abrir e trabalhar sem rede.

## 13. Duplicar dia, modelos, sugest�es e ditado (Fase 2B)

- **Duplicar dia**: escolha a data de origem e o destino. O di�logo mostra a quantidade, avisa se j� existem lan�amentos iguais no destino e cria novos registros com novos `client_id`, passando pela fila offline. Fotos n�o s�o duplicadas.
- **Modelos de servi�o**: no formul�rio de entrada, use **Salvar modelo**; o modelo fica no aparelho e � enviado ao servidor. Toque em um modelo para aplicar obra, turno e descri��o. Sem conex�o, ele fica marcado e � enviado ao reconectar.
- **Sugest�es**: abaixo da observa��o aparecem descri��es recentes e textos de modelos. Um toque acrescenta a sugest�o ao texto atual, sem apagar o que j� foi escrito.
- **Ditado por voz**: o bot�o **Ditar** usa o reconhecimento do navegador em `pt-BR`. Se o navegador n�o oferecer suporte, o bot�o fica oculto. O texto reconhecido � **acrescentado** � observa��o e nunca substitui o conte�do existente.
