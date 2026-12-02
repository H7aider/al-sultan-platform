'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  ImagePlus,
  Phone,
  Send,
  ShieldAlert,
  Video,
  X,
} from 'lucide-react';
import { hasPermission } from '@/lib/permissions';
import { buildTenantFetchHeaders } from './fingerprint';
import { uploadTenantMediaClient } from './media-client';
import type {
  ChatMemberDTO,
  PrivateMessageDTO,
  SerializableViewer,
} from './types';

interface PrivateMessagesDrawerProps {
  slug: string;
  viewer: SerializableViewer;
  members: ChatMemberDTO[];
  privateMessages: PrivateMessageDTO[];
  activePeerId: number | null;
  primaryColor: string;
  onSelectPeer: (peerId: number | null) => void;
  onClose: () => void;
  onStartCall: (target: ChatMemberDTO, mode: 'audio' | 'video') => void;
  onPmSent: () => Promise<void>;
}

export function PrivateMessagesDrawer({
  slug,
  viewer,
  members,
  privateMessages,
  activePeerId,
  primaryColor,
  onSelectPeer,
  onClose,
  onStartCall,
  onPmSent,
}: PrivateMessagesDrawerProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const memberMap = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members]
  );

  const peerIds = useMemo(() => {
    const ids = new Set<number>();
    if (activePeerId) ids.add(activePeerId);
    for (const pm of privateMessages) {
      const other = pm.fromMemberId === viewer.memberId ? pm.toMemberId : pm.fromMemberId;
      ids.add(other);
    }
    return Array.from(ids);
  }, [activePeerId, privateMessages, viewer.memberId]);

  const effectivePeerId = activePeerId ?? peerIds[0] ?? null;
  const activePeer = effectivePeerId ? memberMap.get(effectivePeerId) ?? null : null;

  const thread = useMemo(() => {
    if (!effectivePeerId) return [];
    return privateMessages.filter(
      (pm) =>
        (pm.fromMemberId === viewer.memberId && pm.toMemberId === effectivePeerId) ||
        (pm.fromMemberId === effectivePeerId && pm.toMemberId === viewer.memberId)
    );
  }, [effectivePeerId, privateMessages, viewer.memberId]);

  const canForcePm =
    viewer.platformRole === 'super_admin' ||
    hasPermission(
      {
        memberId: viewer.memberId,
        rankWeight: viewer.rankWeight,
        permissionsMask: viewer.permissionsMask,
        platformRole: viewer.platformRole,
      },
      'FORCE_PM'
    );

  async function sendPm(
    content: string,
    kind: 'text' | 'image' = 'text',
    mediaId?: string,
    rawDraft?: string
  ) {
    if (!effectivePeerId) return;
    setErrorMsg(null);
    setSending(true);
    try {
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/pm`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          toMemberId: effectivePeerId,
          kind,
          content,
          mediaId: mediaId ?? null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'تعذر إرسال الرسالة الخاصة');
        return;
      }
      if (kind === 'text') {
        setText((prev) => (prev === (rawDraft ?? prev) ? '' : prev));
      }
      await onPmSent();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إرسال الرسالة الخاصة');
    } finally {
      setSending(false);
    }
  }

  async function handleImagePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !effectivePeerId || sending) return;
    setErrorMsg(null);
    setSending(true);
    try {
      const uploaded = await uploadTenantMediaClient(slug, 'chat', file);
      await sendPm('📷 صورة خاصة', 'image', uploaded.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل رفع الصورة');
      setSending(false);
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-40 flex justify-end bg-black/50"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-r border-white/15 bg-slate-900 pb-14 lg:pb-0 shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <h3 className="text-sm font-extrabold text-white">المحادثات الخاصة</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Peer Selector Pills */}
        {peerIds.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto border-b border-white/10 px-3 py-2">
            {peerIds.map((pid) => {
              const peer = memberMap.get(pid);
              const label = peer?.nickname || `عضو #${pid}`;
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => onSelectPeer(pid)}
                  className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold transition ${
                    pid === effectivePeerId
                      ? 'text-white shadow'
                      : 'bg-slate-950/70 text-slate-300 hover:bg-slate-800'
                  }`}
                  style={
                    pid === effectivePeerId
                      ? { backgroundColor: primaryColor }
                      : undefined
                  }
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        {!effectivePeerId ? (
          <div className="flex-1 flex items-center justify-center p-6 text-center text-xs text-slate-400">
            اضغط على أي عضو في قائمة المتواجدين واختر «مراسلة خاصة» لبدء محادثة.
          </div>
        ) : (
          <>
            {activePeer && (
              <div className="flex items-center justify-between border-b border-white/10 bg-slate-950/50 px-4 py-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-white">
                    {activePeer.decoratedNick}
                  </p>
                  {activePeer.pmDisabled && (
                    <p className="flex items-center gap-1 text-[10px] text-amber-300">
                      <ShieldAlert className="h-3 w-3" />
                      {canForcePm
                        ? 'الخاص مغلق (مسموح لك بالتجاوز الإداري)'
                        : 'هذا العضو أغلق الخاص'}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onStartCall(activePeer, 'audio')}
                    className="rounded-lg border border-emerald-500/30 bg-emerald-500/15 p-1.5 text-emerald-300 hover:bg-emerald-500/25"
                    title="اتصال صوتي"
                  >
                    <Phone className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onStartCall(activePeer, 'video')}
                    className="rounded-lg border border-indigo-500/30 bg-indigo-500/15 p-1.5 text-indigo-300 hover:bg-indigo-500/25"
                    title="مكالمة فيديو"
                  >
                    <Video className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {thread.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-500">
                  لا توجد رسائل خاصة بعد
                </p>
              ) : (
                thread.map((pm) => {
                  const mine = pm.fromMemberId === viewer.memberId;
                  return (
                    <div
                      key={pm.id}
                      className={`flex flex-col ${mine ? 'items-start' : 'items-end'}`}
                    >
                      <div
                        className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-xs ${
                          mine
                            ? 'bg-amber-600/30 border border-amber-500/40 text-white'
                            : 'bg-slate-800 border border-white/10 text-slate-100'
                        }`}
                      >
                        {pm.isForcedOverride && (
                          <span className="mb-1 block text-[10px] font-bold text-amber-300">
                            [مراسلة إدارية إلزامية]
                          </span>
                        )}
                        <p className="whitespace-pre-wrap break-words">{pm.content}</p>
                        {pm.mediaId && (
                          <img
                            src={`/api/t/${slug}/media/${pm.mediaId}`}
                            alt="صورة خاصة"
                            className="mt-1.5 max-h-44 rounded-lg object-contain"
                          />
                        )}
                      </div>
                      <span className="mt-0.5 text-[10px] text-slate-500">
                        {new Date(pm.createdAt).toLocaleTimeString('ar-SA', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            {errorMsg && (
              <div className="mx-3 mb-2 rounded-xl border border-rose-500/40 bg-rose-950/70 px-3 py-2 text-xs text-rose-200">
                {errorMsg}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!sending && text.trim()) void sendPm(text.trim(), 'text', undefined, text);
              }}
              className="flex items-center gap-2 border-t border-white/10 p-3"
            >
              <button
                type="button"
                disabled={sending}
                onClick={() => fileRef.current?.click()}
                className="rounded-xl border border-white/10 bg-slate-950 p-2 text-slate-300 hover:text-white"
              >
                <ImagePlus className="h-4 w-4" />
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleImagePick}
                className="hidden"
              />
              <input
                type="text"
                maxLength={4000}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="اكتب رسالة خاصة..."
                className="flex-1 rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-xs text-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={sending || text.trim().length === 0}
                className="rounded-xl px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
                style={{ backgroundColor: primaryColor }}
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
