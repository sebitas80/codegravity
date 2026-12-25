import type { TokenColor } from './theme'

/** The colours of code when no extension's theme is in use: the usual ones of VS Code's dark and light. */
const make = (text: string, list: Record<string, string>): TokenColor[] => [
  { settings: { foreground: text } },
  ...Object.entries(list).map(([scopes, style]) => { const [foreground, fontStyle] = style.split(' '); return { scope: scopes.split(', '), settings: { ...(foreground !== '-' && { foreground }), fontStyle } } })
]

export const DEFAULT_COLORS = {
  dark: make('#d4d4d4', {
    'comment, punctuation.definition.comment': '#6a9955', 'string, meta.embedded.assembly': '#ce9178', 'string.regexp': '#d16969', 'constant.character.escape': '#d7ba7d', 'constant.numeric, keyword.other.unit': '#b5cea8', 'constant.language, storage, storage.type, storage.modifier, keyword': '#569cd6',
    'keyword.control, keyword.operator.new, keyword.operator.expression, keyword.other.using, keyword.other.directive, keyword.other.operator, entity.name.operator': '#c586c0', 'keyword.operator': '#d4d4d4',
    'entity.name.function, support.function, support.constant.handlebars, entity.name.operator.custom-literal': '#dcdcaa', 'support.class, support.type, entity.name.type, entity.name.namespace, entity.other.attribute, entity.name.scope-resolution, entity.name.class, storage.type.cs, storage.type.java, entity.other.inherited-class': '#4ec9b0',
    'variable, meta.definition.variable.name, support.variable, entity.name.variable, meta.object-literal.key': '#9cdcfe', 'variable.other.constant, variable.other.enummember': '#4fc1ff', 'variable.language': '#569cd6',
    'entity.name.tag, meta.preprocessor': '#569cd6', 'entity.name.tag.css, entity.name.tag.less': '#d7ba7d', 'entity.other.attribute-name': '#9cdcfe', 'punctuation.definition.tag': '#808080', 'support.type.property-name': '#9cdcfe', 'support.constant': '#ce9178', 'support.type.vendored.property-name': '#9cdcfe',
    'markup.heading': '#569cd6 bold', 'markup.bold': '#569cd6 bold', 'markup.italic': '- italic', 'markup.underline': '- underline', 'markup.inline.raw': '#ce9178', 'markup.inserted': '#b5cea8', 'markup.deleted': '#ce9178', 'markup.changed': '#569cd6', 'invalid': '#f44747', 'entity.name.label': '#c8c8c8'
  }),
  light: make('#000000', {
    'comment, punctuation.definition.comment': '#008000', 'string, meta.embedded.assembly': '#a31515', 'string.regexp': '#811f3f', 'constant.character.escape': '#ee0000', 'constant.numeric, keyword.other.unit': '#098658', 'constant.language, storage, storage.type, storage.modifier, keyword': '#0000ff',
    'keyword.control, keyword.operator.new, keyword.operator.expression, keyword.other.using, keyword.other.directive, keyword.other.operator, entity.name.operator': '#af00db', 'keyword.operator': '#000000',
    'entity.name.function, support.function, support.constant.handlebars, entity.name.operator.custom-literal': '#795e26', 'support.class, support.type, entity.name.type, entity.name.namespace, entity.other.attribute, entity.name.scope-resolution, entity.name.class, storage.type.cs, storage.type.java, entity.other.inherited-class': '#267f99',
    'variable, meta.definition.variable.name, support.variable, entity.name.variable, meta.object-literal.key': '#001080', 'variable.other.constant, variable.other.enummember': '#0070c1', 'variable.language': '#0000ff',
    'entity.name.tag, meta.preprocessor': '#800000', 'entity.other.attribute-name': '#e50000', 'punctuation.definition.tag': '#800000', 'support.type.property-name': '#e50000', 'support.constant': '#0451a5', 'support.type.property-name.json': '#0451a5',
    'markup.heading': '#800000 bold', 'markup.bold': '#000080 bold', 'markup.italic': '- italic', 'markup.underline': '- underline', 'markup.inline.raw': '#800000', 'markup.inserted': '#098658', 'markup.deleted': '#a31515', 'markup.changed': '#0451a5', 'invalid': '#cd3131', 'entity.name.label': '#000000'
  })
}
