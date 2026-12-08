import { z } from "zod";
import { refundPolicySchema } from "./refundPolicy.js";
import { arMidnight } from "./time.js";

// ───────────── Primitivos ─────────────

export const uuid = z.uuid("Identificador inválido");
export const idParam = z.object({ id: uuid });

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "La hora debe tener formato HH:mm");

/** Acepta "YYYY-MM-DD" o un ISO completo y lo normaliza a la medianoche de Argentina. */
const nightDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}/, "La fecha debe tener formato YYYY-MM-DD")
  .transform((value) => arMidnight(value));

/** URL absoluta o ruta de un asset propio (/api/assets/:id). */
const imageRef = z
  .string()
  .trim()
  .max(500)
  .refine((v) => /^https?:\/\//.test(v) || /^\/api\/assets\/[0-9a-f-]{36}$/.test(v), "Imagen inválida");

const email = z.email("El email no es válido").trim().toLowerCase();
const password = z.string().min(8, "La contraseña necesita al menos 8 caracteres").max(128);
const phone = z.string().trim().min(6, "El teléfono no es válido").max(30);
const dni = z
  .string()
  .trim()
  .regex(/^\d{7,8}$/, "El DNI debe tener 7 u 8 dígitos");
const money = z.coerce.number().positive("El monto debe ser mayor a 0").max(100_000_000);

export const clubZone = z.enum(["CABA", "ZONA_NORTE", "ZONA_SUR", "ZONA_OESTE", "ZONA_ESTE"]);
export const clubPlan = z.enum(["BASIC", "PREMIUM"]);
export const paymentProvider = z.enum(["DEMO", "MERCADOPAGO"]);
export const personnelRole = z.enum(["STAFF", "PUERTA"]);

// ───────────── Usuarios ─────────────

export const registerSchema = z.object({
  email,
  password,
  fullName: z.string().trim().min(2, "El nombre es muy corto").max(120),
  phone,
  dni: dni.optional(),
  birthDate: z.coerce.date().optional(),
  // Solo se puede autoregistrar un cliente o un dueño de boliche.
  accountType: z.enum(["CLIENT", "CLUB_ADMIN"]).default("CLIENT"),
  signupClubPlan: clubPlan.optional(),
});

export const userRole = z.enum(["CLIENT", "CLUB_ADMIN", "STAFF", "PUERTA", "SUPER_ADMIN"]);

/** Alta de un usuario hecha por el SUPER_ADMIN (cualquier rol). */
export const adminCreateUserSchema = z.object({
  email,
  password,
  fullName: z.string().trim().min(2, "El nombre es muy corto").max(120),
  phone,
  dni: dni.optional(),
  role: userRole.default("CLIENT"),
});

/** Edición de un usuario hecha por el SUPER_ADMIN. La contraseña es opcional (vacía = no se cambia). */
export const adminUpdateUserSchema = z.object({
  email: email.optional(),
  password: password.optional(),
  fullName: z.string().trim().min(2, "El nombre es muy corto").max(120).optional(),
  phone: phone.optional(),
  dni: dni.nullable().optional(),
  role: userRole.optional(),
  isActive: z.boolean().optional(),
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1, "Ingresá la contraseña"),
});

export const updateMeSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    phone: phone.optional(),
    dni: dni.nullable().optional(),
    birthDate: z.coerce.date().nullable().optional(),
    profileImageUrl: imageRef.nullable().optional(),
    currentPassword: z.string().optional(),
    newPassword: password.optional(),
  })
  .refine((v) => !v.newPassword || !!v.currentPassword, {
    message: "Para cambiar la contraseña ingresá la actual",
    path: ["currentPassword"],
  });

export const forgotPasswordSchema = z.object({ email });

export const resetPasswordSchema = z.object({
  token: z.string().min(20, "Token inválido"),
  password,
});

// ───────────── Boliches ─────────────

