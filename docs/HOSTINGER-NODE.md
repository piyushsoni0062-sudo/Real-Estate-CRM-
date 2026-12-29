# Vrindavan Property Hub — Hostinger Node.js deploy (no VPS)

This branch runs the whole CRM as **one Node.js app** on Hostinger web hosting
(Business / Cloud plans), with the hosting plan's **MySQL** database.

- The root `package.json` `build` script builds the React app (`client/dist`) and the
  API (`server/dist`). Express serves both from one origin.
- Entry file: `server/dist/index.js` · Node 20+ · app type: `express`.

## Environment variables (hPanel → Website → Node.js → Environment variables)

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | `mysql://USER:PASSWORD@127.0.0.1:3306/DBNAME` |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | two different long random strings |
| `CORS_ORIGINS` | `https://vrindavanpropertyhub.bunnycreations.co.in` |
| `AUTO_MIGRATE` | `true` (applies migrations and seeds an empty DB on boot) |
| `SEED_DEMO_DATA` | `true` for the demo; `false` for a real client (then also set `ADMIN_MOBILE`, `ADMIN_PASSWORD`, `ADMIN_NAME`) |
| `APP_NAME` | `Vrindavan Property Hub` |

Demo login: `9000000001` / `Password@123` (Super Admin); `9000000002`–`9000000008` for other roles.
