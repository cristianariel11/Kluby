# Plantilla de sectores editables y copia de mapa entre eventos

Fecha: 2026-12-06 · Estado: aprobado el enfoque, pendiente aprobación del documento

## Por qué

Muchos boliches no tienen un plano en imagen. Hoy, sin plano, el mapa de mesas es un fondo liso:
el cliente no sabe dónde queda la pista, la barra o la entrada, y el dueño no tiene referencia
para ubicar las mesas. Además el mapa se guarda **por evento**, así que un boliche que crea un
evento por fin de semana tiene que rearmarlo cada vez.

## Objetivos

1. **Sectores editables por piso.** Rectángulos con nombre y tipo (PISTA, BARRA, DJ, ENTRADA,
   BAÑOS, etc.) que el dueño puede **mover, redimensionar, renombrar, agregar y borrar** en el
   diseñador, igual que hoy mueve las mesas.
2. **Plantillas hechas por nosotros** para arrancar rápido: el dueño elige una, se cargan sus
   sectores (y, si quiere, mesas sugeridas) y después la ajusta a su boliche.
3. **Copiar el mapa de un evento anterior** del mismo boliche: pisos, plano, sectores y mesas.
4. **El cliente ve los sectores** al elegir mesa en la reserva.

## No objetivos

- Precio, capacidad o reportes por sector (los sectores son solo visuales).
- Formas que no sean rectángulos (círculos, polígonos), rotación, o dibujo libre.
- Plantillas creadas por el dueño o guardadas a nivel boliche (la reutilización se resuelve con
  "copiar de un evento anterior").
- Deshacer/rehacer.

## Anti-objetivos (sería un fracaso aunque funcione)

- Que convertir la plantilla la "congele" como imagen y los sectores dejen de poder editarse.
- Que copiar un mapa borre o pise mesas que ya tienen reservas.
- Que en el celular no se puedan mover/redimensionar los sectores (el dueño usa mucho el teléfono).
- Que los sectores tapen las mesas o impidan tocarlas, en el panel o en la vista del cliente.

## Enfoques considerados

| Enfoque | Qué implica | Veredicto |
|---|---|---|
| **A. Lista de sectores dentro de cada piso** (campo JSON en `EventFloor`) | Un solo cambio de base, se guarda con el mismo "Guardar layout", copiar es copiar la lista | **Elegido**: lo más simple y robusto; hoy no hace falta consultar sectores sueltos |
| B. Tabla `FloorZone` aparte | Migración + rutas CRUD + validaciones; útil si algún día hay precio/reportes por sector | Descartado: más del doble de trabajo sin beneficio actual |
| C. Renderizar la plantilla como imagen y subirla como plano | Reutiliza el plano actual | Descartado: los sectores dejarían de ser editables |

## Diseño

### Datos

- Migración nueva: `EventFloor.zones Json @default("[]")`.
- Cada sector: `{ id: string, kind: ZoneKind, name: string, x: number, y: number, w: number, h: number }`
  - `x, y, w, h` en **porcentaje del lienzo** (0–100), igual que `posX/posY` de las mesas, así el
    mapa escala con cualquier pantalla. `x, y` = esquina superior izquierda.
  - `id`: string corto generado en el cliente (sirve para seleccionar/editar; no es clave de base).
- `ZoneKind`: `PISTA, BARRA, DJ, ESCENARIO, ENTRADA, BANOS, VIP, FUMADORES, GUARDARROPA, OTRO`.
  El tipo define el color e ícono; el nombre es libre (por defecto, el nombre legible del tipo).
- Validación (zod): máx. 30 sectores por piso; `name` 1–30 caracteres; `x, y` en [0, 100];
  `w, h` en [4, 100]; `x + w ≤ 100` e `y + h ≤ 100` (se recorta en el cliente antes de mandar).

### Guardado

- El botón **"Guardar layout"** sigue siendo uno solo. `POST /api/events/:id/tables/bulk` acepta
  además `floors: [{ id, zones }]` opcional y guarda sectores y mesas **en la misma transacción**.
  Si se omite `floors`, el comportamiento es el de hoy (compatibilidad).
- `GET /api/events/:id/floors` y `GET /api/events/:id/tables` devuelven `zones` en cada piso.

### Plantillas

- Definidas en el frontend (`public/js/floor-templates.js`), sin base de datos. Tres para empezar:
  1. **Pista central**: pista al medio, DJ arriba, barra a un costado, entrada y baños abajo.
  2. **Salón con barra al fondo**: barra a lo ancho del fondo, pista adelante, DJ en una esquina.
  3. **Terraza / VIP**: sector VIP, barra chica, fumadores, entrada.
