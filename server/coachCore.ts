import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { GoogleGenAI, Type } from '@google/genai';

export const COACH_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_TIMEOUT_MS = process.env.VERCEL ? 9_000 : 60_000;
const TEACHER_EMAIL = (process.env.TEACHER_EMAIL || 'seminjo0707@gmail.com').trim().toLowerCase();
const TOKEN_SECRET =
  process.env.SESSION_SECRET ||
  crypto
    .createHmac('sha256', TEACHER_EMAIL)
    .update(process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_URL || process.cwd())
    .digest('hex');

const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'scene-to-story-data')
  : path.resolve(process.cwd(), '.data');
const RECORDS_FILE = path.join(DATA_DIR, 'records.json');

let memoryRecordsFallback: StoryRecordPayload[] = [];

export type FeedbackSource = 'gemini' | 'demo-fallback';

export interface SavedFeedbackPointPayload {
  category: string;
  summaryTag: string;
  yourSentence: string;
  thinkAbout: string;
  question: string;
}

export interface IncomingFeedbackPoint {
  id?: string;
  category?: string;
  summaryTag?: string;
  yourSentence?: string;
  thinkAbout?: string;
  question?: string;
}

export interface RemainingDifferencePayload {
  phrase: string;
  explanation: string;
  koreanExplanation: string;
}

export interface StoryRecordPayload {
  id: string;
  studentId: string;
  studentName: string;
  date: string;
  topicId: string;
  topicTitle: string;
  supportLevel: 1 | 2 | 3;
  feedbackCount: number;
  feedbackPoints: SavedFeedbackPointPayload[];
  firstDraft: string;
  finalDraft: string;
  aiSuggestedFinalVersion?: string;
  fixedByStudent?: string[];
  remainingDifferences?: RemainingDifferencePayload[];
  reflectionNote: string;
  aiHelpSummary: string;
  whyOpened: boolean;
  koreanHelpUsed: boolean;
  checkAgainUsed: boolean;
  usedFallback?: boolean;
  feedbackSource?: FeedbackSource;
}

const PHONE_REGEX =
  /(?:\+?\d{1,3}[-.\s]?)?(?:01[016789]|02|0[3-6][1-5]|\d{3})[-.\s]?\d{3,4}[-.\s]?\d{4}\b/;
const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const NAME_INTRO_REGEX =
  /\b(?:my\s+name\s+is|i\s*['’]?m\s+called|call\s+me)\s+[A-Z][a-z]{1,20}(?:\s+[A-Z][a-z]{1,20})?/i;
const KOREAN_NAME_REGEX = /(?:제\s*이름은|내\s*이름은|이름\s*:)\s*[가-힣]{2,4}/;
const SCHOOL_NAME_REGEX =
  /\b[A-Z][a-zA-Z'-]{1,25}(?:\s+[A-Z][a-zA-Z'-]{1,25})*\s+(?:High\s+School|Middle\s+School|Elementary\s+School|Girls'?\s+High|Boys'?\s+High)\b/;
const KOREAN_SCHOOL_REGEX = /[가-힣]{2,10}(?:초등학교|중학교|고등학교)/;
const ADDRESS_REGEX =
  /\b\d{1,5}\s+[A-Z][a-zA-Z]+\s+(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr)\b|\b(?:I\s+live\s+(?:at|in)|my\s+address\s+is)\s+[^.?!]{3,40}/i;
const KOREAN_ADDRESS_REGEX = /[가-힣]{2,10}(?:시|구|동|로|길)\s*\d{1,4}(?:-\d{1,4})?/;

export function containsPII(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return (
    PHONE_REGEX.test(trimmed) ||
    EMAIL_REGEX.test(trimmed) ||
    NAME_INTRO_REGEX.test(trimmed) ||
    KOREAN_NAME_REGEX.test(trimmed) ||
    SCHOOL_NAME_REGEX.test(trimmed) ||
    KOREAN_SCHOOL_REGEX.test(trimmed) ||
    ADDRESS_REGEX.test(trimmed) ||
    KOREAN_ADDRESS_REGEX.test(trimmed)
  );
}

function ensureRecordsStore(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(RECORDS_FILE)) {
    fs.writeFileSync(RECORDS_FILE, '[]', 'utf8');
  }
}

export function readAllRecords(): StoryRecordPayload[] {
  try {
    ensureRecordsStore();
    const raw = fs.readFileSync(RECORDS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      memoryRecordsFallback = parsed;
      return parsed;
    }
    return memoryRecordsFallback;
  } catch {
    return memoryRecordsFallback;
  }
}

export function saveRecord(record: StoryRecordPayload): void {
  const existing = readAllRecords();
  const next = [record, ...existing.filter((item) => item.id !== record.id)].slice(0, 500);
  memoryRecordsFallback = next;
  try {
    ensureRecordsStore();
    fs.writeFileSync(RECORDS_FILE, JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // Keep in-memory fallback if filesystem is unavailable
  }
}

export function signTeacherToken(email: string): string {
  const payload = `${email}:${Date.now()}`;
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('hex');
  return Buffer.from(`${payload}:${sig}`).toString('base64url');
}

export function verifyTeacherToken(token: string): boolean {
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf8');
    const parts = decoded.split(':');
    if (parts.length !== 3) return false;
    const [email, tsStr, sig] = parts;
    if (email !== TEACHER_EMAIL) return false;
    const ts = Number(tsStr);
    if (!Number.isFinite(ts) || Date.now() - ts > 1000 * 60 * 60 * 12) return false;
    const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(`${email}:${tsStr}`).digest('hex');
    return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  } catch {
    return false;
  }
}

export function verifyTeacherEmail(emailInput: unknown): {
  status: number;
  body: Record<string, unknown>;
} {
  const email = typeof emailInput === 'string' ? emailInput.trim().toLowerCase() : '';
  if (!email || email !== TEACHER_EMAIL) {
    return {
      status: 403,
      body: {
        authorized: false,
        message: 'Only the designated teacher email can open Teacher View.',
      },
    };
  }
  const token = signTeacherToken(email);
  return {
    status: 200,
    body: { authorized: true, token, email },
  };
}

