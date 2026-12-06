# Sectores editables, plantillas y copia de mapa — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que cada piso de un evento tenga sectores (PISTA, BARRA, DJ…) que el dueño mueve, redimensiona, renombra, agrega y borra; plantillas para arrancar sin plano; y copia del mapa completo desde otro evento del mismo boliche.

**Architecture:** `EventFloor.zones` (JSON) guarda la lista de sectores en % del lienzo. Se guarda en la misma transacción que las mesas (`POST /events/:id/tables/bulk` con `floors` opcional). Un módulo de frontend compartido (`floor-zones.js`) define tipos, colores, plantillas y el HTML de los sectores, usado por el diseñador (panel) y por el mapa del cliente. La copia es un endpoint transaccional nuevo.

**Tech Stack:** Express + Prisma 7 (adapter-pg) + zod, PostgreSQL (Supabase); frontend JS plano (módulos ES) en `apps/api/public`.

**Spec:** `docs/superpowers/specs/2026-12-06-plantilla-sectores-design.md`

## Global Constraints

- Coordenadas de sector en % del lienzo: `x, y` ∈ [0, 100]; `w, h` ∈ [4, 100]; `x + w ≤ 100`; `y + h ≤ 100`.
- Máx. 30 sectores por piso; `name` 1–30 caracteres (trim).
- `ZoneKind` = `PISTA, BARRA, DJ, ESCENARIO, ENTRADA, BANOS, VIP, FUMADORES, GUARDARROPA, OTRO`.
- Capas del lienzo: plano → sectores → mesas. Los sectores nunca reciben clics en la vista del cliente (`pointer-events: none`).
- Copiar mapa: solo entre eventos del **mismo boliche**; 409 si el destino tiene alguna mesa con reservas (cualquier estado).
- Sin `floors` en el body, `tables/bulk` se comporta exactamente como hoy.
- Textos de UI en español rioplatense, con el estilo existente (`kluby.css`, tema oscuro).
- No hay framework de tests en el repo: cada tarea se verifica con `npx tsc --noEmit` (desde `apps/api`) y con scripts `tsx` descartables en el scratchpad o con la app en el navegador (Playwright).
- El agente **no commitea**: el usuario commitea y hace push con GitHub Desktop. El paso final de cada tarea es dejar el árbol compilando.
- La base disponible es la de producción (Supabase, la demo). La migración es aditiva (columna con default) y se aplica con `prisma migrate deploy`; cualquier evento de prueba que creen los scripts se borra al final del mismo script.

## Review Focus

1. **Piso con sectores pero sin mesas**: el cliente hoy oculta pisos sin mesas; debe seguir así (no mostrar un piso vacío reservable) y el diseñador sí lo muestra.
2. **Redimensionar en celular**: el tirador debe poder agarrarse con el dedo (≥ 28 px) y arrastrar el tirador no debe mover el sector entero.
3. **Sector arrastrado hasta el borde**: nunca queda fuera del lienzo (se recorta en el cliente) y el servidor no rechaza un guardado por redondeo (`x + w = 100.04`).
4. **Copiar con cambios sin guardar** o **sobre un evento con reservas**: confirmación en el primer caso, mensaje claro y nada borrado en el segundo.
5. **Datos viejos**: pisos existentes con `zones = []` y eventos sin pisos siguen funcionando en panel y cliente; ya no aparece el cartel fijo "ESCENARIO".

---

### Task 1: Sectores en la base y en el guardado del layout

**Files:**
- Modify: `apps/api/prisma/schema.prisma` (model `EventFloor`, ~línea 210)
- Create: `apps/api/prisma/migrations/20261208000000_floor_zones/migration.sql`
- Modify: `apps/api/src/utils/validators.ts` (junto a `tablesBulkSchema`, ~línea 170)
- Modify: `apps/api/src/controllers/tablesController.ts` (`bulkSaveTables`, ~línea 100)

**Interfaces:**
- Produces: columna `EventFloor.zones Json @default("[]")`; `zoneSchema`, `zonesSchema`, `ZONE_KINDS` exportados de `validators.ts`; `tablesBulkSchema` acepta `floors?: { id: uuid, zones: Zone[] }[]` (máx. 3). `GET /events/:id/floors` y `GET /events/:id/tables` ya devuelven `zones` por piso (esparcen el modelo completo; verificar, no cambiar).

