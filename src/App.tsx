import { useCallback, useEffect, useMemo, useState } from 'react';
import { BottomNav } from './components/BottomNav';
import { RecordsView } from './components/RecordsView';
import { StartScreen } from './components/StartScreen';
import { Step1Plan } from './components/Step1Plan';
import { Step2Draft } from './components/Step2Draft';
import { Step3Hint } from './components/Step3Hint';
import { Step4Rewrite } from './components/Step4Rewrite';
import { Step5Finish } from './components/Step5Finish';
import { StepCheckAgain } from './components/StepCheckAgain';
import { StepFinalReview } from './components/StepFinalReview';
import { TeacherAuthModal } from './components/TeacherAuthModal';
import { TeacherView } from './components/TeacherView';
import { TopBar } from './components/TopBar';
import { TOPIC_SCENES } from './data/topics';
import type {
  AppScreen,
  CheckAgainResult,
  CoachFeedback,
  FeedbackPoint,
  FinalReviewResult,
  StoryRecord,
  SupportLevel,
  WritingPlan,
} from './types/story';
import { checkPrivacy } from './utils/privacyCheck';

const STUDENT_ID_KEY = 'scene_to_story_student_id_v1';
const LEGACY_TEMP_STORAGE_KEYS = [
  'scene_to_story_workspace_v2',
  'scene_to_story_workspace_v1',
  'scenario_to_story_workspace_v2',
];

const EMPTY_PLAN: WritingPlan = {
  who: '',
  where: '',
  whatHappened: '',
  howFelt: '',
  whatNext: '',
  howEnded: '',
};

