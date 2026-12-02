import { createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";

export const SERVER_SECRET_HEADER = "x-wasapi-server-secret";
export const USER_ID_HEADER = "x-wasapi-user-id";
export const FROM_ID_HEADER = "x-wasapi-from-id";
export const BACKEND_CLIENT_ID = "wasapi-backend";

// Vigencia del AuthInfo sintético; la petición termina mucho antes.
const BACKEND_AUTH_TTL_SECONDS = 300;

function unauthorized(res: Response): void {
  res.status(401).json({
    jsonrpc: "2.0",
    error: { code: -32001, message: "No autenticado." },
    id: null,
  });
}

// Hashear primero da buffers del mismo largo: timingSafeEqual no filtra el largo del secreto.
function secretsMatch(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function parseId(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

export function isBackendRequest(res: Response): boolean {
  return res.locals.wasapiBackend === true;
}

/**
 * Camino de servidor a servidor del backend de Wasapi. Sin el encabezado del
 * secreto no hace nada y queda el OAuth de siempre.
 */
export function backendAuth(serverSecret: string | undefined): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const given = req.get(SERVER_SECRET_HEADER);
    if (given === undefined) {
      next();
      return;
    }
    if (!serverSecret || !secretsMatch(given, serverSecret)) {
      unauthorized(res);
      return;
    }

    const bearer = /^Bearer\s+(\S+)\s*$/i.exec(req.get("authorization") ?? "")?.[1];
    const userId = parseId(req.get(USER_ID_HEADER));
    const rawFromId = req.get(FROM_ID_HEADER);
    const defaultFromId = parseId(rawFromId);
    if (!bearer || userId === undefined || (rawFromId !== undefined && defaultFromId === undefined)) {
      unauthorized(res);
      return;
    }

    req.auth = {
      token: bearer,
      clientId: BACKEND_CLIENT_ID,
      scopes: ["wasapi"],
      expiresAt: Math.floor(Date.now() / 1000) + BACKEND_AUTH_TTL_SECONDS,
      extra: { wasapiApiKey: bearer, userId, defaultFromId },
    };
    res.locals.wasapiBackend = true;
    next();
  };
}

/** Aplica el OAuth solo a las peticiones que no autenticó el camino del backend. */
export function unlessBackend(gate: RequestHandler): RequestHandler {
  return (req, res, next) => (isBackendRequest(res) ? next() : gate(req, res, next));
}
