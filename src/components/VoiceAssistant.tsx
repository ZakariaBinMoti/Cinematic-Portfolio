"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { usePathname } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  X,
  RotateCcw,
  ArrowUp,
  Headphones,
  MessageSquare,
  Copy,
  Check,
  Square,
  AlertCircle,
} from "lucide-react";
import RoamingCompanion from "./companion/RoamingCompanion";
import CompanionMascot from "./companion/CompanionMascot";
import LiveVoiceView from "./companion/LiveVoiceView";
import {
  AestheticBotEmblem,
  FormattedMessage,
  LeadCaptureCard,
  ProjectPreviewCard,
} from "./companion/ChatFormatting";
import { useSpeechEngine } from "./companion/useSpeechEngine";
import { ChatMessage } from "./companion/types";

const STORAGE_MESSAGES_KEY = "zakaria_ai_messages_v2";
const STORAGE_SESSION_KEY = "zakaria_ai_session_id_v1";
const LIVE_GREETING = "Hi! I am Zaki. Go ahead and ask me about Zakaria's work or projects.";

function createWelcomeMessage(reset = false): ChatMessage {
  return {
    id: reset ? `welcome-${Date.now()}` : "welcome",
    role: "assistant",
    text: reset
      ? "Conversation refreshed. Ask or talk about Zakaria's Shopify architecture, live projects, or hiring availability!"
      : "Hi! I am Zaki, Zakaria's AI Companion. Ask or speak to me about Zakaria's Shopify architecture, live projects, or hiring availability.",
    timestamp: new Date().toISOString(),
    suggestedFollowUps: [
      "Top Shopify projects? 🚀",
      "Tech stack & skills ⚡",
      "Inquire / Hire Zakaria ✉️",
    ],
  };
}

function getCurrentPageContext(pathname: string) {
  let activeSection: string | null = null;
  if (typeof window !== "undefined" && pathname === "/") {
    const viewportMid = window.scrollY + window.innerHeight * 0.45;
    for (const id of ["about", "projects", "skills", "experience", "contact"]) {
      const el = document.getElementById(id);
      if (el && viewportMid >= el.offsetTop && viewportMid < el.offsetTop + el.offsetHeight) {
        activeSection = id;
        break;
      }
    }
  }
  return { pathname, activeSection };
}

