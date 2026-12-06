import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

export interface InspectedWatchCandidate {
  id: string;
  label: string;
  embedType: 'youtube' | 'video' | 'embed';
  url: string;
  isVideoOnly: boolean;
  recommended: boolean;
}

function isBlockedHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h.startsWith('fe80:') ||
    h.startsWith('fc') ||
    h.startsWith('fd')
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const n = parseInt(dec, 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function tryResolveUrl(raw: string, base: URL): string | null {
  const cleaned = decodeHtmlEntities(raw).trim();
  if (!cleaned || cleaned.startsWith('javascript:') || cleaned.startsWith('data:') || cleaned.startsWith('about:')) {
    return null;
  }
  try {
    const u = new URL(cleaned, base);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (isBlockedHost(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function extractYoutubeId(u: URL): string | null {
  const host = u.hostname.replace(/^www\./i, '').toLowerCase();
  let ytId: string | null = null;
  if (host === 'youtu.be') {
    ytId = u.pathname.split('/').filter(Boolean)[0] ?? null;
  } else if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtube-nocookie.com'
  ) {
    if (u.pathname === '/watch') {
      ytId = u.searchParams.get('v');
    } else if (
      u.pathname.startsWith('/embed/') ||
      u.pathname.startsWith('/shorts/') ||
      u.pathname.startsWith('/live/')
    ) {
      ytId = u.pathname.split('/').filter(Boolean)[1] ?? null;
    }
  }
  return ytId && /^[a-zA-Z0-9_-]{6,20}$/.test(ytId) ? ytId : null;
}

const JUNK_IFRAME_PATTERN =
  /(doubleclick|googlesyndication|googletagmanager|google-analytics|facebook\.com\/plugins|platform\.twitter|disqus\.com|recaptcha|hcaptcha|turnstile|cloudflare|adservice|adnxs|taboola|outbrain|mgid|popads|chatango|tawk\.to|crisp\.chat)/i;

const VIDEO_PLAYER_HINT_PATTERN =
  /(embed|player|watch|stream|video|vid|ok\.ru|vk\.com|vimeo|dailymotion|youtube|mp4|m3u8|uqload|dood|filemoon|mixdrop|streamtape|vidoza|govid|vidbom|vidshare|megamax|mycima|wecima|arabseed|shahid|cima)/i;

function scoreIframeUrl(urlStr: string, pageHost: string): number {
  if (JUNK_IFRAME_PATTERN.test(urlStr)) return -100;
  let score = 10;
  if (VIDEO_PLAYER_HINT_PATTERN.test(urlStr)) score += 40;
  try {
    const u = new URL(urlStr);
    if (u.protocol === 'https:') score += 10;
    if (u.hostname.replace(/^www\./, '') !== pageHost.replace(/^www\./, '')) {
      score += 15; // external video player host
    }
  } catch {
    return -100;
  }
  return score;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    await requireTenantAuth(req, slug);

    const body = (await req.json().catch(() => ({}))) as { url?: unknown };
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    if (!rawUrl) {
      return NextResponse.json(
        { error: 'يرجى لصق رابط الفلم أو الفيديو للمعاينة والفحص' },
        { status: 400 }
      );
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return NextResponse.json(
        { error: 'الرابط غير صالح؛ تأكد من أنه يبدأ بـ https://' },
        { status: 400 }
      );
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return NextResponse.json(
        { error: 'يُسمح بروابط http / https فقط' },
        { status: 400 }
      );
    }
    if (isBlockedHost(parsed.hostname)) {
      return NextResponse.json(
        { error: 'هذا النطاق غير مسموح به' },
        { status: 400 }
      );
    }

    // 0. Fast path: Cinemana (Shabakaty private ISP VOD — must be extracted on Host's own browser & relayed via Cloud Relay!)
    const lowerHost = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    if (lowerHost.includes('cinemana') && lowerHost.includes('shabakaty')) {
      const idMatch = /\/video\/(?:ar|en|ku)?\/?(\d+)/i.exec(parsed.pathname) || /\/(\d+)(?:\/|$)/.exec(parsed.pathname);
      if (idMatch?.[1]) {
        return NextResponse.json({
          pageTitle: 'فيلم من سيرفر سينمانا',
          frameBlockedWarning: false,
          clientSideExtractor: 'cinemana',
          extractorVideoId: idMatch[1],
          isPrivateIspSource: true,
          candidates: [] satisfies InspectedWatchCandidate[],
        });
      }
    }

    // 1. Fast path: YouTube
    const ytId = extractYoutubeId(parsed);
    if (ytId) {
      let pageTitle = 'جلسة يوتيوب مشتركة';
      try {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), 3000);
        const oRes = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.toString())}&format=json`,
          { signal: controller.signal }
        );
        clearTimeout(t);
        if (oRes.ok) {
          const oJson = (await oRes.json()) as { title?: string };
          if (oJson.title) pageTitle = oJson.title.slice(0, 140);
        }
      } catch {
        // ignore oEmbed failure
      }
      return NextResponse.json({
        pageTitle,
        frameBlockedWarning: false,
        candidates: [
          {
            id: 'yt-direct',
            label: 'مشغّل يوتيوب الصافي (فيديو فقط)',
            embedType: 'youtube',
            url: `https://www.youtube.com/embed/${ytId}`,
            isVideoOnly: true,
            recommended: true,
          },
        ] satisfies InspectedWatchCandidate[],
      });
    }

    // 2. Fast path: Vimeo / Dailymotion
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    if (host === 'vimeo.com') {
      const vimeoId = parsed.pathname.split('/').filter(Boolean)[0];
      if (vimeoId && /^\d+$/.test(vimeoId)) {
        return NextResponse.json({
          pageTitle: 'فيديو Vimeo',
          frameBlockedWarning: false,
          candidates: [
            {
              id: 'vimeo-direct',
              label: 'مشغّل Vimeo الصافي (فيديو فقط)',
              embedType: 'embed',
              url: `https://player.vimeo.com/video/${vimeoId}`,
              isVideoOnly: true,
              recommended: true,
            },
          ] satisfies InspectedWatchCandidate[],
        });
      }
    }
    if (host === 'dailymotion.com' || host === 'dai.ly') {
      const dmId =
        host === 'dai.ly'
          ? parsed.pathname.split('/').filter(Boolean)[0]
          : parsed.pathname.startsWith('/video/')
            ? parsed.pathname.split('/').filter(Boolean)[1]
            : null;
      if (dmId && /^[a-zA-Z0-9]+$/.test(dmId)) {
        return NextResponse.json({
          pageTitle: 'فيديو Dailymotion',
          frameBlockedWarning: false,
          candidates: [
            {
              id: 'dm-direct',
              label: 'مشغّل Dailymotion الصافي (فيديو فقط)',
              embedType: 'embed',
              url: `https://www.dailymotion.com/embed/video/${dmId}`,
              isVideoOnly: true,
              recommended: true,
            },
          ] satisfies InspectedWatchCandidate[],
        });
      }
    }

    // 3. Fast path: Direct Video / HLS / Audio URL
    if (/\.(mp4|webm|ogg|ogv|m3u8|mp3|wav|m4a|aac)(\?.*)?$/i.test(parsed.pathname + parsed.search)) {
      const fileName = decodeURIComponent(
        parsed.pathname.split('/').filter(Boolean).pop() || 'بث فيديو مباشر'
      ).replace(/\.[a-z0-9]{2,5}$/i, '');
      return NextResponse.json({
        pageTitle: fileName.slice(0, 140) || 'فيديو مباشر',
        frameBlockedWarning: false,
        candidates: [
          {
            id: 'direct-media',
            label: /\.m3u8/i.test(parsed.pathname + parsed.search)
              ? 'بث فيديو مباشر HLS (فيديو فقط)'
              : 'رابط فيديو/صوت مباشر صافي',
            embedType: 'video',
            url: parsed.toString(),
            isVideoOnly: true,
            recommended: true,
          },
        ] satisfies InspectedWatchCandidate[],
      });
    }

    // 4. General Movie / Video Webpage Inspection (extracts video-only stream or clean player iframe!)
    let pageTitle = parsed.hostname.replace(/^www\./i, '');
    let frameBlockedWarning = false;
    const candidates: InspectedWatchCandidate[] = [];
    const seenUrls = new Set<string>();

    const addCandidate = (c: Omit<InspectedWatchCandidate, 'id'>) => {
      if (seenUrls.has(c.url)) return;
      seenUrls.add(c.url);
      candidates.push({ ...c, id: `cand-${candidates.length + 1}` });
    };

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(parsed.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'user-agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'accept-language': 'ar,en-US;q=0.9,en;q=0.8',
        },
      });
      clearTimeout(timeout);

      const finalUrl = res.url ? new URL(res.url) : parsed;
      if (isBlockedHost(finalUrl.hostname)) {
        return NextResponse.json(
          { error: 'تم توجيه الرابط إلى عنوان غير مسموح' },
          { status: 400 }
        );
      }

      const xfo = (res.headers.get('x-frame-options') || '').toLowerCase();
      const csp = (res.headers.get('content-security-policy') || '').toLowerCase();
      if (
        xfo.includes('deny') ||
        xfo.includes('sameorigin') ||
        /frame-ancestors\s+[^;]*('none'|'self')/i.test(csp)
      ) {
        frameBlockedWarning = true;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (
        contentType.startsWith('video/') ||
        contentType.startsWith('audio/') ||
        contentType.includes('mpegurl')
      ) {
        addCandidate({
          label: 'بث فيديو/صوت مباشر صافي',
          embedType: 'video',
          url: finalUrl.toString(),
          isVideoOnly: true,
          recommended: true,
        });
      } else if (contentType.includes('html') || contentType.includes('text')) {
        const rawText = (await res.text()).slice(0, 1_200_000);

        // Extract title
        const ogTitleMatch =
          /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(rawText) ||
          /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i.exec(rawText);
        const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(rawText);
        const extractedTitle = decodeHtmlEntities(
          ogTitleMatch?.[1] || titleMatch?.[1] || ''
        );
        if (extractedTitle) {
          pageTitle = extractedTitle.slice(0, 140);
        }

        // 4A. Direct video sources (<video src>, <source src>, og:video, JSON-LD contentUrl)
        const directMediaPatterns = [
          /<meta[^>]+property=["']og:video(?::secure_url|:url)?["'][^>]+content=["']([^"']+)["']/gi,
          /<(?:video|source)[^>]+src=["']([^"']+)["']/gi,
          /"contentUrl"\s*:\s*"(https?:[^"]+)"/gi,
        ];
        for (const pat of directMediaPatterns) {
          let m: RegExpExecArray | null;
          while ((m = pat.exec(rawText)) !== null) {
            const resolved = tryResolveUrl(m[1].replace(/\\\//g, '/'), finalUrl);
            if (!resolved) continue;
            if (/\.(mp4|webm|m3u8|ogg|mp3)(\?|$)/i.test(resolved)) {
              addCandidate({
                label: /\.m3u8/i.test(resolved)
                  ? `بث HLS مستخرج تلقائياً (فيديو فقط)`
                  : `فيديو MP4 مستخرج تلقائياً (فيديو فقط)`,
                embedType: 'video',
                url: resolved,
                isVideoOnly: true,
                recommended: candidates.length === 0,
              });
            }
          }
        }

        // 4B. Raw .m3u8 / .mp4 streams inside script blocks (skipping ads/posters)
        const rawStreamRegex =
          /https?:\/\/[^"'\\\s<>]{6,400}\.(?:m3u8|mp4)(?:\?[^"'\\\s<>]{0,200})?/gi;
        let sm: RegExpExecArray | null;
        let streamCount = 0;
        while ((sm = rawStreamRegex.exec(rawText)) !== null && streamCount < 5) {
          const resolved = tryResolveUrl(sm[0].replace(/\\\//g, '/'), finalUrl);
          if (!resolved || JUNK_IFRAME_PATTERN.test(resolved)) continue;
          if (!seenUrls.has(resolved)) {
            streamCount += 1;
            addCandidate({
              label: /\.m3u8/i.test(resolved)
                ? `سيرفر بث مباشر HLS #${streamCount} (فيديو فقط)`
                : `فيديو مباشر MP4 #${streamCount} (فيديو فقط)`,
              embedType: 'video',
              url: resolved,
              isVideoOnly: true,
              recommended: candidates.length === 0,
            });
          }
        }

        // 4C. Clean embedded video player iframes (<iframe src / data-src> + JSON-LD embedUrl)
        const iframeUrls: Array<{ url: string; score: number }> = [];
        const iframePatterns = [
          /<iframe[^>]+(?:src|data-src|data-lazy-src)=["']([^"']+)["']/gi,
          /"embedUrl"\s*:\s*"(https?:[^"]+)"/gi,
        ];
        for (const pat of iframePatterns) {
          let im: RegExpExecArray | null;
          while ((im = pat.exec(rawText)) !== null) {
            const resolved = tryResolveUrl(im[1].replace(/\\\//g, '/'), finalUrl);
            if (!resolved) continue;
            const sc = scoreIframeUrl(resolved, finalUrl.hostname);
            if (sc > 0) {
              iframeUrls.push({ url: resolved, score: sc });
            }
          }
        }

        iframeUrls.sort((a, b) => b.score - a.score);
        let playerIdx = 0;
        for (const entry of iframeUrls) {
          if (playerIdx >= 6) break;
          if (seenUrls.has(entry.url)) continue;
          try {
            const iu = new URL(entry.url);
            const ytInner = extractYoutubeId(iu);
            playerIdx += 1;
            if (ytInner) {
              addCandidate({
                label: `مشغّل يوتيوب مستخرج #${playerIdx} (فيديو فقط)`,
                embedType: 'youtube',
                url: `https://www.youtube.com/embed/${ytInner}`,
                isVideoOnly: true,
                recommended: candidates.length === 0,
              });
            } else if (iu.protocol === 'https:') {
              addCandidate({
                label: `مشغّل الفلم المعزول #${playerIdx} — ${iu.hostname.replace(/^www\./, '')}`,
                embedType: 'embed',
                url: entry.url,
                isVideoOnly: true,
                recommended: candidates.length === 0,
              });
            }
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // Target site unreachable from server or timed out — still allow direct iframe preview fallback if https
    }

    // 5. Never expose raw full websites to viewers!
    // If no pure video / isolated player was found, direct Host to Tab Capture + Video-Only Crop Box -> Cloud Relay!
    if (candidates.length === 0) {
      return NextResponse.json({
        pageTitle,
        frameBlockedWarning,
        suggestTabCapture: true,
        candidates: [] satisfies InspectedWatchCandidate[],
        notice:
          'هذا الموقع لا يتيح رابط فيديو مباشر خارجي (أو يتطلب شبكتك الخاصة). لضمان ظهور الفيديو فقط للمشاهدين بدون أي متصفح أو موقع، افتح الفلم في تبويب عادي ثم استخدم «التقاط الفيديو من التبويب + أداة قص الفيديو فقط» للبث عبر السيرفر المؤقت.',
      });
    }

    return NextResponse.json({
      pageTitle,
      frameBlockedWarning,
      suggestTabCapture: false,
      candidates,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
