import { useState } from 'react'
import { Braces, Loader2 } from 'lucide-react'
import { useEditorStore } from '@/stores/editorStore'
import { useLspStore } from '@/stores/lspStore'
import { LANGUAGE_SERVERS } from '@/lsp/servers'
import { runInTerminal } from '@/lib/terminalRef'
import { useT } from '@/i18n/useT'
import Dialog from './Dialog'

/** For the open file's language: whether the program that understands it is running, and how to get it if it isn't. */
export default function LanguageStatus() {
  const t = useT()
  const language = useLspStore(s => s.language)
  const server = LANGUAGE_SERVERS.find(l => l.languages.includes(language))
  const status = useLspStore(s => server && s.status[server.name])
  const [asking, setAsking] = useState(false)

  if (!server || !status || status === 'stopped') return null
  const broken = status === 'missing' || status === 'failed'

  // Loaded with the editor, which is already there if a file is open.
  const retry = () => void import('@/lsp/client').then(m => m.retryServer(server.name))

  return (
    <>
      <button
        onClick={() => broken && setAsking(true)}
        title={t(broken ? 'lsp.missing' : status === 'running' ? 'lsp.running' : 'lsp.starting')}
        className={`flex items-center gap-1 ${broken ? 'opacity-60 hover:opacity-100' : 'cursor-default'}`}
      >
        {status === 'starting' ? <Loader2 size={12} className="animate-spin" /> : <Braces size={12} className={status === 'running' ? 'text-success' : ''} />}
        <span>{server.name}{broken ? ' ?' : ''}</span>
      </button>
      {asking && (
        <Dialog
          title={server.name}
          message={`${t('lsp.howTo')}\n\n${server.install ?? server.command[0]}`}
          onClose={() => setAsking(false)}
          buttons={[
            ...(server.install ? [{
              label: t('lsp.install'), variant: 'primary' as const,
              onClick: () => { setAsking(false); useEditorStore.getState().setTerminalVisible(true); runInTerminal(server.install!) }
            }] : []),
            { label: t('lsp.retry'), variant: 'default', onClick: () => { setAsking(false); retry() } },
            { label: t('dialog.cancel'), variant: 'default', onClick: () => setAsking(false) }
          ]}
        />
      )}
    </>
  )
}
