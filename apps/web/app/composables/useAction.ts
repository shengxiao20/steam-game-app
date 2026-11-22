import { errorMessage } from '~/utils/format';

// User-triggered actions report errors in a visible alert. Success code runs only after the API succeeds.
export function useAction() {
  const pending = ref(false);
  const message = ref('');
  async function execute(action: () => Promise<void>) {
    if (pending.value) throw new Error('An action is already running');
    pending.value = true;
    message.value = '';
    try { await action(); }
    catch (error) { message.value = errorMessage(error); }
    finally { pending.value = false; }
  }
  return { pending, message, execute };
}
