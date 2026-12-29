// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { MdImage } from '../visuals/LocalImage'
import { MdList, MdTable } from '../visuals/MdUpgrades'
import { MdCode, MdPre } from './CodeBlock'

// What every Markdown view of the app draws with (chat, plan cards, docs): code and visual blocks, local pictures,
// and what the app adds to plain Markdown by itself (a table that sorts and charts, task progress).
export const MD_PARTS = { code: MdCode, pre: MdPre, img: MdImage, table: MdTable, ul: MdList }
