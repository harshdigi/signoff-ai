// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Mermaid drawn in the app's own colours. Pure, so tested.
// tokens: reads a CSS token of the page as it is now (the look and the theme applied).
export function mermaidTheme(token: (name: string) => string): Record<string, string> {
  const t = (name: string): string => token(name).trim()
  return {
    background: t('--sheet'), fontFamily: t('--font-ui'), fontSize: '13px',
    primaryColor: t('--well'), primaryTextColor: t('--ink'), primaryBorderColor: t('--line-strong'),
    secondaryColor: t('--raise'), secondaryTextColor: t('--ink'), secondaryBorderColor: t('--line-strong'),
    tertiaryColor: t('--sheet'), tertiaryTextColor: t('--ink'), tertiaryBorderColor: t('--line'),
    lineColor: t('--quiet'), textColor: t('--ink'), mainBkg: t('--well'), nodeBorder: t('--line-strong'), clusterBkg: t('--sheet'), clusterBorder: t('--line'),
    titleColor: t('--ink'), edgeLabelBackground: t('--sheet'), noteBkgColor: t('--brand-tint'), noteTextColor: t('--ink'), noteBorderColor: t('--brand-edge'),
    actorBkg: t('--well'), actorBorder: t('--line-strong'), actorTextColor: t('--ink'), actorLineColor: t('--quiet'), signalColor: t('--ink-2'), signalTextColor: t('--ink'),
    labelBoxBkgColor: t('--well'), labelBoxBorderColor: t('--line-strong'), labelTextColor: t('--ink'), loopTextColor: t('--ink'),
    activationBkgColor: t('--accent-tint'), activationBorderColor: t('--accent'), sequenceNumberColor: t('--on-accent')
  }
}

// Mermaid sizes its SVG to its container (width="100%"). As a picture it needs its own size: the viewBox's, times
// scale (Mermaid draws at 16px; the app's text is 13px).
export const MERMAID_SCALE = 0.82
export function sizedSvg(svg: string, scale = MERMAID_SCALE): string {
  const open = /^<svg\b[^>]*>/.exec(svg)?.[0]
  const box = open && /viewBox="([\d.\s-]+)"/.exec(open)?.[1].trim().split(/\s+/).map(Number)
  if (!open || !box || box.length !== 4) return svg
  const sized = open.replace(/\swidth="[^"]*"/, '').replace(/\sheight="[^"]*"/, '').replace(/\sstyle="[^"]*"/, '').replace(/^<svg/, `<svg width="${Math.ceil(box[2] * scale)}" height="${Math.ceil(box[3] * scale)}"`)
  return sized + svg.slice(open.length)
}
