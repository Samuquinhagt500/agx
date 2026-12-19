# AGX Controle de Escala de Obras (Eletricista)

Aplicaçãoo cliente-servidor com visual dark glassmorphism, rodando em Docker na porta **8088**.

## Estrutura de arquivos

| Arquivo | Função |
|---------|--------|
| `server.js` | Backend Node.js + Express + SQLite (`sql.js`) |
| `lib/db.js` | Abertura do banco, esquema base, migraÃ§Ãµes e integridade |
| `lib/migrations.js` | Lista numerada de migraÃ§Ãµes (fonte da versÃ£o do esquema) |
| `lib/backups.js` | Backup consistente, manifesto/hash, retenÃ§Ã£o e restauraÃ§Ã£o |
| `lib/scheduler.js` | Agendamento do backup diÃ¡rio |
| `lib/zip.js` | ZIP mÃ­nimo sem dependÃªncias (download/restauraÃ§Ã£o) |
| `lib/version.js` | Leitura de `version.json` (fonte Ãºnica da versÃ£o) |
| `lib/logger.js` | Log com data/hora |
| `version.json` | **Fonte Ãºnica** da versÃ£o do app (`app`) e do esquema (`schema`) |
| `tests/fase1.test.js` | Testes automatizados da Fase 1 |
| `tests/fase2a.test.js` | Testes da fila offline, idempotÃªncia, conflito e exclusÃ£o |
| `tests/fase2b.test.js` | Testes de modelos de serviÃ§o |
| `Dockerfile` | Imagem Docker do AGX |
| `docker-compose.yml` | OrquestraÃ§Ã£o (porta 8088, volumes de dados e backups, healthcheck) |
| `package.json` | DependÃªncias e scripts |
| `index.html` | Interface principal (PWA) |
| `glass.css` | Estilos dark glassmorphism |
| `api.js` | Camada HTTP e sincronizaÃ§Ã£o em lote |
| `offline.js` | Fila IndexedDB, fotos offline e cÃ³pia local |
| `app.js` | LÃ³gica da aplicaÃ§Ã£o, status, fila, modelos e ditado |
| `export.js` | ExportaÃ§Ã£o PDF/Excel (local â†’ CDN fallback) |
| `db.js` | Mantido para compatibilidade |
| `manifest.json`, `sw.js`, `icons/*.svg` | PWA |
| `vendor/` | Bibliotecas locais (preenchido via `install-vendor.ps1`) |

## VersÃ£o Ãºnica

A versÃ£o do aplicativo e a versÃ£o do esquema ficam somente em **`version.json`**:

```json
{ "app": "1.3.1", "schema": 3 }
```

- O servidor lÃª esse arquivo no boot e injeta a versÃ£o em `index.html` e `sw.js`.
- `/api/health` devolve `appVersion`, `schemaVersion` e `schemaTargetVersion`.
- O nome do cache do Service Worker Ã© `agx-<versÃ£o>`; caches antigos sÃ£o apagados na ativaÃ§Ã£o.
- O schema declarado precisa ser igual Ã  maior migraÃ§Ã£o em `lib/migrations.js`; se nÃ£o for, o servidor nÃ£o inicia (proteÃ§Ã£o contra versÃµes trocadas).

Ao publicar uma mudanÃ§a de esquema: crie uma nova migraÃ§Ã£o numerada em `lib/migrations.js`, aumente `schema` em `version.json` e aumente `app` tambÃ©m. **Nunca edite uma migraÃ§Ã£o jÃ¡ publicada.**

## VariÃ¡veis de ambiente

| VariÃ¡vel | PadrÃ£o | DescriÃ§Ã£o |
|----------|--------|-----------|
| `PORT` | `3000` | Porta interna do servidor |
| `DATA_DIR` | `/data` | Banco (`agx.db`) e fotos (`uploads/`) |
| `BACKUP_DIR` | `<DATA_DIR>/backups` | Destino dos pacotes de backup |
| `BACKUP_TIME` | `03:30` | HorÃ¡rio local do backup automÃ¡tico diÃ¡rio (`HH:MM`) |
| `TZ` | fuso do container | Ex.: `America/Sao_Paulo` para o horÃ¡rio do backup seguir o horÃ¡rio local |
| `BACKUP_RETENTION_DAILY` | `7` | Quantos backups automÃ¡ticos diÃ¡rios manter |
| `BACKUP_RETENTION_WEEKLY` | `4` | Quantos semanais manter |
| `BACKUP_RETENTION_MONTHLY` | `6` | Quantos mensais manter |

No `docker-compose.yml` o destino padrÃ£o Ã© o volume **`agx_backups`** montado em `/backups`, fora do volume de dados `agx_data`.

## 1. Enviar a pasta para o servidor OpenMediaVault (100.86.109.110)

Via SSH (a partir de qualquer mÃ¡quina com acesso Tailscale):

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

O AGX ficarÃ¡ disponÃ­vel em: **http://100.86.109.110:8088**

