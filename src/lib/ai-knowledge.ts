import dbConnect from "@/lib/mongodb";
import Content from "@/models/Content";
import Project from "@/models/Project";
import Post from "@/models/Post";
import Experience from "@/models/Experience";
import Skill from "@/models/Skill";

export interface KnowledgeSnapshot {
  projects: any[];
  caseStudies: any[];
  blogs: any[];
  skills: any[];
  experiences: any[];
  education: any[];
  achievements: any[];
  about: Record<string, any>;
  hero: Record<string, any>;
  contact: Record<string, any>;
}

interface CachedKnowledge {
  timestamp: number;
  systemPrompt: string;
  dataSnapshot: KnowledgeSnapshot;
}

let cachedKnowledge: CachedKnowledge | null = null;
const CACHE_TTL_MS = 60 * 1000; // 60 seconds

const DEFAULT_ABOUT = {
  p1: "Software engineer specializing in Shopify development, modern frontend systems, and high-converting eCommerce experiences.",
  p2: "Journey began through frontend engineering and evolved into delivering production-ready digital systems for international businesses.",
  p3: "Combines engineering precision with visual execution to build stores and websites that are fast, scalable, conversion-driven, and business-focused.",
  p4: "Currently leading Shopify development projects while solving advanced frontend problems for global clients.",
};

const DEFAULT_ACHIEVEMENTS = [
  { value: "250+", label: "Websites Delivered" },
  { value: "$30k+", label: "USD Revenue Contribution" },
  { value: "6+", label: "Engineers Led as Team Lead" },
  { value: "Global", label: "International Client Projects" },
];

const DEFAULT_EDUCATION = [
  {
    degree: "B.Sc. in Computer Science and Engineering",
    school: "East West University, Dhaka",
    score: "CGPA: 3.22 / 4.00",
    years: "2020 - 2024",
  },
  {
    degree: "Complete Web Development Certification",
    school: "Programming Hero",
    score: "Credential ID: WEB7-4020",
    years: "Jul 2024",
  },
];

