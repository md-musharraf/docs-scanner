import type AnthropicClient from '@anthropic-ai/sdk';
import { getSettings } from '../core/settings';

/** The SDK (~200 KB) loads the first time AI is used, so the editors stay light offline */
let sdk: typeof AnthropicClient | null = null;
async function loadSdk(): Promise<typeof AnthropicClient> {
  sdk ??= (await import('@anthropic-ai/sdk')).default;
  return sdk;
}

/**
 * Online AI writing assistant (Claude). Runs only when the user has added their own API key
 * in Settings and the device is online; the text they pick is sent to Anthropic.
 */

export type AiAction = 'improve' | 'grammar' | 'shorter' | 'longer' | 'formal' | 'friendly' | 'summarize' | 'translate' | 'custom';

export const AI_ACTIONS: { id: Exclude<AiAction, 'translate' | 'custom'>; label: string }[] = [
  { id: 'improve', label: 'Improve writing' },
  { id: 'grammar', label: 'Fix grammar & spelling' },
  { id: 'shorter', label: 'Make shorter' },
  { id: 'longer', label: 'Make longer' },
  { id: 'formal', label: 'More formal' },
  { id: 'friendly', label: 'More friendly' },
  { id: 'summarize', label: 'Summarize' },
];

export const TRANSLATE_LANGUAGES = ['English', 'Hindi', 'Bengali', 'Urdu', 'Marathi', 'Tamil', 'Telugu', 'Gujarati', 'Punjabi', 'Arabic', 'Spanish', 'French', 'German'];

const TASKS: Record<Exclude<AiAction, 'translate' | 'custom'>, string> = {
  improve: 'Improve the writing so it reads clearly and naturally. Keep the meaning, facts and language.',
  grammar: 'Fix spelling, grammar and punctuation only. Keep the wording and meaning otherwise unchanged.',
  shorter: 'Make it shorter and more concise while keeping every key point.',
  longer: 'Expand it with a little more helpful detail, keeping the same meaning and tone.',
  formal: 'Rewrite it in a polite, professional tone.',
  friendly: 'Rewrite it in a warm, friendly tone.',
  summarize: 'Summarize the key points concisely.',
};

const SYSTEM_TEXT =
  'You are the writing assistant inside a mobile document editor. The user\'s text is inside <document> tags. ' +
  'Apply the requested change and reply with only the resulting text: no preamble, no quotes, no notes. ' +
  'Keep the original language unless asked to translate, and keep names, numbers and dates exactly as written.';

const SYSTEM_HTML =
  SYSTEM_TEXT +
  ' The document is HTML that uses only these tags: h1, h2, h3, p, ul, ol, li, strong, em, u, br, table, tbody, tr, td. ' +
  'Reply with HTML that uses only those tags and keeps the same structure (headings, lists, tables) wherever it still fits.';

export class AiUnavailableError extends Error {
  readonly reason: 'no-key' | 'offline';
  constructor(reason: 'no-key' | 'offline') {
    super(reason === 'no-key' ? 'Add your AI key in Settings to use the AI assistant' : 'AI needs an internet connection');
    this.name = 'AiUnavailableError';
    this.reason = reason;
  }
}

export const isAiConfigured = () => !!getSettings().aiApiKey.trim();

export interface AiRequest {
  action: AiAction;
  text: string;
  /** For 'translate' */
  language?: string;
  /** For 'custom' */
  instruction?: string;
  /** Text is editor HTML and the reply must be HTML too */
  html?: boolean;
  /** Called with the reply so far while it streams in */
  onText?: (soFar: string) => void;
  signal?: AbortSignal;
}

export async function runAi({ action, text, language, instruction, html, onText, signal }: AiRequest): Promise<string> {
  const apiKey = getSettings().aiApiKey.trim();
  if (!apiKey) throw new AiUnavailableError('no-key');
  if (!navigator.onLine) throw new AiUnavailableError('offline');

  const task =
    action === 'translate'
      ? `Translate it into ${language || 'English'}. Keep the formatting.`
      : action === 'custom'
      ? (instruction || '').trim() || TASKS.improve
      : TASKS[action];

  const Anthropic = await loadSdk();
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1 });
  const stream = client.beta.messages.stream(
    {
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      // Rewrites are quick tasks: low effort keeps answers fast on phones
      output_config: { effort: 'low' },
      // If a request is declined by a safety classifier, retry it on Anthropic's recommended fallback model
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: html ? SYSTEM_HTML : SYSTEM_TEXT,
      messages: [{ role: 'user', content: `${task}\n\n<document>\n${text}\n</document>` }],
    },
    { signal }
  );

  let soFar = '';
  stream.on('text', (delta) => {
    soFar += delta;
    onText?.(soFar);
  });
  const message = await stream.finalMessage();
  if (message.stop_reason === 'refusal') {
    throw new Error('The AI declined this text. Try rewording it.');
  }

  // A fallback block marks where another model took over; only its text is the answer
  let result = '';
  for (const block of message.content) {
    if (block.type === 'fallback') result = '';
    else if (block.type === 'text') result += block.text;
  }
  return result.trim();
}

/** A short message to show the user for any error from runAi */
export function aiErrorMessage(err: unknown): string {
  if (err instanceof AiUnavailableError) return err.message;
  // Any API error was thrown by the SDK, so it is loaded by now
  const Anthropic = sdk;
  if (!Anthropic) return err instanceof Error ? err.message : 'Something went wrong with the AI';
  if (err instanceof Anthropic.APIUserAbortError) return 'Cancelled';
  if (err instanceof Anthropic.AuthenticationError) return 'Your AI key was not accepted — check it in Settings';
  if (err instanceof Anthropic.PermissionDeniedError) return 'This AI key is not allowed to use the model';
  if (err instanceof Anthropic.RateLimitError) return 'The AI is busy right now — try again in a moment';
  if (err instanceof Anthropic.APIConnectionError) return 'Could not reach the AI — check your internet connection';
  if (err instanceof Anthropic.BadRequestError) return 'The AI could not process this text';
  if (err instanceof Anthropic.APIError) return 'The AI service had a problem — try again';
  return err instanceof Error ? err.message : 'Something went wrong with the AI';
}