function splitSentences(draft: string): string[] {
  return draft
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function pickBestTargetSentence(draft: string, candidate: string, fallbackIndex = 0): string {
  const cleanCandidate = (candidate || '').trim();
  if (cleanCandidate && draft.includes(cleanCandidate)) {
    return cleanCandidate;
  }
  const sentences = splitSentences(draft);
  if (sentences.length === 0) return draft.trim();
  if (cleanCandidate) {
    const lowerCand = cleanCandidate.toLowerCase();
    const matched = sentences.find(
      (s) => s.toLowerCase().includes(lowerCand) || lowerCand.includes(s.toLowerCase())
    );
    if (matched) return matched;
  }
  return sentences[Math.min(fallbackIndex, sentences.length - 1)] || sentences[0];
}

export type DevErrorType = 'MODEL_ERROR' | 'API_KEY_ERROR' | 'PARSE_ERROR' | 'TIMEOUT' | 'UNKNOWN';

interface ClassifiedGeminiError {
  errorType: DevErrorType;
  status: number;
  safeSummary: string;
  sanitizedDetail: string;
}

export function classifyAndLogGeminiError(route: string, error: unknown): ClassifiedGeminiError {
  const errObj = error as { status?: number; code?: string | number; message?: string; name?: string } | null;
  const rawMessage = typeof errObj?.message === 'string' ? errObj.message : String(error ?? 'Unknown error');
  const statusNum = typeof errObj?.status === 'number' ? errObj.status : 0;
  const lower = rawMessage.toLowerCase();

  const sanitizedDetail = rawMessage
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
    .slice(0, 400);

  let classified: ClassifiedGeminiError;

  if (
    lower.includes('missing_configuration') ||
    lower.includes('api_key_error') ||
    lower.includes('api key not set') ||
    lower.includes('api_key_invalid') ||
    statusNum === 401 ||
    statusNum === 403 ||
    lower.includes('permission_denied')
  ) {
    classified = {
      errorType: 'API_KEY_ERROR',
      status: statusNum === 401 || statusNum === 403 ? statusNum : 503,
      safeSummary: `GEMINI_API_KEY error (${statusNum || 'missing/invalid'}).`,
      sanitizedDetail,
    };
  } else if (lower.includes('parsing_failure') || error instanceof SyntaxError) {
    classified = {
      errorType: 'PARSE_ERROR',
      status: 502,
      safeSummary: 'Gemini response could not be parsed as valid JSON.',
      sanitizedDetail,
    };
  } else if (
    errObj?.name === 'TimeoutError' ||
    errObj?.name === 'AbortError' ||
    lower.includes('etimedout') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('aborted')
  ) {
    classified = {
      errorType: 'TIMEOUT',
      status: 504,
      safeSummary: `Gemini API request timed out after ${Math.round(GEMINI_TIMEOUT_MS / 1000)}s.`,
      sanitizedDetail,
    };
  } else if (
    lower.includes('model_init_failure') ||
    statusNum === 400 ||
    statusNum === 402 ||
    statusNum === 404 ||
    statusNum === 429 ||
    statusNum >= 500 ||
    lower.includes('not_found') ||
    lower.includes('invalid_argument') ||
    lower.includes('resource_exhausted') ||
    lower.includes('prepayment') ||
    lower.includes('quota')
  ) {
    classified = {
      errorType: 'MODEL_ERROR',
      status: statusNum >= 400 && statusNum < 600 ? statusNum : 502,
      safeSummary: `Gemini model request failed (${COACH_MODEL}, status ${statusNum || 'error'}).`,
      sanitizedDetail,
    };
  } else {
    classified = {
      errorType: 'UNKNOWN',
      status: 502,
      safeSummary: `Unexpected Gemini error (${errObj?.name || 'Error'}).`,
      sanitizedDetail,
    };
  }

  console.error(
    `[CoachPic Error][${route}][${classified.errorType}] ${classified.safeSummary} Detail: ${sanitizedDetail}`
  );
  return classified;
}

function safeParseGeminiJson<T = Record<string, unknown>>(rawText: string | undefined): T {
  const cleaned = (rawText ?? '').trim();
  if (!cleaned) {
    throw new Error('PARSING_FAILURE: Empty response text from Gemini.');
  }

  const unfenced = cleaned
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(unfenced) as T;
  } catch {
    const firstBrace = unfenced.indexOf('{');
    const lastBrace = unfenced.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const slice = unfenced.slice(firstBrace, lastBrace + 1);
      try {
        return JSON.parse(slice) as T;
      } catch (innerErr) {
        throw new Error(
          `PARSING_FAILURE: ${(innerErr as Error)?.message || 'Malformed JSON object'}`
        );
      }
    }
    throw new Error('PARSING_FAILURE: No JSON object found in Gemini response.');
  }
}

function isNonRetryableError(error: unknown): boolean {
  const errObj = error as { status?: number; message?: string } | null;
  const status = typeof errObj?.status === 'number' ? errObj.status : 0;
  const msg = (errObj?.message || '').toLowerCase();
  return (
    status === 400 ||
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 404 ||
    msg.includes('prepayment') ||
    msg.includes('credits are depleted') ||
    msg.includes('permission_denied') ||
    msg.includes('api_key_invalid')
  );
}

function isTransientGeminiError(error: unknown): boolean {
  if (isNonRetryableError(error)) return false;
  if (process.env.VERCEL) return false;
  const errObj = error as { status?: number; message?: string; name?: string } | null;
  const status = typeof errObj?.status === 'number' ? errObj.status : 0;
  const msg = (errObj?.message || '').toLowerCase();
  return (
    status === 429 ||
    status >= 500 ||
    msg.includes('fetch failed') ||
    msg.includes('econnreset')
  );
}