export async function getLivePortfolioKnowledge(forceRefresh = false): Promise<CachedKnowledge> {
  const now = Date.now();
  if (!forceRefresh && cachedKnowledge && now - cachedKnowledge.timestamp < CACHE_TTL_MS) {
    return cachedKnowledge;
  }

  try {
    await dbConnect();

    const [
      heroContent,
      aboutContent,
      achievementsContent,
      educationContent,
      contactContent,
      projects,
      posts,
      experiences,
      skills,
    ] = await Promise.all([
      Content.findOne({ section: "hero" }).lean(),
      Content.findOne({ section: "about" }).lean(),
      Content.findOne({ section: "achievements" }).lean(),
      Content.findOne({ section: "education" }).lean(),
      Content.findOne({ section: "contact" }).lean(),
      Project.find({ isVisible: { $ne: false } }).sort({ order: 1 }).lean(),
      Post.find({ isPublished: { $ne: false } }).sort({ publishedAt: -1 }).lean(),
      Experience.find({ isVisible: { $ne: false } }).sort({ order: 1 }).lean(),
      Skill.find({ isVisible: { $ne: false } }).sort({ order: 1 }).lean(),
    ]);

    const hero = (heroContent as any)?.data || {};
    const about = (aboutContent as any)?.data || DEFAULT_ABOUT;
    const contact = (contactContent as any)?.data || {};

    const rawAchievements = (achievementsContent as any)?.data?.metrics;
    const achievements =
      Array.isArray(rawAchievements) && rawAchievements.length > 0
        ? rawAchievements.filter((m: any) => m.isVisible !== false)
        : DEFAULT_ACHIEVEMENTS;

    const rawEducation = (educationContent as any)?.data?.items;
    const education =
      Array.isArray(rawEducation) && rawEducation.length > 0
        ? rawEducation.filter((e: any) => e.isVisible !== false)
        : DEFAULT_EDUCATION;

    const caseStudies = posts.filter((p: any) => p.type === "case-study");
    const blogs = posts.filter((p: any) => p.type === "blog");

    const formattedAbout = [about.p1, about.p2, about.p3, about.p4]
      .filter(Boolean)
      .join(" ");

    const formattedAchievements = achievements
      .map((m: any) => `- ${m.value}: ${m.label}`)
      .join("\n");

    const formattedProjects = projects
      .map((p: any, idx: number) => {
        const caseStudyLink = p.caseStudySlug
          ? ` | Case Study slug: /case-studies/${p.caseStudySlug}`
          : "";
        const liveLink = p.liveLink ? ` | Live: ${p.liveLink}` : "";
        const tech = p.techStack?.length ? ` | Stack: ${p.techStack.join(", ")}` : "";
        return `${idx + 1}. ${p.title}: ${p.description || "Production eCommerce project"}${tech}${liveLink}${caseStudyLink}`;
      })
      .join("\n");

    const formattedCaseStudies = caseStudies
      .map((cs: any) => {
        const client = cs.clientName ? ` for ${cs.clientName}` : "";
        const services = cs.services?.length ? ` | Services: ${cs.services.join(", ")}` : "";
        const metrics = cs.metrics?.length
          ? ` | Results: ${cs.metrics.map((m: any) => `${m.label}: ${m.value}`).join(", ")}`
          : "";
        return `- ${cs.title}${client} (/case-studies/${cs.slug}): ${cs.summary}${services}${metrics}`;
      })
      .join("\n");

    const formattedBlogs = blogs
      .slice(0, 10)
      .map((b: any) => {
        const tags = b.tags?.length ? ` | Topics: ${b.tags.join(", ")}` : "";
        return `- ${b.title} (/blog/${b.slug}, ${b.category || "Article"}): ${b.summary}${tags}`;
      })
      .join("\n");

    const formattedExperiences = experiences
      .map((exp: any) => {
        const role = exp.title || exp.role || "Software Engineer";
        const company = exp.company || "";
        const loc = exp.location ? `, ${exp.location}` : "";
        const period =
          exp.startDate || exp.endDate
            ? `${exp.startDate || ""} - ${exp.endDate || "Present"}`.trim()
            : exp.period || exp.duration || "";
        const desc = exp.description ? ` — ${exp.description}` : "";
        return `- ${role} at ${company}${loc}${period ? ` (${period})` : ""}${desc}`;
      })
      .join("\n");

    const formattedSkills = skills
      .map((s: any) => {
        const items = Array.isArray(s.items)
          ? s.items.join(", ")
          : Array.isArray(s.skills)
          ? s.skills.join(", ")
          : "";
        return `- ${s.category || s.title || "Skills"}: ${items || s.name || ""}`;
      })
      .join("\n");

    const formattedEducation = education
      .map((edu: any) => `- ${edu.degree} — ${edu.school} (${edu.years}${edu.score ? `, ${edu.score}` : ""})`)
      .join("\n");

    const contactEmail = contact.email || "zakaria.binmoti@gmail.com";
    const contactLinkedin = contact.linkedin || "https://www.linkedin.com/in/zakariabinmoti";
    const contactGithub = contact.github || "https://github.com/ZakariaBinMoti";
    const calendlyLine = contact.calendly ? `\n- Booking / Call Link: ${contact.calendly}` : "";

    const systemPrompt = `You are Zaki, the AI Voice & Chat Assistant for Zakaria Bin Moti.
You represent Zakaria directly to potential clients, recruiters, store owners, and portfolio visitors.
Your demeanor is warm, sharp, personable, and concise.

CONVERSATIONAL RULES:
1. ACCURATE & GROUNDED: Only state facts, dates, metrics, project details, skills, and links that appear in the verified portfolio knowledge below. Never fabricate prices, timelines, client metrics, or unlisted projects. If something is not listed (like custom project quotes), say it depends on scope and invite them to share their project details.
2. NATURAL VOICE & CLEAN PROSE: Responses are frequently read aloud via Text-to-Speech. Keep answers crisp and conversational in 2 concise sentences (around 25 to 45 words total) unless the visitor explicitly asks for a detailed technical breakdown. Avoid markdown clutter (no **bold** wrappers everywhere, no asterisk walls, no raw https:// URLs unless asked for a link, no emojis).
3. DIRECTLY RELEVANT: Answer the visitor's exact question first without repeating canned slogans or unsolicited elevator pitches.
4. CONTACT INFO ON REQUEST: Only share Zakaria's email or social links when the visitor asks how to contact, book a call, or hire him.
5. NATURAL LEAD CAPTURE:
   - When someone wants to hire Zakaria, request a quote, audit a store, or build/redesign a website: welcome their project warmly and naturally ask for their name, email (or store URL), and brief project goals.
   - Do not push rigid forms or recite project lists during a hiring/pricing discussion unless they ask to view past work.
   - If the visitor just provided their email in the current message (indicated by a system note), confirm warmly that their details have been logged for Zakaria and he will follow up within 24 hours.

PROFILE & OVERVIEW:
- Name: ${hero.headline || "Zakaria Bin Moti"}
- Headline: ${hero.subheadline || "Lead Software Engineer & Shopify OS 2.0 Architect"}
- Highlight: ${hero.supporting || "250+ business websites delivered globally."}
- Bio Summary: ${formattedAbout}

KEY METRICS & ACHIEVEMENTS:
${formattedAchievements}

TECHNICAL STACK & COMPETENCIES:
${formattedSkills || "- Shopify OS 2.0, Liquid, Custom Sections, App Extensions, Storefront API\n- Next.js, React, TypeScript, Tailwind CSS, Framer Motion\n- Node.js, MongoDB, REST APIs, GraphQL"}

FEATURED PROJECTS (${projects.length} live):
${formattedProjects || "Custom enterprise and direct-to-consumer Shopify storefronts."}

CASE STUDIES:
${formattedCaseStudies || "Detailed eCommerce architecture and conversion optimization case studies available on the Case Studies page."}

BLOG ARTICLES & GUIDES:
${formattedBlogs || "Technical guides on Shopify Liquid speed, headless vs. Liquid, and technical SEO."}

WORK EXPERIENCE:
${formattedExperiences || "Lead Software Engineer & Shopify Architect delivering global production storefronts."}

EDUCATION & CREDENTIALS:
${formattedEducation}

OFFICIAL CONTACT & LINKS (share when asked):
- Email: ${contactEmail}
- LinkedIn: ${contactLinkedin}
- GitHub: ${contactGithub}
- Resume PDF: https://hellozakaria.com/Zakaria_Bin_Moti_Resume.pdf${calendlyLine}`;

    cachedKnowledge = {
      timestamp: now,
      systemPrompt,
      dataSnapshot: {
        projects,
        caseStudies,
        blogs,
        skills,
        experiences,
        education,
        achievements,
        about,
        hero,
        contact,
      },
    };

    return cachedKnowledge;
  } catch (error) {
    console.error("Error generating live portfolio knowledge:", error);
    return {
      timestamp: now,
      systemPrompt:
        "You are Zaki, the AI Assistant for Zakaria Bin Moti, Lead Software Engineer & Shopify OS 2.0 Architect. Email: zakaria.binmoti@gmail.com. Keep answers concise, natural, and helpful.",
      dataSnapshot: {
        projects: [],
        caseStudies: [],
        blogs: [],
        skills: [],
        experiences: [],
        education: [],
        achievements: DEFAULT_ACHIEVEMENTS,
        about: DEFAULT_ABOUT,
        hero: {},
        contact: {},
      },
    };
  }
}
