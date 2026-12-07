import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/mongodb";
import Lead from "@/models/Lead";
import Activity from "@/models/Activity";
import { sendNewLeadNotificationEmail } from "@/lib/mail";

const EMAIL_VALIDATION = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { name, email, storeUrl, projectBudget, message, source, metadata } = body;

    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (!cleanEmail || !EMAIL_VALIDATION.test(cleanEmail)) {
      return NextResponse.json(
        { error: "A valid email address is required." },
        { status: 400 }
      );
    }

    await dbConnect();

    const cleanName = typeof name === "string" ? name.trim() : "";
    const cleanStore = typeof storeUrl === "string" ? storeUrl.trim() : "";
    const cleanBudget = typeof projectBudget === "string" ? projectBudget.trim() : "";
    const cleanMessage = typeof message === "string" ? message.trim() : "";
    const leadSource = typeof source === "string" && source ? source : "website_ai_companion";
    const sessionId =
      typeof metadata?.chatSessionId === "string" ? metadata.chatSessionId : undefined;

    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const existingLead = await Lead.findOne(
      sessionId
        ? {
            email: cleanEmail,
            $or: [
              { "metadata.chatSessionId": sessionId },
              { source: leadSource, createdAt: { $gte: twentyFourHoursAgo } },
            ],
          }
        : {
            email: cleanEmail,
            source: leadSource,
            createdAt: { $gte: twentyFourHoursAgo },
          }
    ).sort({ createdAt: -1 });

    if (existingLead) {
      const updates: Record<string, any> = {};
      if (cleanName) updates.name = cleanName;
      if (cleanStore) updates.storeUrl = cleanStore;
      if (cleanBudget) updates.projectBudget = cleanBudget;
      if (cleanMessage) {
        updates.message = existingLead.message
          ? `${existingLead.message}\n---\n${cleanMessage}`
          : cleanMessage;
      }
      updates.leadScore = Math.max(existingLead.leadScore || 0, 75);
      updates.priority = "high";

      await Lead.updateOne({ _id: existingLead._id }, { $set: updates });

      await Activity.create({
        leadId: existingLead._id,
        type: "updated",
        description: "Lead updated via Zaki inquiry form",
        performedBy: "system",
      }).catch(() => {});

      sendNewLeadNotificationEmail({
        name: cleanName || existingLead.name,
        email: cleanEmail,
        storeUrl: cleanStore || existingLead.storeUrl,
        projectBudget: cleanBudget || existingLead.projectBudget,
        message: cleanMessage || existingLead.message,
        source: leadSource,
      }).catch(() => {});

      return NextResponse.json({
        success: true,
        message: "Lead updated and sent to Zakaria!",
        leadId: existingLead._id,
      });
    }

    const score =
      55 +
      (cleanName ? 10 : 0) +
      (cleanStore ? 15 : 0) +
      (cleanBudget ? 10 : 0) +
      (cleanMessage ? 10 : 0);

    const newLead = await Lead.create({
      name: cleanName || undefined,
      email: cleanEmail,
      storeUrl: cleanStore || undefined,
      projectBudget: cleanBudget || undefined,
      message: cleanMessage || undefined,
      source: leadSource,
      channel: "website",
      status: "new",
      priority: score >= 80 ? "high" : "medium",
      leadScore: Math.min(98, score),
      metadata: {
        ...(metadata || {}),
        userAgent: req.headers.get("user-agent") || undefined,
        referer: req.headers.get("referer") || undefined,
      },
    });

    await Activity.create({
      leadId: newLead._id,
      type: "created",
      description: `Lead captured via ${leadSource}`,
      newValue: "new",
      performedBy: "system",
    }).catch(() => {});

    sendNewLeadNotificationEmail({
      name: cleanName,
      email: cleanEmail,
      storeUrl: cleanStore,
      projectBudget: cleanBudget,
      message: cleanMessage,
      source: leadSource,
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      message: "Lead recorded successfully! Zakaria has been notified.",
      leadId: newLead._id,
    });
  } catch (error: any) {
    console.error("Lead Capture API Error:", error);
    return NextResponse.json(
      { error: "Failed to record lead", details: error.message },
      { status: 500 }
    );
  }
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await dbConnect();
    const leads = await Lead.find({})
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    return NextResponse.json({ leads, count: leads.length });
  } catch (error: any) {
    console.error("Fetch Leads API Error:", error);
    return NextResponse.json(
      { error: "Failed to fetch leads", details: error.message },
      { status: 500 }
    );
  }
}
