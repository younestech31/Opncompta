import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BookOpen,
  Building2,
  Calculator,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Home,
  Lock,
  Menu,
  Receipt,
  ShieldAlert,
  X,
} from 'lucide-react';
import { AccountCode } from '../../domain/errors';
import { AccountTabId, AppFeedback, SharedTabId } from '../types';

interface AccountNavItem {
  id: AccountTabId;
  labelAr: string;
  labelFr: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface SharedNavItem {
  id: SharedTabId;
  labelAr: string;
  labelFr: string;
  icon: React.ComponentType<{ className?: string }>;
}

const ACCOUNT_NAV_ITEMS: Record<AccountCode, AccountNavItem[]> = {
  SDC: [
    { id: 'today', labelAr: 'اليوم والتنبيهات — SDC', labelFr: 'Aujourd’hui SDC', icon: Home },
    { id: 'receipts', labelAr: 'قبض الودائع وقسيمة الإيداع', labelFr: 'Dépôts & Bordereaux SDC', icon: Receipt },
    { id: 'instruments', labelAr: 'الصكوك والتسوية الجبائية', labelFr: 'Règlement fiscal SDC', icon: FileText },
    { id: 'promoters', labelAr: 'المُرقون العقاريون والشيك الموحد', labelFr: 'Promoteurs · Chèque groupé SDC', icon: Building2 },
    { id: 'statements', labelAr: 'كشف ومطابقة SDC', labelFr: 'Relevé & Non attribués', icon: FileSpreadsheet },
    { id: 'journal', labelAr: 'يومية SDC وسجل الامتثال', labelFr: 'Journal & Conformité SDC', icon: BookOpen },
  ],
  OPN: [
    { id: 'today', labelAr: 'اليوم والتنبيهات — OPN', labelFr: 'Aujourd’hui OPN', icon: Home },
    { id: 'receipts', labelAr: 'القبض والوصولات والمؤونة', labelFr: 'Recettes, Reçus & Remb.', icon: Receipt },
    { id: 'instruments', labelAr: 'صكوك الصرف وسجل OPN', labelFr: 'Chèques émis & Registre OPN', icon: FileText },
    { id: 'statements', labelAr: 'كشف ومطابقة OPN', labelFr: 'Relevé & Rapprochement OPN', icon: FileSpreadsheet },
    { id: 'journal', labelAr: 'يومية OPN وسجل الامتثال', labelFr: 'Journal & Conformité OPN', icon: BookOpen },
  ],
};

const SHARED_NAV_ITEMS: SharedNavItem[] = [
  { id: 'lobby', labelAr: 'ردهة المكتب (قراءة فقط)', labelFr: 'Hall du cabinet (lecture)', icon: Eye },
  { id: 'dossiers', labelAr: 'الملفات والأطراف', labelFr: 'Dossiers & Parties', icon: FolderKanban },
  { id: 'tariffs', labelAr: 'التعريفة والحاسبة', labelFr: 'Tarif & Calculateur', icon: Calculator },
  { id: 'setup', labelAr: 'إعداد المكتب والنسخ المشفر', labelFr: 'Cabinet & Sauvegarde', icon: Building2 },
  { id: 'stubs', labelAr: 'الوحدات المعطلة والمؤجلة', labelFr: 'Modules bloqués', icon: Ban },
];

interface LayoutRtlProps {
  activeAccount: AccountCode | null;
  lastAccount: AccountCode;
  activeTab: AccountTabId | SharedTabId;
  onSelectAccount: (account: AccountCode) => void;
  onSelectAccountTab: (tab: AccountTabId) => void;
  onSelectSharedTab: (tab: SharedTabId) => void;
  sdcAccountNumber: string;
  opnAccountNumber: string;
  sdcIsDeficit: boolean;
  opnIsDeficit: boolean;
  announcement: string;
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
  activeAccount,
  lastAccount,
  activeTab,
  onSelectAccount,
  onSelectAccountTab,
  onSelectSharedTab,
  sdcAccountNumber,
  opnAccountNumber,
  sdcIsDeficit,
  opnIsDeficit,
  announcement,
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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  const closeMenuAfter = (fn: () => void) => {
    fn();
    setMobileMenuOpen(false);
  };

