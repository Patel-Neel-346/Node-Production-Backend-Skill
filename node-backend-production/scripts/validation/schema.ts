import { z } from 'zod';
import type { Request, Response, NextFunction } from 'express';
import { ValidationError } from '../errors/AppError';

/**
 * Validates req.body/params/query against a zod schema at the route
 * boundary. Throws a typed ValidationError (caught by the centralized error
 * middleware) instead of scattering `if (!req.body.x) return
 * res.status(400)...` checks through controllers. Once past this
 * middleware, the service layer can trust its input is well-formed. See
 * references/error-handling.md and references/api-design-express.md.
 */
type Source = 'body' | 'params' | 'query';

export function validate(schema: z.ZodTypeAny, source: Source = 'body') {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req[source]);

    if (!result.success) {
      // Field-level detail lets the client fix the exact problem instead of
      // a generic "bad request" — see AppError's `details` field.
      next(new ValidationError('Invalid request data', result.error.flatten().fieldErrors));
      return;
    }

    // Overwrite with the parsed data (coercions/defaults applied) so
    // downstream code sees the normalized shape, not the raw input.
    (req as any)[source] = result.data;
    next();
  };
}

/**
 * Example schemas — mirror the /api/v1/orders routes in
 * scripts/express/server.ts, to show validate() wired into a real handler.
 */
export const getOrderParamsSchema = z.object({
  id: z.string().uuid(),
});

export const createOrderBodySchema = z.object({
  customerId: z.string().uuid(),
  lineItems: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().int().positive(),
      }),
    )
    .min(1, 'Order must have at least one line item'),
  // Client-generated key for safe retries on this mutating endpoint — see
  // references/auth-authz.md's "Idempotency for mutating HTTP endpoints".
  idempotencyKey: z.string().uuid().optional(),
});