async function callGeminiWithTimeout(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0]
) {
  let lastError: unknown;
  const maxAttempts = process.env.VERCEL ? 1 : 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new Error(`Gemini request timed out after ${Math.round(GEMINI_TIMEOUT_MS / 1000)}s`)),
      GEMINI_TIMEOUT_MS
    );
    try {
      const response = await ai.models.generateContent({
        ...params,
        config: {
          ...params.config,
          abortSignal: controller.signal,
        },
      });
      return response;
    } catch (err) {
      lastError = err;
      const errStatus = (err as { status?: number } | null)?.status;
      const errMsg = ((err as { message?: string } | null)?.message || '').toLowerCase();
      if (
        !process.env.VERCEL &&
        params.model === 'gemini-3.5-flash-lite' &&
        (errStatus === 404 || errMsg.includes('not_found'))
      ) {
        console.warn('[CoachPic] gemini-3.5-flash-lite returned 404 NOT_FOUND; retrying with gemini-3.1-flash-lite.');
        params = { ...params, model: 'gemini-3.1-flash-lite' };
        continue;
      }
      if (attempt < maxAttempts && isTransientGeminiError(err)) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

function getGenAIClient(): { client: GoogleGenAI | null; initError?: Error } {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const hasKey = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
  console.log('[CoachPic] GEMINI_API_KEY exists:', hasKey);

  if (!hasKey) {
    return {
      client: null,
      initError: new Error('API_KEY_ERROR: MISSING_CONFIGURATION: GEMINI_API_KEY is not set.'),
    };
  }
  try {
    const client = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: GEMINI_TIMEOUT_MS,
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    return { client };
  } catch (err) {
    return {
      client: null,
      initError: new Error(
        `MODEL_INIT_FAILURE: ${err instanceof Error ? err.message : 'Unable to construct GoogleGenAI'}`
      ),
    };
  }
}

export function normalizeForDemoMatch(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^a-z0-9'\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isPresentationDemoDraft(draft: string): boolean {
  const norm = normalizeForDemoMatch(draft);
  if (!norm) return false;
  const exactNorm =
    'it was a rainy day i wait for the bus a girl give me an umbrella i happy because she was kind';
  if (norm === exactNorm) return true;
  const hasRainy = norm.includes('rainy day');
  const hasWait = /\bi\s+wait\b/.test(norm) && norm.includes('bus');
  const hasGive = /\bgirl\s+give\b/.test(norm) && norm.includes('umbrella');
  const hasHappy = /\bi\s+happy\b/.test(norm) && norm.includes('kind');
  return hasRainy && hasWait && hasGive && hasHappy;
}

export function isPresentationDemoRevision(revisedDraft: string, firstDraft = ''): boolean {
  if (firstDraft && isPresentationDemoDraft(firstDraft)) return true;
  const norm = normalizeForDemoMatch(revisedDraft);
  if (!norm) return false;
  const hasRainy = norm.includes('rainy day');
  const hasBus = /\bi\s+(?:wait|waited)\b/.test(norm) && norm.includes('bus');
  const hasUmbrella = /\bgirl\s+(?:give|gave)\b/.test(norm) && norm.includes('umbrella');
  const hasKind = /\bi\s+(?:was\s+)?happy\b/.test(norm) && norm.includes('kind');
  return hasRainy && hasBus && hasUmbrella && hasKind;
}

export function buildPresentationDemoFeedback(draft: string) {
  return {
    goodPoint: 'You showed the main event and your feeling clearly.',
    goodPointKorean: '주요 사건과 감정을 분명하게 표현했어요.',
    feedbackPoints: [
      {
        id: 'fb-1',
        category: 'Past Tense',
        summaryTag: 'Check past tense',
        yourSentence: pickBestTargetSentence(draft, 'I wait for the bus.', 1),
        thinkAbout: 'This story happened in the past. Check the verb.',
        question: 'What is the past form of ‘wait’?',
        whyExplanation: 'We often change verbs when we talk about past events.',
        koreanHelp: {
          thinkAbout: '이미 일어난 이야기이므로 동사의 과거형을 확인해 보세요.',
          question: '‘wait’의 과거형은 무엇인가요?',
          whyExplanation: '이미 일어난 일을 말할 때는 동사의 과거형을 쓰는 경우가 많아요.',
        },
      },
      {
        id: 'fb-2',
        category: 'Past Tense',
        summaryTag: 'Check past tense',
        yourSentence: pickBestTargetSentence(draft, 'A girl give me an umbrella.', 2),
        thinkAbout: 'This action also happened in the past. Check the verb.',
        question: 'What is the past form of ‘give’?',
        whyExplanation: 'The verb should show that the action already happened.',
        koreanHelp: {
          thinkAbout: '이 행동도 이미 일어난 일이므로 동사의 과거형을 확인해 보세요.',
          question: '‘give’의 과거형은 무엇인가요?',
          whyExplanation: '동사가 이미 일어난 행동임을 보여 주어야 해요.',
        },
      },
      {
        id: 'fb-3',
        category: 'Be Verb',
        summaryTag: 'Add a be verb',
        yourSentence: pickBestTargetSentence(draft, 'I happy because she was kind.', 3),
        thinkAbout: '‘Happy’ is an adjective. Check what you need before it.',
        question: 'The story happened in the past. What be verb can you use with ‘I’?',
        whyExplanation: 'An adjective like ‘happy’ usually needs a be verb in this sentence.',
        koreanHelp: {
          thinkAbout: 'happy는 형용사이기 때문에 문장에서 앞에 필요한 be동사를 생각해 보세요.',
          question: '과거의 일일 때 ‘I’와 함께 쓰는 be동사는 무엇일까요?',
          whyExplanation: '‘happy’ 같은 형용사는 문장에서 보통 앞에 be동사가 필요해요.',
        },
      },
    ],
    isUncertain: false,
    usedFallback: true,
    feedbackSource: 'demo-fallback' as const,
  };
}

export function buildPresentationCheckAgain(revisedDraft: string, level: 1 | 2 | 3) {
  const norm = normalizeForDemoMatch(revisedDraft);
  const improved: string[] = [];
  const remainingPointIds: string[] = [];

  if (/\bi\s+waited\b/.test(norm)) {
    improved.push('You changed “wait” to the past tense.');
  } else {
    remainingPointIds.push('fb-1');
  }

  if (/\bgirl\s+gave\b/.test(norm)) {
    improved.push('You changed “give” to the past tense.');
  } else {
    remainingPointIds.push('fb-2');
  }

  if (/\bi\s+was\s+happy\b/.test(norm)) {
    improved.push('You added the correct be verb before “happy.”');
  } else {
    remainingPointIds.push('fb-3');
  }

  const nextLevel = (
    remainingPointIds.length === 0 && improved.length > 0 && level < 3
      ? level + 1
      : level
  ) as 1 | 2 | 3;

  return {
    improved,
    remainingPointIds,
    encouragement:
      remainingPointIds.length === 0
        ? 'Great work! You checked your feedback and improved all three sentences.'
        : 'Nice changes! Check the remaining tip one more time if you want.',
    nextLevel,
    usedFallback: true,
    feedbackSource: 'demo-fallback' as const,
  };
}

export function buildPresentationFinalReview(firstDraft: string, revisedDraft: string) {
  const normRevised = normalizeForDemoMatch(revisedDraft);
  const normFirst = normalizeForDemoMatch(firstDraft);

  const fixedWait = /\bi\s+waited\b/.test(normRevised);
  const fixedGive = /\bgirl\s+gave\b/.test(normRevised);
  const fixedHappy = /\bi\s+was\s+happy\b/.test(normRevised);

  const fixedByStudent: string[] = [];
  if (fixedWait && /\bi\s+wait\b/.test(normFirst)) {
    fixedByStudent.push('wait → waited');
  }
  if (fixedGive && /\bgirl\s+give\b/.test(normFirst)) {
    fixedByStudent.push('give → gave');
  }
  if (fixedHappy && /\bi\s+happy\b/.test(normFirst)) {
    fixedByStudent.push('I happy → I was happy');
  }

  const remainingDifferences: RemainingDifferencePayload[] = [];
  let suggestedFinalVersion = revisedDraft.trim();

  if (!fixedWait) {
    suggestedFinalVersion = suggestedFinalVersion.replace(/\bI\s+wait\b/gi, 'I waited');
    remainingDifferences.push({
      phrase: 'I waited for the bus.',
      explanation: 'Use the past tense form “waited” for a past story.',
      koreanExplanation: '이미 지난 일이므로 ‘wait’의 과거형인 ‘waited’를 사용해요.',
    });
  }
  if (!fixedGive) {
    suggestedFinalVersion = suggestedFinalVersion.replace(/\bgirl\s+give\b/gi, 'girl gave');
    remainingDifferences.push({
      phrase: 'A girl gave me an umbrella.',
      explanation: 'Use the past tense form “gave” because the action already happened.',
      koreanExplanation: '이미 일어난 행동이므로 ‘give’의 과거형인 ‘gave’를 써요.',
    });
  }
  if (!fixedHappy) {
    suggestedFinalVersion = suggestedFinalVersion.replace(/\bI\s+happy\b/gi, 'I was happy');
    remainingDifferences.push({
      phrase: 'I was happy',
      explanation: 'Add the past be verb “was” before the adjective “happy.”',
      koreanExplanation: '형용사 ‘happy’ 앞에 과거형 be동사 ‘was’를 함께 써야 해요.',
    });
  }

  return {
    suggestedFinalVersion,
    fixedByStudent,
    remainingDifferences,
    noMajorCorrectionNeeded: remainingDifferences.length === 0,
    usedFallback: true,
    feedbackSource: 'demo-fallback' as const,
  };
}

export async function processCoachFeedbackRequest(
  rawBody: Record<string, unknown> | undefined,
  route = '/api/coach-feedback'
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { draft, topicTitle, supportLevel, level: cefrLevel } = rawBody ?? {};
  if (typeof draft !== 'string' || !draft.trim()) {
    return {
      status: 400,
      body: {
        success: false,
        errorType: 'UNKNOWN',
        message: 'Draft cannot be empty.',
        userMessage: 'Please write a short story draft first.',
      },
    };
  }

  if (containsPII(draft)) {
    return {
      status: 400,
      body: {
        success: false,
        errorType: 'UNKNOWN',
        error: 'PII_DETECTED',
        message:
          'Please do not write your real name, school, phone number, or address. Change those details before continuing.',
      },
    };
  }

  const cleanTitle =
    typeof topicTitle === 'string' && topicTitle.trim() ? topicTitle.slice(0, 120) : 'Picture Story';
  const levelLabel =
    typeof cefrLevel === 'string' && cefrLevel.trim() ? cefrLevel.trim().slice(0, 16) : 'A2';
  const level = supportLevel === 1 || supportLevel === 2 || supportLevel === 3 ? supportLevel : 2;

  try {
    const { client: ai, initError } = getGenAIClient();
    if (!ai) {
      throw initError || new Error('API_KEY_ERROR: MISSING_CONFIGURATION: GEMINI_API_KEY is not set.');
    }

    const systemInstruction = [
      'You are Coach Pic, a supportive English teacher for Korean middle school 1st-year students (ages 13-14, CEFR A2).',
      '',
      'STEP 1 — CHECK EACH SENTENCE FOR ACCURACY FIRST:',
      '- Read every sentence one by one and decide if it actually has an error.',
      '- NEVER give corrective feedback on a sentence that is already grammatically correct and clear.',
      '- Example: "It was a rainy day." is 100% correct. Do NOT flag tense, article, or style on it.',
      '- Never invent errors just to fill 3 cards. Return 0–3 feedback points for real problems only.',
      '',
      'STEP 2 — STRICT FEEDBACK PRIORITY FOR CEFR A2:',
      'Assign priorityTier 1 to 7 on each feedback card:',
      '  1 = Basic grammar errors (verb tense, be verbs, subject-verb agreement, missing articles, basic prepositions, basic sentence structure)',
      '  2 = Meaning / clarity problems',
      '  3 = Missing information',
      '  4 = Sentence connection / connectors',
      '  5 = Vocabulary improvement',
      '  6 = Spelling / punctuation',
      '  7 = Optional style improvement',
      '',
      'STEP 3 — GRAMMAR-FIRST CARD SELECTION (MAX 3 CARDS):',
      '- If there are 3 or more basic grammar errors (priorityTier = 1): ALL 3 feedback cards MUST focus on basic grammar errors. Do NOT give connector, detail, or style feedback.',
      '- If there are 2 basic grammar errors: give those 2 first, plus at most 1 meaningful writing suggestion only if genuinely needed.',
      '- If there is 1 basic grammar error: give that first, plus other real issues only if genuinely needed.',
      '- If there are 0 basic grammar errors: give feedback on clarity, story order, connection, vocabulary, or spelling only if helpful. If the draft is already accurate and clear, return feedback = [].',
      '',
      'REFERENCE EXAMPLE:',
      'Draft: "It was a rainy day. I wait for the bus. A girl give me an umbrella. I happy because she was kind."',
      '- "It was a rainy day." -> Correct. Do NOT flag.',
      '- Card 1: studentSentence="I wait for the bus.", thinkAbout="This story happened in the past. Check the verb.", question="What is the past form of \'wait\'?"',
      '- Card 2: studentSentence="A girl give me an umbrella.", thinkAbout="This action also happened in the past. Check the verb.", question="What is the past form of \'give\'?"',
      '- Card 3: studentSentence="I happy because she was kind.", thinkAbout="\'Happy\' is an adjective. Check what you need before it.", question="The story happened in the past. What be verb can you use with \'I\'?"',
      '- Never reveal the answer ("waited", "gave", "was") in English or Korean.',
      '- Never suggest "Add a connector", "Use \'then\'", or "Add more details" when basic grammar errors exist.',
      '',
      'OUTPUT QUALITY & ANTI-CHEAT RULES:',
      '- Use short, simple CEFR A2 sentences (avoid jargon like "temporal consistency").',
      '- Give ONE specific positive comment in goodPoint based on what actually appears in the draft.',
      '- For each feedback item provide:',
      '  * category: friendly label (e.g. "Grammar", "Sentence Form", "Meaning", "Sentence Connection", "Vocabulary", "Spelling")',
      '  * summaryTag: 2-4 words (e.g. "Check past tense", "Add a be verb")',
      '  * studentSentence: exact sentence copied verbatim from the student draft',
      '  * thinkAbout: 1-2 short A2 sentences without giving the answer',
      '  * question: 1 simple A2 guiding question',
      '  * whyExplanation: 1-2 short A2 sentences explaining why this matters',
      '  * koreanExplanation: short Korean explanation for thinkAbout (never show the English answer word)',
      '  * koreanQuestion: short Korean explanation of the guiding question',
      '  * koreanWhy: short Korean explanation of why this matters',
      '- NEVER use negative words ("wrong", "bad", "poor", "failure") or scores.',
      '- If unsure, start with "I think..." and set isUncertain to true.',
      '',
      'Return JSON matching:',
      '{',
      '  "goodPoint": "string",',
      '  "goodPointKorean": "string",',
      '  "feedback": [',
      '    {',
      '      "priorityTier": 1,',
      '      "category": "string",',
      '      "summaryTag": "string",',
      '      "studentSentence": "string",',
      '      "thinkAbout": "string",',
      '      "question": "string",',
      '      "whyExplanation": "string",',
      '      "koreanExplanation": "string",',
      '      "koreanQuestion": "string",',
      '      "koreanWhy": "string"',
      '    }',
      '  ]',
      '}',
    ].join('\n');

    const prompt = [
      `Scenario: ${cleanTitle}`,
      `Target learner level: CEFR ${levelLabel} (Support Level ${level})`,
      'Student draft:',
      draft.trim(),
    ].join('\n\n');

    const response = await callGeminiWithTimeout(ai, {
      model: COACH_MODEL,
      contents: prompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            goodPoint: {
              type: Type.STRING,
              description: 'One specific positive comment in simple A2 English.',
            },
            goodPointKorean: {
              type: Type.STRING,
              description: 'Simple Korean explanation of the good point.',
            },
            feedback: {
              type: Type.ARRAY,
              description: '1 to 3 verified feedback points ordered strictly by CEFR A2 priority.',
              items: {
                type: Type.OBJECT,
                properties: {
                  priorityTier: { type: Type.INTEGER },
                  category: { type: Type.STRING },
                  summaryTag: { type: Type.STRING },
                  studentSentence: { type: Type.STRING },
                  thinkAbout: { type: Type.STRING },
                  question: { type: Type.STRING },
                  whyExplanation: { type: Type.STRING },
                  koreanExplanation: { type: Type.STRING },
                  koreanQuestion: { type: Type.STRING },
                  koreanWhy: { type: Type.STRING },
                },
                required: ['category', 'studentSentence', 'thinkAbout', 'question'],
              },
            },
            isUncertain: {
              type: Type.BOOLEAN,
            },
          },
          required: ['goodPoint', 'feedback'],
        },
      },
    });

    interface RawFeedbackPoint extends IncomingFeedbackPoint {
      priorityTier?: number;
      isRealError?: boolean;
      studentSentence?: string;
      koreanExplanation?: string;
      koreanQuestion?: string;
      koreanWhy?: string;
      koreanHelp?: { thinkAbout?: string; question?: string; whyExplanation?: string };
      whyExplanation?: string;
    }

    const parsed = safeParseGeminiJson<{
      goodPoint?: string;
      goodPointKorean?: string;
      feedback?: RawFeedbackPoint[];
      feedbackPoints?: RawFeedbackPoint[];
      isUncertain?: boolean;
    }>(response.text);

    const rawList = Array.isArray(parsed.feedback)
      ? parsed.feedback
      : Array.isArray(parsed.feedbackPoints)
      ? parsed.feedbackPoints
      : [];

    const verifiedPoints = rawList
      .filter(
        (pt) =>
          pt && pt.isRealError !== false && (pt.studentSentence || pt.yourSentence || '').trim().length > 0
      )
      .sort((a, b) => {
        const tierA = typeof a.priorityTier === 'number' ? a.priorityTier : 7;
        const tierB = typeof b.priorityTier === 'number' ? b.priorityTier : 7;
        return tierA - tierB;
      });

    const grammarPoints = verifiedPoints.filter((pt) => pt.priorityTier === 1);
    let selectedPoints: RawFeedbackPoint[];
    if (grammarPoints.length >= 3) {
      selectedPoints = grammarPoints.slice(0, 3);
    } else if (grammarPoints.length === 2) {
      const nonGrammar = verifiedPoints.filter(
        (pt) => pt.priorityTier !== 1 && (pt.priorityTier ?? 7) <= 6
      );
      selectedPoints = [...grammarPoints, ...nonGrammar.slice(0, 1)];
    } else if (grammarPoints.length === 1) {
      const nonGrammar = verifiedPoints.filter(
        (pt) => pt.priorityTier !== 1 && (pt.priorityTier ?? 7) <= 6
      );
      selectedPoints = [...grammarPoints, ...nonGrammar.slice(0, 2)];
    } else {
      selectedPoints = verifiedPoints.slice(0, 3);
    }

    const normalizedPoints = selectedPoints.map((pt, idx) => {
      const rawTarget = (pt.studentSentence || pt.yourSentence || '').trim();
      const matchedSentence = pickBestTargetSentence(draft, rawTarget, idx);
      const category =
        typeof pt.category === 'string' && pt.category.trim()
          ? pt.category.trim()
          : pt.priorityTier === 1
          ? 'Grammar'
          : 'Writing Tip';
      const thinkAbout =
        typeof pt.thinkAbout === 'string' && pt.thinkAbout.trim()
          ? pt.thinkAbout.trim()
          : 'Read this sentence carefully and check the words.';
      const question =
        typeof pt.question === 'string' && pt.question.trim()
          ? pt.question.trim()
          : 'How can you make this sentence clearer?';
      const whyExplanation =
        typeof pt.whyExplanation === 'string' ? pt.whyExplanation.trim() : '';
      const koThink =
        typeof pt.koreanHelp?.thinkAbout === 'string'
          ? pt.koreanHelp.thinkAbout.trim()
          : typeof pt.koreanExplanation === 'string'
          ? pt.koreanExplanation.trim()
          : '';
      const koQuestion =
        typeof pt.koreanHelp?.question === 'string'
          ? pt.koreanHelp.question.trim()
          : typeof pt.koreanQuestion === 'string'
          ? pt.koreanQuestion.trim()
          : '';
      const koWhy =
        typeof pt.koreanHelp?.whyExplanation === 'string'
          ? pt.koreanHelp.whyExplanation.trim()
          : typeof pt.koreanWhy === 'string'
          ? pt.koreanWhy.trim()
          : '';

      return {
        id: typeof pt.id === 'string' && pt.id.trim() ? pt.id.trim() : `fb-${idx + 1}`,
        category,
        summaryTag:
          typeof pt.summaryTag === 'string' && pt.summaryTag.trim()
            ? pt.summaryTag.trim()
            : category === 'Grammar'
            ? 'Check grammar'
            : 'Check this sentence',
        yourSentence: matchedSentence,
        thinkAbout,
        question,
        whyExplanation,
        koreanHelp: {
          thinkAbout: koThink,
          question: koQuestion,
          whyExplanation: koWhy,
        },
      };
    });

    const goodPoint =
      typeof parsed.goodPoint === 'string' && parsed.goodPoint.trim()
        ? parsed.goodPoint.trim()
        : 'You shared clear events and feelings in your story.';

    return {
      status: 200,
      body: {
        success: true,
        goodPoint,
        feedbackSource: 'gemini',
        feedback: {
          goodPoint,
          goodPointKorean:
            typeof parsed.goodPointKorean === 'string' ? parsed.goodPointKorean.trim() : '',
          feedbackPoints: normalizedPoints,
          isUncertain: Boolean(parsed.isUncertain),
          usedFallback: false,
          feedbackSource: 'gemini',
        },
      },
    };
  } catch (error) {
    const classified = classifyAndLogGeminiError(route, error);
    if (isPresentationDemoDraft(draft)) {
      console.warn(`[CoachPic] ${classified.errorType}; activating Demo Feedback Mode for presentation draft.`);
      const fallback = buildPresentationDemoFeedback(draft);
      return {
        status: 200,
        body: {
          success: true,
          goodPoint: fallback.goodPoint,
          feedbackSource: 'demo-fallback',
          feedback: fallback,
        },
      };
    }
    return {
      status: classified.status,
      body: {
        success: false,
        errorType: classified.errorType,
        message: `${classified.safeSummary} ${classified.sanitizedDetail}`.trim(),
        userMessage: 'Coach Pic could not load feedback right now. Your writing is safe.',
      },
    };
  }
}

