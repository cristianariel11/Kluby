import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash("kluby123", 10);

  const owner = await prisma.user.upsert({
    where: { email: "dueno@kluby.test" },
    update: {},
    create: {
      email: "dueno@kluby.test",
      passwordHash,
      name: "Mora Álvarez",
      phone: "1130000001",
      role: "OWNER",
    },
  });

  const client = await prisma.user.upsert({
    where: { email: "cliente@kluby.test" },
    update: {},
    create: {
      email: "cliente@kluby.test",
      passwordHash,
      name: "Luca Ferreyra",
      phone: "1130000002",
      role: "CLIENT",
    },
  });

  const club = await prisma.club.upsert({
    where: { slug: "luna-roja" },
    update: {},
    create: {
      ownerId: owner.id,
      name: "Luna Roja",
      slug: "luna-roja",
      city: "Buenos Aires",
      address: "Honduras 5400, Palermo",
      description:
        "Pista larga, palcos altos y una noche que arranca tarde. Las mesas quedan marcadas y la entrada es con QR.",
    },
  });

  const event = await prisma.event.upsert({
    where: { id: "seed-event-luna-viernes" },
    update: {},
    create: {
      id: "seed-event-luna-viernes",
      clubId: club.id,
      name: "Viernes Luna Roja",
      date: "2026-12-11",
      startTime: "23:30",
      status: "PUBLISHED",
    },
  });

  const tables = [
    { id: "seed-table-vip-1", name: "VIP 1", capacity: 6, price: 80000, zone: "VIP" },
    { id: "seed-table-vip-2", name: "VIP 2", capacity: 6, price: 80000, zone: "VIP" },
    { id: "seed-table-palco-1", name: "Palco 1", capacity: 10, price: 150000, zone: "Palco" },
    { id: "seed-table-pista-1", name: "Pista 1", capacity: 4, price: 25000, zone: "Pista" },
    { id: "seed-table-pista-2", name: "Pista 2", capacity: 4, price: 25000, zone: "Pista" },
    { id: "seed-table-pista-4", name: "Pista 4", capacity: 4, price: 25000, zone: "Pista", status: "RESERVED" as const },
  ];

  for (const table of tables) {
    await prisma.table.upsert({
      where: { id: table.id },
      update: {},
      create: { ...table, eventId: event.id },
    });
  }

  await prisma.reservation.upsert({
    where: { id: "seed-reservation-pista-4" },
    update: {},
    create: {
      id: "seed-reservation-pista-4",
      userId: client.id,
      tableId: "seed-table-pista-4",
      guests: 3,
      status: "CONFIRMED",
      qrToken: "seed-qr-luna-pista-4",
      payment: {
        create: {
          amount: 25000,
          status: "APPROVED",
          method: "SIMULATED",
        },
      },
    },
  });

  console.log("Seed listo.");
  console.log("Dueño: dueno@kluby.test / kluby123");
  console.log("Cliente: cliente@kluby.test / kluby123");
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
