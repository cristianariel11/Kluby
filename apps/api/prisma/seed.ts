/**
 * Seed demo de la tesis: `npm run ensure:tesis-demo`.
 * Es idempotente: se puede correr las veces que haga falta y deja la demo en estado conocido.
 * Contraseña de todas las cuentas: password123
 *
 * Los códigos fijos del seed contienen "O" o "0", caracteres que el generador de códigos
 * de la app no usa: nunca chocan con reservas reales.
 */
import "dotenv/config";
import type { ClubTable, EventNight, Prisma } from "../src/generated/prisma/client.js";
import type { ClubPersonnelInviteRole, ReservationMode, ReservationStatus, UserRole } from "../src/generated/prisma/enums.js";
import { prisma } from "../src/lib/prisma.js";
import { computeCommission } from "../src/services/commissionService.js";
import { getBalance, pointsForSpend } from "../src/services/loyaltyService.js";
import { hashPassword } from "../src/utils/crypto.js";
import { dec, percentOf, round2, shareOf } from "../src/utils/money.js";
import { DEFAULT_REFUND_POLICY } from "../src/utils/refundPolicy.js";
import { arDateKey, arMidnight, eventStartsAt } from "../src/utils/time.js";

const DEMO_PASSWORD = "password123";
const DAY = 86_400_000;

type SeedUser = { email: string; fullName: string; phone: string; role: UserRole; dni?: string };

const USERS: SeedUser[] = [
  { email: "anfitrion@kluby.com", fullName: "Martina Anfitriona", phone: "+54 11 5555-0001", role: "CLIENT", dni: "30111222" },
  { email: "invitado1@kluby.com", fullName: "Joaquín Invitado", phone: "+54 11 5555-0002", role: "CLIENT", dni: "30111333" },
  { email: "invitado2@kluby.com", fullName: "Camila Invitada", phone: "+54 11 5555-0003", role: "CLIENT", dni: "30111444" },
  { email: "duenokluby1@kluby.com", fullName: "Diego Dueño", phone: "+54 11 5555-0100", role: "CLUB_ADMIN" },
  { email: "puerta@kluby.com", fullName: "Pablo Puerta", phone: "+54 11 5555-0200", role: "PUERTA" },
  { email: "publi@kluby.com", fullName: "Paula RRPP", phone: "+54 11 5555-0300", role: "STAFF" },
  { email: "admin@kluby.com", fullName: "Admin Kluby", phone: "+54 11 5555-0999", role: "SUPER_ADMIN" },
  // Clientes de historial: alimentan los reportes Premium (no son cuentas pedidas para la demo).
  { email: "sofia.historial@kluby.com", fullName: "Sofía Historial", phone: "+54 11 5555-1001", role: "CLIENT" },
  { email: "martin.historial@kluby.com", fullName: "Martín Historial", phone: "+54 11 5555-1002", role: "CLIENT" },
  { email: "lucia.historial@kluby.com", fullName: "Lucía Historial", phone: "+54 11 5555-1003", role: "CLIENT" },
];

const PRODUCTS = [
  { category: "Vodka", name: "Absolut 750 ml", description: "Con 4 energizantes", price: 65000 },
  { category: "Vodka", name: "Smirnoff 750 ml", description: "Con 4 energizantes", price: 48000 },
  { category: "Vodka", name: "Grey Goose 750 ml", description: "Con 4 energizantes", price: 145000 },
  { category: "Whisky", name: "Johnnie Walker Black Label 750 ml", description: "Con hielo y agua", price: 125000 },
  { category: "Whisky", name: "Chivas Regal 12 años 750 ml", description: "Con hielo y agua", price: 130000 },
  { category: "Espumantes", name: "Chandon Extra Brut 750 ml", description: null, price: 55000 },
  { category: "Espumantes", name: "Moët & Chandon Imperial 750 ml", description: null, price: 190000 },
  { category: "Aperitivos", name: "Fernet Branca 750 ml", description: "Con 2 Coca-Cola 1,5 L", price: 42000 },
  { category: "Gin", name: "Bombay Sapphire 750 ml", description: "Con 4 tónicas", price: 70000 },
  { category: "Sin alcohol", name: "Pack 6 Red Bull", description: null, price: 21000 },
];

