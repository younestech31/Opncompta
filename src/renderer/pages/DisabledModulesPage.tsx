import React, { useState } from 'react';
import { Ban, BookOpen, ChevronDown, ChevronUp, ShieldAlert } from 'lucide-react';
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
  const [expandedReasons, setExpandedReasons] = useState<Record<string, boolean>>({});

  const toggleViewReasonOnly = (featureKey: DisabledFeatureKey) => {
    setExpandedReasons((prev) => ({
      ...prev,
      [featureKey]: !prev[featureKey],
    }));
  };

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
          تبقى هذه المسارات مقفلة برمجياً. يمكنك قراءة السبب والمرجع القانوني دون أثر على السجل، أو إجراء اختبار الرفض الصارم الذي يرمي{' '}
          <span className="font-mono-num">DomainComplianceError</span> ويدوّن صفاً في <span className="font-mono-num">compliance_attempts</span>.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        {DISABLED_FEATURE_STUBS.map((stub) => {
          const isReasonOpen = Boolean(expandedReasons[stub.featureKey]);
          return (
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

                {isReasonOpen && (
                  <div
                    data-testid={`reason-panel-${stub.featureKey}`}
                    className="mt-2 p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700 space-y-1"
                  >
                    <div className="font-bold text-slate-900">التعليل القانوني (عرض فقط — دون تسجيل مخالفة):</div>
                    <div>
                      الحالة: <span className="font-mono-num font-semibold">{stub.status}</span> — المرجع:{' '}
                      <span className="font-mono-num">{stub.openQuestionRef}</span>
                    </div>
                    <div>
                      الأقسام المتعارضة: <span className="font-medium">{stub.sectionRefs}</span>
                    </div>
                    <div>
                      القاعدة السارية: تبقى الأقسام 1–4 مقدّمة على 5–14، ولا يُفتح هذا المسار في أي سير عمل عادي.
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 text-slate-500">
                    <Ban className="w-3.5 h-3.5" /> ميزة معطّلة في v1
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid={`view-reason-${stub.featureKey}`}
                      onClick={() => toggleViewReasonOnly(stub.featureKey)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-medium hover:bg-slate-50"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>عرض السبب فقط (دون تسجيل مخالفة)</span>
                      {isReasonOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                    </button>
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
                <p className="text-[11px] text-slate-500">
                  تنبيه: النقر على «اختبار الرفض وتسجيل المخالفة» يطلق استثناء{' '}
                  <span className="font-mono-num">DomainComplianceError</span> (<span className="font-mono-num">ERR_STUB_{stub.featureKey}</span>)
                  ويسجّل محاولة مرفوضة في جدول <span className="font-mono-num">compliance_attempts</span>.
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
