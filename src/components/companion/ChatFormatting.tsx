"use client";

import { useState, ReactNode } from "react";
import { motion } from "framer-motion";
import { ArrowUpRight, Check, Send, Sparkles } from "lucide-react";
import { RelatedProject } from "./types";

export function renderFormattedInline(text: string): ReactNode[] {
  const tokenRegex =
    /(\[[^\]]+\]\([^\)]+\)|\*\*[^*]+\*\*|https?:\/\/[^\s<]+|www\.[^\s<]+|(?:[a-zA-Z0-9-]+\.)+(?:com|org|io|dev|app|net|me|co)(?:\/[^\s*<]*)?|[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;

  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.substring(lastIndex, match.index));
    }

    const token = match[0];

    if (token.startsWith("[") && token.includes("](") && token.endsWith(")")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const [, label, url] = linkMatch;
        const href =
          url.startsWith("http") || url.startsWith("mailto:") || url.startsWith("/")
            ? url
            : `https://${url}`;
        parts.push(
          <a
            key={match.index}
            href={href}
            target={href.startsWith("mailto:") || href.startsWith("/") ? undefined : "_blank"}
            rel={href.startsWith("mailto:") || href.startsWith("/") ? undefined : "noopener noreferrer"}
            className="font-medium text-[#fe743d] hover:underline underline-offset-2 break-all"
          >
            {label}
          </a>
        );
      } else {
        parts.push(token);
      }
    } else if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      const inner = token.slice(2, -2);
      if (inner.includes("@") && /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(inner)) {
        parts.push(
          <a
            key={match.index}
            href={`mailto:${inner}`}
            className="font-semibold text-[#fe743d] hover:underline underline-offset-2 break-all"
          >
            {inner}
          </a>
        );
      } else if (
        inner.startsWith("http") ||
        /^(?:[a-zA-Z0-9-]+\.)+(?:com|org|io|dev|app|net|me|co)/.test(inner)
      ) {
        const href = inner.startsWith("http") ? inner : `https://${inner}`;
        parts.push(
          <a
            key={match.index}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 font-semibold text-[#fe743d] hover:underline underline-offset-2 break-all"
          >
            <span>{inner}</span>
            <ArrowUpRight className="w-3 h-3 inline shrink-0 opacity-80" />
          </a>
        );
      } else {
        parts.push(
          <strong key={match.index} className="font-semibold text-white">
            {inner}
          </strong>
        );
      }
    } else if (token.includes("@") && /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(token)) {
      parts.push(
        <a
          key={match.index}
          href={`mailto:${token}`}
          className="font-medium text-[#fe743d] hover:underline underline-offset-2 break-all"
        >
          {token}
        </a>
      );
    } else if (
      token.startsWith("http") ||
      token.startsWith("www.") ||
      /^(?:[a-zA-Z0-9-]+\.)+(?:com|org|io|dev|app|net|me|co)/.test(token)
    ) {
      const href = token.startsWith("http") ? token : `https://${token}`;
      parts.push(
        <a
          key={match.index}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-0.5 font-medium text-[#fe743d] hover:underline underline-offset-2 break-all"
        >
          <span>{token}</span>
          <ArrowUpRight className="w-3 h-3 inline shrink-0 opacity-80" />
        </a>
      );
    } else {
      parts.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.substring(lastIndex));
  }

  return parts;
}