/** Sectores dibujados de cada piso (en % del lienzo), acomodados para no quedar debajo de las mesas. */
const FLOOR_ZONES: Record<1 | 2, { id: string; kind: string; name: string; x: number; y: number; w: number; h: number }[]> = {
  1: [
    { id: "kora-dj", kind: "DJ", name: "DJ", x: 40, y: 2, w: 20, h: 9 },
    { id: "kora-pista", kind: "PISTA", name: "Pista", x: 22, y: 38, w: 56, h: 22 },
    { id: "kora-barra", kind: "BARRA", name: "Barra", x: 88, y: 35, w: 10, h: 45 },
    { id: "kora-entrada", kind: "ENTRADA", name: "Entrada", x: 42, y: 88, w: 16, h: 10 },
    { id: "kora-banos", kind: "BANOS", name: "Baños", x: 2, y: 86, w: 14, h: 12 },
  ],
  2: [
    { id: "kora-vip", kind: "VIP", name: "VIP", x: 8, y: 14, w: 84, h: 32 },
    { id: "kora-barra-terraza", kind: "BARRA", name: "Barra terraza", x: 6, y: 62, w: 22, h: 12 },
    { id: "kora-fumadores", kind: "FUMADORES", name: "Fumadores", x: 72, y: 60, w: 24, h: 26 },
    { id: "kora-entrada-terraza", kind: "ENTRADA", name: "Entrada", x: 40, y: 90, w: 20, h: 9 },
  ],
};

/** Mapa de mesas: Pista Principal (piso 1) y Terraza VIP (piso 2). Precios entre $90.000 y $250.000. */
const TABLE_LAYOUT = [
  { floor: 1, label: "P1", capacity: 6, price: 90000, depositPercent: 10, posX: 15, posY: 25 },
  { floor: 1, label: "P2", capacity: 6, price: 100000, depositPercent: 10, posX: 35, posY: 25 },
  { floor: 1, label: "P3", capacity: 8, price: 110000, depositPercent: 10, posX: 55, posY: 25 },
  { floor: 1, label: "P4", capacity: 8, price: 120000, depositPercent: 10, posX: 75, posY: 25 },
  { floor: 1, label: "P5", capacity: 10, price: 135000, depositPercent: 10, posX: 30, posY: 70 },
  { floor: 1, label: "P6", capacity: 10, price: 150000, depositPercent: 10, posX: 65, posY: 70 },
  { floor: 2, label: "VIP1", capacity: 10, price: 180000, depositPercent: 20, posX: 20, posY: 30 },
  { floor: 2, label: "VIP2", capacity: 10, price: 200000, depositPercent: 20, posX: 50, posY: 30 },
  { floor: 2, label: "VIP3", capacity: 12, price: 220000, depositPercent: 20, posX: 80, posY: 30 },
  { floor: 2, label: "VIP4", capacity: 12, price: 250000, depositPercent: 20, posX: 50, posY: 75 },
];

const nightFromNow = (days: number) => arMidnight(arDateKey(new Date(Date.now() + days * DAY)));

async function ensureUsers() {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const byEmail: Record<string, string> = {};
  for (const u of USERS) {
    const user = await prisma.user.upsert({
      where: { email: u.email },
      create: { email: u.email, passwordHash, fullName: u.fullName, phone: u.phone, role: u.role, dni: u.dni ?? null, isVerified: true },
      update: { passwordHash, fullName: u.fullName, phone: u.phone, role: u.role, isActive: true, isVerified: true },
    });
    byEmail[u.email] = user.id;
  }
  await prisma.user.update({ where: { id: byEmail["duenokluby1@kluby.com"] }, data: { signupClubPlan: "PREMIUM" } });
  return byEmail;
}

async function ensureClub(ownerId: string) {
  const data = {
    ownerId,
    name: "Kora Club",
    description: "Club nocturno en Palermo con dos ambientes: Pista Principal con sonido de primer nivel y Terraza VIP al aire libre.",
    contact: "reservas@koraclub.com.ar · +54 11 4777-0000",
    zone: "CABA" as const,
    address: "Gorriti 5800, Palermo, CABA",
    plan: "PREMIUM" as const,
    pointValue: 10,
    refundPolicy: DEFAULT_REFUND_POLICY,
    isActive: true,
  };
  const existing = await prisma.club.findFirst({ where: { name: "Kora Club" } });
  return existing ? prisma.club.update({ where: { id: existing.id }, data }) : prisma.club.create({ data });
}

