export const config = {
  port: Number(process.env.PORT || 3000),
  databaseUrl: process.env.DATABASE_URL || "",
  pgDataDir: process.env.PGDATA_DIR || ".pgdata",
  llm: {
    baseUrl: (process.env.LLM_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai").replace(/\/$/, ""),
    apiKey: process.env.LLM_API_KEY || "",
    model: process.env.LLM_MODEL || "gemini-3.8-flash",
    priceIn: Number(process.env.LLM_PRICE_IN_PER_M || 0),
    priceOut: Number(process.env.LLM_PRICE_OUT_PER_M || 0),
  },
  simStepSeconds: Number(process.env.SIM_STEP_SECONDS || 20),
  enforceOpenHours: process.env.ENFORCE_OPEN_HOURS === "true",
  enableEvalToken: process.env.ENABLE_EVAL_TOKEN !== "false",
  confirmationTtlSeconds: Number(process.env.CONFIRMATION_TTL_SECONDS || 300),
  highValueThreshold: 2000,
  travelKmh: 25,
  production: process.env.NODE_ENV === "production",
};
