import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { checkLikeRequirement } from '@/lib/like-gates';
import { hasPermission } from '@/lib/permissions';
import {
  getRouteParams,
  serializeWatchSessionRow,
} from '@/components/chat/server/chat-helpers';

const ALLOWED_WATCH_REACTIONS = new Set(['❤️', '🔥', '😂', '👏', '🍿', '😮']);

function parseMediaUrl(
  rawUrl: string,
  hintEmbedType?: unknown
):
  | {
      ok: true;
      embedType: 'youtube' | 'video' | 'embed';
      normalizedUrl: string;
    }
  | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'يرجى إدخال رابط يوتيوب أو فيديو مباشر صالح' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'الرابط غير صالح؛ يجب أن يبدأ بـ https://' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'يُسمح بروابط http / https فقط' };
  }

  const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
  // YouTube parsing
  let ytId: string | null = null;
  if (host === 'youtu.be') {
    ytId = parsed.pathname.split('/').filter(Boolean)[0] ?? null;
  } else if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtube-nocookie.com'
  ) {
    if (parsed.pathname === '/watch') {
      ytId = parsed.searchParams.get('v');
    } else if (
      parsed.pathname.startsWith('/embed/') ||
      parsed.pathname.startsWith('/shorts/') ||
      parsed.pathname.startsWith('/live/')
    ) {
      ytId = parsed.pathname.split('/').filter(Boolean)[1] ?? null;
    }
  }
  if (ytId && /^[a-zA-Z0-9_-]{6,20}$/.test(ytId)) {
    return {
      ok: true,
      embedType: 'youtube',
      normalizedUrl: `https://www.youtube.com/embed/${ytId}`,
    };
  }

  // Respect explicit 'video' hint from Preview Inspector or file extension
  const lowerPath = (parsed.pathname + parsed.search).toLowerCase();
  if (
    hintEmbedType === 'video' ||
    /\.(mp4|webm|ogg|ogv|mp3|wav|m4a|aac|m3u8)(\?|$)/i.test(lowerPath)
  ) {
    return {
      ok: true,
      embedType: 'video',
      normalizedUrl: parsed.toString(),
    };
  }

  // Safe HTTPS embed iframe URL
  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'روابط التضمين الخارجية يجب أن تستخدم https:// لضمان الأمان والتشغيل',
    };
  }
  return {
    ok: true,
    embedType: 'embed',
    normalizedUrl: parsed.toString(),
  };
}

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const member = await authCtx.scope.getMemberById(authCtx.memberId);
    const rows = await authCtx.scope.listActiveWatchSessionsForViewer(
      member?.currentRoomId ?? null,
      authCtx.memberId
    );
    return NextResponse.json({
      sessions: rows.map(serializeWatchSessionRow),
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope } = authCtx;

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action : 'start';

    const member = await scope.getMemberById(authCtx.memberId);
    if (!member) {
      return NextResponse.json(
        { error: 'العضوية غير موجودة', code: 'MEMBER_NOT_FOUND' },
        { status: 404 }
      );
    }

    const actorHasAdminWatch =
      authCtx.platformRole === 'super_admin' ||
      authCtx.platformRole === 'owner' ||
      authCtx.rankWeight >= 80 ||
      hasPermission(authCtx, 'HOST_WATCH_PARTY') ||
      hasPermission(authCtx, 'MANAGE_ROOMS');

    if (action === 'start') {
      const scopeType = body.scopeType === 'pm' ? 'pm' : 'room';
      const mode: 'url' | 'webrtc_tab' | 'local_file' | 'cloud_relay' | 'livekit' =
        body.mode === 'livekit'
          ? 'livekit'
          : body.mode === 'cloud_relay'
            ? 'cloud_relay'
            : body.mode === 'webrtc_tab'
              ? 'webrtc_tab'
              : body.mode === 'local_file'
                ? 'local_file'
                : 'url';
      const rawTitle =
        typeof body.mediaTitle === 'string' ? body.mediaTitle.trim() : '';
      const rawSummary =
        typeof body.mediaSummary === 'string' ? body.mediaSummary.trim().slice(0, 240) : '';
      const rawAccessCode =
        typeof body.accessCode === 'string' ? body.accessCode.trim().slice(0, 32) : '';

      let targetRoomId: number | null = null;
      let targetPeerId: number | null = null;

      if (scopeType === 'pm') {
        if (authCtx.isGuest) {
          return NextResponse.json(
            {
              error: 'ميزة المشاهدة والاستماع المشتركة في الخاص متاحة للأعضاء المسجلين فقط',
              code: 'REGISTERED_ONLY',
            },
            { status: 403 }
          );
        }
        const [settings, activePurchases] = await Promise.all([
          scope.getSettings(),
          scope.listActivePurchasesForMember(authCtx.memberId),
        ]);
        const gate = checkLikeRequirement({
          actor: authCtx,
          currentLikes: member.likesCount,
          rawRequirements: settings?.likeRequirementsJson,
          feature: 'watchParty',
          activePurchases,
        });
        if (!gate.allowed) {
          return NextResponse.json(
            { error: gate.error, code: 'MIN_LIKES_REQUIRED' },
            { status: 403 }
          );
        }

        const peerId = Number(body.peerMemberId || 0);
        if (!Number.isSafeInteger(peerId) || peerId <= 0 || peerId === member.id) {
          return NextResponse.json(
            { error: 'العضو المشارك في الجلسة غير صالح', code: 'INVALID_PEER' },
            { status: 400 }
          );
        }
        const peer = await scope.getMemberById(peerId);
        if (!peer || !peer.isActive) {
          return NextResponse.json(
            { error: 'العضو غير متواجد في هذا الشات', code: 'PEER_NOT_FOUND' },
            { status: 404 }
          );
        }
        if (authCtx.platformRole !== 'super_admin') {
          const ignored = await scope.isIgnored(peer.id, member.id);
          if (ignored) {
            return NextResponse.json(
              { error: 'لا يمكنك بدء مشاهدة مشتركة مع عضو قام بتجاهلك', code: 'IGNORED' },
              { status: 403 }
            );
          }
        }
        targetPeerId = peer.id;
      } else {
        const requestedRoomId = Number(body.roomId || member.currentRoomId || 0);
        if (!Number.isSafeInteger(requestedRoomId) || requestedRoomId <= 0) {
          return NextResponse.json(
            { error: 'يرجى الدخول إلى غرفة أولاً', code: 'INVALID_ROOM' },
            { status: 400 }
          );
        }
        const room = await scope.getRoomById(requestedRoomId);
        if (!room) {
          return NextResponse.json(
            { error: 'الغرفة غير موجودة', code: 'ROOM_NOT_FOUND' },
            { status: 404 }
          );
        }

        const canHostRoomWatch =
          actorHasAdminWatch ||
          (room.isTemporary && room.createdByMemberId === member.id);

        if (!canHostRoomWatch) {
          return NextResponse.json(
            {
              error:
                'بدء البث المباشر للغرفة متاح لمن يملك صلاحية «البث المباشر وسينما الغرفة» أو مدراء الغرف ومنشئي الغرف المؤقتة فقط',
              code: 'FORBIDDEN_ROOM_WATCH',
            },
            { status: 403 }
          );
        }
        targetRoomId = room.id;
      }

      let embedType:
        | 'youtube'
        | 'video'
        | 'embed'
        | 'live_tab'
        | 'live_file'
        | 'cloud_relay'
        | 'livekit' =
        mode === 'livekit'
          ? 'livekit'
          : mode === 'cloud_relay'
            ? 'cloud_relay'
            : mode === 'local_file'
              ? 'video'
              : 'live_tab';
      let normalizedUrl: string | null = null;
      if (mode === 'url') {
        const parsed = parseMediaUrl(String(body.mediaUrl ?? ''), body.embedType);
        if (!parsed.ok) {
          return NextResponse.json(
            { error: parsed.error, code: 'INVALID_MEDIA_URL' },
            { status: 400 }
          );
        }
        embedType = parsed.embedType;
        normalizedUrl = parsed.normalizedUrl;
      }

      const relayMimeType =
        (mode === 'cloud_relay' || mode === 'local_file') &&
        typeof body.relayMimeType === 'string'
          ? body.relayMimeType.trim().slice(0, 96)
          : mode === 'cloud_relay'
            ? 'video/mp4;codecs=avc1.42E01E,mp4a.40.2'
            : null;
      const relayDelaySec =
        body.relayDelaySec !== undefined && Number.isFinite(Number(body.relayDelaySec))
          ? Math.max(8, Math.min(30, Math.trunc(Number(body.relayDelaySec))))
          : 20;
      const relayQuality =
        typeof body.relayQuality === 'string' &&
        ['360p', '480p', '720p'].includes(body.relayQuality)
          ? body.relayQuality
          : '480p';

      const hostNick = member.decoratedNick || member.nickname;
      const mediaTitle =
        rawTitle ||
        (mode === 'livekit'
          ? 'بث مباشر فائق الجودة (LiveKit)'
          : mode === 'cloud_relay'
            ? 'بث مباشر للفلم (سيرفر مؤقت صافي)'
            : mode === 'webrtc_tab'
              ? 'بث مباشر لتبويب الفلم (فيديو + صوت)'
              : mode === 'local_file'
                ? 'فيديو مباشر من جهاز المضيف'
                : embedType === 'youtube'
                  ? 'جلسة يوتيوب مشتركة'
                  : 'جلسة مشاهدة واستماع مشتركة');

      let created = await scope.startWatchSession({
        scopeType,
        roomId: targetRoomId,
        peerMemberId: targetPeerId,
        hostMemberId: member.id,
        hostNickSnapshot: hostNick,
        mode,
        embedType,
        mediaUrl: normalizedUrl,
        mediaTitle,
        mediaSummary: rawSummary || null,
        accessCode: rawAccessCode || null,
        relayMimeType,
        relayDelaySec,
        relayQuality,
      });

      if (!created) {
        return NextResponse.json(
          { error: 'تعذر إنشاء جلسة المشاهدة', code: 'CREATE_FAILED' },
          { status: 500 }
        );
      }

      // For Instant Local Short Video Upload (<= 25MB), wire mediaUrl directly to our HTTP 206 Range endpoint!
      if (mode === 'local_file') {
        const mediaEndpointUrl = `/api/t/${encodeURIComponent(slug)}/watch-party/media/${created.id}`;
        const updated = await scope.updateWatchSessionPlayback(created.id, {
          mediaUrl: mediaEndpointUrl,
          embedType: 'video',
          isPlaying: false, // becomes true once upload finishes
          playbackSec: 0,
        });
        if (updated) created = updated;
      }

      if (scopeType === 'room' && targetRoomId) {
        await scope.insertMessage({
          roomId: targetRoomId,
          senderMemberId: member.id,
          senderNickSnapshot: hostNick,
          senderColorSnapshot: member.nickColor,
          kind: 'system',
          content: `🎬 بدأ ${hostNick} جلسة مشاهدة واستماع مشتركة: ${mediaTitle}`,
        });
      } else if (scopeType === 'pm' && targetPeerId) {
        await scope.insertPrivateMessage({
          fromMemberId: member.id,
          toMemberId: targetPeerId,
          kind: 'text',
          content: `🎬 دعاك إلى جلسة مشاهدة واستماع مشتركة: ${mediaTitle}`,
        });
      }

      return NextResponse.json(
        { ok: true, session: serializeWatchSessionRow(created) },
        { status: 201 }
      );
    }

    // All remaining actions operate on an existing active session
    const sessionId = Number(body.sessionId || 0);
    if (!Number.isSafeInteger(sessionId) || sessionId <= 0) {
      return NextResponse.json(
        { error: 'معرف الجلسة غير صالح', code: 'INVALID_SESSION_ID' },
        { status: 400 }
      );
    }
    const existing = await scope.getWatchSessionById(sessionId);
    if (!existing || !existing.isActive) {
      return NextResponse.json(
        { error: 'جلسة المشاهدة غير نشطة أو غير موجودة', code: 'NOT_FOUND' },
        { status: 404 }
      );
    }

    // Verify optional Watch Party Access Password
    if (action === 'verify_code') {
      const provided = typeof body.code === 'string' ? body.code.trim() : '';
      const requiredCode = (existing.accessCode || '').trim();
      if (!requiredCode || existing.hostMemberId === member.id || actorHasAdminWatch) {
        return NextResponse.json({ ok: true, unlocked: true });
      }
      if (provided !== requiredCode) {
        return NextResponse.json(
          { error: 'رمز الدخول للسهرة غير صحيح', code: 'INVALID_ACCESS_CODE' },
          { status: 403 }
        );
      }
      return NextResponse.json({ ok: true, unlocked: true });
    }

    // 1-Click Friend Invite to Watch Party (sends direct PM with optional access code!)
    if (action === 'invite_friend') {
      const targetId = Number(body.targetMemberId || 0);
      if (!Number.isSafeInteger(targetId) || targetId <= 0 || targetId === member.id) {
        return NextResponse.json(
          { error: 'العضو المختار غير صالح للدعوة', code: 'INVALID_TARGET' },
          { status: 400 }
        );
      }
      const target = await scope.getMemberById(targetId);
      if (!target || !target.isActive) {
        return NextResponse.json(
          { error: 'العضو غير متواجد حالياً', code: 'TARGET_NOT_FOUND' },
          { status: 404 }
        );
      }
      const canShareCode =
        existing.hostMemberId === member.id ||
        existing.coHostMemberId === member.id ||
        actorHasAdminWatch;
      const codeHint =
        canShareCode && existing.accessCode
          ? ` 🔐 رمز الدخول: ${existing.accessCode}`
          : '';
      await scope.insertPrivateMessage({
        fromMemberId: member.id,
        toMemberId: target.id,
        kind: 'text',
        content: `🎬 دعاك ${member.decoratedNick || member.nickname} لحضور السهرة المباشرة الآن: «${existing.mediaTitle}»${codeHint}`,
      });
      return NextResponse.json({ ok: true, invitedNick: target.decoratedNick || target.nickname });
    }

    // Announce Premiere Countdown in Room Chat
    if (action === 'announce_countdown') {
      const isHost = existing.hostMemberId === member.id;
      const isCoHost = existing.coHostMemberId === member.id;
      if (!isHost && !isCoHost && !actorHasAdminWatch) {
        return NextResponse.json({ error: 'غير مصرح', code: 'FORBIDDEN' }, { status: 403 });
      }
      const seconds = Math.max(5, Math.min(300, Math.trunc(Number(body.seconds || 30))));
      if (existing.scopeType === 'room' && existing.roomId) {
        await scope.insertMessage({
          roomId: existing.roomId,
          senderMemberId: member.id,
          senderNickSnapshot: member.decoratedNick || member.nickname,
          senderColorSnapshot: member.nickColor,
          kind: 'system',
          content: `⏱️ يبدأ عرض «${existing.mediaTitle}» خلال ${seconds} ثانية — جهّزوا الفشار وانضموا الآن! 🍿`,
        });
      }
      return NextResponse.json({ ok: true });
    }

    // Feature #1: Live Floating Reactions (any room/PM participant!)
    if (action === 'react') {
      const emoji = typeof body.emoji === 'string' ? body.emoji.trim() : '';
      if (!ALLOWED_WATCH_REACTIONS.has(emoji)) {
        return NextResponse.json(
          { error: 'التفاعل غير صالح', code: 'INVALID_REACTION' },
          { status: 400 }
        );
      }
      if (
        existing.scopeType === 'pm' &&
        existing.hostMemberId !== member.id &&
        existing.peerMemberId !== member.id
      ) {
        return NextResponse.json(
          { error: 'غير مصرح بالتفاعل في هذه الجلسة الخاصة', code: 'FORBIDDEN' },
          { status: 403 }
        );
      }
      const reactions = await scope.appendWatchSessionReaction(sessionId, {
        emoji,
        nick: member.decoratedNick || member.nickname,
      });
      return NextResponse.json({ ok: true, reactions: reactions ?? [] });
    }

    // Feature #2: Pass Remote («إعطاء الريموت» لشريك في الغرفة)
    if (action === 'pass_remote') {
      const canGrantRemote =
        existing.hostMemberId === member.id || actorHasAdminWatch;
      if (!canGrantRemote) {
        return NextResponse.json(
          { error: 'فقط مضيف البث أو الإدارة يمكنه إعطاء أو سحب الريموت', code: 'FORBIDDEN' },
          { status: 403 }
        );
      }
      const rawTargetId = body.targetMemberId;
      if (rawTargetId === null || rawTargetId === undefined || Number(rawTargetId) <= 0) {
        const updated = await scope.setWatchSessionCoHost(sessionId, null, null);
        if (existing.scopeType === 'room' && existing.roomId) {
          await scope.insertMessage({
            roomId: existing.roomId,
            senderMemberId: member.id,
            senderNickSnapshot: member.decoratedNick || member.nickname,
            senderColorSnapshot: member.nickColor,
            kind: 'system',
            content: `🎮 استعاد ${member.decoratedNick || member.nickname} ريموت التحكم في البث المباشر`,
          });
        }
        return NextResponse.json({
          ok: true,
          session: updated ? serializeWatchSessionRow(updated) : null,
        });
      }

      const targetId = Number(rawTargetId);
      if (!Number.isSafeInteger(targetId) || targetId <= 0 || targetId === existing.hostMemberId) {
        return NextResponse.json(
          { error: 'العضو المختار غير صالح للريموت', code: 'INVALID_TARGET' },
          { status: 400 }
        );
      }
      const target = await scope.getMemberById(targetId);
      if (!target || !target.isActive) {
        return NextResponse.json(
          { error: 'العضو المختار غير موجود', code: 'TARGET_NOT_FOUND' },
          { status: 404 }
        );
      }
      const targetNick = target.decoratedNick || target.nickname;
      const updated = await scope.setWatchSessionCoHost(sessionId, target.id, targetNick);
      if (existing.scopeType === 'room' && existing.roomId) {
        await scope.insertMessage({
          roomId: existing.roomId,
          senderMemberId: member.id,
          senderNickSnapshot: member.decoratedNick || member.nickname,
          senderColorSnapshot: member.nickColor,
          kind: 'system',
          content: `🎮 منح ${member.decoratedNick || member.nickname} ريموت التحكم في البث المباشر إلى ${targetNick}!`,
        });
      }
      return NextResponse.json({
        ok: true,
        session: updated ? serializeWatchSessionRow(updated) : null,
      });
    }

    // Playback sync / live media swap / stop
    if (action === 'sync_state' || action === 'stop') {
      const isHost = existing.hostMemberId === member.id;
      const isCoHost = existing.coHostMemberId === member.id;
      const canControl = isHost || isCoHost || actorHasAdminWatch;

      if (!canControl) {
        return NextResponse.json(
          { error: 'فقط مضيف الجلسة أو حامل الريموت يمكنه التحكم في البث', code: 'FORBIDDEN' },
          { status: 403 }
        );
      }

      if (action === 'stop') {
        if (isCoHost && !isHost && !actorHasAdminWatch) {
          return NextResponse.json(
            { error: 'حامل الريموت يمكنه التحكم بالتشغيل وتغيير الفيديو، وإنهاء البث للمضيف أو الإدارة', code: 'FORBIDDEN' },
            { status: 403 }
          );
        }
        await scope.stopWatchSession(sessionId);
        return NextResponse.json({ ok: true, stopped: true });
      }

      let nextMediaUrl: string | undefined;
      let nextEmbedType: 'youtube' | 'video' | 'embed' | undefined;
      if (typeof body.mediaUrl === 'string' && body.mediaUrl.trim()) {
        const parsed = parseMediaUrl(body.mediaUrl, body.embedType);
        if (!parsed.ok) {
          return NextResponse.json(
            { error: parsed.error, code: 'INVALID_MEDIA_URL' },
            { status: 400 }
          );
        }
        nextMediaUrl = parsed.normalizedUrl;
        nextEmbedType = parsed.embedType;
      }

      const updated = await scope.updateWatchSessionPlayback(sessionId, {
        isPlaying:
          typeof body.isPlaying === 'boolean' ? body.isPlaying : undefined,
        playbackSec:
          body.playbackSec !== undefined && Number.isFinite(Number(body.playbackSec))
            ? Number(body.playbackSec)
            : undefined,
        mediaTitle:
          typeof body.mediaTitle === 'string' ? body.mediaTitle : undefined,
        mediaSummary:
          typeof body.mediaSummary === 'string' || body.mediaSummary === null
            ? (body.mediaSummary as string | null)
            : undefined,
        mediaUrl: nextMediaUrl,
        embedType: nextEmbedType,
      });

      return NextResponse.json({
        ok: true,
        session: updated ? serializeWatchSessionRow(updated) : null,
      });
    }

    return NextResponse.json(
      { error: 'إجراء غير معروف', code: 'INVALID_ACTION' },
      { status: 400 }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}
