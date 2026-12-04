export type Role = "CLIENT" | "OWNER";

export type User = {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  role: Role;
};

export type Table = {
  id: string;
  name: string;
  capacity: number;
  price: number;
  zone: string;
  status: "AVAILABLE" | "HELD" | "RESERVED";
};

export type Event = {
  id: string;
  name: string;
  date: string;
  startTime: string;
  status: "DRAFT" | "PUBLISHED";
  club?: { id: string; name: string; slug: string; city: string };
  tables?: Table[];
};

export type Club = {
  id: string;
  name: string;
  slug: string;
  city: string;
  address: string;
  description: string;
  events?: Event[];
};

export type Payment = {
  id: string;
  amount: number;
  status: "APPROVED" | "REJECTED";
  method: string;
};

export type Reservation = {
  id: string;
  guests: number;
  status: "PENDING_PAYMENT" | "CONFIRMED" | "CANCELLED" | "USED";
  qrToken: string | null;
  usedAt: string | null;
  createdAt: string;
  payment: Payment | null;
  user?: User;
  table?: Table & { event?: Event };
};