- [ ] **Step 1: Migración.** `migration.sql`: `ALTER TABLE "EventFloor" ADD COLUMN "zones" JSONB NOT NULL DEFAULT '[]';` y el campo `zones Json @default("[]")` en el schema. Ejecutar `npx prisma generate`. Esperado: genera sin errores.
- [ ] **Step 2: Validación.** `zoneSchema = z.object({ id: z.string().trim().min(1).max(40), kind: z.enum(ZONE_KINDS), name: z.string().trim().min(1).max(30), x, y: number 0–100, w, h: number 4–100 })` con refine `x + w <= 100.5 && y + h <= 100.5` (tolerancia de redondeo; Review Focus 3). `zonesSchema = z.array(zoneSchema).max(30)`. `tablesBulkSchema` suma `floors: z.array(z.object({ id: uuid, zones: zonesSchema })).max(3).optional()`.
- [ ] **Step 3: Guardado.** En `bulkSaveTables`: cada `floors[i].id` debe estar en `floorById` (si no, `badRequest("Piso N: no pertenece a este evento")`); dentro de la misma `$transaction`, `tx.eventFloor.update({ where: { id }, data: { zones } })` por cada piso recibido. La respuesta agrega `floors` (los pisos del evento con sus `zones`).
- [ ] **Step 4: Verificar compilación.** `cd apps/api && npx tsc --noEmit`. Esperado: sin errores.
- [ ] **Step 5: Aplicar la migración a Supabase** con `DIRECT_URL=<POSTGRES_URL_NON_POOLING> npx prisma migrate deploy`. Esperado: "1 migration applied" (`20261208000000_floor_zones`).
- [ ] **Step 6: Script de verificación** (`<scratchpad>/verify-zones.mts`, importando `prisma` y llamando al handler vía `fetch` contra `npm run dev` local con `DATABASE_URL` de Supabase, logueado como `duenokluby1@kluby.com`). Crea un evento de prueba en Kora, y comprueba:
  - `POST tables/bulk` con `{ tables: [], floors: [{ id, zones: [{ id: "z1", kind: "PISTA", name: "Pista", x: 10, y: 10, w: 40, h: 30 }] }] }` → 200, y `GET floors` devuelve esa zona.
  - Zona con `x: 80, w: 30` → 400.
  - Zona con `x: 60, w: 40.04` → 200 (tolerancia).
  - 31 zonas → 400.
  - Body sin `floors` → 200 y las zonas quedan como estaban.
  - `floors[0].id` de otro evento → 400.
  - Borra el evento de prueba al final (también si algo falla: `try/finally`).
  Esperado: todas las líneas `OK`.

### Task 2: Endpoints para copiar el mapa de otro evento

**Files:**
- Create: `apps/api/src/controllers/layoutController.ts`
- Modify: `apps/api/src/routes/events.ts` (junto a las rutas de floors, ~línea 26)

**Interfaces:**
- Consumes: `loadEventForManager(req, eventId)` de `eventsController.ts` (devuelve el evento con `clubId`).
- Produces:
  - `GET /api/events/:id/layout/sources` (auth, manager) → `{ events: { id, name, date, floorsCount, tablesCount, zonesCount }[] }`: otros eventos del mismo boliche con al menos una mesa o un sector, `date desc`, máx. 50.
  - `POST /api/events/:id/layout/copy` (auth, manager) body `{ sourceEventId: uuid }` → `{ floors, tablesCount }`.