export const clubCreateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().min(1).max(2000),
  contact: z.string().trim().min(3).max(200),
  zone: clubZone,
  address: z.string().trim().min(3).max(200),
  logoUrl: imageRef.nullable().optional(),
  plan: clubPlan.optional(),
  pointValue: z.coerce.number().positive().max(100_000).optional(),
  refundPolicy: refundPolicySchema.optional(),
  // Solo SUPER_ADMIN: crear el boliche a nombre de otro dueño.
  ownerId: uuid.optional(),
  // Solo SUPER_ADMIN: crear la cuenta del dueño junto con el boliche (mismas reglas que el registro).
  newOwner: z
    .object({
      fullName: z.string().trim().min(2, "El nombre del dueño es muy corto").max(120),
      email,
      phone,
      password,
    })
    .optional(),
});

export const clubUpdateSchema = clubCreateSchema
  .omit({ plan: true, ownerId: true, newOwner: true })
  .partial()
  .extend({ isActive: z.boolean().optional() });

export const clubListQuery = z.object({
  zone: clubZone.optional(),
  q: z.string().trim().max(80).optional(),
});

export const upgradePlanSchema = z.object({ plan: clubPlan.default("PREMIUM") });

export const billingQuery = z.object({
  year: z.coerce.number().int().min(2020).max(2100).default(new Date().getFullYear()),
  month: z.coerce.number().int().min(1).max(12).optional(),
});

export const memberUpdateSchema = z.object({
  isActive: z.boolean().optional(),
  role: personnelRole.optional(),
});

// ───────────── Eventos, pisos y mesas ─────────────

export const eventCreateSchema = z.object({
  clubId: uuid,
  name: z.string().trim().min(2).max(120),
  date: nightDate,
  startTime: hhmm,
  endTime: hhmm,
  genre: z.string().trim().min(2).max(60),
  description: z.string().trim().max(2000).default(""),
  flyerImageUrl: imageRef.nullable().optional(),
  isPublished: z.boolean().default(true),
});

export const eventUpdateSchema = eventCreateSchema.omit({ clubId: true }).partial();

export const eventListQuery = z.object({
  clubId: uuid.optional(),
  zone: clubZone.optional(),
  genre: z.string().trim().max(60).optional(),
  q: z.string().trim().max(80).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}/).optional(),
  includePast: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
});

export const floorCreateSchema = z.object({
  floorIndex: z.coerce.number().int().min(1).max(3).optional(),
  name: z.string().trim().min(1).max(60),
  backgroundImage: imageRef.nullable().optional(),
});

export const floorUpdateSchema = floorCreateSchema.omit({ floorIndex: true }).partial();

const tableInput = z
  .object({
    id: uuid.optional(),
    floorId: uuid.nullable().optional(),
    floorIndex: z.coerce.number().int().min(1).max(3).optional(),
    label: z.string().trim().min(1).max(40),
    capacity: z.coerce.number().int().min(1).max(50),
    price: money,
    depositPercent: z.coerce.number().int().min(0).max(100).default(10),
    consumptionPercent: z.coerce.number().int().min(0).max(100).default(100),
    posX: z.coerce.number().min(0).max(100),
    posY: z.coerce.number().min(0).max(100),
  })
  .refine((t) => !(t.floorId && t.floorIndex), { message: "Indicá floorId o floorIndex, no ambos" });

// ───────────── Sectores del mapa (PISTA, BARRA, DJ...) ─────────────

export const ZONE_KINDS = ["PISTA", "BARRA", "DJ", "ESCENARIO", "ENTRADA", "BANOS", "VIP", "FUMADORES", "GUARDARROPA", "OTRO"] as const;
export const MAX_ZONES_PER_FLOOR = 30;

/** Coordenadas en % del lienzo; x, y = esquina superior izquierda. Tolerancia de 0,5 por redondeo. */
export const zoneSchema = z
  .object({
    id: z.string().trim().min(1).max(40),
    kind: z.enum(ZONE_KINDS),
    name: z.string().trim().min(1).max(30),
    x: z.coerce.number().min(0).max(100),
    y: z.coerce.number().min(0).max(100),
    w: z.coerce.number().min(4).max(100),
    h: z.coerce.number().min(4).max(100),
  })
  .refine((zone) => zone.x + zone.w <= 100.5 && zone.y + zone.h <= 100.5, { message: "El sector se sale del mapa" });

