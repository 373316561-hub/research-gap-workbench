import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const AI_API_URL = Deno.env.get("AI_API_URL") || "https://api.deepseek.com/chat/completions";
const MODEL = Deno.env.get("AI_MODEL") || "deepseek-chat";
const DAILY_LIMIT = 20;
const MAX_DOCS = 48;
const MAX_INPUT_CHARS = 120000;
const MAX_EXCERPT = 4200;

type Doc = { id: string; title?: string; authors?: string; year?: number; excerpt: string };
type RawEvidence = { docId?: unknown; quote?: unknown };
type RawGap = {
  type?: unknown; title?: unknown; statement?: unknown; nextQuestion?: unknown;
  related?: unknown; evidence?: unknown;
};
type RawTopic = {
  title?: unknown; question?: unknown; subQuestions?: unknown; value?: unknown;
  boundary?: unknown; methods?: unknown; feasibility?: unknown; risk?: unknown;
  riskShort?: unknown; basis?: unknown; priority?: unknown; gapIds?: unknown;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

function str(v: unknown, max = 1200): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function strArray(v: unknown, maxItems = 8, maxLen = 240): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => str(x, maxLen)).filter(Boolean).slice(0, maxItems);
}

function extractJSON(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/```json/gi, "").replace(/```/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function buildPrompt(brief: Record<string, unknown>, docs: Doc[]): string {
  const briefLines = [
    `学科：${str(brief.discipline, 160) || "未填"}`,
    `研究方向：${str(brief.direction, 500) || "未填"}`,
    `开题时间：${str(brief.dueDate, 40) || "未填"}`,
    `数据类型：${str(brief.dataType, 160) || "未填"}`,
    `研究方法：${str(brief.method, 160) || "未填"}`,
    `时间限制：${str(brief.timeLimit, 160) || "未填"}`,
    `资源条件：${str(brief.resources, 300) || "未填"}`,
    `伦理要求：${str(brief.ethics, 300) || "未填"}`,
  ].join("\n");
  const corpus = docs.map((d) => {
    return `[${d.id}] ${str(d.title, 200) || "未命名"} | ${str(d.authors, 120) || "作者未知"} | ${d.year || "年份未知"}\n摘录：${d.excerpt}`;
  }).join("\n\n---\n\n");
  return `研究简报：
${briefLines}

文献摘录（只能使用以下内容，不得引入外部文献或编造 DOI/页码）：
${corpus}

任务：
1. 找出 6–9 个候选研究缺口。优先识别：作者明示的局限、证据冲突、对象/情境缺口、方法/测量缺口、理论/实践断裂、待验证线索。
2. 每个缺口给出 1–3 条证据；每条证据必须逐字复制对应摘录中的连续原文片段（15–300 字），不得改写、拼接或翻译。docId 必须是摘录方括号中的编号。
3. 基于这些缺口生成 4 个硕士阶段可执行的选题候选，必须说明依据、边界、方法、可行性、最大风险。
4. 只输出 JSON，不要 markdown，不要解释。JSON 结构：
{
  "gaps": [
    {
      "type": "limitation|conflict|context|method|theory|pending",
      "title": "不超过 40 字的缺口标题",
      "statement": "2–4 句说明缺口是什么、为什么成立",
      "related": "关键词1 · 关键词2 · 关键词3",
      "nextQuestion": "可继续追问的研究问题",
      "evidence": [{"docId": "D-001", "quote": "逐字原文片段"}]
    }
  ],
  "topics": [
    {
      "title": "不超过 45 字的选题标题",
      "question": "核心研究问题",
      "subQuestions": ["子问题1", "子问题2", "子问题3"],
      "value": "理论/实践价值",
      "boundary": "对象、场景、时间、结局边界",
      "methods": ["方法1", "方法2", "方法3"],
      "feasibility": "硕士阶段可行性判断",
      "risk": "最大风险与降低方式",
      "riskShort": "不超过 40 字的风险摘要",
      "basis": "一句话依据，必须指向证据",
      "priority": "高|中|低",
      "gapIds": ["G1", "G2"]
    }
  ]
}`;
}

function normalizeDocList(raw: unknown): Doc[] {
  if (!Array.isArray(raw)) return [];
  const out: Doc[] = [];
  let total = 0;
  for (const item of raw.slice(0, MAX_DOCS)) {
    if (!item || typeof item !== "object") continue;
    const d = item as Record<string, unknown>;
    const id = str(d.id, 40);
    const excerpt = str(d.excerpt, MAX_EXCERPT);
    if (!id || excerpt.length < 40) continue;
    if (total + excerpt.length > MAX_INPUT_CHARS) break;
    total += excerpt.length;
    out.push({
      id,
      title: str(d.title, 200),
      authors: str(d.authors, 120),
      year: typeof d.year === "number" ? d.year : undefined,
      excerpt,
    });
  }
  return out;
}

function validateResult(parsed: Record<string, unknown>, docs: Doc[]) {
  const byId = new Map(docs.map((d) => [d.id, d]));
  const rawGaps = Array.isArray(parsed.gaps) ? parsed.gaps as RawGap[] : [];
  const allowed = new Set(["limitation", "conflict", "context", "method", "theory", "pending"]);
  const gaps: Array<Record<string, unknown>> = [];
  for (const raw of rawGaps) {
    const type = str(raw.type, 20);
    const title = str(raw.title, 120);
    const statement = str(raw.statement, 1200);
    if (!allowed.has(type) || !title || !statement) continue;
    const evidenceRaw = Array.isArray(raw.evidence) ? raw.evidence as RawEvidence[] : [];
    const evidence: Array<{ docId: string; quote: string }> = [];
    for (const e of evidenceRaw.slice(0, 3)) {
      const docId = str(e.docId, 40);
      const quote = str(e.quote, 600);
      const doc = byId.get(docId);
      if (!doc || quote.length < 15 || quote.length > 320) continue;
      if (!doc.excerpt.includes(quote)) continue;
      if (evidence.some((x) => x.docId === docId && x.quote === quote)) continue;
      evidence.push({ docId, quote });
    }
    if (!evidence.length) continue;
    gaps.push({
      type,
      title,
      statement,
      related: str(raw.related, 300),
      nextQuestion: str(raw.nextQuestion, 500),
      evidence,
    });
    if (gaps.length >= 9) break;
  }
  const gapIds = gaps.map((_, i) => `G${i + 1}`);
  const rawTopics = Array.isArray(parsed.topics) ? parsed.topics as RawTopic[] : [];
  const topics: Array<Record<string, unknown>> = [];
  for (const raw of rawTopics) {
    const title = str(raw.title, 160);
    const question = str(raw.question, 600);
    if (!title || !question) continue;
    const requested = Array.isArray(raw.gapIds) ? raw.gapIds.map((x) => str(x, 8)) : [];
    const linked = requested.filter((id) => gapIds.includes(id)).slice(0, 4);
    const priority = ["高", "中", "低"].includes(str(raw.priority, 2)) ? str(raw.priority, 2) : "中";
    topics.push({
      title,
      question,
      subQuestions: strArray(raw.subQuestions, 5, 240),
      value: str(raw.value, 800),
      boundary: str(raw.boundary, 800),
      methods: strArray(raw.methods, 6, 240),
      feasibility: str(raw.feasibility, 800),
      risk: str(raw.risk, 800),
      riskShort: str(raw.riskShort, 160),
      basis: str(raw.basis, 500),
      priority,
      gapIds: linked,
    });
    if (topics.length >= 4) break;
  }
  return { gaps, topics };
}

async function logRun(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  model: string,
  status: string,
  inputChars: number,
  gapCount: number,
  topicCount: number,
  error: string | null,
) {
  try {
    await supabase.from("analysis_runs").insert({
      user_id: userId,
      model,
      status,
      input_chars: inputChars,
      gap_count: gapCount,
      topic_count: topicCount,
      error: error ? error.slice(0, 500) : null,
    });
  } catch (_) {
    // Logging must never break the analysis response.
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return json({ error: "unauthorized" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  if (!supabaseUrl || !anonKey) return json({ error: "server_not_configured" }, 503);

  const supabase = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await supabase.auth.getUser();
  const user = userData && userData.user;
  if (userError || !user) return json({ error: "unauthorized" }, 401);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const docs = normalizeDocList(body.docs);
  const inputChars = docs.reduce((sum, d) => sum + d.excerpt.length, 0);
  if (!docs.length) {
    return json({ error: "empty_corpus", message: "没有可分析的全文摘录。请先上传并解析 PDF/文本文件。" }, 422);
  }

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count } = await supabase
    .from("analysis_runs")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .gte("created_at", since);
  if ((count || 0) >= DAILY_LIMIT) {
    return json({ error: "quota_exceeded", message: "24 小时内 AI 分析次数已用完（20 次）。请稍后再试。" }, 429);
  }

  const token = Deno.env.get("DEEPSEEK_API_KEY") || Deno.env.get("AI_API_KEY") || "";
  if (!token) {
    await logRun(supabase, user.id, MODEL, "error", inputChars, 0, 0, "missing DEEPSEEK_API_KEY");
    return json({ error: "ai_not_configured", message: "AI 服务尚未配置模型凭据。" }, 503);
  }

  const brief = (body.brief && typeof body.brief === "object") ? body.brief as Record<string, unknown> : {};
  const prompt = buildPrompt(brief, docs);
  const started = Date.now();

  let upstream: Response;
  try {
    upstream = await fetch(AI_API_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.2,
        max_tokens: 6000,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: "你是严谨的学术研究缺口分析助手。你只依据用户提供的文献摘录工作，不编造文献、DOI、页码或引文。所有引文必须逐字来自摘录。只输出合法 JSON。",
          },
          { role: "user", content: prompt },
        ],
      }),
    });
  } catch (err) {
    await logRun(supabase, user.id, MODEL, "error", inputChars, 0, 0, `network: ${String(err).slice(0, 200)}`);
    return json({ error: "ai_network_error", message: "无法连接 AI 服务，请稍后重试。" }, 502);
  }

  const rawText = await upstream.text();
  if (!upstream.ok) {
    await logRun(supabase, user.id, MODEL, "error", inputChars, 0, 0, `upstream ${upstream.status}: ${rawText.slice(0, 300)}`);
    return json({ error: "ai_upstream_error", message: "AI 服务返回错误，请稍后重试。" }, 502);
  }

  let content = "";
  try {
    const data = JSON.parse(rawText);
    content = data?.choices?.[0]?.message?.content || "";
  } catch {
    content = rawText;
  }
  const parsed = extractJSON(content);
  if (!parsed) {
    await logRun(supabase, user.id, MODEL, "error", inputChars, 0, 0, `invalid_json: ${content.slice(0, 300)}`);
    return json({ error: "invalid_ai_output", message: "AI 返回格式异常，请重试。" }, 502);
  }

  const result = validateResult(parsed, docs);
  if (!result.gaps.length) {
    await logRun(supabase, user.id, MODEL, "error", inputChars, 0, 0, "no_verified_quotes");
    return json({
      error: "no_verified_gaps",
      message: "AI 没有返回可逐字核验的原文引文。请增加全文资料或重试。",
    }, 422);
  }

  await logRun(supabase, user.id, MODEL, "ok", inputChars, result.gaps.length, result.topics.length, null);

  return json({
    ...result,
    meta: {
      model: MODEL,
      inputChars,
      docCount: docs.length,
      elapsedMs: Date.now() - started,
    },
  });
});