- [ ] **Step 1: `listLayoutSources(req, res)`** según el contrato de arriba. `zonesCount` = suma de `zones.length` de sus pisos; filtrar en memoria los que tengan `tablesCount + zonesCount > 0`.
- [ ] **Step 2: `copyLayout(req, res)`**: el origen debe existir, no ser el mismo evento (`badRequest`) y tener el mismo `clubId` (si no, `notFound("Evento no encontrado")`, para no revelar eventos de otros boliches). Si alguna mesa del destino tiene reservas (`clubTable.count({ where: { eventId, reservations: { some: {} } } })`) → `conflict("Este evento ya tiene reservas: no se puede reemplazar su mapa")`. En una transacción: borrar mesas y pisos del destino; crear cada piso (`floorIndex, name, backgroundImage, zones`) y sus mesas (`label, capacity, price, depositPercent, consumptionPercent, posX, posY`, con el `floorId` nuevo). Las mesas del origen sin piso se copian sin piso.
- [ ] **Step 3: Rutas** `eventsRouter.get("/:id/layout/sources", requireAuth, listLayoutSources)` y `eventsRouter.post("/:id/layout/copy", requireAuth, copyLayout)`. Validación del body con un `layoutCopySchema = z.object({ sourceEventId: uuid })` en `validators.ts`.
- [ ] **Step 4: Compilar.** `npx tsc --noEmit`. Esperado: sin errores.
- [ ] **Step 5: Script de verificación** (`<scratchpad>/verify-copy.mts`, mismo esquema que Task 1): crea dos eventos de prueba en Kora (A con 2 pisos, zonas y 3 mesas; B vacío) y comprueba:
  - `GET B/layout/sources` incluye a A con `tablesCount: 3`.
  - `POST B/layout/copy { sourceEventId: A }` → 200; B queda con los mismos pisos, zonas, plano y 3 mesas (ids distintos a los de A).
  - Copiar a un evento con una reserva (usar el evento demo en curso de Kora, `KORA0101`) → 409, y sus mesas siguen intactas.
  - `sourceEventId` = el mismo evento → 400.
  - Borra A y B en `finally`.
  Esperado: todas `OK`.

### Task 3: Módulo de sectores compartido y vista del cliente

**Files:**
- Create: `apps/api/public/js/floor-zones.js`
- Modify: `apps/api/public/css/kluby.css` (sección "Mapa 2D de mesas", ~línea 980; reemplazar `.map-stage-label`)
- Modify: `apps/api/public/js/app-client.js` (`stepMap`, ~líneas 475 y 526–540)
- Modify: `apps/api/public/index.html:50` (quitar el `map-stage-label` del mock)

**Interfaces:**
- Produces (exports de `floor-zones.js`):
  - `ZONE_KINDS: Record<ZoneKind, { label: string, color: string, icon: string }>` (p. ej. `PISTA: { label: "Pista", color: "#8b5cf6", icon: "🪩" }`).
  - `FLOOR_TEMPLATES: { id: string, name: string, description: string, zones: Zone[], tables: { label, capacity, posX, posY }[] }[]` con `pista-central`, `barra-fondo`, `terraza-vip` (contenido según el spec, "Plantillas").
  - `newZoneId(): string` (p. ej. `"z" + crypto.randomUUID().slice(0, 8)`).
  - `clampZone(zone): Zone` → mismo sector con `w, h ≥ 4`, dentro de [0, 100], redondeado a 0,1.
  - `zonesHtml(zones, { selectedId = null, interactive = false } = {}): string` → un `<div class="map-zone map-zone--KIND" data-zone="id" style="left/top/width/height en %; --zone-color">` por sector, con el nombre en `<span class="map-zone-name">`; si `interactive`, el seleccionado lleva `is-selected` y un `<span class="map-zone-handle" data-zone-handle>`.
- [ ] **Step 1: Escribir `floor-zones.js`** con esos exports. Las tres plantillas usan solo coordenadas que pasan `clampZone` sin cambios, y las mesas sugeridas no se superponen con sectores de tipo `BARRA`, `DJ` o `ESCENARIO`.
- [ ] **Step 2: CSS.** `.map-zone` absoluto, `z-index: 1` (las mesas tienen que quedar encima: verificar/subir `.map-table` a `z-index: 2`), borde y fondo con `--zone-color` semitransparente, nombre centrado en mayúsculas pequeñas que se oculta con `container-type: size` + `@container (max-height: 28px)` o recorte con `text-overflow` (criterio del implementador). Fuera del diseñador: `pointer-events: none`. `.designer .map-zone`: `cursor: grab; touch-action: none`; `.map-zone-handle` de 28 × 28 px en la esquina inferior derecha. Borrar la regla `.map-stage-label`.
- [ ] **Step 3: Cliente.** Quitar el `<span class="map-stage-label">` del mapa; en `renderMap` limpiar `.map-zone` junto con `.map-table` e insertar `zonesHtml(floor.zones ?? [])` antes de las mesas. No cambiar el filtro de pisos sin mesas (Review Focus 1).
- [ ] **Step 4: Verificar compilación del backend** (no cambió, pero el build completo debe pasar): `npx tsc --noEmit`. Después, verificación visual en Task 6.

