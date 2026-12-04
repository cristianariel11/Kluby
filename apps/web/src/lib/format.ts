const money = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 0,
});

export function formatMoney(value: number) {
  return money.format(value);
}

export function formatNight(date: string, startTime: string) {
  const [year, month, day] = date.split("-").map(Number);
  const formatted = new Intl.DateTimeFormat("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(year, month - 1, day));
  return `${formatted} · ${startTime} hs`;
}

export const reservationLabel: Record<string, string> = {
  PENDING_PAYMENT: "Pendiente de pago",
  CONFIRMED: "Confirmada",
  CANCELLED: "Cancelada",
  USED: "Ingresó",
};

export const tableLabel: Record<string, string> = {
  AVAILABLE: "Libre",
  HELD: "En pago",
  RESERVED: "Reservada",
};
