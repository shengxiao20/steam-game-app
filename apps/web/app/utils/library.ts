import type { LibraryInput, LibraryRecord, Progress } from '@steam-forum/contracts';

export const progressLabels: Record<Progress, string> = {
  backlog: '未开始', playing: '正在游玩', completed: '已通关', paused: '暂时搁置', dropped: '已弃坑',
};
export const statusLabels = { owned: '已拥有', wishlist: '愿望单', ignored: '不感兴趣' };

export function saveRecord(id: number, input: LibraryInput) {
  return $fetch<LibraryRecord>(`/api/library/games/${id}`, { method: 'PUT', body: input });
}
export function removeRecord(record: LibraryRecord, ratingOnly = false) {
  const resource = ratingOnly ? 'ratings' : 'games';
  return $fetch<LibraryRecord>(`/api/library/${resource}/${record.steamAppid}`, {
    method: 'DELETE', query: { version: record.version },
  });
}