### Task 4: Sectores en el diseñador (mover, redimensionar, editar)

**Files:**
- Modify: `apps/api/public/js/panel-admin.js` (`renderFloorsAndDesigner`, líneas ~866–1250)

**Interfaces:**
- Consumes: `ZONE_KINDS`, `newZoneId`, `clampZone`, `zonesHtml` de Task 3; `floors` en `tables/bulk` de Task 1.
- Produces: estado del diseñador `d.zones: Record<floorId, Zone[]>` (cargado de `floor.zones`), `d.selected` pasa a ser `{ type: "table" | "zone", key }` o `null`; funciones internas `addZone()`, `renderCanvas()` (ahora dibuja sectores + mesas), `selectZone(id)`. Task 5 usa `d.zones`, `markDirty()`, `renderAll()` y `reloadFromServer()`.

- [ ] **Step 1: Estado y dibujo.** Cargar `d.zones` desde `floorsRes.floors` y `reloadFromServer`; quitar el `<span class="map-stage-label">` del lienzo y su referencia en `pointerdown`; `renderCanvas` inserta `zonesHtml(d.zones[floorId], { selectedId, interactive: true })` antes de las mesas.
- [ ] **Step 2: Agregar sector.** Botón `＋ Agregar sector` (`data-add-zone`) junto a "＋ Agregar mesa": crea `{ id: newZoneId(), kind: "OTRO", name: "Sector", x: 40, y: 40, w: 20, h: 15 }` en el piso actual (si hay 30, toast `"Máximo 30 sectores por piso"`), lo selecciona y marca dirty.
- [ ] **Step 3: Arrastrar y redimensionar.** En el `pointerdown` existente: si el target está en `[data-zone-handle]` → `drag = { mode: "resize", zone, startW, startH, … }`; si está en `.map-zone` (y no en una mesa) → `mode: "move"` con el desplazamiento del puntero dentro del sector; mesas → `mode: "table"` como hoy. `pointermove` actualiza `x/y` o `w/h` pasando por `clampZone` y mueve el nodo sin re-renderizar; `endDrag` marca dirty si hubo movimiento y selecciona.
- [ ] **Step 4: Editor lateral de sector.** Con un sector seleccionado, `renderEditor` muestra: `Nombre` (input, maxlength 30), `Tipo` (select con `ZONE_KINDS`; al cambiar el tipo, si el nombre seguía siendo el label del tipo anterior, se reemplaza por el nuevo), botones `Duplicar` (copia desplazada +4 %, recortada), `Eliminar sector` y `Listo`. Flechas del teclado mueven el sector seleccionado (Shift = 5 %), Supr/Backspace lo borra. Sin selección, el resumen suma `Sectores en este piso`.
- [ ] **Step 5: Guardado.** `save()` envía `floors: d.floors.map((f) => ({ id: f.id, zones: (d.zones[f.id] ?? []).map(clampZone) }))` junto con `tables`; valida antes que ningún nombre esté vacío (`"Hay un sector sin nombre"`). "Descartar cambios" y borrar un piso también limpian `d.zones` de ese piso.
- [ ] **Step 6: Verificar.** `npx tsc --noEmit` y verificación en el navegador en Task 6.

### Task 5: Plantillas y "Copiar mapa de otro evento" en el diseñador

**Files:**
- Modify: `apps/api/public/js/panel-admin.js` (misma función; botones en la tarjeta de cada piso y en la barra del lienzo)

**Interfaces:**
- Consumes: `FLOOR_TEMPLATES`, `zonesHtml`, `newZoneId` (Task 3); `d.zones`, `addTable`-style objetos de mesa, `markDirty`, `renderAll`, `reloadFromServer` (Task 4); endpoints de Task 2.

