# LifeLine Backend

REST API for LifeLine (NestJS 12, TypeScript, PostgreSQL). One backend serves two clients:

- the web dashboard (the `Dashboard` folder)
- the mobile app (the `Mobile-App` folder)

## Run

```bash
cp .env.example .env      # then fill it in (DB password, JWT_SECRET, PATIENT_DATA_KEY, admin login)
npm install
npm run start:dev         # http://localhost:4000/api   (watches for changes)
# production:
npm run build && npm start
```

The PostgreSQL tables and columns are created and updated automatically at start-up, from the `*.entity.ts` files.
Locally you need a PostgreSQL database (`createdb lifeline`) and `DATABASE_URL` in `.env`. To deploy, see "Deploy on Render" below.

Create the two secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"   # JWT_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"      # PATIENT_DATA_KEY
```

Keep a copy of `PATIENT_DATA_KEY`: without it the encrypted patient details cannot be read again.

## Login

Login and register return `{ token, refreshToken, hospital }`.

- `token` is a short-lived access token (15 minutes). Send it on every protected request: `Authorization: Bearer <token>`.
- `refreshToken` lasts 30 days and works **once**. When a request gets 401, call `POST /api/hospital/refresh` with it: you get a new `token` and a new `refreshToken` (store the new one, the old one is dead). If that also fails, show the login screen.
- Logout: `POST /api/hospital/logout` with the refresh token, then delete both tokens on the client.
- Where to store them: mobile app in Expo SecureStore. Never in localStorage.
- **Web dashboard (cookie mode)**: send the header `X-Auth-Mode: cookie` (and `credentials: "include"`) on login, register, refresh and logout. The refresh token is then **not** in the response body: it travels as an `httpOnly; SameSite=Strict; Path=/api/hospital` cookie (`Secure` in production), and `refresh`/`logout` read it from there. Keep the access token in memory only. The header is also the CSRF guard: a request without it never uses the cookie. The dashboard and the API must be on the same site (`app.example.com` and `api.example.com` are; `localhost` on two ports is too).
- Two tabs refreshing with the same cookie at the same instant: one wins, the other gets 401 "Please try again" and the cookie is left alone. Retry once after about a second.

The admin login returns `{ ok, token }` (valid 2 hours, no refresh).

Every answer from `/hospital/*` and `/admin/*` carries `Cache-Control: no-store`.

Errors always look like `{ "error": "readable text" }`. Too many requests: 429 with a `Retry-After` header.

## Endpoints (all under `/api`)

| Method | Path | Who | What |
|---|---|---|---|
| GET | `/health` | public | Is the server up |
| GET | `/availability` | public | Verified hospitals with live counts. Query: `q, type, subType, available=1, lat, lng, radius, limit, offset` |
| POST | `/hospital/register` | public | Register. Returns `{ token, refreshToken, hospital }` |
| POST | `/hospital/login` | public | Returns `{ token, refreshToken, hospital }` |
| POST | `/hospital/refresh` | public | `{ refreshToken }` returns a new `{ token, refreshToken }` |
| POST | `/hospital/logout` | public | `{ refreshToken }` ends this login |
| GET | `/hospital/me` | hospital | The logged-in hospital |
| PATCH | `/hospital/profile` | hospital | Edit registration details |
| POST | `/hospital/inventory` | hospital | Change bed, equipment and blood counts |
| GET / POST | `/hospital/doctors` | hospital | Doctors, employees, attendance |
| GET / POST | `/hospital/patients` | hospital | Patient register (list, add, update, release, delete) |
| GET | `/hospital/patients/export` | hospital | Excel download |
| POST | `/hospital/patients/import` | hospital | Excel upload (form field `file`, max 5 MB) |
| POST | `/admin/login` | public | Returns `{ ok, token }` |
| GET | `/admin/list` | admin | Registrations to review |
| POST | `/admin/review` | admin | Approve or reject |

## Settings

Every setting is listed, with an explanation, in `.env.example`. The important ones:

| Name | Meaning |
|---|---|
| `NODE_ENV=production` | Turns unsafe settings (weak `JWT_SECRET`, empty `CORS_ORIGINS`, no `PATIENT_DATA_KEY`, no database settings) into start-up errors |
| `CORS_ORIGINS` | Dashboard address(es), comma separated |
| `DATABASE_URL` (or `DB_*`) | PostgreSQL. `DB_SSL=true` encrypts the connection (Render's external url) |
| `JWT_SECRET` | 32+ random characters |
| `PATIENT_DATA_KEY` | Encrypts patient name, phone and address. Keep a copy apart from the database backups |
| `ADMIN_EMAIL` `ADMIN_PASSWORD` | The verification team's login (use 16+ random characters) |
| `RATE_LIMIT_GLOBAL` `RATE_LIMIT_AUTH` | Requests per minute per IP (default 120 and 10) |

## Deploy on Render

`render.yaml` describes the API and its PostgreSQL database, both on Render's free plan.

1. Push this folder to GitHub / GitLab.
2. Render dashboard > **New > Blueprint** > pick the repository. It creates `lifeline-db` (PostgreSQL) and `lifeline-backend`.
   The database's internal url, `JWT_SECRET` and `PATIENT_DATA_KEY` are filled in for you.
3. In the service's **Environment** fill in `ADMIN_EMAIL`, `ADMIN_PASSWORD` (16+ characters) and `CORS_ORIGINS`
   (the dashboard's address). Back up `PATIENT_DATA_KEY` somewhere safe: without it patient details cannot be read again.
4. On the first start the server creates every table and the first super admin. Then remove `ADMIN_PASSWORD`.
5. Point the dashboard and the mobile app at `https://<your-service>.onrender.com`. Health check: `/api/health`.

Free plan notes: the web service sleeps after a period without requests (the first request afterwards is slow), and a free
PostgreSQL database is deleted after a limited time unless you upgrade it. Check Render's current free-plan limits.
To connect from your own computer, use the database's *external* url with `DB_SSL=true` (and `DB_SSL_REJECT_UNAUTHORIZED=false` if the certificate is refused).

## Layout

```
src/
  main.ts, app.module.ts, migrate.ts
  admin/          admin.controller, admin.repository, admin-seed.service, admin.module, dto/, entities/admin.entity.ts
  auth/           auth.service, refresh-token.service, auth.guards, cookie, auth.module, entities/refresh-token.entity.ts
  hospital/       hospital controller + repository, validate, hospital.module, dto/, entities/ (hospital, inventory)
  doctors/        doctors.controller, doctors.repository (doctors, employees, attendance), doctors.module, entities/ (doctor, attendance)
  employees/      employees.controller (/hospital/employees), employees.module; same table as doctors, kind = EMPLOYEE
  patients/       patients.controller, patients.repository, allot, xlsxGuard, patients.module, entities/patient.entity.ts
  availability/   public list: controller, service, search, derive, module
  common/         audit log entity + service, crypt_id, error filter ({ error } shape), rate limits, encryption, shared types
  config/         database settings and start-up checks of .env
  database/       pool.ts (PostgreSQL pool), data-source.ts (entity list + auto schema sync), migrator + migrations
```

### Tables come from entities

Every table is a TypeORM entity (`*.entity.ts`, columns declared with `@Column`). At start-up, and with
`npm run db:migrate`, TypeORM creates missing tables and adds missing columns. To add a column: add a `@Column` to
the entity and restart. A new entity must also be listed in `database/data-source.ts`. Migrations are only for what an
entity cannot express (the crypt_id trigger, CHECK rules). Patient details are stored (encrypted) in the `patients`
table; Excel is only used by the optional export / import buttons.

Every table has `id` (auto-increment, stays inside PostgreSQL) and `crypt_id` (the random public id). Child tables keep the
owner's crypt_id in `hospital_id` (and `doctor_attendance.doctor_id`), with a foreign key to `crypt_id`. A database made
before this is converted automatically at start-up (`database/legacy-crypt-ids.ts`), keeping all data.

This is a JSON API, so the "View" is the JSON the controllers return.

## Database

Full review, decisions and plan: [docs/ARCHITECTURE_REVIEW.md](docs/ARCHITECTURE_REVIEW.md).

`hospitals` holds only registration and login details. `id` is an internal AUTO_INCREMENT number; `crypt_id` is the random public id that appears in tokens, API responses and links. Stock, doctors and patients live in their own tables and point at `hospitals.id`.
