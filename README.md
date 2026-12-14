# Pickme — Registo de ponto

Monorepo com três partes:

| Pasta     | O quê                                  | Tecnologia                       |
|-----------|----------------------------------------|----------------------------------|
| `server/` | API (login, sessões, funcionários)     | Node 22 + Express + SQLite + JWT |
| `web/`    | App web                                | React + Vite + TypeScript        |
| `mobile/` | App de telemóvel (Android/iOS)         | Expo (React Native) + TypeScript |

## Fase 1 — Login de funcionários ✅

- Login com **nº de funcionário ou email** + palavra-passe
- Palavras-passe com hash bcrypt; sessão via token JWT (12h)
- Limite de 10 tentativas de login / 15 min por IP
- **Mudança obrigatória da palavra-passe no primeiro acesso**
- Contas podem ser desativadas (`active = 0`)
- Sessão guardada: `localStorage` na web, `SecureStore` (keychain/keystore) no telemóvel
- Admin pode criar funcionários (`POST /employees`)

### API

| Método | Rota                    | Descrição                                   |
|--------|-------------------------|---------------------------------------------|
| POST   | `/auth/login`           | `{ identifier, password }` → `{ token, employee }` |
| GET    | `/auth/me`              | Dados do funcionário autenticado            |
| POST   | `/auth/change-password` | `{ currentPassword, newPassword }`          |
| POST   | `/employees`            | (admin) `{ employeeNumber, name, email?, password, role? }` |

## Fase 2 — Picagem com validação por GPS ✅

- Botões de **Entrada, Início/Fim de pausa e Saída** (só aparecem os que fazem sentido no estado atual)
- A hora registada é **sempre a do servidor**, não a do telemóvel
- O servidor valida cada picagem:
  - a posição tem de estar **dentro do raio** de um local de trabalho ativo (mais próximo)
  - a precisão do GPS tem de ser ≤ `MAX_GPS_ACCURACY_M` (100 m por omissão)
  - rejeita localizações **simuladas** (apps de GPS falso, deteção do Android/iOS via `mocked`)
  - rejeita sequências inválidas (ex.: duas entradas seguidas)
- Guarda coordenadas, precisão, distância ao local e origem (web/telemóvel) de cada picagem
- **Back-office (admin, na web):** criar/remover locais de trabalho, com botão "Usar a minha localização"

| Método | Rota               | Descrição |
|--------|--------------------|-----------|
| GET    | `/punches/today`   | Estado atual, ações permitidas e registos de hoje |
| POST   | `/punches`         | `{ type, latitude, longitude, accuracy, mocked?, source }` |
| GET    | `/locations`       | Locais de trabalho ativos |
| POST   | `/locations`       | (admin) `{ name, latitude, longitude, radiusM }` |
| DELETE | `/locations/:id`   | (admin) desativa um local |

> ⚠️ O GPS do browser só funciona em **HTTPS** (ou `localhost`). Em produção a web tem de ser servida por HTTPS.
>
> ⚠️ Nenhuma validação por GPS é 100% à prova de fraude (um telemóvel com root/jailbreak pode esconder o GPS falso). A app de telemóvel é mais fiável do que a web.

## Fase 3 — Gestão de funcionários (admin) ✅

- O **primeiro administrador** é criado automaticamente no arranque (`ADMIN_EMPLOYEE_NUMBER` / `ADMIN_PASSWORD`)
- Separador **Funcionários** (só admins): criar, procurar, desativar/reativar, tornar/tirar admin, gerar nova palavra-passe
- Ao criar ou repor, é gerada uma **palavra-passe temporária** (mostrada uma única vez, com botão "Copiar dados")
- Desativar uma conta termina de imediato as sessões abertas dessa pessoa

| Método | Rota                              | Descrição |
|--------|-----------------------------------|-----------|
| GET    | `/employees`                      | (admin) lista |
| POST   | `/employees`                      | (admin) `{ employeeNumber, name, email?, role? }` → `{ employee, temporaryPassword }` |
| PATCH  | `/employees/:id`                  | (admin) `{ name?, email?, role?, active? }` |
| POST   | `/employees/:id/reset-password`   | (admin) → `{ temporaryPassword }` |

## Pôr online

A API serve também a app web, por isso é **um único serviço** (ver `Dockerfile`).
Precisa de um **disco persistente** montado em `/data` (onde fica a base de dados SQLite).

