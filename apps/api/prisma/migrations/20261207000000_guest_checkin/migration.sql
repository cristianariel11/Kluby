-- Ingreso individual de invitados de Mesa Abierta (evita reutilizar el mismo ticket QR).
ALTER TABLE "ReservationGuest" ADD COLUMN "checkedInAt" TIMESTAMP(3);
