import React from 'react';
import { Ban, ShieldAlert } from 'lucide-react';
import { NotaryService } from '../../db/repositories/notaryService';
import { DISABLED_FEATURE_STUBS, DisabledFeatureKey } from '../../domain/stubs';

interface DisabledModulesPageProps {
  service: NotaryService;
  operatorName: string;
  onRefresh: () => void;
  onError: (err: unknown) => void;
}

export const DisabledModulesPage: React.FC<DisabledModulesPageProps> = ({
  service,
  operatorName,
  onRefresh,
  onError,
}) => {
  const handleAttemptStub = (featureKey: DisabledFeatureKey) => {
    try {
      service.invokeStub(featureKey, operatorName);
    } catch (err) {
      onRefresh();
      onError(err);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">الوحدات المعطلة والمحظورة والمؤجلة للإصدار الثاني</h2>
        <p className="text-xs text-slate-600 mt-1">
          طبقاً لترتيب المرجعية (الأقسام 1–4 مقدّمة على 5–14) وقرارات الموثق وملف <span className="font-mono-num">OPEN_QUESTIONS.md</span>،
          تبقى هذه المسارات مقفلة برمجياً وتُسجَّل كل محاولة لتفعيلها في سجل الامتثال.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        {DISABLED_FEATURE_STUBS.map((stub) => (
          <div
            key={stub.featureKey}
            className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{stub.titleAr}</h3>
                  <div className="text-[11px] text-slate-500">{stub.titleFr}</div>
                </div>
                <span
                  className={`font-mono-num text-[11px] font-semibold ${
                    stub.status === 'PERMANENTLY_PROHIBITED'
                      ? 'text-red-700'
                      : stub.status === 'DISABLED_CONFLICT'
                      ? 'text-amber-800'
                      : 'text-slate-600'
                  }`}
                >
                  {stub.status}
                </span>
              </div>
              <p className="text-slate-700 leading-relaxed">{stub.reasonAr}</p>
              <div className="text-[11px] text-slate-500">
                المراجع: {stub.sectionRefs} · <span className="font-mono-num">{stub.openQuestionRef}</span>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-slate-500">
                <Ban className="w-3.5 h-3.5" /> ميزة معطّلة في v1
              </span>
              <button
                type="button"
                data-testid={`test-stub-${stub.featureKey}`}
                onClick={() => handleAttemptStub(stub.featureKey)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-800 font-medium hover:bg-red-100"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>اختبار الرفض وتسجيل المخالفة</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