**Render:** New → Blueprint → escolher o repositório (usa `render.yaml`) e definir `ADMIN_PASSWORD`.
Também funciona em Railway, Fly.io ou qualquer VPS com Docker:
```bash
docker build -t pickme .
docker run -p 4000:4000 -v pickme-data:/data -e JWT_SECRET=... -e ADMIN_PASSWORD=... pickme
```
Depois, na app de telemóvel, defina `EXPO_PUBLIC_API_URL` com o endereço público.

## Fase 4 — Histórico e horas ✅

- Separador **Histórico** para todos: vista por **semana** ou **mês**, com navegação para trás/para a frente
- Totais: horas trabalhadas, dias trabalhados, média por dia e tempo de pausa; no mês, subtotais por semana
- Lista por dia (entrada → saída, pausa, total) com o detalhe de cada picagem ao tocar no dia
- Regras de cálculo (`server/src/reports.js`, testadas em `server/test/`):
  - horas = entrada → início de pausa + fim de pausa → saída
  - um turno conta para o **dia da entrada** (turnos noturnos que passam a meia-noite)
  - turno sem saída de um dia anterior → **Incompleto**, não conta horas
  - turno de hoje ainda aberto → **Em curso**, conta até agora
- **Admin:** resumo de toda a equipa (horas, dias, média, incompletos) e detalhe de qualquer funcionário
- Os funcionários só podem ver as suas próprias horas

| Método | Rota                | Descrição |
|--------|---------------------|-----------|
| GET    | `/reports/hours`    | `?from=AAAA-MM-DD&to=AAAA-MM-DD[&employeeId=]` → dias e totais |
| GET    | `/reports/summary`  | (admin) `?from&to` → totais por funcionário |

## Fase 5 — Correção de picagens (admin) ✅

- No **Histórico**, o admin abre o dia de um funcionário e pode **corrigir** (hora/tipo), **apagar** ou **adicionar** picagens
- **Motivo obrigatório** em todas as correções; não é possível registar picagens no futuro
- Sugestão automática do que falta (ex.: num dia "Incompleto" com entrada, sugere a **saída às 18:00**)
- Picagens apagadas **não são eliminadas**: ficam marcadas como apagadas (`deleted_at`)
- **Registo de alterações** (`punch_audit`): quem alterou, quando, o antes/depois e o motivo — por funcionário ou da equipa toda
- O funcionário vê no seu histórico as marcas **"Corrigida"** / **"Adicionada pelo admin"** e o motivo
- Migração automática das bases de dados existentes (ver `server/src/db.js`)

| Método | Rota                             | Descrição |
|--------|----------------------------------|-----------|
| POST   | `/corrections/punches`           | (admin) `{ employeeId, type, at, reason }` |
| PATCH  | `/corrections/punches/:id`       | (admin) `{ type?, at?, reason }` |
| DELETE | `/corrections/punches/:id`       | (admin) `{ reason }` |
| GET    | `/audit`                         | (admin) `?employeeId=` → últimas 200 alterações |

## Fase 6 — Novo design e painel do admin ✅

- **Funcionário:** ecrã de picagem com relógio ao vivo, estado (em serviço / em pausa / fora), botão principal por cor,
  horas de hoje e da semana a atualizar, linha do tempo do dia; navegação inferior (telemóvel) ou barra lateral (computador); página **Perfil**
- **Admin — Painel** (`GET /dashboard`): indicadores (ativos, picaram hoje, horas hoje/semana, incidências),
  cartão "O meu ponto", gráfico das horas da equipa nos últimos 7 dias com média, **alertas**
  (dias sem saída, turnos com mais de 10h, quem ainda não picou) e tabela das picagens de hoje; atualiza a cada minuto
- Clicar num alerta ou numa linha abre o histórico desse funcionário

## Fase 7 — Exportar para Excel ✅

No **Histórico**, botão **Exportar Excel** (exporta o período e a pessoa/equipa que está a ver). `GET /reports/export.xlsx?from&to[&employeeId]`

| Folha | Conteúdo |
|-------|----------|
| Resumo | Por funcionário: dias, horas, média/dia, pausas, dias incompletos + linha **Total** (fórmulas SUM) |
| Por dia | Data, dia da semana, entrada, saída, pausas, horas, estado, se foi corrigido |
| Picagens | Cada picagem: hora, tipo, local, distância, origem (web/telemóvel/admin), motivo da correção |
| Alterações | (só admin) Registo de correções do período: antes → depois, motivo, quem alterou |

As horas são valores de tempo do Excel (`[h]:mm`) — dá para somar e fazer contas. Funcionários só exportam as suas horas.