O Compose agora tem `healthcheck` e os volumes `agx_data` (dados) e `agx_backups` (backups).

## 3. Verificar logs

```bash
docker logs -f agx
```

O log registra com data/hora: inicializaÃ§Ã£o e versÃ£o, migraÃ§Ãµes aplicadas, backups concluÃ­dos/falhados, restauraÃ§Ãµes, retenÃ§Ã£o e erros da API.

## 4. Parar / reiniciar

```bash
docker compose stop
docker compose start
docker compose down
```

## 5. Instalar no celular (PWA)

1. Abra o Chrome no celular e acesse: `http://100.86.109.110:8088`
2. Toque no menu â‹® â†’ **"Adicionar Ã  tela inicial"**
3. O AGX abrirÃ¡ como um aplicativo standalone.

## 6. Status do servidor

Na sidebar, uma bolinha indica o status:
- ðŸŸ¢ Verde = servidor online e respondendo
- ðŸ”´ Vermelho = servidor offline / sem conexÃ£o / Tailscale desligado

A verificaÃ§Ã£o ocorre a cada 15 segundos e tambÃ©m ao carregar/salvar dados.

## 7. PersistÃªncia de dados

Os dados ficam no volume Docker `agx_data`, mapeado para `/data` dentro do container. O banco Ã© SQLite (`agx.db`) e as fotos ficam em `/data/uploads`. O container tem `restart: unless-stopped`.

## 8. Backup, download e restauraÃ§Ã£o

### Como funciona

- O backup usa uma cÃ³pia consistente do banco em memÃ³ria (`sql.js`), nunca cÃ³pia do arquivo com o sistema escrevendo.
- Cada pacote contÃ©m: `agx.db`, a pasta `uploads/` (fotos) e `manifest.json` com versÃ£o do app, versÃ£o do esquema, data/hora, contagens de obras/lanÃ§amentos/fotos, tamanho e **SHA-256 de cada arquivo**.
- Antes de aplicar migraÃ§Ãµes e antes de qualquer restauraÃ§Ã£o, um backup Ã© criado automaticamente (`pre-migration` / `pre-restore`).
- A rotina de retenÃ§Ã£o remove apenas backups automÃ¡ticos (`scheduled`) excedentes: 7 diÃ¡rios, 4 semanais e 6 mensais. Backups manuais, prÃ©-migraÃ§Ã£o e prÃ©-restauraÃ§Ã£o **nÃ£o** sÃ£o apagados por ela (remova manualmente, pela pasta de backups, se necessÃ¡rio).
- Falha de backup fica registrada no log e visÃ­vel na tela **Dados** atÃ© um novo backup concluir.

### Pela interface (recomendado)

1. Abra **Dados**.
2. **Fazer backup agora** cria um pacote manual no servidor.
3. **Baixar Ãºltimo backup** ou o botÃ£o **Baixar** de um item da lista gera um `.zip`.
4. **Restaurar backup...** aceita um `.zip` baixado; ou use **Restaurar** em um backup que jÃ¡ estÃ¡ no servidor.
5. A interface mostra a data do backup e o que serÃ¡ substituÃ­do antes de confirmar. O servidor valida manifesto, hash, `PRAGMA integrity_check` e versÃ£o do esquema; se algo estiver invÃ¡lido, nada Ã© alterado.

### Destino dos arquivos

- No Docker: volume `agx_backups` (`/backups` dentro do container). Para guardar em outro disco do host, troque no Compose por um bind mount, por exemplo `- /srv/agx-backups:/backups`.
- Fora do Docker: `BACKUP_DIR` ou `<DATA_DIR>/backups`.

### RestauraÃ§Ã£o de emergÃªncia (sem interface)

Baixe o `.zip` pela interface, pare o container e preserve o estado atual:

```bash
docker compose stop
docker compose cp agx:/data/. ./data-antes-restauracao
```

Depois descompacte o `.zip` em uma pasta com `agx.db`, `uploads/` e `manifest.json` e copie o conteÃºdo para o container:

```bash
docker compose cp ./backup-extraido/. agx:/data
docker compose start
```

Confira `/api/health` e a tela **Dados**. Prefira a restauraÃ§Ã£o pela interface, que valida hash/integridade e jÃ¡ cria o backup prÃ©-restauraÃ§Ã£o automaticamente.

## 9. Atualizar e voltar uma versÃ£o

### Antes de atualizar (obrigatÃ³rio)

FaÃ§a uma cÃ³pia manual de seguranÃ§a do volume de dados, alÃ©m dos backups automÃ¡ticos:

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

Baixe tambÃ©m um backup pela interface (Dados â†’ Baixar Ãºltimo backup). Guarde o `.zip` fora do servidor.

### Atualizar

```bash
cd ~/agx
docker compose up -d --build
docker compose logs --tail=40
docker compose ps
```