async function ensureTeam(clubId: string, ownerId: string, users: Record<string, string>) {
  const members: [string, ClubPersonnelInviteRole][] = [
    [users["puerta@kluby.com"], "PUERTA"],
    [users["publi@kluby.com"], "STAFF"],
  ];
  for (const [userId, role] of members) {
    await prisma.clubMember.upsert({
      where: { clubId_userId: { clubId, userId } },
      create: { clubId, userId, role },
      update: { role, isActive: true },
    });
  }
  for (const [code, role] of [["KORA-PUERTA0", "PUERTA"], ["KORA-STAFF0", "STAFF"]] as const) {
    await prisma.clubJoinInvite.upsert({
      where: { code },
      create: { clubId, createdById: ownerId, code, role, maxUses: 50 },
      update: { clubId, role, isActive: true },
    });
  }
}

async function ensureProducts(clubId: string) {
  const ids: Record<string, string> = {};
  for (const p of PRODUCTS) {
    const existing = await prisma.product.findFirst({ where: { clubId, name: p.name, eventId: null } });
    const product = existing
      ? await prisma.product.update({ where: { id: existing.id }, data: { ...p, stock: Math.max(existing.stock, 40) } })
      : await prisma.product.create({ data: { ...p, clubId, stock: 40 } });
    ids[p.name] = product.id;
  }
  return ids;
}

async function ensureEvent(
  clubId: string,
  spec: { name: string; date: Date; startTime: string; endTime: string; genre: string; description: string },
  opts: { keepInFuture: boolean; forceSchedule?: boolean; isPublished?: boolean },
) {
  const isPublished = opts.isPublished ?? true;
  const existing = await prisma.eventNight.findFirst({ where: { clubId, name: spec.name } });
  let event: EventNight;
  if (!existing) {
    event = await prisma.eventNight.create({ data: { ...spec, clubId, isPublished } });
  } else {
    // Los eventos futuros de la demo se corren hacia adelante si ya quedaron en el pasado.
    // forceSchedule reescribe fecha y horario en cada corrida (evento "en curso" de la demo).
    const shouldMove = opts.keepInFuture && existing.date < nightFromNow(2);
    const schedule = opts.forceSchedule
      ? { date: spec.date, startTime: spec.startTime, endTime: spec.endTime }
      : shouldMove
        ? { date: spec.date }
        : {};
    event = await prisma.eventNight.update({
      where: { id: existing.id },
      data: { isPublished, ...schedule },
    });
  }

  const floors = [];
  for (const [floorIndex, name] of [[1, "Pista Principal"], [2, "Terraza VIP"]] as const) {
    const zones = FLOOR_ZONES[floorIndex];
    floors.push(
      await prisma.eventFloor.upsert({
        where: { eventId_floorIndex: { eventId: event.id, floorIndex } },
        create: { eventId: event.id, floorIndex, name, zones },
        update: { name, zones },
      }),
    );
  }

  const tables: Record<string, ClubTable> = {};
  for (const t of TABLE_LAYOUT) {
    const floor = floors.find((f) => f.floorIndex === t.floor)!;
    const existingTable = await prisma.clubTable.findFirst({ where: { eventId: event.id, label: t.label } });
    const data = {
      floorId: floor.id,
      label: t.label,
      capacity: t.capacity,
      price: t.price,
      depositPercent: t.depositPercent,
      consumptionPercent: 100,
      posX: t.posX,
      posY: t.posY,
    };
    tables[t.label] = existingTable
      ? await prisma.clubTable.update({ where: { id: existingTable.id }, data })
      : await prisma.clubTable.create({ data: { ...data, eventId: event.id } });
  }
  return { event, tables };
}

type HistoricReservation = {
  code: string;
  userId: string;
  table: ClubTable;
  status: ReservationStatus;
  mode?: ReservationMode;
  maxGuests?: number;
  guests?: string[];
  orders?: { productId: string; quantity: number }[];
  earnPoints?: boolean;
};

