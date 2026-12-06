import { Router } from "express";
import {
  createPubliInvite,
  createTeamInvite,
  deactivatePubliInvite,
  deactivateTeamInvite,
  joinTeam,
  listPubliInvites,
  listTeamInvites,
  redeemEventInvite,
  togglePubliInvite,
} from "../controllers/invitesController.js";
import { requireAuth } from "../middlewares/auth.js";

export const invitesRouter = Router();

invitesRouter.use(requireAuth);
// Equipo del boliche (dueño → Staff / Puerta)
invitesRouter.get("/team-invites", listTeamInvites);
invitesRouter.post("/team-invites", createTeamInvite);
invitesRouter.delete("/team-invites/:id", deactivateTeamInvite);
invitesRouter.post("/join-team", joinTeam);
// Invitaciones de RRPP a eventos (Staff → clientes)
invitesRouter.get("/publi-invites", listPubliInvites);
invitesRouter.post("/publi-invites", createPubliInvite);
invitesRouter.patch("/publi-invites/:id", togglePubliInvite);
invitesRouter.delete("/publi-invites/:id", deactivatePubliInvite);
invitesRouter.post("/redeem-event", redeemEventInvite);
