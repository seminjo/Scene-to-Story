import { AlertCircle } from 'lucide-react';

export function DemoFallbackNotice() {
  return (
    <div
      role="status"
      className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-950"
    >
      <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
      <div className="space-y-1">
        <p className="font-bold text-amber-900">
          Demo Feedback Mode · 데모용 백업 피드백
        </p>
        <p className="text-amber-900 leading-relaxed">
          Coach Pic could not connect to AI right now, so a prepared practice feedback is being shown.
        </p>
        <p className="text-amber-900/80 leading-relaxed">
          현재 AI 연결이 어려워 미리 준비된 연습용 피드백을 보여드리고 있습니다.
        </p>
      </div>
    </div>
  );
}