export async function processCheckAgainRequest(
  rawBody: Record<string, unknown> | undefined
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { firstDraft, revisedDraft, feedbackPoints, currentLevel } = rawBody ?? {};
  if (typeof firstDraft !== 'string' || typeof revisedDraft !== 'string' || !revisedDraft.trim()) {
    return {
      status: 400,
      body: { error: 'INVALID_INPUT', message: 'Revised story cannot be empty.' },
    };
  }

  if (containsPII(revisedDraft)) {
    return {
      status: 400,
      body: {
        error: 'PII_DETECTED',
        message:
          'Please do not write your real name, school, phone number, or address. Change those details before continuing.',
      },
    };
  }

  const level: 1 | 2 | 3 = currentLevel === 1 || currentLevel === 3 ? currentLevel : 2;
  const points: IncomingFeedbackPoint[] = Array.isArray(feedbackPoints)
    ? feedbackPoints.slice(0, 3)
    : [];

  try {
    const { client: ai, initError } = getGenAIClient();
    if (!ai) {
      throw initError || new Error('API_KEY_ERROR: MISSING_CONFIGURATION: GEMINI_API_KEY is not set.');
    }

    if (points.length === 0) {
      return {
        status: 200,
        body: {
          improved:
            revisedDraft.trim() !== firstDraft.trim()
              ? ['You reviewed and updated your story in your own words.']
              : [],
          remainingPointIds: [],
          encouragement: 'Your writing looks clear and careful!',
          nextLevel: level,
          usedFallback: false,
          feedbackSource: 'gemini',
        },
      };
    }

    const response = await callGeminiWithTimeout(ai, {
      model: COACH_MODEL,
      contents: [
        `Original draft:\n${firstDraft.trim()}`,
        `Revised draft:\n${revisedDraft.trim()}`,
        `Original feedback points:\n${JSON.stringify(
          points.map((p) => ({
            id: p.id,
            category: p.category,
            summaryTag: p.summaryTag,
            yourSentence: p.yourSentence,
            thinkAbout: p.thinkAbout,
          }))
        )}`,
      ].join('\n\n'),
      config: {
        systemInstruction: [
          'You are Coach Pic for Korean middle school 1st-year students (CEFR A2).',
          'Compare the original draft and revised draft against ONLY the given original feedback points.',
          'RULES:',
          '- Do NOT introduce any new correction points or start a new feedback cycle.',
          '- In "improved", write 1 to 3 short, friendly A2 sentences starting like "You changed..." or "You improved..." for each feedback point the student fixed.',
          '- In "remainingPointIds", list ONLY the IDs from the given feedbackPoints that still clearly need attention (empty array if all were fixed).',
          '- NEVER show a corrected sentence, NEVER use negative words ("wrong", "bad", "poor", "failure"), and NEVER give scores.',
          '- Keep "encouragement" to one short, warm A2 sentence.',
        ].join('\n'),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            improved: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            remainingPointIds: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            encouragement: { type: Type.STRING },
          },
          required: ['improved', 'remainingPointIds', 'encouragement'],
        },
      },
    });

    const parsed = safeParseGeminiJson<{
      improved?: unknown[];
      remainingPointIds?: unknown[];
      encouragement?: string;
    }>(response.text);
    const validIds = new Set(points.map((p) => String(p.id || '')).filter(Boolean));
    const remainingPointIds: string[] = Array.isArray(parsed.remainingPointIds)
      ? parsed.remainingPointIds.filter((id): id is string => typeof id === 'string' && validIds.has(id))
      : [];
    const improved: string[] = Array.isArray(parsed.improved)
      ? parsed.improved.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 3)
      : [];

    if (
      improved.length === 0 &&
      revisedDraft.trim() !== firstDraft.trim() &&
      remainingPointIds.length < points.length
    ) {
      improved.push('You updated your story using the feedback.');
    }

    const nextLevel = (
      remainingPointIds.length === 0 && improved.length > 0 && level < 3 ? level + 1 : level
    ) as 1 | 2 | 3;

    return {
      status: 200,
      body: {
        improved,
        remainingPointIds,
        encouragement:
          parsed.encouragement ||
          (remainingPointIds.length === 0
            ? 'Great job! You improved your story by yourself.'
            : 'Good changes! You can check the marked part one more time.'),
        nextLevel,
        usedFallback: false,
        feedbackSource: 'gemini',
      },
    };
  } catch (error) {
    const classified = classifyAndLogGeminiError('/api/coach/check-again', error);
    if (isPresentationDemoRevision(revisedDraft, firstDraft)) {
      console.warn(`[CoachPic] Check Again ${classified.errorType}; activating Demo Feedback Mode.`);
      return {
        status: 200,
        body: buildPresentationCheckAgain(revisedDraft, level),
      };
    }
    return {
      status: classified.status,
      body: {
        success: false,
        errorType: classified.errorType,
        message: `${classified.safeSummary} ${classified.sanitizedDetail}`.trim(),
        userMessage: 'Coach Pic could not check your revision right now. Your writing is safe.',
      },
    };
  }
}

