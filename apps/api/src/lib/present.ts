import { Club, Event, Payment, Reservation, Table, User } from "@prisma/client";

export function publicUser(user: User) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    phone: user.phone,
    role: user.role,
  };
}

export function publicTable(table: Table) {
  return {
    id: table.id,
    name: table.name,
    capacity: table.capacity,
    price: table.price,
    zone: table.zone,
    status: table.status,
  };
}

export function publicEvent(
  event: Event & { tables?: Table[]; club?: Club },
) {
  return {
    id: event.id,
    name: event.name,
    date: event.date,
    startTime: event.startTime,
    status: event.status,
    club: event.club
      ? { id: event.club.id, name: event.club.name, slug: event.club.slug, city: event.club.city }
      : undefined,
    tables: event.tables?.map(publicTable),
  };
}

export function publicClub(club: Club & { events?: Event[] }) {
  return {
    id: club.id,
    name: club.name,
    slug: club.slug,
    city: club.city,
    address: club.address,
    description: club.description,
    events: club.events?.map((event) => publicEvent(event)),
  };
}

type ReservationGraph = Reservation & {
  table?: Table & { event?: Event & { club?: Club } };
  payment?: Payment | null;
  user?: User;
};

export function publicReservation(reservation: ReservationGraph) {
  return {
    id: reservation.id,
    guests: reservation.guests,
    status: reservation.status,
    qrToken: reservation.qrToken,
    usedAt: reservation.usedAt,
    createdAt: reservation.createdAt,
    payment: reservation.payment
      ? {
          id: reservation.payment.id,
          amount: reservation.payment.amount,
          status: reservation.payment.status,
          method: reservation.payment.method,
        }
      : null,
    user: reservation.user ? publicUser(reservation.user) : undefined,
    table: reservation.table
      ? {
          ...publicTable(reservation.table),
          event: reservation.table.event ? publicEvent(reservation.table.event) : undefined,
        }
      : undefined,
  };
}
