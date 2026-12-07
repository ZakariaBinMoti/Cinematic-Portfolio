import { NextRequest, NextResponse } from "next/server";
import { getLivePortfolioKnowledge, KnowledgeSnapshot } from "@/lib/ai-knowledge";
import dbConnect from "@/lib/mongodb";
import Lead from "@/models/Lead";
import Activity from "@/models/Activity";
import { sendNewLeadNotificationEmail } from "@/lib/mail";
import { getLocalKokoro, isLocalKokoroSupported } from "@/lib/local-kokoro";

interface ChatMessage {
  role: "user" | "assistant";
  text: string;
}

interface PageContext {
  pathname?: string;
  activeSection?: string | null;
}

interface ExtractedLead {
  email: string | null;
  historyEmail: string | null;
  name: string | null;
  storeUrl: string | null;
  budget: string | null;
}

const FAST_CHAT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "your", "have", "what",
  "about", "some", "into", "more", "most", "does", "will", "can", "you", "are",
  "how", "tell", "show", "give", "zakaria", "zaki", "please", "any", "built",
  "made", "build", "make", "need", "want", "like", "know", "projects", "project",
]);

function extractLeadInfo(message: string, history: ChatMessage[]): ExtractedLead {
  const userHistoryText = history
    .filter((m) => m.role === "user")
    .map((m) => m.text)
    .join(" ");

  const currentEmailMatch = message.match(EMAIL_REGEX);
  const historyEmailMatch = userHistoryText.match(EMAIL_REGEX);

  const email = currentEmailMatch ? currentEmailMatch[0].toLowerCase() : null;
  const historyEmail = historyEmailMatch ? historyEmailMatch[0].toLowerCase() : null;

  // Extract name from current message first, then fallback to earlier user messages
  const extractNameFromText = (text: string): string | null => {
    const cleanText = text.replace(EMAIL_REGEX, " ").trim();
    const namePatterns = [
      /(?:my name is|i am|i'm|name is|this is|call me)\s+([a-zA-Z]+(?:\s+[a-zA-Z]+)?)/i,
      /^([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?)[,\s]+/,
    ];
    const invalidNames = new Set([
      "shopify", "liquid", "zakaria", "zaki", "developer", "engineer", "looking",
      "interested", "sure", "hello", "hi", "hey", "building", "trying", "running",
      "planning", "here", "ready", "open", "need", "wanting",
    ]);

    for (const pat of namePatterns) {
      const match = cleanText.match(pat);
      if (match?.[1]) {
        const candidate = match[1]
          .replace(/\s+(?:from|at|with|of|and|my|for|in|to|about|looking|building|email)\b.*$/i, "")
          .trim();
        const words = candidate.split(/\s+/).filter(Boolean);
        if (
          words.length > 0 &&
          words.length <= 2 &&
          candidate.length > 1 &&
          !words.some((w) => invalidNames.has(w.toLowerCase()))
        ) {
          return words
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
            .join(" ");
        }
      }
    }
    return null;
  };

  const name = extractNameFromText(message) || extractNameFromText(userHistoryText);

  // Extract store / website URL after stripping email addresses so email domains aren't misread as storeUrl
  const extractStoreFromText = (text: string): string | null => {
    const withoutEmails = text.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, " ");
    const urlMatch = withoutEmails.match(
      /(?:https?:\/\/|www\.)[^\s<,)]+|[a-zA-Z0-9-]+\.(?:myshopify\.com|com|io|co|net|org|store|shop|dev|app)(?:\/[^\s<,)]*)?/i
    );
    if (!urlMatch) return null;
    const raw = urlMatch[0].replace(/[.,;!?]+$/, "");
    const lowerDomain = raw.toLowerCase();
    const ignored = ["gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "hellozakaria.com"];
    if (ignored.some((d) => lowerDomain.includes(d))) return null;
    return raw;
  };

  const storeUrl = extractStoreFromText(message) || extractStoreFromText(userHistoryText);

  // Extract rough budget mention if present
  const budgetMatch = message.match(/(\$[\d,]+(?:\s*[-–to]+\s*\$?[\d,]+)?k?|\b\d+k\b)/i);
  const budget = budgetMatch ? budgetMatch[0] : null;

  return { email, historyEmail, name, storeUrl, budget };
}

