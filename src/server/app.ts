import cookieParser from "cookie-parser";
import express, { type NextFunction, type Request, type Response } from "express";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { apiRoutes } from "./api/routes.ts";
import type { Db } from "./db.ts";
import { AppError } from "./domain/errors.ts";
import { mcpHandler } from "./mcp/server.ts";

export function createApp(db: Db, selfUrl: () => string) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use((_req, res, next) => {
    res.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" });
    next();
  });
  app.use(express.json({ limit: "64kb" }), cookieParser());
  app.all("/mcp", mcpHandler(db));
  app.use("/api", apiRoutes(db, selfUrl));

  const web = fileURLToPath(new URL("../../dist/web", import.meta.url));
  if (existsSync(web)) {
    app.use(express.static(web));
    app.get(/^(?!\/(api|mcp)).*/, (_req, res) => res.sendFile("index.html", { root: web }));
  }
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return void res.end();
    if (err instanceof AppError) return void res.status(err.status).json({ error: { code: err.code, message: err.message } });
    if (err instanceof z.ZodError)
      return void res.status(400).json({ error: { code: "BAD_INPUT", message: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") } });
    if (err?.type === "entity.parse.failed") return void res.status(400).json({ error: { code: "BAD_JSON", message: "Invalid JSON" } });
    console.error(err);
    res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong" } });
  });
  return app;
}