/** Reserva histórica con pagos APPROVED (crea solo si no existe el código). */
async function ensureHistoricReservation(clubId: string, event: EventNight, r: HistoricReservation) {
  const existing = await prisma.reservation.findUnique({ where: { code: r.code } });
  if (existing) return existing;

  const start = eventStartsAt(event);
  const bookedAt = new Date(start.getTime() - 4 * DAY);
  const price = dec(r.table.price);
  const deposit = percentOf(price, r.table.depositPercent);
  const mode = r.mode ?? "STANDARD";
  const maxGuests = r.maxGuests ?? 0;
  const paidInFull = r.status !== "NO_SHOW";
  const hostAmount = paidInFull ? price : deposit;
  const hostSplit = computeCommission(hostAmount, "PREMIUM");

  return prisma.$transaction(async (tx) => {
    const reservation = await tx.reservation.create({
      data: {
        code: r.code,
        userId: r.userId,
        clubId,
        eventId: event.id,
        tableId: r.table.id,
        mode,
        status: r.status,
        maxGuests,
        totalAmount: price,
        depositAmount: deposit,
        confirmedAt: bookedAt,
        checkedInAt: r.status === "COMPLETED" ? new Date(start.getTime() + 60 * 60_000) : null,
        createdAt: bookedAt,
      },
    });
    await tx.payment.create({
      data: {
        reservationId: reservation.id,
        type: paidInFull ? "FULL" : "DEPOSIT",
        status: "APPROVED",
        amount: hostSplit.amount,
        commissionAmount: hostSplit.commissionAmount,
        netToClub: hostSplit.netToClub,
        provider: "DEMO",
        externalReference: `demo:SEED-${r.code}`,
        createdAt: bookedAt,
      },
    });

    for (const [index, guestUserId] of (r.guests ?? []).entries()) {
      const share = shareOf(price, maxGuests);
      const guest = await tx.reservationGuest.create({
        data: { reservationId: reservation.id, userId: guestUserId, status: "CONFIRMED", shareAmount: share, ticketCode: `T${r.code}${index}` },
      });
      const split = computeCommission(share, "PREMIUM");
      await tx.payment.create({
        data: {
          reservationId: reservation.id,
          guestId: guest.id,
          type: "GUEST_SHARE",
          status: "APPROVED",
          amount: split.amount,
          commissionAmount: split.commissionAmount,
          netToClub: split.netToClub,
          provider: "DEMO",
          externalReference: `demo:SEED-${r.code}-G${index}`,
          createdAt: new Date(bookedAt.getTime() + DAY),
        },
      });
    }

    for (const order of r.orders ?? []) {
      const product = await tx.product.findUniqueOrThrow({ where: { id: order.productId } });
      const subtotal = round2(dec(product.price).mul(order.quantity));
      const created = await tx.order.create({
        data: {
          reservationId: reservation.id,
          type: "PRE_ORDER",
          status: "DELIVERED",
          total: subtotal,
          createdAt: bookedAt,
          items: { create: { productId: product.id, quantity: order.quantity, unitPrice: product.price, subtotal } },
        },
      });
      const split = computeCommission(subtotal, "PREMIUM");
      await tx.payment.create({
        data: {
          reservationId: reservation.id,
          type: "CONSUMPTION",
          status: "APPROVED",
          amount: split.amount,
          commissionAmount: split.commissionAmount,
          netToClub: split.netToClub,
          provider: "DEMO",
          externalReference: `order:${created.id}`,
          createdAt: bookedAt,
        },
      });
    }

    if (r.status === "COMPLETED" && r.earnPoints !== false) {
      const points = pointsForSpend(price, 10);
      await tx.loyaltyTransaction.create({
        data: { userId: r.userId, clubId, reservationId: reservation.id, type: "EARNED", points, createdAt: new Date(start.getTime() + 6 * 3_600_000) },
      });
    }
    return reservation;
  });
}

/** Deja el saldo de Kluby Points de un usuario en el valor pedido con un movimiento de ajuste. */
async function ensureBalance(userId: string, clubId: string, target: number) {
  const balance = await getBalance(userId, clubId);
  const diff = target - balance;
  if (diff === 0) return;
  await prisma.loyaltyTransaction.create({
    data: { userId, clubId, type: diff > 0 ? "EARNED" : "REDEEMED", points: Math.abs(diff) },
  });
}

