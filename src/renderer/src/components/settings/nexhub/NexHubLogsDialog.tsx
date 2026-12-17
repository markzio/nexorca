import type React from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'

type NexHubLogsDialogProps = {
  readonly open: boolean
  readonly logText: string | null
  readonly busy: string | null
  readonly onOpenChange: (open: boolean) => void
  readonly onRefresh: () => void
}

export function NexHubLogsDialog({
  open,
  logText,
  busy,
  onOpenChange,
  onRefresh
}: NexHubLogsDialogProps): React.JSX.Element {
  const t = useTranslate()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {t('settings.nexhub.logsDialogTitle', 'Background collector logs')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'settings.nexhub.logsDialogDescription',
              'Recent standalone NexHub auto-sync and background scheduler events.'
            )}
          </DialogDescription>
        </DialogHeader>
        <pre className="max-h-96 overflow-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
          {logText || t('settings.nexhub.noLogsYet', 'No auto-sync logs yet.')}
        </pre>
        <DialogFooter>
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={onRefresh}>
            {t('settings.nexhub.refresh', 'Refresh')}
          </Button>
          <Button size="sm" onClick={() => onOpenChange(false)}>
            {t('settings.nexhub.close', 'Close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
