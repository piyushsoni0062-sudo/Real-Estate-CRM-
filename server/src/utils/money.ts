import { Request } from "express";
import { AuthUser, hasPermission } from "../middleware/auth";

/**
 * Revenue and payments are for admins only: Super Admin always, and any role
 * granted payments:manage (Admin). Everyone else gets booking records without
 * deal amounts, token amounts, payment plans or payments.
 */
export function canSeeMoney(user: AuthUser | undefined): boolean {
  return !!user && hasPermission(user, "payments", "manage");
}
export const reqCanSeeMoney = (req: Request) => canSeeMoney(req.user);

type WithMoney = {
  amount?: unknown;
  tokenAmount?: unknown;
  paymentPlan?: unknown;
  payments?: unknown;
};

/** Returns the booking without its money fields when the user may not see them. */
export function hideBookingMoney<T extends WithMoney>(b: T, show: boolean): T {
  if (show || !b) return b;
  const { amount: _a, tokenAmount: _t, paymentPlan: _p, payments: _pay, ...rest } = b;
  return { ...rest, amount: null, tokenAmount: null, paymentPlan: null, payments: [] } as T;
}

export function hideBookingsMoney<T extends WithMoney>(list: T[] | undefined, show: boolean): T[] {
  return (list ?? []).map((b) => hideBookingMoney(b, show));
}