async function ensureOpenTable(clubId: string, hostId: string, event: EventNight, table: ClubTable) {
  const price = dec(table.price);
  const deposit = percentOf(price, table.depositPercent);
  const data: Prisma.ReservationUncheckedCreateInput = {
    code: "KORAOPEN",
    userId: hostId,
    clubId,
    eventId: event.id,
    tableId: table.id,
    mode: "OPEN_TABLE",
    status: "CONFIRMED",
    maxGuests: 4,
    totalAmount: price,
    depositAmount: deposit,
    expiresAt: null,
    confirmedAt: new Date(),
  };
  const existing = await prisma.reservation.findUnique({ where: { code: "KORAOPEN" } });
  if (existing) {
    // Se restaura la mesa para volver a mostrar el flujo de postulaciones desde cero:
    // sin invitados, pagos de invitados, pedidos ni chat de corridas anteriores.
    await prisma.$transaction([
      prisma.chatMessage.deleteMany({ where: { reservationId: existing.id } }),
      prisma.order.deleteMany({ where: { reservationId: existing.id } }),
      prisma.payment.deleteMany({ where: { reservationId: existing.id, NOT: { externalReference: "demo:SEED-KORAOPEN" } } }),
      prisma.reservationGuest.deleteMany({ where: { reservationId: existing.id } }),
    ]);
    await prisma.reservation.update({
      where: { id: existing.id },
      data: { status: "CONFIRMED", eventId: event.id, tableId: table.id, mode: "OPEN_TABLE", maxGuests: 4, expiresAt: null },
    });
    return existing;
  }
  const split = computeCommission(deposit, "PREMIUM");
  return prisma.reservation.create({
    data: {
      ...data,
      payments: {
        create: {
          type: "DEPOSIT",
          status: "APPROVED",
          amount: split.amount,
          commissionAmount: split.commissionAmount,
          netToClub: split.netToClub,
          provider: "DEMO",
          externalReference: "demo:SEED-KORAOPEN",
        },
      },
    },
  });
}

const LIVE_EVENT_NAME = "Kora Live: Check-in de prueba";
const LIVE_CODE = "KORA0101";
const AR_SHIFT_MS = 3 * 3_600_000; // UTC → hora de Argentina (UTC-3)

/** "HH:mm" en hora de Argentina para un instante dado. */
const arTime = (date: Date) => new Date(date.getTime() - AR_SHIFT_MS).toISOString().slice(11, 16);

/** Evento que empezó hace 30 minutos y dura 8 horas: la puerta lo acepta en cualquier momento del día. */
function liveEventSpec() {
  const start = new Date(Date.now() - 30 * 60_000);
  const end = new Date(start.getTime() + 8 * 3_600_000);
  return {
    name: LIVE_EVENT_NAME,
    date: arMidnight(arDateKey(start)),
    startTime: arTime(start),
    endTime: arTime(end),
    genre: "Demo",
    description: "Evento en curso para probar el check-in en staff.html con el código KORA0101. Se reprograma en cada corrida del seed.",
  };
}

/**
 * Hasta esta versión KORA0101 era una reserva histórica de "Kora Opening Season".
 * Si quedó en otro evento, se renombra a KORA0100 para liberar el código de la demo de puerta.
 */
async function releaseLegacyLiveCode(liveEventId: string | null) {
  const legacy = await prisma.reservation.findUnique({ where: { code: LIVE_CODE } });
  if (!legacy || legacy.eventId === liveEventId) return;
  if (await prisma.reservation.findUnique({ where: { code: "KORA0100" } })) {
    throw new Error("KORA0100 y KORA0101 existen fuera del evento en curso; revisá los datos antes de seguir");
  }
  await prisma.$transaction([
    prisma.payment.updateMany({ where: { externalReference: `demo:SEED-${LIVE_CODE}` }, data: { externalReference: "demo:SEED-KORA0100" } }),
    prisma.reservation.update({ where: { id: legacy.id }, data: { code: "KORA0100" } }),
  ]);
}

