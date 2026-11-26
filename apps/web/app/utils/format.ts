import type { ApiError } from '@steam-forum/contracts';

export function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) throw new TypeError('Expected an Error object');
  const payload = (error as Error & { data?: ApiError }).data;
  if (payload) return Array.isArray(payload.message) ? payload.message.join('；') : payload.message;
  return error.message;
}
export function formatCount(value: number | null) { return value === null ? '未提供' : value.toLocaleString('zh-CN'); }
export function formatGameName(name: string | null, appid: number) {
  return name === null ? `名称未提供（App ${appid}）` : name;
}
export function formatFree(value: boolean | null) {
  return value === null ? '免费状态未提供' : value ? '免费' : '非免费';
}
export function formatPercent(value: string | null) { return value === null ? '未提供' : `${value}%`; }

const USER_TAG_LABELS: Record<string, string> = {
  '360 video': '360° 视频', accounting: '会计', action: '动作', adventure: '冒险', aventura: '冒险', aventure: '冒险',
  'animation & modeling': '动画与建模', 'audio production': '音频制作', casual: '休闲', occasionnel: '休闲',
  'design & illustration': '设计与插画', documentary: '纪录片', education: '教育', episodic: '分章节',
  'early access': '抢先体验', '早期アクセス': '抢先体验', 'free to play': '免费游玩', gratuit: '免费游玩',
  indie: '独立游戏', independant: '独立游戏', 'インディー': '独立游戏', 'game development': '游戏开发',
  gore: '血腥', 'massively multiplayer': '大型多人在线', movie: '电影', nudity: '裸露',
  'photo editing': '图片编辑', racing: '竞速', rpg: '角色扮演', 'sexual content': '成人内容', short: '短篇',
  simulation: '模拟', simuladores: '模拟', simulators: '模拟', 'software training': '软件培训', sports: '体育',
  strategy: '策略', strategie: '策略', tutorial: '教程', utilities: '实用工具',
  'video production': '视频制作', violent: '暴力', 'web publishing': '网络出版',
};

function normalizeUserTagName(value: string) {
  return value.normalize('NFKC').trim().toLocaleLowerCase('en-US').normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC').replace(/\s+/g, ' ');
}

export function formatUserTags(tags: readonly { name: string }[]) {
  const labels = new Map<string, string>();
  for (const { name } of tags) {
    const source = name.trim();
    if (!source) continue;
    const label = USER_TAG_LABELS[normalizeUserTagName(source)] ?? source;
    labels.set(normalizeUserTagName(label), label);
  }
  return [...labels.values()].sort((left, right) => left.localeCompare(right, 'zh-CN'));
}

export function formatPrice(value: string | null, currency: string | null) {
  if (value === null) return '未提供';
  return `${value} ${currency === null ? '· 币种未提供' : currency}`;
}
export function formatTime(value: string) {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(value));
}
export function queryValue(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw createError({ statusCode: 400, statusMessage: 'Query parameters must be single strings' });
  return value;
}
