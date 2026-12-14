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

## Como correr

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
- Picagem de entrada/saída (e pausas), com hora do servidor
- Geolocalização / QR code no local de trabalho para validar a picagem
- Histórico e totais de horas por funcionário
- Back-office de admin (gestão de funcionários, correções, exportação)