export async function processFinalReviewRequest(
  rawBody: Record<string, unknown> | undefined
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { firstDraft, revisedDraft, topicTitle } = rawBody ?? {};
  if (typeof revisedDraft !== 'string' || !revisedDraft.trim()) {
    return {
      status: 400,
      body: { error: 'EMPTY_DRAFT', message: 'Revised story cannot be empty.' },
    };
  }

  if (containsPII(revisedDraft)) {
    return {
      status: 400,
      body: {
        error: 'PII_DETECTED',
        message:
          'Please do not write your real name, school, phone number, or address. Change those details before continuing.',
      },
    };
  }

  const cleanFirst = typeof firstDraft === 'string' ? firstDraft.trim() : '';
  const cleanRevised = revisedDraft.trim();
  const cleanTitle = typeof topicTitle === 'string' ? topicTitle.slice(0, 120) : 'Story';

  try {
    const { client: ai, initError } = getGenAIClient();
    if (!ai) {
      throw initError || new Error('API_KEY_ERROR: MISSING_CONFIGURATION: GEMINI_API_KEY is not set.');
    }

    const response = await callGeminiWithTimeout(ai, {
      model: COACH_MODEL,
      contents: [
        `Scenario: ${cleanTitle}`,
        `Original first draft:\n${cleanFirst || cleanRevised}`,
        `Student revised draft:\n${cleanRevised}`,
      ].join('\n\n'),
      config: {
        systemInstruction: [
          'You are Coach Pic helping Korean middle school 1st-year students (ages 13-14, CEFR A2) with Final AI Review.',
          'Your job has 3 parts:',
          '1. suggestedFinalVersion:',
          '   - Create a clear, natural CEFR A2 version of the student revised draft.',
          '   - PRESERVE the student exact original meaning, ideas, characters, and events.',
          '   - Fix remaining issues in grammar, word forms, articles, prepositions, sentence structure, necessary simple A2 words, spelling, punctuation, and basic sentence connections.',
          '   - STRICTLY DO NOT add new story events, extra details, or advanced (B2/C1) vocabulary.',
          '   - If the student revised draft is already natural and accurate A2 English, keep it almost identical.',
          '2. fixedByStudent:',
          '   - Compare Original first draft vs Student revised draft.',
          '   - List 0 to 5 positive, concrete changes the student successfully fixed by themselves.',
          '   - Use concise arrow format when clear, such as "wait → waited", "give → gave", "I happy → I was happy".',
          '   - Only mention improvements that truly happened between the two drafts.',
          '3. remainingDifferences:',
          '   - Compare Student revised draft vs suggestedFinalVersion.',
          '   - If there are no meaningful remaining errors, return remainingDifferences = [] and do NOT invent a correction.',
          '   - For each remaining difference (up to 6 most helpful items), return:',
          '     * phrase: short exact phrase from suggestedFinalVersion (e.g., "an umbrella", "went home").',
          '     * explanation: 1 short, clear CEFR A2 English sentence explaining why (avoid hard grammar jargon; e.g., "You need \'an\' before a singular noun starting with a vowel sound." or "Use \'went\' because this happened in the past.").',
          '     * koreanExplanation: 1 short, clear Korean sentence explaining why.',
          'NEVER use negative words ("wrong", "bad", "poor", "failure"), scores, or labels like "Perfect Answer".',
        ].join('\n'),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            suggestedFinalVersion: { type: Type.STRING },
            fixedByStudent: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            remainingDifferences: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  phrase: { type: Type.STRING },
                  explanation: { type: Type.STRING },
                  koreanExplanation: { type: Type.STRING },
                },
                required: ['phrase', 'explanation', 'koreanExplanation'],
              },
            },
          },
          required: ['suggestedFinalVersion', 'fixedByStudent', 'remainingDifferences'],
        },
      },
    });

    const parsed = safeParseGeminiJson<{
      suggestedFinalVersion?: string;
      fixedByStudent?: unknown[];
      remainingDifferences?: unknown[];
    }>(response.text);
    const suggestedFinalVersion =
      typeof parsed.suggestedFinalVersion === 'string' && parsed.suggestedFinalVersion.trim()
        ? parsed.suggestedFinalVersion.trim()
        : cleanRevised;
    const fixedByStudent = Array.isArray(parsed.fixedByStudent)
      ? parsed.fixedByStudent
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .slice(0, 6)
      : [];
    const remainingDifferences: RemainingDifferencePayload[] = Array.isArray(
      parsed.remainingDifferences
    )
      ? parsed.remainingDifferences
          .filter(
            (item): item is RemainingDifferencePayload =>
              Boolean(item) &&
              typeof (item as RemainingDifferencePayload).phrase === 'string' &&
              typeof (item as RemainingDifferencePayload).explanation === 'string'
          )
          .slice(0, 6)
          .map((item: RemainingDifferencePayload) => ({
            phrase: item.phrase.trim().slice(0, 120),
            explanation: item.explanation.trim().slice(0, 260),
            koreanExplanation:
              typeof item.koreanExplanation === 'string'
                ? item.koreanExplanation.trim().slice(0, 260)
                : '',
          }))
      : [];

    return {
      status: 200,
      body: {
        suggestedFinalVersion,
        fixedByStudent,
        remainingDifferences,
        noMajorCorrectionNeeded: remainingDifferences.length === 0,
        usedFallback: false,
        feedbackSource: 'gemini',
      },
    };
  } catch (error) {
    const classified = classifyAndLogGeminiError('/api/coach/final-review', error);
    if (isPresentationDemoRevision(cleanRevised, cleanFirst)) {
      console.warn(`[CoachPic] Final AI Review ${classified.errorType}; activating Demo Feedback Mode.`);
      return {
        status: 200,
        body: buildPresentationFinalReview(cleanFirst, cleanRevised),
      };
    }
    return {
      status: classified.status,
      body: {
        success: false,
        errorType: classified.errorType,
        message: `${classified.safeSummary} ${classified.sanitizedDetail}`.trim(),
        userMessage: 'Could not load Final AI Review right now. Your writing is safe.',
      },
    };
  }
}

