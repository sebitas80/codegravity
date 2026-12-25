import { addCollection } from '@iconify/react'
import fileIcons from 'virtual:file-icons'

// Registered locally, so <Icon icon="vscode-icons:..."/> renders inline SVG from the app itself,
// with no network requests. Only the icons fileIcon.ts uses are included (see vite.config.ts).
addCollection(fileIcons)
