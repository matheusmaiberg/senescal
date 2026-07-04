/**
 * setup/run/wrangler-coolify — Alias backward-compat para sync-secrets.
 *
 * Comando original: prismanage setup run wrangler-coolify
 * Novo comando:     prismanage setup run sync-secrets
 */

import syncSecrets from './sync-secrets.mjs';

export default {
  ...syncSecrets,
  name: 'setup-run-wrangler-coolify',
  description: '(alias) use setup run sync-secrets',
  async run(ctx) {
    ctx.log?.warn('wrangler-coolify esta deprecado; use setup run sync-secrets');
    return syncSecrets.run(ctx);
  },
};
