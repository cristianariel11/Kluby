# Kluby

Plataforma B2B2C de reservas VIP para boliches en Argentina. Web responsive y WebView de Capacitor (Android).

- `apps/api`: API REST (Node.js 20+, TypeScript, Express 5, Prisma 7, PostgreSQL / Supabase) y frontend vanilla en `apps/api/public/`. Se despliega en Vercel.

## Arranque local

Copiá `apps/api/.env.example` a `apps/api/.env` si todavía no existe.

```bash
npm install
npm run db:local          # PostgreSQL embebido, sin Docker (o: docker compose up -d)
npm run db:migrate        # aplica las migraciones
npm run ensure:tesis-demo -w apps/api   # datos demo (idempotente)
npm run dev:api           # http://localhost:4000
```

Con `db:local` los datos quedan en `.pgdata/`. Se apaga con `npm run db:local:stop`.

## Deploy en Vercel + Supabase

Proyecto de Vercel con **Root Directory** en la raíz del repo (vacío) y Framework Preset "Other". El `vercel.json` de la raíz configura todo:

- `npm install` instala el workspace. El `postinstall` de `apps/api` corre `prisma generate`.
- `npm run vercel-build` corre `prisma generate`, `tsc` (compila a `apps/api/dist`) y `prisma migrate deploy`.
- `apps/api/public/` se sirve como estático.
- `/api/(.*)` se reescribe a la función `api/index.mjs`, que exporta la app Express compilada.
- Vercel Cron llama a `/api/jobs/reservations` una vez por día.

| Variable | Valor |
| --- | --- |
| `DATABASE_URL` | Pooler de Supabase en modo Transaction (puerto 6543) |
| `DIRECT_URL` | Conexión directa o pooler Session (puerto 5432), para migraciones |
| `JWT_SECRET` | Secreto largo y aleatorio |
| `JWT_EXPIRES_IN` | Por ejemplo `7d` |
| `RESERVATION_TTL_MINUTES` | `10` |
| `PUBLIC_APP_URL` | URL de la web (destino de las `back_urls` de Mercado Pago) |
| `MP_ACCESS_TOKEN`, `MP_SANDBOX` | Credenciales de Mercado Pago. Sin token solo funciona el pago `DEMO` |
| `CRON_SECRET` | Protege `/api/jobs/reservations`, que Vercel Cron llama una vez por día |

Opcionales: `API_PUBLIC_URL`, `WEB_ORIGIN`, `MP_WEBHOOK_SECRET`, `SMTP_*` y `ALLOW_DEMO_RESET`. Están descriptas en `.env.example`.

Recupero de contraseña: sin `SMTP_HOST`, `POST /api/users/forgot-password` devuelve el `resetToken` en la respuesta solo fuera de producción. Con `NODE_ENV=production` (Vercel lo define) responde únicamente el mensaje genérico, salvo que `ALLOW_DEMO_RESET=true`, pensado solo para la demo de la tesis.

Para cargar la demo en Supabase, desde `apps/api` con las URLs de producción en el entorno:

```bash
npm run ensure:tesis-demo
```

## Cuentas demo

Contraseña de todas: `password123`.

| Email | Rol |
| --- | --- |
| `anfitrion@kluby.com` | Cliente, 1.500 Kluby Points en Kora Club |
| `invitado1@kluby.com`, `invitado2@kluby.com` | Clientes, 0 puntos |
| `duenokluby1@kluby.com` | Dueño de Kora Club (Premium) |
| `puerta@kluby.com` | Puerta de Kora Club |
| `publi@kluby.com` | Staff / RRPP de Kora Club |
| `admin@kluby.com` | Super admin |

Códigos útiles: Mesa Abierta `KORAOPEN`, invitación RRPP `VIP-KORA01`, alta de equipo `KORA-PUERTA0` y `KORA-STAFF0`.

Check-in de prueba: el seed crea el evento **Kora Live: Check-in de prueba**, que empezó 30 minutos antes de correrlo y dura 8 horas, con la reserva `KORA0101` (de `anfitrion@kluby.com`, mesa P1) confirmada y sin escanear. El evento queda sin publicar: no aparece en Explorar porque ya empezó, pero sí en el panel y en la puerta. Con `puerta@kluby.com` en `staff.html` se valida en cualquier momento. Cada corrida del seed reprograma el evento y deja la reserva sin escanear otra vez.

## Frontend (`apps/api/public/`)

HTML, CSS y JavaScript vanilla con módulos ES, sin build. Lo sirve el mismo servidor que la API: en local en `http://localhost:4000`, en Vercel como estático.

