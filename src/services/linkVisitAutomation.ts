import { invoke } from "@tauri-apps/api/core";
import type { WatchedLinkTask } from "./twoStepWorkflow";

export interface LinkVisitArtifactResult {
  folderPath: string;
  screenshotPath: string;
  txtPath: string;
  recordedAt: string;
}

export function sanitizeFolderName(rawName?: string | null, fallback = "lead"): string {
  const cleaned = (rawName || "")
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || fallback;
}

export function joinWindowsPath(baseDir: string, ...parts: string[]): string {
  const normBase = (baseDir || "%USERPROFILE%\\Desktop\\tg-screenshots")
    .trim()
    .replace(/[\\/]+$/, "");
  const cleanParts = parts
    .map((p) => p.trim().replace(/^[\\/]+|[\\/]+$/g, ""))
    .filter(Boolean);
  return [normBase, ...cleanParts].join("\\");
}

export async function runLinkVisitAutomation(params: {
  task: WatchedLinkTask;
  baseScreenshotFolder: string;
  username?: string;
  onBeforeScreenshot?: () => Promise<void> | void;
}): Promise<LinkVisitArtifactResult> {
  const { task, baseScreenshotFolder, username, onBeforeScreenshot } = params;

  if (onBeforeScreenshot) {
    await onBeforeScreenshot();
  }

  const safePersonFolder = sanitizeFolderName(
    task.peerName,
    username ? `@${username.replace(/^@+/, "")}` : `chat_${task.chatId}`
  );
  const personDir = joinWindowsPath(baseScreenshotFolder, safePersonFolder);
  const stamp = Date.now();
  const screenshotFileName = `chat_${task.chatId}_${stamp}.png`;
  const txtFileName = `client_info_${task.chatId}_${stamp}.txt`;
  const txtPath = joinWindowsPath(personDir, txtFileName);

  const nowDate = new Date();
  const recordedAt = nowDate.toLocaleString("ru-RU");
  const visitedTime = task.visitedAt || recordedAt;
  const cleanUsername = (username || "").replace(/^@+/, "");

  const txtContent = [
    "=== ФИКСАЦИЯ ПЕРЕХОДА ПО ССЫЛКЕ ===",
    `ФИО: ${task.peerName || "Не указано"}`,
    `Юзернейм: ${cleanUsername ? `@${cleanUsername}` : "Не указан"}`,
    `Номер телефона: ${task.phone || "Не указан"}`,
    `ID чата: ${task.chatId}`,
    `Аккаунт: ${task.accountId}`,
    `Скрипт: ${task.scriptName || "Целевой скрипт"}`,
    `Ссылка: ${task.link}`,
    `Момент перехода по ссылке: ${visitedTime}`,
    task.clickedAt ? `Момент нажатия кнопки: ${task.clickedAt}` : "Нажатие кнопки: пока не зафиксировано",
    `Дата и время записи файла: ${recordedAt}`,
    "",
    "Отправленный текст:",
    task.sentText || "",
  ].join("\r\n");

  // Ensure directory via Tauri command (with graceful fallback to capture_window_screenshot if command isn't compiled yet)
  try {
    await invoke("ensure_dir_path", { dirPath: personDir });
  } catch {
    // ignore if custom command not yet present; capture_window_screenshot may create dir
  }

  let screenshotPath = joinWindowsPath(personDir, screenshotFileName);
  try {
    screenshotPath = await invoke<string>("capture_window_screenshot", {
      folderPath: personDir,
      fileName: screenshotFileName,
    });
  } catch (err) {
    console.warn("capture_window_screenshot in subfolder failed, retrying base folder:", err);
    screenshotPath = await invoke<string>("capture_window_screenshot", {
      folderPath: baseScreenshotFolder,
      fileName: `${safePersonFolder}_${screenshotFileName}`,
    });
  }

  try {
    await invoke("write_text_file_utf8", {
      filePath: txtPath,
      content: txtContent,
    });
  } catch (err) {
    console.error("Failed to write client .txt via write_text_file_utf8:", err);
    throw err;
  }

  return {
    folderPath: personDir,
    screenshotPath,
    txtPath,
    recordedAt,
  };
}
