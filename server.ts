import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { GoogleGenAI, Type } from '@google/genai';

const PORT = Number(process.env.PORT || 3000);
const TEACHER_EMAIL = (process.env.TEACHER_EMAIL || 'seminjo0707@gmail.com').trim().toLowerCase();
const TOKEN_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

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

interface FallbackCandidate {
  priority: number;
  category: string;
  summaryTag: string;
  yourSentence: string;
  thinkAbout: string;
  question: string;
  whyExplanation: string;
  koreanHelp: {
    thinkAbout: string;
    question: string;
    whyExplanation: string;
  };
}

const ADJECTIVES_NEEDING_BE = [
  'happy',
  'sad',
  'worried',
  'nervous',
  'surprised',
  'excited',
  'scared',
  'afraid',
  'angry',
  'tired',
  'hungry',
  'cold',
  'wet',
  'late',
  'kind',
  'proud',
  'sorry',
  'alone',
  'friendly',
  'glad',
  'shy',
  'upset',
];

const BASE_VERBS_AFTER_SUBJECT = [
  'wait',
  'walk',
  'give',
  'go',
  'see',
  'come',
  'run',
  'find',
  'help',
  'thank',
  'talk',
  'smile',
  'ask',
  'share',
  'say',
  'feel',
  'take',
  'get',
  'make',
  'start',
  'drop',
  'cry',
  'laugh',
  'sit',
  'stand',
  'look',
  'tell',
  'try',
  'decide',
  'open',
  'pick',
  'give',
  'bring',
  'hold',
];

