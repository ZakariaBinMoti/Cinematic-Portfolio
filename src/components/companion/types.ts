export interface RelatedProject {
  title: string;
  description: string;
  techStack?: string[];
  liveLink?: string;
  caseStudySlug?: string;
  imageUrl?: string;
}

export interface LeadData {
  name?: string | null;
  email?: string | null;
  storeUrl?: string | null;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: string;
  isStreaming?: boolean;
  relatedProjects?: RelatedProject[];
  suggestedFollowUps?: string[];
  showLeadForm?: boolean;
  leadCaptured?: boolean;
  leadData?: LeadData;
}

export type TtsEngineMode = "neural" | "kokoro" | "browser";

export type SpeechStatus = "idle" | "listening" | "speaking";