export const zonesSchema = z.array(zoneSchema).max(MAX_ZONES_PER_FLOOR, `Máximo ${MAX_ZONES_PER_FLOOR} sectores por piso`);
export type Zone = z.infer<typeof zoneSchema>;

export const tablesBulkSchema = z.object({
  tables: z.array(tableInput).max(300),
  floors: z.array(z.object({ id: uuid, zones: zonesSchema })).max(3).optional(),
});

export const layoutCopySchema = z.object({ sourceEventId: uuid });

// ───────────── Reservas y Mesa Abierta ─────────────

export const holdSchema = z.object({
  tableId: uuid,
  mode: z.enum(["STANDARD", "OPEN_TABLE"]).default("STANDARD"),
  maxGuests: z.coerce.number().int().min(0).max(49).default(0),
  loyaltyPointsToRedeem: z.coerce.number().int().min(0).default(0),
});

export const holdUpdateSchema = z.object({
  mode: z.enum(["STANDARD", "OPEN_TABLE"]).optional(),
  maxGuests: z.coerce.number().int().min(0).max(49).optional(),
  loyaltyPointsToRedeem: z.coerce.number().int().min(0).optional(),
});

export const confirmSchema = z.object({
  provider: paymentProvider.default("DEMO"),
  // DEPOSIT: seña. FULL: total (estándar) o la parte del anfitrión (Mesa Abierta). SHARE: alias explícito de la parte, solo Mesa Abierta.
  paymentType: z.enum(["DEPOSIT", "FULL", "SHARE"]).default("DEPOSIT"),
});

export const checkinSchema = z.object({
  code: z.string().trim().min(4).max(64),
  // Evento que está controlando la puerta: si el código es de otra noche, se rechaza sin marcar ingreso.
  eventId: uuid.optional(),
});

export const applySchema = z.object({
  message: z.string().trim().max(500).optional(),
});

export const respondSchema = z.object({
  decision: z.enum(["ACCEPT", "REJECT"]),
});

export const guestPaySchema = z.object({
  provider: paymentProvider.default("DEMO"),
});

export const openTablesQuery = z.object({
  eventId: uuid.optional(),
  clubId: uuid.optional(),
  zone: clubZone.optional(),
});

export const chatMessageSchema = z.object({
  content: z.string().trim().min(1, "El mensaje está vacío").max(1000),
});

// ───────────── Carta y pedidos ─────────────

export const productCreateSchema = z.object({
  category: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).nullable().optional(),
  price: money,
  stock: z.coerce.number().int().min(0).max(100_000).default(0),
  // true: el producto vale solo para esta noche; false: queda en la carta general del boliche.
  eventOnly: z.boolean().default(false),
});

export const productUpdateSchema = productCreateSchema.omit({ eventOnly: true }).partial();

export const orderCreateSchema = z.object({
  type: z.enum(["PRE_ORDER", "TABLE_SERVICE"]).default("PRE_ORDER"),
  items: z
    .array(z.object({ productId: uuid, quantity: z.coerce.number().int().min(1).max(50) }))
    .min(1, "El pedido está vacío")
    .max(30),
});

export const orderPaySchema = z.object({ provider: paymentProvider.default("DEMO") });

export const orderStatusSchema = z.object({ status: z.enum(["DELIVERED", "CANCELLED"]) });

// ───────────── Invitaciones ─────────────

export const teamInviteCreateSchema = z.object({
  clubId: uuid,
  role: personnelRole,
  maxUses: z.coerce.number().int().min(1).max(500).default(10),
});

export const teamInviteListQuery = z.object({ clubId: uuid });

export const joinTeamSchema = z.object({ code: z.string().trim().min(4).max(40) });

export const publiInviteCreateSchema = z.object({ eventId: uuid });

export const publiInviteListQuery = z.object({ eventId: uuid.optional(), clubId: uuid.optional() });

export const redeemEventSchema = z.object({ code: z.string().trim().min(4).max(40) });

// ───────────── Archivos ─────────────

export const assetUploadSchema = z.object({
  // base64 puro o data URL ("data:image/png;base64,....")
  data: z.string().min(16, "Imagen vacía"),
  mime: z.enum(["image/png", "image/jpeg", "image/webp"]).optional(),
});
