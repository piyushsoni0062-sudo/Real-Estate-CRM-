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

## Push notifications

Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (and optionally `CRON_SECRET`) in the
Node.js environment variables. Each user turns notifications on once per device from the banner or
**My Profile → Phone & desktop notifications**. iPhone/iPad (iOS 16.4+) need the site added to the
Home Screen first and opened from there. Reminders are checked every minute in-process; the
keep-warm cron can call `/api/push/cron?key=<CRON_SECRET>` instead of `/api/health` so reminders also
go out if the process had been idle.

Alerts sent: new lead (Super Admin, Admin, Manager + assignee), lead/bulk assignment, follow-up
assigned, follow-up/call due (10 min before), site visit (assigned + 60 min before), task assigned
and due.
