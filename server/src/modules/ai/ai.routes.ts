import { Router } from "express";
import { z } from "zod";
import Anthropic from "@anthropic-ai/sdk";
import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import { requireAuth } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { asyncHandler } from "../../middleware/error";

const router = Router();
router.use(requireAuth);

const MODEL = process.env.AI_MODEL || "claude-opus-5-6";
const aiEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY);
let client: Anthropic | null = null;
const getClient = () => (client ??= new Anthropic());

const SummarySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: { type: "string", description: "2-4 line summary of the call in simple Hinglish" },
    interestLevel: { type: "string", enum: ["HOT", "WARM", "COLD", "NOT_INTERESTED", "UNKNOWN"] },
    budget: { type: "string", description: "Budget as the client said it, e.g. '40-50 lakh'; empty if not mentioned" },
    project: { type: "string", description: "Project/township name mentioned; empty if none" },
    propertyType: { type: "string", description: "Plot / villa / flat / commercial etc.; empty if none" },
    size: { type: "string", description: "Plot or unit size, e.g. '100 gaj', '1500 sq ft'; empty if none" },
    location: { type: "string", description: "Preferred location/area; empty if none" },
    siteVisit: { type: "string", description: "Site visit plan with date/time as spoken; empty if none" },
    nextFollowUp: { type: "string", description: "When/what to follow up, as spoken; empty if none" },
    nextFollowUpISO: {
      type: "string",
      description: "Next follow-up as ISO 8601 date-time in Asia/Kolkata (+05:30) if a concrete time can be worked out; else empty",
    },
    keyPoints: { type: "array", items: { type: "string" }, description: "Other important points (objections, family, loan, etc.)" },
  },
  required: [
    "summary", "interestLevel", "budget", "project", "propertyType", "size",
    "location", "siteVisit", "nextFollowUp", "nextFollowUpISO", "keyPoints",
  ],
} as const;

const SummaryZ = z.object({
  summary: z.string(),
  interestLevel: z.enum(["HOT", "WARM", "COLD", "NOT_INTERESTED", "UNKNOWN"]),
  budget: z.string(),
  project: z.string(),
  propertyType: z.string(),
  size: z.string(),
  location: z.string(),
  siteVisit: z.string(),
  nextFollowUp: z.string(),
  nextFollowUpISO: z.string(),
  keyPoints: z.array(z.string()),
});

const SYSTEM = `You help a real estate sales team in Mathura–Vrindavan (India) turn rough call notes into structured CRM feedback.
Notes may be Hindi, Hinglish or English, typed or dictated, and may contain speech-to-text mistakes.
Extract only what the notes actually say. Leave a field as an empty string when it is not mentioned; never invent budgets, dates or project names.
Write the summary and key points in short, simple Hinglish (Roman script) that a sales person can read quickly.`;

// GET /api/ai/status — lets the client show or hide the AI button
router.get("/status", (_req, res) => {
  res.json({ success: true, data: { enabled: aiEnabled() } });
});

// POST /api/ai/call-summary — notes → structured feedback
router.post(
  "/call-summary",
  validate({
    body: z.object({
      notes: z.string().trim().min(5).max(8000),
      leadName: z.string().max(200).optional(),
      projectHint: z.string().max(200).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    if (!aiEnabled()) {
      res.status(503).json({ success: false, message: "AI summary is not configured" });
      return;
    }
    const { notes, leadName, projectHint } = req.body as { notes: string; leadName?: string; projectHint?: string };
    const now = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "full", timeStyle: "short" });
    const context = [
      `Current date/time (IST): ${now}`,
      leadName ? `Lead name: ${leadName}` : "",
      projectHint ? `Project the lead enquired about: ${projectHint}` : "",
    ].filter(Boolean).join("\n");

    try {
      const response = await getClient().beta.messages.parse({
        model: MODEL,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default", // if the model declines, the API retries on a fallback model
        max_tokens: 4000,
        output_config: { effort: "low", format: jsonSchemaOutputFormat(SummarySchema) },
        system: SYSTEM,
        messages: [{ role: "user", content: `${context}\n\nCall notes:\n"""\n${notes}\n"""` }],
      });
      if (response.stop_reason !== "end_turn" || !response.parsed_output) {
        res.status(502).json({ success: false, message: "AI could not read these notes, please try again" });
        return;
      }
      const parsed = SummaryZ.safeParse(response.parsed_output);
      if (!parsed.success) {
        res.status(502).json({ success: false, message: "AI returned an unexpected answer, please try again" });
        return;
      }
      res.json({ success: true, data: parsed.data });
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError) {
        res.status(503).json({ success: false, message: "AI key is invalid" });
      } else if (err instanceof Anthropic.RateLimitError) {
        res.status(429).json({ success: false, message: "AI is busy, try again in a minute" });
      } else if (err instanceof Anthropic.APIError) {
        console.error("AI call-summary error", err.status, err.message);
        res.status(502).json({ success: false, message: "AI service error, please try again" });
      } else {
        console.error("AI call-summary error", err);
        res.status(502).json({ success: false, message: "AI summary failed, please try again" });
      }
    }
  })
);

export default router;
