import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { SettingsSearchEntry } from '../search/settings-search'

export function getNexHubSettingsSearchEntries(t: Translate = translate): SettingsSearchEntry[] {
  return [
    {
      title: t('settings.nexhub.overviewTitle', 'Local workbench overview'),
      description: t(
        'settings.nexhub.overviewDescription',
        'Standalone NexHub status, background collector health, detected local clients, and quick actions.'
      ),
      keywords: ['nexhub', 'overview', 'status', 'heartbeat', 'workbench', 'nex']
    },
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
        'Sanitize and upload local AI coding sessions, .nex/workspace artifacts, token usage, and periodic environment health heartbeats.'
      ),
      keywords: ['nexhub', 'session', 'upload', 'sanitize', 'tokens', 'auto sync', 'heartbeat']
    },
    {
      title: t('settings.nexhub.registeredProjectsTitle', 'Registered upload projects'),
      description: t(
        'settings.nexhub.registeredProjectsDescription',
        'Only sessions and .nex/workspace artifacts inside registered project directories are uploaded to NexHub, matching Nex CLI project scope.'
      ),
      keywords: ['nexhub', 'projects', 'registered', 'scope', 'slug', 'upload']
    },
    {
      title: t('settings.nexhub.localRecordsTitle', 'Local sessions & artifacts'),
      description: t(
        'settings.nexhub.localRecordsDescription',
        'Inspect locally discovered coding sessions and .nex/workspace artifacts along with their NexHub upload status.'
      ),
      keywords: ['nexhub', 'sessions', 'artifacts', 'records', 'upload status']
    },
    {
      title: t('settings.nexhub.assetsTitle', 'Sync Nex assets to platforms'),
      description: t(
        'settings.nexhub.assetsDescription',
        'Choose target AI clients and asset types, then sync Nex assets directly to those selected platforms.'
      ),
      keywords: ['nexhub', 'skills', 'rules', 'agents', 'mcp', 'claude', 'codex', 'cursor']
    },
    {
      title: t('settings.nexhub.modelServiceTitle', 'Model service'),
      description: t(
        'settings.nexhub.modelServiceDescription',
        'Configure a standalone model API endpoint and encrypted local key with short-request connectivity testing.'
      ),
      keywords: ['nexhub', 'model', 'openai', 'anthropic', 'api key', 'gateway']
    },
    {
      title: t('settings.nexhub.sshTitle', 'SSH connections & ssh-mcp'),
      description: t(
        'settings.nexhub.sshDescription',
        'Manage remote SSH hosts, verify or deploy passwordless OpenSSH keys, and automatically sync ~/.config/ssh-mcp/config.toml across detected AI clients.'
      ),
      keywords: ['nexhub', 'ssh', 'ssh-mcp', 'remote', 'key', 'profile']
    },
    {
      title: t('settings.nexhub.selfCheckTitle', 'Deployment self-check'),
      description: t(
        'settings.nexhub.selfCheckDescription',
        'Read-only verification of NexHub connection, deployed skill files, client MCP syntax, heartbeat health, model config, and SSH profiles.'
      ),
      keywords: ['nexhub', 'diagnostics', 'self-check', 'health', 'history', 'logs']
    }
  ]
}
