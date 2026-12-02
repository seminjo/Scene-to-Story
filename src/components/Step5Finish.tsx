import { useState } from 'react';
import { BookOpen, Check, Save, Sparkles } from 'lucide-react';
import type { FeedbackPoint, FinalReviewResult, SupportLevel, TopicScene } from '../types/story';
import { computeWordDiff } from '../utils/privacyCheck';
import { DemoFallbackNotice } from './DemoFallbackNotice';

interface Step5FinishProps {
  topic: TopicScene;
  firstDraft: string;
  finalDraft: string;
  finalReview: FinalReviewResult | null;
  supportLevelUsed: SupportLevel;
  feedbackPoints: FeedbackPoint[];
  whyOpened: boolean;
  koreanHelpUsed: boolean;
  checkAgainUsed: boolean;
  reflectionNote: string;
  onChangeReflectionNote: (note: string) => void;
  isSaving: boolean;
  hasSaved: boolean;
  saveError: string;
  onSaveRecord: () => void;
  onStartNextStory: () => void;
  usedFallback?: boolean;
}

export function Step5Finish({
  topic,
  firstDraft,
  finalDraft,
  finalReview,
  supportLevelUsed,
  feedbackPoints,
  whyOpened,
  koreanHelpUsed,
  checkAgainUsed,
  reflectionNote,
  onChangeReflectionNote,
  isSaving,
  hasSaved,
  saveError,
  onSaveRecord,
  onStartNextStory,
  usedFallback = false,
}: Step5FinishProps) {
  const [showSample, setShowSample] = useState(false);
  const { beforeTokens, afterTokens } = computeWordDiff(firstDraft, finalDraft);
  const suggestedText = finalReview?.suggestedFinalVersion || finalDraft;
  const { afterTokens: suggestedTokens } = computeWordDiff(finalDraft, suggestedText);

  const fixedByStudent = finalReview?.fixedByStudent ?? [];
  const remainingDifferences = finalReview?.remainingDifferences ?? [];
  const isFallbackMode = usedFallback || Boolean(finalReview?.usedFallback);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header Summary */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>Step 6 · Finish & Reflect</span>
          <span className="font-mono tabular-nums">{topic.title}</span>
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
          Great job on your story!
        </h1>
        <p className="text-sm text-slate-600">
          See your Before draft, My Revision, and the{' '}
          {isFallbackMode ? 'Suggested Final Version' : 'AI Suggested Final Version'} side by side.
        </p>
        {isFallbackMode && <DemoFallbackNotice />}
      </div>

      {/* Three Versions: Before / My Revision / AI Suggested Final Version */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-slate-700">Before</span>
            <span className="text-slate-400">First draft</span>
          </div>
          <p className="text-sm leading-relaxed text-slate-700 whitespace-pre-wrap">
            {beforeTokens.map((tok, idx) => (
              <span key={idx}>
                {tok.kind === 'removed' ? (
                  <del className="bg-rose-50 text-rose-800 px-1 rounded">{tok.text}</del>
                ) : (
                  <span>{tok.text}</span>
                )}{' '}
              </span>
            ))}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-blue-700">My Revision</span>
            <span className="text-slate-400">Your changes</span>
          </div>
          <p className="text-sm leading-relaxed text-slate-900 whitespace-pre-wrap">
            {afterTokens.map((tok, idx) => (
              <span key={idx}>
                {tok.kind === 'added' ? (
                  <ins className="bg-emerald-100 text-emerald-950 font-semibold px-1 rounded no-underline border-b border-emerald-500">
                    {tok.text}
                  </ins>
                ) : (
                  <span>{tok.text}</span>
                )}{' '}
              </span>
            ))}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-slate-900">
              {isFallbackMode ? 'Suggested Final Version' : 'AI Suggested Final Version'}
            </span>
            <span className="text-slate-400">For comparison</span>
          </div>
          <p className="text-sm leading-relaxed text-slate-900 whitespace-pre-wrap">
            {suggestedTokens.map((tok, idx) => (
              <span key={idx}>
                {tok.kind === 'added' ? (
                  <ins className="bg-blue-50 text-blue-950 font-semibold px-1 rounded no-underline border-b border-blue-400">
                    {tok.text}
                  </ins>
                ) : (
                  <span>{tok.text}</span>
                )}{' '}
              </span>
            ))}
          </p>
          <p className="text-[11px] text-slate-500 pt-1">
            {isFallbackMode
              ? 'Demo Feedback Mode: prepared practice comparison.'
              : 'AI can make mistakes. Use this version to compare and learn.'}
          </p>
        </div>
      </div>

      {/* Progress Summary + Student Reflection */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <h2 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-600" aria-hidden="true" />
            <span>My Learning Summary</span>
          </h2>

          {feedbackPoints.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-bold text-slate-600">
                {isFallbackMode ? 'Demo Feedback Points' : 'Original AI Feedback'}
              </p>
              <ul className="space-y-1.5 text-sm text-slate-800">
                {feedbackPoints.map((pt) => (
                  <li
                    key={pt.id}
                    className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2"
                  >
                    <span className="font-medium">{pt.summaryTag}</span>
                    <span className="text-xs text-slate-500">{pt.category}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {fixedByStudent.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-bold text-emerald-800">What I fixed by myself</p>
              <ul className="space-y-1 text-xs text-slate-800">
                {fixedByStudent.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {remainingDifferences.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-bold text-slate-700">Remaining differences checked</p>
              <ul className="space-y-1 text-xs text-slate-600">
                {remainingDifferences.map((diff, idx) => (
                  <li key={idx}>
                    <span className="font-semibold text-slate-800">“{diff.phrase}”:</span>{' '}
                    {diff.explanation}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <dl className="space-y-2 text-sm text-slate-700 pt-1">
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
              <dt className="text-slate-500">Feedback points</dt>
              <dd className="font-semibold font-mono tabular-nums">{feedbackPoints.length}</dd>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
              <dt className="text-slate-500">Used “Why?”</dt>
              <dd className="font-semibold text-slate-900">{whyOpened ? 'Yes' : 'No'}</dd>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
              <dt className="text-slate-500">Used Korean Help</dt>
              <dd className="font-semibold text-slate-900">{koreanHelpUsed ? 'ON' : 'OFF'}</dd>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
              <dt className="text-slate-500">Used Check Again</dt>
              <dd className="font-semibold text-slate-900">{checkAgainUsed ? 'Yes' : 'No'}</dd>
            </div>
            <div className="flex items-center justify-between py-1.5">
              <dt className="text-slate-500">Support level</dt>
              <dd className="font-semibold font-mono tabular-nums">Level {supportLevelUsed}</dd>
            </div>
          </dl>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <div>
            <label
              htmlFor="reflection-note"
              className="block font-display text-lg font-bold text-slate-900"
            >
              What did you notice after comparing the two versions?
            </label>
            <p className="text-xs text-slate-600 mt-0.5">
              두 문장을 비교하고 새롭게 알게 된 점은 무엇인가요?
            </p>
          </div>
          <textarea
            id="reflection-note"
            value={reflectionNote}
            onChange={(e) => onChangeReflectionNote(e.target.value)}
            rows={5}
            placeholder="I changed the verbs to the past tense and noticed I needed 'an' before 'umbrella'."
            className="w-full p-3.5 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400"
          />
        </div>
      </div>

      {/* Actions: Save + See a Sample (ONLY on Finish!) + Next Scenario */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        {saveError && (
          <p role="alert" className="text-sm text-rose-700 font-medium">
            {saveError}
          </p>
        )}

        <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3">
          <button
            type="button"
            disabled={isSaving || hasSaved}
            onClick={onSaveRecord}
            className={`min-h-[48px] px-5 py-3 text-sm font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors ${
              hasSaved
                ? 'bg-emerald-600 text-white'
                : 'bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60'
            }`}
          >
            {hasSaved ? (
              <>
                <Check className="w-4 h-4" aria-hidden="true" />
                <span>Saved to My Records</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" aria-hidden="true" />
                <span>{isSaving ? 'Saving...' : 'Save to My Records'}</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowSample((prev) => !prev)}
            className="min-h-[48px] px-5 py-3 text-sm font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl flex items-center justify-center gap-2 transition-colors"
          >
            <BookOpen className="w-4 h-4 text-slate-600" aria-hidden="true" />
            <span>{showSample ? 'Hide Sample Story' : 'See a Sample'}</span>
          </button>

          <button
            type="button"
            onClick={onStartNextStory}
            className="min-h-[48px] px-5 py-3 text-sm font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl sm:ml-auto transition-colors"
          >
            Start New Writing
          </button>
        </div>

        {showSample && (
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
            <p className="text-xs font-bold text-slate-700">
              Sample A2 Story · {topic.title}
            </p>
            <p className="text-sm sm:text-base leading-relaxed text-slate-800">
              {topic.sampleParagraph}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
