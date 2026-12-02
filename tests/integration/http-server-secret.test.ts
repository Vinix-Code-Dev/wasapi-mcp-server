// Camino de servidor a servidor del backend de Wasapi en /mcp. SDK mockeado, sin red.
import { describe, it, expect, vi } from "vitest";
import request from "supertest";

// get_current_user devuelve la llave con la que se armó el cliente.
vi.mock("@wasapi/js-sdk", () => ({
  WasapiClient: class {
    user: { getUser: () => Promise<unknown> };
    constructor(public config: { apiKey: string }) {
      this.user = { getUser: async () => ({ apiKey: config.apiKey }) };
    }
  },
}));

import { buildHttpApp } from "../../src/http/app.js";
import { allTools } from "../../src/tools/index.js";
import type { ServeConfig } from "../../src/config.js";
import { MemStore } from "../unit/oauth/mem-store.js";

const SECRET = "grant-exchange-secret-cccccccc";

const baseConfig: ServeConfig = {
  port: 3000,
  issuerUrl: "https://mcp.test",
  publicUrl: "https://mcp.test",
  wasapiBaseUrl: "https://api.test/api/v1/",
  wasapiOAuthBaseUrl: "https://api.test/api/",
  redisUrl: "redis://x",
  tokenHashSecret: "token-hash-secret-aaaaaaaaaaaa",
  keyEncryptionSecret: "key-encryption-secret-bbbbbbbb",
  grantExchangeSecret: "grant-exchange-secret-cccccccc",
  consentUrl: "https://app.test/oauth/mcp",
  ttls: { loginSession: 600, authCode: 60, accessToken: 3600, refreshToken: 2592000, client: 7776000 },
  debug: false,
};

// El backend se autentica con el mismo GRANT_EXCHANGE_SECRET del canje de OAuth.
const appWith = (_secret = SECRET) => buildHttpApp({ config: baseConfig, store: new MemStore() });

const LIST = { jsonrpc: "2.0", method: "tools/list", id: 1 };
const CALL_USER = {
  jsonrpc: "2.0",
  method: "tools/call",
  id: 2,
  params: { name: "get_current_user", arguments: {} },
};

function backendPost(app: any, headers: Record<string, string>, body: unknown) {
  let req = request(app).post("/mcp").set("Accept", "application/json, text/event-stream");
  for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
  return req.send(body);
}

const goodHeaders = (apiKey = "key_backend") => ({
  "X-Wasapi-Server-Secret": SECRET,
  Authorization: `Bearer ${apiKey}`,
  "X-Wasapi-User-Id": "46540",
  "X-Wasapi-From-Id": "24118",
});

function expectNotAuthenticated(res: request.Response) {
  expect(res.status).toBe(401);
  expect(res.body).toEqual({ jsonrpc: "2.0", error: { code: -32001, message: "No autenticado." }, id: null });
}

describe("serve-mode /mcp: backend server secret", () => {
  it("lists tools with the right secret, as plain JSON", async () => {
    const res = await backendPost(appWith(SECRET), goodHeaders(), LIST);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/application\/json/);
    expect(res.body.result.tools.length).toBe(allTools.length);
  });

  it("calls get_current_user with the API key from the bearer header", async () => {
    const app = appWith(SECRET);
    const [a, b] = await Promise.all([
      backendPost(app, goodHeaders("key_one"), CALL_USER),
      backendPost(app, goodHeaders("key_two"), CALL_USER),
    ]);
    expect(a.status).toBe(200);
    expect(a.headers["content-type"]).toMatch(/application\/json/);
    expect(JSON.parse(a.body.result.content[0].text).apiKey).toBe("key_one");
    expect(JSON.parse(b.body.result.content[0].text).apiKey).toBe("key_two");
  });

  it("works without the optional from id", async () => {
    const { "X-Wasapi-From-Id": _omit, ...headers } = goodHeaders();
    const res = await backendPost(appWith(SECRET), headers, LIST);
    expect(res.status).toBe(200);
  });

  it("rejects a wrong secret with 401", async () => {
    const res = await backendPost(appWith(SECRET), { ...goodHeaders(), "X-Wasapi-Server-Secret": "wrong-secret-eeeeeeeeeeee" }, LIST);
    expectNotAuthenticated(res);
  });

  it("rejects a missing or non-numeric user id", async () => {
    const app = appWith(SECRET);
    const { "X-Wasapi-User-Id": _omit, ...noUser } = goodHeaders();
    expectNotAuthenticated(await backendPost(app, noUser, LIST));
    expectNotAuthenticated(await backendPost(app, { ...goodHeaders(), "X-Wasapi-User-Id": "abc" }, LIST));
  });

  it("rejects a missing bearer or a non-numeric from id", async () => {
    const app = appWith(SECRET);
    const { Authorization: _omit, ...noBearer } = goodHeaders();
    expectNotAuthenticated(await backendPost(app, noBearer, LIST));
    expectNotAuthenticated(await backendPost(app, { ...goodHeaders(), "X-Wasapi-From-Id": "x1" }, LIST));
  });

  it("keeps the OAuth 401 when the secret header is absent", async () => {
    const { "X-Wasapi-Server-Secret": _omit, ...headers } = goodHeaders();
    const res = await backendPost(appWith(SECRET), headers, LIST);
    expect(res.status).toBe(401);
    expect(res.headers["www-authenticate"]).toMatch(/Bearer/);
  });
});
