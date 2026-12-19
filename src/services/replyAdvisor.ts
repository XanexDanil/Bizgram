import { invoke } from "@tauri-apps/api/core";
import type { AiAnalysisResult, AiChatTurn, ChatMessage } from "../types";

export interface DraftReplyResult {
  replyText: string;
  source: "ai_analysis" | "ai_assistant" | "heuristic";
  intentSummary: string;
}

export function buildRecentTurns(messages: ChatMessage[], limit = 8): AiChatTurn[] {
  return messages
    .slice(-limit)
    .filter((m) => Boolean(m.text && m.text.trim()))
    .map((m) => ({
      role: m.isOutgoing ? "model" : "user",
      text: m.text.trim(),
    }));
}

export function pickBestReplyFromAnalysis(res: AiAnalysisResult): string {
  return (
    res.final_reply?.trim() ||
    res.paraphrased_reply?.trim() ||
    res.exact_reply?.trim() ||
    res.steering_reply?.trim() ||
    ""
  );
}

export async function analyzeAndDraftReply(params: {
  userMessage: string;
  peerName: string;
  history?: AiChatTurn[];
  webSiteUrl?: string;
  webSiteInstructions?: string;
}): Promise<{ analysis: AiAnalysisResult; draft: DraftReplyResult }> {
  const analysis = await invoke<AiAnalysisResult>("ai_analyze_incoming", {
    userMessage: params.userMessage,
    peerName: params.peerName,
    history: params.history || [],
  });

  const existing = pickBestReplyFromAnalysis(analysis);
  if (existing) {
    return {
      analysis,
      draft: {
        replyText: existing,
        source: "ai_analysis",
        intentSummary: analysis.intent_summary || "Анализ выполнен",
      },
    };
  }

  // Fallback: generate a natural sample reply via ai_assistant_chat
  const siteCtx = params.webSiteUrl?.trim() ? `Контекст панели/сайта: ${params.webSiteUrl.trim()}. ` : "";
  const instrCtx = params.webSiteInstructions?.trim()
    ? `Правила: ${params.webSiteInstructions.trim().slice(0, 300)}. `
    : "";
  const histText = (params.history || [])
    .slice(-6)
    .map((t) => `${t.role === "model" ? "Оператор" : "Клиент"}: ${t.text}`)
    .join("\n");

  const prompt = [
    "Ты оператор-ассистент. Проанализируй ответ клиента и предложи 1 готовый, вежливый и естественный пример ответа без лишних пояснений.",
    siteCtx + instrCtx,
    histText ? `История переписки:\n${histText}` : "",
    `Последнее сообщение клиента: ${params.userMessage}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  try {
    const generated = (
      await invoke<string>("ai_assistant_chat", {
        userMessage: prompt,
        history: [],
        includeScripts: true,
      })
    ).trim();

    if (generated && !generated.startsWith("⚠️")) {
      return {
        analysis: {
          ...analysis,
          final_reply: generated,
          paraphrased_reply: generated,
        },
        draft: {
          replyText: generated,
          source: "ai_assistant",
          intentSummary: analysis.intent_summary || "Черновик сгенерирован ИИ",
        },
      };
    }
  } catch {}

  const low = params.userMessage.toLowerCase();
  let heuristic =
    "Подскажите, пожалуйста, уточняющий вопрос — я проверю данные в системе и помогу разобраться.";
  if (low.includes("подозрител") || low.includes("не работает") || low.includes("ссылк")) {
    heuristic =
      "Понимаю вас, ссылка ведёт на стандартную форму проверки данных. Попробуйте открыть её в браузере без VPN/блокировщика или напишите, пожалуйста, что именно отображается — подскажу.";
  } else if (low.includes("какого") || low.includes("чей") || low.includes("рост") || low.includes("вес")) {
    heuristic =
      "Уточните, пожалуйста, данные нужны по тому пациенту, на которого оформлено обращение в карте. Если нужно уточнить по другому человеку — напишите его ФИО.";
  }

  return {
    analysis: {
      ...analysis,
      final_reply: heuristic,
    },
    draft: {
      replyText: heuristic,
      source: "heuristic",
      intentSummary: analysis.intent_summary || "Примерный ответ сформирован",
    },
  };
}