function detectIntent(message: string) {
  const lower = message.toLowerCase();

  const isHireIntent =
    /\b(hire|quote|pricing|price|rate|rates|cost|meeting|calendly|book a call|work with|collaborate|inquire|inquiry|consult|consultation|build a store|build my store|rebuild|redesign|migrate|migration|audit my store|availability|available)\b/i.test(
      lower
    );

  const explicitProjectRequest =
    /\b(show|see|view|list|top|best|featured)\b.*\b(project|projects|work|store|stores|portfolio|case stud)/i.test(
      lower
    ) ||
    /\b(what have you built|past work|live stores|case studies|examples)\b/i.test(lower);

  return { isHireIntent, explicitProjectRequest };
}

function findRelatedProjects(
  query: string,
  reply: string,
  projects: any[],
  caseStudies: any[],
  isHireIntent: boolean,
  explicitProjectRequest: boolean
): any[] {
  if (!projects || projects.length === 0) return [];
  if (isHireIntent && !explicitProjectRequest) return [];

  const qLower = query.toLowerCase();
  const rLower = reply.toLowerCase();

  const tokens = qLower
    .replace(/[^a-z0-9.\s-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  const csBySlug = new Map<string, any>();
  for (const cs of caseStudies || []) {
    if (cs.slug) csBySlug.set(cs.slug.toLowerCase(), cs);
  }

  const scored = projects.map((p) => {
    let score = 0;
    const titleLower = (p.title || "").toLowerCase();
    const descLower = (p.description || "").toLowerCase();
    const slugLower = (p.caseStudySlug || "").toLowerCase();
    const stackLower = Array.isArray(p.techStack) ? p.techStack.join(" ").toLowerCase() : "";
    const linkedCs = slugLower ? csBySlug.get(slugLower) : null;
    const csText = linkedCs
      ? `${linkedCs.summary || ""} ${(linkedCs.services || []).join(" ")}`.toLowerCase()
      : "";

    // Direct title or slug mention in query or AI reply
    if (titleLower && qLower.includes(titleLower)) score += 20;
    if (slugLower && qLower.includes(slugLower)) score += 16;
    if (titleLower && rLower.includes(titleLower)) score += 12;

    // Keyword/stack overlap from query
    for (const token of tokens) {
      if (titleLower.includes(token)) score += 6;
      if (stackLower.includes(token)) score += 5;
      if (descLower.includes(token)) score += 3;
      if (csText.includes(token)) score += 2;
    }

    return { project: p, score };
  });

  const matched = scored
    .filter((item) => item.score >= 5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map((item) => item.project);

  const formatCard = (p: any) => ({
    title: p.title,
    description: p.description,
    techStack: p.techStack || [],
    liveLink: p.liveLink || "",
    caseStudySlug: p.caseStudySlug || "",
    imageUrl: p.imageUrl || "",
  });

  if (matched.length > 0) {
    return matched.map(formatCard);
  }

  if (explicitProjectRequest) {
    return projects.slice(0, 2).map(formatCard);
  }

  return [];
}

function computeFollowUps(
  query: string,
  reply: string,
  isHireIntent: boolean,
  leadCaptured: boolean
): string[] {
  if (leadCaptured) {
    return [
      "See live case studies 📈",
      "Tech stack & skills ⚡",
      "Download Resume (PDF) 📄",
    ];
  }

  const combined = (query + " " + reply).toLowerCase();

  if (isHireIntent) {
    return [
      "Inquire / Hire Zakaria ✉️",
      "See live case studies 📈",
      "Download Resume (PDF) 📄",
    ];
  }

  if (
    combined.includes("project") ||
    combined.includes("store") ||
    combined.includes("case study") ||
    combined.includes("built")
  ) {
    return [
      "What tech stack was used? ⚡",
      "How to hire Zakaria ✉️",
      "See live case studies 📈",
    ];
  }

  if (
    combined.includes("skill") ||
    combined.includes("stack") ||
    combined.includes("liquid") ||
    combined.includes("next") ||
    combined.includes("architecture")
  ) {
    return [
      "Top Shopify projects? 🚀",
      "Work experience & roles 💼",
      "Inquire / Hire Zakaria ✉️",
    ];
  }

  return [
    "Top Shopify projects? 🚀",
    "Tech stack & skills ⚡",
    "Inquire / Hire Zakaria ✉️",
  ];
}

function buildDynamicFallbackReply(
  message: string,
  snapshot: KnowledgeSnapshot,
  leadInfo: ExtractedLead,
  leadCaptured: boolean,
  isHireIntent: boolean
): string {
  const lower = message.toLowerCase();
  const {
    projects = [],
    caseStudies = [],
    blogs = [],
    experiences = [],
    education = [],
    skills = [],
    achievements = [],
    contact = {},
  } = snapshot;

  if (leadCaptured && leadInfo.email) {
    return `Thank you${leadInfo.name ? ` ${leadInfo.name}` : ""}! I have sent your details directly to Zakaria. He will review your message and reach out to you at ${leadInfo.email} within 24 hours.`;
  }

  if (isHireIntent) {
    return "Zakaria is open for custom Shopify OS 2.0 themes, headless storefronts, and architectural consulting. What is your name, email or store URL, and what are you looking to build or optimize?";
  }

  if (/\b(experience|career|work history|company|companies|role|roles|job)\b/i.test(lower)) {
    if (experiences.length > 0) {
      const items = experiences
        .slice(0, 3)
        .map(
          (e: any) =>
            `${e.title} at ${e.company} (${e.startDate || ""} - ${e.endDate || "Present"})`
        )
        .join("; ");
      return `Zakaria's recent engineering roles include ${items}. You can also check the Experience section for full details on each position.`;
    }
    return "Zakaria serves as a Lead Software Engineer and Shopify Architect, leading production theme builds and full-stack eCommerce deliveries for global clients.";
  }

  if (/\b(education|degree|university|college|school|cgpa|study|studied)\b/i.test(lower)) {
    if (education.length > 0) {
      const first = education[0];
      return `Zakaria holds a ${first.degree} from ${first.school} (${first.years}${first.score ? `, ${first.score}` : ""}).`;
    }
    return "Zakaria earned a B.Sc. in Computer Science and Engineering from East West University, Dhaka.";
  }

  if (/\b(blog|article|articles|guide|guides|post|posts|seo)\b/i.test(lower)) {
    if (blogs.length > 0) {
      const list = blogs.slice(0, 3).map((b: any) => b.title).join(", ");
      return `Zakaria publishes technical eCommerce and engineering guides on the Blog, including ${list}.`;
    }
    return "You can read Zakaria's engineering articles on Shopify Liquid optimization, headless vs. Liquid architecture, and technical SEO in the Blog section.";
  }

  if (/\b(case stud|josh coppins|swell|becca)\b/i.test(lower)) {
    if (caseStudies.length > 0) {
      const list = caseStudies
        .slice(0, 3)
        .map((cs: any) => `${cs.title}: ${cs.summary}`)
        .join(" ");
      return `Here are Zakaria's featured case studies: ${list}`;
    }
    return "You can explore detailed architecture and performance case studies in the Case Studies section.";
  }

  if (/\b(project|projects|store|stores|work|portfolio|built)\b/i.test(lower)) {
    const top = projects.slice(0, 3);
    if (top.length > 0) {
      const list = top
        .map((p: any) => `${p.title} (${p.description || "eCommerce storefront"})`)
        .join("; ");
      return `Some of Zakaria's featured projects include ${list}. Ask about any specific store or tech stack for more detail!`;
    }
    return "Zakaria has delivered production Shopify themes and custom Next.js web applications showcased in the Projects section.";
  }

  if (/\b(contact|email|call|reach|touch|linkedin|github|resume|cv)\b/i.test(lower)) {
    const email = contact?.email || "zakaria.binmoti@gmail.com";
    return `You can reach Zakaria directly at ${email} or connect via LinkedIn and GitHub in the Contact section. You can also share your email and project goals right here!`;
  }

  if (/\b(skill|stack|tech|liquid|next|react|shopify|typescript|mongo)\b/i.test(lower)) {
    if (skills.length > 0) {
      const summary = skills
        .slice(0, 3)
        .map((s: any) => `${s.category}: ${(s.items || []).slice(0, 4).join(", ")}`)
        .join("; ");
      return `Zakaria's core technical stack spans ${summary}.`;
    }
    return "Zakaria specializes in Shopify OS 2.0 and Liquid architecture, Next.js, React, TypeScript, Tailwind CSS, Node.js, and MongoDB.";
  }

  if (/\b(achievement|metric|metrics|stats|how many|numbers|who is zakaria|about|who are you)\b/i.test(lower)) {
    const highlight = achievements?.[0]
      ? `${achievements[0].value} ${achievements[0].label}`
      : "250+ Websites Delivered";
    return `Zakaria Bin Moti is a Lead Software Engineer and Shopify OS 2.0 Architect (${highlight}). Ask me about his projects, tech stack, experience, or how to hire him!`;
  }

  return "Hi! I am Zaki, Zakaria's AI assistant. Ask me about his Shopify architecture, featured projects, career experience, tech stack, or how to start a project together.";
}

async function handleLeadCapture(
  message: string,
  leadInfo: ExtractedLead,
  sessionId: string | undefined,
  isHireIntent: boolean,
  req: NextRequest
): Promise<boolean> {
  const targetEmail = leadInfo.email || leadInfo.historyEmail;
  if (!targetEmail) return false;

  const hasNewContactEmail = Boolean(leadInfo.email);
  const hasNewSupplementalInfo = Boolean(
    leadInfo.historyEmail && (leadInfo.storeUrl || leadInfo.budget || leadInfo.name)
  );

  if (!hasNewContactEmail && !hasNewSupplementalInfo) {
    return false;
  }

  try {
    await dbConnect();

    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const existingQuery = sessionId
      ? {
          email: targetEmail,
          $or: [
            { "metadata.chatSessionId": sessionId },
            { source: "website_ai_companion", createdAt: { $gte: twentyFourHoursAgo } },
          ],
        }
      : {
          email: targetEmail,
          source: "website_ai_companion",
          createdAt: { $gte: twentyFourHoursAgo },
        };

    const existingLead = await Lead.findOne(existingQuery).sort({ createdAt: -1 });

    if (existingLead) {
      const updates: Record<string, any> = {};
      if (leadInfo.name && !existingLead.name) updates.name = leadInfo.name;
      if (leadInfo.storeUrl && !existingLead.storeUrl) updates.storeUrl = leadInfo.storeUrl;
      if (leadInfo.budget && !existingLead.projectBudget) updates.projectBudget = leadInfo.budget;

      const prevMsg = existingLead.message || "";
      if (message && !prevMsg.includes(message)) {
        updates.message = prevMsg ? `${prevMsg}\n---\n${message}` : message;
      }

      if (Object.keys(updates).length > 0) {
        await Lead.updateOne({ _id: existingLead._id }, { $set: updates });
      }
      return hasNewContactEmail;
    }

    if (!hasNewContactEmail) return false;

    const score =
      45 +
      (leadInfo.name ? 10 : 0) +
      (leadInfo.storeUrl ? 15 : 0) +
      (leadInfo.budget ? 15 : 0) +
      (isHireIntent ? 10 : 0);

    const created = await Lead.create({
      name: leadInfo.name || undefined,
      email: targetEmail,
      storeUrl: leadInfo.storeUrl || undefined,
      projectBudget: leadInfo.budget || undefined,
      message,
      source: "website_ai_companion",
      channel: "website",
      status: "new",
      priority: score >= 75 ? "high" : "medium",
      leadScore: Math.min(95, score),
      metadata: {
        detectedInChat: true,
        chatSessionId: sessionId || undefined,
        userAgent: req.headers.get("user-agent") || undefined,
        referer: req.headers.get("referer") || undefined,
      },
    });

    await Activity.create({
      leadId: created._id,
      type: "created",
      description: "Lead captured conversationally via Zaki AI Companion",
      newValue: "new",
      performedBy: "ai",
    }).catch(() => {});

    // Non-blocking notification email if SMTP configured
    sendNewLeadNotificationEmail({
      name: leadInfo.name || undefined,
      email: targetEmail,
      storeUrl: leadInfo.storeUrl || undefined,
      projectBudget: leadInfo.budget || undefined,
      message,
      source: "website_ai_companion",
    }).catch(() => {});

    return true;
  } catch (err) {
    console.warn("Auto-lead capture error:", err);
    return false;
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const message: string = (body?.message || "").trim();
    const history: ChatMessage[] = Array.isArray(body?.history) ? body.history : [];
    const sessionId: string | undefined =
      typeof body?.sessionId === "string" ? body.sessionId.slice(0, 80) : undefined;
    const pageContext: PageContext = body?.pageContext || {};
    const wantsStream = Boolean(body?.stream);

    if (!message) {
      return NextResponse.json({ error: "Message is required" }, { status: 400 });
    }

    // Pre-warm local Kokoro TTS silently while LLM generates response
    if (isLocalKokoroSupported()) {
      getLocalKokoro().catch(() => {});
    }

    const { isHireIntent, explicitProjectRequest } = detectIntent(message);
    const leadInfo = extractLeadInfo(message, history);

    // Run lead capture & live portfolio fetch concurrently
    const [leadCaptured, knowledge] = await Promise.all([
      handleLeadCapture(message, leadInfo, sessionId, isHireIntent, req),
      getLivePortfolioKnowledge(),
    ]);

    const { systemPrompt, dataSnapshot } = knowledge;
    const { projects = [], caseStudies = [] } = dataSnapshot;

    // Build Gemini contents
    const contents: any[] = [];
    for (const msg of history.slice(-8)) {
      if (msg?.text) {
        contents.push({
          role: msg.role === "assistant" ? "model" : "user",
          parts: [{ text: msg.text }],
        });
      }
    }

    const contextHints: string[] = [];
    if (pageContext?.pathname && pageContext.pathname !== "/") {
      contextHints.push(`Visitor is currently viewing page: ${pageContext.pathname}`);
    } else if (pageContext?.activeSection) {
      contextHints.push(`Visitor is currently viewing the #${pageContext.activeSection} section`);
    }
    if (leadCaptured && leadInfo.email) {
      contextHints.push(
        `The visitor just provided their email (${leadInfo.email}${leadInfo.name ? `, Name: ${leadInfo.name}` : ""}) in this message. Confirm warmly that you recorded and sent their details directly to Zakaria and he will reply within 24 hours.`
      );
    }

    const augmentedMessage =
      contextHints.length > 0
        ? `${message}\n\n[Context: ${contextHints.join(" | ")}]`
        : message;

    contents.push({
      role: "user",
      parts: [{ text: augmentedMessage }],
    });

    const geminiKey = process.env.GEMINI_API_KEY;

    // Helper to build final metadata payload
    const buildFinalMeta = (replyText: string, provider: string) => {
      const relatedProjects = findRelatedProjects(
        message,
        replyText,
        projects,
        caseStudies,
        isHireIntent,
        explicitProjectRequest
      );
      const suggestedFollowUps = computeFollowUps(
        message,
        replyText,
        isHireIntent,
        leadCaptured
      );

      return {
        reply: replyText,
        provider,
        relatedProjects,
        suggestedFollowUps,
        showLeadForm: isHireIntent && !leadCaptured && !leadInfo.historyEmail,
        leadCaptured,
        leadData: leadCaptured
          ? { name: leadInfo.name, email: leadInfo.email, storeUrl: leadInfo.storeUrl }
          : undefined,
      };
    };

    // === STREAMING MODE (SSE) ===
    if (wantsStream) {
      const encoder = new TextEncoder();

      if (geminiKey) {
        for (const model of FAST_CHAT_MODELS) {
          try {
            const geminiRes = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${geminiKey}`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                signal: AbortSignal.timeout(10000),
                body: JSON.stringify({
                  contents,
                  systemInstruction: { parts: [{ text: systemPrompt }] },
                  generationConfig: {
                    temperature: 0.6,
                    maxOutputTokens: 600,
                  },
                }),
              }
            );

            if (!geminiRes.ok || !geminiRes.body) {
              const errMsg = await geminiRes.text().catch(() => "");
              console.warn(`[AI Chat SSE] ${model} returned ${geminiRes.status}:`, errMsg.slice(0, 180));
              continue;
            }

            const upstreamBody = geminiRes.body;
            const stream = new ReadableStream({
              async start(controller) {
                const reader = upstreamBody.getReader();
                const decoder = new TextDecoder();
                let sseBuffer = "";
                let fullReply = "";

                const sendEvent = (payload: Record<string, any>) => {
                  controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
                };

                const processBlock = (block: string) => {
                  const dataLines = block
                    .split("\n")
                    .filter((l) => l.startsWith("data:"))
                    .map((l) => l.slice(5).trim());

                  if (dataLines.length === 0) return;
                  const jsonStr = dataLines.join("\n");
                  if (!jsonStr || jsonStr === "[DONE]") return;

                  try {
                    const parsed = JSON.parse(jsonStr);
                    const parts = parsed?.candidates?.[0]?.content?.parts;
                    if (Array.isArray(parts)) {
                      for (const part of parts) {
                        if (part?.text) {
                          fullReply += part.text;
                          sendEvent({ type: "delta", text: part.text });
                        }
                      }
                    }
                  } catch {
                    // Ignore malformed chunk
                  }
                };

                try {
                  while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    sseBuffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
                    const blocks = sseBuffer.split("\n\n");
                    sseBuffer = blocks.pop() || "";
                    for (const block of blocks) {
                      processBlock(block);
                    }
                  }
                  if (sseBuffer.trim()) {
                    processBlock(sseBuffer);
                  }

                  const cleanReply =
                    fullReply.trim() ||
                    buildDynamicFallbackReply(message, dataSnapshot, leadInfo, leadCaptured, isHireIntent);

                  if (!fullReply.trim()) {
                    sendEvent({ type: "delta", text: cleanReply });
                  }

                  sendEvent({ type: "done", ...buildFinalMeta(cleanReply, model) });
                } catch (streamErr) {
                  console.warn("[AI Chat SSE] Stream interrupted:", streamErr);
                  const fallbackText =
                    fullReply.trim() ||
                    buildDynamicFallbackReply(message, dataSnapshot, leadInfo, leadCaptured, isHireIntent);
                  if (!fullReply.trim()) {
                    sendEvent({ type: "delta", text: fallbackText });
                  }
                  sendEvent({
                    type: "done",
                    ...buildFinalMeta(fallbackText, fullReply.trim() ? model : "dynamic-knowledge-engine"),
                  });
                } finally {
                  controller.close();
                }
              },
            });

            return new Response(stream, {
              headers: {
                "Content-Type": "text/event-stream; charset=utf-8",
                "Cache-Control": "no-cache, no-transform",
                Connection: "keep-alive",
              },
            });
          } catch (err) {
            console.warn(`[AI Chat SSE] ${model} failed:`, err);
          }
        }
      }

      // Fallback SSE stream when Gemini is unavailable
      const fallbackReply = buildDynamicFallbackReply(
        message,
        dataSnapshot,
        leadInfo,
        leadCaptured,
        isHireIntent
      );
      const fallbackStream = new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ type: "delta", text: fallbackReply })}\n\n`)
          );
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({
                type: "done",
                ...buildFinalMeta(fallbackReply, "dynamic-knowledge-engine"),
              })}\n\n`
            )
          );
          controller.close();
        },
      });

      return new Response(fallbackStream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
        },
      });
    }

    // === NON-STREAMING JSON MODE ===
    if (geminiKey) {
      for (const model of FAST_CHAT_MODELS) {
        try {
          const geminiRes = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: AbortSignal.timeout(10000),
              body: JSON.stringify({
                contents,
                systemInstruction: { parts: [{ text: systemPrompt }] },
                generationConfig: {
                  temperature: 0.6,
                  maxOutputTokens: 600,
                },
              }),
            }
          );

          if (geminiRes.ok) {
            const geminiData = await geminiRes.json();
            const reply = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text;
            if (reply?.trim()) {
              return NextResponse.json(buildFinalMeta(reply.trim(), model));
            }
          }
        } catch (err) {
          console.warn(`[AI Chat JSON] ${model} failed:`, err);
        }
      }
    }

    const fallbackReply = buildDynamicFallbackReply(
      message,
      dataSnapshot,
      leadInfo,
      leadCaptured,
      isHireIntent
    );
    return NextResponse.json(buildFinalMeta(fallbackReply, "dynamic-knowledge-engine"));
  } catch (error: any) {
    console.error("AI Chat Route Error:", error);
    return NextResponse.json(
      { error: "Internal server error", details: error.message },
      { status: 500 }
    );
  }
}
