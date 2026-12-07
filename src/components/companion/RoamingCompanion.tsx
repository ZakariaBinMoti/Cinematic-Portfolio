"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { usePathname } from "next/navigation";
import { motion, AnimatePresence, PanInfo } from "framer-motion";
import { X } from "lucide-react";
import CompanionMascot, { CompanionAction } from "./CompanionMascot";
import CompanionSpeechBubble from "./CompanionSpeechBubble";
import { getContextualQuote, CompanionQuote } from "./companion-quotes";
import { playChimePip, playTapPip, playDizzyPip } from "@/lib/companion-audio";

interface RoamingCompanionProps {
  onOpenChat: () => void;
  isChatOpen?: boolean;
  onDismissStateChange?: (dismissed: boolean) => void;
}

export default function RoamingCompanion({
  onOpenChat,
  isChatOpen = false,
  onDismissStateChange,
}: RoamingCompanionProps) {
  const pathname = usePathname();

  // Dismissal state
  const [isDismissed, setIsDismissed] = useState(false);
  const [isDismissing, setIsDismissing] = useState(false);

  // 2D Screen Position (pixels from top-left viewport)
  const [positionX, setPositionX] = useState<number>(180);
  const [positionY, setPositionY] = useState<number>(680);
  const [facing, setFacing] = useState<"left" | "right">("right");
  const [action, setAction] = useState<CompanionAction>("idle");
  const [isHovered, setIsHovered] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isMobile, setIsMobile] = useState(false);

  // In-page section tracking (projects, skills, experience, contact)
  const [activeSection, setActiveSection] = useState<string | null>(null);

  // Speech bubble state
  const [currentQuote, setCurrentQuote] = useState<CompanionQuote | null>(null);

  // Mouse tracking for reactive eyes
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null);
  const botRef = useRef<HTMLDivElement>(null);
  const [botRect, setBotRect] = useState<DOMRect | null>(null);

  // Pointer & Drag tracking (Guarantees clean click vs drag separation)
  const pointerDownPosRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const isRealDragRef = useRef(false);

  // Scroll throttling refs
  const isScrollingRef = useRef(false);
  const scrollTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const loopTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const bubbleTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // AFK Idle Timer Ref (45s sleep)
  const idleTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Mouse circling / Dizzy tracker
  const mouseTrailRef = useRef<Array<{ x: number; y: number; time: number }>>([]);
  const dizzyCooldownRef = useRef(false);

  // 1. Initial Mount: Check sessionStorage & setup responsive coordinates
  useEffect(() => {
    if (typeof window === "undefined") return;

    const savedDismissed = sessionStorage.getItem("zakaria_companion_dismissed");
    const dismissed = savedDismissed === "true";
    setIsDismissed(dismissed);
    if (onDismissStateChange) {
      onDismissStateChange(dismissed);
    }

    const applyInitialOrResize = (isResize: boolean) => {
      const mobile = window.innerWidth < 768;
      setIsMobile(mobile);

      if (mobile) {
        setPositionX(window.innerWidth - 96);
        setPositionY(window.innerHeight - 170);
      } else if (!isResize) {
        const spawnX = Math.floor(120 + Math.random() * Math.max(80, window.innerWidth - 320));
        const spawnY = Math.floor(window.innerHeight - 160);
        setPositionX(spawnX);
        setPositionY(spawnY);
      } else {
        setPositionX((prev) => Math.max(60, Math.min(window.innerWidth - 120, prev)));
        setPositionY((prev) => Math.max(90, Math.min(window.innerHeight - 130, prev)));
      }
    };

    const handleResize = () => applyInitialOrResize(true);
    applyInitialOrResize(false);
    window.addEventListener("resize", handleResize);

    // Listen for re-summon event (from floating chat launcher or dialog)
    const handleSummon = () => {
      sessionStorage.removeItem("zakaria_companion_dismissed");
      setIsDismissed(false);
      setIsDismissing(false);
      if (onDismissStateChange) {
        onDismissStateChange(false);
      }
      setAction("hover");
      setTimeout(() => setAction("idle"), 1600);
    };

    window.addEventListener("summon-companion", handleSummon);

    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("summon-companion", handleSummon);
    };
  }, [onDismissStateChange]);

  // 2. Track in-page section for context-aware quotes
  useEffect(() => {
    if (typeof window === "undefined") return;

    const sectionIds = ["projects", "skills", "experience", "contact"];
    const handleScrollSections = () => {
      const viewportMid = window.scrollY + window.innerHeight * 0.45;

      for (const id of sectionIds) {
        const el = document.getElementById(id);
        if (el) {
          const top = el.offsetTop;
          const height = el.offsetHeight;
          if (viewportMid >= top && viewportMid < top + height) {
            setActiveSection(id);
            return;
          }
        }
      }
      setActiveSection(null);
    };

    window.addEventListener("scroll", handleScrollSections, { passive: true });
    handleScrollSections();
    return () => window.removeEventListener("scroll", handleScrollSections);
  }, []);

  // 3. Listen to Scroll: Pause movement during scroll (Zero GPU competition with ScrollyCanvas)
  useEffect(() => {
    const handleScroll = () => {
      isScrollingRef.current = true;
      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
      scrollTimeoutRef.current = setTimeout(() => {
        isScrollingRef.current = false;
      }, 200);
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
    };
  }, []);

  // 4. Mouse Movement Tracking for Living Digital Visor Eyes + Dizzy Detection
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      setMousePos({ x: e.clientX, y: e.clientY });
      if (botRef.current) {
        const rect = botRef.current.getBoundingClientRect();
        setBotRect(rect);

        // Check if mouse is vigorously circling around Zaki
        if (!dizzyCooldownRef.current && !isDragging && action !== "dizzy") {
          const botCenterX = rect.left + rect.width / 2;
          const botCenterY = rect.top + rect.height / 2;
          const distToBot = Math.hypot(e.clientX - botCenterX, e.clientY - botCenterY);

          if (distToBot < 120) {
            const now = Date.now();
            mouseTrailRef.current.push({ x: e.clientX, y: e.clientY, time: now });
            mouseTrailRef.current = mouseTrailRef.current.filter((p) => now - p.time < 500);

            if (mouseTrailRef.current.length > 10) {
              let totalDist = 0;
              for (let i = 1; i < mouseTrailRef.current.length; i++) {
                totalDist += Math.hypot(
                  mouseTrailRef.current[i].x - mouseTrailRef.current[i - 1].x,
                  mouseTrailRef.current[i].y - mouseTrailRef.current[i - 1].y
                );
              }

              if (totalDist > 400) {
                // High-speed circling detected! Trigger dizzy state!
                setAction("dizzy");
                playDizzyPip();
                dizzyCooldownRef.current = true;
                setTimeout(() => {
                  setAction("idle");
                  setTimeout(() => {
                    dizzyCooldownRef.current = false;
                  }, 4000);
                }, 2200);
              }
            }
          }
        }
      }
    };

    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    return () => window.removeEventListener("mousemove", handleMouseMove);
  }, [action, isDragging]);

  // 5. AFK Idle Detector (Sleep after 45s of no interaction)
  useEffect(() => {
    const resetIdle = () => {
      if (action === "sleep") {
        setAction("idle");
      }
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      idleTimerRef.current = setTimeout(() => {
        if (!isDismissed && !isChatOpen && !isDragging) {
          setAction("sleep");
        }
      }, 45000); // 45 seconds of idle inactivity
    };

    window.addEventListener("mousemove", resetIdle, { passive: true });
    window.addEventListener("keydown", resetIdle, { passive: true });
    window.addEventListener("scroll", resetIdle, { passive: true });
    resetIdle();

    return () => {
      window.removeEventListener("mousemove", resetIdle);
      window.removeEventListener("keydown", resetIdle);
      window.removeEventListener("scroll", resetIdle);
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    };
  }, [action, isDismissed, isChatOpen, isDragging]);

  // 6. Pop Speech Bubble Helper (Contextual based on page & in-page section)
  const popSpeechBubble = useCallback(() => {
    if (isDismissed || isChatOpen || isDragging || action === "sleep" || action === "dizzy") return;

    const nextQuote = getContextualQuote(pathname || "/", activeSection);
    setCurrentQuote(nextQuote);
    playChimePip();

    if (bubbleTimeoutRef.current) clearTimeout(bubbleTimeoutRef.current);
    bubbleTimeoutRef.current = setTimeout(() => {
      setCurrentQuote(null);
    }, 4500);
  }, [isDismissed, isChatOpen, isDragging, action, pathname, activeSection]);

  // 7. Initial Speech Bubble: Appears immediately after 2.5 seconds on first load!
  useEffect(() => {
    if (isDismissed || isChatOpen) return;

    const initialTimer = setTimeout(() => {
      popSpeechBubble();
    }, 2500);

    return () => clearTimeout(initialTimer);
  }, [isDismissed, isChatOpen, popSpeechBubble]);

  // 8. Subsequent Speech Bubbles: Consistently pops every 8 to 12 seconds
  useEffect(() => {
    if (isDismissed || isChatOpen) return;

    let timerId: NodeJS.Timeout;

    const scheduleNext = () => {
      const delay = Math.floor(8000 + Math.random() * 4000);
      timerId = setTimeout(() => {
        if (!isDragging && !currentQuote && !isChatOpen && !isDismissed && action !== "sleep") {
          popSpeechBubble();
        }
        scheduleNext();
      }, delay);
    };

    const startRecurring = setTimeout(scheduleNext, 6000);

    return () => {
      clearTimeout(startRecurring);
      clearTimeout(timerId);
    };
  }, [isDismissed, isChatOpen, isDragging, currentQuote, action, popSpeechBubble]);

  // 9. Autonomous 2D Roaming Finite State Machine (Moves all around the screen!)
  useEffect(() => {
    if (isDismissed || isMobile || isChatOpen || isDragging || action === "sleep" || action === "dizzy") return;

    const triggerNextAction = () => {
      if (
        isHovered ||
        isDragging ||
        isScrollingRef.current ||
        (typeof document !== "undefined" && document.hidden)
      ) {
        loopTimeoutRef.current = setTimeout(triggerNextAction, 2000);
        return;
      }

      // Safe viewport boundary margins
      const minX = 60;
      const maxX = Math.max(260, window.innerWidth - 120);
      const minY = 90; // below top navbar
      const maxY = Math.max(200, window.innerHeight - 130);

      const roll = Math.random();

      if (roll < 0.4) {
        // === MODE A: HORIZONTAL STROLL / WADDLE ===
        const deltaX = (Math.random() > 0.5 ? 1 : -1) * (120 + Math.random() * 160);
        let targetX = positionX + deltaX;

        if (targetX < minX) targetX = minX + 50;
        if (targetX > maxX) targetX = maxX - 50;

        setFacing(targetX > positionX ? "right" : "left");
        setAction("walk");

        const distance = Math.abs(targetX - positionX);
        const duration = Math.max(1.6, distance / 55);

        setPositionX(targetX);

        loopTimeoutRef.current = setTimeout(() => {
          setAction("idle");
          loopTimeoutRef.current = setTimeout(triggerNextAction, 3000 + Math.random() * 2500);
        }, duration * 1000);
      } else if (roll < 0.72) {
        // === MODE B: JETPACK 2D HOVER / FLY (Anywhere across screen!) ===
        const targetX = minX + Math.random() * (maxX - minX);
        const targetY = minY + Math.random() * (maxY - minY);

        setFacing(targetX > positionX ? "right" : "left");
        setAction("hover");

        const distance = Math.hypot(targetX - positionX, targetY - positionY);
        const duration = Math.max(2.0, distance / 90);

        setPositionX(targetX);
        setPositionY(targetY);

        loopTimeoutRef.current = setTimeout(() => {
          setAction("idle");
          loopTimeoutRef.current = setTimeout(triggerNextAction, 3200 + Math.random() * 2500);
        }, duration * 1000);
      } else {
        // === MODE C: CHARMING SILLY ANTIC IN PLACE ===
        const anticRoll = Math.random();
        let chosenAntic: CompanionAction = "wave";

        if (anticRoll < 0.5) {
          chosenAntic = "wave";
        } else {
          chosenAntic = "heartPulse";
        }

        setAction(chosenAntic);

        const anticDuration = chosenAntic === "wave" ? 2200 : 1600;

        loopTimeoutRef.current = setTimeout(() => {
          setAction("idle");
          loopTimeoutRef.current = setTimeout(triggerNextAction, 2500 + Math.random() * 2500);
        }, anticDuration);
      }
    };

    loopTimeoutRef.current = setTimeout(triggerNextAction, 2800);

    return () => {
      if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);
    };
  }, [positionX, positionY, isDismissed, isMobile, isChatOpen, isHovered, isDragging, action]);

  // 10. Pointer Down: Track initial click position to differentiate Click vs Drag
  const handlePointerDown = (e: React.PointerEvent) => {
    pointerDownPosRef.current = { x: e.clientX, y: e.clientY, time: Date.now() };
    isRealDragRef.current = false;
  };

  // 11. Drag Start: User is holding and moving
  const handleDragStart = () => {
    isRealDragRef.current = true;
    setIsDragging(true);
    setCurrentQuote(null);
    setAction("drag");
  };

  // 12. Drag End: User released
  const handleDragEnd = (_: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    setIsDragging(false);

    const movedDistance = Math.hypot(info.offset.x, info.offset.y);
    if (movedDistance >= 8) {
      const safeX = Math.max(50, Math.min(window.innerWidth - 110, positionX + info.offset.x));
      const safeY = Math.max(80, Math.min(window.innerHeight - 130, positionY + info.offset.y));

      setPositionX(safeX);
      setPositionY(safeY);
      setAction("hover");

      setTimeout(() => {
        setAction("idle");
      }, 700);
    }

    setTimeout(() => {
      isRealDragRef.current = false;
    }, 100);
  };

  // 13. Click Handler: Single click cleanly opens chat without firing alongside drag/tap
  const handleClick = (e: React.MouseEvent) => {
    if (isRealDragRef.current) return;

    if (pointerDownPosRef.current) {
      const moved = Math.hypot(
        e.clientX - pointerDownPosRef.current.x,
        e.clientY - pointerDownPosRef.current.y
      );
      if (moved > 8) return;
    }

    playTapPip();
    onOpenChat();
  };

  // 14. Handle User Dismissal ('(x)' button)
  const handleDismiss = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsDismissing(true);
    setAction("wave");

    setTimeout(() => {
      sessionStorage.setItem("zakaria_companion_dismissed", "true");
      setIsDismissed(true);
      setIsDismissing(false);
      setCurrentQuote(null);
      if (onDismissStateChange) {
        onDismissStateChange(true);
      }
    }, 600);
  };

  // If dismissed or chat is currently open, hide completely
  if (isDismissed || isChatOpen) {
    return null;
  }

  // Determine if speech bubble should flip below when close to top navbar
  const bubbleFlipped = positionY < 130;

  return (
    <AnimatePresence>
      {!isDismissed && !isChatOpen && (
        <motion.div
          ref={botRef}
          drag
          dragMomentum={false}
          dragElastic={0.08}
          onPointerDown={handlePointerDown}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onClick={handleClick}
          initial={{ opacity: 0, scale: 0.3, x: positionX, y: positionY }}
          animate={
            isDismissing
              ? { opacity: 0, scale: 0 }
              : {
                  opacity: 1,
                  scale: isDragging ? 1.08 : 1,
                  x: positionX,
                  y: positionY,
                }
          }
          exit={{ opacity: 0, scale: 0 }}
          transition={{
            x: {
              type: "tween",
              ease: "easeInOut",
              duration: action === "walk" ? 1.8 : action === "hover" ? 2.2 : 0.3,
            },
            y: {
              type: "tween",
              ease: "easeInOut",
              duration: action === "hover" ? 2.2 : 0.3,
            },
            opacity: { duration: 0.2 },
            scale: { duration: 0.25 },
          }}
          onMouseEnter={() => setIsHovered(true)}
          onMouseLeave={() => setIsHovered(false)}
          className={`fixed top-0 left-0 z-40 select-none ${
            isDragging ? "cursor-grabbing" : "cursor-grab"
          }`}
          style={{ willChange: "transform" }}
          aria-label="Zaki - Zakaria's AI Companion Robot"
        >
          {/* 1. SINGLE-LINE SPEECH BUBBLE */}
          <AnimatePresence>
            {currentQuote && !isDragging && (
              <div
                className={
                  bubbleFlipped
                    ? "absolute top-full mt-2 left-1/2 -translate-x-1/2"
                    : ""
                }
              >
                <CompanionSpeechBubble
                  quote={currentQuote}
                  onClick={onOpenChat}
                  onClose={() => setCurrentQuote(null)}
                />
              </div>
            )}
          </AnimatePresence>

          {/* 2. CLOSE / DISMISS BUTTON '(x)' (Revealed on hover) */}
          <AnimatePresence>
            {isHovered && !isDragging && (
              <motion.button
                initial={{ opacity: 0, scale: 0.6, y: -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.6, y: -4 }}
                transition={{ duration: 0.15 }}
                type="button"
                onClick={handleDismiss}
                className="absolute -top-3 -right-2 z-50 p-1 rounded-full bg-[#0c0e17]/95 hover:bg-rose-950/90 border border-white/20 hover:border-rose-500/60 text-zinc-400 hover:text-rose-400 shadow-xl transition-colors group/btn pointer-events-auto"
                title="Dismiss Zaki (chat button will appear in bottom-right corner)"
                aria-label="Dismiss robot companion"
              >
                <X className="w-3 h-3 transition-transform group-hover/btn:rotate-90" />
              </motion.button>
            )}
          </AnimatePresence>

          {/* 3. MASCOT CHARACTER */}
          <CompanionMascot
            action={action}
            facing={facing}
            isHovered={isHovered}
            mousePos={mousePos}
            botRect={botRect}
            size={isMobile ? 64 : 74}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
