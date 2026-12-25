/** Reads the XML that TextMate's older themes and grammars are written in. */
export function parsePlist(text: string): any {
  const doc = new DOMParser().parseFromString(text.replace(/^﻿/, '').replace(/<!DOCTYPE[^>]*>/, ''), 'text/xml')
  if (doc.querySelector('parsererror')) throw new Error('XML')
  const value = (node: Element): any => {
    switch (node.tagName) {
      case 'dict': { const all: Record<string, any> = {}, parts = [...node.children]; for (let i = 0; i + 1 < parts.length; i += 2) all[parts[i].textContent ?? ''] = value(parts[i + 1]); return all }
      case 'array': return [...node.children].map(value)
      case 'integer': case 'real': return Number(node.textContent)
      case 'true': return true
      case 'false': return false
      default: return node.textContent ?? ''
    }
  }
  const first = doc.querySelector('plist')?.firstElementChild
  if (!first) throw new Error('plist')
  return value(first)
}