export function FormattedMessage({
  text,
  isStreaming = false,
}: {
  text: string;
  isStreaming?: boolean;
}) {
  const lines = text.split("\n");

  return (
    <div className="space-y-2 break-words [overflow-wrap:anywhere] overflow-hidden text-zinc-200">
      {lines.map((line, lineIdx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={lineIdx} className="h-1" />;

        const isBullet = /^[*\-•]\s+/.test(trimmed);
        const contentText = isBullet ? trimmed.replace(/^[*\-•]\s+/, "") : line;
        const isLastLine = lineIdx === lines.length - 1;

        return (
          <div key={lineIdx} className={isBullet ? "flex items-start gap-2 pl-0.5" : ""}>
            {isBullet && (
              <span className="w-1.5 h-1.5 rounded-full bg-[#f6602d] mt-1.5 shrink-0" />
            )}
            <div className="text-xs sm:text-sm leading-relaxed flex-1 break-words [overflow-wrap:anywhere]">
              {renderFormattedInline(contentText)}
              {isStreaming && isLastLine && (
                <span className="inline-block w-1.5 h-3.5 ml-1 align-middle bg-[#fe743d] animate-pulse rounded-xs" />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ProjectPreviewCard({ project }: { project: RelatedProject }) {
  return (
    <div className="p-3 rounded-xl bg-[#0e111a] border border-white/[0.08] hover:border-[#f6602d]/40 transition-all text-xs shadow-md">
      <div className="flex items-start justify-between gap-2">
        <h4 className="font-semibold text-white text-xs tracking-tight">{project.title}</h4>
        {project.liveLink && (
          <a
            href={project.liveLink}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[10px] text-[#ff915e] hover:underline flex items-center gap-0.5 shrink-0"
          >
            <span>Live Store</span>
            <ArrowUpRight className="w-3 h-3" />
          </a>
        )}
      </div>
      <p className="text-[11px] text-zinc-400 line-clamp-2 mt-1 leading-relaxed">
        {project.description}
      </p>
      {project.techStack && project.techStack.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-2">
          {project.techStack.slice(0, 3).map((tech, idx) => (
            <span
              key={idx}
              className="text-[9px] px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-300 font-mono"
            >
              {tech}
            </span>
          ))}
        </div>
      )}
      {project.caseStudySlug && (
        <a
          href={`/case-studies/${project.caseStudySlug}`}
          className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#fe743d] hover:text-white transition-colors"
        >
          <span>View Case Study Breakdown &rarr;</span>
        </a>
      )}
    </div>
  );
}

export function LeadCaptureCard({
  chatSessionId,
  defaultMessage = "",
  onSuccess,
}: {
  chatSessionId?: string;
  defaultMessage?: string;
  onSuccess?: (email: string) => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [storeUrl, setStoreUrl] = useState("");
  const [budget, setBudget] = useState("$1,500 - $3,500");
  const [message, setMessage] = useState(defaultMessage);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(trimmedEmail)) {
      setError("Please provide a valid email address.");
      return;
    }
    setError(null);
    setIsSubmitting(true);

    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: trimmedEmail,
          storeUrl: storeUrl.trim(),
          projectBudget: budget,
          message: message.trim(),
          source: "website_ai_companion",
          channel: "website",
          metadata: {
            chatSessionId,
            submittedViaForm: true,
          },
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to submit lead");
      }

      setSubmitted(true);
      onSuccess?.(trimmedEmail);
    } catch (err: any) {
      setError(err.message || "Failed to submit. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="mt-2.5 p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs space-y-1.5">
        <div className="flex items-center gap-1.5 font-semibold text-emerald-400">
          <Check className="w-4 h-4 text-emerald-400" />
          <span>Inquiry Sent to Zakaria!</span>
        </div>
        <p className="text-[11px] text-zinc-300 leading-relaxed">
          Logged under <span className="font-mono text-emerald-300 font-semibold">[Website AI Companion]</span>. Zakaria will review your scope and reply to <span className="text-white font-medium">{email}</span> within 24 hours.
        </p>
      </div>
    );
  }

  return (
    <div className="mt-2.5 p-3.5 rounded-xl bg-[#0c0f1a] border border-[#f6602d]/35 text-zinc-200 text-xs shadow-[0_8px_30px_rgba(0,0,0,0.6)] space-y-2.5">
      <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
        <div className="flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-[#f6602d]" />
          <span className="font-semibold text-white text-xs">Direct Project Inquiry</span>
        </div>
        <span className="text-[9px] px-1.5 py-0.5 rounded bg-[#f6602d]/20 text-[#ff915e] font-mono border border-[#f6602d]/30 font-medium">
          Website AI Lead
        </span>
      </div>

      <form onSubmit={handleSubmit} className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] text-zinc-400 block mb-0.5">Your Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Alex Miller"
              className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/10 focus:border-[#f6602d] text-white text-xs placeholder-zinc-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="text-[10px] text-zinc-400 block mb-0.5">Email Address *</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="alex@brand.com"
              className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/10 focus:border-[#f6602d] text-white text-xs placeholder-zinc-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] text-zinc-400 block mb-0.5">Store / Brand URL</label>
            <input
              type="text"
              value={storeUrl}
              onChange={(e) => setStoreUrl(e.target.value)}
              placeholder="brandstore.com"
              className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/10 focus:border-[#f6602d] text-white text-xs placeholder-zinc-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="text-[10px] text-zinc-400 block mb-0.5">Estimated Budget</label>
            <select
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#141724] border border-white/10 focus:border-[#f6602d] text-white text-xs focus:outline-none"
            >
              <option value="Under $1,500">Under $1,500</option>
              <option value="$1,500 - $3,500">$1,500 - $3,500</option>
              <option value="$3,500 - $7,000">$3,500 - $7,000</option>
              <option value="$7,000+">$7,000+ (Full Custom Architecture)</option>
            </select>
          </div>
        </div>

        <div>
          <label className="text-[10px] text-zinc-400 block mb-0.5">Project Scope / Message</label>
          <textarea
            rows={2}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Tell Zakaria what you want to build or optimize..."
            className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/10 focus:border-[#f6602d] text-white text-xs placeholder-zinc-600 focus:outline-none resize-none"
          />
        </div>

        {error && <p className="text-[10px] text-rose-400">{error}</p>}

        <button
          type="submit"
          disabled={isSubmitting || !email}
          className="w-full py-1.5 px-3 rounded-lg bg-[#f6602d] hover:bg-[#fe743d] text-white font-medium text-xs flex items-center justify-center gap-1.5 disabled:opacity-40 transition-colors shadow-sm cursor-pointer"
        >
          {isSubmitting ? (
            <span>Sending to Zakaria...</span>
          ) : (
            <>
              <span>Send Project Inquiry</span>
              <Send className="w-3 h-3" />
            </>
          )}
        </button>
      </form>
    </div>
  );
}

export function AestheticBotEmblem({
  size = 26,
  animated = true,
  idPrefix = "bot",
  className = "",
}: {
  size?: number;
  animated?: boolean;
  idPrefix?: string;
  className?: string;
}) {
  return (
    <div
      className={`relative flex items-center justify-center select-none ${className}`}
      style={{ width: size, height: size }}
    >
      {animated ? (
        <motion.div
          animate={{ scale: [0.92, 1.25, 0.92], opacity: [0.4, 0.85, 0.4] }}
          transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
          className="absolute inset-[-4px] rounded-full bg-[#fe743d] blur-[9px] pointer-events-none"
        />
      ) : (
        <div className="absolute inset-[-2px] rounded-full bg-[#fe743d]/30 blur-xs pointer-events-none" />
      )}

      {animated && (
        <motion.div
          animate={{ rotate: [0, 180, 360], opacity: [0.25, 0.55, 0.25] }}
          transition={{
            rotate: { duration: 18, repeat: Infinity, ease: "linear" },
            opacity: { duration: 3.6, repeat: Infinity, ease: "easeInOut" },
          }}
          className="absolute inset-[-6px] pointer-events-none"
        >
          <div className="absolute top-1/2 left-0 right-0 h-[1px] bg-gradient-to-r from-transparent via-[#ffb088] to-transparent -translate-y-1/2" />
          <div className="absolute left-1/2 top-0 bottom-0 w-[1px] bg-gradient-to-b from-transparent via-[#ffb088] to-transparent -translate-x-1/2" />
        </motion.div>
      )}

      <motion.svg
        width={size}
        height={size}
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="relative z-10 drop-shadow-[0_0_10px_rgba(254,116,61,0.7)]"
        animate={animated ? { scale: [1, 1.06, 1] } : undefined}
        transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
      >
        <defs>
          <linearGradient id={`${idPrefix}-nova`} x1="2" y1="2" x2="26" y2="26" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="28%" stopColor="#ffb088" />
            <stop offset="58%" stopColor="#fe743d" />
            <stop offset="100%" stopColor="#cb3607" />
          </linearGradient>
          <linearGradient id={`${idPrefix}-light`} x1="14" y1="2" x2="26" y2="14" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
            <stop offset="50%" stopColor="#ffa070" stopOpacity="0.8" />
            <stop offset="100%" stopColor="#fe743d" stopOpacity="0.15" />
          </linearGradient>
          <linearGradient id={`${idPrefix}-dark`} x1="2" y1="14" x2="14" y2="26" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#7a1803" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#220500" stopOpacity="0.85" />
          </linearGradient>
          <linearGradient id={`${idPrefix}-spark`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#fe743d" />
          </linearGradient>
        </defs>

        <path
          d="M 14 2 C 14 8.8, 19.2 14, 26 14 C 19.2 14, 14 19.2, 14 26 C 14 19.2, 8.8 14, 2 14 C 8.8 14, 14 8.8, 14 2 Z"
          fill={`url(#${idPrefix}-nova)`}
        />
        <path d="M 14 2 C 14 8.8, 19.2 14, 26 14 L 14 14 Z" fill={`url(#${idPrefix}-light)`} />
        <path d="M 2 14 C 8.8 14, 14 19.2, 14 26 L 14 14 Z" fill={`url(#${idPrefix}-dark)`} />
        <line x1="14" y1="2" x2="14" y2="26" stroke="white" strokeWidth="0.4" strokeOpacity="0.35" />
        <line x1="2" y1="14" x2="26" y2="14" stroke="white" strokeWidth="0.4" strokeOpacity="0.35" />
        <circle cx="14" cy="14" r="1.6" fill="#ffffff" />
        <circle cx="14" cy="14" r="2.8" fill="#ffffff" fillOpacity="0.3" />
        <motion.path
          d="M 22.5 2.5 C 22.5 4, 23.8 5.5, 25.5 5.5 C 23.8 5.5, 22.5 7, 22.5 8.5 C 22.5 7, 21.2 5.5, 19.5 5.5 C 21.2 5.5, 22.5 4, 22.5 2.5 Z"
          fill={`url(#${idPrefix}-spark)`}
          animate={animated ? { opacity: [0.55, 1, 0.55] } : undefined}
          transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
        />
        <motion.path
          d="M 5.5 20.5 C 5.5 21.5, 6.5 22.5, 7.5 22.5 C 6.5 22.5, 5.5 23.5, 5.5 24.5 C 5.5 23.5, 4.5 22.5, 3.5 22.5 C 4.5 22.5, 5.5 21.5, 5.5 20.5 Z"
          fill="#ffb088"
          animate={animated ? { opacity: [1, 0.4, 1] } : undefined}
          transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut", delay: 0.4 }}
        />
      </motion.svg>
    </div>
  );
}
