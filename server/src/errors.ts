import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const notFound = () => new AppError(404, 'NOT_FOUND', 'Not found');

/** One error shape for every failure. No stack traces, SQL or paths ever reach clients. */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = res.locals.requestId as string | undefined;
  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, requestId, ...err.extra } });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Request is invalid',
        requestId,
        details: err.issues.map(i => ({ path: i.path.join('.'), message: i.message })),
      },
    });
    return;
  }
  const status = (err as { status?: number; type?: string }).status;
  if (status === 413 || (err as { type?: string }).type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'FILE_TOO_LARGE', message: 'Request is too large', requestId } });
    return;
  }
  if (status === 400 && (err as { type?: string }).type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'VALIDATION_FAILED', message: 'Malformed JSON', requestId } });
    return;
  }
  console.error(JSON.stringify({ level: 'error', requestId, route: req.route?.path, msg: (err as Error).message }));
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong', requestId } });
};
