// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import gitCommit from './vendor/git-base/git-commit.json?raw'
import gitRebase from './vendor/git-base/git-rebase.json?raw'
import ignore from './vendor/git-base/ignore.json?raw'
import type { LanguageContribution } from '../../../shared/addon-api'

// Commit messages, rebase lists and ignore files, coloured as VS Code does (SIGNOFF-63). VS Code keeps these three
// grammars in its git extension, which the app does not load, so they are kept here (vendor/git-base, MIT) and
// registered by the editor platform itself. No add-on is involved.
type Shipped = { grammar: { scopeName: string }; configuration: unknown }
const shipped = (text: string): Shipped => JSON.parse(text) as Shipped
const language = (id: string, files: { extensions: string[]; filenames: string[] }, text: string): LanguageContribution => {
  const { grammar, configuration } = shipped(text)
  return { id, ...files, textmate: { scopeName: grammar.scopeName, grammar }, configuration }
}

export const GIT_LANGUAGES: readonly LanguageContribution[] = [
  language('git-commit', { extensions: [], filenames: ['COMMIT_EDITMSG', 'MERGE_MSG'] }, gitCommit),
  language('git-rebase', { extensions: [], filenames: ['git-rebase-todo'] }, gitRebase),
  language('ignore', { extensions: ['.gitignore_global', '.gitignore', '.git-blame-ignore-revs'], filenames: [] }, ignore)
]
