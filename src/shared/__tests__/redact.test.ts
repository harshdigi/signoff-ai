// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { AWS_KEY_ID, GITHUB_TOKEN, MASK, masked, redact } from '../redact'
import { match, SUGGESTED } from '../sensitive'

// SIGNOFF-61 (M7): obvious secrets are masked where a tool's output is shown in the chat. Every value below is made up.
const secrets = (text: string): string[] => redact(text).filter((s) => s.secret).map((s) => `${s.secret}: ${s.text}`)
// Made-up values, put together from pieces so no token-shaped text sits in the repo (secret scanners block those).
const JWT = ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk'].join('.')
const PRIVATE_KEY = ['PRIVATE', 'KEY'].join(' ')
const AWS_EXAMPLE_KEY = 'AKIA' + 'IOSFODNN7EXAMPLE'
const KEY_BLOCK = `-----BEGIN RSA ${PRIVATE_KEY}-----\nMIIEpAIBAAKCAQEAxyz\nabc123==\n-----END RSA ${PRIVATE_KEY}-----`

describe('masking secrets for display', () => {
  it('masks tokens with a known prefix', () => {
    const anthropic = 'sk-ant-' + 'api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'
    const github = 'ghp' + '_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'
    const stripe = 'sk_live_AbCdEfGhIjKlMnOp1234'
    const slack = 'xox' + 'b-1234567890-abcdefghij'
    expect(secrets(`export KEY=${anthropic}\ngh auth: ${github}\n${stripe} ${slack}`)).toEqual([`key: ${anthropic}`, `token: ${github}`, `key: ${stripe}`, `token: ${slack}`])
    expect(masked(`KEY=${anthropic} done`)).toBe(`KEY=${MASK} done`)
  })

  it('masks a private key block whole, also one cut short', () => {
    expect(redact(`before\n${KEY_BLOCK}\nafter`)).toEqual([{ text: 'before\n' }, { text: KEY_BLOCK, secret: 'private key' }, { text: '\nafter' }])
    const cut = `-----BEGIN OPENSSH ${PRIVATE_KEY}-----\nb3BlbnNzaC1rZXk`
    expect(secrets(`cat id_ed25519\n${cut}`)).toEqual([`private key: ${cut}`])
  })

  it('masks only the password in a database address', () => {
    expect(masked('DATABASE_URL=postgres://app:s3cr3t-pw@db.internal:5432/app_production')).toBe(`DATABASE_URL=postgres://app:${MASK}@db.internal:5432/app_production`)
    expect(secrets('mysql://root:hunter2@127.0.0.1/shop mongodb+srv://svc:p%40ss@cluster0.example.net/x redis://:onlypass@cache:6379')).toEqual(['password: hunter2', 'password: p%40ss', 'password: onlypass'])
  })

  it('masks a Bearer token and a JWT, once when they are the same value', () => {
    expect(secrets(`curl -H "Authorization: Bearer ${JWT}" https://api.example.com`)).toEqual([`token: ${JWT}`])
    expect(secrets('Authorization: Bearer abcdef0123456789abcdef')).toEqual(['token: abcdef0123456789abcdef'])
    expect(secrets(`id_token=${JWT}`)).toEqual([`token: ${JWT}`])
  })

  it('masks an AWS key id', () => {
    expect(secrets(`aws_access_key_id = ${AWS_EXAMPLE_KEY}`)).toEqual([`key: ${AWS_EXAMPLE_KEY}`])
  })

  it('masks a quoted value given to a key, secret, password or token name', () => {
    expect(masked('{"api_key": "abcd1234efgh", "name": "a long plain name"}')).toBe(`{"api_key": "${MASK}", "name": "a long plain name"}`)
    expect(secrets("password = 'correct-horse-battery'")).toEqual(['password: correct-horse-battery'])
  })

  it('leaves a git sha, a UUID, a normal URL and plain code alone', () => {
    const plain = [
      'commit 3f2a9c1d4b5e6f708192a3b4c5d6e7f8091a2b3c',
      'session 123e4567-e89b-12d3-a456-426614174000',
      'see https://github.com/harshdigi/signoff-ai/releases and http://localhost:3000/a@b',
      'git@github.com:harshdigi/signoff-ai.git',
      'const token = params[:token]',
      "password: 'must be at least 8 characters'",
      'Bearer authentication is required'
    ].join('\n')
    expect(redact(plain)).toEqual([{ text: plain }])
  })

  it('keeps the text whole: the segments join back to the original', () => {
    const text = `a ${JWT} b postgres://u:pw123456@h/d c\n${KEY_BLOCK}`
    expect(redact(text).map((s) => s.text).join('')).toBe(text)
    expect(redact('')).toEqual([])
  })

  it('shares the GitHub token and AWS key shapes with the Secrets review rule, unchanged', () => {
    const words = SUGGESTED.find((r) => r.area === 'secrets')!.words
    expect(words).toEqual(['(api[_-]?key|secret|password|token)\\s*[:=]\\s*[\'"][^\'"]{8,}', '\\bghp_[A-Za-z0-9]{20,}', '\\bxox[bp]-', '\\bAKIA[0-9A-Z]{16}\\b', 'postgres(ql)?://[^\\s:]+:[^\\s@]+@'])
    expect([words[1], words[3]]).toEqual([GITHUB_TOKEN, AWS_KEY_ID])
    expect(match(SUGGESTED, [], [`id = ${AWS_EXAMPLE_KEY}`]).map((h) => h.area)).toEqual(['secrets'])
  })
})