export function processGetRecordsRequest(query: {
  teacherToken?: unknown;
  studentId?: unknown;
}): { status: number; body: Record<string, unknown> } {
  const teacherToken = typeof query.teacherToken === 'string' ? query.teacherToken : '';
  const studentId = typeof query.studentId === 'string' ? query.studentId.trim() : '';

  const all = readAllRecords();
  if (teacherToken) {
    if (!verifyTeacherToken(teacherToken)) {
      return {
        status: 403,
        body: { error: 'FORBIDDEN', message: 'Invalid or expired teacher access.' },
      };
    }
    return { status: 200, body: { records: all, role: 'teacher' } };
  }

  if (!studentId) {
    return { status: 200, body: { records: [], role: 'student' } };
  }

  return {
    status: 200,
    body: {
      records: all.filter((r) => r.studentId === studentId),
      role: 'student',
    },
  };
}

export function processPostRecordRequest(
  rawBody: Record<string, unknown> | undefined
): { status: number; body: Record<string, unknown> } {
  const body = rawBody as Partial<StoryRecordPayload> | undefined;
  if (
    !body ||
    typeof body.studentId !== 'string' ||
    !body.studentId.trim() ||
    typeof body.firstDraft !== 'string' ||
    typeof body.finalDraft !== 'string'
  ) {
    return {
      status: 400,
      body: { error: 'INVALID_RECORD', message: 'Missing required story fields.' },
    };
  }

  if (containsPII(body.studentName || '') || containsPII(body.finalDraft)) {
    return {
      status: 400,
      body: {
        error: 'PII_DETECTED',
        message: 'Please remove personal details before saving.',
      },
    };
  }

  const safeFeedbackPoints: SavedFeedbackPointPayload[] = Array.isArray(body.feedbackPoints)
    ? body.feedbackPoints.slice(0, 3).map((pt) => ({
        category: typeof pt?.category === 'string' ? pt.category.slice(0, 60) : 'Feedback',
        summaryTag: typeof pt?.summaryTag === 'string' ? pt.summaryTag.slice(0, 80) : 'Writing tip',
        yourSentence: typeof pt?.yourSentence === 'string' ? pt.yourSentence.slice(0, 400) : '',
        thinkAbout: typeof pt?.thinkAbout === 'string' ? pt.thinkAbout.slice(0, 300) : '',
        question: typeof pt?.question === 'string' ? pt.question.slice(0, 300) : '',
      }))
    : [];

  const safeFixedByStudent: string[] = Array.isArray(body.fixedByStudent)
    ? body.fixedByStudent
        .filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0)
        .slice(0, 8)
        .map((item) => item.trim().slice(0, 120))
    : [];

  const safeRemainingDifferences: RemainingDifferencePayload[] = Array.isArray(
    body.remainingDifferences
  )
    ? body.remainingDifferences
        .filter(
          (item: unknown): item is RemainingDifferencePayload =>
            Boolean(item) &&
            typeof (item as RemainingDifferencePayload).phrase === 'string' &&
            typeof (item as RemainingDifferencePayload).explanation === 'string'
        )
        .slice(0, 8)
        .map((item) => ({
          phrase: item.phrase.trim().slice(0, 120),
          explanation: item.explanation.trim().slice(0, 260),
          koreanExplanation:
            typeof item.koreanExplanation === 'string'
              ? item.koreanExplanation.trim().slice(0, 260)
              : '',
        }))
    : [];

  const usedFallback = Boolean(body.usedFallback || body.feedbackSource === 'demo-fallback');
  const record: StoryRecordPayload = {
    id: typeof body.id === 'string' && body.id ? body.id.slice(0, 64) : crypto.randomUUID(),
    studentId: body.studentId.trim().slice(0, 80),
    studentName: (body.studentName || 'Student').trim().slice(0, 40),
    date: typeof body.date === 'string' ? body.date.slice(0, 40) : new Date().toISOString(),
    topicId: typeof body.topicId === 'string' ? body.topicId.slice(0, 80) : 'rainy-day-surprise',
    topicTitle: typeof body.topicTitle === 'string' ? body.topicTitle.slice(0, 120) : 'Story',
    supportLevel: body.supportLevel === 1 || body.supportLevel === 3 ? body.supportLevel : 2,
    feedbackCount:
      typeof body.feedbackCount === 'number'
        ? Math.max(0, Math.min(3, body.feedbackCount))
        : safeFeedbackPoints.length,
    feedbackPoints: safeFeedbackPoints,
    firstDraft: body.firstDraft.slice(0, 4000),
    finalDraft: body.finalDraft.slice(0, 4000),
    aiSuggestedFinalVersion:
      typeof body.aiSuggestedFinalVersion === 'string'
        ? body.aiSuggestedFinalVersion.slice(0, 4000)
        : '',
    fixedByStudent: safeFixedByStudent,
    remainingDifferences: safeRemainingDifferences,
    reflectionNote: typeof body.reflectionNote === 'string' ? body.reflectionNote.slice(0, 1000) : '',
    aiHelpSummary: typeof body.aiHelpSummary === 'string' ? body.aiHelpSummary.slice(0, 240) : '',
    whyOpened: Boolean(body.whyOpened),
    koreanHelpUsed: Boolean(body.koreanHelpUsed),
    checkAgainUsed: Boolean(body.checkAgainUsed),
    usedFallback,
    feedbackSource: usedFallback ? 'demo-fallback' : body.feedbackSource === 'gemini' ? 'gemini' : undefined,
  };

  saveRecord(record);
  return { status: 201, body: { record } };
}

export async function readJsonBody(
  req: IncomingMessage & { body?: unknown }
): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  if (Buffer.isBuffer(req.body)) {
    try {
      const parsed = JSON.parse(req.body.toString('utf8'));
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      size += buf.length;
      if (size <= 1_048_576) {
        chunks.push(buf);
      }
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

export function sendJsonResponse(
  res: ServerResponse & { status?: (code: number) => { json: (body: unknown) => void } },
  status: number,
  body: Record<string, unknown>
): void {
  if (typeof res.status === 'function') {
    res.status(status).json(body);
    return;
  }
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}
