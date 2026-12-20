import { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/AppError";

interface ErrorResponseBody {
  status: "error";
  statusCode: number;
  detail: string;
}

interface HttpLikeError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
}

export function notFoundHandler(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    const body: ErrorResponseBody = {
      status: "error",
      statusCode: err.statusCode,
      detail: err.message,
    };
    res.status(err.statusCode).json(body);
    return;
  }

  const httpErr = err as HttpLikeError | null;
  if (httpErr && httpErr.type === "entity.parse.failed") {
    res.status(400).json({
      status: "error",
      statusCode: 400,
      detail: "Malformed JSON request payload.",
    } satisfies ErrorResponseBody);
    return;
  }

  if (httpErr && httpErr.type === "entity.too.large") {
    res.status(413).json({
      status: "error",
      statusCode: 413,
      detail: "Request payload exceeds the maximum allowed size.",
    } satisfies ErrorResponseBody);
    return;
  }

  // Never leak internal error details or stack traces to clients
  res.status(500).json({
    status: "error",
    statusCode: 500,
    detail: "An unexpected internal server error occurred.",
  } satisfies ErrorResponseBody);
}
