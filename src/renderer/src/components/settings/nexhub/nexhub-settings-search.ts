import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { SettingsSearchEntry } from '../search/settings-search'

export function getNexHubSettingsSearchEntries(t: Translate = translate): SettingsSearchEntry[] {
  return [
    {
      title: t('settings.nexhub.connectionTitle', 'NexHub connection'),
      description: t(
        'settings.nexhub.connectionDescription',
        'Standalone NexHub client — connects directly without requiring Nex CLI.'
      ),
      keywords: ['nexhub', 'nex', 'api key', 'token', 'skills', 'mcp', 'sync']
    },
    {
      title: t('settings.nexhub.syncTitle', 'Session & token sync'),
      description: t(
        'settings.nexhub.syncDescription',
        'Sanitize and upload local AI coding sessions, .nex/workspace artifacts, and token usage.'
      ),
      keywords: ['nexhub', 'session', 'upload', 'sanitize', 'tokens', 'auto sync']
    },
    {
      title: t('settings.nexhub.assetsTitle', 'Sync Nex assets to platforms'),
      description: t(
        'settings.nexhub.assetsDescription',
        'Choose target AI clients and asset types, then sync Nex assets directly to those selected platforms.'
      ),
      keywords: ['nexhub', 'skills', 'rules', 'agents', 'mcp', 'claude', 'codex', 'cursor']
    }
  ]
}
