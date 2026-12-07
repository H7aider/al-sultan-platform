import type { PlatformBadgeType } from '@/components/chat/types';

export interface SocialAuthorDTO {
  memberId: number;
  nickname: string;
  decoratedNick: string;
  memberNumber?: number | null;
  country?: string;
  avatarMediaId: string | null;
  nickColor: string;
  nickGradient?: string | null;
  activeNameGiftMediaId?: string | null;
  activeNameGiftImageUrl?: string | null;
  activeNameGiftName?: string | null;
  rankNameAr: string;
  rankColor: string;
  platformBadge: PlatformBadgeType;
  isFeaturedVip: boolean;
  badgesJson: string[] | null;
}

export interface WallCommentDTO {
  id: number;
  postId: number;
  authorMemberId: number;
  author: SocialAuthorDTO;
  content: string;
  canDelete: boolean;
  createdAt: string;
}

export interface WallPostDTO {
  id: number;
  tenantId: number;
  authorMemberId: number;
  author: SocialAuthorDTO;
  content: string;
  mediaId: string | null;
  mediaUrl: string | null;
  youtubeUrl: string | null;
  likesCount: number;
  likedByMe: boolean;
  commentsCount: number;
  isPinned: boolean;
  canDelete: boolean;
  canPin: boolean;
  comments: WallCommentDTO[];
  createdAt: string;
}

export type PodiumPeriod = 'week' | 'month' | 'all';

export interface WallPodiumLeaderDTO {
  rank: number;
  tier: 'gold' | 'silver' | 'bronze' | null;
  memberId: number;
  nickname: string;
  decoratedNick: string;
  avatarMediaId: string | null;
  nickColor: string;
  rankNameAr: string;
  rankColor: string;
  platformBadge: PlatformBadgeType;
  badgesJson: string[] | null;
  postsCount: number;
  totalLikes: number;
  totalComments: number;
  score: number;
}

export interface RatingItemDTO {
  id: number;
  raterMemberId: number;
  raterNickname: string;
  raterDecoratedNick: string;
  raterAvatarMediaId: string | null;
  raterNickColor: string;
  stars: number;
  reviewText: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RatingsSummaryDTO {
  targetMemberId: number;
  average: number;
  count: number;
  sum: number;
  myRating: RatingItemDTO | null;
  ratings: RatingItemDTO[];
  badges: string[];
}

export interface PollResultsDTO {
  options: string[];
  counts: number[];
  percentages: number[];
  totalVotes: number;
  userVote: number | null;
}

export interface SocialEventDTO {
  id: number;
  roomId: number | null;
  kind: 'quiz' | 'poll' | 'wheel' | 'kick_rival';
  title: string;
  payloadJson: Record<string, unknown>;
  status: 'active' | 'ended';
  winnerMemberId: number | null;
  winnerNickname: string | null;
  entriesCount: number;
  userEntry: {
    answerValue: string;
    isCorrect: boolean;
    pointsEarned: number;
  } | null;
  canKickRival: boolean;
  pollResults?: PollResultsDTO;
  endsAt: string | null;
  createdAt: string;
}

export interface WheelSegmentDTO {
  index: number;
  label: string;
  points: number;
  color: string;
}

export interface WheelStateDTO {
  cooldownHours: number;
  canSpin: boolean;
  lastSpinAt: string | null;
  nextSpinAt: string | null;
  remainingSeconds: number;
  segments: WheelSegmentDTO[];
}

export interface GiftTransactionDTO {
  id: number;
  giftId: number;
  giftName: string;
  giftIconEmoji: string;
  giftMediaId: string | null;
  senderMemberId: number;
  senderNickname: string;
  receiverMemberId: number;
  receiverNickname: string;
  note: string | null;
  pointsAwarded: number;
  createdAt: string;
}