/** Reserva CONFIRMED y paga del anfitrión en el evento en curso, lista para escanear. */
async function ensureLiveReservation(clubId: string, hostId: string, event: EventNight, table: ClubTable) {
  const price = dec(table.price);
  const deposit = percentOf(price, table.depositPercent);
  const existing = await prisma.reservation.findUnique({ where: { code: LIVE_CODE } });
  if (existing) {
    // Vuelve al estado "sin escanear": borra lo que haya dejado una prueba anterior (check-in, cierre, puntos, pedidos).
    await prisma.$transaction([
      prisma.loyaltyTransaction.deleteMany({ where: { reservationId: existing.id } }),
      prisma.chatMessage.deleteMany({ where: { reservationId: existing.id } }),
      prisma.order.deleteMany({ where: { reservationId: existing.id } }),
      prisma.payment.deleteMany({ where: { reservationId: existing.id, NOT: { externalReference: `demo:SEED-${LIVE_CODE}` } } }),
      prisma.reservationGuest.deleteMany({ where: { reservationId: existing.id } }),
      prisma.reservation.update({
        where: { id: existing.id },
        data: {
          userId: hostId,
          clubId,
          eventId: event.id,
          tableId: table.id,
          mode: "STANDARD",
          status: "CONFIRMED",
          maxGuests: 0,
          totalAmount: price,
          depositAmount: deposit,
          loyaltyPointsRedeemed: 0,
          expiresAt: null,
          checkedInAt: null,
        },
      }),
    ]);
    return existing;
  }
  const split = computeCommission(price, "PREMIUM");
  return prisma.reservation.create({
    data: {
      code: LIVE_CODE,
      userId: hostId,
      clubId,
      eventId: event.id,
      tableId: table.id,
      mode: "STANDARD",
      status: "CONFIRMED",
      totalAmount: price,
      depositAmount: deposit,
      confirmedAt: new Date(),
      payments: {
        create: {
          type: "FULL",
          status: "APPROVED",
          amount: split.amount,
          commissionAmount: split.commissionAmount,
          netToClub: split.netToClub,
          provider: "DEMO",
          externalReference: `demo:SEED-${LIVE_CODE}`,
        },
      },
    },
  });
}

