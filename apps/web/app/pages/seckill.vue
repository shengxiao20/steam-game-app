<script setup lang="ts">
import type { SeckillClaimResult, SeckillStatus } from '@steam-forum/contracts';
import { errorMessage } from '~/utils/format';

useHead({ title: '限量秒杀 · Game Commons' });

const { user } = useAuth();
const status = ref<SeckillStatus | null>(null);
const loading = ref(false);
const loadError = ref('');
const notice = ref('');
const { pending, message, execute } = useAction();

async function loadStatus() {
  if (!user.value || loading.value) return;
  loading.value = true;
  loadError.value = '';
  try {
    status.value = await $fetch<SeckillStatus>('/api/seckill');
  } catch (error) {
    loadError.value = errorMessage(error);
  } finally {
    loading.value = false;
  }
}

async function claim() {
  notice.value = '';
  await execute(async () => {
    const result = await $fetch<SeckillClaimResult>('/api/seckill/claim', { method: 'POST' });
    if (result.status !== 'sold_out' && !result.code) throw new Error('领取结果缺少模拟兑换码');
    if (result.code && status.value) {
      status.value = {
        ...status.value,
        claimed: true,
        claimedCode: result.code,
        remaining: result.status === 'claimed' ? Math.max(0, status.value.remaining - 1) : status.value.remaining,
      };
    }
    notice.value = result.status === 'claimed'
      ? '领取成功。以下是模拟兑换码，不可用于 Steam 兑换。'
      : result.status === 'already_claimed'
        ? '你已领取过，本次返回同一兑换码。'
        : '活动名额已抢完。';
    await loadStatus();
  });
}

watch(() => user.value?.id, (id) => {
  if (!id) {
    status.value = null;
    loadError.value = '';
    notice.value = '';
  } else if (import.meta.client) {
    void loadStatus();
  }
});

onMounted(() => {
  if (user.value) void loadStatus();
});
</script>

<template>
  <section class="hero">
    <span class="eyebrow">限量活动 · 每人限领一份</span>
    <h1>Counter-Strike 2 模拟兑换码</h1>
    <p>共 20 份免费模拟码。领取结果由活动库存实时记录。</p>
  </section>

  <section class="seckill-card panel" aria-labelledby="seckill-title">
    <div class="seckill-mark" aria-hidden="true">CS2</div>
    <div class="seckill-content">
      <div class="seckill-heading">
        <div>
          <span class="tag">Steam AppID 730</span>
          <h2 id="seckill-title">{{ status?.gameName ?? 'Counter-Strike 2' }}</h2>
        </div>
        <span class="seckill-mock-label">演示活动</span>
      </div>

      <p class="seckill-disclaimer">兑换码为模拟数据，不能在 Steam 上兑换，也不代表官方赠品。</p>

      <div class="seckill-stats" aria-label="活动规则">
        <div><span>奖品总量</span><strong>20 份</strong></div>
        <div><span>剩余名额</span><strong>{{ status ? `${status.remaining} 份` : user ? (loading ? '查询中' : '—') : '登录后查看' }}</strong></div>
        <div><span>领取限制</span><strong>每人 1 份</strong></div>
      </div>

      <template v-if="!user">
        <p class="muted">登录后查看实时库存并领取。</p>
        <NuxtLink class="button" to="/login">登录后参与<AppIcon name="chevron-right" :size="16" /></NuxtLink>
      </template>
      <template v-else>
        <p v-if="loadError" class="alert" role="alert">{{ loadError }}</p>
        <p v-if="message" class="alert" role="alert">{{ message }}</p>
        <p v-if="notice" class="seckill-notice" role="status">{{ notice }}</p>
        <div v-if="status?.claimedCode" class="seckill-code" aria-label="模拟兑换码">
          <span>你的模拟兑换码</span>
          <code>{{ status.claimedCode }}</code>
        </div>
        <button
          v-else
          class="button"
          :disabled="pending || loading || !status || status.remaining === 0 || Boolean(loadError)"
          @click="claim"
        >
          {{ pending ? '正在领取…' : status?.remaining === 0 ? '名额已抢完' : '立即领取' }}
          <AppIcon name="chevron-right" :size="16" />
        </button>
        <p class="seckill-footnote">重复提交会返回同一份码，不会占用额外名额。</p>
      </template>
    </div>
  </section>
</template>
