import React from 'react';
import {
  AlertTriangle,
  BookOpen,
  Building2,
  Calculator,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Home,
  Receipt,
  ShieldAlert,
  Ban,
  X,
} from 'lucide-react';
import { AppFeedback, NavTabId } from '../types';

interface NavItem {
  id: NavTabId;
  labelAr: string;
  labelFr: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'today', labelAr: 'اليوم والتنبيهات', labelFr: 'Aujourd’hui', icon: Home },
  { id: 'receipts', labelAr: 'القبض والودائع والوصولات', labelFr: 'Encaissements & Reçus', icon: Receipt },
  { id: 'instruments', labelAr: 'الصكوك والتسوية الجبائية', labelFr: 'Chèques & Règlement SDC', icon: FileText },
  { id: 'statements', labelAr: 'كشوف الخزينة والمطابقة', labelFr: 'Relevés & Rapprochement', icon: FileSpreadsheet },
  { id: 'dossiers', labelAr: 'الملفات والأطراف', labelFr: 'Dossiers & Parties', icon: FolderKanban },
  { id: 'tariffs', labelAr: 'التعريفة والحاسبة', labelFr: 'Tarif & Calculateur', icon: Calculator },
  { id: 'journal', labelAr: 'اليومية وسجل المخالفات', labelFr: 'Journal & Conformité', icon: BookOpen },
  { id: 'setup', labelAr: 'إعداد المكتب والنسخ المشفر', labelFr: 'Cabinet & Sauvegarde', icon: Building2 },
  { id: 'stubs', labelAr: 'الوحدات المعطلة والمؤجلة', labelFr: 'Modules bloqués', icon: Ban },
];

interface LayoutRtlProps {
  activeTab: NavTabId;
  onSelectTab: (tab: NavTabId) => void;
  notaryName: string;
  wilayaTreasury: string;
  operatorName: string;
  onChangeOperatorName: (name: string) => void;
  configTodoCount: number;
  blockedAttemptsCount: number;
  feedback: AppFeedback | null;
  onDismissFeedback: () => void;
  children: React.ReactNode;
}

export const LayoutRtl: React.FC<LayoutRtlProps> = ({
  activeTab,
  onSelectTab,
  notaryName,
  wilayaTreasury,
  operatorName,
  onChangeOperatorName,
  configTodoCount,
  blockedAttemptsCount,
  feedback,
  onDismissFeedback,
  children,
}) => {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex" dir="rtl">
      {/* Sidebar */}
      <aside className="no-print w-64 shrink-0 bg-white border-l border-slate-200 flex flex-col">
        <div className="px-5 py-5 border-b border-slate-200">
          <div className="text-xs font-medium text-teal-800 tracking-wide">محاسبة التوثيق الجزائري</div>
          <h1 className="text-base font-bold text-slate-900 mt-1 leading-snug">
            خزينة الموثق <span className="text-slate-500 font-normal">(SDC · OPN)</span>
          </h1>
          <div className="mt-2 text-xs text-slate-600 leading-relaxed">
            فصل صارم لحساب الزبائن وحساب المكتب — القانون 06-02
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="التنقل الرئيسي">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`nav-${item.id}`}
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-right transition-colors ${
                  isActive
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-teal-300' : 'text-slate-500'}`} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium leading-tight truncate">{item.labelAr}</div>
                  <div className={`text-[11px] truncate ${isActive ? 'text-slate-300' : 'text-slate-500'}`}>
                    {item.labelFr}
                  </div>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 bg-slate-50/70 text-xs text-slate-600 space-y-1.5">
          <div className="flex items-center justify-between">
            <span>التاريخ المعتمد:</span>
            <span className="font-mono-num text-slate-800 font-medium">ميلادي (ISO)</span>
          </div>
          <div className="flex items-center justify-between">
            <span>الوحدة النقدية:</span>
            <span className="font-medium text-slate-800">دج (سنتيم صحيح)</span>
          </div>
          <div className="flex items-center justify-between">
            <span>محاولات مخالفة مسجلة:</span>
            <span className={`font-mono-num font-semibold ${blockedAttemptsCount > 0 ? 'text-red-700' : 'text-slate-800'}`}>
              {blockedAttemptsCount}
            </span>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (Single Row) */}
        <header className="no-print h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0 flex items-center gap-3 text-sm">
            <span className="font-semibold text-slate-900 truncate">{notaryName}</span>
            <span className="text-slate-300">·</span>
            <span className="text-slate-600 truncate">{wilayaTreasury}</span>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <label className="flex items-center gap-2 text-xs text-slate-600">
              <span>المشغّل (Opérateur):</span>
              <input
                type="text"
                value={operatorName}
                onChange={(e) => onChangeOperatorName(e.target.value)}
                data-testid="operator-name-input"
                className="w-52 px-2.5 py-1.5 text-xs text-slate-900 bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:border-slate-900"
                placeholder="اسم الموثق أو الكاتب المفوض"
              />
            </label>

            {configTodoCount > 0 && (
              <button
                type="button"
                onClick={() => onSelectTab('tariffs')}
                data-testid="header-config-todo-btn"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 transition-colors"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
                <span>مراجعة CONFIG_TODO ({configTodoCount})</span>
              </button>
            )}
          </div>
        </header>

        {/* Feedback Banner */}
        {feedback && (
          <div className="no-print px-6 pt-4">
            <div
              role="alert"
              data-testid="app-feedback-banner"
              className={`px-4 py-3 rounded-lg border flex items-start justify-between gap-3 text-sm ${
                feedback.type === 'error'
                  ? 'bg-red-50 border-red-300 text-red-900'
                  : feedback.type === 'warning'
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-teal-50 border-teal-300 text-teal-900'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {feedback.type === 'error' ? (
                  <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 text-red-700" />
                ) : feedback.type === 'warning' ? (
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-700" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-teal-700" />
                )}
                <div>
                  {feedback.ruleCode && (
                    <span className="font-mono-num text-xs font-semibold ml-2">[{feedback.ruleCode}]</span>
                  )}
                  <span>{feedback.message}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={onDismissFeedback}
                className="p-0.5 rounded hover:bg-black/5"
                aria-label="إغلاق الإشعار"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Active Workspace */}
        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
};
