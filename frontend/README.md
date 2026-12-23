# MinuteEats Frontend

Next.js 16 App Router interface for MinuteEats, styled with Tailwind CSS v4 and authenticated with Better Auth on Neon PostgreSQL.

## Local setup

```sh
cd frontend
npm ci
```

Create `frontend/.env.local` with `DATABASE_URL`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `BACKEND_URL`, and `INTERNAL_API_SECRET`, then run:

```sh
npm run dev
```

## Verification

```sh
npx tsc --noEmit
npm run lint
npm run build
```
