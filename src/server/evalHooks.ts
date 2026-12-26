import express from 'express';
import { config } from './config.js';
import type { NdrAgent } from './agent.js';
import type { TmsClient } from './tmsClient.js';

export function createEvalHooksRouter(agent: NdrAgent, tmsClient: TmsClient): express.Router {
  const router = express.Router();

  router.use((_req, res, next) => {
    if (!config.enableEvalHooks) {
      res.status(404).json({ error: 'Eval hooks are disabled. Set ENABLE_EVAL_HOOKS=true.' });
      return;
    }
    next();
  });

  // Exact contract: POST /api/eval/conversations { "awb", "tms_api_key" }
  router.post('/conversations', async (req, res) => {
    try {
      const awb = String(req.body?.awb || '').trim();
      const tmsApiKey = String(req.body?.tms_api_key || '').trim();
      if (!awb || !tmsApiKey) {
        res.status(400).json({ error: 'Both "awb" and "tms_api_key" are required.' });
        return;
      }

      let ndr = null;
      try {
        ndr = await tmsClient.getNdrByAwb(awb, tmsApiKey);
      } catch (err) {
        console.warn(
          `[eval] Primary TMS lookup failed for ${awb}:`,
          err instanceof Error ? err.message : String(err),
        );
      }
      let tmsBaseUrl: string | undefined;

      const evalBase = config.evalTmsBaseUrl;
      if (!ndr && evalBase && evalBase !== tmsClient.getBaseUrl()) {
        try {
          const remoteNdr = await tmsClient.getNdrByAwb(awb, tmsApiKey, evalBase);
          if (remoteNdr) {
            ndr = remoteNdr;
            tmsBaseUrl = evalBase;
          }
        } catch (err) {
          console.warn(
            `[eval] Fallback fetch from EVAL_TMS_BASE_URL failed for ${awb}:`,
            err instanceof Error ? err.message : String(err),
          );
        }
      }

      if (!ndr) {
        res.status(404).json({ error: `NDR not found in TMS for AWB ${awb}` });
        return;
      }

      const result = agent.startConversation({ ndr, tmsApiKey, tmsBaseUrl });
      res.status(200).json({
        conversation_id: result.conversation.id,
        messages: result.replies.map((r) => ({ text: r.text })),
      });
    } catch (err) {
      res.status(502).json({
        error: 'Failed to start eval conversation',
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // Exact contract: POST /api/eval/conversations/{id}/messages { "text" }
  router.post('/conversations/:id/messages', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const text = String(req.body?.text ?? '');
      if (!text.trim()) {
        res.status(400).json({ error: '"text" is required.' });
        return;
      }

      const result = await agent.handleCustomerMessage(id, text);
      res.status(200).json({
        messages: result.replies.map((r) => ({ text: r.text })),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = msg.includes('not found') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  return router;
}