- [ ] **Step 1: Selector de plantillas.** Botón `Usar plantilla` (`data-floor-template`) en la tarjeta de cada piso. Abre un modal (usar el helper de modal que ya usa `panel-admin.js`; si no hay, un `<dialog>` con las clases de `card`) con una tarjeta por plantilla: vista previa = un `.map-canvas` chico con `zonesHtml(t.zones)` + puntos de las mesas sugeridas, nombre y descripción. Casilla `Agregar mesas sugeridas` (marcada por defecto; deshabilitada con el texto `"Este piso ya tiene mesas"` si las tiene).
- [ ] **Step 2: Aplicar plantilla.** Si el piso ya tiene sectores, `confirm("Esto reemplaza los sectores de este piso. ¿Seguimos?")`. Copia las zonas con ids nuevos (`newZoneId()`); si corresponde, agrega las mesas sugeridas como mesas nuevas (`id: null`, precio/seña/consumición por defecto de `addTable`: 100000 / 20 / 100) evitando etiquetas repetidas en el piso. Cambia al piso, marca dirty y re-renderiza. No guarda.
- [ ] **Step 3: Copiar mapa.** Botón `Copiar mapa de otro evento` (`data-copy-layout`) arriba, en la tarjeta "Pisos". Abre un modal con `GET /layout/sources` (vacío → `"No hay otros eventos de este boliche con mapa"`), cada fila con nombre, fecha (`formatLongDay`), pisos y mesas, y botón `Copiar`. Si `d.dirty`, `confirm("Tenés cambios sin guardar que se van a perder. ¿Copiar igual?")`. Llama a `POST /layout/copy`; éxito → toast `"Mapa copiado de <evento>"` y `reloadFromServer()`; 409 → toast de error con el mensaje del servidor.
- [ ] **Step 4: Verificar.** `npx tsc --noEmit` y verificación en el navegador en Task 6.

### Task 6: Sectores en el seed y verificación de punta a punta

**Files:**
- Modify: `apps/api/prisma/seed.ts` (upsert de pisos, ~línea 159)

- [ ] **Step 1: Seed.** Pisos de Kora con zonas: "Pista Principal" = plantilla `pista-central` ajustada a `TABLE_LAYOUT` piso 1 (las mesas P1–P6 no quedan encima de BARRA/DJ); "Terraza VIP" = `terraza-vip` ajustada a VIP1–VIP4. Las zonas van en `create` y en `update` del upsert (la demo vuelve a un estado conocido). Las coordenadas se escriben en el seed (no importar el módulo del frontend).
- [ ] **Step 2: Correr el seed contra Supabase** (`DIRECT_URL`/`DATABASE_URL` = `POSTGRES_URL_NON_POOLING`). Esperado: `✔ Demo lista`.
- [ ] **Step 3: Verificación en navegador** (Playwright contra `npm run dev` local con la base de Supabase), en 1280 × 800 y en 390 × 844:
  - Dueño Kora → evento → Mapa: se ven los sectores; mover uno, redimensionar con el tirador (también con toque en 390 px), renombrar, cambiar tipo, duplicar, borrar, agregar; guardar; recargar y ver que persistió.
  - Usar plantilla en un piso nuevo sin mesas (con mesas sugeridas) y en un piso con mesas (casilla deshabilitada).
  - Crear un evento nuevo y usar "Copiar mapa de otro evento" desde la noche de Kora: aparecen pisos, sectores, plano y mesas. Intentar copiar sobre el evento en curso con reservas: mensaje de error y nada cambia. Borrar el evento de prueba.
  - Cliente Anfitrión → reservar en Kora → elegir mesa: se ven los sectores debajo de las mesas, tocar encima de un sector no hace nada, tocar una mesa la selecciona; ya no aparece el cartel "ESCENARIO".
  Esperado: todo lo anterior sin errores en la consola.
- [ ] **Step 4: Volver a correr el seed** para dejar la demo limpia después de las pruebas. Avisar al usuario que commitee y haga push con GitHub Desktop (Vercel aplica la migración, que ya está aplicada, sin cambios).