## Fase 8 — Cópias de segurança ✅

- **Automáticas, todos os dias**: cópia consistente da base de dados (`VACUUM INTO`), verificada (`integrity_check`),
  guardada em `/data/backups` — mantém as últimas 14 (`BACKUP_KEEP`)
- **Admin → Perfil → Cópias de segurança**: estado, "Criar cópia agora", descarregar qualquer cópia
- **Alerta no painel** se não houver cópia há mais de 48h ou se o envio externo falhar
- **Cópia externa (opcional, recomendado)**: cada cópia é enviada para um armazenamento S3 compatível

### Configurar a cópia externa (Cloudflare R2 — grátis até 10 GB)
1. Em dash.cloudflare.com → **R2** → *Create bucket* (ex.: `pickme-backups`)
2. R2 → *Manage API tokens* → *Create API token* com permissão **Object Read & Write** só nesse bucket
3. No Render → serviço `pickme` → **Environment**, adicionar:

| Variável | Valor |
|---|---|
| `BACKUP_S3_BUCKET` | `pickme-backups` |
| `BACKUP_S3_ENDPOINT` | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` |
| `BACKUP_S3_ACCESS_KEY_ID` | o *Access Key ID* do token |
| `BACKUP_S3_SECRET_ACCESS_KEY` | o *Secret Access Key* do token |

Também funciona com Backblaze B2 ou AWS S3 (`BACKUP_S3_REGION`, e sem `BACKUP_S3_ENDPOINT` no caso da AWS).

### Repor uma cópia
1. No Render → serviço → **Shell**:
   ```bash
   ls /data/backups
   cp /data/backups/<ficheiro>.db /data/restore.db
   ```
   (ou envie um ficheiro descarregado para `/data/restore.db`)
2. **Manual Deploy → Restart service**. No arranque, a app verifica o ficheiro, guarda a base de dados atual em
   `backups/pickme-antes-de-repor-*.db` e repõe a cópia. Um ficheiro inválido é ignorado (fica `restore.db.invalido`).

## Fase 9 — Horários e turnos ✅
No separador **Horários** (admin):
- **Horários**: nome e, para cada dia da semana, entrada, saída e pausa (ex.: "Normal", seg–sex 09:00–18:00, 1h de pausa).
  Saída antes da entrada (22:00–06:00) = turno noturno que acaba no dia seguinte.
- **Horário de cada funcionário**, com a data **desde** quando conta (atrasos, faltas e saldo só a partir daí).
- **Feriados e ausências**: feriados (toda a equipa), férias, folgas, baixas, faltas justificadas. O botão
  "Juntar feriados nacionais" adiciona os 13 feriados nacionais do ano (inclui Sexta-feira Santa, Páscoa e Corpo de Deus).

A app calcula por dia: **previsto**, **atraso** (entrada mais de `LATE_TOLERANCE_MIN` = 10 min depois da hora),
**falta** (dia de trabalho sem picagens nem ausência), e **saldo** = trabalhado − previsto (só em dias terminados;
trabalho em dias sem horário ou feriados conta todo como extra). O **banco de horas** é o saldo acumulado desde a data "desde".
No separador **Horários → Mapa mensal**, o admin vê a escala do mês de toda a equipa (uma linha por funcionário, agrupada por horário):
cores por tipo de dia, vista "Horário" ou "Horas feitas", totais do mês (previsto, feito, saldo, folgas, férias, faltas, atrasos),
quantas pessoas trabalham em cada dia, e clicar num dia permite marcar folga, férias, baixa ou falta justificada.

No **Histórico** há um **calendário** com uma cor por tipo de dia (trabalho, folga, férias, feriado, baixa) e faltas e atrasos assinalados.
Aparece no histórico, no ecrã de picagem, nos alertas do painel e no Excel (colunas Horário, Previsto, Saldo, Atrasos, Faltas).

| Método | Rota | Descrição |
|---|---|---|
| GET/POST | `/schedules` | Lista / cria horários |
| PUT/DELETE | `/schedules/:id` | Edita / apaga (não apaga se estiver atribuído) |
| PATCH | `/employees/:id` | `{ scheduleId, scheduleFrom }` atribui o horário |
| GET/POST | `/absences?year=` | Lista / regista ausências e feriados |
| DELETE | `/absences/:id` | Apaga |
| POST | `/absences/holidays` | `{ year }` junta os feriados nacionais |

## Fase 10 — Pedidos de férias ✅
- **Funcionário** → separador **Férias**: saldo do ano (direito, gozadas, marcadas, por aprovar, disponíveis), novo pedido de
  férias ou folga com contagem de dias úteis (segundo o seu horário, sem feriados), lista de pedidos com o estado e a resposta.
  Pode cancelar pedidos pendentes. Não deixa pedir dias passados, dias sobrepostos nem mais férias do que as disponíveis.
- **Admin** → **Horários → Pedidos** (e alerta no painel): para cada pedido vê o saldo antes/depois e quem mais está ausente
  nesses dias; aprova (cria a ausência, que aparece no mapa e no calendário) ou recusa, com resposta opcional.
  Pedidos aprovados podem ser anulados.
- Dias de férias por ano: 22 por omissão (`VACATION_DAYS`); por pessoa em **Horários → Configurar**.

| Método | Rota | Descrição |
|---|---|---|
| GET | `/leave/me?year=` | Pedidos e saldo do próprio |
| GET | `/leave/preview?from&to` | Dias úteis e conflitos de um período |
| POST / DELETE | `/leave`, `/leave/:id` | Pedir / cancelar pedido pendente |
| GET | `/leave?status=` | (admin) Pedidos |
| POST | `/leave/:id/decide` | (admin) `{ approve, note }` |
| POST | `/leave/:id/cancel` | (admin) Anular pedido aprovado |

## Fase 11 — Lembretes (notificações) ✅
Cada pessoa ativa as notificações em **Perfil → Notificações** (uma vez por dispositivo). No iPhone, a Pickme tem de estar
instalada no ecrã principal (Safari → Partilhar → Adicionar ao ecrã principal) e ser aberta a partir daí.
- **Entrada**: 10 min (`LATE_TOLERANCE_MIN`) depois da hora do horário, se ainda não picou e não está de folga/férias/feriado.
- **Saída**: 15 min (`REMIND_OUT_AFTER_MIN`) depois da hora de saída, se o turno ainda está aberto (sem horário: ao fim de 10h).
- **Pedidos de férias**: os admins são avisados de pedidos novos; o funcionário quando o pedido é aprovado/recusado.
- Cada lembrete chega no máximo uma vez por dia; cada pessoa pode desligar a entrada e/ou a saída.
- Usa Web Push: as chaves VAPID são geradas automaticamente e guardadas na base de dados (ou `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`).
  `REMINDERS_DISABLED=1` desliga os lembretes.

## Fase 12 — Vários locais por funcionário ✅
Em **Locais → Onde cada funcionário pode picar**: uma linha por pessoa, uma coluna por local.
Sem nenhum local marcado, a pessoa pode picar em qualquer local (como antes). Com locais marcados, só nesses; se tentar picar
noutro local da empresa, a app recusa e diz onde pode picar. O ecrã de picagem mostra os locais da pessoa.
`GET /locations/assignments` e `PUT /locations/assignments/:employeeId { locationIds }` (admin).

## Endereço de produção

https://pickme-2gfg.onrender.com — a app web é **instalável no telemóvel** (Android: menu ⋮ → "Instalar app"; iPhone: Partilhar → "Adicionar ao ecrã principal").

### App nativa (Android / iPhone)
A app em `mobile/` já aponta para o servidor de produção. Para gerar o instalador:
```bash
cd mobile
npm install
npx eas-cli login              # conta gratuita em expo.dev
npx eas-cli build -p android --profile preview   # gera um .apk para instalar diretamente
```
Para a Play Store / App Store use `--profile production` e `npx eas-cli submit` (requer conta Google Play, 25 USD uma vez, e/ou Apple Developer, 99 USD/ano).

## Como correr (desenvolvimento)

### 1. API
```bash
cd server
cp .env.example .env      # defina um JWT_SECRET forte
npm install
npm run seed              # cria utilizadores de teste
npm run dev               # http://localhost:4000
```
Utilizadores de teste: `0001` / `admin1234` (admin) e `1001` / `teste1234`.

### 2. Web
```bash
cd web
npm install
npm run dev               # http://localhost:5173
```
Para outra API: `VITE_API_URL=https://... npm run dev`

### 3. Telemóvel
```bash
cd mobile
cp .env.example .env      # coloque o IP do seu computador na rede local
npm install
npx expo start            # leia o QR code com a app Expo Go
```
No telemóvel, `localhost` não aponta para o computador — use o IP da rede local (ex.: `http://192.168.1.50:4000`).

## Próximas fases
