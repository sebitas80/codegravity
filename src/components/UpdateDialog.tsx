import { useUpdateStore } from '@/stores/updateStore'
import { useT } from '@/i18n/useT'
import Dialog from './Dialog'

export default function UpdateDialog() {
  const t = useT()
  const { version, dialogOpen, status, percent, error, install, closeDialog } = useUpdateStore()
  if (!dialogOpen) return null

  const message =
    status === 'checking' ? '…'
    : status === 'upToDate' ? t('update.upToDate')
    : status === 'failed' ? `${t('update.failed')} ${error}`
    : status === 'saveFirst' ? t('update.saveFirst')
    : status === 'downloading' ? `${t('update.downloading')} ${percent}%`
    : t('update.message')
  const canInstall = version !== null && (status === 'idle' || status === 'saveFirst' || status === 'failed')

  return (
    <Dialog
      title={version && status !== 'upToDate' ? `${t('update.available')} ${version}` : 'CodeGravity'}
      message={message}
      onClose={closeDialog}
      buttons={canInstall
        ? [
            { label: t('update.later'), onClick: closeDialog },
            { label: t('update.install'), variant: 'primary', onClick: () => void install() }
          ]
        : [{ label: t('dialog.ok'), variant: 'primary', onClick: closeDialog }]}
    />
  )
}