function getOrCreateStudentId(): string {
  try {
    const existing = localStorage.getItem(STUDENT_ID_KEY);
    if (existing) return existing;
    const created = `stu_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    localStorage.setItem(STUDENT_ID_KEY, created);
    return created;
  } catch {
    return `stu_${Date.now().toString(36)}`;
  }
}

function clearObsoleteTemporaryStorage(): void {
  try {
    for (const key of LEGACY_TEMP_STORAGE_KEYS) {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors gracefully
  }
}

function normalizeClientFeedback(raw: unknown): CoachFeedback | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<CoachFeedback> & {
    feedbackPoints?: unknown[];
    feedback?: unknown[];
  };
  const rawPoints = Array.isArray(obj.feedbackPoints)
    ? obj.feedbackPoints
    : Array.isArray(obj.feedback)
    ? obj.feedback
    : [];

  const points: FeedbackPoint[] = rawPoints.slice(0, 3).map((item, idx) => {
    const pt = (item && typeof item === 'object' ? item : {}) as Partial<FeedbackPoint> & {
      studentSentence?: string;
      koreanExplanation?: string;
      koreanQuestion?: string;
      koreanWhy?: string;
    };
    const kh =
      pt.koreanHelp && typeof pt.koreanHelp === 'object' ? pt.koreanHelp : undefined;

    return {
      id: typeof pt.id === 'string' && pt.id.trim() ? pt.id : `fb-${idx + 1}`,
      category:
        typeof pt.category === 'string' && pt.category.trim()
          ? pt.category.trim()
          : 'Writing Tip',
      summaryTag:
        typeof pt.summaryTag === 'string' && pt.summaryTag.trim()
          ? pt.summaryTag.trim()
          : 'Check this sentence',
      yourSentence:
        typeof pt.yourSentence === 'string'
          ? pt.yourSentence
          : typeof pt.studentSentence === 'string'
          ? pt.studentSentence
          : '',
      thinkAbout:
        typeof pt.thinkAbout === 'string' && pt.thinkAbout.trim()
          ? pt.thinkAbout
          : 'Read this sentence carefully and check the words.',
      question:
        typeof pt.question === 'string' && pt.question.trim()
          ? pt.question
          : 'How can you make this sentence clearer?',
      whyExplanation:
        typeof pt.whyExplanation === 'string' ? pt.whyExplanation.trim() : '',
      koreanHelp: {
        thinkAbout:
          typeof kh?.thinkAbout === 'string'
            ? kh.thinkAbout.trim()
            : typeof pt.koreanExplanation === 'string'
            ? pt.koreanExplanation.trim()
            : '',
        question:
          typeof kh?.question === 'string'
            ? kh.question.trim()
            : typeof pt.koreanQuestion === 'string'
            ? pt.koreanQuestion.trim()
            : '',
        whyExplanation:
          typeof kh?.whyExplanation === 'string'
            ? kh.whyExplanation.trim()
            : typeof pt.koreanWhy === 'string'
            ? pt.koreanWhy.trim()
            : '',
      },
    };
  });

  const isFallback = Boolean(obj.usedFallback || obj.feedbackSource === 'demo-fallback');
  return {
    goodPoint:
      typeof obj.goodPoint === 'string' && obj.goodPoint.trim()
        ? obj.goodPoint
        : 'You shared clear events and feelings in your story.',
    goodPointKorean:
      typeof obj.goodPointKorean === 'string' ? obj.goodPointKorean.trim() : '',
    feedbackPoints: points,
    isUncertain: Boolean(obj.isUncertain),
    usedFallback: isFallback,
    feedbackSource: isFallback ? 'demo-fallback' : obj.feedbackSource === 'gemini' ? 'gemini' : undefined,
  };
}

export default function App() {
  const [studentId] = useState<string>(() => getOrCreateStudentId());

  const [screen, setScreen] = useState<AppScreen>('start');
  const [writingSessionKey, setWritingSessionKey] = useState<number>(0);

  // Fresh blank temporary writing-session state (never pre-populated from prior sessions)
  const [studentName, setStudentName] = useState<string>('');
  const [selectedTopicId, setSelectedTopicId] = useState<string>('');
  const [supportLevel, setSupportLevel] = useState<SupportLevel>(2);
  const [activeStoryLevel, setActiveStoryLevel] = useState<SupportLevel>(2);

  const [plan, setPlan] = useState<WritingPlan>({ ...EMPTY_PLAN });
  const [firstDraft, setFirstDraft] = useState<string>('');
  const [revisedDraft, setRevisedDraft] = useState<string>('');
  const [reflectionNote, setReflectionNote] = useState<string>('');

  const [feedback, setFeedback] = useState<CoachFeedback | null>(null);
  const [hintError, setHintError] = useState<string>('');
  const [whyOpened, setWhyOpened] = useState(false);
  const [koreanHelpEnabled, setKoreanHelpEnabled] = useState<boolean>(false);
  const [isLoadingHint, setIsLoadingHint] = useState(false);
  const [isCheckingAgain, setIsCheckingAgain] = useState(false);
  const [checkAgainUsed, setCheckAgainUsed] = useState(false);
  const [checkAgainResult, setCheckAgainResult] = useState<CheckAgainResult | null>(null);
  const [checkAgainError, setCheckAgainError] = useState<string>('');
  const [finalReview, setFinalReview] = useState<FinalReviewResult | null>(null);
  const [isLoadingFinalReview, setIsLoadingFinalReview] = useState(false);
  const [maxReachedStep, setMaxReachedStep] = useState<number>(1);

  const [myRecords, setMyRecords] = useState<StoryRecord[]>([]);
  const [isLoadingRecords, setIsLoadingRecords] = useState(false);
  const [isSavingRecord, setIsSavingRecord] = useState(false);
  const [hasSavedCurrent, setHasSavedCurrent] = useState(false);
  const [saveError, setSaveError] = useState('');

  const [teacherModalOpen, setTeacherModalOpen] = useState(false);
  const [teacherToken, setTeacherToken] = useState('');
  const [teacherEmail, setTeacherEmail] = useState('');
  const [teacherRecords, setTeacherRecords] = useState<StoryRecord[]>([]);
  const [isLoadingTeacher, setIsLoadingTeacher] = useState(false);

  const activeTopic = useMemo(
    () => TOPIC_SCENES.find((t) => t.id === selectedTopicId) || TOPIC_SCENES[0],
    [selectedTopicId]
  );

  // One-time cleanup of legacy temporary draft keys without touching saved records
  useEffect(() => {
    clearObsoleteTemporaryStorage();
  }, []);

  const fetchMyRecords = useCallback(async () => {
    setIsLoadingRecords(true);
    try {
      const res = await fetch(`/api/records?studentId=${encodeURIComponent(studentId)}`);
      if (res.ok) {
        const data = await res.json();
        setMyRecords(Array.isArray(data.records) ? data.records : []);
      }
    } catch {
      // Keep existing local state on transient failure
    } finally {
      setIsLoadingRecords(false);
    }
  }, [studentId]);

  useEffect(() => {
    fetchMyRecords();
  }, [fetchMyRecords]);

  // Central reset function for starting any new writing task cleanly
  const resetCurrentWritingSession = useCallback((nextTopicId = '') => {
    clearObsoleteTemporaryStorage();
    setSelectedTopicId(nextTopicId);
    setPlan({ ...EMPTY_PLAN });
    setFirstDraft('');
    setRevisedDraft('');
    setReflectionNote('');
    setFeedback(null);
    setHintError('');
    setWhyOpened(false);
    setKoreanHelpEnabled(false);
    setIsLoadingHint(false);
    setIsCheckingAgain(false);
    setCheckAgainUsed(false);
    setCheckAgainResult(null);
    setCheckAgainError('');
    setFinalReview(null);
    setIsLoadingFinalReview(false);
    setIsSavingRecord(false);
    setHasSavedCurrent(false);
    setSaveError('');
    setMaxReachedStep(1);
    setWritingSessionKey((prev) => prev + 1);
  }, []);

  const handleSelectTopic = (topicId: string) => {
    resetCurrentWritingSession(topicId);
  };

  const handleStartWriting = () => {
    if (!selectedTopicId) {
      setScreen('start');
      document.getElementById('scenario-grid')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    const chosenId = selectedTopicId;
    const chosenLevel = supportLevel;
    resetCurrentWritingSession(chosenId);
    setActiveStoryLevel(chosenLevel);
    setScreen('step1');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleStartNewWriting = () => {
    resetCurrentWritingSession('');
    setSupportLevel(2);
    setActiveStoryLevel(2);
    setScreen('start');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const requestCoachFeedback = async () => {
    if (isLoadingHint) return;
    const privacy = checkPrivacy(firstDraft);
    if (privacy.hasPII) return;

    setScreen('step3');
    setMaxReachedStep((prev) => Math.max(prev, 3));
    setIsLoadingHint(true);
    setHintError('');
    setFeedback(null);
    setWhyOpened(false);
    setCheckAgainUsed(false);
    setCheckAgainResult(null);
    setFinalReview(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 60_000);

    try {
      const res = await fetch('/api/coach-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          draft: firstDraft,
          level: 'A2',
          topicTitle: activeTopic.title,
          supportLevel: activeStoryLevel,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        console.error('[CoachPic Debug]', {
          status: res.status,
          errorType: data?.errorType || 'UNKNOWN',
          message: data?.message || 'Request failed',
        });
        setFeedback(null);
        setHintError(
          typeof data?.userMessage === 'string' && data.userMessage
            ? data.userMessage
            : 'Coach Pic could not load feedback right now. Your writing is safe.'
        );
        if (!revisedDraft.trim()) {
          setRevisedDraft(firstDraft);
        }
        return;
      }

      const rawFeedback = data?.feedback ?? data;
      const normalized = normalizeClientFeedback(
        rawFeedback && typeof rawFeedback === 'object'
          ? { feedbackSource: data?.feedbackSource, ...rawFeedback }
          : rawFeedback
      );
      if (!normalized) {
        console.error('[CoachPic Debug] Invalid response payload:', data);
        setFeedback(null);
        setHintError('Coach Pic could not load feedback right now. Your writing is safe.');
        if (!revisedDraft.trim()) {
          setRevisedDraft(firstDraft);
        }
        return;
      }

      setFeedback(normalized);
      setHintError('');
      if (!revisedDraft.trim()) {
        setRevisedDraft(firstDraft);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        console.error('[CoachPic Debug] Request timed out after 60s');
      } else {
        console.error('[CoachPic Debug] Network/unexpected error:', err);
      }
      setFeedback(null);
      setHintError('Coach Pic could not load feedback right now. Your writing is safe.');
      if (!revisedDraft.trim()) {
        setRevisedDraft(firstDraft);
      }
    } finally {
      window.clearTimeout(timeoutId);
      setIsLoadingHint(false);
    }
  };

  const handleCheckAgain = async () => {
    const privacy = checkPrivacy(revisedDraft);
    if (privacy.hasPII) return;

    setIsCheckingAgain(true);
    setCheckAgainUsed(true);
    setCheckAgainError('');
    try {
      const res = await fetch('/api/coach/check-again', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstDraft,
          revisedDraft,
          feedbackPoints: feedback?.feedbackPoints ?? [],
          currentLevel: activeStoryLevel,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        console.error('[CoachPic Debug][check-again]', {
          status: res.status,
          errorType: data?.errorType || 'UNKNOWN',
          message: data?.message || 'Check again failed',
        });
        setCheckAgainResult(null);
        setCheckAgainError(
          typeof data?.userMessage === 'string' && data.userMessage
            ? data.userMessage
            : 'Coach Pic could not check your revision right now. Your writing is safe.'
        );
        return;
      }
      const isFallback = Boolean(data?.usedFallback || data?.feedbackSource === 'demo-fallback');
      setCheckAgainResult({
        ...(data as CheckAgainResult),
        usedFallback: isFallback,
        feedbackSource: isFallback ? 'demo-fallback' : data?.feedbackSource,
      });
      setCheckAgainError('');
    } catch (err) {
      console.error('[CoachPic Debug][check-again]', err);
      setCheckAgainResult(null);
      setCheckAgainError('Coach Pic could not check your revision right now. Your writing is safe.');
    } finally {
      setIsCheckingAgain(false);
      setScreen('checkAgain');
      setMaxReachedStep((prev) => Math.max(prev, 4));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const requestFinalReview = async () => {
    const privacy = checkPrivacy(revisedDraft);
    if (privacy.hasPII) return;

    setScreen('finalReview');
    setMaxReachedStep((prev) => Math.max(prev, 5));
    setIsLoadingFinalReview(true);
    setFinalReview(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });

    try {
      const res = await fetch('/api/coach/final-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstDraft,
          revisedDraft,
          topicTitle: activeTopic.title,
          feedbackPoints: feedback?.feedbackPoints ?? [],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        console.error('[CoachPic Debug][final-review]', {
          status: res.status,
          errorType: data?.errorType || 'UNKNOWN',
          message: data?.message || 'Final AI Review request failed',
        });
        setFinalReview(null);
        return;
      }
      const isFallback = Boolean(data?.usedFallback || data?.feedbackSource === 'demo-fallback');
      setFinalReview({
        ...(data as FinalReviewResult),
        usedFallback: isFallback,
        feedbackSource: isFallback ? 'demo-fallback' : data?.feedbackSource,
      });
    } catch (err) {
      console.error('[CoachPic Debug][final-review]', err);
      setFinalReview(null);
    } finally {
      setIsLoadingFinalReview(false);
    }
  };

  const handleFinishWriting = () => {
    const privacy = checkPrivacy(revisedDraft);
    if (privacy.hasPII) return;
    setScreen('step5');
    setMaxReachedStep(6);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSaveRecord = async () => {
    setSaveError('');
    const cleanName = studentName.trim() || 'StoryWriter';
    if (checkPrivacy(cleanName).hasPII || checkPrivacy(revisedDraft).hasPII) {
      setSaveError(
        'Please do not include your real name, school, phone number, or address before saving.'
      );
      return;
    }

    setIsSavingRecord(true);
    const points = feedback?.feedbackPoints ?? [];
    const usedFallback = Boolean(
      feedback?.usedFallback || checkAgainResult?.usedFallback || finalReview?.usedFallback
    );
    const aiHelpSummary = `${
      usedFallback ? 'Demo Feedback Mode · ' : ''
    }Support Level ${activeStoryLevel} · ${points.length} feedback point(s) · Why? ${
      whyOpened ? 'Yes' : 'No'
    } · Korean Help ${koreanHelpEnabled ? 'ON' : 'OFF'} · Check Again ${
      checkAgainUsed ? 'Yes' : 'No'
    }`;

    const payload: StoryRecord = {
      id: `rec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      studentId,
      studentName: cleanName,
      date: new Date().toISOString(),
      topicId: activeTopic.id,
      topicTitle: activeTopic.title,
      supportLevel: activeStoryLevel,
      feedbackCount: points.length,
      feedbackPoints: points.map((pt) => ({
        category: pt.category,
        summaryTag: pt.summaryTag,
        yourSentence: pt.yourSentence,
        thinkAbout: pt.thinkAbout,
        question: pt.question,
      })),
      firstDraft: firstDraft.trim(),
      finalDraft: revisedDraft.trim(),
      aiSuggestedFinalVersion: finalReview?.suggestedFinalVersion ?? revisedDraft.trim(),
      fixedByStudent: finalReview?.fixedByStudent ?? [],
      remainingDifferences: finalReview?.remainingDifferences ?? [],
      reflectionNote: reflectionNote.trim(),
      aiHelpSummary,
      whyOpened,
      koreanHelpUsed: koreanHelpEnabled,
      checkAgainUsed,
      usedFallback,
      feedbackSource: usedFallback ? 'demo-fallback' : 'gemini',
    };

    try {
      const res = await fetch('/api/records', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || 'Could not save record.');
      }
      const data = await res.json();
      setMyRecords((prev) => [data.record, ...prev]);
      setHasSavedCurrent(true);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save record.');
    } finally {
      setIsSavingRecord(false);
    }
  };

  const handleStartNextStory = () => {
    const nextLevel = checkAgainResult?.nextLevel ?? supportLevel;
    resetCurrentWritingSession('');
    setSupportLevel(nextLevel);
    setActiveStoryLevel(nextLevel);
    setScreen('start');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleTeacherVerified = async (token: string, email: string) => {
    setTeacherToken(token);
    setTeacherEmail(email);
    setScreen('teacher');
    setIsLoadingTeacher(true);
    try {
      const res = await fetch(`/api/records?teacherToken=${encodeURIComponent(token)}`);
      if (res.ok) {
        const data = await res.json();
        setTeacherRecords(Array.isArray(data.records) ? data.records : []);
      }
    } finally {
      setIsLoadingTeacher(false);
    }
  };

  const handleJumpStep = (step: 1 | 2 | 3 | 4 | 5 | 6) => {
    if (step === 3 && !feedback && !isLoadingHint && firstDraft.trim()) {
      requestCoachFeedback();
      return;
    }
    const map: Record<1 | 2 | 3 | 4 | 5 | 6, AppScreen> = {
      1: 'step1',
      2: 'step2',
      3: 'step3',
      4: 'step4',
      5: 'finalReview',
      6: 'step5',
    };
    setScreen(map[step]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const step1HasPII = checkPrivacy(
    `${plan.who} ${plan.where} ${plan.whatHappened} ${plan.howFelt} ${plan.whatNext} ${plan.howEnded}`
  ).hasPII;
  const step2HasPII = checkPrivacy(firstDraft).hasPII;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <TopBar
        screen={screen}
        supportLevel={
          screen.startsWith('step') || screen === 'checkAgain' || screen === 'finalReview'
            ? activeStoryLevel
            : supportLevel
        }
        onGoHome={() => setScreen('start')}
        onGoRecords={() => {
          fetchMyRecords();
          setScreen('records');
        }}
        onStartQuick={screen === 'records' ? handleStartNewWriting : handleStartWriting}
        onJumpStep={handleJumpStep}
        maxReachedStep={maxReachedStep}
      />

      <main className="flex-1">
        {screen === 'start' && (
          <StartScreen
            topics={TOPIC_SCENES}
            selectedTopicId={selectedTopicId}
            onSelectTopic={handleSelectTopic}
            studentName={studentName}
            onChangeStudentName={setStudentName}
            supportLevel={supportLevel}
            onChangeSupportLevel={setSupportLevel}
            onStartWriting={handleStartWriting}
            onOpenTeacherPrompt={() => setTeacherModalOpen(true)}
            recordCount={myRecords.length}
            onOpenRecords={() => {
              fetchMyRecords();
              setScreen('records');
            }}
          />
        )}

        {screen === 'step1' && (
          <Step1Plan
            key={`step1-${writingSessionKey}`}
            topic={activeTopic}
            plan={plan}
            onChangePlan={setPlan}
          />
        )}

        {screen === 'step2' && (
          <Step2Draft
            key={`step2-${writingSessionKey}`}
            topic={activeTopic}
            plan={plan}
            supportLevel={activeStoryLevel}
            draft={firstDraft}
            onChangeDraft={(val) => {
              setFirstDraft(val);
              if (feedback) {
                setFeedback(null);
              }
              if (hintError) {
                setHintError('');
              }
            }}
          />
        )}

        {screen === 'step3' && (
          <Step3Hint
            key={`step3-${writingSessionKey}-${feedback ? 'loaded' : 'empty'}`}
            draft={firstDraft}
            feedback={feedback}
            isLoading={isLoadingHint}
            errorMessage={hintError}
            koreanHelpEnabled={koreanHelpEnabled}
            onToggleKoreanHelp={() => setKoreanHelpEnabled((prev) => !prev)}
            onOpenWhy={() => setWhyOpened(true)}
            onRetryHint={requestCoachFeedback}
          />
        )}

        {screen === 'step4' && (
          <Step4Rewrite
            key={`step4-${writingSessionKey}`}
            firstDraft={firstDraft}
            revisedDraft={revisedDraft}
            onChangeRevisedDraft={(val) => {
              setRevisedDraft(val);
              if (finalReview) setFinalReview(null);
            }}
            feedback={feedback}
            koreanHelpEnabled={koreanHelpEnabled}
            onToggleKoreanHelp={() => setKoreanHelpEnabled((prev) => !prev)}
            isCheckingAgain={isCheckingAgain}
            onBackToFeedback={() => setScreen('step3')}
            onCheckAgain={handleCheckAgain}
            onFinishWriting={requestFinalReview}
          />
        )}

        {screen === 'checkAgain' && (
          <StepCheckAgain
            key={`checkAgain-${writingSessionKey}`}
            feedback={feedback}
            checkResult={checkAgainResult}
            errorMessage={checkAgainError}
            onRetryCheckAgain={handleCheckAgain}
            koreanHelpEnabled={koreanHelpEnabled}
            onToggleKoreanHelp={() => setKoreanHelpEnabled((prev) => !prev)}
            onOpenWhy={() => setWhyOpened(true)}
          />
        )}

        {screen === 'finalReview' && (
          <StepFinalReview
            key={`finalReview-${writingSessionKey}`}
            revisedDraft={revisedDraft}
            review={finalReview}
            isLoading={isLoadingFinalReview}
            koreanHelpEnabled={koreanHelpEnabled}
            onToggleKoreanHelp={() => setKoreanHelpEnabled((prev) => !prev)}
            reflectionNote={reflectionNote}
            onChangeReflectionNote={setReflectionNote}
            onRetryReview={requestFinalReview}
          />
        )}

        {screen === 'step5' && (
          <Step5Finish
            key={`step5-${writingSessionKey}`}
            topic={activeTopic}
            firstDraft={firstDraft}
            finalDraft={revisedDraft}
            finalReview={finalReview}
            supportLevelUsed={activeStoryLevel}
            feedbackPoints={feedback?.feedbackPoints ?? []}
            whyOpened={whyOpened}
            koreanHelpUsed={koreanHelpEnabled}
            checkAgainUsed={checkAgainUsed}
            reflectionNote={reflectionNote}
            onChangeReflectionNote={setReflectionNote}
            isSaving={isSavingRecord}
            hasSaved={hasSavedCurrent}
            saveError={saveError}
            onSaveRecord={handleSaveRecord}
            onStartNextStory={handleStartNextStory}
            usedFallback={Boolean(
              feedback?.usedFallback || checkAgainResult?.usedFallback || finalReview?.usedFallback
            )}
          />
        )}

        {screen === 'records' && (
          <RecordsView
            records={myRecords}
            studentName={studentName}
            isLoading={isLoadingRecords}
            onStartNew={handleStartNewWriting}
          />
        )}

        {screen === 'teacher' && teacherToken && (
          <TeacherView
            records={teacherRecords}
            topics={TOPIC_SCENES}
            teacherEmail={teacherEmail}
            isLoading={isLoadingTeacher}
          />
        )}
      </main>

      {/* Bottom Navigation Bar */}
      {screen === 'step1' && (
        <BottomNav
          backLabel="Scenarios"
          nextLabel="Next: Draft"
          onBack={() => setScreen('start')}
          onNext={() => {
            setScreen('step2');
            setMaxReachedStep((prev) => Math.max(prev, 2));
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          nextDisabled={step1HasPII}
        />
      )}

      {screen === 'step2' && (
        <BottomNav
          backLabel="Back: Plan"
          nextLabel="Next: AI Feedback"
          onBack={() => setScreen('step1')}
          onNext={() => {
            if (isLoadingHint) return;
            if (feedback && revisedDraft) {
              setScreen('step3');
            } else {
              requestCoachFeedback();
            }
          }}
          nextDisabled={!firstDraft.trim() || step2HasPII}
          isBusy={isLoadingHint}
        />
      )}

      {screen === 'step3' && (
        <BottomNav
          backLabel="Back: Draft"
          nextLabel="Next: Rewrite"
          onBack={() => setScreen('step2')}
          onNext={() => {
            if (!revisedDraft.trim()) {
              setRevisedDraft(firstDraft);
            }
            setScreen('step4');
            setMaxReachedStep((prev) => Math.max(prev, 4));
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          nextDisabled={isLoadingHint || !feedback}
        />
      )}

      {screen === 'checkAgain' && (
        <BottomNav
          backLabel="Back: Edit Story"
          nextLabel="Next: Final AI Review"
          onBack={() => setScreen('step4')}
          onNext={requestFinalReview}
        />
      )}

      {screen === 'finalReview' && (
        <BottomNav
          backLabel={checkAgainResult ? 'Back: Check Again' : 'Back: Rewrite'}
          nextLabel="Next: Finish"
          onBack={() => setScreen(checkAgainResult ? 'checkAgain' : 'step4')}
          onNext={handleFinishWriting}
          nextDisabled={isLoadingFinalReview || !finalReview}
        />
      )}

      {screen === 'step5' && (
        <BottomNav
          backLabel="Back: Final AI Review"
          nextLabel="My Records"
          onBack={() => setScreen('finalReview')}
          onNext={() => {
            fetchMyRecords();
            setScreen('records');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      )}

      <TeacherAuthModal
        isOpen={teacherModalOpen}
        onClose={() => setTeacherModalOpen(false)}
        onVerified={handleTeacherVerified}
      />
    </div>
  );
}
