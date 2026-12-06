import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { checkLikeRequirement } from '@/lib/like-gates';
import { hasPermission } from '@/lib/permissions';
import {
  getRouteParams,
  serializeWatchSessionRow,
} from '@/components/chat/server/chat-helpers';

function parseMediaUrl(rawUrl: string): {
  ok: true;
  embedType: 'youtube' | 'video' | 'embed';
  normalizedUrl: string;
} | { ok: false; error: string } {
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

  // Direct video/audio file extensions
  const lowerPath = parsed.pathname.toLowerCase();
  if (
    /\.(mp4|webm|ogg|ogv|mp3|wav|m4a|aac|m3u8)$/i.test(lowerPath)
  ) {
    return {
      ok: true,
      embedType: 'video',
      normalizedUrl: parsed.toString(),
    };
  }

  // Otherwise safe HTTPS embed iframe URL (e.g., Vimeo, Dailymotion, SoundCloud, embed links)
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

    if (action === 'start') {
      const scopeType = body.scopeType === 'pm' ? 'pm' : 'room';
      const mode = body.mode === 'webrtc_tab' ? 'webrtc_tab' : 'url';
      const rawTitle =
        typeof body.mediaTitle === 'string' ? body.mediaTitle.trim() : '';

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
        const settings = await scope.getSettings();
        const gate = checkLikeRequirement({
          actor: authCtx,
          currentLikes: member.likesCount,
          rawRequirements: settings?.likeRequirementsJson,
          feature: 'watchParty',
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
          authCtx.platformRole === 'super_admin' ||
          authCtx.platformRole === 'owner' ||
          authCtx.rankWeight >= 80 ||
          hasPermission(authCtx, 'MANAGE_ROOMS') ||
          (room.isTemporary && room.createdByMemberId === member.id);

        if (!canHostRoomWatch) {
          return NextResponse.json(
            {
              error:
                'بدء جلسة المشاهدة للغرفة العامة متاح لمدراء الغرف ومنشئي الغرف المؤقتة فقط (يمكنك بدء جلسة خاصة مع صديقك من نافذة الخاص)',
              code: 'FORBIDDEN_ROOM_WATCH',
            },
            { status: 403 }
          );
        }
        targetRoomId = room.id;
      }

      let embedType: 'youtube' | 'video' | 'embed' | 'live_tab' = 'live_tab';
      let normalizedUrl: string | null = null;
      if (mode === 'url') {
        const parsed = parseMediaUrl(String(body.mediaUrl ?? ''));
        if (!parsed.ok) {
          return NextResponse.json(
            { error: parsed.error, code: 'INVALID_MEDIA_URL' },
            { status: 400 }
          );
        }
        embedType = parsed.embedType;
        normalizedUrl = parsed.normalizedUrl;
      }

      const hostNick = member.decoratedNick || member.nickname;
      const mediaTitle =
        rawTitle ||
        (mode === 'webrtc_tab'
          ? 'بث مباشر لتبويب الفلم (فيديو + صوت)'
          : embedType === 'youtube'
            ? 'جلسة يوتيوب مشتركة'
            : 'جلسة مشاهدة واستماع مشتركة');

      const created = await scope.startWatchSession({
        scopeType,
        roomId: targetRoomId,
        peerMemberId: targetPeerId,
        hostMemberId: member.id,
        hostNickSnapshot: hostNick,
        mode,
        embedType,
        mediaUrl: normalizedUrl,
        mediaTitle,
      });

      if (!created) {
        return NextResponse.json(
          { error: 'تعذر إنشاء جلسة المشاهدة', code: 'CREATE_FAILED' },
          { status: 500 }
        );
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

    if (action === 'sync_state' || action === 'stop') {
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

      const canControl =
        existing.hostMemberId === member.id ||
        authCtx.platformRole === 'super_admin' ||
        authCtx.platformRole === 'owner' ||
        hasPermission(authCtx, 'MANAGE_ROOMS');

      if (!canControl) {
        return NextResponse.json(
          { error: 'فقط مضيف الجلسة أو إدارة الغرف يمكنه التحكم في البث', code: 'FORBIDDEN' },
          { status: 403 }
        );
      }

      if (action === 'stop') {
        await scope.stopWatchSession(sessionId);
        return NextResponse.json({ ok: true, stopped: true });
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