function buildFallbackFeedback(draft: string, topicTitle: string) {
  const sentences = splitSentences(draft);
  const candidates: FallbackCandidate[] = [];

  const adjGroup = ADJECTIVES_NEEDING_BE.join('|');
  const missingBeRegex = new RegExp(
    `\\b(I|he|she|we|they|it|you)\\s+(?:very\\s+|so\\s+)?(${adjGroup})\\b`,
    'i'
  );
  const nounAdjMissingBeRegex = new RegExp(
    `\\b(?:a|the|my|this|that)\\s+[a-z]+\\s+(?:very\\s+|so\\s+)?(${adjGroup})\\b`,
    'i'
  );
  const verbGroup = BASE_VERBS_AFTER_SUBJECT.join('|');
  const baseVerbRegex = new RegExp(
    `\\b(I|he|she|we|they|it|you|(?:a|the|my)\\s+(?:girl|boy|man|woman|student|friend|teacher|dog|cat))\\s+(${verbGroup})\\b`,
    'i'
  );
  const missingArticleRegex = /\b(?:have|has|had|saw|see|found|find|lost|held|hold|need|needed|want|wanted|carry|carried)\s+(umbrella|wallet|bus stop|bag|book|pen|cat|dog|phone|key)\b/i;

  for (const sentence of sentences) {
    // 1. Check base verb in past narrative (ignore if sentence has did/didn't/don't/will/can/could/would/to + verb)
    const verbMatch = sentence.match(baseVerbRegex);
    if (verbMatch) {
      const subject = verbMatch[1];
      const verb = verbMatch[2].toLowerCase();
      const lowerSent = sentence.toLowerCase();
      const hasModalOrDo = new RegExp(
        `\\b(?:did|didn't|did not|don't|do not|doesn't|can|can't|could|will|won't|would|to)\\s+${verb}\\b`,
        'i'
      ).test(lowerSent);

      if (!hasModalOrDo) {
        const subjectIsFirst = /^i$/i.test(subject.trim());
        candidates.push({
          priority: 1,
          category: 'Grammar',
          summaryTag: 'Check past tense',
          yourSentence: sentence,
          thinkAbout: subjectIsFirst
            ? 'This story happened in the past. Check the verb.'
            : 'This action also happened in the past. Check the verb.',
          question: `What is the past form of '${verb}'?`,
          whyExplanation:
            'We change action verbs to the past form when we tell a story that already happened.',
          koreanHelp: {
            thinkAbout: '이 이야기는 이미 일어난 일이에요. 문장의 동사를 확인해 보세요.',
            question: `'${verb}'의 과거형은 무엇인가요?`,
            whyExplanation:
              '이미 지난 일을 말할 때는 동사를 과거형으로 써야 독자가 시간을 정확히 알 수 있어요.',
          },
        });
        continue;
      }
    }

    // 2. Check missing be verb before adjective
    const beMatch = sentence.match(missingBeRegex) || sentence.match(nounAdjMissingBeRegex);
    if (beMatch) {
      const subjectWord = beMatch[1] && /^(i|he|she|we|they|it|you)$/i.test(beMatch[1]) ? beMatch[1] : '';
      const adj = (beMatch[2] || beMatch[1] || 'happy').toLowerCase();
      const capAdj = adj.charAt(0).toUpperCase() + adj.slice(1);
      candidates.push({
        priority: 1,
        category: 'Grammar',
        summaryTag: 'Add a be verb',
        yourSentence: sentence,
        thinkAbout: `'${capAdj}' is an adjective. This sentence needs a be verb.`,
        question: subjectWord
          ? `The story happened in the past. What be verb can you use with '${
              /^i$/i.test(subjectWord) ? 'I' : subjectWord.toLowerCase()
            }'?`
          : 'The story happened in the past. What be verb do you need before this adjective?',
        whyExplanation:
          'In English, we use a be verb before an adjective to make a complete sentence.',
        koreanHelp: {
          thinkAbout: `'${adj}'는 형용사예요. 형용사 앞에는 알맞은 be동사가 필요해요.`,
          question: '과거의 기분이나 상태를 말할 때 어떤 be동사를 쓸 수 있을까요?',
          whyExplanation:
            '영어에서는 형용사만으로는 문장이 완성되지 않아서 앞에 be동사를 꼭 써야 해요.',
        },
      });
      continue;
    }

    // 3. Check missing article before singular countable noun
    const articleMatch = sentence.match(missingArticleRegex);
    if (articleMatch) {
      const noun = articleMatch[1].toLowerCase();
      candidates.push({
        priority: 1,
        category: 'Grammar',
        summaryTag: 'Check article (a / an)',
        yourSentence: sentence,
        thinkAbout: `'${noun}' is one countable thing. Check if a small word like 'a' or 'an' is missing before it.`,
        question: `What word do you need before '${noun}' when you talk about one item?`,
        whyExplanation:
          'Singular nouns like umbrella or wallet usually need a small word such as a, an, or the before them.',
        koreanHelp: {
          thinkAbout: `'${noun}'처럼 셀 수 있는 단수 명사 앞에는 'a', 'an', 'the' 같은 말이 필요해요.`,
          question: `'${noun}' 앞에 어떤 작은 단어를 붙이면 좋을까요?`,
          whyExplanation:
            '하나의 사물을 말할 때 명사 앞에 관사(a, an, the)를 넣어야 문장이 자연스러워져요.',
        },
      });
    }
  }

  const finalPoints = candidates.slice(0, 3).map((item, idx) => ({
    id: `fb-${idx + 1}`,
    category: item.category,
    summaryTag: item.summaryTag,
    yourSentence: item.yourSentence,
    thinkAbout: item.thinkAbout,
    question: item.question,
    whyExplanation: item.whyExplanation,
    koreanHelp: item.koreanHelp,
  }));

  return {
    goodPoint: `You showed the main event in "${topicTitle}" clearly.`,
    goodPointKorean: `"${topicTitle}" 이야기의 중심 내용을 분명하게 잘 표현했어요.`,
    feedbackPoints: finalPoints,
    isUncertain: false,
    usedFallback: true,
  };
}

function getGenAIClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.post('/api/coach/hint', async (req, res) => {
    const { draft, topicTitle, supportLevel } = req.body ?? {};
    if (typeof draft !== 'string' || !draft.trim()) {
      res.status(400).json({ error: 'EMPTY_DRAFT', message: 'Please write a short story draft first.' });
      return;
    }

    if (containsPII(draft)) {
      res.status(400).json({
        error: 'PII_DETECTED',
        message:
          'Please do not write your real name, school, phone number, or address. Change those details before continuing.',
      });
      return;
    }

    const cleanTitle = typeof topicTitle === 'string' ? topicTitle.slice(0, 120) : 'Picture Story';
    const level = supportLevel === 1 || supportLevel === 2 || supportLevel === 3 ? supportLevel : 2;
    const ai = getGenAIClient();

    if (!ai) {
      res.json({ feedback: buildFallbackFeedback(draft, cleanTitle) });
      return;
    }

    try {
      const systemInstruction = [
        'You are Coach Pic, a supportive English teacher for Korean middle school 1st-year students (ages 13-14, CEFR A2).',
        '',
        'CRITICAL STEP 1 — CHECK SENTENCE ACCURACY FIRST:',
        '- Examine EVERY sentence in the student draft one by one in "sentenceChecks".',
        '- Decide whether each sentence ACTUALLY contains a real error.',
        '- NEVER give corrective feedback on a sentence that is already grammatically correct and clear.',
        '- Example: "It was a rainy day." is 100% grammatically correct. Mark hasRealError = false and DO NOT create any feedback card for it.',
        '- Never invent an error just to fill a feedback card. You do NOT need to return 3 cards if fewer real problems exist.',
        '',
        'CRITICAL STEP 2 — STRICT FEEDBACK PRIORITY FOR CEFR A2:',
        'Use this exact priority order (assign priorityTier 1 to 7 on each feedback point):',
        '  1 (priorityTier = 1): Basic grammar errors (verb tense, be verbs, subject-verb agreement, missing articles, basic prepositions, basic sentence structure)',
        '  2 (priorityTier = 2): Meaning / clarity problems',
        '  3 (priorityTier = 3): Missing information',
        '  4 (priorityTier = 4): Sentence connection / connectors',
        '  5 (priorityTier = 5): Vocabulary improvement',
        '  6 (priorityTier = 6): Spelling / punctuation',
        '  7 (priorityTier = 7): Optional style improvement',
        '',
        'CRITICAL STEP 3 — GRAMMAR-FIRST CARD SELECTION RULES (MAX 3 CARDS):',
        '- First identify all real errors.',
        '- If there are 3 or more basic grammar errors (priorityTier = 1): ALL 3 feedback cards MUST focus on basic grammar errors. Do NOT give any connector, detail, or style feedback!',
        '- If there are 2 basic grammar errors: give those 2 first, then optionally 1 meaningful writing-related suggestion ONLY if truly needed.',
        '- If there is 1 basic grammar error: give that first, then other real issues ONLY if truly needed.',
        '- If there are 0 basic grammar errors: only then give feedback on clarity, story order, connection, vocabulary, or spelling if genuinely helpful. If the entire draft is already accurate and clear, return an empty feedbackPoints array [].',
        '',
        'CRITICAL STEP 4 — SELF-VERIFICATION GATE BEFORE INCLUDING ANY CARD:',
        'For every candidate feedback card, check internally:',
        '  1) Is this part actually incorrect or an important problem in the student\'s actual sentence? (Set isRealError = true ONLY if yes.)',
        '  2) Is the explanation accurate and matched to the student\'s intended meaning?',
        '  3) Is there a higher-priority basic grammar error in the draft that I skipped? Never replace a real grammar error with a connector or style suggestion.',
        '',
        'REFERENCE EXAMPLE:',
        'If draft is: "It was a rainy day. I wait for the bus. A girl give me an umbrella. I happy because she was kind."',
        '- "It was a rainy day." -> hasRealError = false (correct, no feedback).',
        '- Card 1: yourSentence="I wait for the bus.", thinkAbout="This story happened in the past. Check the verb.", question="What is the past form of \'wait\'?" (NEVER say "waited")',
        '- Card 2: yourSentence="A girl give me an umbrella.", thinkAbout="This action also happened in the past. Check the verb.", question="What is the past form of \'give\'?" (NEVER say "gave")',
        '- Card 3: yourSentence="I happy because she was kind.", thinkAbout="\'Happy\' is an adjective. This sentence needs a be verb.", question="The story happened in the past. What be verb can you use with \'I\'?" (NEVER say "was")',
        '- NO connector feedback ("Add a connector", "Use \'then\'") while these basic grammar errors exist.',
        '',
        'CEFR A2 LANGUAGE & ANTI-CHEAT RULES:',
        '- Use short, simple sentences and everyday vocabulary. Good: "This story happened in the past. Check the verb." Avoid jargon like "temporal consistency".',
        '- Give ONE specific positive comment in goodPoint based on what actually appears in the draft.',
        '- For each card:',
        '  * category: friendly label ("Grammar", "Sentence Form", "Meaning", "Missing Info", "Sentence Connection", "Vocabulary", "Spelling").',
        '  * summaryTag: 2-4 simple words (e.g., "Check past tense", "Add a be verb", "Check article").',
        '  * yourSentence: copy verbatim the exact sentence from the student draft.',
        '  * thinkAbout: 1-2 short A2 sentences explaining what to check without giving the answer.',
        '  * question: 1 simple A2 guiding question.',
        '  * whyExplanation: 1-2 short A2 sentences explaining why this matters, without adding a new issue or giving the corrected sentence.',
        '  * koreanHelp: short simple Korean explanations for thinkAbout, question, and whyExplanation. NEVER write the corrected English word or sentence in Korean Help (e.g., never write "waited", "gave", or "was" as the answer).',
        '- STRICTLY FORBIDDEN: NEVER show the corrected sentence anywhere in English or Korean, NEVER use negative words ("wrong", "bad", "poor", "failure"), and NEVER give scores.',
        '- If unsure, start with "I think..." and set isUncertain to true.',
      ].join('\n');

      const prompt = [
        `Scenario: ${cleanTitle}`,
        `Student support level: Level ${level}`,
        'Student draft:',
        draft.trim(),
      ].join('\n\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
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
              sentenceChecks: {
                type: Type.ARRAY,
                description: 'Accuracy check of every sentence in the draft.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sentence: { type: Type.STRING },
                    hasRealError: { type: Type.BOOLEAN },
                    priorityTier: { type: Type.INTEGER },
                  },
                  required: ['sentence', 'hasRealError', 'priorityTier'],
                },
              },
              feedbackPoints: {
                type: Type.ARRAY,
                description: '0 to 3 verified feedback points ordered strictly by CEFR A2 priority.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    priorityTier: { type: Type.INTEGER },
                    isRealError: { type: Type.BOOLEAN },
                    category: { type: Type.STRING },
                    summaryTag: { type: Type.STRING },
                    yourSentence: { type: Type.STRING },
                    thinkAbout: { type: Type.STRING },
                    question: { type: Type.STRING },
                    whyExplanation: { type: Type.STRING },
                    koreanHelp: {
                      type: Type.OBJECT,
                      properties: {
                        thinkAbout: { type: Type.STRING },
                        question: { type: Type.STRING },
                        whyExplanation: { type: Type.STRING },
                      },
                      required: ['thinkAbout', 'question', 'whyExplanation'],
                    },
                  },
                  required: [
                    'id',
                    'priorityTier',
                    'isRealError',
                    'category',
                    'summaryTag',
                    'yourSentence',
                    'thinkAbout',
                    'question',
                    'whyExplanation',
                    'koreanHelp',
                  ],
                },
              },
              isUncertain: {
                type: Type.BOOLEAN,
              },
            },
            required: [
              'goodPoint',
              'goodPointKorean',
              'sentenceChecks',
              'feedbackPoints',
              'isUncertain',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      const sentenceChecks: { sentence?: string; hasRealError?: boolean; priorityTier?: number }[] =
        Array.isArray(parsed.sentenceChecks) ? parsed.sentenceChecks : [];

      const accurateSentenceSet = new Set(
        sentenceChecks
          .filter((sc) => sc && sc.hasRealError === false && typeof sc.sentence === 'string')
          .map((sc) => sc.sentence!.trim().toLowerCase())
      );

      interface RawFeedbackPoint extends IncomingFeedbackPoint {
        priorityTier?: number;
        isRealError?: boolean;
        koreanHelp?: { thinkAbout?: string; question?: string; whyExplanation?: string };
        whyExplanation?: string;
      }

      const rawPoints: RawFeedbackPoint[] = Array.isArray(parsed.feedbackPoints)
        ? parsed.feedbackPoints
        : [];

      // Filter out any unverified/non-error points or points targeting sentences verified as accurate
      const verifiedPoints = rawPoints
        .filter((pt) => {
          if (!pt || pt.isRealError === false) return false;
          const matchedSentence = pickBestTargetSentence(draft, pt.yourSentence || '', 0);
          if (accurateSentenceSet.has(matchedSentence.trim().toLowerCase())) {
            return false;
          }
          return true;
        })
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
        const matchedSentence = pickBestTargetSentence(draft, pt.yourSentence || '', idx);
        return {
          id: pt.id || `fb-${idx + 1}`,
          category: pt.category || (pt.priorityTier === 1 ? 'Grammar' : 'Writing Tip'),
          summaryTag: pt.summaryTag || 'Check this sentence',
          yourSentence: matchedSentence,
          thinkAbout: pt.thinkAbout || 'Read this sentence carefully and check the words.',
          question: pt.question || 'How can you make this sentence clearer?',
          whyExplanation:
            pt.whyExplanation ||
            'Fixing this part helps the reader understand your story clearly.',
          koreanHelp: {
            thinkAbout:
              pt.koreanHelp?.thinkAbout || '이 문장의 표현과 문법을 천천히 확인해 보세요.',
            question:
              pt.koreanHelp?.question || '이야기의 시간에 맞게 이 문장을 어떻게 고칠 수 있을까요?',
            whyExplanation:
              pt.koreanHelp?.whyExplanation ||
              '이 부분을 고치면 읽는 사람이 이야기를 훨씬 쉽게 이해할 수 있어요.',
          },
        };
      });

      res.json({
        feedback: {
          goodPoint: parsed.goodPoint || 'You shared clear events and feelings in your story.',
          goodPointKorean:
            parsed.goodPointKorean || '이야기의 중심 내용과 기분을 잘 표현했어요.',
          feedbackPoints: normalizedPoints,
          isUncertain: Boolean(parsed.isUncertain),
          usedFallback: false,
        },
      });
    } catch (error) {
      console.error('Gemini hint error, using fallback feedback:', error);
      res.json({ feedback: buildFallbackFeedback(draft, cleanTitle) });
    }
  });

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

    const ai = getGenAIClient();
    if (!ai || points.length === 0) {
      res.json(localCheck());
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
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

      const parsed = JSON.parse((response.text ?? '{}').trim());
      const validIds = new Set(points.map((p) => String(p.id || '')).filter(Boolean));
      const remainingPointIds: string[] = Array.isArray(parsed.remainingPointIds)
        ? parsed.remainingPointIds.filter((id: unknown) => typeof id === 'string' && validIds.has(id))
        : [];
      const improved: string[] = Array.isArray(parsed.improved)
        ? parsed.improved.filter((s: unknown) => typeof s === 'string' && s.trim().length > 0).slice(0, 3)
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
      console.error('Gemini check-again error, using local comparison:', error);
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

    const ai = getGenAIClient();
    if (!ai) {
      res.json(buildLocalFinalReview());
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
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

      const parsed = JSON.parse((response.text ?? '{}').trim());
      const suggestedFinalVersion =
        typeof parsed.suggestedFinalVersion === 'string' && parsed.suggestedFinalVersion.trim()
          ? parsed.suggestedFinalVersion.trim()
          : cleanRevised;
      const fixedByStudent = Array.isArray(parsed.fixedByStudent)
        ? parsed.fixedByStudent
            .filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0)
            .slice(0, 6)
        : [];
      const remainingDifferences: RemainingDifferencePayload[] = Array.isArray(parsed.remainingDifferences)
        ? parsed.remainingDifferences
            .filter(
              (item: unknown): item is RemainingDifferencePayload =>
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
      console.error('Gemini final-review error, using local fallback:', error);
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
