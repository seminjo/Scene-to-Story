import { useState } from 'react';
import { ChevronDown, ChevronUp, PenLine } from 'lucide-react';
import type { StoryRecord } from '../types/story';

interface RecordsViewProps {
  records: StoryRecord[];
  studentName: string;
  isLoading: boolean;
  onStartNew: () => void;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function RecordsView({
  records,
  studentName,
  isLoading,
  onStartNew,
}: RecordsViewProps) {
  const [expandedId, setExpandedId] = useState<string | null>(records[0]?.id ?? null);

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs text-slate-500">
            Scene to Story! · {studentName || 'My Workspace'}
          </p>
          <h1 className="font-display text-3xl font-bold text-slate-900">My Records</h1>
        </div>

        <button
          type="button"
          onClick={onStartNew}
          className="min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl flex items-center gap-2 transition-colors"
        >
          <PenLine className="w-4 h-4" aria-hidden="true" />
          <span>New Writing</span>
        </button>
      </div>

      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-600">
          Loading your saved stories...
        </div>
      ) : records.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <h2 className="font-display text-xl font-bold text-slate-900">
            No saved stories yet
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Finish a story and press “Save to My Records” to keep your Before and After drafts here.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {records.map((rec) => {
            const isOpen = expandedId === rec.id;
            const feedbackCount =
              typeof rec.feedbackCount === 'number'
                ? rec.feedbackCount
                : Array.isArray(rec.feedbackPoints)
                ? rec.feedbackPoints.length
                : 0;

            return (
              <article
                key={rec.id}
                className="bg-white border border-slate-200 rounded-2xl overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(isOpen ? null : rec.id)}
                  className="w-full min-h-[60px] px-5 py-4 text-left flex items-center justify-between gap-4 hover:bg-slate-50 transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <h2 className="text-base font-bold text-slate-900 truncate">
                      {rec.topicTitle}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                      <span>{formatDate(rec.date)}</span>
                      <span aria-hidden="true">·</span>
                      <span>Level {rec.supportLevel}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {feedbackCount} {feedbackCount === 1 ? 'feedback point' : 'feedback points'}
                      </span>
                      {rec.usedFallback && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700 font-semibold">Demo Feedback Mode</span>
                        </>
                      )}
                    </div>
                  </div>
                  {isOpen ? (
                    <ChevronUp className="w-5 h-5 text-slate-400 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-5 h-5 text-slate-400 shrink-0" aria-hidden="true" />
                  )}
                </button>

                {isOpen && (
                  <div className="px-5 pb-5 pt-2 border-t border-slate-100 space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                        <p className="text-xs font-bold text-slate-600">Before · First Draft</p>
                        <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                          {rec.firstDraft}
                        </p>
                      </div>
                      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                        <p className="text-xs font-bold text-blue-700">My Revision</p>
                        <p className="text-sm text-slate-900 leading-relaxed whitespace-pre-wrap">
                          {rec.finalDraft}
                        </p>
                      </div>
                      {rec.aiSuggestedFinalVersion && (
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                          <p className="text-xs font-bold text-slate-800">
                            {rec.usedFallback ? 'Suggested Final Version' : 'AI Suggested Final Version'}
                          </p>
                          <p className="text-sm text-slate-900 leading-relaxed whitespace-pre-wrap">
                            {rec.aiSuggestedFinalVersion}
                          </p>
                        </div>
                      )}
                    </div>

                    {Array.isArray(rec.feedbackPoints) && rec.feedbackPoints.length > 0 && (
                      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                        <p className="font-bold text-slate-700">
                          {rec.usedFallback ? 'Demo Feedback Points (Practice)' : 'AI Feedback Points'}
                        </p>
                        <ul className="space-y-1 text-slate-600">
                          {rec.feedbackPoints.map((pt, i) => (
                            <li key={i}>
                              <span className="font-semibold text-slate-800">{pt.category}:</span>{' '}
                              {pt.summaryTag}
                              {pt.yourSentence ? ` (“${pt.yourSentence}”)` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {((Array.isArray(rec.fixedByStudent) && rec.fixedByStudent.length > 0) ||
                      (Array.isArray(rec.remainingDifferences) &&
                        rec.remainingDifferences.length > 0)) && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-600">
                        {Array.isArray(rec.fixedByStudent) && rec.fixedByStudent.length > 0 && (
                          <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-1">
                            <p className="font-bold text-emerald-900">What I fixed by myself</p>
                            <ul className="space-y-0.5 text-slate-800">
                              {rec.fixedByStudent.map((item, i) => (
                                <li key={i}>✓ {item}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {Array.isArray(rec.remainingDifferences) &&
                          rec.remainingDifferences.length > 0 && (
                            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                              <p className="font-bold text-slate-700">Remaining Differences</p>
                              <ul className="space-y-0.5 text-slate-600">
                                {rec.remainingDifferences.map((diff, i) => (
                                  <li key={i}>
                                    <span className="font-semibold text-slate-800">
                                      “{diff.phrase}”:
                                    </span>{' '}
                                    {diff.explanation}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-600">
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                        <p className="font-bold text-slate-700 mb-1">Student Reflection</p>
                        <p>{rec.reflectionNote || 'No reflection note added.'}</p>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                        <p className="font-bold text-slate-700">Writing Support Details</p>
                        <p>
                          Why?: {rec.whyOpened ? 'Yes' : 'No'} · Korean Help:{' '}
                          {rec.koreanHelpUsed ? 'ON' : 'OFF'} · Check Again:{' '}
                          {rec.checkAgainUsed ? 'Yes' : 'No'}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
