import type { Request, Response } from "express";
import { z } from "zod";
import { parse } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { authUser } from "../middlewares/auth.js";
import { getBalance, getBalances, LOYALTY_RULES } from "../services/loyaltyService.js";
import { dec, round2 } from "../utils/money.js";
import { uuid } from "../utils/validators.js";

/** Saldos de Kluby Points por boliche. Con ?clubId= devuelve el saldo y movimientos de ese boliche. */
export async function balances(req: Request, res: Response) {
  const user = authUser(req);
  const { clubId } = parse(z.object({ clubId: uuid.optional() }), req.query);

  if (clubId) {
    const club = await prisma.club.findUnique({ where: { id: clubId }, select: { id: true, name: true, pointValue: true } });
    const points = await getBalance(user.id, clubId);
    const transactions = await prisma.loyaltyTransaction.findMany({
      where: { userId: user.id, clubId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { id: true, type: true, points: true, reservationId: true, createdAt: true },
    });
    res.json({
      rules: LOYALTY_RULES,
      clubId,
      clubName: club?.name ?? null,
      pointValue: club?.pointValue ?? null,
      points,
      valueArs: club ? round2(dec(points).mul(club.pointValue)).toNumber() : 0,
      transactions,
    });
    return;
  }

  const list = await getBalances(user.id);
  res.json({ rules: LOYALTY_RULES, balances: list, totalPoints: list.reduce((acc, b) => acc + b.points, 0) });
}
