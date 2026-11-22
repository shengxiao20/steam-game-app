export function createUnpooledQuery(createClient) {
  const active = new Set();
  const metrics = { attempts: 0, established: 0, open: 0, peakOpen: 0, errors: {} };
  async function query(sql, values = []) {
    const client = createClient();
    active.add(client); metrics.attempts++;
    let connected = false;
    try {
      await client.connect(); connected = true;
      metrics.established++; metrics.open++;
      metrics.peakOpen = Math.max(metrics.peakOpen, metrics.open);
      return (await client.query(sql, values)).rows;
    } catch (error) {
      const code = String(error.code);
      metrics.errors[code] = (metrics.errors[code] ?? 0) + 1;
      throw error;
    } finally {
      try { await client.end(); }
      finally { active.delete(client); if (connected) metrics.open--; }
    }
  }
  return { query, metrics, active };
}
