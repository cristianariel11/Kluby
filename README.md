# Kluby

Reservas de mesas para boliches. El cliente elige una fecha, reserva, confirma un pago simulado y recibe un QR. El dueño carga el boliche, publica la noche y valida la entrada.

## Requisitos

- Node.js 20.6 o más
- PostgreSQL: sin instalar nada (opción A) o con Docker (opción B)

## Arranque

Copiá `apps/api/.env.example` a `apps/api/.env` y `apps/web/.env.example` a `apps/web/.env.local` si todavía no existen.

```bash
npm install
npm run db:local      # opción A: PostgreSQL embebido, sin Docker
# docker compose up -d  # opción B: PostgreSQL en Docker
npm run db:setup      # migraciones y seed
```

Después, en dos terminales:

```bash
npm run dev:api
npm run dev:web
```

La API queda en `http://localhost:4000` y la web en `http://localhost:3000`.

Con la opción A los datos quedan en `.pgdata/`. La base sigue corriendo hasta que la apagues con `npm run db:local:stop` o reinicies la PC; después de reiniciar, volvé a correr `npm run db:local`. Las dos opciones usan el puerto 5432, así que no las levantes juntas.

## Cuentas de prueba

- Dueño: `dueno@kluby.test` / `kluby123`
- Cliente: `cliente@kluby.test` / `kluby123`

El seed deja el boliche Luna Roja, la fecha Viernes Luna Roja y una reserva confirmada en Pista 4. El código de esa entrada es `seed-qr-luna-pista-4`.
