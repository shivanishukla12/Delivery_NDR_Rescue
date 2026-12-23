import { config } from './config.js';
import type { NdrAgent } from './agent.js';
import type { AppStore } from './store.js';
import type { TmsClient } from './tmsClient.js';

export class BackgroundWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly store: AppStore,
    private readonly agent: NdrAgent,
    private readonly tmsClient: TmsClient,
  ) {}

  start() {
    if (!config.enableWorker || this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, config.pollIntervalMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<{ ingested: number; reminded: number; escalated: number }> {
    if (this.running) return { ingested: 0, reminded: 0, escalated: 0 };
    this.running = true;
    try {
      const reminderStats = this.agent.runReminderSweep(new Date(), config.reminderAfterMinutes);
      let ingested = 0;

      // Only poll live external TMS automatically; local mock is seeded explicitly for clean demo UX
      if (!config.useMockTms && config.tmsApiKey) {
        const ndrs = await this.tmsClient.listAllNdrs({ apiKey: config.tmsApiKey, maxPages: 5 });
        // Prioritize Attempt 2 NDRs first (50.8% of pilot dataset is 1 miss away from RTO!)
        ndrs.sort((a, b) => b.attempt_no - a.attempt_no);
        for (const ndr of ndrs) {
          if (this.store.getConversationByAwb(ndr.awb)) continue;
          this.agent.startConversation({ ndr, tmsApiKey: config.tmsApiKey });
          ingested++;
          if (ingested >= 10) break;
        }
      }

      return { ingested, ...reminderStats };
    } catch {
      return { ingested: 0, reminded: 0, escalated: 0 };
    } finally {
      this.running = false;
    }
  }
}