O healthcheck deve ficar `healthy`. Se o servidor recusar iniciar por esquema incompatÃ­vel (log: `Banco de dados na versÃ£o de esquema ... este cÃ³digo conhece atÃ© ...`), **nÃ£o** force nem edite o banco: restaure o cÃ³digo anterior ou um backup compatÃ­vel.

### Voltar uma versÃ£o

1. Pare o container: `docker compose stop`.
2. Restaure o cÃ³digo anterior da pasta `~/agx` (cÃ³pia de seguranÃ§a/versÃ£o anterior).
3. Restaure o banco pelo pacote `pre-migration` gerado automaticamente ou pelo `.zip` baixado antes da atualizaÃ§Ã£o (interface **Dados â†’ Restaurar backup...**).
4. Suba com `docker compose up -d --build`.
5. Confirme `/api/health` e os totais na tela **Dados**.

Se precisar voltar o volume inteiro, extraia o `~/agx-copias/agx-data-*.tar.gz` e use `docker compose cp` para copiar de volta para `agx:/data` com o container parado.

## 10. Testes automatizados

```bash
npm test
```

Cobrem: migraÃ§Ã£o Ãºnica/segunda inicializaÃ§Ã£o; banco mais novo que o cÃ³digo; pacote de backup com manifesto/hash/totais e fotos; restauraÃ§Ã£o vÃ¡lida; pacote adulterado recusado sem alterar dados; backups prÃ©-migraÃ§Ã£o/prÃ©-restauraÃ§Ã£o; retenÃ§Ã£o; `/api/health` com versÃµes; migraÃ§Ã£o das colunas offline preservando lanÃ§amentos antigos; criaÃ§Ã£o idempotente por `client_id` e `op_id`; reenvio sem duplicar; conflito de revisÃ£o sem sobrescrever; exclusÃ£o em lÃ¡pide que nÃ£o ressuscita; foto offline idempotente; validaÃ§Ã£o de lote; modelos de serviÃ§o persistentes.

Os testes usam diretÃ³rios temporÃ¡rios (`DATA_DIR`/`BACKUP_DIR` prÃ³prios) e **nunca** tocam no banco real.

## 11. ExportaÃ§Ã£o offline

As bibliotecas `jsPDF`, `jspdf-autotable` e `xlsx` sÃ£o carregadas primeiro da pasta `vendor/` e, se ausentes, fazem fallback para CDN. Sem internet e sem arquivos em `vendor/`, a exportaÃ§Ã£o exibe um aviso claro em vez de falhar silenciosamente.

## 12. Trabalho offline (Fase 2A)

- Lançamentos criados, editados ou excluídos sem conexão vão para uma fila no **IndexedDB** (não `localStorage`), com tipo, dados, data, tentativas e último erro.
- Cada lançamento tem um `client_id` UUID próprio. O servidor usa esse identificador e o `op_id` do lote para responder `accepted`, `duplicated`, `conflict` ou `error` sem duplicar dados.
- A sincronização acontece ao reconectar, ao salvar e pelo botão **Dados ? Fila offline ? Sincronizar agora**. Uma operação só sai da fila depois da confirmação do servidor.
- Se o servidor já mudou o mesmo lançamento, a fila mostra **Conflito** com a escolha **Usar aparelho** ou **Usar servidor**. Nada é sobrescrito em silêncio.
- Exclusão offline grava uma lápide (`deleted_at`) no servidor; uma sincronização atrasada não recria o lançamento.
- Fotos ficam no IndexedDB com um identificador próprio (`client_photo_id`), limite de **5 MB por foto** e envio uma única vez ao lançamento correto. Falta de espaço gera aviso claro.
- O topo mostra **Sincronizado / Offline / Pendente / Conflito**. A tela **Dados** tem o bloco **Fila offline** com reenvio, descarte, resolução de conflito e **Exportar pendências** (JSON com operações e fotos em base64).
- O app mantém uma cópia local de obras, lançamentos recentes, modelos e contagem de fotos para abrir e trabalhar sem rede.

## 13. Duplicar dia, modelos, sugestões e ditado (Fase 2B)

- **Duplicar dia**: escolha a data de origem e o destino. O diálogo mostra a quantidade, avisa se já existem lançamentos iguais no destino e cria novos registros com novos `client_id`, passando pela fila offline. Fotos não são duplicadas.
- **Modelos de serviço**: no formulário de entrada, use **Salvar modelo**; o modelo fica no aparelho e é enviado ao servidor. Toque em um modelo para aplicar obra, turno e descrição. Sem conexão, ele fica marcado e é enviado ao reconectar.
- **Sugestões**: abaixo da observação aparecem descrições recentes e textos de modelos. Um toque acrescenta a sugestão ao texto atual, sem apagar o que já foi escrito.
- **Ditado por voz**: o botão **Ditar** usa o reconhecimento do navegador em `pt-BR`. Se o navegador não oferecer suporte, o botão fica oculto. O texto reconhecido é **acrescentado** à observação e nunca substitui o conteúdo existente.
