export interface LanguageServer {
  /** For people: the language. */
  name: string
  /** Monaco's ids of the languages it understands. */
  languages: string[]
  /** Program and arguments. */
  command: string[]
  /** Command that installs it. */
  install?: string
}

/** JavaScript, TypeScript, JSON, CSS and HTML aren't here: the editor understands them by itself. */
export const LANGUAGE_SERVERS: LanguageServer[] = [
  { name: 'Python', languages: ['python'], command: ['pyright-langserver', '--stdio'], install: 'npm install -g pyright' },
  { name: 'Rust', languages: ['rust'], command: ['rust-analyzer'], install: 'rustup component add rust-analyzer' },
  { name: 'Go', languages: ['go'], command: ['gopls'], install: 'go install golang.org/x/tools/gopls@latest' },
  { name: 'C / C++', languages: ['c', 'cpp'], command: ['clangd'], install: 'winget install LLVM.clangd' },
  { name: 'C#', languages: ['csharp'], command: ['csharp-ls'], install: 'dotnet tool install --global csharp-ls' },
  { name: 'PHP', languages: ['php'], command: ['intelephense', '--stdio'], install: 'npm install -g intelephense' },
  { name: 'Ruby', languages: ['ruby'], command: ['ruby-lsp'], install: 'gem install ruby-lsp' },
  { name: 'Lua', languages: ['lua'], command: ['lua-language-server'], install: 'winget install LuaLS.lua-language-server' },
  { name: 'Bash', languages: ['shell'], command: ['bash-language-server', 'start'], install: 'npm install -g bash-language-server' },
  { name: 'YAML', languages: ['yaml'], command: ['yaml-language-server', '--stdio'], install: 'npm install -g yaml-language-server' },
  { name: 'Dockerfile', languages: ['dockerfile'], command: ['docker-langserver', '--stdio'], install: 'npm install -g dockerfile-language-server-nodejs' }
]

/** The protocol's name for a language, where Monaco uses another one. */
export function protocolLanguage(monacoId: string): string {
  return monacoId === 'shell' ? 'shellscript' : monacoId
}
