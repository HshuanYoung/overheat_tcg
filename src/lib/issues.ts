export const issueTypes = ['卡牌效果', '游戏异常', '界面问题', '优化建议', '其他'] as const;
export const issuePlatforms = ['Windows', '安卓', '网页', '通用'] as const;
export const issueStatuses = ['待处理', '处理中', '待发版', '已修复', '已关闭'] as const;
export const closeReasons = ['重复问题', '不予处理'] as const;
export const MAX_IMAGES = 3;
export const MAX_IMAGE_BYTES = 720 * 1024;
export const MAX_RELEASE_ITEMS = 100;

export type IssueDraft = {
  title: string;
  type: string;
  platform: string;
  description: string;
  card: string;
  gameVersion: string;
};

export type Issue = IssueDraft & {
  id: number;
  nickname: string;
  createdAt: number;
  updatedAt: number;
  imageCount: number;
  status: string;
  closeReason: string;
  fixedVersion: string;
  revision: number;
  hidden: boolean;
  encountered: boolean;
  encounterCount: number;
  commentCount: number;
};

export type IssueComment = {
  id: number;
  nickname: string;
  body: string;
  createdAt: number;
  parentId: number | null;
};

type Viewer = { isAdmin: boolean; nickname: string };
export type IssueDetail = Viewer & { issue: Issue; comments: IssueComment[] };
export type IssueList = Viewer & { issues: Issue[]; total: number; pageSize: number };
export type IssueFilter = { page: number; q?: string; type?: string; platform?: string; status?: string; hidden?: boolean };
export type IssueChange = { revision: number; status?: string; closeReason?: string; fixedVersion?: string; hidden?: boolean };
export type ReleaseItem = { id: number; revision: number };
