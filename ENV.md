# Env Deployment Notes (Vben -> BFF -> Strapi)

This repo has 3 apps:

- `my-vben-admin` (frontend)
- `my-bff-service` (NestJS BFF)
- `my-strapi-backend` (Strapi)

## Request Path Convention

- Frontend calls: `VITE_GLOB_API_URL` + (api path in `src/api/**`)
- BFF listens with global prefix: `/${BFF_GLOBAL_PREFIX}` (default `basic-api`)
- Example: frontend `POST /login` becomes `POST /basic-api/login` when `VITE_GLOB_API_URL=/basic-api`

## Recommended Local Development

- `my-vben-admin/.env.development`
  - `VITE_GLOB_API_URL=/basic-api`
  - `VITE_PROXY` forwards `"/basic-api" -> "http://localhost:3000"`
- `my-bff-service/.env.development`
  - `PORT=3000`
  - `BFF_GLOBAL_PREFIX=basic-api`
  - `STRAPI_BASE_URL=http://localhost:1337`

With this setup, the browser talks to the Vite dev server, and Vite proxies `/basic-api/**` to the BFF. This avoids CORS issues and keeps dev/prod base paths consistent.

## BFF Self-Test

- `GET http://localhost:3000/basic-api/self-test`
  - Probes Strapi `/admin/init` (required), `/admin`, `/api` (404 is normal), and `${STRAPI_ARTICLES_PATH}` and returns structured hints.
  - If `${STRAPI_ARTICLES_PATH}` is 404, it will try to read local Strapi schemas (monorepo) to suggest candidate endpoints.
- `GET http://localhost:3000/basic-api/test`
  - Alias of `self-test` for convenience.

## Production (Same-Origin) Idea

- `my-vben-admin/.env.production` uses `VITE_GLOB_API_URL=/basic-api`
- Put a reverse-proxy (nginx, ingress) in front to forward `/basic-api/**` to the BFF service.
