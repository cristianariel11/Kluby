-- Sectores editables por piso (plantillas del mapa de mesas).
ALTER TABLE "EventFloor" ADD COLUMN "zones" JSONB NOT NULL DEFAULT '[]';
