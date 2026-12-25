import { useEffect, useState } from 'react'
import { Icon } from '@iconify/react'
import { iconFor, picture } from '@/extensions/icons'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { getFileIconName, getFolderIconName } from '@/utils/fileIcon'

/** A file's or folder's icon, from the icon theme in use or, if it has none for it, from the app's own. */
export default function FileIcon({ name, folder = false, open = false, size, className = '' }: { name: string; folder?: boolean; open?: boolean; size: number; className?: string }) {
  const theme = useExtensionsStore(s => s.iconTheme)
  const base = useSettingsStore(s => s.theme)
  const icon = theme && iconFor(theme, base, name, folder, open)
  const path = icon?.iconPath
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!theme || !path) return
    let stale = false
    void picture(theme, path).then(found => { if (!stale) setUrl(found) })
    return () => { stale = true }
  }, [theme, path])

  if (path && url) return <img src={url} alt="" draggable={false} className={className} style={{ width: size, height: size }} />
  if (theme?.font && icon?.fontCharacter) {
    const code = /^\\([0-9a-f]+)$/i.exec(icon.fontCharacter)?.[1]
    return <span className={`inline-flex items-center justify-center ${className}`} style={{ width: size, height: size, fontFamily: theme.font, fontSize: size * 1.2, lineHeight: 1, color: icon.fontColor }}>{code ? String.fromCodePoint(parseInt(code, 16)) : icon.fontCharacter}</span>
  }
  return <Icon icon={folder ? getFolderIconName(open) : getFileIconName(name)} width={size} height={size} className={className} />
}
