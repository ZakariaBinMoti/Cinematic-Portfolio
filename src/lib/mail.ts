import nodemailer from "nodemailer";

interface SendRecoveryEmailResult {
  sent: boolean;
  isDevMock?: boolean;
  error?: string;
}

export async function sendPasswordRecoveryEmail(
  toEmail: string,
  code: string
): Promise<SendRecoveryEmailResult> {
  const host = process.env.SMTP_HOST || "smtp.gmail.com";
  const port = Number(process.env.SMTP_PORT) || 465;
  const user = process.env.SMTP_USER || process.env.ADMIN_EMAIL;
  const pass = process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD;
  const from = process.env.SMTP_FROM || `"Zakaria Portfolio" <${user}>`;

  const hasCredentials = Boolean(user && pass);

  // If SMTP is fully configured, attempt real email delivery
  if (hasCredentials) {
    try {
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: {
          user,
          pass,
        },
      });

      const html = `
        <div style="background-color: #0d0e12; color: #f3f4f6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; padding: 40px 20px; text-align: center;">
          <div style="max-width: 480px; margin: 0 auto; background-color: #171821; border-radius: 16px; border: 1px solid rgba(255,255,255,0.1); padding: 32px 24px; box-shadow: 0 20px 40px rgba(0,0,0,0.5);">
            <div style="display: inline-block; width: 44px; height: 44px; line-height: 44px; border-radius: 12px; background: linear-gradient(135deg, #8b5cf6, #3b82f6); color: white; font-weight: bold; font-size: 20px; margin-bottom: 20px;">
              Z
            </div>
            <h2 style="margin: 0 0 12px; font-size: 22px; color: #ffffff; font-weight: 700;">Admin Password Reset</h2>
            <p style="margin: 0 0 24px; color: #9ca3af; font-size: 14px; line-height: 1.5;">
              A request was made to reset the password for your administrator account. Use the 6-digit verification code below:
            </p>
            <div style="background: rgba(139, 92, 246, 0.1); border: 1px solid rgba(139, 92, 246, 0.3); border-radius: 12px; padding: 16px; margin-bottom: 24px;">
              <span style="font-family: monospace; font-size: 32px; letter-spacing: 6px; font-weight: 800; color: #c4b5fd;">
                ${code}
              </span>
            </div>
            <p style="margin: 0 0 8px; font-size: 12px; color: #6b7280;">
              This code will expire in 15 minutes. If you did not request this, you can safely ignore this email.
            </p>
          </div>
        </div>
      `;

      await transporter.sendMail({
        from,
        to: toEmail,
        subject: `Your Admin Verification Code: ${code}`,
        text: `Your administrator verification code is: ${code}. It expires in 15 minutes.`,
        html,
      });

      return { sent: true };
    } catch (err: any) {
      console.error("[Mail Error] Failed to send email via SMTP:", err);
      // In production, report delivery failure
      if (process.env.NODE_ENV === "production") {
        return {
          sent: false,
          error: "Failed to dispatch recovery email. Please check server SMTP credentials or use 'Continue with Google'.",
        };
      }
    }
  }

  // If no SMTP credentials are configured:
  // In development, log code to terminal stdout for local developer convenience
  if (process.env.NODE_ENV === "development") {
    console.log("\n=======================================================");
    console.log(`[DEV OTP] Password recovery code for ${toEmail}: ${code}`);
    console.log("=======================================================\n");
    return { sent: true, isDevMock: true };
  }

  // In live production, NEVER expose the code! Notify user to configure email or use Google
  return {
    sent: false,
    error: "Outgoing email service is not configured on the live server. Please sign in directly using 'Continue with Google', or configure SMTP in your server environment variables.",
  };
}

export interface LeadNotificationPayload {
  name?: string;
  email: string;
  storeUrl?: string;
  projectBudget?: string;
  message?: string;
  source?: string;
}

/**
 * Sends a non-blocking email alert to ADMIN_EMAIL when a new lead is captured.
 * Gracefully no-ops if SMTP is not configured.
 */
export async function sendNewLeadNotificationEmail(
  lead: LeadNotificationPayload
): Promise<{ sent: boolean; error?: string }> {
  const host = process.env.SMTP_HOST || "smtp.gmail.com";
  const port = Number(process.env.SMTP_PORT) || 465;
  const user = process.env.SMTP_USER || process.env.ADMIN_EMAIL;
  const pass = process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD;
  const adminEmail = process.env.ADMIN_EMAIL || user;
  const from = process.env.SMTP_FROM || `"Zakaria Portfolio AI" <${user}>`;

  if (!user || !pass || !adminEmail) {
    if (process.env.NODE_ENV === "development") {
      console.log(`[Lead Alert] New lead captured (SMTP not configured): ${lead.email}`);
    }
    return { sent: false };
  }

  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
    });

    const escapeHtml = (str?: string) =>
      (str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

    const html = `
      <div style="background-color:#090b11;color:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:32px 20px;">
        <div style="max-width:520px;margin:0 auto;background:#111420;border:1px solid rgba(246,96,45,0.3);border-radius:16px;padding:24px;">
          <p style="margin:0 0 6px;font-size:11px;letter-spacing:1.2px;text-transform:uppercase;color:#fe743d;font-weight:700;">
            Zaki AI Companion • New Lead
          </p>
          <h2 style="margin:0 0 18px;font-size:20px;color:#ffffff;">New Project Inquiry Captured</h2>
          <table style="width:100%;border-collapse:collapse;font-size:13px;color:#d4d4d8;">
            <tr><td style="padding:6px 0;color:#a1a1aa;width:120px;">Name</td><td style="padding:6px 0;color:#fff;">${escapeHtml(lead.name) || "Not provided"}</td></tr>
            <tr><td style="padding:6px 0;color:#a1a1aa;">Email</td><td style="padding:6px 0;color:#fe743d;">${escapeHtml(lead.email)}</td></tr>
            <tr><td style="padding:6px 0;color:#a1a1aa;">Store / Site</td><td style="padding:6px 0;color:#fff;">${escapeHtml(lead.storeUrl) || "Not provided"}</td></tr>
            <tr><td style="padding:6px 0;color:#a1a1aa;">Budget</td><td style="padding:6px 0;color:#fff;">${escapeHtml(lead.projectBudget) || "Not specified"}</td></tr>
            <tr><td style="padding:6px 0;color:#a1a1aa;">Source</td><td style="padding:6px 0;color:#fff;">${escapeHtml(lead.source) || "website_ai_companion"}</td></tr>
          </table>
          ${
            lead.message
              ? `<div style="margin-top:16px;padding:12px 14px;border-radius:10px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);font-size:13px;line-height:1.5;color:#e4e4e7;">${escapeHtml(lead.message)}</div>`
              : ""
          }
        </div>
      </div>
    `;

    await transporter.sendMail({
      from,
      to: adminEmail,
      replyTo: lead.email,
      subject: `New Portfolio Lead: ${lead.name || lead.email}`,
      text: `New lead captured via ${lead.source || "website_ai_companion"}\nName: ${lead.name || "-"}\nEmail: ${lead.email}\nStore: ${lead.storeUrl || "-"}\nBudget: ${lead.projectBudget || "-"}\nMessage: ${lead.message || "-"}`,
      html,
    });

    return { sent: true };
  } catch (err: any) {
    console.error("[Mail Error] Failed to send lead alert:", err);
    return { sent: false, error: err?.message || "SMTP error" };
  }
}