export default function VoiceAssistant() {
  const pathname = usePathname();
  const isAdmin = pathname.startsWith("/admin");

  const [isOpen, setIsOpen] = useState(false);
  const [isLiveCall, setIsLiveCall] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [companionDismissed, setCompanionDismissed] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [createWelcomeMessage()]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [chatSessionId, setChatSessionId] = useState<string>("");

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const dictationBaseRef = useRef("");
  const hasHydratedRef = useRef(false);

  const isLiveCallRef = useRef(isLiveCall);
  const isLoadingRef = useRef(isLoading);
  const messagesRef = useRef(messages);

  useEffect(() => {
    isLiveCallRef.current = isLiveCall;
  }, [isLiveCall]);

  useEffect(() => {
    isLoadingRef.current = isLoading;
  }, [isLoading]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // Hydrate persisted chat history & session ID from sessionStorage
  useEffect(() => {
    if (typeof window === "undefined") return;

    let sid = sessionStorage.getItem(STORAGE_SESSION_KEY);
    if (!sid) {
      sid = `zaki-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem(STORAGE_SESSION_KEY, sid);
    }
    setChatSessionId(sid);

    try {
      const savedRaw = sessionStorage.getItem(STORAGE_MESSAGES_KEY);
      if (savedRaw) {
        const parsed = JSON.parse(savedRaw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setMessages(parsed.map((m: ChatMessage) => ({ ...m, isStreaming: false })));
        }
      }
    } catch {
      // Ignore invalid stored history
    } finally {
      hasHydratedRef.current = true;
    }
  }, []);

  // Persist messages cleanly (exclude transient streaming flags)
  useEffect(() => {
    if (typeof window === "undefined" || !hasHydratedRef.current) return;
    try {
      const toStore = messages.slice(-30).map((m) => ({ ...m, isStreaming: false }));
      sessionStorage.setItem(STORAGE_MESSAGES_KEY, JSON.stringify(toStore));
    } catch {
      // Ignore quota errors
    }
  }, [messages]);

  const focusInput = useCallback(() => {
    if (typeof window !== "undefined" && !isLiveCallRef.current) {
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, []);

  useEffect(() => {
    if (isOpen && !isLiveCall) {
      focusInput();
    }
  }, [isOpen, isLiveCall, focusInput]);

  // Global Ctrl+K / Cmd+K shortcut (only outside /admin so AdminShell owns Ctrl+K in admin)
  useEffect(() => {
    if (isAdmin) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsOpen((prev) => {
          const next = !prev;
          if (next) focusInput();
          return next;
        });
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isAdmin, focusInput]);

  // Forward ref wrapper for live voice auto-turn callback
  const handleSendRef = useRef<(text?: string) => void>(() => {});

  const speech = useSpeechEngine({
    onLiveTurnComplete: (transcript) => {
      handleSendRef.current(transcript);
    },
    onDictationUpdate: (combined) => {
      setInput(combined);
    },
    onDictationSubmit: (combined) => {
      handleSendRef.current(combined);
    },
  });

  const scheduleLiveListening = useCallback(
    (delayMs = 320) => {
      setTimeout(() => {
        if (isLiveCallRef.current && !isLoadingRef.current) {
          speech.startListening(true, "");
        }
      }, delayMs);
    },
    [speech]
  );

  const handleSendMessage = useCallback(
    async (textToSend?: string) => {
      const query = (textToSend ?? input).trim();
      if (!query || isLoadingRef.current) return;

      if (chatAbortRef.current) {
        chatAbortRef.current.abort();
      }
      const controller = new AbortController();
      chatAbortRef.current = controller;

      speech.unlockAudio();
      speech.stopSpeaking();
      speech.stopListening();
      speech.clearTranscriptBuffers();
      dictationBaseRef.current = "";
      setInput("");
      focusInput();

      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: "user",
        text: query,
        timestamp: new Date().toISOString(),
      };

      const aiMsgId = `a-${Date.now() + 1}`;
      const historyPayload = messagesRef.current.slice(-8).map((m) => ({
        role: m.role,
        text: m.text,
      }));

      setMessages((prev) => [...prev, userMsg]);
      setIsLoading(true);
      isLoadingRef.current = true;

      let finalReply = "";
      let messageInserted = false;

      try {
        const res = await fetch("/api/ai/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            message: query,
            history: historyPayload,
            sessionId: chatSessionId,
            pageContext: getCurrentPageContext(pathname),
            stream: true,
          }),
        });

        if (!res.ok || !res.body) {
          throw new Error(`Chat HTTP ${res.status}`);
        }

        const contentType = res.headers.get("content-type") || "";
        if (!contentType.includes("text/event-stream")) {
          const data = await res.json();
          finalReply =
            data.reply ||
            "I am here to help you learn about Zakaria's Shopify work and experience.";
          setMessages((prev) => [
            ...prev,
            {
              id: aiMsgId,
              role: "assistant",
              text: finalReply,
              timestamp: new Date().toISOString(),
              relatedProjects: data.relatedProjects || [],
              suggestedFollowUps: data.suggestedFollowUps || [],
              showLeadForm: Boolean(data.showLeadForm),
              leadCaptured: Boolean(data.leadCaptured),
              leadData: data.leadData,
            },
          ]);
        } else {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let sseBuffer = "";

          const handleSseBlock = (block: string) => {
            const dataLines = block
              .split("\n")
              .filter((l) => l.startsWith("data:"))
              .map((l) => l.slice(5).trim());
            if (dataLines.length === 0) return;

            try {
              const payload = JSON.parse(dataLines.join("\n"));

              if (payload.type === "delta" && payload.text) {
                finalReply += payload.text;

                if (!messageInserted) {
                  messageInserted = true;
                  setIsLoading(false);
                  isLoadingRef.current = false;
                  setMessages((prev) => [
                    ...prev,
                    {
                      id: aiMsgId,
                      role: "assistant",
                      text: finalReply,
                      timestamp: new Date().toISOString(),
                      isStreaming: true,
                    },
                  ]);
                } else {
                  const snapshotText = finalReply;
                  setMessages((prev) =>
                    prev.map((m) => (m.id === aiMsgId ? { ...m, text: snapshotText } : m))
                  );
                }
              } else if (payload.type === "done") {
                const resolvedText = (payload.reply || finalReply).trim();
                finalReply = resolvedText;

                const finalMsg: ChatMessage = {
                  id: aiMsgId,
                  role: "assistant",
                  text: resolvedText,
                  timestamp: new Date().toISOString(),
                  isStreaming: false,
                  relatedProjects: payload.relatedProjects || [],
                  suggestedFollowUps: payload.suggestedFollowUps || [],
                  showLeadForm: Boolean(payload.showLeadForm),
                  leadCaptured: Boolean(payload.leadCaptured),
                  leadData: payload.leadData,
                };

                if (!messageInserted) {
                  messageInserted = true;
                  setMessages((prev) => [...prev, finalMsg]);
                } else {
                  setMessages((prev) =>
                    prev.map((m) => (m.id === aiMsgId ? finalMsg : m))
                  );
                }
              }
            } catch {
              // Ignore malformed SSE chunk
            }
          };

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            sseBuffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
            const blocks = sseBuffer.split("\n\n");
            sseBuffer = blocks.pop() || "";
            for (const block of blocks) {
              handleSseBlock(block);
            }
          }
          if (sseBuffer.trim()) {
            handleSseBlock(sseBuffer);
          }
        }

        if (finalReply) {
          speech.speakText(finalReply, aiMsgId, () => {
            if (isLiveCallRef.current) {
              scheduleLiveListening(320);
            }
          });
        } else if (isLiveCallRef.current) {
          scheduleLiveListening(250);
        }
      } catch (err: any) {
        if (err?.name === "AbortError") return;
        console.error("Chat error:", err);

        const fallbackErrorText =
          "I encountered a brief connection delay. Please try again or reach Zakaria directly at zakaria.binmoti@gmail.com.";
        setMessages((prev) => {
          const exists = prev.some((m) => m.id === aiMsgId);
          if (exists) {
            return prev.map((m) =>
              m.id === aiMsgId ? { ...m, text: fallbackErrorText, isStreaming: false } : m
            );
          }
          return [
            ...prev,
            {
              id: aiMsgId,
              role: "assistant",
              text: fallbackErrorText,
              timestamp: new Date().toISOString(),
            },
          ];
        });

        if (isLiveCallRef.current) {
          scheduleLiveListening(600);
        }
      } finally {
        setIsLoading(false);
        isLoadingRef.current = false;
        chatAbortRef.current = null;
        focusInput();
      }
    },
    [input, chatSessionId, pathname, speech, focusInput, scheduleLiveListening]
  );

  useEffect(() => {
    handleSendRef.current = handleSendMessage;
  }, [handleSendMessage]);

  // Auto scroll on new messages / streaming updates
  useEffect(() => {
    if (isOpen && !isLiveCall) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isLoading, isOpen, isLiveCall]);

  // Text-chat dictation toggle (populates input cleanly without premature auto-submit)
  const handleToggleDictation = () => {
    if (speech.isListening) {
      if (speech.sttEngine === "cloud") {
        speech.finishListeningAndSubmit(false);
      } else {
        speech.stopListening();
      }
      focusInput();
    } else {
      dictationBaseRef.current = input.trim();
      speech.startListening(false, dictationBaseRef.current);
    }
  };

  const handleToggleLiveCall = async () => {
    speech.unlockAudio();
    speech.stopSpeaking();
    speech.stopListening();

    if (isLiveCall) {
      setIsLiveCall(false);
      isLiveCallRef.current = false;
      focusInput();
      return;
    }

    setIsLiveCall(true);
    isLiveCallRef.current = true;
    setIsOpen(true);

    // Request mic permission synchronously inside click gesture
    await speech.requestMicStream();

    if (speech.voiceEnabled) {
      speech.speakText(LIVE_GREETING, undefined, () => {
        scheduleLiveListening(300);
      });
    } else {
      scheduleLiveListening(150);
    }
  };

  const handleChipClick = (chip: string) => {
    if (chip.includes("Resume")) {
      window.open("/Zakaria_Bin_Moti_Resume.pdf", "_blank", "noopener,noreferrer");
      return;
    }

    if (chip.includes("case studies")) {
      handleSendMessage("Show me Zakaria's featured case studies");
      return;
    }

    if (chip.includes("Inquire") || chip.includes("Hire")) {
      const lastMsg = messages[messages.length - 1];
      if (lastMsg?.role === "assistant" && lastMsg.showLeadForm && !lastMsg.leadCaptured) {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `inquiry-${Date.now()}`,
          role: "assistant",
          text: "I'd love to connect you with Zakaria! Share your details below, or just tell me your name, email, and project goals right in chat.",
          timestamp: new Date().toISOString(),
          showLeadForm: true,
          suggestedFollowUps: [
            "Top Shopify projects? 🚀",
            "Tech stack & skills ⚡",
            "Download Resume (PDF) 📄",
          ],
        },
      ]);
      return;
    }

    handleSendMessage(chip);
    focusInput();
  };

  const handleCopyMessage = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {}
  };

  const handleClearHistory = () => {
    if (chatAbortRef.current) {
      chatAbortRef.current.abort();
      chatAbortRef.current = null;
    }
    setIsLoading(false);
    isLoadingRef.current = false;
    speech.stopSpeaking();
    speech.stopListening();
    speech.clearTranscriptBuffers();
    setMessages([createWelcomeMessage(true)]);
    focusInput();
  };

  if (isAdmin) return null;

  const quickPrompts = [
    "Top Shopify projects? 🚀",
    "Inquire / Hire Zakaria ✉️",
    "Tech stack & skills ⚡",
    "Tell me about Josh Coppins 🏍️",
  ];

  const latestAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  const activeChips =
    latestAssistant?.suggestedFollowUps && latestAssistant.suggestedFollowUps.length > 0
      ? latestAssistant.suggestedFollowUps
      : quickPrompts;

  return (
    <>
      <RoamingCompanion
        onOpenChat={() => {
          setIsOpen(true);
          focusInput();
        }}
        isChatOpen={isOpen}
        onDismissStateChange={setCompanionDismissed}
      />

      {/* Floating Launcher (Visible when roaming companion is dismissed) */}
      <div className="fixed bottom-6 right-6 z-50 pointer-events-auto">
        <AnimatePresence>
          {!isOpen && companionDismissed && (
            <motion.div
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0, opacity: 0 }}
              className="relative group"
            >
              <div className="absolute right-full mr-3 top-1/2 -translate-y-1/2 pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-200">
                <div className="bg-[#0c0e17] text-white text-xs px-3 py-1.5 rounded-lg border border-white/10 shadow-xl whitespace-nowrap flex items-center gap-2 font-medium">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#f6602d]" />
                  <span>Ask Zakaria&apos;s AI</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setCompanionDismissed(false);
                      window.dispatchEvent(new CustomEvent("summon-companion"));
                    }}
                    className="pointer-events-auto ml-1 px-1.5 py-0.5 rounded bg-white/[0.08] hover:bg-[#f6602d]/20 text-zinc-300 hover:text-[#ff9e6c] text-[10px] flex items-center gap-1 transition-colors"
                    title="Bring Zaki back to screen"
                  >
                    <span>Summon Zaki 🤖</span>
                  </button>
                </div>
              </div>

              <motion.button
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.92 }}
                onClick={() => {
                  setIsOpen(true);
                  focusInput();
                }}
                className="relative w-13 h-13 sm:w-14 sm:h-14 rounded-full p-[1.5px] flex items-center justify-center group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#fe743d] transition-transform duration-200"
                aria-label="Open AI Assistant"
              >
                <div className="absolute inset-0 rounded-full overflow-hidden pointer-events-none">
                  <motion.div
                    animate={{ rotate: 360 }}
                    transition={{ duration: 8, repeat: Infinity, ease: "linear" }}
                    className="w-full h-full rounded-full bg-[conic-gradient(from_0deg,transparent_0deg,transparent_200deg,rgba(246,96,45,0.25)_260deg,rgba(255,160,118,0.95)_360deg)]"
                  />
                </div>
                <div className="relative w-full h-full rounded-full bg-gradient-to-b from-[#141724] to-[#07090f] border border-white/[0.12] group-hover:border-[#fe743d]/60 flex items-center justify-center overflow-hidden shadow-[0_12px_36px_rgba(0,0,0,0.85),0_0_22px_rgba(246,96,45,0.22)] group-hover:shadow-[0_16px_45px_rgba(0,0,0,0.95),0_0_34px_rgba(246,96,45,0.45)] transition-all duration-300">
                  <div className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/[0.12] to-transparent rounded-t-full pointer-events-none" />
                  <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(246,96,45,0.26)_0%,transparent_70%)] opacity-80 group-hover:opacity-100 transition-opacity" />
                  <AestheticBotEmblem size={26} idPrefix="launcher" />
                </div>
                <motion.div
                  animate={{ rotate: 360 }}
                  transition={{ duration: 6.5, repeat: Infinity, ease: "linear" }}
                  className="absolute inset-0 pointer-events-none"
                >
                  <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2">
                    <span className="relative flex h-2.5 w-2.5 items-center justify-center">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#ff915e] opacity-75" />
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-gradient-to-r from-[#ffe4d6] via-[#fe743d] to-[#f6602d] shadow-[0_0_8px_#fe743d,0_0_2px_#ffffff]" />
                    </span>
                  </div>
                </motion.div>
              </motion.button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Chat & Voice Dialog */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="fixed bottom-6 right-4 sm:right-6 z-50 w-[380px] sm:w-[410px] max-w-[94vw] h-[580px] max-h-[86vh] flex flex-col rounded-2xl bg-[#090b11] border border-white/[0.09] shadow-[0_24px_70px_rgba(0,0,0,0.92)] overflow-hidden"
          >
            <div
              aria-hidden="true"
              className="absolute top-0 inset-x-6 h-[1px] bg-gradient-to-r from-transparent via-[#f6602d]/70 to-transparent"
            />

            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.08] bg-[#0c0e17]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="relative w-8 h-8 rounded-full border border-white/15 shrink-0 bg-[#0c0e17] flex items-center justify-center overflow-hidden shadow-inner">
                  <div className="absolute inset-0 bg-gradient-to-tr from-[#f6602d]/25 to-transparent" />
                  <div className="scale-75 translate-y-0.5">
                    <CompanionMascot size={26} action="idle" />
                  </div>
                  <span className="absolute bottom-0.5 right-0.5 w-2 h-2 rounded-full bg-[#f6602d] border border-[#090b11]" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-xs sm:text-sm font-semibold text-white tracking-tight truncate">
                      Zaki
                    </h3>
                    <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-[#f6602d]/20 text-[#ff915e] font-mono border border-[#f6602d]/30 font-medium leading-none">
                      AI Companion
                    </span>
                  </div>
                  <p className="text-[10px] text-zinc-400 font-light truncate mt-0.5">
                    {isLiveCall ? "Live Voice Companion" : "Zakaria's AI Assistant"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0 text-zinc-400">
                <button
                  type="button"
                  onClick={handleToggleLiveCall}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-all ${
                    isLiveCall
                      ? "bg-[#f6602d] text-white hover:bg-[#fe743d] shadow-[0_0_12px_rgba(246,96,45,0.4)]"
                      : "bg-white/[0.06] hover:bg-[#f6602d]/15 text-zinc-300 hover:text-[#ff915e] border border-white/10 hover:border-[#f6602d]/40"
                  }`}
                  title={isLiveCall ? "Switch to Text Chat" : "Switch to Live Voice Mode"}
                  aria-label="Toggle Live Voice Mode"
                >
                  {isLiveCall ? (
                    <>
                      <MessageSquare className="w-3 h-3" />
                      <span>Chat</span>
                    </>
                  ) : (
                    <>
                      <Headphones className="w-3 h-3 text-[#f6602d]" />
                      <span>Live</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (speech.isSpeaking) speech.stopSpeaking();
                    speech.setVoiceEnabled(!speech.voiceEnabled);
                  }}
                  className={`p-1.5 rounded-lg transition-colors ${
                    speech.voiceEnabled
                      ? "text-zinc-300 hover:bg-white/[0.08]"
                      : "text-zinc-600 hover:bg-white/[0.04]"
                  }`}
                  title={speech.voiceEnabled ? "Mute audio output" : "Enable audio output"}
                  aria-label="Toggle speech audio"
                >
                  {speech.voiceEnabled ? (
                    <Volume2 className="w-3.5 h-3.5" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleClearHistory}
                  className="p-1.5 rounded-lg hover:bg-white/[0.08] text-zinc-400 hover:text-white transition-colors"
                  title="Clear conversation"
                  aria-label="Clear chat"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (chatAbortRef.current) {
                      chatAbortRef.current.abort();
                      chatAbortRef.current = null;
                    }
                    setIsLoading(false);
                    isLoadingRef.current = false;
                    speech.stopSpeaking();
                    speech.stopListening();
                    setIsLiveCall(false);
                    isLiveCallRef.current = false;
                    setIsOpen(false);
                  }}
                  className="p-1.5 rounded-lg hover:bg-white/[0.08] text-zinc-400 hover:text-white transition-colors ml-0.5"
                  aria-label="Close Assistant"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {isLiveCall ? (
              <LiveVoiceView
                isPreparingSpeech={speech.isPreparingSpeech}
                kokoroProgress={speech.kokoroProgress}
                isSpeaking={speech.isSpeaking}
                isLoading={isLoading}
                isListening={speech.isListening}
                isTranscribing={speech.isTranscribing}
                sttEngine={speech.sttEngine}
                liveTranscript={speech.liveTranscript}
                audioVolume={speech.audioVolume}
                micError={speech.micError}
                ttsMode={speech.ttsMode}
                onToggleTtsMode={() =>
                  speech.setTtsMode((prev) =>
                    prev === "neural"
                      ? "kokoro"
                      : prev === "kokoro"
                      ? "browser"
                      : "neural"
                  )
                }
                latestAssistantMessage={latestAssistant}
                onOrbClick={() => {
                  speech.unlockAudio();
                  if (speech.isSpeaking || speech.isPreparingSpeech) {
                    speech.stopSpeaking();
                    scheduleLiveListening(220);
                  } else if (speech.isListening) {
                    if (speech.sttEngine === "cloud") {
                      speech.finishListeningAndSubmit(true);
                    } else {
                      const text = speech.getCurrentTranscript();
                      speech.stopListening();
                      if (text) handleSendMessage(text);
                    }
                  } else {
                    speech.startListening(true, "");
                  }
                }}
                onSendNow={() => {
                  if (speech.sttEngine === "cloud") {
                    speech.finishListeningAndSubmit(true);
                  } else {
                    const text = speech.getCurrentTranscript();
                    speech.stopListening();
                    if (text) handleSendMessage(text);
                  }
                }}
                onToggleListening={() => {
                  if (speech.isListening) {
                    if (speech.sttEngine === "cloud") {
                      speech.finishListeningAndSubmit(true);
                    } else {
                      const text = speech.getCurrentTranscript();
                      speech.stopListening();
                      if (text) handleSendMessage(text);
                    }
                  } else {
                    speech.startListening(true, "");
                  }
                }}
                onSwitchToTextChat={handleToggleLiveCall}
                onEndCall={() => {
                  if (chatAbortRef.current) {
                    chatAbortRef.current.abort();
                    chatAbortRef.current = null;
                  }
                  setIsLoading(false);
                  isLoadingRef.current = false;
                  speech.stopSpeaking();
                  speech.stopListening();
                  setIsLiveCall(false);
                  isLiveCallRef.current = false;
                  setIsOpen(false);
                }}
              />
            ) : (
              <>
                {/* Messages List */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3.5 text-xs sm:text-sm">
                  {messages.map((msg) => {
                    const isUser = msg.role === "user";
                    const isThisPreparing = speech.speakingMessageId === msg.id && speech.isPreparingSpeech;
                    const isThisSpeaking = speech.speakingMessageId === msg.id && speech.isSpeaking;

                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
                      >
                        <div
                          className={`max-w-[88%] rounded-2xl px-4 py-2.5 leading-relaxed break-words [overflow-wrap:anywhere] overflow-hidden ${
                            isUser
                              ? "bg-[#f6602d] text-white rounded-br-xs shadow-sm font-normal"
                              : "bg-[#131622] border border-white/[0.07] text-zinc-200 rounded-bl-xs"
                          }`}
                        >
                          {isUser ? (
                            <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                              {msg.text}
                            </p>
                          ) : (
                            <FormattedMessage text={msg.text} isStreaming={msg.isStreaming} />
                          )}
                        </div>

                        {!isUser && msg.leadCaptured && (
                          <div className="w-[96%] sm:w-[94%] mt-2 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs space-y-1">
                            <div className="flex items-center gap-1.5 font-semibold text-emerald-400">
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Project Inquiry Recorded &amp; Sent to Zakaria!</span>
                            </div>
                            <p className="text-[11px] text-zinc-300 leading-relaxed">
                              Logged under{" "}
                              <span className="font-mono text-emerald-300 font-semibold">
                                [Website AI Companion]
                              </span>
                              . Zakaria has received your details and will reply within 24 hours.
                            </p>
                          </div>
                        )}

                        {!isUser && !msg.leadCaptured && msg.showLeadForm && (
                          <div className="w-[96%] sm:w-[94%]">
                            <LeadCaptureCard
                              chatSessionId={chatSessionId}
                              onSuccess={() => {
                                setMessages((prev) =>
                                  prev.map((m) =>
                                    m.id === msg.id
                                      ? { ...m, leadCaptured: true, showLeadForm: false }
                                      : m
                                  )
                                );
                              }}
                            />
                          </div>
                        )}

                        {!isUser &&
                          !msg.showLeadForm &&
                          !msg.leadCaptured &&
                          msg.relatedProjects &&
                          msg.relatedProjects.length > 0 && (
                            <div className="w-[96%] sm:w-[94%] space-y-2 mt-1.5">
                              {msg.relatedProjects.map((p, pIdx) => (
                                <ProjectPreviewCard key={pIdx} project={p} />
                              ))}
                            </div>
                          )}

                        {!isUser && !msg.isStreaming && (
                          <div className="flex items-center gap-3 mt-1.5 ml-1 text-[11px] text-zinc-500">
                            {speech.voiceEnabled && (
                              <>
                                {isThisSpeaking ? (
                                  <button
                                    type="button"
                                    onClick={speech.stopSpeaking}
                                    className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#f6602d]/15 text-[#fe743d] border border-[#f6602d]/35 text-[11px] font-medium hover:bg-[#f6602d]/25 transition-all"
                                    title="Stop voice narration"
                                  >
                                    <div className="flex items-center gap-0.5">
                                      <span className="w-0.5 h-2.5 bg-[#fe743d] rounded-full animate-bounce [animation-delay:0ms]" />
                                      <span className="w-0.5 h-3.5 bg-[#fe743d] rounded-full animate-bounce [animation-delay:150ms]" />
                                      <span className="w-0.5 h-2 bg-[#fe743d] rounded-full animate-bounce [animation-delay:300ms]" />
                                    </div>
                                    <span>Stop</span>
                                    <Square className="w-2.5 h-2.5 fill-current ml-0.5" />
                                  </button>
                                ) : isThisPreparing ? (
                                  <button
                                    type="button"
                                    onClick={speech.stopSpeaking}
                                    className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/30 text-[11px] font-medium hover:bg-amber-500/20 transition-all"
                                    title="Cancel voice loading"
                                  >
                                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-ping" />
                                    <span>
                                      {speech.kokoroProgress !== null
                                        ? `Loading Free HD Voice (${speech.kokoroProgress}%)...`
                                        : "Starting voice..."}
                                    </span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      speech.unlockAudio();
                                      speech.speakText(msg.text, msg.id);
                                    }}
                                    className="flex items-center gap-1 hover:text-[#fe743d] transition-colors"
                                    title="Listen to response"
                                  >
                                    <Volume2 className="w-3 h-3" />
                                    <span>Listen</span>
                                  </button>
                                )}
                              </>
                            )}

                            <button
                              type="button"
                              onClick={() => handleCopyMessage(msg.id, msg.text)}
                              className="flex items-center gap-1 hover:text-zinc-300 transition-colors"
                              title="Copy answer"
                            >
                              {copiedId === msg.id ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-400" />
                                  <span className="text-emerald-400">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {isLoading && (
                    <div className="flex items-center gap-2 text-zinc-400 text-xs py-2 px-3 rounded-xl bg-white/[0.03] w-fit border border-white/[0.06]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#f6602d] animate-ping" />
                      <span>Thinking...</span>
                    </div>
                  )}

                  <div ref={messagesEndRef} />
                </div>

                {/* Mic Error Alert in Text Chat */}
                {speech.micError && (
                  <div className="px-3.5 py-2 bg-rose-500/10 border-t border-rose-500/25 text-[11px] text-rose-300 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
                      <span className="truncate">{speech.micError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => speech.setMicError(null)}
                      className="text-rose-400 hover:text-white shrink-0"
                      aria-label="Dismiss error"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Contextual Action Chips */}
                <div className="px-3 py-2 flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden border-t border-white/[0.06] bg-[#0c0e17] shrink-0">
                  {activeChips.map((chip, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleChipClick(chip)}
                      className="text-[11px] whitespace-nowrap px-3 py-1 rounded-full bg-white/[0.04] hover:bg-[#f6602d]/15 border border-white/[0.08] hover:border-[#f6602d]/40 text-zinc-300 hover:text-[#ff915e] transition-all shrink-0 cursor-pointer flex items-center gap-1 font-medium"
                    >
                      <span>{chip}</span>
                    </button>
                  ))}
                </div>

                {/* Speech Dictation Status Bar (Lets user review & edit or send immediately) */}
                {(speech.isListening || speech.isTranscribing) && (
                  <div className="px-3.5 py-2 bg-[#f6602d]/10 border-t border-[#f6602d]/25 text-xs text-[#fe743d] flex items-center justify-between">
                    <div className="flex items-center gap-2 truncate pr-2">
                      <span className="w-2 h-2 rounded-full bg-[#f6602d] animate-ping shrink-0" />
                      <span className="truncate text-[11px]">
                        {speech.isTranscribing
                          ? "Transcribing voice..."
                          : speech.liveTranscript
                          ? `"${speech.liveTranscript}"`
                          : speech.sttEngine === "cloud"
                          ? "Recording... tap mic to finish or Send Now"
                          : "Dictating... speak clearly"}
                      </span>
                    </div>
                    {!speech.isTranscribing && (
                      <button
                        type="button"
                        onClick={() => {
                          if (speech.sttEngine === "cloud") {
                            speech.finishListeningAndSubmit(true);
                          } else {
                            speech.stopListening();
                            if (input.trim()) handleSendMessage(input);
                          }
                        }}
                        className="text-[11px] font-semibold underline hover:text-white shrink-0 ml-2"
                      >
                        Send Now
                      </button>
                    )}
                  </div>
                )}

                {/* Input Bar */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendMessage();
                  }}
                  className="p-2.5 border-t border-white/[0.08] bg-[#0c0e17] flex items-center gap-1.5"
                >
                  <input
                    ref={inputRef}
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={
                      speech.isListening
                        ? "Dictating... pause or tap Send"
                        : "Ask projects, stack, hire... (Ctrl+K)"
                    }
                    className="flex-1 bg-white/[0.04] border border-white/[0.08] focus:border-[#f6602d]/60 rounded-xl px-3.5 py-2 text-xs sm:text-sm text-white placeholder-zinc-500 focus:outline-none transition-colors"
                  />

                  <button
                    type="button"
                    onClick={handleToggleDictation}
                    disabled={!speech.speechSupported}
                    className={`p-2 rounded-xl transition-all shrink-0 ${
                      speech.isListening
                        ? "bg-[#f6602d] text-white shadow-[0_0_15px_rgba(246,96,45,0.6)] animate-pulse"
                        : speech.speechSupported
                        ? "bg-white/[0.05] hover:bg-white/[0.1] text-zinc-400 hover:text-white border border-white/[0.08]"
                        : "bg-white/[0.02] text-zinc-700 cursor-not-allowed"
                    }`}
                    title={
                      speech.speechSupported
                        ? speech.isListening
                          ? "Stop voice dictation"
                          : "Voice dictation (populates input box)"
                        : "Speech recognition not supported in this browser"
                    }
                    aria-label="Voice dictation"
                  >
                    {speech.isListening ? (
                      <MicOff className="w-4 h-4" />
                    ) : (
                      <Mic className="w-4 h-4" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleLiveCall}
                    className="p-2 rounded-xl bg-white/[0.05] hover:bg-[#f6602d]/15 text-zinc-400 hover:text-[#fe743d] border border-white/[0.08] hover:border-[#f6602d]/30 transition-all shrink-0"
                    title="Start Live Voice Mode"
                    aria-label="Start Live Voice Mode"
                  >
                    <Headphones className="w-4 h-4" />
                  </button>

                  <button
                    type="submit"
                    disabled={!input.trim() || isLoading}
                    className="p-2 rounded-xl bg-[#f6602d] hover:bg-[#fe743d] text-white disabled:opacity-30 disabled:cursor-not-allowed transition-all shadow-sm shrink-0"
                    title="Send message"
                    aria-label="Send message"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                </form>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
