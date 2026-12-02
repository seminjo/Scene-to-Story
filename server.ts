import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { GoogleGenAI, Type } from '@google/genai';

const PORT = Number(process.env.PORT || 3000);
const COACH_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_TIMEOUT_MS = 60_000;
const TEACHER_EMAIL = (process.env.TEACHER_EMAIL || 'seminjo0707@gmail.com').trim().toLowerCase();
const TOKEN_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

console.log('[CoachPic] Server startup check -> GEMINI_API_KEY exists:', Boolean(process.env.GEMINI_API_KEY?.trim()));

const DATA_DIR = path.resolve(process.cwd(), '.data');
const RECORDS_FILE = path.join(DATA_DIR, 'records.json');

interface SavedFeedbackPointPayload {
  category: string;
  summaryTag: string;
  yourSentence: string;
  thinkAbout: string;
  question: string;
}

interface IncomingFeedbackPoint {
  id?: string;
  category?: string;
  summaryTag?: string;
  yourSentence?: string;
  thinkAbout?: string;
  question?: string;
}

interface RemainingDifferencePayload {
  phrase: string;
  explanation: string;
  koreanExplanation: string;
}

interface StoryRecordPayload {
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
}

const PHONE_REGEX = /(?:\+?\d{1,3}[-.\s]?)?(?:01[016789]|02|0[3-6][1-5]|\d{3})[-.\s]?\d{3,4}[-.\s]?\d{4}\b/;
const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const NAME_INTRO_REGEX = /\b(?:my\s+name\s+is|i\s*['’]?m\s+called|call\s+me)\s+[A-Z][a-z]{1,20}(?:\s+[A-Z][a-z]{1,20})?/i;
const KOREAN_NAME_REGEX = /(?:제\s*이름은|내\s*이름은|이름\s*:)\s*[가-힣]{2,4}/;
const SCHOOL_NAME_REGEX = /\b[A-Z][a-zA-Z'-]{1,25}(?:\s+[A-Z][a-zA-Z'-]{1,25})*\s+(?:High\s+School|Middle\s+School|Elementary\s+School|Girls'?\s+High|Boys'?\s+High)\b/;
const KOREAN_SCHOOL_REGEX = /[가-힣]{2,10}(?:초등학교|중학교|고등학교)/;
const ADDRESS_REGEX = /\b\d{1,5}\s+[A-Z][a-zA-Z]+\s+(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr)\b|\b(?:I\s+live\s+(?:at|in)|my\s+address\s+is)\s+[^.?!]{3,40}/i;
const KOREAN_ADDRESS_REGEX = /[가-힣]{2,10}(?:시|구|동|로|길)\s*\d{1,4}(?:-\d{1,4})?/;

function containsPII(text: string): boolean {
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

function readAllRecords(): StoryRecordPayload[] {
  ensureRecordsStore();
  try {
    const raw = fs.readFileSync(RECORDS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveRecord(record: StoryRecordPayload): void {
  const existing = readAllRecords();
  const next = [record, ...existing.filter((item) => item.id !== record.id)].slice(0, 500);
  fs.writeFileSync(RECORDS_FILE, JSON.stringify(next, null, 2), 'utf8');
}

function signTeacherToken(email: string): string {
  const payload = `${email}:${Date.now()}`;
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('hex');
  return Buffer.from(`${payload}:${sig}`).toString('base64url');
}

function verifyTeacherToken(token: string): boolean {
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


type DevErrorType = 'MODEL_ERROR' | 'API_KEY_ERROR' | 'PARSE_ERROR' | 'TIMEOUT' | 'UNKNOWN';

interface ClassifiedGeminiError {
  errorType: DevErrorType;
  status: number;
  safeSummary: string;
  sanitizedDetail: string;
}

function classifyAndLogGeminiError(route: string, error: unknown): ClassifiedGeminiError {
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
    lower.includes('aborted')
  ) {
    classified = {
      errorType: 'TIMEOUT',
      status: 504,
      safeSummary: 'Gemini API request timed out after 60s.',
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

  // Safely strip markdown code fences (e.g. ```json ... ```)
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
  for (let attempt = 1; attempt <= 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Gemini request timed out after 60s')), GEMINI_TIMEOUT_MS);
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
        params.model === 'gemini-3.5-flash-lite' &&
        (errStatus === 404 || errMsg.includes('not_found'))
      ) {
        console.warn('[CoachPic] gemini-3.5-flash-lite returned 404 NOT_FOUND; retrying with gemini-3.1-flash-lite.');
        params = { ...params, model: 'gemini-3.1-flash-lite' };
        continue;
      }
      if (attempt < 2 && isTransientGeminiError(err)) {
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
  const hasKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  console.log('[CoachPic] GEMINI_API_KEY exists:', hasKey);

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return {
      client: null,
      initError: new Error('MISSING_CONFIGURATION: GEMINI_API_KEY is not set.'),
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

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const handleCoachFeedback = async (req: express.Request, res: express.Response) => {
    res.setTimeout(GEMINI_TIMEOUT_MS + 5000);
    const { draft, topicTitle, supportLevel, level: cefrLevel } = req.body ?? {};
    if (typeof draft !== 'string' || !draft.trim()) {
      res.status(400).json({
        success: false,
        errorType: 'UNKNOWN',
        message: 'Draft cannot be empty.',
        userMessage: 'Please write a short story draft first.',
      });
      return;
    }

    if (containsPII(draft)) {
      res.status(400).json({
        success: false,
        errorType: 'UNKNOWN',
        error: 'PII_DETECTED',
        message:
          'Please do not write your real name, school, phone number, or address. Change those details before continuing.',
      });
      return;
    }

    const cleanTitle = typeof topicTitle === 'string' && topicTitle.trim() ? topicTitle.slice(0, 120) : 'Picture Story';
    const levelLabel = typeof cefrLevel === 'string' && cefrLevel.trim() ? cefrLevel.trim().slice(0, 16) : 'A2';
    const level = supportLevel === 1 || supportLevel === 2 || supportLevel === 3 ? supportLevel : 2;
    const { client: ai, initError } = getGenAIClient();

    if (!ai) {
      const classified = classifyAndLogGeminiError(
        req.path,
        initError || new Error('MISSING_CONFIGURATION')
      );
      res.status(classified.status).json({
        success: false,
        errorType: classified.errorType,
        message: `${classified.safeSummary} ${classified.sanitizedDetail}`.trim(),
        userMessage: 'Coach Pic could not load feedback right now. Your writing is safe.',
      });
      return;
    }

    try {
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
                  required: [
                    'category',
                    'studentSentence',
                    'thinkAbout',
                    'question',
                  ],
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
        .filter((pt) => pt && pt.isRealError !== false && (pt.studentSentence || pt.yourSentence || '').trim().length > 0)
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

      res.json({
        success: true,
        goodPoint,
        feedback: {
          goodPoint,
          goodPointKorean:
            typeof parsed.goodPointKorean === 'string' ? parsed.goodPointKorean.trim() : '',
          feedbackPoints: normalizedPoints,
          isUncertain: Boolean(parsed.isUncertain),
          usedFallback: false,
        },
      });
    } catch (error) {
      const classified = classifyAndLogGeminiError(req.path, error);
      res.status(classified.status).json({
        success: false,
        errorType: classified.errorType,
        message: `${classified.safeSummary} ${classified.sanitizedDetail}`.trim(),
        userMessage: 'Coach Pic could not load feedback right now. Your writing is safe.',
      });
    }
  };

  app.post('/api/coach-feedback', handleCoachFeedback);
  app.post('/api/coach/hint', handleCoachFeedback);

  app.post('/api/coach/check-again', async (req, res) => {
    const { firstDraft, revisedDraft, feedbackPoints, currentLevel } = req.body ?? {};
    if (typeof firstDraft !== 'string' || typeof revisedDraft !== 'string' || !revisedDraft.trim()) {
      res.status(400).json({ error: 'INVALID_INPUT', message: 'Revised story cannot be empty.' });
      return;
    }

    if (containsPII(revisedDraft)) {
      res.status(400).json({
        error: 'PII_DETECTED',
        message:
          'Please do not write your real name, school, phone number, or address. Change those details before continuing.',
      });
      return;
    }

    const level: 1 | 2 | 3 = currentLevel === 1 || currentLevel === 3 ? currentLevel : 2;
    const points: IncomingFeedbackPoint[] = Array.isArray(feedbackPoints)
      ? feedbackPoints.slice(0, 3)
      : [];

    const localCheck = () => {
      const improved: string[] = [];
      const remainingPointIds: string[] = [];

      for (const pt of points) {
        const ptId = String(pt.id || '');
        const orig = (pt.yourSentence || '').trim();
        if (orig && !revisedDraft.includes(orig)) {
          improved.push(`You revised "${pt.summaryTag || pt.category || 'this part'}".`);
        } else if (orig && revisedDraft.includes(orig)) {
          if (ptId) remainingPointIds.push(ptId);
        }
      }

      if (improved.length === 0 && revisedDraft.trim() !== firstDraft.trim()) {
        improved.push('You updated your story in your own words.');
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
            ? 'Great work! You checked your feedback and improved your story.'
            : 'Nice changes! Look at the remaining tip one more time if you want.',
        nextLevel,
      };
    };

    const { client: ai, initError } = getGenAIClient();
    if (!ai || points.length === 0) {
      if (initError) {
        classifyAndLogGeminiError('/api/coach/check-again', initError);
      }
      res.json(localCheck());
      return;
    }

    try {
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

      if (improved.length === 0 && revisedDraft.trim() !== firstDraft.trim() && remainingPointIds.length < points.length) {
        improved.push('You updated your story using the feedback.');
      }

      const nextLevel = (
        remainingPointIds.length === 0 && improved.length > 0 && level < 3
          ? level + 1
          : level
      ) as 1 | 2 | 3;

      res.json({
        improved,
        remainingPointIds,
        encouragement:
          parsed.encouragement ||
          (remainingPointIds.length === 0
            ? 'Great job! You improved your story by yourself.'
            : 'Good changes! You can check the marked part one more time.'),
        nextLevel,
      });
    } catch (error) {
      classifyAndLogGeminiError('/api/coach/check-again', error);
      res.json(localCheck());
    }
  });

  app.post('/api/coach/final-review', async (req, res) => {
    const { firstDraft, revisedDraft, topicTitle } = req.body ?? {};
    if (typeof revisedDraft !== 'string' || !revisedDraft.trim()) {
      res.status(400).json({ error: 'EMPTY_DRAFT', message: 'Revised story cannot be empty.' });
      return;
    }

    if (containsPII(revisedDraft)) {
      res.status(400).json({
        error: 'PII_DETECTED',
        message:
          'Please do not write your real name, school, phone number, or address. Change those details before continuing.',
      });
      return;
    }

    const cleanFirst = typeof firstDraft === 'string' ? firstDraft.trim() : '';
    const cleanRevised = revisedDraft.trim();
    const cleanTitle = typeof topicTitle === 'string' ? topicTitle.slice(0, 120) : 'Story';

    const buildLocalFinalReview = () => {
      let suggested = cleanRevised.replace(/\s+([,.!?])/g, '$1').replace(/\bi\b/g, 'I');
      if (suggested.length > 0) {
        suggested = suggested.charAt(0).toUpperCase() + suggested.slice(1);
        if (!/[.!?]$/.test(suggested)) {
          suggested += '.';
        }
      }

      const fixedByStudent: string[] = [];
      if (cleanFirst && cleanFirst !== cleanRevised) {
        const firstWords = cleanFirst.split(/\s+/);
        const revisedWords = cleanRevised.split(/\s+/);
        const len = Math.min(firstWords.length, revisedWords.length);
        for (let idx = 0; idx < len && fixedByStudent.length < 4; idx++) {
          const fw = firstWords[idx].replace(/[,.!?]/g, '');
          const rw = revisedWords[idx].replace(/[,.!?]/g, '');
          if (fw && rw && fw.toLowerCase() !== rw.toLowerCase()) {
            fixedByStudent.push(`${fw} → ${rw}`);
          }
        }
        if (fixedByStudent.length === 0) {
          fixedByStudent.push('You updated your story in your own words.');
        }
      }

      const remainingDifferences: RemainingDifferencePayload[] = [];
      if (suggested !== cleanRevised) {
        remainingDifferences.push({
          phrase: suggested.slice(0, 60),
          explanation: 'Check capital letters and punctuation at the end of sentences.',
          koreanExplanation: '문장의 첫 글자 대문자와 마침표(.) 같은 문장 부호를 확인해 보세요.',
        });
      }

      return {
        suggestedFinalVersion: suggested,
        fixedByStudent,
        remainingDifferences,
        usedFallback: true,
      };
    };

    const { client: ai, initError } = getGenAIClient();
    if (!ai) {
      if (initError) {
        classifyAndLogGeminiError('/api/coach/final-review', initError);
      }
      res.json(buildLocalFinalReview());
      return;
    }

    try {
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
      const remainingDifferences: RemainingDifferencePayload[] = Array.isArray(parsed.remainingDifferences)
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

      res.json({
        suggestedFinalVersion,
        fixedByStudent,
        remainingDifferences,
        usedFallback: false,
      });
    } catch (error) {
      classifyAndLogGeminiError('/api/coach/final-review', error);
      res.json(buildLocalFinalReview());
    }
  });

  app.post('/api/teacher/verify', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email || email !== TEACHER_EMAIL) {
      res.status(403).json({
        authorized: false,
        message: 'Only the designated teacher email can open Teacher View.',
      });
      return;
    }
    const token = signTeacherToken(email);
    res.json({ authorized: true, token, email });
  });

  app.get('/api/records', (req, res) => {
    const teacherToken = typeof req.query.teacherToken === 'string' ? req.query.teacherToken : '';
    const studentId = typeof req.query.studentId === 'string' ? req.query.studentId.trim() : '';

    const all = readAllRecords();
    if (teacherToken) {
      if (!verifyTeacherToken(teacherToken)) {
        res.status(403).json({ error: 'FORBIDDEN', message: 'Invalid or expired teacher access.' });
        return;
      }
      res.json({ records: all, role: 'teacher' });
      return;
    }

    if (!studentId) {
      res.json({ records: [], role: 'student' });
      return;
    }

    res.json({
      records: all.filter((r) => r.studentId === studentId),
      role: 'student',
    });
  });

  app.post('/api/records', (req, res) => {
    const body = req.body as Partial<StoryRecordPayload> | undefined;
    if (
      !body ||
      typeof body.studentId !== 'string' ||
      !body.studentId.trim() ||
      typeof body.firstDraft !== 'string' ||
      typeof body.finalDraft !== 'string'
    ) {
      res.status(400).json({ error: 'INVALID_RECORD', message: 'Missing required story fields.' });
      return;
    }

    if (containsPII(body.studentName || '') || containsPII(body.finalDraft)) {
      res.status(400).json({
        error: 'PII_DETECTED',
        message: 'Please remove personal details before saving.',
      });
      return;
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
    };

    saveRecord(record);
    res.status(201).json({ record });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Scene to Story! server running at http://0.0.0.0:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