  const shellBg =
    activeAccount === 'SDC'
      ? 'bg-teal-50/35'
      : activeAccount === 'OPN'
      ? 'bg-indigo-50/35'
      : 'bg-slate-50';

  const topAccentBar =
    activeAccount === 'SDC'
      ? 'bg-teal-600'
      : activeAccount === 'OPN'
      ? 'bg-indigo-600'
      : 'bg-slate-400';

  const headerClasses =
    activeAccount === 'SDC'
      ? 'bg-teal-50/90 border-b-2 border-teal-600'
      : activeAccount === 'OPN'
      ? 'bg-indigo-50/90 border-b-2 border-indigo-600'
      : 'bg-white border-b border-slate-200';

  const workspaceFrameBorder =
    activeAccount === 'SDC'
      ? 'border-teal-300'
      : activeAccount === 'OPN'
      ? 'border-indigo-300'
      : 'border-slate-200';

  const activeScopeBadgeText =
    activeAccount === 'SDC'
      ? 'أنت الآن داخل: مساحة حساب ودائع الزبائن (SDC)'
      : activeAccount === 'OPN'
      ? 'أنت الآن داخل: مساحة حساب المكتب (OPN)'
      : activeTab === 'lobby'
      ? 'أنت الآن في: ردهة المكتب (قراءة فقط)'
      : 'قسم مشترك — خارج لون أي حساب';

  const activeScopeBadgeColor =
    activeAccount === 'SDC'
      ? 'text-teal-900'
      : activeAccount === 'OPN'
      ? 'text-indigo-900'
      : 'text-slate-700';

