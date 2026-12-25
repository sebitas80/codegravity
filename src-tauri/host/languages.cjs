// What extensions know about programming languages: completions, help, definitions, formatting...
// Each provider an extension registers is announced to the app, which registers one like it in
// the code editor (src/extensions/providers.ts) and asks here when the editor asks it.
'use strict'

module.exports = h => {
  const { tell, handlers, log, commands, docs, docKey, realPath, openDocument, languages, classes, Disposable, CancellationTokenSource, Position, Range, Uri, SnippetString } = h

  const providers = new Map(), calls = new Map(), configurations = new Map()
  let next = 0

  /** Things the app can only hold a name of: an item to complete later, an action to carry out. */
  const kept = new Map()
  const keep = value => { const ref = `r${++next}`; kept.set(ref, value); if (kept.size > 20000) kept.delete(kept.keys().next().value); return ref }
  handlers['ref/run'] = ({ ref }) => kept.get(ref)?.()

  // ───── To plain data ─────

  const range = r => r && ({ start: { line: r.start.line, character: r.start.character }, end: { line: r.end.line, character: r.end.character } })
  const place = p => ({ line: p.line, character: p.character })
  const markup = m => {
    if (m === undefined || m === null || m === '') return undefined
    if (typeof m === 'string') return { value: m }
    if (m.language) return { value: `\`\`\`${m.language}\n${m.value}\n\`\`\`` }
    return { value: m.value, isTrusted: !!m.isTrusted, supportThemeIcons: !!m.supportThemeIcons, supportHtml: !!m.supportHtml }
  }
  const command = c => c && c.command ? { title: c.title, tooltip: c.tooltip, ref: keep(() => commands.executeCommand(c.command, ...(c.arguments ?? []))) } : c?.title ? { title: c.title } : undefined
  const edit = e => ({ range: range(e.range), text: e.newText })
  const where = l => {
    const uri = l.targetUri ?? l.uri, at = l.targetSelectionRange ?? l.targetRange ?? l.range
    return { path: uri.scheme === 'file' ? realPath(uri) : null, uri: uri.toString(), range: range(at), origin: range(l.originSelectionRange) }
  }
  const places = result => (result ? [result].flat() : []).map(where)
  const diagnosticIn = (doc, r) => languages.getDiagnostics(doc.uri).filter(d => d.range.intersection(r))
  const lens = l => ({ range: range(l.range), command: command(l.command), ref: keep(l) })
  const hint = i => ({ position: place(i.position), kind: i.kind, paddingLeft: i.paddingLeft, paddingRight: i.paddingRight, tooltip: markup(i.tooltip), label: typeof i.label === 'string' ? i.label : i.label.map(p => ({ label: p.value, tooltip: markup(p.tooltip), command: command(p.command) })), edits: i.textEdits?.map(edit), ref: keep(i) })
  const symbol = s => ({ name: s.name, detail: s.detail ?? s.containerName ?? '', kind: s.kind, tags: s.tags, range: range(s.range ?? s.location.range), selection: range(s.selectionRange ?? s.location?.range ?? s.range), children: s.children?.map(symbol) })
  function completion(item, provider) {
    const text = item.insertText ?? item.textEdit?.newText, snippet = text instanceof SnippetString || typeof text === 'object'
    const at = item.range ?? item.textEdit?.range
    return {
      label: item.label, kind: item.kind ?? 0, detail: item.detail, documentation: markup(item.documentation), sortText: item.sortText, filterText: item.filterText, preselect: item.preselect, commitCharacters: item.commitCharacters, tags: item.tags,
      insertText: snippet ? text.value : text, snippet, range: at && (at.inserting ? { insert: range(at.inserting), replace: range(at.replacing) } : range(at)), edits: item.additionalTextEdits?.map(edit), command: command(item.command), ref: provider.resolveCompletionItem ? keep(item) : undefined
    }
  }
  const later = (provider, method, plain) => async ref => { const item = kept.get(ref); return item && plain(await provider[method](item, new CancellationTokenSource().token) ?? item, provider) }

  // ───── What the editor can ask of each kind ─────

  const at = p => new Position(p.line, p.character), span = r => new Range(r.start.line, r.start.character, r.end.line, r.end.character)
  const ask = {
    completion: {
      get: (p, doc, a, token) => p.provideCompletionItems(doc, at(a.position), token, { triggerKind: a.trigger, triggerCharacter: a.character }),
      plain: (r, p) => { const items = Array.isArray(r) ? r : r.items ?? []; return { incomplete: !!r.isIncomplete || items.length > 3000, items: items.slice(0, 3000).map(i => completion(i, p)) } },
      resolve: p => later(p, 'resolveCompletionItem', completion)
    },
    inlineCompletion: {
      get: (p, doc, a, token) => p.provideInlineCompletionItems(doc, at(a.position), { triggerKind: a.trigger, selectedCompletionInfo: undefined }, token),
      plain: r => (Array.isArray(r) ? r : r.items ?? []).map(i => ({ text: i.insertText?.value ?? i.insertText, snippet: typeof i.insertText === 'object', range: range(i.range), filterText: i.filterText, command: command(i.command) }))
    },
    hover: { get: (p, doc, a, token) => p.provideHover(doc, at(a.position), token), plain: r => ({ contents: [r.contents].flat().map(markup).filter(Boolean), range: range(r.range) }) },
    definition: { get: (p, doc, a, token) => p.provideDefinition(doc, at(a.position), token), plain: places },
    declaration: { get: (p, doc, a, token) => p.provideDeclaration(doc, at(a.position), token), plain: places },
    typeDefinition: { get: (p, doc, a, token) => p.provideTypeDefinition(doc, at(a.position), token), plain: places },
    implementation: { get: (p, doc, a, token) => p.provideImplementation(doc, at(a.position), token), plain: places },
    reference: { get: (p, doc, a, token) => p.provideReferences(doc, at(a.position), { includeDeclaration: a.includeDeclaration ?? true }, token), plain: places },
    highlight: { get: (p, doc, a, token) => p.provideDocumentHighlights(doc, at(a.position), token), plain: r => r.map(x => ({ range: range(x.range), kind: x.kind ?? 0 })) },
    symbol: { get: (p, doc, _a, token) => p.provideDocumentSymbols(doc, token), plain: r => r.map(symbol) },
    codeAction: {
      get: (p, doc, a, token) => { const r = span(a.range); return p.provideCodeActions(doc, r, { diagnostics: diagnosticIn(doc, r), only: a.only ? kindOf(a.only) : undefined, triggerKind: a.trigger ?? 1 }, token) },
      plain: (r, p) => r.map(a => {
        const plainCommand = typeof a.command === 'string'
        const run = async () => {
          if (plainCommand) return commands.executeCommand(a.command, ...(a.arguments ?? []))
          const full = a.edit || !p.resolveCodeAction ? a : await p.resolveCodeAction(a, new CancellationTokenSource().token) ?? a
          if (full.edit) await h.workspace.applyEdit(full.edit)
          if (full.command) await commands.executeCommand(full.command.command, ...(full.command.arguments ?? []))
        }
        return { title: a.title, kind: plainCommand ? undefined : a.kind?.value, preferred: a.isPreferred, disabled: a.disabled?.reason, ref: keep(run) }
      })
    },
    codeLens: { get: (p, doc, _a, token) => p.provideCodeLenses(doc, token), plain: r => r.map(lens), resolve: p => p.resolveCodeLens ? later(p, 'resolveCodeLens', lens) : async ref => lens(kept.get(ref)) },
    format: { get: (p, doc, a, token) => p.provideDocumentFormattingEdits(doc, a.options, token), plain: r => r.map(edit) },
    formatRange: { get: (p, doc, a, token) => p.provideDocumentRangeFormattingEdits(doc, span(a.range), a.options, token), plain: r => r.map(edit) },
    formatType: { get: (p, doc, a, token) => p.provideOnTypeFormattingEdits(doc, at(a.position), a.character, a.options, token), plain: r => r.map(edit) },
    rename: {
      // The change is made here: it may touch files that aren't open, create them or move them.
      get: async (p, doc, a, token) => { const change = await p.provideRenameEdits(doc, at(a.position), a.name, token); return change && { done: await h.workspace.applyEdit(change) } }, plain: r => r
    },
    renameWhere: { get: (p, doc, a, token) => p.prepareRename?.(doc, at(a.position), token), plain: r => ({ range: range(r.range ?? r), text: r.placeholder }) },
    signature: {
      get: (p, doc, a, token) => p.provideSignatureHelp(doc, at(a.position), token, { triggerKind: a.trigger ?? 1, triggerCharacter: a.character, isRetrigger: !!a.again, activeSignatureHelp: undefined }),
      plain: r => ({ activeSignature: r.activeSignature ?? 0, activeParameter: r.activeParameter ?? 0, signatures: r.signatures.map(s => ({ label: s.label, documentation: markup(s.documentation), activeParameter: s.activeParameter, parameters: (s.parameters ?? []).map(x => ({ label: x.label, documentation: markup(x.documentation) })) })) })
    },
    folding: { get: (p, doc, _a, token) => p.provideFoldingRanges(doc, {}, token), plain: r => r.map(f => ({ start: f.start, end: f.end, kind: f.kind })) },
    selection: { get: (p, doc, a, token) => p.provideSelectionRanges(doc, a.positions.map(at), token), plain: r => r.map(s => { const all = []; for (let x = s; x; x = x.parent) all.push(range(x.range)); return all }) },
    inlayHint: { get: (p, doc, a, token) => p.provideInlayHints(doc, span(a.range), token), plain: r => r.map(hint), resolve: p => p.resolveInlayHint ? later(p, 'resolveInlayHint', hint) : null },
    link: { get: (p, doc, _a, token) => p.provideDocumentLinks(doc, token), plain: r => r.map(l => ({ range: range(l.range), url: l.target?.toString(), tooltip: l.tooltip, ref: keep(l) })), resolve: p => p.resolveDocumentLink ? async ref => { const l = await p.resolveDocumentLink(kept.get(ref), new CancellationTokenSource().token); return { url: l?.target?.toString() } } : null },
    color: { get: (p, doc, _a, token) => p.provideDocumentColors(doc, token), plain: r => r.map(c => ({ range: range(c.range), color: { ...c.color } })) },
    colorText: { get: (p, doc, a, token) => p.provideColorPresentations(new classes.Color(a.color.red, a.color.green, a.color.blue, a.color.alpha), { document: doc, range: span(a.range) }, token), plain: r => r.map(c => ({ label: c.label, edit: c.textEdit && edit(c.textEdit), edits: c.additionalTextEdits?.map(edit) })) },
    semantic: { get: (p, doc, _a, token) => p.provideDocumentSemanticTokens(doc, token), plain: r => ({ data: [...r.data ?? []] }) },
    semanticRange: { get: (p, doc, a, token) => p.provideDocumentRangeSemanticTokens(doc, span(a.range), token), plain: r => ({ data: [...r.data ?? []] }) },
    linked: { get: (p, doc, a, token) => p.provideLinkedEditingRanges(doc, at(a.position), token), plain: r => ({ ranges: r.ranges.map(range), pattern: r.wordPattern?.source }) }
  }
  // Two questions go to the same provider as another.
  const SAME = { renameWhere: 'rename', colorText: 'color' }
  const kindOf = value => { let kind = classes.CodeActionKind.Empty; for (const part of value.split('.')) kind = kind.append(part); return kind }

  handlers['language/ask'] = async ({ id, kind, path, call, args }) => {
    const entry = providers.get(id), doc = docs.get(docKey(Uri.file(path)))
    if (!entry || !doc || !languages.match(entry.selector, doc)) return null
    const source = new CancellationTokenSource()
    calls.set(call, source)
    try {
      const result = await ask[kind].get(entry.provider, doc, args, source.token)
      return result === undefined || result === null || source.token.isCancellationRequested ? null : ask[kind].plain(result, entry.provider)
    } catch (err) {
      if (err?.name !== 'Canceled' && !source.token.isCancellationRequested) log(`${kind}: ${err?.stack ?? err}`)
      // The reason a name can't be changed is for the user to read.
      if (kind === 'rename' || kind === 'renameWhere') throw err
      return null
    } finally { calls.delete(call) }
  }
  handlers['language/cancel'] = ({ call }) => calls.get(call)?.cancel()
  handlers['language/resolve'] = async ({ id, kind, ref }) => { const entry = providers.get(id); return entry ? await ask[kind].resolve?.(entry.provider)?.(ref) : null }

  // ───── Registering ─────

  const plainSelector = selector => [selector].flat().map(s => typeof s === 'string' ? { language: s } : { language: s.language, scheme: s.scheme, pattern: typeof s.pattern === 'string' ? s.pattern : undefined })
  function register(kind, selector, provider, meta = {}) {
    const id = ++next
    providers.set(id, { kind, selector, provider })
    tell('language/register', { id, kind, selector: plainSelector(selector), meta })
    const changed = provider.onDidChangeCodeLenses ?? provider.onDidChangeInlayHints ?? provider.onDidChangeSemanticTokens ?? provider.onDidChangeFoldingRanges
    const off = typeof changed === 'function' ? changed.call(provider, () => tell('language/changed', { id })) : undefined
    return new Disposable(() => { off?.dispose?.(); providers.delete(id); tell('language/unregister', { id }) })
  }
  const simple = kind => (selector, provider) => register(kind, selector, provider)
  const legendOf = l => ({ types: [...l.tokenTypes], modifiers: [...l.tokenModifiers ?? []] })
  const workspaceSymbols = new Set()
  Object.assign(languages, {
    registerCompletionItemProvider: (selector, provider, ...characters) => register('completion', selector, provider, { characters: characters.flat(), resolve: !!provider.resolveCompletionItem }),
    registerInlineCompletionItemProvider: simple('inlineCompletion'),
    registerHoverProvider: simple('hover'), registerDefinitionProvider: simple('definition'), registerDeclarationProvider: simple('declaration'), registerTypeDefinitionProvider: simple('typeDefinition'), registerImplementationProvider: simple('implementation'),
    registerReferenceProvider: simple('reference'), registerDocumentHighlightProvider: simple('highlight'), registerMultiDocumentHighlightProvider: () => new Disposable(), registerDocumentSymbolProvider: simple('symbol'),
    registerCodeActionsProvider: (selector, provider, meta) => register('codeAction', selector, provider, { kinds: meta?.providedCodeActionKinds?.map(k => k.value) }),
    registerCodeLensProvider: simple('codeLens'), registerDocumentFormattingEditProvider: simple('format'), registerDocumentRangeFormattingEditProvider: simple('formatRange'),
    registerOnTypeFormattingEditProvider: (selector, provider, ...characters) => register('formatType', selector, provider, { characters: characters.flat() }),
    registerRenameProvider: (selector, provider) => register('rename', selector, provider, { where: !!provider.prepareRename }),
    registerSignatureHelpProvider: (selector, provider, ...rest) => register('signature', selector, provider, rest[0] && typeof rest[0] === 'object' && !Array.isArray(rest[0]) ? { characters: rest[0].triggerCharacters, again: rest[0].retriggerCharacters } : { characters: rest.flat() }),
    registerFoldingRangeProvider: simple('folding'), registerSelectionRangeProvider: simple('selection'), registerInlayHintsProvider: simple('inlayHint'), registerDocumentLinkProvider: simple('link'), registerColorProvider: simple('color'), registerLinkedEditingRangeProvider: simple('linked'),
    registerDocumentSemanticTokensProvider: (selector, provider, legend) => register('semantic', selector, provider, { legend: legendOf(legend) }),
    registerDocumentRangeSemanticTokensProvider: (selector, provider, legend) => register('semanticRange', selector, provider, { legend: legendOf(legend) }),
    registerWorkspaceSymbolProvider: provider => { workspaceSymbols.add(provider); return new Disposable(() => workspaceSymbols.delete(provider)) },
    registerCallHierarchyProvider: (selector, provider) => local('call', selector, provider), registerTypeHierarchyProvider: (selector, provider) => local('type', selector, provider),
    registerEvaluatableExpressionProvider: (selector, provider) => local('expression', selector, provider), registerInlineValuesProvider: (selector, provider) => local('inlineValue', selector, provider),
    registerDocumentDropEditProvider: () => new Disposable(), registerDocumentPasteEditProvider: () => new Disposable(),
    setLanguageConfiguration: (language, configuration) => {
      const key = ++next
      configurations.set(key, language)
      const plain = JSON.parse(JSON.stringify(configuration, (_k, v) => v instanceof RegExp ? { pattern: v.source, flags: v.flags } : v))
      tell('language/configuration', { key, language, configuration: plain })
      return new Disposable(() => { configurations.delete(key); tell('language/configuration', { key }) })
    }
  })
  /** Kinds that the editor doesn't ask for: only other extensions can, by command. */
  const local = (kind, selector, provider) => { const id = ++next; providers.set(id, { kind, selector, provider }); return new Disposable(() => providers.delete(id)) }

  // ───── "vscode.execute…Provider": what an extension asks of the others ─────

  const token = () => new CancellationTokenSource().token
  async function askAll(kind, uri, args) {
    const doc = await openDocument(uri), found = []
    for (const { provider, selector, kind: k } of providers.values()) {
      if (k !== (SAME[kind] ?? kind) || !languages.match(selector, doc)) continue
      const result = await Promise.resolve(ask[kind].get(provider, doc, args, token())).catch(err => { log(err?.stack ?? err) })
      if (result) found.push(result)
    }
    return found
  }
  const flat = async (...args) => (await askAll(...args)).flat()
  const first = async (...args) => (await askAll(...args))[0]
  const byKind = async (kind, uri, run) => { const doc = await openDocument(uri); for (const e of providers.values()) if (e.kind === kind && languages.match(e.selector, doc)) return run(e.provider, doc); return undefined }
  const position = p => ({ position: p })
  const ACTIONS = {
    'vscode.executeCompletionItemProvider': async (uri, p, character) => new classes.CompletionList((await askAll('completion', uri, { position: p, trigger: character ? 1 : 0, character })).flatMap(r => Array.isArray(r) ? r : r.items)),
    'vscode.executeHoverProvider': (uri, p) => flat('hover', uri, position(p)),
    'vscode.executeDefinitionProvider': (uri, p) => flat('definition', uri, position(p)), 'vscode.executeDeclarationProvider': (uri, p) => flat('declaration', uri, position(p)), 'vscode.executeTypeDefinitionProvider': (uri, p) => flat('typeDefinition', uri, position(p)), 'vscode.executeImplementationProvider': (uri, p) => flat('implementation', uri, position(p)),
    'vscode.executeReferenceProvider': (uri, p) => flat('reference', uri, position(p)), 'vscode.executeDocumentHighlights': (uri, p) => flat('highlight', uri, position(p)),
    'vscode.executeDocumentSymbolProvider': uri => flat('symbol', uri, {}),
    'vscode.executeWorkspaceSymbolProvider': async query => (await Promise.all([...workspaceSymbols].map(p => Promise.resolve(p.provideWorkspaceSymbols(query ?? '', token())).catch(() => [])))).flat().filter(Boolean),
    'vscode.executeFormatDocumentProvider': (uri, options) => first('format', uri, { options }), 'vscode.executeFormatRangeProvider': (uri, r, options) => first('formatRange', uri, { range: r, options }), 'vscode.executeFormatOnTypeProvider': (uri, p, character, options) => first('formatType', uri, { position: p, character, options }),
    'vscode.executeCodeActionProvider': (uri, r, only) => flat('codeAction', uri, { range: r, only }),
    'vscode.executeCodeLensProvider': uri => flat('codeLens', uri, {}), 'vscode.executeLinkProvider': uri => flat('link', uri, {}), 'vscode.executeDocumentColorProvider': uri => flat('color', uri, {}), 'vscode.executeInlayHintProvider': (uri, r) => flat('inlayHint', uri, { range: r }), 'vscode.executeFoldingRangeProvider': uri => flat('folding', uri, {}), 'vscode.executeSelectionRangeProvider': (uri, positions) => first('selection', uri, { positions }),
    'vscode.executeSignatureHelpProvider': (uri, p, character) => first('signature', uri, { position: p, character }),
    'vscode.executeDocumentRenameProvider': (uri, p, name) => byKind('rename', uri, (x, doc) => x.provideRenameEdits(doc, p, name, token())), 'vscode.prepareRename': (uri, p) => first('renameWhere', uri, position(p)),
    'vscode.provideDocumentSemanticTokens': uri => first('semantic', uri, {}), 'vscode.provideDocumentSemanticTokensLegend': () => undefined,
    'vscode.prepareCallHierarchy': (uri, p) => byKind('call', uri, async (x, doc) => [await x.prepareCallHierarchy(doc, p, token()) ?? []].flat()), 'vscode.provideIncomingCalls': item => byKind('call', item.uri, x => x.provideCallHierarchyIncomingCalls(item, token())), 'vscode.provideOutgoingCalls': item => byKind('call', item.uri, x => x.provideCallHierarchyOutgoingCalls(item, token())),
    'vscode.prepareTypeHierarchy': (uri, p) => byKind('type', uri, async (x, doc) => [await x.prepareTypeHierarchy(doc, p, token()) ?? []].flat()), 'vscode.provideSupertypes': item => byKind('type', item.uri, x => x.provideTypeHierarchySupertypes(item, token())), 'vscode.provideSubtypes': item => byKind('type', item.uri, x => x.provideTypeHierarchySubtypes(item, token()))
  }
  Object.assign(h.builtIn, ACTIONS)

  /** A text that an extension makes up, such as a library's source. */
  handlers['language/text'] = async ({ uri }) => (await openDocument(Uri.parse(uri))).getText()
  /** For the app's own search of symbols. */
  handlers['language/symbols'] = async ({ query }) => (await ACTIONS['vscode.executeWorkspaceSymbolProvider'](query)).slice(0, 200).map(s => ({ name: s.name, detail: s.containerName, kind: s.kind, ...where(s.location) }))
  /** What to do before saving: an extension's own changes and, if its settings say so, the format. */
  h.formatOnSave = async doc => {
    const settings = h.getConfiguration('editor', doc)
    if (!settings.get('formatOnSave')) return
    const wanted = settings.get('defaultFormatter')
    const known = [...providers.values()].filter(p => p.kind === 'format' && languages.match(p.selector, doc))
    if (!known.length || (wanted && !h.exts.has(String(wanted).toLowerCase()))) return
    const edits = await known[0].provider.provideDocumentFormattingEdits(doc, h.optionsOf(doc), token())
    if (edits?.length) await h.setText(doc, h.applyEdits(doc, edits))
  }
}
