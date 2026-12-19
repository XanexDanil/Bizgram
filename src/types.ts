export interface AccountInfo {
  account_id: string;
  td_client_id: number;
  proxy_port: number;
  auth_state: string;
}

export interface ProxyConfig {
  local_port: number;
  mode: "direct" | "socks" | "http";
  server?: string;
  server_port?: number;
  username?: string;
  password?: string;
}

export interface ManualScript {
  id: string;
  name: string;
  condition_description: string;
  response_text: string;
  enabled: boolean;
}

export interface BotConfig {
  bot_token: string;
  bot_username: string;
  llm_api_key: string;
  llm_provider?: "gemini" | "claude" | "auto";
  claude_api_key?: string;
  claude_model?: string;
  fallback_text: string;
  proxy_url: string;
  reply_delay_sec?: number;
  reply_mode?: "exact" | "paraphrase" | "smart";
  ai_system_prompt?: string;
  anti_jailbreak_enabled?: boolean;
  security_reply_text?: string;
}

export interface AiChatTurn {
  role: "user" | "model";
  text: string;
}

export interface AiAnalysisResult {
  matched_script_id: string | null;
  matched_script_name: string | null;
  confidence: number;
  intent_summary: string;
  exact_reply: string | null;
  paraphrased_reply: string | null;
  steering_reply?: string | null;
  final_reply: string | null;
  reply_mode_used: string;
  used_llm: boolean;
  blocked_by_guard?: boolean;
}

export interface BotLogEvent {
  timestamp: string;
  user: string;
  message: string;
  matched_script: string | null;
  confidence: number | null;
  status: string;
}

export interface ChatSummary {
  id: number;
  title: string;
  username?: string;
  userId?: number;
  avatarFileId?: number;
  lastMessage?: string;
  lastMessageTime?: string;
  lastMessageTimestamp?: number;
  isServiceBot?: boolean;
  isPinnedGuide?: boolean;
  isPinnedAi?: boolean;
  unreadCount?: number;
  isArchived?: boolean;
  isPinned?: boolean;
  isMuted?: boolean;
  isSavedMessages?: boolean;
  lastMessageId?: number;
}

export interface MediaAttachment {
  kind: "photo" | "video" | "document" | "sticker";
  fileId: number;
  fileName?: string;
  mimeType?: string;
  localPath?: string;
  dataUrl?: string;
  emoji?: string;
  setId?: string;
}

export interface ChatMessage {
  id: number;
  sender: string;
  text: string;
  time: string;
  isOutgoing: boolean;
  media?: MediaAttachment;
  isDeleted?: boolean;
  isEdited?: boolean;
  analysis?: AiAnalysisResult & {
    peerName?: string;
    peerChatId?: number;
    accountId?: string;
    incomingText?: string;
    approvalStatus?: "pending" | "sent" | "dismissed";
  };
}

export interface ActiveSessionItem {
  id: string;
  is_current: boolean;
  device_model: string;
  platform: string;
  system_version: string;
  ip: string;
  country: string;
  last_active_date: number;
}

export interface UserProfileInfo {
  id: number;
  first_name: string;
  last_name: string;
  username?: string;
  phone_number?: string;
  bio?: string;
  photoFileId?: number;
}

export interface AccountSettingsPrefs {
  autoDownloadMedia: boolean;
  markReadOnOpen: boolean;
  sendByEnter: boolean;
  aiAutoReplyPrivate: boolean;
  aiAutoAnalyzeIncoming?: boolean;
  autoDeleteOnAbuse?: boolean;
  abuseKeywords?: string;
  screenshotAskAfterScript?: boolean;
  screenshotFolderPath?: string;
  screenshotDisabledScriptIds?: string[];
  webSiteUrl?: string;
  webSiteAiInstructions?: string;
  ghostMode?: boolean;
}

export interface ScreenshotPromptContext {
  accountId: string;
  chatId: number;
  peerName: string;
  scriptId?: string;
  scriptName?: string;
  replyText?: string;
  triggeredAt: string;
}

export interface StickerItem {
  fileId: number;
  thumbFileId?: number;
  emoji: string;
  format: string;
  mimeType?: string;
}
