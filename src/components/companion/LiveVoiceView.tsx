"use client";

import { motion } from "framer-motion";
import { AlertCircle, MessageSquare, Mic, PhoneOff, Sparkles } from "lucide-react";
import { ChatMessage, TtsEngineMode } from "./types";

interface LiveVoiceViewProps {
  isPreparingSpeech: boolean;
  kokoroProgress: number | null;
  isSpeaking: boolean;
  isLoading: boolean;
  isListening: boolean;
  isTranscribing: boolean;
  sttEngine: "browser" | "cloud";
  liveTranscript: string;
  audioVolume: number;
  micError: string | null;
  ttsMode: TtsEngineMode;
  onToggleTtsMode: () => void;
  latestAssistantMessage?: ChatMessage;
  onOrbClick: () => void;
  onSendNow: () => void;
  onToggleListening: () => void;
  onSwitchToTextChat: () => void;
  onEndCall: () => void;
}

export default function LiveVoiceView({
  isPreparingSpeech,
  kokoroProgress,
  isSpeaking,
  isLoading,
  isListening,
  isTranscribing,
  sttEngine,
  liveTranscript,
  audioVolume,
  micError,
  ttsMode,
  onToggleTtsMode,
  latestAssistantMessage,
  onOrbClick,
  onSendNow,
  onToggleListening,
  onSwitchToTextChat,
  onEndCall,
}: LiveVoiceViewProps) {
  const assistantStreamingText =
    latestAssistantMessage?.isStreaming && latestAssistantMessage.text
      ? latestAssistantMessage.text
      : null;

  return (
    <div className="flex-1 flex flex-col items-center justify-between p-5 sm:p-6 text-center bg-[#090b11]">
      {/* Top Status Row + Voice Engine Switch */}
      <div className="w-full flex items-center justify-between gap-2">
        <div className="py-1 px-3 rounded-full bg-white/[0.04] border border-white/[0.08] text-[11px] text-zinc-300 flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isSpeaking
                ? "bg-[#fe743d] animate-ping"
                : isPreparingSpeech || isTranscribing || isLoading
                ? "bg-amber-400 animate-pulse"
                : isListening
                ? "bg-[#f6602d] animate-ping"
                : "bg-zinc-600"
            }`}
          />
          <span className="truncate">
            {isSpeaking
              ? "Zaki is speaking..."
              : kokoroProgress !== null
              ? `Loading Free HD Voice (${kokoroProgress}%)...`
              : isPreparingSpeech
              ? "Preparing voice..."
              : isTranscribing
              ? "Transcribing speech..."
              : isLoading
              ? "Thinking..."
              : isListening
              ? liveTranscript
                ? "Hearing you..."
                : sttEngine === "cloud"
                ? "Listening (Cloud Mic)..."
                : "Listening to your voice..."
              : "Tap circle to talk"}
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleTtsMode}
          className="px-2.5 py-1 rounded-full bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[10px] text-zinc-300 flex items-center gap-1 shrink-0 transition-colors"
          title="Switch between standard Browser Voice (unlimited) and HD AI Voice"
        >
          <Sparkles className="w-2.5 h-2.5 text-[#fe743d]" />
          <span>
            {ttsMode === "neural"
              ? "HD Cloud"
              : ttsMode === "kokoro"
              ? "HD Local (Free)"
              : "Browser Voice"}
          </span>
        </button>
      </div>

      {/* Mic / Browser Error Banner */}
      {micError && (
        <div className="w-full mt-2 px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-[11px] flex items-center gap-2 text-left">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
          <span className="leading-snug">{micError}</span>
        </div>
      )}

      {/* Reactive Terracotta Sound Orb */}
      <div className="relative my-auto flex items-center justify-center py-4">
        <motion.div
          animate={{
            scale: isSpeaking
              ? [1, 1.24, 1]
              : isListening
              ? 1 + audioVolume / 160
              : [1, 1.04, 1],
            opacity: isSpeaking || isListening ? 0.38 : 0.14,
          }}
          transition={{
            repeat: isSpeaking || !isListening ? Infinity : 0,
            duration: isSpeaking ? 1.4 : 2.5,
            ease: "easeInOut",
          }}
          className="absolute w-44 h-44 rounded-full bg-[#f6602d] blur-2xl pointer-events-none"
        />

        {isListening && (
          <motion.div
            animate={{ scale: [1, 1.2, 1], opacity: [0.22, 0.5, 0.22] }}
            transition={{ repeat: Infinity, duration: 1.7 }}
            className="absolute w-36 h-36 rounded-full border border-[#f6602d]/40 pointer-events-none"
          />
        )}

        <button
          type="button"
          onClick={onOrbClick}
          disabled={isTranscribing}
          className={`relative w-28 h-28 rounded-full flex flex-col items-center justify-center shadow-xl transition-all duration-200 cursor-pointer disabled:opacity-70 ${
            isSpeaking
              ? "bg-gradient-to-tr from-[#5a1f28] via-[#f6602d] to-[#fe743d] text-white shadow-[0_0_40px_rgba(246,96,45,0.5)] scale-105"
              : isListening
              ? "bg-gradient-to-tr from-[#5a1f28] to-[#f6602d] text-white shadow-[0_0_40px_rgba(246,96,45,0.45)] scale-105"
              : "bg-white/[0.04] hover:bg-white/[0.08] border border-white/15 text-zinc-300 hover:scale-105"
          }`}
          title={
            isSpeaking || isPreparingSpeech
              ? "Tap to interrupt Zaki"
              : isListening
              ? "Tap to send now"
              : "Tap to speak"
          }
        >
          {isSpeaking ? (
            <div className="flex flex-col items-center gap-1.5">
              <div className="flex items-center gap-1">
                <span className="w-1 h-5 bg-white rounded-full animate-bounce [animation-delay:0ms]" />
                <span className="w-1 h-8 bg-white rounded-full animate-bounce [animation-delay:150ms]" />
                <span className="w-1 h-4 bg-white rounded-full animate-bounce [animation-delay:300ms]" />
                <span className="w-1 h-6 bg-white rounded-full animate-bounce [animation-delay:450ms]" />
              </div>
              <span className="text-[9px] uppercase font-mono tracking-wider opacity-85">
                Tap to interrupt
              </span>
            </div>
          ) : isPreparingSpeech ? (
            <div className="flex flex-col items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-amber-300 animate-ping" />
              <span className="text-[9px] uppercase font-mono tracking-wider opacity-90">
                {kokoroProgress !== null ? `${kokoroProgress}%` : "Starting voice"}
              </span>
            </div>
          ) : isTranscribing ? (
            <div className="flex flex-col items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-amber-300 animate-ping" />
              <span className="text-[9px] uppercase font-mono tracking-wider opacity-90">
                Processing
              </span>
            </div>
          ) : isListening ? (
            <div className="flex flex-col items-center gap-1">
              <Mic className="w-7 h-7 animate-pulse text-white" />
              <span className="text-[9px] uppercase font-mono tracking-wider opacity-90">
                {audioVolume > 13 ? "Hearing You" : "Listening"}
              </span>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1">
              <Mic className="w-7 h-7 opacity-60" />
              <span className="text-[9px] uppercase font-mono tracking-wider opacity-60">
                Tap to talk
              </span>
            </div>
          )}
        </button>
      </div>

      {/* Live Subtitles Box */}
      <div className="w-full min-h-[80px] max-h-[120px] overflow-y-auto px-4 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06] text-xs text-zinc-200">
        {isTranscribing ? (
          <div className="flex items-center justify-center gap-2 text-amber-300 py-3">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
            <span className="italic font-medium">Transcribing your voice...</span>
          </div>
        ) : liveTranscript && !isSpeaking && !isLoading ? (
          <p className="text-[#fe743d] font-mono text-left break-words [overflow-wrap:anywhere]">
            <span className="font-bold mr-1 text-[#f6602d]">You:</span>
            &quot;{liveTranscript}&quot;
          </p>
        ) : assistantStreamingText ? (
          <p className="text-zinc-300 text-left leading-relaxed break-words [overflow-wrap:anywhere]">
            <span className="font-semibold mr-1 text-[#fe743d]">Zaki:</span>
            &quot;{assistantStreamingText}&quot;
          </p>
        ) : isLoading ? (
          <div className="flex items-center justify-center gap-2 text-zinc-300 py-3">
            <span className="w-2 h-2 rounded-full bg-[#f6602d] animate-ping" />
            <span className="italic font-medium">Zaki is preparing a response...</span>
          </div>
        ) : (isSpeaking || isPreparingSpeech) && latestAssistantMessage?.text ? (
          <p className="text-zinc-300 text-left leading-relaxed break-words [overflow-wrap:anywhere]">
            <span className="font-semibold mr-1 text-[#fe743d]">Zaki:</span>
            &quot;{latestAssistantMessage.text}&quot;
          </p>
        ) : (
          <p className="text-zinc-500 italic text-center py-2">
            {sttEngine === "cloud"
              ? "Speak naturally — pause briefly or tap the orb when done."
              : "Speak naturally. Pause briefly when finished and Zaki will reply automatically."}
          </p>
        )}
      </div>

      {/* Quick Send Now */}
      {isListening && (liveTranscript || sttEngine === "cloud") && (
        <button
          type="button"
          onClick={onSendNow}
          className="mt-2 text-[11px] font-semibold text-[#fe743d] hover:text-white flex items-center gap-1 underline underline-offset-2 transition-colors cursor-pointer"
        >
          <span>Done Speaking &bull; Send Now &rarr;</span>
        </button>
      )}

      {/* Call Action Bar */}
      <div className="flex items-center justify-center gap-2.5 mt-3 w-full">
        <button
          type="button"
          onClick={onToggleListening}
          disabled={isTranscribing}
          className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium transition-all disabled:opacity-50 ${
            isListening
              ? "bg-[#f6602d]/20 text-[#fe743d] border border-[#f6602d]/40"
              : "bg-white/[0.06] text-zinc-300 hover:text-white border border-white/[0.08]"
          }`}
        >
          <Mic className="w-3.5 h-3.5" />
          <span>{isListening ? "Pause" : "Resume"}</span>
        </button>

        <button
          type="button"
          onClick={onSwitchToTextChat}
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-zinc-300 hover:text-white border border-white/[0.08] text-xs font-medium transition-all"
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>Text Chat</span>
        </button>

        <button
          type="button"
          onClick={onEndCall}
          className="p-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 border border-rose-500/30 transition-all"
          title="End Call"
          aria-label="End Live Call"
        >
          <PhoneOff className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
