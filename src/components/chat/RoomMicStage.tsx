'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  PhoneOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { hasPermission } from '@/lib/permissions';
import { buildTenantFetchHeaders } from './fingerprint';
import type {
  ChatMemberDTO,
  ChatRoomDTO,
  RoomMicDTO,
  SerializableViewer,
  WebRtcSignalDTO,
} from './types';

interface RoomMicStageProps {
  slug: string;
  viewer: SerializableViewer;
  room: ChatRoomDTO | null;
  mics: RoomMicDTO[];
  roomOccupants?: ChatMemberDTO[];
  incomingMicSignals: WebRtcSignalDTO[];
  isClassic?: boolean;
  onMicsUpdated?: (mics: RoomMicDTO[]) => void;
  onRefreshMics: () => Promise<void>;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export function RoomMicStage({
  slug,
  viewer,
  room,
  mics,
  roomOccupants = [],
  incomingMicSignals,
  isClassic = false,
  onMicsUpdated,
  onRefreshMics,
}: RoomMicStageProps) {
  const [muteAllLocal, setMuteAllLocal] = useState(false);
  const [busySlot, setBusySlot] = useState<number | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<number, MediaStream>>({});

  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<number, RTCPeerConnection>>(new Map());
  const peerCallIdsRef = useRef<Map<number, string>>(new Map());
  const pendingIceRef = useRef<Map<number, RTCIceCandidateInit[]>>(new Map());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const speakingIntervalRef = useRef<number | null>(null);
  const lastProcessedSignalIdRef = useRef<number>(0);
  const micSignalQueueRef = useRef<Promise<void>>(Promise.resolve());
  const myHeldMicRef = useRef<boolean>(false);

  const myHeldMic = mics.find((m) => m.holderMemberId === viewer.memberId) ?? null;

  useEffect(() => {
    myHeldMicRef.current = Boolean(myHeldMic);
  }, [myHeldMic]);

  const viewerActor = {
    memberId: viewer.memberId,
    rankWeight: viewer.rankWeight,
    permissionsMask: viewer.permissionsMask,
    platformRole: viewer.platformRole,
  };
  const canControlMics = hasPermission(viewerActor, 'MIC_CONTROL');

  async function flushPendingIce(peerId: number, pc: RTCPeerConnection) {
    const queued = pendingIceRef.current.get(peerId);
    if (!queued || queued.length === 0) return;
    pendingIceRef.current.delete(peerId);
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // ignore stale candidate
      }
    }
  }

  function cleanupLocalAudio() {
    if (speakingIntervalRef.current) {
      window.clearInterval(speakingIntervalRef.current);
      speakingIntervalRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    peersRef.current.forEach((pc) => pc.close());
    peersRef.current.clear();
    peerCallIdsRef.current.clear();
    pendingIceRef.current.clear();
    setRemoteStreams({});
  }

  useEffect(() => {
    return () => {
      cleanupLocalAudio();
    };
  }, [room?.id]);

  // Mute outgoing track immediately when mod mutes this holder
  useEffect(() => {
    if (!localStreamRef.current) return;
    const muted = Boolean(myHeldMic?.isMutedByMod);
    localStreamRef.current.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
  }, [myHeldMic?.isMutedByMod]);

  // Handle incoming P2P callMode === 'mic' WebRTC signals
  useEffect(() => {
    const newSignals = incomingMicSignals.filter(
      (s) => s.callMode === 'mic' && s.id > lastProcessedSignalIdRef.current
    );
    if (newSignals.length === 0) return;

    for (const sig of newSignals) {
      lastProcessedSignalIdRef.current = Math.max(
        lastProcessedSignalIdRef.current,
        sig.id
      );

      micSignalQueueRef.current = micSignalQueueRef.current
        .then(async () => {
          if (!room?.voiceEnabled) return;
          if (sig.roomId !== null && sig.roomId !== undefined && sig.roomId !== room.id) {
            return;
          }

          if (sig.signalType === 'offer' && sig.payloadJson.sdp) {
            const existingPc = peersRef.current.get(sig.fromMemberId);
            if (existingPc) {
              existingPc.close();
            }
            pendingIceRef.current.delete(sig.fromMemberId);
            peerCallIdsRef.current.set(sig.fromMemberId, sig.callId);

            const pc = new RTCPeerConnection(RTC_CONFIG);
            peersRef.current.set(sig.fromMemberId, pc);
            if (localStreamRef.current) {
              localStreamRef.current
                .getTracks()
                .forEach((t) => pc.addTrack(t, localStreamRef.current!));
            }
            pc.ontrack = (ev) => {
              const stream = ev.streams[0];
              if (stream) {
                setRemoteStreams((prev) => ({ ...prev, [sig.fromMemberId]: stream }));
              }
            };
            pc.onicecandidate = (ev) => {
              if (ev.candidate && peerCallIdsRef.current.get(sig.fromMemberId) === sig.callId) {
                void fetch(`/api/t/${encodeURIComponent(slug)}/webrtc/signal`, {
                  method: 'POST',
                  headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
                  body: JSON.stringify({
                    callId: sig.callId,
                    roomId: room.id,
                    toMemberId: sig.fromMemberId,
                    callMode: 'mic',
                    signalType: 'ice',
                    payload: { candidate: ev.candidate.toJSON() },
                  }),
                });
              }
            };

            await pc.setRemoteDescription(
              new RTCSessionDescription(
                sig.payloadJson.sdp as RTCSessionDescriptionInit
              )
            );
            if (peerCallIdsRef.current.get(sig.fromMemberId) !== sig.callId) {
              pc.close();
              return;
            }
            await flushPendingIce(sig.fromMemberId, pc);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            if (peerCallIdsRef.current.get(sig.fromMemberId) !== sig.callId) {
              pc.close();
              return;
            }
            await fetch(`/api/t/${encodeURIComponent(slug)}/webrtc/signal`, {
              method: 'POST',
              headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
              body: JSON.stringify({
                callId: sig.callId,
                roomId: room.id,
                toMemberId: sig.fromMemberId,
                callMode: 'mic',
                signalType: 'answer',
                payload: { sdp: pc.localDescription?.toJSON() },
              }),
            });
          } else if (sig.signalType === 'answer' && sig.payloadJson.sdp) {
            if (!myHeldMicRef.current) return;
            const activeCallId = peerCallIdsRef.current.get(sig.fromMemberId);
            if (!activeCallId || activeCallId !== sig.callId) return;
            const pc = peersRef.current.get(sig.fromMemberId);
            if (pc && !pc.currentRemoteDescription) {
              await pc.setRemoteDescription(
                new RTCSessionDescription(
                  sig.payloadJson.sdp as RTCSessionDescriptionInit
                )
              );
              await flushPendingIce(sig.fromMemberId, pc);
            }
          } else if (sig.signalType === 'ice' && sig.payloadJson.candidate) {
            const activeCallId = peerCallIdsRef.current.get(sig.fromMemberId);
            if (activeCallId && activeCallId !== sig.callId) return;
            const cand = sig.payloadJson.candidate as RTCIceCandidateInit;
            const pc = peersRef.current.get(sig.fromMemberId);
            if (pc && pc.remoteDescription) {
              await pc.addIceCandidate(new RTCIceCandidate(cand));
            } else if (pc || activeCallId === sig.callId) {
              const queue = pendingIceRef.current.get(sig.fromMemberId) ?? [];
              queue.push(cand);
              pendingIceRef.current.set(sig.fromMemberId, queue);
            }
          } else if (sig.signalType === 'hangup') {
            const activeCallId = peerCallIdsRef.current.get(sig.fromMemberId);
            if (activeCallId && activeCallId !== sig.callId) return;
            peerCallIdsRef.current.delete(sig.fromMemberId);
            pendingIceRef.current.delete(sig.fromMemberId);
            const pc = peersRef.current.get(sig.fromMemberId);
            if (pc) {
              pc.close();
              peersRef.current.delete(sig.fromMemberId);
            }
            setRemoteStreams((prev) => {
              const next = { ...prev };
              delete next[sig.fromMemberId];
              return next;
            });
          }
        })
        .catch(() => {
          // ignore transient WebRTC mic signaling error
        });
    }
  }, [incomingMicSignals, room?.id, room?.voiceEnabled, slug]);

  async function postMicAction(payload: Record<string, unknown>) {
    const res = await fetch(`/api/t/${encodeURIComponent(slug)}/webrtc/mic`, {
      method: 'POST',
      headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      mics?: RoomMicDTO[];
    };
    if (!res.ok) {
      setStatusNotice(data.error || 'تعذر تنفيذ إجراء المايك');
      return false;
    }
    if (Array.isArray(data.mics) && onMicsUpdated) {
      onMicsUpdated(data.mics);
    }
    await onRefreshMics();
    return true;
  }

  async function handleClaimMic(slotIndex: number) {
    if (!room) return;
    setStatusNotice(null);
    setBusySlot(slotIndex);
    try {
      const ok = await postMicAction({
        action: 'claim',
        roomId: room.id,
        slotIndex,
      });
      if (!ok) return;
      myHeldMicRef.current = true;

      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: false,
          });
          localStreamRef.current = stream;

          // Connect P2P audio to other active mic holders and passive listeners in the room
          const otherHolders = mics
            .map((m) => m.holderMemberId)
            .filter(
              (id): id is number => id !== null && id !== viewer.memberId
            );
          const roomListenerIds = roomOccupants
            .filter(
              (m) =>
                m.id !== viewer.memberId &&
                m.currentRoomId === room.id &&
                !m.isStealth
            )
            .map((m) => m.id);
          const targetPeerIds = Array.from(
            new Set([...otherHolders, ...roomListenerIds])
          ).slice(0, 15);

          for (const targetId of targetPeerIds) {
            const existingPc = peersRef.current.get(targetId);
            if (existingPc) {
              existingPc.close();
            }
            const callId = crypto.randomUUID();
            peerCallIdsRef.current.set(targetId, callId);
            const pc = new RTCPeerConnection(RTC_CONFIG);
            peersRef.current.set(targetId, pc);
            stream.getTracks().forEach((t) => pc.addTrack(t, stream));
            pc.ontrack = (ev) => {
              if (ev.streams[0]) {
                setRemoteStreams((prev) => ({ ...prev, [targetId]: ev.streams[0] }));
              }
            };
            pc.onicecandidate = (ev) => {
              if (ev.candidate && peerCallIdsRef.current.get(targetId) === callId) {
                void fetch(`/api/t/${encodeURIComponent(slug)}/webrtc/signal`, {
                  method: 'POST',
                  headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
                  body: JSON.stringify({
                    callId,
                    roomId: room.id,
                    toMemberId: targetId,
                    callMode: 'mic',
                    signalType: 'ice',
                    payload: { candidate: ev.candidate.toJSON() },
                  }),
                });
              }
            };
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            await fetch(`/api/t/${encodeURIComponent(slug)}/webrtc/signal`, {
              method: 'POST',
              headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
              body: JSON.stringify({
                callId,
                roomId: room.id,
                toMemberId: targetId,
                callMode: 'mic',
                signalType: 'offer',
                payload: { sdp: pc.localDescription?.toJSON() },
              }),
            });
          }

          // Simple volume activity check for speaking wave
          const Ctx = window.AudioContext;
          if (Ctx) {
            const audioCtx = new Ctx();
            audioCtxRef.current = audioCtx;
            const source = audioCtx.createMediaStreamSource(stream);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 256;
            source.connect(analyser);
            const dataArray = new Uint8Array(analyser.frequencyBinCount);
            let lastSpeaking = false;
            speakingIntervalRef.current = window.setInterval(() => {
              analyser.getByteFrequencyData(dataArray);
              const avg =
                dataArray.reduce((sum, v) => sum + v, 0) / dataArray.length;
              const nowSpeaking = avg > 24;
              if (nowSpeaking !== lastSpeaking) {
                lastSpeaking = nowSpeaking;
                void fetch(`/api/t/${encodeURIComponent(slug)}/webrtc/mic`, {
                  method: 'POST',
                  headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
                  body: JSON.stringify({
                    action: 'speaking',
                    roomId: room.id,
                    slotIndex,
                    isSpeaking: nowSpeaking,
                  }),
                });
              }
            }, 900);
          }
        } catch {
          setStatusNotice(
            'تم حجز المايك، لكن تعذر الوصول إلى الميكروفون في هذا المتصفح'
          );
        }
      }
    } finally {
      setBusySlot(null);
    }
  }

  async function handleLeaveMic(slotIndex: number) {
    if (!room) return;
    setBusySlot(slotIndex);
    myHeldMicRef.current = false;
    try {
      const peerIds = Array.from(peersRef.current.keys());
      for (const peerId of peerIds) {
        const callId = peerCallIdsRef.current.get(peerId) ?? crypto.randomUUID();
        void fetch(`/api/t/${encodeURIComponent(slug)}/webrtc/signal`, {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            callId,
            roomId: room.id,
            toMemberId: peerId,
            callMode: 'mic',
            signalType: 'hangup',
            payload: {},
          }),
        }).catch(() => {});
      }
      cleanupLocalAudio();
      await postMicAction({
        action: 'leave',
        roomId: room.id,
        slotIndex,
      });
    } finally {
      setBusySlot(null);
    }
  }

  if (!room || !room.voiceEnabled) {
    return null;
  }

  const orderedSlots = [0, 1, 2, 3, 4].map(
    (idx) =>
      mics.find((m) => m.slotIndex === idx) ?? {
        id: idx,
        roomId: room.id,
        slotIndex: idx,
        holderMemberId: null,
        holderNickname: null,
        holderDecoratedNick: null,
        holderAvatarMediaId: null,
        holderNickColor: null,
        isMutedByMod: false,
        isSpeaking: false,
        updatedAt: '',
      }
  );

  return (
    <section
      className={`shrink-0 border-b px-2.5 py-1.5 ${
        isClassic
          ? 'border-slate-800 bg-[#0d1016]'
          : 'border-white/10 bg-slate-900/95 backdrop-blur'
      }`}
    >
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {/* Speaker Mute/Unmute Tile (like classic top bar, prettier) */}
        <button
          id="muteall"
          type="button"
          onClick={() => setMuteAllLocal((v) => !v)}
          title={muteAllLocal ? 'إلغاء كتم السماع' : 'كتم جميع المايكات'}
          aria-label={muteAllLocal ? 'إلغاء كتم السماع' : 'كتم الكل'}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border font-bold shadow-sm transition active:scale-95 ${
            muteAllLocal
              ? 'border-rose-400/60 bg-rose-600 text-white hover:bg-rose-500'
              : 'border-emerald-400/60 bg-emerald-500 text-slate-950 hover:bg-emerald-400'
          }`}
        >
          {muteAllLocal ? (
            <VolumeX className="h-5 w-5" />
          ) : (
            <Volume2 className="h-5 w-5" />
          )}
        </button>

        {/* 5 Crisp Top Mic Tiles */}
        <div className="flex items-center gap-1.5">
          {orderedSlots.map((slot) => {
            const isOccupied = slot.holderMemberId !== null;
            const isMine = slot.holderMemberId === viewer.memberId;
            const speakingActive = slot.isSpeaking && !slot.isMutedByMod;

            return (
              <div
                key={slot.slotIndex}
                id={`mic${slot.slotIndex}`}
                data-testid={`mic-slot-${slot.slotIndex}`}
                className={`relative flex h-11 shrink-0 items-center rounded-xl border transition ${
                  !isOccupied
                    ? isClassic
                      ? 'w-11 sm:w-12 justify-center border-slate-300 bg-white text-slate-900 hover:bg-slate-100 shadow-sm'
                      : 'w-11 sm:w-12 justify-center border-white/15 bg-slate-800/90 text-slate-100 hover:border-amber-400/60 hover:bg-slate-800 shadow-sm'
                    : speakingActive
                      ? 'gap-1.5 px-2 border-emerald-400 bg-emerald-950/90 text-white ring-2 ring-emerald-400/60 shadow-md shadow-emerald-500/20'
                      : 'gap-1.5 px-2 border-amber-400/60 bg-slate-950 text-white shadow-sm'
                }`}
              >
                {!isOccupied ? (
                  <button
                    type="button"
                    disabled={busySlot === slot.slotIndex}
                    onClick={() => handleClaimMic(slot.slotIndex)}
                    className="flex h-full w-full items-center justify-center focus:outline-none disabled:opacity-50"
                    title={`استلام مايك ${slot.slotIndex + 1}`}
                    aria-label={`مايك ${slot.slotIndex + 1}`}
                  >
                    <Mic
                      className={`h-5 w-5 ${
                        isClassic ? 'text-slate-900' : 'text-amber-300'
                      }`}
                    />
                    <span
                      className={`absolute bottom-0.5 right-1 text-[9px] font-extrabold leading-none ${
                        isClassic ? 'text-slate-500' : 'text-slate-400'
                      }`}
                    >
                      {slot.slotIndex + 1}
                    </span>
                  </button>
                ) : (
                  <>
                    <div className="relative shrink-0">
                      {slot.holderAvatarMediaId ? (
                        <img
                          src={`/api/t/${slug}/media/${slot.holderAvatarMediaId}`}
                          alt={slot.holderNickname || 'mic'}
                          className={`h-7 w-7 rounded-lg object-cover border ${
                            speakingActive ? 'border-emerald-400' : 'border-white/20'
                          }`}
                        />
                      ) : (
                        <span
                          className="flex h-7 w-7 items-center justify-center rounded-lg text-[11px] font-extrabold text-white"
                          style={{ backgroundColor: slot.holderNickColor || '#d97706' }}
                        >
                          {(slot.holderNickname || '؟').slice(0, 1)}
                        </span>
                      )}
                      {speakingActive && (
                        <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-slate-950 animate-pulse" />
                      )}
                    </div>

                    <div className="flex flex-col min-w-0 leading-tight">
                      <span
                        className="max-w-20 truncate text-[11px] font-extrabold"
                        style={{ color: slot.holderNickColor || '#ffffff' }}
                      >
                        {slot.holderDecoratedNick || slot.holderNickname}
                      </span>
                      <span className="text-[9px] text-slate-400">
                        {slot.isMutedByMod
                          ? 'مكتوم'
                          : speakingActive
                            ? 'يتحدث الآن'
                            : `مايك ${slot.slotIndex + 1}`}
                      </span>
                    </div>

                    {isMine && (
                      <button
                        type="button"
                        onClick={() => handleLeaveMic(slot.slotIndex)}
                        className="rounded-lg bg-rose-500/20 p-1 text-rose-300 hover:bg-rose-500/35"
                        title="ترك المايك"
                      >
                        <PhoneOff className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {canControlMics && !isMine && (
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            postMicAction({
                              action: slot.isMutedByMod ? 'mod_unmute' : 'mod_mute',
                              roomId: room.id,
                              slotIndex: slot.slotIndex,
                            })
                          }
                          className="rounded-lg p-1 text-amber-300 hover:bg-amber-500/20"
                          title={slot.isMutedByMod ? 'فك كتم المايك' : 'كتم المايك'}
                        >
                          {slot.isMutedByMod ? (
                            <Mic className="h-3.5 w-3.5" />
                          ) : (
                            <MicOff className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            postMicAction({
                              action: 'mod_pull',
                              roomId: room.id,
                              slotIndex: slot.slotIndex,
                            })
                          }
                          className="rounded-lg bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300 hover:bg-rose-500/35"
                          title="سحب المايك"
                        >
                          سحب
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {statusNotice && (
        <p className="mt-1 text-[11px] text-amber-300">{statusNotice}</p>
      )}

      {/* Hidden remote audio elements for room mic streams */}
      {Object.entries(remoteStreams).map(([memberId, stream]) => (
        <RemoteMicAudio
          key={memberId}
          stream={stream}
          muted={muteAllLocal}
        />
      ))}
    </section>
  );
}

function RemoteMicAudio({
  stream,
  muted,
}: {
  stream: MediaStream;
  muted: boolean;
}) {
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.srcObject = stream;
      ref.current.muted = muted;
    }
  }, [stream, muted]);
  return <audio ref={ref} autoPlay playsInline className="hidden" />;
}