- Cada plantilla trae sectores y una lista de **mesas sugeridas** (etiqueta, capacidad, posición;
  precio/seña tomados de los valores por defecto que hoy usa "Agregar mesa").
- En el diseñador, botón **"Usar plantilla"** (por piso). Abre un selector con una vista previa
  dibujada de cada plantilla y una casilla **"Agregar mesas sugeridas"**.
  - Reemplaza los sectores del piso (pide confirmación si ya había sectores).
  - Las mesas sugeridas solo se agregan si el piso **no tiene mesas**; si tiene, la casilla aparece
    deshabilitada con la explicación.
  - No guarda solo: marca "Cambios sin guardar" como cualquier edición.
- Se puede usar plantilla también en un piso **con plano** (los sectores se dibujan encima de la
  imagen, semitransparentes); el caso principal es sin plano.

### Diseñador (panel del dueño → evento → Mapa)

- Se quita el cartel fijo "ESCENARIO" del lienzo (en panel y en vista del cliente): pasa a ser un
  sector más (`ESCENARIO` o `DJ`).
- Capas del lienzo: plano (fondo) → sectores → mesas. Las mesas siempre quedan por encima.
- Botón **"＋ Agregar sector"** junto a "＋ Agregar mesa": crea un sector `OTRO` centrado.
- **Mover**: arrastrando el sector (mismo mecanismo de Pointer Events que las mesas, mouse/touch/lápiz).
- **Redimensionar**: tirador en la esquina inferior derecha del sector seleccionado (área táctil
  ≥ 28 px). Tamaño mínimo 4 % × 4 %; no puede salir del lienzo.
- **Seleccionar** un sector abre en el panel lateral: nombre, tipo (select), y botones
  "Duplicar" y "Eliminar". Con un sector seleccionado, las flechas del teclado lo mueven
  (como pasa con las mesas).
- El panel lateral sin selección suma "Sectores en este piso: N".

### Vista del cliente (reserva → elegir mesa)

- Los sectores se dibujan debajo de las mesas, **sin interacción** (`pointer-events: none`), con
  su nombre visible. Si el sector es chico, el nombre se achica o se oculta antes que tapar mesas.
- Misma paleta de colores por tipo que en el diseñador.

### Copiar mapa de un evento anterior

- Botón **"Copiar mapa de otro evento"** en la pestaña Mapa. Abre una lista de los otros eventos del
  mismo boliche que tienen al menos un piso con mesas o sectores (más recientes primero), con
  fecha, cantidad de pisos y de mesas.
- Endpoint: `POST /api/events/:id/layout/copy` con `{ sourceEventId }`.
  - Requiere ser manager del boliche (mismo chequeo que el resto del diseñador) y que el evento
    origen sea del **mismo boliche**.
  - **Bloqueado** (409 con mensaje claro) si el evento destino tiene alguna mesa con reservas
    (cualquier estado), igual que hoy no se puede borrar una mesa con reservas.
  - En una transacción: borra pisos y mesas del destino; copia pisos (`floorIndex`, `name`,
    `backgroundImage`, `zones`) y mesas (todos sus campos, apuntando al piso copiado). El plano se
    reutiliza por referencia (los assets son inmutables, no hace falta duplicar la imagen).
- Si hay cambios sin guardar, pide confirmación antes de copiar. Después de copiar, recarga el
  diseñador.

### Datos de demo

- El seed agrega sectores a los dos pisos de Kora (Pista Principal y Terraza VIP), para que la demo
  muestre la función sin pasos previos. Después de implementar, se vuelve a correr el seed contra
  Supabase.

## Restricciones

- Frontend en JS plano (módulos ES, sin framework) dentro de `apps/api/public`; seguir el estilo
  y las clases CSS existentes (`kluby.css`, tema oscuro).
- Backend Express + Prisma 7 + zod; la migración tiene que correr con `prisma migrate deploy`
  en el build de Vercel.
- Sin tests automáticos en el repo: se verifica a mano en la app (panel y vista del cliente,
  escritorio y ancho de celular).

## Queda a criterio de quien implemente

- Coordenadas exactas, colores e íconos de cada plantilla y tipo de sector.
- Diseño visual del selector de plantillas y del selector de evento a copiar.
- Cómo se achica/oculta el nombre en sectores chicos.