async function main() {
  console.log("→ Usuarios demo");
  const users = await ensureUsers();
  const ownerId = users["duenokluby1@kluby.com"];

  console.log("→ Kora Club, equipo y carta");
  const club = await ensureClub(ownerId);
  await ensureTeam(club.id, ownerId, users);
  const products = await ensureProducts(club.id);

  console.log("→ Eventos pasados con historial");
  const past1 = await ensureEvent(
    club.id,
    {
      name: "Kora Opening Season",
      date: nightFromNow(-35),
      startTime: "23:30",
      endTime: "06:00",
      genre: "House",
      description: "Apertura de temporada con DJs residentes en Pista Principal y Terraza VIP.",
    },
    { keepInFuture: false },
  );
  const past2 = await ensureEvent(
    club.id,
    {
      name: "Kora Saturday Hits",
      date: nightFromNow(-14),
      startTime: "00:00",
      endTime: "06:30",
      genre: "Cachengue",
      description: "Los hits del momento toda la noche.",
    },
    { keepInFuture: false },
  );

  const anfitrion = users["anfitrion@kluby.com"];
  const sofia = users["sofia.historial@kluby.com"];
  const martin = users["martin.historial@kluby.com"];
  const lucia = users["lucia.historial@kluby.com"];

  const existingLive = await prisma.eventNight.findFirst({ where: { clubId: club.id, name: LIVE_EVENT_NAME }, select: { id: true } });
  await releaseLegacyLiveCode(existingLive?.id ?? null);

  // El anfitrión gana 750 puntos por noche (5% de $150.000 a $10 por punto) → 1.500 en total.
  await ensureHistoricReservation(club.id, past1.event, { code: "KORA0100", userId: anfitrion, table: past1.tables.P6, status: "COMPLETED" });
  await ensureHistoricReservation(club.id, past1.event, {
    code: "KORA0102",
    userId: sofia,
    table: past1.tables.VIP2,
    status: "COMPLETED",
    orders: [
      { productId: products["Absolut 750 ml"], quantity: 2 },
      { productId: products["Chandon Extra Brut 750 ml"], quantity: 1 },
    ],
  });
  await ensureHistoricReservation(club.id, past1.event, { code: "KORA0103", userId: martin, table: past1.tables.P3, status: "COMPLETED" });
  await ensureHistoricReservation(club.id, past1.event, {
    code: "KORA0104",
    userId: lucia,
    table: past1.tables.VIP4,
    status: "COMPLETED",
    mode: "OPEN_TABLE",
    maxGuests: 3,
    guests: [users["invitado1@kluby.com"], users["invitado2@kluby.com"]],
    orders: [{ productId: products["Moët & Chandon Imperial 750 ml"], quantity: 1 }],
  });

  await ensureHistoricReservation(club.id, past2.event, { code: "KORA0201", userId: anfitrion, table: past2.tables.P6, status: "COMPLETED" });
  await ensureHistoricReservation(club.id, past2.event, {
    code: "KORA0202",
    userId: sofia,
    table: past2.tables.P5,
    status: "COMPLETED",
    orders: [{ productId: products["Fernet Branca 750 ml"], quantity: 3 }],
  });
  await ensureHistoricReservation(club.id, past2.event, {
    code: "KORA0203",
    userId: martin,
    table: past2.tables.VIP3,
    status: "COMPLETED",
    orders: [{ productId: products["Johnnie Walker Black Label 750 ml"], quantity: 2 }],
  });
  await ensureHistoricReservation(club.id, past2.event, { code: "KORA0204", userId: lucia, table: past2.tables.P1, status: "COMPLETED" });
  await ensureHistoricReservation(club.id, past2.event, { code: "KORA0205", userId: lucia, table: past2.tables.P2, status: "NO_SHOW" });

  console.log("→ Eventos futuros (Pista Principal + Terraza VIP)");
  const future1 = await ensureEvent(
    club.id,
    {
      name: "Kora Fridays: Techno Underground",
      date: nightFromNow(7),
      startTime: "23:59",
      endTime: "06:00",
      genre: "Techno",
      description: "Line-up de techno en Pista Principal y sunset set en la Terraza VIP.",
    },
    { keepInFuture: true },
  );
  await ensureEvent(
    club.id,
    {
      name: "Sábado Kora: Reggaetón & Hits",
      date: nightFromNow(14),
      startTime: "00:30",
      endTime: "07:00",
      genre: "Reggaetón",
      description: "Reggaetón, cumbia y hits. Mesas VIP con servicio de botellas.",
    },
    { keepInFuture: true },
  );

  console.log("→ Mesa Abierta futura lista para postulaciones");
  await ensureOpenTable(club.id, anfitrion, future1.event, future1.tables.VIP1);

  await prisma.eventInvite.upsert({
    where: { code: "VIP-KORA01" },
    create: { eventId: future1.event.id, createdById: users["publi@kluby.com"], code: "VIP-KORA01" },
    update: { eventId: future1.event.id, isActive: true },
  });

  console.log("→ Evento en curso para probar la puerta (KORA0101)");
  // Sin publicar: ya empezó (no se puede reservar), así que no aparece en Explorar; la puerta y el panel sí lo ven.
  const live = await ensureEvent(club.id, liveEventSpec(), { keepInFuture: false, forceSchedule: true, isPublished: false });
  await ensureLiveReservation(club.id, anfitrion, live.event, live.tables.P1);

  console.log("→ Saldos de Kluby Points");
  await ensureBalance(anfitrion, club.id, 1500);
  await ensureBalance(users["invitado1@kluby.com"], club.id, 0);
  await ensureBalance(users["invitado2@kluby.com"], club.id, 0);

  console.log("\n✔ Demo lista. Contraseña de todas las cuentas: password123");
  console.table(USERS.slice(0, 7).map((u) => ({ email: u.email, rol: u.role })));
  console.log(`Kora Club: ${club.id} · Mesa Abierta: código KORAOPEN · Invitación RRPP: VIP-KORA01 · Equipo: KORA-PUERTA0 / KORA-STAFF0`);
  console.log(
    `Puerta: código KORA0101 en "${LIVE_EVENT_NAME}" (${live.event.startTime} → ${live.event.endTime} hora AR). ` +
      "Si pasaron más de 8 horas, volvé a correr el seed.",
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
