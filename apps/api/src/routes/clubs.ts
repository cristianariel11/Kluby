import { Router } from "express";
import {
  billing,
  createClub,
  deleteClub,
  getClub,
  listClubs,
  listMembers,
  myClubs,
  updateClub,
  updateMember,
  upgradePlan,
} from "../controllers/clubsController.js";
import { listClubEvents } from "../controllers/eventsController.js";
import {
  compareEvents,
  eventsComparison,
  overview,
  salesByMonth,
  stats,
  tablesPerformance,
  topCustomers,
  topProducts,
} from "../controllers/reportsController.js";
import { assertClubHasStatsAccess, optionalAuth, requireAuth, requireRole } from "../middlewares/auth.js";

export const clubsRouter = Router();

clubsRouter.get("/", listClubs);
clubsRouter.get("/mine", requireAuth, myClubs);
clubsRouter.post("/", requireAuth, requireRole("CLUB_ADMIN"), createClub);
clubsRouter.get("/:id", optionalAuth, getClub);
clubsRouter.patch("/:id", requireAuth, updateClub);
clubsRouter.delete("/:id", requireAuth, deleteClub);
clubsRouter.post("/:id/upgrade-plan", requireAuth, upgradePlan);
clubsRouter.get("/:id/billing", requireAuth, billing);
clubsRouter.get("/:id/events", requireAuth, listClubEvents);
clubsRouter.get("/:id/members", requireAuth, listMembers);
clubsRouter.patch("/:id/members/:memberId", requireAuth, updateMember);

// Reportes: Plan Premium (403 para BASIC salvo SUPER_ADMIN).
const reports = Router({ mergeParams: true });
reports.use(requireAuth, assertClubHasStatsAccess);
reports.get("/stats", stats);
reports.get("/compare", compareEvents);
reports.get("/overview", overview);
reports.get("/sales-by-month", salesByMonth);
reports.get("/events", eventsComparison);
reports.get("/tables", tablesPerformance);
reports.get("/customers", topCustomers);
reports.get("/products", topProducts);
clubsRouter.use("/:id/reports", reports);