| Página | Para qué |
| --- | --- |
| `index.html` | Landing comercial: boliches destacados, planes Básico / Premium y descarga del APK |
| `login.html` | Ingreso, registro de cliente y de dueño (`?tab=register-owner&plan=PREMIUM`), recupero de clave, accesos demo e invitaciones (`?invitacion=CODIGO`) |
| `explorar.html`, `boliche.html?id=` | Exploración pública de noches y ficha de boliche |
| `app.html` | App cliente: Explorar, reserva en 4 pasos (`#/reservar`), Mis Mesas, Mesas Abiertas, notificaciones y perfil |
| `cancelacion.html?club=` | Política de cancelación |
| `panel.html` | Panel B2B (dueño y super admin): En vivo, Boliches (y usuarios, solo super admin), Eventos con diseñador 2D de mesas y carta, Equipo, Facturación y Estadísticas BI (plan Premium) |
| `publi.html` | Portal de RRPP: genera invitaciones por evento con link, QR descargable y WhatsApp |
| `staff.html` | Portal de puerta: check-in por cámara o código manual y cierre de mesas (acredita Kluby Points) |
| `capacitor-shell.html` | Inicio de la APK Android: antes de compilar, completar `<meta name="kluby-remote-url">` con la URL de producción |

Módulos compartidos en `public/js/`: `kluby-api.js` (fetch con JWT), `kluby-ui.js` (toasts, modales, lightbox, recortador de imágenes), `kluby-qr.js` (generador QR propio), `kluby-offline.js` (banner sin conexión), `explore-view.js` y `portal.js` (guardia de rol, CSV y utilidades de los portales).

Los portales cargan dos librerías desde CDN solo cuando hacen falta: Chart.js para los gráficos (si no carga, se muestran barras simples) y html5-qrcode para la cámara en navegadores sin `BarcodeDetector`. La cámara necesita HTTPS; en la APK hay que declarar el permiso `CAMERA` en el `AndroidManifest.xml`.

La puerta acepta códigos desde 2 horas antes del inicio del evento y hasta su cierre.

Para usar la API desde otro origen, definí `<meta name="kluby-api-base" content="https://...">` o `localStorage["kluby.apiBase"]`.

## Mapa de la API

Todas las rutas cuelgan de `/api`. Autenticación con `Authorization: Bearer <token>`.

| Dominio | Rutas |
| --- | --- |
| Sistema | `GET /health`, `GET /plans`, `GET /jobs/reservations`, `POST /webhooks/mercadopago` |
| Usuarios | `POST /users/register`, `POST /users/login`, `GET/PATCH /users/me`, `POST /users/forgot-password`, `POST /users/reset-password`, `GET /users?q=&role=` (solo super admin, sin DNI) |
| Boliches | `GET/POST /clubs`, `GET /clubs/mine`, `GET/PATCH/DELETE /clubs/:id`, `POST /clubs/:id/upgrade-plan`, `GET /clubs/:id/billing?year=&month=`, `GET /clubs/:id/events`, `GET /clubs/:id/members`, `PATCH /clubs/:id/members/:memberId` |
| Reportes Premium | `GET /clubs/:id/reports/stats`, `compare?eventA=&eventB=`, `overview`, `sales-by-month`, `events`, `tables`, `customers`, `products` |
| Eventos | `GET/POST /events`, `GET/PATCH/DELETE /events/:id`, `GET/POST /events/:id/floors`, `PATCH/DELETE /events/:id/floors/:floorId`, `GET /events/:id/reservations`, `GET/POST /events/:id/publi-invites` |
| Mesas | `GET /events/:id/tables`, `POST /events/:id/tables/bulk` |
| Carta | `GET/POST /events/:id/products`, `PATCH/DELETE /events/:id/products/:productId` |
| Reservas | `POST /reservations/hold`, `PATCH /reservations/:id/hold`, `POST /reservations/:id/confirm`, `GET /reservations/my`, `GET /reservations/open`, `GET /reservations/:id`, `GET /reservations/:id/cancel-quote`, `POST /reservations/:id/cancel`, `POST /reservations/checkin`, `POST /reservations/:id/complete` |
| Mesa Abierta | `POST /reservations/:id/apply`, `PATCH /guests/:guestId/respond`, `POST /guests/:guestId/pay`, `POST /guests/:guestId/cancel` |
| Chat y pedidos | `GET/POST /reservations/:id/chat`, `GET/POST /reservations/:id/orders`, `POST /reservations/:id/orders/:orderId/pay`, `PATCH /reservations/:id/orders/:orderId` |
| Notificaciones | `GET /notifications`, `PATCH /notifications/:id/read`, `PATCH /notifications/read-all` |
| Kluby Points | `GET /loyalty/balances[?clubId=]` |
| Invitaciones | `GET/POST /invites/team-invites`, `DELETE /invites/team-invites/:id`, `POST /invites/join-team`, `GET/POST /invites/publi-invites`, `PATCH /invites/publi-invites/:id` (`{isActive}`), `DELETE /invites/publi-invites/:id`, `POST /invites/redeem-event` |
| Imágenes | `POST /assets` (JSON base64 o multipart campo `file`), `GET /assets/:id` |