  return (
    <div
      className={`min-h-screen ${shellBg} text-slate-900 flex overflow-x-clip transition-colors duration-150`}
      dir="rtl"
      data-workspace-scope={activeAccount ?? 'SHARED'}
    >
      {/* Polite Screen-Reader Workspace Announcer */}
      <div role="status" aria-live="polite" data-testid="workspace-announcer" className="sr-only">
        {announcement}
      </div>

      {/* Mobile Drawer Backdrop */}
      {mobileMenuOpen && (
        <button
          type="button"
          aria-label="إغلاق القائمة الجانبية"
          onClick={() => setMobileMenuOpen(false)}
          className="no-print fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
        />
      )}

      {/* Responsive Sidebar (Slide-over drawer on mobile/tablet, persistent on lg+) */}
      <aside
        aria-label="الشريط الجانبي"
        className={`no-print fixed inset-y-0 right-0 z-40 w-72 max-w-[85vw] lg:static lg:w-64 lg:max-w-none shrink-0 bg-white border-l border-slate-200 flex flex-col transition-transform duration-200 ease-out ${
          mobileMenuOpen ? 'translate-x-0 shadow-2xl' : 'translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="px-5 py-5 border-b border-slate-200 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-medium text-teal-800 tracking-wide">محاسبة التوثيق الجزائري</div>
            <h1 className="text-base font-bold text-slate-900 mt-1 leading-snug">
              خزينة الموثق <span className="text-slate-500 font-normal">(SDC · OPN)</span>
            </h1>
            <div className="mt-2 text-xs text-slate-600 leading-relaxed">
              قاعدة واحدة بمساحتي عمل معزولتين — القانون 06-02 م. 42
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="إغلاق القائمة"
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-4 overflow-y-auto" aria-label="التنقل الرئيسي">
          {/* Active Account Workspace Navigation */}
          <div className="space-y-1">
            <div className="px-2 pb-1 text-[11px] font-semibold text-slate-500">
              {activeAccount === 'SDC'
                ? 'مساحة SDC (ودائع الزبائن)'
                : activeAccount === 'OPN'
                ? 'مساحة OPN (حساب المكتب)'
                : 'مساحات الحسابين'}
            </div>

            {activeAccount ? (
              ACCOUNT_NAV_ITEMS[activeAccount].map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                const activeCls =
                  activeAccount === 'SDC'
                    ? 'bg-teal-800 text-white'
                    : 'bg-indigo-900 text-white';
                const activeIconCls = activeAccount === 'SDC' ? 'text-teal-200' : 'text-indigo-200';
                const activeSubCls = activeAccount === 'SDC' ? 'text-teal-100' : 'text-indigo-100';

                return (
                  <button
                    key={`${activeAccount}-${item.id}`}
                    type="button"
                    data-testid={`nav-${item.id}`}
                    onClick={() => closeMenuAfter(() => onSelectAccountTab(item.id))}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-right transition-colors ${
                      isActive ? activeCls : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${isActive ? activeIconCls : 'text-slate-500'}`} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium leading-tight truncate">{item.labelAr}</div>
                      <div className={`text-[11px] truncate ${isActive ? activeSubCls : 'text-slate-500'}`}>
                        {item.labelFr}
                      </div>
                    </div>
                  </button>
                );
              })
            ) : (
              <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 space-y-2 text-xs">
                <div className="text-slate-600 leading-relaxed">
                  أنت خارج مساحتي الحسابات. اختر مساحة العمل للدخول إلى نماذجها:
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    data-testid="sidebar-enter-SDC"
                    onClick={() => closeMenuAfter(() => onSelectAccount('SDC'))}
                    className="w-full px-3 py-2 rounded-md border border-teal-300 bg-teal-50 text-teal-900 font-semibold text-right hover:bg-teal-100"
                  >
                    دخول مساحة SDC (تركواز)
                  </button>
                  <button
                    type="button"
                    data-testid="sidebar-enter-OPN"
                    onClick={() => closeMenuAfter(() => onSelectAccount('OPN'))}
                    className="w-full px-3 py-2 rounded-md border border-indigo-300 bg-indigo-50 text-indigo-900 font-semibold text-right hover:bg-indigo-100"
                  >
                    دخول مساحة OPN (نيلي)
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Shared Navigation (Outside Either Account's Color) */}
          <div className="pt-3 border-t border-slate-200 space-y-1">
            <div className="px-2 pb-1 text-[11px] font-semibold text-slate-500">
              الردهة والمشترك (خارج أي حساب)
            </div>
            {SHARED_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeAccount === null && activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`nav-${item.id}`}
                  onClick={() => closeMenuAfter(() => onSelectSharedTab(item.id))}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-right transition-colors ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-slate-200' : 'text-slate-500'}`} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium leading-tight truncate">{item.labelAr}</div>
                    <div className={`text-[11px] truncate ${isActive ? 'text-slate-300' : 'text-slate-500'}`}>
                      {item.labelFr}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </nav>

        <div className="p-4 border-t border-slate-200 bg-slate-50/70 text-xs text-slate-600 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span>آخر مساحة حساب:</span>
            <span className="font-mono-num font-semibold text-slate-800">{lastAccount}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>التاريخ المعتمد:</span>
            <span className="font-mono-num text-slate-800 font-medium">ميلادي (ISO)</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>الوحدة النقدية:</span>
            <span className="font-medium text-slate-800">دج (سنتيم صحيح)</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>محاولات مخالفة مسجلة:</span>
            <span className={`font-mono-num font-semibold ${blockedAttemptsCount > 0 ? 'text-red-700' : 'text-slate-800'}`}>
              {blockedAttemptsCount}
            </span>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Accent Strip */}
        <div className={`no-print h-1 w-full ${topAccentBar} shrink-0`} aria-hidden="true" />

        {/* Responsive Top Bar with Permanent Quick Switcher */}
        <header className={`no-print ${headerClasses} px-4 sm:px-6 py-2.5 flex flex-col gap-2.5 shrink-0 transition-colors duration-150`}>
          {/* Row 1: Office Identity + Operator + CONFIG_TODO */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0 flex items-center gap-2.5 text-sm flex-1">
              <button
                type="button"
                data-testid="mobile-menu-toggle"
                aria-label="فتح القائمة الرئيسية"
                aria-expanded={mobileMenuOpen}
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden inline-flex items-center justify-center p-2 -mr-1 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 shrink-0"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="min-w-0 flex flex-col">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                  <span className="font-semibold text-slate-900 truncate max-w-full">{notaryName}</span>
                  <span className="text-slate-300 hidden sm:inline">·</span>
                  <span className="text-xs text-slate-600 truncate max-w-full">{wilayaTreasury}</span>
                </div>
                <div className={`text-xs font-semibold truncate ${activeScopeBadgeColor}`} data-testid="active-workspace-indicator">
                  {activeScopeBadgeText}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full sm:w-auto justify-between sm:justify-end">
              <label className="flex items-center gap-2 text-xs text-slate-700 min-w-0 flex-1 sm:flex-initial">
                <span className="shrink-0 hidden sm:inline">المشغّل (Opérateur):</span>
                <span className="shrink-0 sm:hidden">المشغّل:</span>
                <input
                  type="text"
                  value={operatorName}
                  onChange={(e) => onChangeOperatorName(e.target.value)}
                  data-testid="operator-name-input"
                  className="w-full sm:w-44 min-w-0 px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-slate-900"
                  placeholder="اسم الموثق أو الكاتب المفوض"
                />
              </label>

              {configTodoCount > 0 && (
                <button
                  type="button"
                  onClick={() => onSelectSharedTab('tariffs')}
                  data-testid="header-config-todo-btn"
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 transition-colors shrink-0"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span>CONFIG_TODO ({configTodoCount})</span>
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Permanent Quick Workspace Switcher (Always visible on desktop & mobile) */}
          <div
            className="grid grid-cols-2 lg:flex lg:flex-wrap items-stretch gap-2 pt-1 border-t border-black/5"
            role="navigation"
            aria-label="المبدّل السريع بين مساحات الحسابات"
            data-testid="workspace-quick-switcher"
          >
            <button
              type="button"
              data-testid="workspace-switch-SDC"
              aria-pressed={activeAccount === 'SDC'}
              onClick={() => onSelectAccount('SDC')}
              className={`min-h-11 px-3 py-2 rounded-lg border text-right transition-colors flex flex-col justify-between gap-0.5 ${
                activeAccount === 'SDC'
                  ? 'bg-teal-800 text-white border-teal-900 shadow-sm'
                  : 'bg-white text-slate-800 border-slate-300 hover:border-teal-500 hover:bg-teal-50/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs font-bold">
                <span className="truncate">SDC · ودائع الزبائن</span>
                <kbd
                  className={`hidden sm:inline font-mono-num text-[10px] px-1.5 py-0.5 rounded ${
                    activeAccount === 'SDC' ? 'bg-teal-900 text-teal-100' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  Ctrl+Alt+1
                </kbd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                <span className={`font-mono-num truncate ${activeAccount === 'SDC' ? 'text-teal-100' : 'text-slate-600'}`}>
                  {sdcAccountNumber || 'غير مهيأ'}
                </span>
                {sdcIsDeficit && (
                  <span
                    data-testid="switcher-deficit-SDC"
                    className={`inline-flex items-center gap-1 font-semibold ${
                      activeAccount === 'SDC' ? 'text-amber-200' : 'text-red-700'
                    }`}
                  >
                    <Lock className="w-3 h-3 shrink-0" />
                    <span>عجز (مجمّد)</span>
                  </span>
                )}
              </div>
            </button>

            <button
              type="button"
              data-testid="workspace-switch-OPN"
              aria-pressed={activeAccount === 'OPN'}
              onClick={() => onSelectAccount('OPN')}
              className={`min-h-11 px-3 py-2 rounded-lg border text-right transition-colors flex flex-col justify-between gap-0.5 ${
                activeAccount === 'OPN'
                  ? 'bg-indigo-900 text-white border-indigo-950 shadow-sm'
                  : 'bg-white text-slate-800 border-slate-300 hover:border-indigo-500 hover:bg-indigo-50/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs font-bold">
                <span className="truncate">OPN · حساب المكتب</span>
                <kbd
                  className={`hidden sm:inline font-mono-num text-[10px] px-1.5 py-0.5 rounded ${
                    activeAccount === 'OPN' ? 'bg-indigo-950 text-indigo-100' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  Ctrl+Alt+2
                </kbd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                <span className={`font-mono-num truncate ${activeAccount === 'OPN' ? 'text-indigo-100' : 'text-slate-600'}`}>
                  {opnAccountNumber || 'غير مهيأ'}
                </span>
                {opnIsDeficit && (
                  <span
                    data-testid="switcher-deficit-OPN"
                    className={`inline-flex items-center gap-1 font-semibold ${
                      activeAccount === 'OPN' ? 'text-amber-200' : 'text-red-700'
                    }`}
                  >
                    <Lock className="w-3 h-3 shrink-0" />
                    <span>عجز (مجمّد)</span>
                  </span>
                )}
              </div>
            </button>

            <button
              type="button"
              data-testid="workspace-switch-LOBBY"
              aria-pressed={activeAccount === null && activeTab === 'lobby'}
              onClick={() => onSelectSharedTab('lobby')}
              className={`col-span-2 lg:col-span-1 min-h-11 px-3 py-2 rounded-lg border text-right transition-colors flex items-center justify-between gap-2 text-xs ${
                activeAccount === null && activeTab === 'lobby'
                  ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Eye className="w-4 h-4 shrink-0" />
                <div className="min-w-0">
                  <div className="font-bold truncate">ردهة المكتب</div>
                  <div className={`text-[11px] truncate ${activeAccount === null && activeTab === 'lobby' ? 'text-slate-300' : 'text-slate-500'}`}>
                    قراءة فقط · لا تحويل
                  </div>
                </div>
              </div>
              <kbd
                className={`hidden sm:inline font-mono-num text-[10px] px-1.5 py-0.5 rounded shrink-0 ${
                  activeAccount === null && activeTab === 'lobby' ? 'bg-slate-800 text-slate-200' : 'bg-slate-100 text-slate-600'
                }`}
              >
                Ctrl+Alt+0
              </kbd>
            </button>

            <div className="hidden lg:flex items-center gap-1.5 text-[11px] text-slate-600 mr-auto px-2">
              <span>تبديل آخر مساحة:</span>
              <kbd className="font-mono-num px-1.5 py-0.5 rounded border border-slate-300 bg-white text-slate-700">
                Ctrl+\
              </kbd>
            </div>
          </div>
        </header>

        {/* Feedback Banner */}
        {feedback && (
          <div className="no-print px-4 sm:px-6 pt-4">
            <div
              role="alert"
              data-testid="app-feedback-banner"
              className={`px-4 py-3 rounded-lg border flex items-start justify-between gap-3 text-xs sm:text-sm ${
                feedback.type === 'error'
                  ? 'bg-red-50 border-red-300 text-red-900'
                  : feedback.type === 'warning'
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-teal-50 border-teal-300 text-teal-900'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                {feedback.type === 'error' ? (
                  <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 text-red-700" />
                ) : feedback.type === 'warning' ? (
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-700" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-teal-700" />
                )}
                <div className="min-w-0 break-words">
                  {feedback.ruleCode && (
                    <span className="font-mono-num text-xs font-semibold ml-2">[{feedback.ruleCode}]</span>
                  )}
                  <span>{feedback.message}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={onDismissFeedback}
                className="p-0.5 rounded hover:bg-black/5 shrink-0"
                aria-label="إغلاق الإشعار"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Active Workspace Framed Surface */}
        <main className="flex-1 p-3 sm:p-5 max-w-[1440px] w-full mx-auto min-w-0">
          <div className={`rounded-xl border ${workspaceFrameBorder} bg-white/60 p-3 sm:p-5 min-w-0`}>
            {children}
          </div>
        </main>
      </div>
    </div>
  );
};
