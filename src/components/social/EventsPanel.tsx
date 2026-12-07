'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  Clock,
  Gift,
  HelpCircle,
  Loader2,
  PlusCircle,
  ShoppingBag,
  Sparkles,
  Trophy,
  Zap,
} from 'lucide-react';
import { hasPermission } from '@/lib/permissions';
import { buildTenantFetchHeaders } from '@/components/chat/fingerprint';
import { RewardsStoreView } from './RewardsStoreView';
import type {
  ActiveEventDTO,
  ChatMemberDTO,
  GiftDTO,
  SerializableViewer,
} from '@/components/chat/types';
import type {
  GiftTransactionDTO,
  SocialEventDTO,
  WheelStateDTO,
} from './types';

interface EventsPanelProps {
  slug: string;
  viewer: SerializableViewer;
  activeRoomId: number | null;
  onlineMembers: ChatMemberDTO[];
  gifts: GiftDTO[];
  activeEvent: ActiveEventDTO | null;
  primaryColor: string;
  onOpenGiftModal: (target: ChatMemberDTO) => void;
  onRefreshSync: () => Promise<void> | void;
}

export function EventsPanel({
  slug,
  viewer,
  activeRoomId,
  onlineMembers,
  gifts,
  activeEvent,
  primaryColor,
  onOpenGiftModal,
  onRefreshSync,
}: EventsPanelProps) {
  const [eventsList, setEventsList] = useState<SocialEventDTO[]>([]);
  const [activeSubTab, setActiveSubTab] = useState<'arena' | 'store'>('arena');
  const [wheel, setWheel] = useState<WheelStateDTO | null>(null);
  const [catalogGifts, setCatalogGifts] = useState<GiftDTO[]>(gifts);
  const [recentGiftTxs, setRecentGiftTxs] = useState<GiftTransactionDTO[]>([]);
  const [loading, setLoading] = useState(true);

  // Wheel animation state
  const [wheelSpinning, setWheelSpinning] = useState(false);
  const [wheelRotation, setWheelRotation] = useState(0);
  const [wheelMessage, setWheelMessage] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  // Quiz & Poll forms (managers)
  const [showQuizForm, setShowQuizForm] = useState(false);
  const [quizTitle, setQuizTitle] = useState('');
  const [quizQuestion, setQuizQuestion] = useState('');
  const [quizOptionsText, setQuizOptionsText] = useState(
    'الرياض\nجدة\nالدمام'
  );
  const [quizCorrectIdx, setQuizCorrectIdx] = useState(0);
  const [quizPoints, setQuizPoints] = useState(50);
  const [quizMode, setQuizMode] = useState<'standard' | 'kick_opponent'>(
    'standard'
  );

  const [showPollForm, setShowPollForm] = useState(false);
  const [pollTitle, setPollTitle] = useState('');
  const [pollOptionsText, setPollOptionsText] = useState('نعم بالتأكيد\nلاحقاً');

  // Interactive answers / kicks / gift recipient
  const [textAnswers, setTextAnswers] = useState<Record<number, string>>({});
  const [rivalTargets, setRivalTargets] = useState<Record<number, number>>({});
  const [eventFeedback, setEventFeedback] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [giftRecipientId, setGiftRecipientId] = useState<number>(0);

  const viewerActor = useMemo(
    () => ({
      memberId: viewer.memberId,
      rankWeight: viewer.rankWeight,
      permissionsMask: viewer.permissionsMask,
      platformRole: viewer.platformRole,
    }),
    [viewer]
  );

  const canManage =
    viewer.platformRole === 'super_admin' ||
    viewer.rankWeight >= 50 ||
    hasPermission(viewerActor, 'MANAGE_EVENTS');

  const canSendGift =
    viewer.platformRole === 'super_admin' ||
    hasPermission(viewerActor, 'SEND_GIFT');

  const viewerBadges = useMemo(() => {
    const me = onlineMembers.find((m) => m.id === viewer.memberId);
    return me?.badgesJson ?? [];
  }, [onlineMembers, viewer.memberId]);

  const loadEvents = useCallback(async () => {
    try {
      const qs = activeRoomId ? `?roomId=${activeRoomId}` : '';
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/events${qs}`,
        {
          headers: buildTenantFetchHeaders(),
          cache: 'no-store',
        }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          events: SocialEventDTO[];
          wheel: WheelStateDTO;
          gifts: GiftDTO[];
          recentGiftTransactions: GiftTransactionDTO[];
        };
        setEventsList(data.events ?? []);
        setWheel(data.wheel ?? null);
        setCooldownSeconds(data.wheel?.remainingSeconds ?? 0);
        if (Array.isArray(data.gifts) && data.gifts.length > 0) {
          setCatalogGifts(data.gifts);
        }
        setRecentGiftTxs(data.recentGiftTransactions ?? []);
      }
    } catch {
      // ignore transient network error so loading state clears cleanly
    } finally {
      setLoading(false);
    }
  }, [slug, activeRoomId]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadEvents();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadEvents, activeEvent?.id, activeEvent?.status]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const t = window.setInterval(() => {
      setCooldownSeconds((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [cooldownSeconds]);

  const otherMembers = useMemo(
    () => onlineMembers.filter((m) => m.id !== viewer.memberId),
    [onlineMembers, viewer.memberId]
  );

  const selectedGiftRecipientId = useMemo(() => {
    if (
      giftRecipientId > 0 &&
      otherMembers.some((m) => m.id === giftRecipientId)
    ) {
      return giftRecipientId;
    }
    return otherMembers[0]?.id ?? 0;
  }, [giftRecipientId, otherMembers]);

  async function handleLaunchQuiz(e: React.FormEvent) {
    e.preventDefault();
    if (busyAction) return;
    const options = quizOptionsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (options.length < 2) {
      setEventFeedback('يرجى إدخال خيارين على الأقل (كل خيار في سطر)');
      return;
    }
    setBusyAction(true);
    setEventFeedback(null);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/events/quiz`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            title: quizTitle.trim(),
            question: quizQuestion.trim(),
            options,
            correctIndex: Math.min(quizCorrectIdx, options.length - 1),
            pointsReward: quizPoints,
            mode: quizMode,
            roomId: activeRoomId,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setEventFeedback(data.error || 'تعذر إطلاق المسابقة');
        return;
      }
      setQuizTitle('');
      setQuizQuestion('');
      setShowQuizForm(false);
      setEventFeedback('تم إطلاق المسابقة المباشرة!');
      await loadEvents();
      await onRefreshSync();
    } finally {
      setBusyAction(false);
    }
  }

  async function handleAnswerQuiz(
    eventId: number,
    payload: { selectedIndex?: number; answer?: string }
  ) {
    if (busyAction) return;
    setBusyAction(true);
    setEventFeedback(null);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/events/quiz/answer`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ eventId, ...payload }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        won?: boolean;
        correct?: boolean;
        pointsAwarded?: number;
      };
      if (!res.ok) {
        setEventFeedback(data.error || 'تعذر إرسال الإجابة');
      } else if (data.won) {
        setEventFeedback(`🎉 مبروك! إجابة صحيحة وفزت بـ +${data.pointsAwarded} نقطة!`);
      } else {
        setEventFeedback('للأسف إجابة غير صحيحة — حظاً أوفر في الجولة القادمة');
      }
      await loadEvents();
      await onRefreshSync();
    } finally {
      setBusyAction(false);
    }
  }

  async function handleKickRival(eventId: number) {
    const targetId = rivalTargets[eventId] ?? otherMembers[0]?.id;
    if (!targetId || busyAction) return;
    setBusyAction(true);
    setEventFeedback(null);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/events/quiz/kick-rival`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ eventId, targetMemberId: targetId }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        kickedNickname?: string;
      };
      if (!res.ok) {
        setEventFeedback(data.error || 'تعذر تنفيذ طرد الخصم');
      } else {
        setEventFeedback(`⚡ تم طرد الخصم (${data.kickedNickname ?? 'العضو'}) بنجاح!`);
      }
      await loadEvents();
      await onRefreshSync();
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSpinWheel() {
    if (wheelSpinning || (wheel && !wheel.canSpin && cooldownSeconds > 0)) return;
    setWheelSpinning(true);
    setWheelMessage(null);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/events/wheel`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders(),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        segmentIndex?: number;
        segmentLabel?: string;
        rewardPoints?: number;
        newPoints?: number;
        remainingSeconds?: number;
      };
      if (!res.ok) {
        setWheelMessage(data.error || 'عجلة الحظ في فترة التهدئة');
        if (typeof data.remainingSeconds === 'number') {
          setCooldownSeconds(data.remainingSeconds);
        }
        return;
      }

      const segIdx = data.segmentIndex ?? 0;
      const segAngle = segIdx * 45 + 22.5;
      setWheelRotation(
        (prev) => prev - (prev % 360) + 1440 + (360 - segAngle)
      );
      window.setTimeout(() => {
        setWheelMessage(
          `🎡 مبروك! ربحت ${data.rewardPoints} نقطة (${data.segmentLabel}) — رصيدك الآن ${data.newPoints}`
        );
      }, 600);
      await loadEvents();
      await onRefreshSync();
    } finally {
      window.setTimeout(() => setWheelSpinning(false), 1200);
    }
  }

  async function handleLaunchPoll(e: React.FormEvent) {
    e.preventDefault();
    if (busyAction) return;
    const options = pollOptionsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (options.length < 2) {
      setEventFeedback('يجب إدخال خيارين على الأقل للاستطلاع');
      return;
    }
    setBusyAction(true);
    setEventFeedback(null);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/events/polls`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            title: pollTitle.trim(),
            options,
            roomId: activeRoomId,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setEventFeedback(data.error || 'تعذر إنشاء الاستطلاع');
        return;
      }
      setPollTitle('');
      setShowPollForm(false);
      setEventFeedback('تم نشر استطلاع الرأي بنجاح!');
      await loadEvents();
      await onRefreshSync();
    } finally {
      setBusyAction(false);
    }
  }

  async function handleVotePoll(eventId: number, optionIndex: number) {
    if (busyAction) return;
    setBusyAction(true);
    setEventFeedback(null);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/events/polls/${eventId}/vote`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ optionIndex }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setEventFeedback(data.error || 'تعذر تسجيل صوتك');
      }
      await loadEvents();
    } finally {
      setBusyAction(false);
    }
  }

  const quizzes = eventsList.filter(
    (e) => e.kind === 'quiz' || e.kind === 'kick_rival'
  );
  const polls = eventsList.filter((e) => e.kind === 'poll');

  const formatCooldown = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const wheelConicGradient = wheel?.segments.length
    ? `conic-gradient(${wheel.segments
        .map((seg, i) => `${seg.color} ${i * 45}deg ${(i + 1) * 45}deg`)
        .join(', ')})`
    : 'conic-gradient(#6366f1 0deg 90deg, #f59e0b 90deg 180deg, #10b981 180deg 270deg, #ec4899 270deg 360deg)';

  return (
    <div
      data-testid="events-arena-panel"
      className="mx-auto w-full max-w-3xl space-y-5 text-slate-100 overflow-x-hidden"
    >
      {/* Header & Viewer Badges */}
      <div className="rounded-2xl border border-white/10 bg-slate-900/85 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
            <Trophy className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-extrabold text-white truncate">
              ساحة الفعاليات والمسابقات
            </h2>
            <p className="text-[11px] text-slate-400 truncate">
              رصيدك الحالي: ⭐ {viewer.points} نقطة
            </p>
          </div>
        </div>

        {viewerBadges.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {viewerBadges.slice(0, 5).map((b) => (
              <span
                key={b}
                className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-200"
              >
                <Award className="h-2.5 w-2.5" />
                {b}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Prominent Sub-Tabs: Arena vs Store & Daily Streak */}
      <div className="grid grid-cols-2 gap-2 rounded-2xl border border-white/10 bg-slate-900/90 p-1.5">
        <button
          type="button"
          onClick={() => setActiveSubTab('arena')}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-extrabold transition ${
            activeSubTab === 'arena'
              ? 'bg-amber-500 text-slate-950 shadow'
              : 'text-slate-300 hover:bg-white/5'
          }`}
        >
          <Trophy className="h-4 w-4" />
          <span>المسابقات والفعاليات</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('store')}
          data-testid="events-store-subtab"
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-extrabold transition ${
            activeSubTab === 'store'
              ? 'bg-gradient-to-l from-amber-500 to-rose-500 text-white shadow'
              : 'text-amber-200 hover:bg-white/5'
          }`}
        >
          <ShoppingBag className="h-4 w-4" />
          <span>🛍️ المتجر والحضور اليومي</span>
        </button>
      </div>

      {activeSubTab === 'store' ? (
        <RewardsStoreView
          slug={slug}
          activeRoomId={activeRoomId}
          onRefreshSync={onRefreshSync}
        />
      ) : (
        <>
          {eventFeedback && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-950/70 px-3 py-2 text-xs font-semibold text-amber-200">
          {eventFeedback}
        </div>
      )}

      {/* 1. Lucky Wheel & Daily Reward */}
      <section className="rounded-2xl border border-indigo-500/30 bg-slate-900/85 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-extrabold text-white">
              عجلة الحظ والمكافأة اليومية
            </h3>
          </div>
          {cooldownSeconds > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-slate-950 px-2.5 py-0.5 text-[11px] text-slate-300">
              <Clock className="h-3 w-3 text-amber-400" />
              {formatCooldown(cooldownSeconds)}
            </span>
          )}
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-4">
          <div className="relative flex h-36 w-36 shrink-0 items-center justify-center">
            <div className="absolute -top-1.5 z-10 h-3 w-3 rotate-45 bg-amber-400 shadow" />
            <div
              className="h-32 w-32 rounded-full border-4 border-amber-400/70 shadow-xl transition-transform duration-[3200ms] ease-out flex items-center justify-center"
              style={{
                background: wheelConicGradient,
                transform: `rotate(${wheelRotation}deg)`,
              }}
            >
              <div className="h-8 w-8 rounded-full bg-slate-950 border-2 border-amber-300 flex items-center justify-center text-xs">
                🎡
              </div>
            </div>
          </div>

          <div className="flex-1 min-w-0 space-y-2.5 text-center sm:text-right">
            <p className="text-xs text-slate-300">
              أدر عجلة الحظ كل 24 ساعة واربح من 15 حتى 250 نقطة فورية!
            </p>
            <div className="flex flex-wrap justify-center sm:justify-start gap-1">
              {(wheel?.segments ?? []).map((seg) => (
                <span
                  key={seg.index}
                  className="rounded-lg border border-white/10 bg-slate-950/75 px-2 py-0.5 text-[10px] font-bold text-slate-200"
                >
                  {seg.label}
                </span>
              ))}
            </div>
            {wheelMessage && (
              <p className="text-xs font-bold text-emerald-300">{wheelMessage}</p>
            )}
            <button
              type="button"
              disabled={wheelSpinning || cooldownSeconds > 0}
              onClick={handleSpinWheel}
              className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold text-white shadow transition hover:opacity-90 disabled:opacity-50"
              style={{ backgroundColor: primaryColor || '#d97706' }}
            >
              {wheelSpinning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>
                {cooldownSeconds > 0
                  ? 'تم استلام مكافأة اليوم'
                  : 'أدر عجلة الحظ'}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* 2. Live Trivia / Quiz Bot */}
      <section className="rounded-2xl border border-purple-500/30 bg-slate-900/85 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HelpCircle className="h-4 w-4 text-purple-400" />
            <h3 className="text-sm font-extrabold text-white">
              مسابقة الأسئلة المباشرة (Quiz Bot)
            </h3>
          </div>
          {canManage && (
            <button
              type="button"
              onClick={() => setShowQuizForm((v) => !v)}
              className="inline-flex items-center gap-1 rounded-xl border border-purple-400/40 bg-purple-500/20 px-3 py-1 text-xs font-bold text-purple-200 hover:bg-purple-500/30"
            >
              <PlusCircle className="h-3.5 w-3.5" />
              <span>إطلاق مسابقة</span>
            </button>
          )}
        </div>

        {canManage && showQuizForm && (
          <form
            onSubmit={handleLaunchQuiz}
            className="rounded-xl border border-purple-400/30 bg-slate-950/85 p-3 space-y-2.5"
          >
            <input
              type="text"
              required
              value={quizTitle}
              onChange={(e) => setQuizTitle(e.target.value)}
              placeholder="عنوان المسابقة (مثال: تحدي السرعة)"
              className="w-full rounded-xl border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
            />
            <input
              type="text"
              required
              value={quizQuestion}
              onChange={(e) => setQuizQuestion(e.target.value)}
              placeholder="نص السؤال..."
              className="w-full rounded-xl border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
            />
            <textarea
              rows={3}
              value={quizOptionsText}
              onChange={(e) => setQuizOptionsText(e.target.value)}
              placeholder="الخيارات (كل خيار في سطر)"
              className="w-full rounded-xl border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">
                  رقم الخيار الصحيح (يبدأ من 0)
                </label>
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={quizCorrectIdx}
                  onChange={(e) => setQuizCorrectIdx(Number(e.target.value))}
                  className="w-full rounded-xl border border-white/10 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">
                  نقاط الجائزة
                </label>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={quizPoints}
                  onChange={(e) => setQuizPoints(Number(e.target.value))}
                  className="w-full rounded-xl border border-white/10 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">
                  نمط المسابقة
                </label>
                <select
                  value={quizMode}
                  onChange={(e) =>
                    setQuizMode(e.target.value as 'standard' | 'kick_opponent')
                  }
                  className="w-full rounded-xl border border-white/10 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="standard">نقاط عادية</option>
                  <option value="kick_opponent">أطرد خصمك ⚡</option>
                </select>
              </div>
            </div>
            <button
              type="submit"
              disabled={busyAction}
              className="w-full rounded-xl bg-purple-600 py-2 text-xs font-extrabold text-white"
            >
              بدء الجولة الآن
            </button>
          </form>
        )}

        {loading ? (
          <p className="text-xs text-slate-400">جاري تحميل المسابقات...</p>
        ) : quizzes.length === 0 ? (
          <p className="text-xs text-slate-400">
            لا توجد مسابقات نشطة حالياً.
          </p>
        ) : (
          <div className="space-y-3">
            {quizzes.slice(0, 6).map((q) => {
              const payload = q.payloadJson ?? {};
              const question =
                typeof payload.question === 'string' && payload.question.trim()
                  ? payload.question
                  : q.title;
              const options = Array.isArray(payload.options)
                ? payload.options.map((o) => String(o))
                : null;
              const hasTextAnswer =
                typeof payload.answer === 'string' ||
                (q.status === 'active' && !options && !canManage);
              const reward = Number(
                payload.pointsReward ?? payload.rewardPoints ?? 50
              );

              return (
                <div
                  key={q.id}
                  data-testid={`quiz-card-${q.id}`}
                  className="rounded-xl border border-white/10 bg-slate-950/75 p-3 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-xs font-extrabold text-purple-300">
                        {q.title}
                      </span>
                      {(q.kind === 'kick_rival' ||
                        payload.mode === 'kick_opponent') && (
                        <span className="mr-2 inline-flex items-center gap-0.5 rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                          <Zap className="h-2.5 w-2.5" />
                          أطرد خصمك
                        </span>
                      )}
                    </div>
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                      +{reward} نقطة •{' '}
                      {q.status === 'active' ? 'مباشر الآن' : 'منتهية'}
                    </span>
                  </div>

                  <p className="text-sm font-bold text-white break-words">
                    {question}
                  </p>

                  {q.status === 'active' && !q.userEntry && options && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {options.map((opt, idx) => (
                        <button
                          key={`${q.id}-opt-${idx}`}
                          type="button"
                          disabled={busyAction}
                          onClick={() =>
                            handleAnswerQuiz(q.id, { selectedIndex: idx })
                          }
                          className="rounded-xl border border-white/10 bg-slate-900 px-3 py-2 text-right text-xs font-semibold text-slate-100 hover:border-purple-400/60 hover:bg-purple-500/15 transition disabled:opacity-50"
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  )}

                  {q.status === 'active' &&
                    !q.userEntry &&
                    !options &&
                    hasTextAnswer && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const ans = (textAnswers[q.id] ?? '').trim();
                          if (ans) void handleAnswerQuiz(q.id, { answer: ans });
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          value={textAnswers[q.id] ?? ''}
                          onChange={(e) =>
                            setTextAnswers((prev) => ({
                              ...prev,
                              [q.id]: e.target.value,
                            }))
                          }
                          placeholder="اكتب إجابتك هنا..."
                          className="flex-1 min-w-0 rounded-xl border border-white/10 bg-slate-900 px-3 py-1.5 text-xs text-white"
                        />
                        <button
                          type="submit"
                          disabled={busyAction}
                          className="shrink-0 rounded-xl bg-purple-600 px-3 py-1.5 text-xs font-bold text-white"
                        >
                          إرسال الإجابة
                        </button>
                      </form>
                    )}

                  {q.userEntry && (
                    <p
                      className={`text-xs font-bold ${
                        q.userEntry.isCorrect
                          ? 'text-emerald-300'
                          : 'text-slate-400'
                      }`}
                    >
                      {q.userEntry.isCorrect
                        ? `✅ فزت بهذه الجولة (+${q.userEntry.pointsEarned} نقطة)`
                        : 'تم تسجيل مشاركتك في هذه الجولة'}
                    </p>
                  )}

                  {q.status === 'ended' && q.winnerNickname && (
                    <p className="text-[11px] text-amber-300 font-semibold">
                      🏆 الفائز: {q.winnerNickname}
                    </p>
                  )}

                  {q.canKickRival && otherMembers.length > 0 && (
                    <div className="rounded-xl border border-rose-500/35 bg-rose-950/30 p-2.5 space-y-2">
                      <p className="text-xs font-bold text-rose-200">
                        ⚡ فزت بميزة أطرد خصمك! اختر منافساً لطرده مؤقتاً من الغرفة:
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={rivalTargets[q.id] ?? otherMembers[0]?.id ?? 0}
                          onChange={(e) =>
                            setRivalTargets((prev) => ({
                              ...prev,
                              [q.id]: Number(e.target.value),
                            }))
                          }
                          className="flex-1 min-w-0 rounded-xl border border-white/10 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        >
                          {otherMembers.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.decoratedNick}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => handleKickRival(q.id)}
                          className="shrink-0 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-extrabold text-white"
                        >
                          تنفيذ الطرد ⚡
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Live Room Polls */}
      <section className="rounded-2xl border border-emerald-500/30 bg-slate-900/85 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-emerald-400" />
            <h3 className="text-sm font-extrabold text-white">
              استطلاعات الرأي المباشرة
            </h3>
          </div>
          {canManage && (
            <button
              type="button"
              onClick={() => setShowPollForm((v) => !v)}
              className="inline-flex items-center gap-1 rounded-xl border border-emerald-400/40 bg-emerald-500/20 px-3 py-1 text-xs font-bold text-emerald-200 hover:bg-emerald-500/30"
            >
              <PlusCircle className="h-3.5 w-3.5" />
              <span>إنشاء استطلاع</span>
            </button>
          )}
        </div>

        {canManage && showPollForm && (
          <form
            onSubmit={handleLaunchPoll}
            className="rounded-xl border border-emerald-400/30 bg-slate-950/85 p-3 space-y-2.5"
          >
            <input
              type="text"
              required
              value={pollTitle}
              onChange={(e) => setPollTitle(e.target.value)}
              placeholder="سؤال الاستطلاع..."
              className="w-full rounded-xl border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
            />
            <textarea
              rows={3}
              value={pollOptionsText}
              onChange={(e) => setPollOptionsText(e.target.value)}
              placeholder="خيارات التصويت (كل خيار في سطر)"
              className="w-full rounded-xl border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
            />
            <button
              type="submit"
              disabled={busyAction}
              className="w-full rounded-xl bg-emerald-600 py-2 text-xs font-extrabold text-white"
            >
              نشر الاستطلاع
            </button>
          </form>
        )}

        {polls.length === 0 ? (
          <p className="text-xs text-slate-400">لا توجد استطلاعات رأي حالياً.</p>
        ) : (
          <div className="space-y-3">
            {polls.slice(0, 6).map((poll) => {
              const res = poll.pollResults;
              if (!res) return null;
              return (
                <div
                  key={poll.id}
                  data-testid={`poll-card-${poll.id}`}
                  className="rounded-xl border border-white/10 bg-slate-950/75 p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-white break-words">
                      {poll.title}
                    </h4>
                    <span className="shrink-0 text-[11px] text-slate-400">
                      {res.totalVotes} صوت
                    </span>
                  </div>

                  <div className="space-y-2">
                    {res.options.map((opt, idx) => {
                      const pct = res.percentages[idx] ?? 0;
                      const count = res.counts[idx] ?? 0;
                      const isMyVote = res.userVote === idx;
                      const canVote =
                        poll.status === 'active' && res.userVote === null;

                      return (
                        <button
                          key={`${poll.id}-p-${idx}`}
                          type="button"
                          disabled={!canVote || busyAction}
                          onClick={() => handleVotePoll(poll.id, idx)}
                          className={`relative w-full overflow-hidden rounded-xl border px-3 py-2 text-right transition ${
                            isMyVote
                              ? 'border-emerald-400/60 bg-emerald-500/15'
                              : 'border-white/10 bg-slate-900 hover:border-emerald-400/40'
                          }`}
                        >
                          <div
                            className="absolute inset-y-0 right-0 bg-emerald-500/20 transition-all duration-500"
                            style={{ width: `${pct}%` }}
                          />
                          <div className="relative flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-100">
                              {opt} {isMyVote ? '✓' : ''}
                            </span>
                            <span className="font-extrabold text-emerald-300 shrink-0">
                              {pct}% ({count})
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Gifts Catalog & Celebrations */}
      <section className="rounded-2xl border border-pink-500/30 bg-slate-900/85 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gift className="h-4 w-4 text-pink-400" />
            <h3 className="text-sm font-extrabold text-white">
              متجر الهدايا والاحتفالات
            </h3>
          </div>
          {canSendGift && otherMembers.length > 0 && (
            <div className="flex items-center gap-2">
              <select
                value={selectedGiftRecipientId}
                onChange={(e) => setGiftRecipientId(Number(e.target.value))}
                className="rounded-xl border border-white/10 bg-slate-950 px-2.5 py-1 text-xs text-white max-w-40"
              >
                {otherMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.decoratedNick}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  const target = otherMembers.find(
                    (m) => m.id === selectedGiftRecipientId
                  );
                  if (target) onOpenGiftModal(target);
                }}
                className="rounded-xl bg-pink-600 px-3 py-1 text-xs font-bold text-white hover:bg-pink-500"
              >
                إهداء الآن
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {catalogGifts.map((g) => (
            <div
              key={g.id}
              className="rounded-xl border border-white/10 bg-slate-950/75 p-2.5 text-center space-y-1"
            >
              {g.mediaId ? (
                <img
                  src={`/api/t/${slug}/media/${g.mediaId}`}
                  alt={g.name}
                  className="mx-auto h-9 w-9 rounded-lg object-cover"
                />
              ) : (
                <div className="text-2xl">{g.iconEmoji}</div>
              )}
              <p className="truncate text-xs font-bold text-white">{g.name}</p>
              <p className="text-[10px] font-bold text-amber-300">
                +{g.pointsValue} نقطة
              </p>
            </div>
          ))}
        </div>

        {recentGiftTxs.length > 0 && (
          <div className="space-y-1.5 border-t border-white/10 pt-2.5">
            <p className="text-[11px] font-bold text-pink-300">
              أحدث الهدايا المرسلة:
            </p>
            {recentGiftTxs.slice(0, 5).map((tx) => (
              <div
                key={tx.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-slate-950/60 px-2.5 py-1.5 text-[11px]"
              >
                <span className="truncate text-slate-200">
                  {tx.giftIconEmoji} أهدى <strong>{tx.senderNickname}</strong>{' '}
                  ({tx.giftName}) إلى <strong>{tx.receiverNickname}</strong>
                </span>
                <span className="shrink-0 text-amber-300 font-bold">
                  +{tx.pointsAwarded}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
        </>
      )}
    </div>
  );
}
