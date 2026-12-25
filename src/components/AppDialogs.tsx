import { useEffect, useState } from 'react'
import { useEditorStore } from '@/stores/editorStore'
import { useExplorerStore } from '@/stores/explorerStore'
import { useT } from '@/i18n/useT'
import { renderMessage } from '@/i18n/message'
import { basename } from '@/utils/path'
import Dialog from './Dialog'

/**
 * App-wide dialogs, mounted on every page: unsaved changes (closing a tab, or the whole window)
 * and failed file operations.
 */
export default function AppDialogs() {
  const t = useT()
  const openFiles     = useEditorStore(s => s.openFiles)
  const closeRequest  = useEditorStore(s => s.closeRequests[0])
  const opError       = useExplorerStore(s => s.opError)
  const [exiting, setExiting] = useState(false)

  const unsaved = openFiles.filter(f => f.isDirty && f.kind === 'text')
  const hasUnsaved = unsaved.length > 0

  // The main process only asks before closing the window while this is true.
  useEffect(() => { window.codegravity.setUnsaved(hasUnsaved) }, [hasUnsaved])
  useEffect(() => window.codegravity.onCloseRequested(() => setExiting(true)), [])

  function closeWindow() {
    window.codegravity.setUnsaved(false)
    window.codegravity.closeWindow()
  }

  async function saveAndExit() {
    setExiting(false)
    if (await useEditorStore.getState().saveAll()) closeWindow()
  }

  async function answerCloseRequest(save: boolean) {
    if (!closeRequest) return
    const { saveFile, closeFile, settleCloseRequest } = useEditorStore.getState()
    if (!save || await saveFile(closeRequest.path)) closeFile(closeRequest.path, closeRequest.pane)
    settleCloseRequest()
  }

  if (opError) {
    const dismiss = () => useExplorerStore.getState().setOpError('')
    return (
      <Dialog
        title={t('explorer.opFailed')}
        message={renderMessage(t, opError)}
        onClose={dismiss}
        buttons={[{ label: t('dialog.ok'), variant: 'primary', onClick: dismiss }]}
      />
    )
  }

  if (exiting) {
    return (
      <Dialog
        title={unsaved.map(f => f.name).join(', ')}
        message={t('dialog.saveBeforeClosing')}
        onClose={() => setExiting(false)}
        buttons={[
          { label: t('dialog.save'),     variant: 'primary', onClick: () => void saveAndExit() },
          { label: t('dialog.dontSave'), variant: 'danger',  onClick: closeWindow },
          { label: t('dialog.cancel'),   variant: 'default', onClick: () => setExiting(false) }
        ]}
      />
    )
  }

  if (closeRequest) {
    const cancel = () => useEditorStore.getState().settleCloseRequest(true)
    return (
      <Dialog
        title={basename(closeRequest.path)}
        message={t('dialog.saveBeforeClosing')}
        onClose={cancel}
        buttons={[
          { label: t('dialog.save'),     variant: 'primary', onClick: () => void answerCloseRequest(true) },
          { label: t('dialog.dontSave'), variant: 'danger',  onClick: () => void answerCloseRequest(false) },
          { label: t('dialog.cancel'),   variant: 'default', onClick: cancel }
        ]}
      />
    )
  }

  return null
}
