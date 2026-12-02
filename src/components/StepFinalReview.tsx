import { Check, Languages, RefreshCw } from 'lucide-react';
import type { FinalReviewResult } from '../types/story';
import { computeWordDiff } from '../utils/privacyCheck';
import { DemoFallbackNotice } from './DemoFallbackNotice';

interface StepFinalReviewProps {
  revisedDraft: string;
  review: FinalReviewResult | null;
  isLoading: boolean;
  koreanHelpEnabled: boolean;
  onToggleKoreanHelp: () => void;
  reflectionNote: string;
  onChangeReflectionNote: (note: string) => void;
  onRetryReview: () => void;
}

export function StepFinalReview({
  revisedDraft,
  review,
  isLoading,
  koreanHelpEnabled,
  onToggleKoreanHelp,
  reflectionNote,
  onChangeReflectionNote,
  onRetryReview,
}: StepFinalReviewProps) {
  if (isLoading) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
          <h1 className="font-display text-xl font-bold text-slate-900">
            Preparing your Final AI Review...
          </h1>
          <p className="text-sm text-slate-600">
            Coach Pic is comparing your revised story and checking for small differences.
          </p>
        </div>
      </div>
    );
  }

  if (!review) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-4">
          <h1 className="font-display text-xl font-bold text-slate-900">
            Could not load Final AI Review
          </h1>
          <p className="text-sm text-slate-600">
            Your revised story is safe. Press below to run the Final AI Review.
          </p>
          <button
            type="button"
            onClick={onRetryReview}
            className="min-h-[44px] px-5 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl inline-flex items-center gap-2"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>Try Final AI Review</span>
          </button>
        </div>
      </div>
    );
  }

  const { beforeTokens, afterTokens } = computeWordDiff(
    revisedDraft,
    review.suggestedFinalVersion
  );
  const hasDifferences =
    beforeTokens.some((t) => t.kind === 'removed') ||
    afterTokens.some((t) => t.kind === 'added');

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Header & Korean Help Toggle */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500">Step 5 · Final AI Review</p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
              Final AI Review
            </h1>
          </div>

          <button
            type="button"
            aria-pressed={koreanHelpEnabled}
            onClick={onToggleKoreanHelp}
            className={`min-h-[40px] px-3.5 py-1.5 text-xs font-semibold rounded-xl border flex items-center gap-1.5 transition-colors ${
              koreanHelpEnabled
                ? 'bg-blue-600 border-blue-600 text-white'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Languages className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{koreanHelpEnabled ? '한국어 도움 ON' : '한국어 도움 OFF'}</span>
          </button>
        </div>

        {review.usedFallback ? (
          <DemoFallbackNotice />
        ) : (
          <div className="p-3.5 rounded-xl bg-amber-50/80 border border-amber-200 space-y-1 text-xs sm:text-sm text-amber-950">
            <p className="font-semibold">
              AI can make mistakes. Use this version to compare and learn.
            </p>
            <p className="text-xs text-amber-900/85">
              AI도 실수할 수 있어요. 정답을 외우기보다 내 글과 비교하며 확인해 보세요.
            </p>
          </div>
        )}
      </div>

      {/* Comparison: Your Revised Version vs AI Suggested Final Version */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <h2 className="font-bold text-slate-800">Your Revised Version</h2>
            <span className="text-slate-400">Different parts highlighted</span>
          </div>
          <p className="text-sm sm:text-base leading-relaxed text-slate-800 whitespace-pre-wrap">
            {beforeTokens.map((tok, idx) => (
              <span key={idx}>
                {tok.kind === 'removed' ? (
                  <mark className="bg-amber-100 text-amber-950 px-1 rounded font-medium">
                    {tok.text}
                  </mark>
                ) : (
                  <span>{tok.text}</span>
                )}{' '}
              </span>
            ))}
          </p>
        </section>

        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <h2 className="font-bold text-blue-700">
              {review.usedFallback ? 'Suggested Final Version' : 'AI Suggested Final Version'}
            </h2>
            <span className="text-slate-400">
              {review.usedFallback ? 'Practice comparison' : 'Suggested changes highlighted'}
            </span>
          </div>
          <p className="text-sm sm:text-base leading-relaxed text-slate-900 whitespace-pre-wrap">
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
          {!hasDifferences && (
            <div className="text-xs text-emerald-800 font-medium pt-1 space-y-0.5">
              <p>No major correction is needed.</p>
              <p className="text-emerald-700/90">추가로 수정해야 할 주요 오류가 없습니다.</p>
            </div>
          )}
        </section>
      </div>

      {/* Positive Section: What you fixed by yourself */}
      <section className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-5 space-y-2.5">
        <h2 className="font-display text-lg font-bold text-emerald-950">
          What you fixed by yourself
        </h2>
        {review.fixedByStudent.length > 0 ? (
          <ul className="space-y-1.5 text-sm text-slate-900">
            {review.fixedByStudent.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-700">
            You kept your story meaning clear. Compare the two versions above to check small details.
          </p>
        )}
      </section>

      {/* Remaining Differences Explanation */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900">
            What was still different?
          </h2>
          <p className="text-xs text-slate-500">
            Compare these small details between your revised story and the suggested version.
          </p>
        </div>

        {review.remainingDifferences.length > 0 ? (
          <ol className="space-y-2.5 text-sm">
            {review.remainingDifferences.map((diff, idx) => (
              <li
                key={idx}
                className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1"
              >
                <p className="font-semibold text-slate-900">
                  {idx + 1}. “{diff.phrase}”
                </p>
                <p className="text-slate-700">{diff.explanation}</p>
                {koreanHelpEnabled && diff.koreanExplanation && (
                  <p className="text-xs text-blue-800 pt-1 border-t border-slate-200/70">
                    {diff.koreanExplanation}
                  </p>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <div className="space-y-1">
            <p className="text-sm font-medium text-slate-800">
              No major correction is needed.
            </p>
            <p className="text-xs text-slate-600">
              추가로 수정해야 할 주요 오류가 없습니다.
            </p>
          </div>
        )}
      </section>

      {/* Final Reflection Input (Student writes it themselves) */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <div>
          <label
            htmlFor="final-review-reflection"
            className="block font-display text-lg font-bold text-slate-900"
          >
            What did you notice after comparing the two versions?
          </label>
          <p className="text-xs text-slate-600 mt-0.5">
            두 문장을 비교하고 새롭게 알게 된 점은 무엇인가요?
          </p>
        </div>
        <textarea
          id="final-review-reflection"
          value={reflectionNote}
          onChange={(e) => onChangeReflectionNote(e.target.value)}
          rows={3}
          placeholder="I noticed I needed 'an' before 'umbrella' and past tense verbs like 'waited'."
          className="w-full p-3.5 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400"
        />
      </section>
    </div>
  );
}
